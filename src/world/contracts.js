// Contracts: initial wages/expiries, AI renewals, user renewal negotiation, free agents, expiry on 1 July.
import { R, hash01 } from '../core/rng.js';
import { dow, diffDays, addDays } from '../core/date.js';
import { clamp } from '../core/util.js';
import { ovr, age as ageOf } from '../engine/ratings.js';
import * as V from './valuation.js';
import { pushMsg, untilFor, yearsLeft, wageBill, movePlayer, defaultYears, removeFromClub } from './market_util.js';

const nearest50 = x => Math.max(50, Math.round(x / 50) * 50);

/** Calibrate club wage scales and give every player a contract (wage + expiry 2027-2031). */
export function initContracts(G) {
  for (const c of Object.values(G.clubs)) c.wageScale = Math.round(V.clubWageScale({ prestige: c.prestige }) * 1000) / 1000;
  G.market.popTarget = Object.keys(G.players).length;
  const W = { old: [.65, .25, .1, 0, 0], mid: [.4, .3, .2, .1, 0], young: [.08, .14, .22, .28, .28], std: [.2, .22, .22, .2, .16], star: [.06, .14, .22, .28, .3] };
  for (const p of Object.values(G.players)) {
    const c = G.clubs[p.clubId]; const a = ageOf(p, G.date), o = ovr(p);
    const w = a >= 34 ? W.old : a >= 31 ? W.mid : a <= 20 ? W.young : (o >= 80 ? W.star : W.std);
    const k = R.weighted([1, 2, 3, 4, 5], i => w[i - 1]);
    const wage = nearest50(V.wageDemand(G, p, c) * clamp(R.normal(1, 0.1), 0.75, 1.3));
    p.contract = { wage, until: `${2026 + k}-06-30`, releaseClause: null, signed: G.date };
  }
  // The data's wageBudget was generated independently of per-player wages and is far above realistic bills (finance.js assumes wages ~58% of revenue).
  // Re-base it on the real bill (20% headroom) so budgets, revenue estimates and wage demands agree.
  for (const c of Object.values(G.clubs)) { c.wageBudget = Math.round(Math.max(20000, wageBill(G, c) * 1.2) / 1000) * 1000; delete c.revEst; }
  return true;
}

/** Number of minutes-share-based role of a player at his club: 'key' | 'rotation' | 'fringe'. */
function roleAt(G, p) {
  const c = G.clubs[p.clubId]; if (!c) return { role: 'fringe', rank: 99 };
  const o = ovr(p); let better = 0;
  for (const id of c.playerIds) { const q = G.players[id]; if (q && q !== p && ovr(q) > o) better++; }
  return { role: better < 12 ? 'key' : better < 19 ? 'rotation' : 'fringe', rank: better };
}

/** What a player asks for to extend his contract: {wage, years, releaseClause, willing, reason, role}. */
export function renewalDemand(G, playerId) {
  const p = G.players[playerId]; if (!p || p.clubId == null) return null;
  const c = G.clubs[p.clubId], a = ageOf(p, G.date), o = ovr(p);
  const { role, rank } = roleAt(G, p);
  let mult = role === 'key' ? 1.22 : role === 'rotation' ? 1.05 : 0.92;
  if (rank < 3) mult *= 1.08;
  if (a >= 32) mult *= 0.9;
  const rs = p.ratings || []; if (rs.length >= 4 && rs.reduce((x, y) => x + y, 0) / rs.length >= 7.2) mult *= 1.05;
  const yl = yearsLeft(p, G.date); if (yl < 0.5) mult *= 1.04;
  const market = V.wageDemand(G, p, c);
  let wage = Math.max(market * mult, p.contract.wage * (a < 29 ? 1.08 : a < 33 ? 1.0 : 0.9));
  wage = nearest50(wage);
  const years = a <= 23 ? 5 : a <= 28 ? (o >= 82 ? 5 : 4) : a <= 31 ? 3 : a <= 33 ? 2 : 1;
  const val = p.value || V.marketValue(G, p);
  const releaseClause = (a <= 25 && val >= 2e7 && c.prestige < 92) ? Math.round(val * 2.2 / 5e5) * 5e5 : null;
  let willing = true, reason = null;
  const lg = G.leagues[c.leagueId];
  const ambition = hash01('amb', p.id);
  if (p.unhappy) { willing = false; reason = 'unhappy'; }
  else if (o >= 80 && c.prestige < 82 && rank < 4 && hash01('leave', p.id, G.season) < 0.22 + 0.35 * (ambition - 0.5) + (lg.reputation < 70 ? 0.12 : 0)) { willing = false; reason = 'wants_bigger_club'; }
  return { wage, years, releaseClause, willing, reason, role, currentWage: p.contract.wage, currentUntil: p.contract.until, market };
}

