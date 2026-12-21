// Contracts: initial wages/expiries, AI renewals, user renewal negotiation, free agents, expiry on 1 July.
import { R, hash01 } from '../core/rng.js';
import { dow, diffDays, addDays } from '../core/date.js';
import { clamp } from '../core/util.js';
import { ovr, age as ageOf } from '../engine/ratings.js';
import * as V from './valuation.js';
import * as F from './finance.js';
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

export const ROLES = ['prospect', 'backup', 'rotation', 'first', 'key'];
/** Squad role a player deserves at a club by ability rank: 'key' | 'first' | 'rotation' | 'backup' | 'prospect'. */
export function deservedRole(G, p, clubId = p.clubId) {
  const c = G.clubs[clubId]; if (!c) return 'rotation';
  const o = ovr(p); let better = 0;
  for (const id of c.playerIds) { if (id === p.id) continue; const q = G.players[id]; if (q && ovr(q) > o) better++; }
  const a = ageOf(p, G.date);
  if (better < 5) return 'key'; if (better < 11) return 'first'; if (better < 16) return 'rotation';
  return a <= 21 ? 'prospect' : better < 22 ? 'backup' : 'prospect';
}
/** Expected yearly appearances / goals / clean sheets for a promised role and position. */
export function expectedUse(role, pos) {
  const apps = { key: 40, first: 32, rotation: 20, backup: 8, prospect: 4 }[role] ?? 20;
  const gr = { ST: .42, LW: .26, RW: .26, CAM: .22, LM: .18, RM: .18, CM: .08, CDM: .04, CB: .05, LB: .04, RB: .04, LWB: .05, RWB: .05, GK: 0 }[pos] ?? .1;
  const cs = ['GK', 'CB', 'LB', 'RB', 'LWB', 'RWB', 'CDM'].includes(pos) ? apps * 0.33 : 0;
  return { apps, goals: apps * gr, cs };
}
/** Weekly-equivalent value (euros) a player puts on a contract package: wage plus partly valued bonuses. */
export function packageWeekly(t, pos, years = t.years || 3) {
  const u = expectedUse(t.role || 'first', pos);
  return (t.wage || 0) + 0.9 * (t.signingFee || 0) / (52 * Math.max(1, years)) + 0.8 * (t.loyaltyBonus || 0) / 52
    + 0.85 * (t.appearanceFee || 0) * u.apps / 52 + 0.7 * (t.goalBonus || 0) * u.goals / 52 + 0.7 * (t.cleanSheetBonus || 0) * u.cs / 52;
}
/** Multiplier on package value for promised role vs deserved role (promising less than he deserves annoys him). */
export function roleFactor(promised, deserved) {
  const d = ROLES.indexOf(promised) - ROLES.indexOf(deserved);
  return d < 0 ? 1 + 0.05 * d : 1 + Math.min(0.04, 0.02 * d);
}
/** Slider ranges for contract Terms given a wage wish and a player value. */
export function termRanges(wage, value) {
  const ws = wage >= 5e4 ? 1000 : wage >= 1e4 ? 500 : 100;
  const rnd = (x, st) => Math.round(x / st) * st;
  return {
    wage: { min: Math.max(ws, rnd(wage * 0.4, ws)), max: rnd(wage * 2.5, ws), step: ws },
    years: { min: 1, max: 5, step: 1 },
    signingFee: { min: 0, max: rnd(wage * 30, 5000), step: 5000 },
    loyaltyBonus: { min: 0, max: rnd(wage * 30, 5000), step: 5000 },
    appearanceFee: { min: 0, max: rnd(Math.max(1000, wage * 0.6), 500), step: 500 },
    goalBonus: { min: 0, max: rnd(Math.max(1000, wage * 1.2), 500), step: 500 },
    cleanSheetBonus: { min: 0, max: rnd(Math.max(1000, wage * 0.6), 500), step: 500 },
    releaseClause: { min: rnd(value * 1.0, 1e5), max: rnd(Math.max(value * 6, 1e6), 1e5), step: 1e5, optional: true },
    agentFee: { min: 0, max: rnd(Math.max(5e4, value * 0.1), 1e4), step: 1e4 },
    role: ROLES.slice().reverse(),
  };
}
const nz = (x, d = 0) => (Number.isFinite(+x) && x != null ? +x : d);
const TERM_NUM = ['wage', 'years', 'signingFee', 'loyaltyBonus', 'appearanceFee', 'goalBonus', 'cleanSheetBonus', 'agentFee'];
/** True if `t` is a usable Terms object: an object whose numeric fields (when given) are finite numbers. */
export function termsValid(t) {
  if (!t || typeof t !== 'object' || Array.isArray(t)) return false;
  for (const k of TERM_NUM) if (t[k] !== undefined && t[k] !== null && !(typeof t[k] === 'number' && Number.isFinite(t[k]))) return false;
  if (t.releaseClause !== undefined && t.releaseClause !== null && !(typeof t.releaseClause === 'number' && Number.isFinite(t.releaseClause))) return false;
  return true;
}
/** Normalise any partial terms object to a full Terms, clamped to the slider ranges. opts: {value (player value), wageRef (demanded wage), agentMin}. */
export function fullTerms(t, base = {}, opts = {}) {
  t = t && typeof t === 'object' ? t : {};
  const ref = Math.max(100, nz(opts.wageRef, base.wage ?? t.wage ?? 0)), value = Math.max(0, nz(opts.value, 0));
  const R_ = termRanges(ref, value);
  const cap = (x, k) => clamp(x, R_[k].min, R_[k].max);
  const o = { wage: Math.min(nz(t.wage, base.wage ?? 0), R_.wage.max), years: clamp(Math.round(nz(t.years, base.years ?? 3)), 1, 5),
    signingFee: cap(nz(t.signingFee, base.signingFee ?? 0), 'signingFee'), loyaltyBonus: cap(nz(t.loyaltyBonus, base.loyaltyBonus ?? 0), 'loyaltyBonus'),
    appearanceFee: cap(nz(t.appearanceFee, base.appearanceFee ?? 0), 'appearanceFee'), goalBonus: cap(nz(t.goalBonus, base.goalBonus ?? 0), 'goalBonus'), cleanSheetBonus: cap(nz(t.cleanSheetBonus, base.cleanSheetBonus ?? 0), 'cleanSheetBonus'),
    releaseClause: null, agentFee: clamp(nz(t.agentFee, base.agentFee ?? 0), Math.min(R_.agentFee.max, Math.max(0, nz(opts.agentMin, 0))), R_.agentFee.max), role: ROLES.includes(t.role) ? t.role : (base.role || 'first') };
  const rcRaw = t.releaseClause === undefined ? (base.releaseClause ?? null) : t.releaseClause;
  if (rcRaw && Number.isFinite(+rcRaw) && +rcRaw > 0) o.releaseClause = value > 0 ? Math.round(clamp(+rcRaw, R_.releaseClause.min, R_.releaseClause.max)) : Math.round(+rcRaw);
  o.wage = Math.round(o.wage);
  for (const k of ['signingFee', 'loyaltyBonus', 'appearanceFee', 'goalBonus', 'cleanSheetBonus', 'agentFee']) o[k] = Math.round(o[k]);
  return o;
}