/** Offer a new contract to a player; negotiation of up to 3 rounds. Returns {accepted, counter?, reason}. */
export function offerRenewal(G, playerId, { wage, years, releaseClause = null } = {}) {
  const p = G.players[playerId]; if (!p || p.clubId == null) return { accepted: false, reason: 'no_player' };
  const demand = renewalDemand(G, playerId);
  const neg = (G.market.neg ||= {}); const n = (neg[playerId] ||= { round: 0, lockedUntil: null, counter: null });
  if (n.lockedUntil && n.lockedUntil > G.date) return { accepted: false, reason: 'talks_suspended', until: n.lockedUntil };
  if (!demand.willing) {
    if (wage >= demand.wage * 1.8) { /* money talks, but only a ridiculous offer */ }
    else { n.lockedUntil = addDays(G.date, 60); p.unhappy = true; return { accepted: false, reason: demand.reason || 'wants_to_leave' }; }
  }
  years = clamp(Math.round(years || demand.years), 1, 5);
  const target = n.counter ? Math.min(n.counter.wage, demand.wage) : demand.wage;
  let ratio = wage / target;
  const a = ageOf(p, G.date);
  if (years < demand.years - 1 && a < 30) ratio *= 1 - 0.03 * (demand.years - 1 - years);
  if (years > demand.years + 1 && a >= 31) ratio *= 0.97;
  if (demand.releaseClause && !releaseClause) ratio *= 0.98;
  if (releaseClause && releaseClause < (p.value || 0) * 1.3) ratio *= 0.95;
  if (ratio >= 1.0 || (ratio >= 0.96 && n.round >= 2)) {
    const until = untilFor(G.date, years);
    p.contract = { wage: nearest50(wage), until, releaseClause: releaseClause || null, signed: G.date };
    p.unhappy = false; delete neg[playerId];
    pushMsg(G, { type: 'contract', title: `${p.name} signs new contract`, body: `${p.name} has agreed a new deal until ${until.slice(0, 4)} at €${p.contract.wage.toLocaleString('en')} per week.` });
    return { accepted: true, reason: 'accepted', contract: p.contract };
  }
  n.round++;
  if (ratio < 0.65) { n.lockedUntil = addDays(G.date, 14); return { accepted: false, reason: 'insulted' }; }
  if (n.round > 3) { n.lockedUntil = addDays(G.date, 30); n.round = 0; n.counter = null; return { accepted: false, reason: 'talks_broken' }; }
  const cw = nearest50(demand.wage * (ratio >= 0.85 ? 1 - 0.02 * (n.round - 1) : 1.04));
  n.counter = { wage: cw, years: demand.years, releaseClause: demand.releaseClause };
  return { accepted: false, reason: ratio >= 0.85 ? 'counter' : 'too_low', counter: n.counter, round: n.round };
}

// ---------------- free agents ----------------
/** What a free agent (or any player moving as a free transfer) asks from a club. */
export function freeAgentDemand(G, playerId, clubId) {
  const p = G.players[playerId], c = G.clubs[clubId]; if (!p || !c) return null;
  const a = ageOf(p, G.date), o = ovr(p);
  let wage = nearest50(V.wageDemand(G, p, c) * (p.clubId == null ? 0.95 : 1.08));
  const years = defaultYears(a);
  // club level: top-11 average
  const ovrs = c.playerIds.map(id => ovr(G.players[id])).sort((x, y) => y - x);
  const lvl = ovrs.slice(0, 11).reduce((x, y) => x + y, 0) / Math.max(1, Math.min(11, ovrs.length));
  let willing = true, reason = null;
  if (o > lvl + 10 && c.prestige < 70) { willing = false; reason = 'ambition'; }
  return { wage, years, willing, reason };
}

/** Sign a free agent: terms {wage, years}. Returns {ok, reason, counter?}. */
export function signFreeAgent(G, playerId, clubId, terms = {}) {
  const p = G.players[playerId], c = G.clubs[clubId];
  if (!p || !c) return { ok: false, reason: 'unknown' };
  if (p.clubId != null) return { ok: false, reason: 'not_free_agent' };
  if (c.playerIds.length >= 40) return { ok: false, reason: 'squad_full' };
  const d = freeAgentDemand(G, playerId, clubId);
  if (!d.willing) return { ok: false, reason: d.reason };
  const wage = terms.wage ?? d.wage;
  if (wage < d.wage * 0.95) return { ok: false, reason: 'wage_too_low', counter: { wage: d.wage, years: d.years } };
  if (wageBill(G, c) + wage > c.wageBudget * 1.0) return { ok: false, reason: 'wage_budget' };
  const years = clamp(Math.round(terms.years || d.years), 1, 5);
  movePlayer(G, p, clubId, { wage: nearest50(wage), until: untilFor(G.date, years), releaseClause: null, signed: G.date });
  G.market.history.push({ date: G.date, season: G.season, playerId: p.id, name: p.name, from: null, to: clubId, fee: 0, type: 'free', wage: p.contract.wage });
  trimHistory(G);
  return { ok: true, contract: p.contract };
}

/** Sign a pre-contract (last 6 months of a contract, from 1 Jan) for the user's club; effective 1 July. */
export function signPreContract(G, playerId, clubId, terms = {}) {
  const p = G.players[playerId], c = G.clubs[clubId];
  if (!p || !c || p.clubId == null || p.clubId === clubId) return { ok: false, reason: 'invalid' };
  if (yearsLeft(p, G.date) > 0.5 || G.date.slice(5) < '01-01' || G.date.slice(5) > '06-30' || (G.date.slice(5, 7) >= '07')) return { ok: false, reason: 'not_available' };
  if (p.contract.pre) return { ok: false, reason: 'already_agreed' };
  const d = freeAgentDemand(G, playerId, clubId); if (!d.willing) return { ok: false, reason: d.reason };
  const wage = terms.wage ?? d.wage; if (wage < d.wage * 1.0) return { ok: false, reason: 'wage_too_low', counter: { wage: d.wage, years: d.years } };
  p.contract.pre = { clubId, wage: nearest50(wage), years: clamp(Math.round(terms.years || d.years), 1, 5) };
  return { ok: true };
}

function trimHistory(G) { if (G.market.history.length > 4000) G.market.history.splice(0, G.market.history.length - 3000); }

// ---------------- daily AI & reminders ----------------
function aiKeeps(G, p, c) {
  const a = ageOf(p, G.date), o = ovr(p);
  if (p.retiring) return false;
  const ovrs = c.playerIds.map(id => ovr(G.players[id])).sort((x, y) => y - x);
  const cut = ovrs[Math.min(ovrs.length - 1, 17)] ?? 0, top = ovrs.slice(0, 11).reduce((x, y) => x + y, 0) / Math.max(1, Math.min(11, ovrs.length));
  if (a >= 36 && o < top) return false;
  if (a <= 23 && p.pot >= o + 5 && p.pot >= top - 8) return true;
  if (o >= cut - 1) return true;
  return a <= 21 && p.pot >= top - 12;
}

const REMIND = [[365, 'in 12 months'], [180, 'in 6 months'], [60, 'in two months'], [20, 'in under three weeks']];

/** Daily contract work: reminders for the user's club (daily), AI renewals and pre-contracts (weekly scan). */
export function daily(G) {
  // user reminders
  const uc = G.userClubId != null ? G.clubs[G.userClubId] : null;
  if (uc) {
    const rem = (G.market.remind ||= {});
    for (const id of uc.playerIds) {
      const p = G.players[id]; if (!p || !p.contract || p.loan) continue;
      const d = diffDays(G.date, p.contract.until);
      if (d > 365 || d < 0) continue;
      let tier = -1; for (let i = 0; i < REMIND.length; i++) if (d <= REMIND[i][0]) tier = i;
      const key = p.contract.until;
      const r = rem[id];
      if (r && r.key === key && r.tier >= tier) continue;
      if (roleAt(G, p).role === 'fringe' && tier < 2) { rem[id] = { key, tier }; continue; }
      rem[id] = { key, tier };
      const pre = p.contract.pre ? ` He has already agreed to join ${G.clubs[p.contract.pre.clubId]?.name} on a free transfer.` : '';
      pushMsg(G, { type: 'contract', title: `${p.name}: contract expires ${REMIND[tier][1]}`, body: `${p.name}'s contract runs out on ${p.contract.until}. Open talks to renew or he will leave for free.${pre}`, urgent: tier === 3 && !p.contract.pre && roleAt(G, p).role === 'key', action: { kind: 'renewal', ref: id } });
    }
  }
  // weekly AI scan
  if (dow(G.date) !== 3) return true;
  const md = G.date.slice(5);
  for (const c of Object.values(G.clubs)) {
    if (c.id === G.userClubId) continue;
    for (const id of c.playerIds) {
      const p = G.players[id]; if (!p || !p.contract || p.loan) continue;
      const d = diffDays(G.date, p.contract.until);
      if (d > 365 || d < 0) continue;
      const ct = p.contract;
      if (ct.nr || ct.pre) continue;
      const weeksLeft = Math.ceil(d / 7);
      if (!R.chance(1 / (weeksLeft + 1))) continue;
      if (aiKeeps(G, p, c)) {
        const dem = renewalDemand(G, id);
        const willing = dem.willing || R.chance(0.15);
        if (willing && wageBill(G, c) + (dem.wage - ct.wage) <= c.wageBudget * 1.03) {
          p.contract = { wage: dem.wage, until: untilFor(G.date, dem.years), releaseClause: dem.releaseClause, signed: G.date };
          continue;
        }
      }
      ct.nr = true;
    }
  }
  // pre-contracts (Jan-Jun): not-renewed players with < 6 months can agree to join other clubs
  if (md >= '01-01' && md <= '06-20') preContractScan(G);
  return true;
}