/** What a player asks for to extend his contract: Terms plus {willing, reason, currentWage, currentUntil, market, ranges}. */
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
  const agentFee = o >= 74 ? Math.round(wage * 6 / 1e4) * 1e4 : 0;
  return { wage, years, signingFee: 0, loyaltyBonus: 0, appearanceFee: 0, goalBonus: 0, cleanSheetBonus: 0, releaseClause, agentFee, role: deservedRole(G, p, c.id),
    willing, reason, roleOld: role, currentWage: p.contract.wage, currentUntil: p.contract.until, market, ranges: termRanges(wage, val) };
}

/** Offer a new contract (Terms: wage, years, releaseClause, bonuses, role); up to 3 rounds. Returns {accepted, counter?: Terms, reason}. */
export function offerRenewal(G, playerId, offer = {}) {
  const p = G.players[playerId]; if (!p || p.clubId == null) return { accepted: false, reason: 'no_player' };
  if (!termsValid(offer)) return { accepted: false, reason: 'invalid' };
  if (p.loan) return { accepted: false, reason: 'on_loan' };
  const demand = renewalDemand(G, playerId);
  const neg = (G.market.neg ||= {}); const n = (neg[playerId] ||= { round: 0, lockedUntil: null, counter: null });
  if (n.lockedUntil && n.lockedUntil > G.date) return { accepted: false, reason: 'talks_suspended', until: n.lockedUntil };
  const terms = fullTerms(offer, { ...demand, releaseClause: null, signingFee: 0, agentFee: 0 }, { value: p.value || V.marketValue(G, p), wageRef: demand.wage, agentMin: offer.agentFee !== undefined ? 0.5 * (demand.agentFee || 0) : 0 });
  if (offer.agentFee === undefined) terms.agentFee = 0;
  let { wage, years, releaseClause } = terms;
  { const uc0 = G.clubs[p.clubId]; if (uc0 && terms.wage > p.contract.wage && wageBill(G, uc0) - p.contract.wage + terms.wage > uc0.wageBudget) return { accepted: false, reason: 'wage_budget' }; }
  if (!demand.willing) {
    if (packageWeekly(terms, p.pos) >= demand.wage * 1.8) { /* money talks, but only a ridiculous offer */ }
    else { n.lockedUntil = addDays(G.date, 60); p.unhappy = true; return { accepted: false, reason: demand.reason || 'wants_to_leave' }; }
  }
  const target = n.counterWeekly ? Math.min(n.counterWeekly, demand.wage) : demand.wage;
  let ratio = packageWeekly(terms, p.pos) / target;
  ratio *= roleFactor(terms.role, demand.role);
  if (demand.agentFee > 0 && offer.agentFee !== undefined) ratio *= 1 - 0.05 * Math.max(0, demand.agentFee - terms.agentFee) / demand.agentFee;
  const a = ageOf(p, G.date);
  if (years < demand.years - 1 && a < 30) ratio *= 1 - 0.03 * (demand.years - 1 - years);
  if (years > demand.years + 1 && a >= 31) ratio *= 0.97;
  if (demand.releaseClause && !releaseClause) ratio *= 0.98;
  if (releaseClause && releaseClause < (p.value || 0) * 1.3) ratio *= 0.95;
  if (ratio >= 1.0 || (ratio >= 0.96 && n.round >= 2)) {
    const uc = G.clubs[p.clubId];
    const until = untilFor(G.date, years);
    p.contract = { wage: nearest50(wage), until, releaseClause: releaseClause || null, signed: G.date, appearanceFee: terms.appearanceFee || 0, goalBonus: terms.goalBonus || 0, cleanSheetBonus: terms.cleanSheetBonus || 0, loyaltyBonus: terms.loyaltyBonus || 0, role: terms.role };
    if (!p.contract.appearanceFee) delete p.contract.appearanceFee; if (!p.contract.goalBonus) delete p.contract.goalBonus; if (!p.contract.cleanSheetBonus) delete p.contract.cleanSheetBonus; if (!p.contract.loyaltyBonus) delete p.contract.loyaltyBonus;
    if (uc && (terms.signingFee || terms.agentFee)) F.payOut(G, uc.id, 'fees', (terms.signingFee || 0) + (terms.agentFee || 0));
    p.unhappy = false; delete neg[playerId];
    if (!offer.silent) pushMsg(G, { type: 'contract', title: `${p.name} signs new contract`, body: `${p.name} has agreed a new deal until ${until.slice(0, 4)} at €${p.contract.wage.toLocaleString('en')} per week.` });
    return { accepted: true, reason: 'accepted', contract: p.contract };
  }
  n.round++;
  if (ratio < 0.65) { n.lockedUntil = addDays(G.date, 14); return { accepted: false, reason: 'insulted' }; }
  if (n.round > 3) { n.lockedUntil = addDays(G.date, 30); n.round = 0; n.counter = null; n.counterWeekly = null; return { accepted: false, reason: 'talks_broken' }; }
  const cw = nearest50(demand.wage * (ratio >= 0.85 ? 1 - 0.02 * (n.round - 1) : 1.04));
  const bonusEq = packageWeekly({ ...terms, wage: 0 }, p.pos);
  n.counterWeekly = cw;
  n.counter = { ...terms, wage: Math.max(nearest50(Math.max(0, cw - bonusEq)), terms.wage), years: demand.years, releaseClause: demand.releaseClause, role: ROLES.indexOf(terms.role) >= ROLES.indexOf(demand.role) ? terms.role : demand.role };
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
  terms = terms || {};
  const p = G.players[playerId], c = G.clubs[clubId];
  if (!p || !c) return { ok: false, reason: 'unknown' };
  if (p.clubId != null || p.contract || p.loan) return { ok: false, reason: 'not_free_agent' };
  if (terms && typeof terms === 'object' && ((terms.wage != null && !(Number.isFinite(terms.wage) && terms.wage > 0)) || (terms.years != null && !Number.isFinite(terms.years)))) return { ok: false, reason: 'invalid' };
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

/** Delegated renewals: staff renew worthwhile players with under 12 months left within the wage budget; one inbox summary. */
function autoRenewals(G, uc) {
  const judged = (G.market.autoRenew ||= {});
  const done = [], skipped = [], failed = [];
  for (const id of [...uc.playerIds]) {
    const p = G.players[id]; if (!p || !p.contract || p.loan || p.contract.pre) continue;
    const d = diffDays(G.date, p.contract.until);
    if (d > 365 || d < 0 || judged[id] === p.contract.until) continue;
    judged[id] = p.contract.until;
    const a = ageOf(p, G.date), o = ovr(p), role = deservedRole(G, p, uc.id);
    const worth = role === 'key' || role === 'first' || (role === 'rotation' && a <= 30) || (a <= 22 && p.pot >= o + 6);
    if (!worth || (a >= 34 && role !== 'key')) { skipped.push(`${p.name} (${p.contract.until.slice(0, 4)})`); continue; }
    const dem = renewalDemand(G, id);
    if (!dem.willing) { failed.push(`${p.name}: refuses to negotiate`); continue; }
    if (wageBill(G, uc) - p.contract.wage + dem.wage > uc.wageBudget * 1.0) { failed.push(`${p.name}: demands too much for the wage budget`); continue; }
    const r = offerRenewal(G, id, { ...dem, silent: true });
    if (r.accepted) done.push(`${p.name}: ${p.contract.until.slice(0, 4)}, €${p.contract.wage.toLocaleString('en')}/wk`);
    else failed.push(`${p.name}: no agreement (${r.reason})`);
  }
  if (done.length || skipped.length || failed.length) {
    const L = (t, a) => (a.length ? `${t}: ${a.join('; ')}. ` : '');
    pushMsg(G, { type: 'contract', title: 'Staff contract report', body: `${L('Renewed', done)}${L('Not renewed (not needed)', skipped)}${L('Could not agree', failed)}`.trim() });
  }
}

const REMIND = [[365, 'in 12 months'], [180, 'in 6 months'], [60, 'in two months'], [20, 'in under three weeks']];

/** Daily contract work: reminders for the user's club (daily), AI renewals and pre-contracts (weekly scan). */
export function daily(G) {
  // user reminders
  const uc = G.userClubId != null ? G.clubs[G.userClubId] : null;
  if (G.date.slice(5) === '07-01') F.payLoyalty(G);
  const staff = !!G.delegation?.renewals;
  if (uc && staff && dow(G.date) === 1) autoRenewals(G, uc);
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
      pushMsg(G, { type: 'contract', title: `${p.name}: contract expires ${REMIND[tier][1]}`, body: `${p.name}'s contract runs out on ${p.contract.until}. Open talks to renew or he will leave for free.${pre}`, urgent: !staff && tier === 3 && !p.contract.pre && roleAt(G, p).role === 'key', action: { kind: 'renewal', ref: id } });
    }
  }
  // weekly AI scan
  if (dow(G.date) !== 3) return true;
  const md = G.date.slice(5), horizon = addDays(G.date, 365);
  for (const c of Object.values(G.clubs)) {
    if (c.id === G.userClubId) continue;
    for (const id of c.playerIds) {
      const p = G.players[id]; if (!p || !p.contract || p.loan || p.contract.until > horizon) continue;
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
  const clubs = Object.values(G.clubs), horizon = addDays(G.date, 183);
  for (const c of clubs) {
    if (c.id === G.userClubId) { /* user's own players can be poached too */ }
    for (const id of c.playerIds) {
      const p = G.players[id]; if (!p || !p.contract || p.loan || p.contract.pre || p.contract.until > horizon) continue;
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
      if (parent?.loanedOut) parent.loanedOut = parent.loanedOut.filter(x => x !== p.id);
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