function preContractScan(G) {
  const clubs = Object.values(G.clubs);
  for (const c of clubs) {
    if (c.id === G.userClubId) { /* user's own players can be poached too */ }
    for (const id of c.playerIds) {
      const p = G.players[id]; if (!p || !p.contract || p.loan || p.contract.pre) continue;
      const d = diffDays(G.date, p.contract.until);
      if (d > 183 || d < 20) continue;
      if (c.id !== G.userClubId && !p.contract.nr) continue;
      if (c.id === G.userClubId && roleAt(G, p).role === 'fringe') continue;
      if (!R.chance(c.id === G.userClubId ? 0.06 : 0.12)) continue;
      const o = ovr(p), a = ageOf(p, G.date);
      if (a >= 35) continue;
      // find buyer: random sample of clubs matching level
      for (let tries = 0; tries < 6; tries++) {
        const b = R.pick(clubs);
        if (b.id === c.id || b.id === G.userClubId || G.leagues[b.leagueId].kind === 'pool' && o > 70) continue;
        if (b.playerIds.length > 32) continue;
        const ovrs = b.playerIds.map(i => ovr(G.players[i])).sort((x, y) => y - x);
        const lvl = ovrs.slice(0, 11).reduce((x, y) => x + y, 0) / Math.max(1, Math.min(11, ovrs.length));
        const nth = ovrs[Math.min(ovrs.length - 1, 14)] ?? 0;
        if (o < lvl - 2 && o < nth + 2) continue;
        if (o > lvl + 6) continue;
        if (b.prestige < c.prestige - 14 && o >= 70) continue;
        const wage = nearest50(V.wageDemand(G, p, b) * 1.05);
        if (wageBill(G, b) + wage > b.wageBudget) continue;
        p.contract.pre = { clubId: b.id, wage, years: defaultYears(a) };
        if (c.id === G.userClubId) pushMsg(G, { type: 'contract', title: `${p.name} to leave on a free`, body: `${p.name} has agreed a pre-contract with ${b.name} and will leave when his deal expires on ${p.contract.until}. Renew him now to change his mind.`, action: { kind: 'renewal', ref: id } });
        break;
      }
    }
  }
}

/** Contract expiry on 1 July: pre-contracts complete, others become free agents (clubId null). Returns list of released ids. */
export function expire(G) {
  const out = [];
  const date = G.date;
  for (const p of Object.values(G.players)) {
    if (p.clubId == null || !p.contract) continue;
    // loans ending
    if (p.loan && p.loan.until < date) {
      const parent = G.clubs[p.loan.fromClubId];
      removeFromClub(G, p); p.loan = null;
      if (parent && p.contract.until >= date) { p.clubId = parent.id; parent.playerIds.push(p.id); }
      else { p.clubId = null; }
      if (p.clubId != null) continue;
    }
    if (p.clubId != null && p.contract.until >= date) continue;
    const pre = p.contract?.pre; const was = p.clubId; const wasClub = G.clubs[was];
    if (p.clubId != null) removeFromClub(G, p);
    p.lastClubId = was;
    if (pre && G.clubs[pre.clubId] && !p.retiring) {
      p.clubId = null; movePlayer(G, p, pre.clubId, { wage: pre.wage, until: untilFor(date, pre.years), releaseClause: null, signed: date });
      G.market.history.push({ date, season: G.season, playerId: p.id, name: p.name, from: was, to: pre.clubId, fee: 0, type: 'free', wage: pre.wage });
      if (was === G.userClubId || pre.clubId === G.userClubId) pushMsg(G, { type: 'transfer', title: `${p.name} joins ${G.clubs[pre.clubId].name}`, body: `${p.name} has completed his free move from ${wasClub?.name}.` });
    } else {
      p.clubId = null; p.contract = null; p.loan = null; p.listed = false; p.unhappy = false; p.retrain = null;
      out.push(p.id);
      if (was === G.userClubId) pushMsg(G, { type: 'contract', title: `${p.name} has left the club`, body: `${p.name}'s contract expired and he is now a free agent.` });
    }
  }
  const neg = G.market.neg; if (neg) for (const k in neg) delete neg[k];
  G.market.remind = {};
  if (G.market.history.length > 4000) G.market.history.splice(0, G.market.history.length - 3000);
  return out;
}
