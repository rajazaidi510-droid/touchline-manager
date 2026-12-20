// Transfer market: AI-to-AI deals, bids for the user's players, user offers/loans, search, shortlist.
import { R, hash01 } from '../core/rng.js';
import { addDays, diffDays } from '../core/date.js';
import { clamp, fmtMoney } from '../core/util.js';
import { ovr, dynOvr } from '../engine/ratings.js';
const ageOf = (p, date) => ageFast(p.born, date);
import * as V from './valuation.js';
import * as C from './contracts.js';
import * as Y from './youth.js';
import { ageFast, pushMsg, pushNews, untilFor, yearsLeft, groupOf, GROUPS, REQUIRED, coarse, defaultYears, windowOpenOn, wageBill, movePlayer, removeFromClub } from './market_util.js';

const ATT = 1.9;               // attempts per intended move (many fail)
const LAMBDA = { playable: 3.3, hidden: 2.7, cupOnly: 2.3, pool: 2.0 };
const TERMINAL = new Set(['completed', 'rejected_club', 'rejected_player', 'withdrawn', 'expired', 'failed']);
const near50 = x => Math.max(50, Math.round(x / 50) * 50);
const feeNice = v => v < 1e6 ? Math.round(v / 1e4) * 1e4 : v < 1e7 ? Math.round(v / 1e5) * 1e5 : Math.round(v / 5e5) * 5e5;

/** Is the transfer window open on the current date? */
export function windowOpen(G) { return windowOpenOn(G.date); }

// ---------------- player pool index (cached per G) ----------------
const IDX = new WeakMap();
function getIndex(G, force = false) {
  let ix = IDX.get(G);
  if (!force && ix && diffDays(ix.date, G.date) < 14 && diffDays(ix.date, G.date) >= 0) return ix;
  const lists = {}; for (const g of GROUPS) lists[g] = [];
  const fa = []; const byClub = {};
  for (const id in G.players) {
    const p = G.players[id];
    const o = ovr(p);
    if (p.clubId != null) (byClub[p.clubId] ||= []).push(o);
    if (p.loan) continue;
    lists[groupOf(p.pos)].push([o, p.id]);
    if (p.clubId == null) fa.push([o, p.id]);
  }
  const lvl = {};
  for (const cid in byClub) { const a = byClub[cid].sort((x, y) => y - x); let t = 0; const n = Math.min(11, a.length); for (let i = 0; i < n; i++) t += a[i]; lvl[cid] = t / Math.max(1, n); }
  const out = { date: G.date, ids: {}, ovrs: {}, fa, lvl };
  for (const g of GROUPS) { lists[g].sort((a, b) => b[0] - a[0]); out.ids[g] = lists[g].map(x => x[1]); out.ovrs[g] = lists[g].map(x => x[0]); }
  fa.sort((a, b) => b[0] - a[0]);
  IDX.set(G, out); return out;
}
// indices [i0,i1) of a desc-sorted array with lo <= ovr <= hi
function bandRange(arr, lo, hi) {
  let a = 0, b = arr.length; while (a < b) { const m = (a + b) >> 1; if (arr[m] > hi) a = m + 1; else b = m; }
  const i0 = a; a = i0; b = arr.length; while (a < b) { const m = (a + b) >> 1; if (arr[m] >= lo) a = m + 1; else b = m; }
  return [i0, a];
}

// ---------------- club analysis ----------------
const AC = { G: null, date: null, map: new Map() };
function analyse(G, c) {
  if (AC.G !== G || AC.date !== G.date) { AC.G = G; AC.date = G.date; AC.map = new Map(); }
  let r = AC.map.get(c.id); if (r && r.size === c.playerIds.length) return r;
  r = analyse0(G, c); AC.map.set(c.id, r); return r;
}
function analyse0(G, c) {
  const byGroup = {}; for (const g of GROUPS) byGroup[g] = [];
  const ovrs = [];
  for (const id of c.playerIds) { const p = G.players[id]; if (!p) continue; const o = ovr(p); byGroup[groupOf(p.pos)].push(o); ovrs.push(o); }
  for (const g of GROUPS) byGroup[g].sort((a, b) => b - a);
  ovrs.sort((a, b) => b - a);
  const T = ovrs.slice(0, 11).reduce((s, x) => s + x, 0) / Math.max(1, Math.min(11, ovrs.length));
  return { byGroup, ovrs, T, size: c.playerIds.length };
}
function squadRank(G, p) {
  const c = G.clubs[p.clubId]; if (!c) return 99; const o = ovr(p); let r = 0;
  for (const x of analyse(G, c).ovrs) if (x > o) r++;
  return r;
}
function inval(...cs) { for (const c of cs) if (c) AC.map.delete(c.id); }
const leagueRep = (G, c) => (c ? G.leagues[c.leagueId]?.reputation ?? 40 : 40);

// ---------------- decision helpers ----------------
/** Does the player want the move? Returns {ok, reason}. */
function playerAccepts(G, p, buyer, wage, an) {
  const seller = p.clubId != null ? G.clubs[p.loan ? p.loan.fromClubId : p.clubId] : G.clubs[p.lastClubId];
  const sp = seller ? seller.prestige : 40, o = ovr(p), a = ageOf(p, G.date);
  const amb = hash01('amb', p.id);
  const gap = (buyer.prestige - sp) + 0.3 * (leagueRep(G, buyer) - leagueRep(G, seller));
  const cur = p.contract ? p.contract.wage : wage * 0.7;
  const gain = clamp(wage / Math.max(1, cur) - 1, 0, 1.5);
  let tol = -3 - 10 * (1 - amb); if (a >= 32) tol -= 4; if (o >= 85) tol = Math.max(tol, -5);
  if (p.unhappy || p.listed) tol -= 6;
  if (gap < tol + 12 * gain) return { ok: false, reason: gain < 0.2 ? 'wants_bigger_club' : 'wage_too_low' };
  const an2 = an || analyse(G, buyer);
  const starter = an2.byGroup[groupOf(p.pos)][0] ?? 0;
  if (o < starter - 6 && a >= 22 && an2.byGroup[groupOf(p.pos)].length >= REQUIRED[groupOf(p.pos)]) return { ok: false, reason: 'no_playing_time' };
  return { ok: true };
}

/** Minimum fee multiple (of asking) for the selling club, or null if not for sale to this buyer. */
function sellerNeed(G, p, seller, buyer, rank) {
  if (p.listed || p.unhappy) return 0.95;
  const step = buyer.prestige - seller.prestige;
  if (p.lastMove && diffDays(p.lastMove, G.date) < 120) return null;
  if (rank < 3) { if (step < -4) return null; if (step < 6) return 1.4; return 1.08; }
  if (rank < 11) { if (step < -8) return null; if (step < 0) return 1.2; return 1.0; }
  return 0.97;
}

function recordHistory(G, rec) { G.market.history.push({ date: G.date, season: G.season, ...rec }); if (G.market.history.length > 4000) G.market.history.splice(0, G.market.history.length - 3000); }

function announce(G, p, from, to, fee, type, extra = '') {
  const user = G.userClubId;
  const involvesUser = from?.id === user || to?.id === user;
  const userLeague = user != null && (G.clubs[user].leagueId === from?.leagueId || G.clubs[user].leagueId === to?.leagueId);
  const verb = type === 'loan' ? 'joins on loan' : 'joins';
  const text = `${p.name} ${verb} ${to.name}${from ? ' from ' + from.name : ' on a free transfer'}${fee > 0 ? ' for ' + fmtMoney(fee) : ''}${extra}`;
  if (fee >= 1e7 || userLeague) pushNews(G, 'transfer', text, { playerId: p.id, fee });
  if (involvesUser) return; // callers push their own message for user deals
  if (fee >= 4e7 || (userLeague && fee >= 1.5e7 && type !== 'loan')) pushMsg(G, { type: 'transfer_news', title: fee >= 4e7 ? `Big deal: ${p.name} to ${to.name}` : `${p.name} moves to ${to.name}`, body: text + '.' });
}

/** Execute a permanent transfer or free signing (all checks done by caller). */
function executeTransfer(G, p, buyer, fee, wage, years, { releaseClause = null } = {}) {
  const seller = p.clubId != null ? G.clubs[p.clubId] : null;
  inval(seller, buyer);
  if (seller) { seller.balance += fee; seller.transferBudget += fee * 0.7; seller.seasonFin.sales += fee; }
  buyer.balance -= fee; buyer.transferBudget -= fee; buyer.seasonFin.purchases += fee;
  const a = ageOf(p, G.date);
  movePlayer(G, p, buyer.id, { wage: near50(wage), until: untilFor(G.date, years ?? defaultYears(a)), releaseClause, signed: G.date });
  p.lastClubId = seller ? seller.id : p.lastClubId;
  recordHistory(G, { playerId: p.id, name: p.name, from: seller ? seller.id : null, to: buyer.id, fee, type: seller ? 'transfer' : 'free', wage: p.contract.wage });
  announce(G, p, seller, buyer, fee, 'transfer');
  return true;
}
/** Execute a loan (contract stays with parent club). */
function executeLoan(G, p, borrower, fee, wageShare, until) {
  const parent = G.clubs[p.clubId]; inval(parent, borrower);
  if (fee > 0) { parent.balance += fee; borrower.balance -= fee; borrower.transferBudget -= fee; parent.transferBudget += fee * 0.7; }
  removeFromClub(G, p);
  (parent.loanedOut ||= []).push(p.id);
  p.loan = { fromClubId: parent.id, until, wageShare };
  p.clubId = borrower.id; borrower.playerIds.push(p.id); p.lastMove = G.date;
  p.listed = false; if (G.market.listed) G.market.listed = G.market.listed.filter(x => x !== p.id);
  if (G.market.loanList) G.market.loanList = G.market.loanList.filter(x => x !== p.id);
  recordHistory(G, { playerId: p.id, name: p.name, from: parent.id, to: borrower.id, fee, type: 'loan', wage: p.contract.wage * wageShare });
  announce(G, p, parent, borrower, fee, 'loan');
}
const seasonEndDate = G => `${+G.date.slice(5, 7) >= 7 ? +G.date.slice(0, 4) + 1 : +G.date.slice(0, 4)}-06-30`;

// ---------------- AI market ----------------
const WCACHE = {};
function windowWeights(len) {
  if (WCACHE[len]) return WCACHE[len];
  const w = []; let s = 0;
  for (let i = 0; i < len; i++) { const x = 0.35 + 3.2 * Math.pow(i / (len - 1), 3) + 1.4 * Math.exp(-i / 5); w.push(x); s += x; }
  return (WCACHE[len] = { w, s });
}
function windowInfo(date) {
  const y = +date.slice(0, 4), summer = date.slice(5) >= '07-01';
  const start = summer ? `${y}-07-01` : `${y}-01-01`, len = summer ? 63 : 33;
  return { start, len, summer, idx: diffDays(start, date) };
}

function chooseNeed(G, c, an) {
  const ws = GROUPS.map(g => {
    const arr = an.byGroup[g], req = REQUIRED[g]; let w = 0.3;
    if (arr.length < req) w += 3 * (req - arr.length);
    const gap = an.T + (c.prestige >= 75 ? 1 : 0) - (arr[0] ?? 0);
    if (gap > 1) w += Math.min(4, gap * 0.5);
    if ((g === 'CB' || g === 'CM') && arr[1] != null && an.T - arr[1] > 5) w += 0.8;
    return w;
  });
  let tot = 0; for (const w of ws) tot += w; let r = R.next() * tot;
  for (let i = 0; i < ws.length; i++) { r -= ws[i]; if (r <= 0) return GROUPS[i]; }
  return GROUPS[0];
}

function attemptBuy(G, c, ix) {
  const an = analyse(G, c);
  if (an.size >= 34) return false;
  const g = chooseNeed(G, c, an);
  const arr = an.byGroup[g], req = REQUIRED[g], T = an.T;
  const starter = arr[0] ?? 0; let lo, hi;
  const hole = arr.length < req;
  if (hole) { lo = Math.max(35, T - (g === 'GK' ? 14 : 9)); hi = T - (g === 'GK' ? 5 : 1); }
  else { lo = Math.max(starter + 1, T - 2); hi = T + 5 + (c.prestige >= 90 ? 3 : 0); }
  if (hi < lo) lo = hi - 3;
  const [i0, i1] = bandRange(ix.ovrs[g], lo, hi);
  if (i1 <= i0) return false;
  const budget = c.transferBudget, bill = wageBill(G, c), wcap = c.wageBudget;
  const maxAge = c.prestige >= 80 ? 32 : c.prestige >= 55 ? 33 : 36;
  const cands = [];
  for (let k = 0; k < 14; k++) {
    const id = ix.ids[g][R.int(i0, i1 - 1)]; const p = G.players[id];
    if (!p || p.clubId === c.id || p.loan || id === undefined) continue;
    if (p.clubId === G.userClubId) continue;
    const a = ageOf(p, G.date); if (a > maxAge) continue;
    const seller = p.clubId != null ? G.clubs[p.clubId] : null;
    if (seller && seller.prestige > c.prestige + 10 && !p.listed) continue;
    if (seller && seller.playerIds.length <= 20) continue;
    const o = ovr(p);
    if ((p.value || 0) * 1.1 > budget * 0.6 && seller) continue;
    if (!seller && a > 30 && c.prestige >= 85) continue;
    const score = (o - lo) + (a <= 22 ? Math.max(0, p.pot - o) * 0.2 : 0) - (seller ? 5 * (p.value || 0) / Math.max(1, budget) : 0) + (seller ? 0 : 1.5) + R.float(0, 2);
    cands.push([score, p, seller, a]);
  }
  cands.sort((x, y) => y[0] - x[0]);
  for (const [, p, seller, a] of cands.slice(0, 3)) {
    // contract / wage
    let wage, years = defaultYears(a), fee = 0;
    if (seller) {
      const dem = V.wageDemand(G, p, c); wage = dem * R.float(1.0, 1.12);
      if (bill + wage > wcap) continue;
      const rank = squadRank(G, p); const need = sellerNeed(G, p, seller, c, rank);
      if (need == null) continue;
      const ask = V.askingPrice(G, p, { rank });
      fee = feeNice(ask * Math.max(need, R.float(0.97, 1.08)));
      if (fee > budget * 0.6) continue;
      if (seller.playerIds.length - 1 < 18) continue;
      const pa = playerAccepts(G, p, c, wage, an); if (!pa.ok) continue;
      return executeTransfer(G, p, c, fee, wage, years, {});
    } else {
      const d = C.freeAgentDemand(G, p.id, c.id); if (!d || !d.willing) continue;
      if (bill + d.wage > wcap) continue;
      if (c.playerIds.length >= 36) continue;
      const pa = playerAccepts(G, p, c, d.wage, an); if (!pa.ok) continue;
      return executeTransfer(G, p, c, 0, d.wage * R.float(1.0, 1.1), d.years, {});
    }
  }
  // loan market: bigger clubs use loans for cover (small chance)
  return false;
}

/** Move surplus players out (loan / sale / release) when a squad is too large. */
function trimStep(G, c, hard = false) {
  const limit = c.prestige >= 80 ? 32 : 30;
  if (c.playerIds.length <= (hard ? 35 : limit)) return false;
  const an = analyse(G, c);
  const squad = c.playerIds.map(id => G.players[id]).filter(p => p && !p.loan);
  // keep score: current ability + prospect value; only consider players outside the top 20
  const scored = squad.map(p => { const o = ovr(p), a = ageOf(p, G.date); return [o + (a <= 21 ? Math.max(0, p.pot - o) * 0.5 : 0) + (p.pos === 'GK' ? 4 : 0), p, a, o]; }).sort((x, y) => x[0] - y[0]);
  for (const [, p, a, o] of scored.slice(0, 6)) {
    if (c.playerIds.length - 1 < 20) break;
    const g = groupOf(p.pos); if (an.byGroup[g].length <= REQUIRED[g] - 1 && !hard) continue;
    if (p.lastMove && diffDays(p.lastMove, G.date) < 60 && !hard) continue;
    // loan out prospects
    if (a <= 23 && p.pot - o >= 3 && R.chance(0.6) && windowOpen(G)) {
      for (let t = 0; t < 8; t++) {
        const b = R.pick(clubList(G));
        if (!b || b.id === c.id || b.id === G.userClubId || b.playerIds.length > 28) continue;
        if (b.prestige > c.prestige - 3 || b.prestige < c.prestige - 40) continue;
        if (bandOk(G, b, o)) { executeLoan(G, p, b, 0, R.pick([0.5, 0.75, 1]), seasonEndDate(G)); return true; }
      }
    }
    // sell to a lesser club
    if (windowOpen(G) && o >= 45 && R.chance(0.6)) {
      for (let t = 0; t < 8; t++) {
        const b = R.pick(clubList(G));
        if (b.id === c.id || b.id === G.userClubId || b.playerIds.length > 29 || b.prestige > c.prestige + 3 || b.prestige < c.prestige - 40) continue;
        if (!bandOk(G, b, o)) continue;
        const fee = feeNice(Math.min((p.value || 0) * 0.85, b.transferBudget * 0.3)); const wage = V.wageDemand(G, p, b);
        if (wageBill(G, b) + wage > b.wageBudget || !playerAccepts(G, p, b, wage).ok) continue;
        executeTransfer(G, p, b, fee, wage, defaultYears(a)); return true;
      }
    }
    // release
    if (hard || a >= 28 || o < 55) { release(G, p, c); return true; }
  }
  return false;
}
let CL = null, CLG = null;
function clubList(G) { if (CLG !== G) { CL = Object.values(G.clubs); CLG = G; } return CL; }
function bandOk(G, b, o) { const T = getIndex(G).lvl[b.id] ?? 60; return o >= T - 12 && o <= T + 3; }

/** Release a player to free agency (contract terminated). */
export function release(G, p, c) {
  inval(c);
  removeFromClub(G, p); p.lastClubId = c ? c.id : p.lastClubId; p.clubId = null; p.contract = null; p.loan = null; p.listed = false;
  recordHistory(G, { playerId: p.id, name: p.name, from: c ? c.id : null, to: null, fee: 0, type: 'release', wage: 0 });
}

/** Top up small squads with free agents or generated youngsters. */
function fillSquad(G, c, ix, minSize = 19) {
  let guard = 0;
  while (c.playerIds.length < minSize && guard++ < 12) {
    const an = analyse(G, c);
    let g = GROUPS[0], bestW = -1; for (const gg of GROUPS) { const w = REQUIRED[gg] - an.byGroup[gg].length + R.float(0, 0.5); if (w > bestW) { bestW = w; g = gg; } }
    let done = false;
    const [i0, i1] = bandRange(ix.ovrs[g], an.T - 14, an.T - 1);
    for (let k = 0; k < 24 && i1 > i0; k++) {
      const p = G.players[ix.ids[g][R.int(i0, i1 - 1)]]; if (!p || p.clubId != null) continue;
      const r = C.signFreeAgent(G, p.id, c.id, {});
      if (r.ok) { done = true; announce(G, p, null, c, 0, 'free'); break; }
    }
    if (!done) Y.createRegen(G, c, { group: g, fallbackFill: true });
  }
}

/** Incoming bid for one of the user's players; returns true if created. */
function bidForUserPlayer(G, p, uc, clubs) {
  const val = p.value || V.marketValue(G, p), o = ovr(p), a = ageOf(p, G.date);
  let best = null;
  for (let t = 0; t < (p.listed ? 40 : 24); t++) {
    const b = R.pick(clubs);
    if (b.id === uc.id || b.id === p.clubId || b.playerIds.length > 33) continue;
    const key = `${p.id}-${b.id}`; if ((G.market.cool ||= {})[key] && G.market.cool[key] > G.date) continue;
    const an = analyse(G, b);
    if (o < an.T - 3 || o > an.T + 9) continue;
    if (b.prestige < uc.prestige - 25 && !p.listed) continue;
    const fee = feeNice(V.askingPrice(G, p) * R.float(0.8, 1.0));
    if (fee > b.transferBudget * 0.7) continue;
    const wage = V.wageDemand(G, p, b) * R.float(1.0, 1.12);
    if (wageBill(G, b) + wage > b.wageBudget) continue;
    if (!playerAccepts(G, p, b, wage, an).ok && !p.unhappy) continue;
    if (!best || b.prestige > best.b.prestige) best = { b, fee, wage };
  }
  if (!best) return false;
  const { b, fee, wage } = best;
  const rc = p.contract?.releaseClause;
  if (rc && b.transferBudget >= rc && R.chance(0.7)) {
    executeTransfer(G, p, b, rc, wage, defaultYears(a));
    pushMsg(G, { type: 'transfer', title: `${p.name} leaves: release clause triggered`, body: `${b.name} paid the ${fmtMoney(rc)} release clause and ${p.name} has joined them.` });
    return true;
  }
  const off = { id: G.nextIds.offer++, playerId: p.id, fromClubId: b.id, toClubId: uc.id, buyerId: b.id, sellerId: uc.id, direction: 'in', type: 'transfer', fee, wage, years: defaultYears(a), status: 'pending_user', created: G.date, expires: addDays(G.date, 5), round: 0 };
  G.market.offers.push(off);
  pushMsg(G, { type: 'offer', title: `${b.name} bid ${fmtMoney(fee)} for ${p.name}`, body: `${b.name} have offered ${fmtMoney(fee)} for ${p.name} (value ${fmtMoney(val)}). The offer expires on ${off.expires}.`, urgent: true, action: { kind: 'offer', ref: off.id } });
  return true;
}
function loanBidForUserPlayer(G, p, uc, clubs) {
  const o = ovr(p);
  for (let t = 0; t < 10; t++) {
    const b = R.pick(clubs); if (b.id === uc.id || b.id === G.userClubId || b.playerIds.length > 28) continue;
    const an = analyse(G, b); if (o < an.T - 8 || o > an.T + 3) continue;
    const off = { id: G.nextIds.offer++, playerId: p.id, fromClubId: b.id, toClubId: uc.id, buyerId: b.id, sellerId: uc.id, direction: 'in', type: 'loan', fee: feeNice((p.value || 0) * 0.04), wageShare: R.pick([0.5, 0.75, 1]), until: seasonEndDate(G), status: 'pending_user', created: G.date, expires: addDays(G.date, 5), round: 0 };
    G.market.offers.push(off);
    pushMsg(G, { type: 'offer', title: `${b.name} want ${p.name} on loan`, body: `${b.name} propose a loan until ${off.until} (they cover ${Math.round(off.wageShare * 100)}% of wages${off.fee ? ', fee ' + fmtMoney(off.fee) : ''}).`, urgent: false, action: { kind: 'offer', ref: off.id } });
    return true;
  }
  return false;
}

/** Daily market tick: offers, window open/close, AI-to-AI transfers, squad maintenance. */
export function daily(G) {
  const m = G.market; m.offers ||= []; m.history ||= [];
  const open = windowOpen(G);
  processOffers(G, open);
  if (open && !m.winOpen) { m.winOpen = true; getIndex(G, true); }
  if (!open && m.winOpen) { m.winOpen = false; closeWindow(G); }
  const clubs = clubList(G);
  if (open) {
    const ix = getIndex(G);
    const wi = windowInfo(G.date), { w, s } = windowWeights(wi.len), wt = w[Math.min(wi.idx, wi.len - 1)] / s;
    const mult = wi.summer ? 1 : 0.35;
    for (const c of clubs) {
      if (c.id === G.userClubId) continue;
      const kind = G.leagues[c.leagueId]?.kind || 'pool';
      const pAct = Math.min(0.9, (LAMBDA[kind] || 2) * mult * ATT * wt * (c.prestige >= 85 ? 0.95 : 1));
      if (R.next() < pAct) attemptBuy(G, c, ix);
      if (c.playerIds.length > (c.prestige >= 80 ? 31 : 29) && R.chance(0.1)) trimStep(G, c);
      if (c.playerIds.length < 19 && R.chance(0.5)) fillSquad(G, c, ix);
    }
    // bids for the user's players
    const uc = G.userClubId != null ? G.clubs[G.userClubId] : null;
    if (uc) {
      for (const id of [...uc.playerIds]) {
        const p = G.players[id]; if (!p || p.loan) continue;
        if (p.lastMove && diffDays(p.lastMove, G.date) < 90) continue;
        if (G.market.offers.some(o => o.playerId === id && !TERMINAL.has(o.status))) continue;
        const val = p.value || 0;
        let pr = (0.0012 + 0.006 * Math.min(1, val / 6e7)) * (p.listed ? 6 : 1) * (p.unhappy ? 2 : 1) * wt * wi.len * (wi.summer ? 1 : 0.5);
        if (val < 3e5) pr *= 0.2;
        if (R.next() < pr) bidForUserPlayer(G, p, uc, clubs);
        else if (G.market.loanList?.includes(id) && R.chance(0.04)) loanBidForUserPlayer(G, p, uc, clubs);
      }
    }
  } else if (G.date.slice(8) === '15' || R.chance(0.02)) {
    // outside windows: only top up tiny squads with free agents
    let ix = null;
    for (const c of clubs) if (c.playerIds.length < 17 && c.id !== G.userClubId) { ix ||= getIndex(G, true); fillSquad(G, c, ix, 18); }
  }
  return true;
}

function closeWindow(G) {
  for (const o of G.market.offers) if (!TERMINAL.has(o.status)) { o.status = 'expired'; }
  // enforce squad limits: release extras, fill tiny squads
  const ix = getIndex(G, true);
  for (const c of clubList(G)) {
    if (c.id === G.userClubId) continue;
    let guard = 0; while (c.playerIds.length > 35 && guard++ < 12) if (!trimStep(G, c, true)) break;
    if (c.playerIds.length < 18) fillSquad(G, c, ix, 19);
  }
  G.market.offers = G.market.offers.filter(o => !TERMINAL.has(o.status) || diffDays(o.updated || o.created, G.date) < 30);
}

// ---------------- offers ----------------
function msgOffer(G, o, title, body, urgent = false) { pushMsg(G, { type: 'offer', title, body, urgent, action: { kind: 'offer', ref: o.id } }); }
const pname = (G, o) => G.players[o.playerId]?.name || 'Player';

function processOffers(G, open) {
  for (const o of G.market.offers) {
    if (TERMINAL.has(o.status)) continue;
    const p = G.players[o.playerId];
    if (!p) { o.status = 'failed'; continue; }
    if (o.status === 'pending_user' && o.expires < G.date) { o.status = 'expired'; o.updated = G.date; continue; }
    if (o.direction === 'out' || o.direction === 'sell') {
      if (!open && o.status === 'pending_club') { o.status = 'expired'; o.updated = G.date; msgOffer(G, o, `Offer for ${p.name} lapsed`, 'The transfer window closed before the deal was completed.'); continue; }
      if (o.status === 'pending_club' && o.respondOn <= G.date) { o.direction === 'out' ? clubResponseOut(G, o, p) : clubResponseSell(G, o, p); }
    } else if (o.direction === 'in') {
      if (o.status === 'pending_ai' && o.respondOn <= G.date) aiResponseIn(G, o, p);
    }
  }
}

function playerNowBelongsElsewhere(G, o, p) { return p.clubId !== o.sellerId; }

function clubResponseOut(G, o, p) {
  const buyer = G.clubs[o.buyerId], seller = G.clubs[o.sellerId];
  if (!seller || playerNowBelongsElsewhere(G, o, p)) { o.status = 'failed'; o.updated = G.date; msgOffer(G, o, `Offer for ${p.name} failed`, 'The player is no longer available from that club.'); return; }
  if (o.type === 'loan') return loanResponseOut(G, o, p, buyer, seller);
  const ask = V.askingPrice(G, p), rank = squadRank(G, p), rc = p.contract?.releaseClause;
  const clause = rc && o.fee >= rc;
  const ratio = o.fee / Math.max(1, ask);
  const need = clause ? 0 : (sellerNeed(G, p, seller, buyer, rank) ?? 9);
  const bare = seller.playerIds.length <= 18;
  const lastMoveBlock = p.lastMove && diffDays(p.lastMove, G.date) < 120 && !p.listed;
  if (!clause && (bare || need >= 9 || lastMoveBlock) ) { o.status = 'rejected_club'; o.updated = G.date; o.reason = 'not_for_sale'; msgOffer(G, o, `${seller.name} rejected your bid for ${p.name}`, `${p.name} is not for sale at any price you can offer right now.`); return; }
  const need2 = Math.max(0.97, need);
  if (clause || ratio >= need2) return playerPhase(G, o, p, buyer, 'club accepted');
  if (ratio >= need2 * 0.78 && (o.round || 0) < 4) {
    o.counterFee = feeNice(ask * Math.max(need2, 0.99) * R.float(0.99, 1.05)); o.status = 'club_counter'; o.updated = G.date;
    msgOffer(G, o, `${seller.name} counter-offer for ${p.name}`, `${seller.name} want ${fmtMoney(o.counterFee)} for ${p.name} (you offered ${fmtMoney(o.fee)}).`, true); return;
  }
  o.status = 'rejected_club'; o.updated = G.date; o.reason = 'too_low';
  msgOffer(G, o, `${seller.name} rejected your bid for ${p.name}`, `${fmtMoney(o.fee)} is far below their valuation of ${fmtMoney(ask)}.`);
}

function loanResponseOut(G, o, p, buyer, seller) {
  const rank = squadRank(G, p), a = ageOf(p, G.date), val = p.value || 0;
  const ask = Math.round(val * (a <= 23 ? 0.03 : 0.06));
  if (rank < 8 && !p.listed && !G.market.loanList.includes(p.id)) { o.status = 'rejected_club'; o.reason = 'key_player'; o.updated = G.date; msgOffer(G, o, `${seller.name} refuse to loan ${p.name}`, 'He is an important part of their squad.'); return; }
  if (o.fee < ask * 0.7) { o.status = 'rejected_club'; o.reason = 'too_low'; o.updated = G.date; msgOffer(G, o, `${seller.name} want more for the loan of ${p.name}`, `They expect around ${fmtMoney(ask)} and wages covered.`); return; }
  if ((o.wageShare ?? 1) < 0.5) { o.status = 'rejected_club'; o.reason = 'wage_share'; o.updated = G.date; msgOffer(G, o, `${seller.name} insist on wage cover`, `They want you to pay at least half of ${p.name}'s wages.`); return; }
  if (leagueRep(G, buyer) < leagueRep(G, seller) - 25 && ovr(p) >= 78) { o.status = 'rejected_player'; o.reason = 'wants_bigger_club'; o.updated = G.date; msgOffer(G, o, `${p.name} refuses the loan`, 'He does not want to drop to that level.'); return; }
  return completeOffer(G, o, p, buyer);
}

function playerPhase(G, o, p, buyer, why) {
  const a = ageOf(p, G.date);
  const dem = C.freeAgentDemand(G, p.id, buyer.id);
  let wageDem = V.wageDemand(G, p, buyer) * 1.03;
  const wage = o.wage ?? wageDem; const years = o.years ?? defaultYears(a);
  const an = analyse(G, buyer);
  const pa = playerAccepts(G, p, buyer, wage, an);
  const seller = G.clubs[o.sellerId];
  if (!pa.ok) {
    o.status = 'rejected_player'; o.reason = pa.reason; o.updated = G.date;
    const why2 = pa.reason === 'wants_bigger_club' ? `${p.name} does not want to join a club at your level.` : pa.reason === 'no_playing_time' ? `${p.name} fears he will not get enough games.` : `${p.name} is not satisfied with the wages offered.`;
    msgOffer(G, o, `${p.name} rejects personal terms`, `${seller?.name || 'The club'} accepted ${fmtMoney(o.fee)} but ${why2}`, false); return;
  }
  if (wage < wageDem * 0.97) {
    o.round = (o.round || 0);
    o.playerRounds = (o.playerRounds || 0) + 1;
    if (o.playerRounds > 3 || wage < wageDem * 0.7) { o.status = 'rejected_player'; o.reason = 'wage_too_low'; o.updated = G.date; msgOffer(G, o, `${p.name} turns down your contract offer`, 'The wages on offer are far below his demands.'); return; }
    o.counterWage = near50(wageDem); o.counterYears = years; o.status = 'player_counter'; o.updated = G.date;
    msgOffer(G, o, `${p.name} wants more money`, `${seller?.name || 'The club'} agreed a fee of ${fmtMoney(o.fee)}. ${p.name} asks for €${o.counterWage.toLocaleString('en')} per week over ${years} years.`, true); return;
  }
  return completeOffer(G, o, p, buyer);
}

function completeOffer(G, o, p, buyer) {
  const seller = p.clubId != null ? G.clubs[p.clubId] : null;
  if (!windowOpen(G) && p.clubId != null) { o.status = 'expired'; o.updated = G.date; return false; }
  if (buyer.playerIds.length >= 40) { o.status = 'failed'; o.reason = 'squad_full'; o.updated = G.date; return false; }
  if (o.type === 'loan') {
    const share = o.wageShare ?? 1;
    executeLoan(G, p, buyer, o.fee, share, o.until || seasonEndDate(G));
  } else {
    if (buyer.transferBudget < o.fee) { o.status = 'failed'; o.reason = 'budget'; o.updated = G.date; msgOffer(G, o, `Deal for ${p.name} collapsed`, `${buyer.name} cannot afford ${fmtMoney(o.fee)} any more.`); return false; }
    executeTransfer(G, p, buyer, o.fee, o.wage, o.years, { releaseClause: o.releaseClause || null });
  }
  o.status = 'completed'; o.updated = G.date; o.completedOn = G.date;
  const involvesUser = buyer.id === G.userClubId || seller?.id === G.userClubId;
  if (involvesUser) {
    const incoming = buyer.id === G.userClubId;
    const title = o.type === 'loan' ? (incoming ? `${p.name} joins on loan` : `${p.name} loaned to ${buyer.name}`) : (incoming ? `${p.name} signs for ${buyer.name}` : `${p.name} sold to ${buyer.name}`);
    msgOffer(G, o, title, `${title}${o.fee ? ' for ' + fmtMoney(o.fee) : ''}.`);
  }
  return true;
}

function clubResponseSell(G, o, p) {
  const buyer = G.clubs[o.buyerId];
  if (p.clubId !== o.sellerId) { o.status = 'failed'; o.updated = G.date; return; }
  const an = analyse(G, buyer); const oo = ovr(p), a = ageOf(p, G.date), g = groupOf(p.pos);
  const useful = oo >= (an.byGroup[g][0] ?? 0) - 3 || an.byGroup[g].length < REQUIRED[g];
  const wage = V.wageDemand(G, p, buyer) * 1.05;
  if (o.type === 'loan') {
    if (!useful && oo < an.T - 8 || buyer.playerIds.length > 31) { o.status = 'rejected_club'; o.reason = 'not_interested'; o.updated = G.date; msgOffer(G, o, `${buyer.name} decline the loan of ${p.name}`, 'They do not need him.'); return; }
    return completeOffer(G, o, p, buyer);
  }
  const maxPay = Math.min(buyer.transferBudget * 0.6, (p.value || 0) * 1.0);
  if (!useful || buyer.playerIds.length > 33 || wageBill(G, buyer) + wage > buyer.wageBudget || !playerAccepts(G, p, buyer, wage, an).ok) { o.status = 'rejected_club'; o.reason = 'not_interested'; o.updated = G.date; msgOffer(G, o, `${buyer.name} are not interested in ${p.name}`, 'They turned down your offer.'); return; }
  if (o.fee <= maxPay) { o.wage = wage; return completeOffer(G, o, p, buyer); }
  if (maxPay >= (p.value || 0) * 0.5) { o.counterFee = feeNice(maxPay); o.status = 'club_counter'; o.updated = G.date; msgOffer(G, o, `${buyer.name} counter for ${p.name}`, `They will pay ${fmtMoney(o.counterFee)} (you asked ${fmtMoney(o.fee)}).`, true); return; }
  o.status = 'rejected_club'; o.reason = 'too_expensive'; o.updated = G.date; msgOffer(G, o, `${buyer.name} cannot afford ${p.name}`, 'Your asking price is too high for them.');
}

function aiResponseIn(G, o, p) {
  const buyer = G.clubs[o.buyerId]; if (p.clubId !== o.sellerId) { o.status = 'failed'; return; }
  const maxPay = Math.min(buyer.transferBudget * 0.7, V.askingPrice(G, p) * 1.15);
  const c = o.counterFee;
  if (c <= maxPay * 0.995) { o.fee = c; return completeIn(G, o, p, buyer); }
  if (c <= maxPay * 1.12 && (o.round || 0) < 3) {
    o.fee = feeNice((o.fee + c) / 2 > maxPay ? maxPay : (o.fee + c) / 2); o.round = (o.round || 0) + 1; o.status = 'pending_user'; o.expires = addDays(G.date, 4); o.updated = G.date;
    msgOffer(G, o, `${buyer.name} improve their bid for ${p.name}`, `${buyer.name} raised their offer to ${fmtMoney(o.fee)}.`, true); return;
  }
  o.status = 'withdrawn'; o.updated = G.date; (G.market.cool ||= {})[`${p.id}-${buyer.id}`] = addDays(G.date, 60);
  msgOffer(G, o, `${buyer.name} withdraw their interest in ${p.name}`, `They would not meet your price of ${fmtMoney(c)}.`);
}
function completeIn(G, o, p, buyer) {
  if (!windowOpen(G)) { o.status = 'expired'; return; }
  const uc = G.clubs[o.sellerId];
  const an = analyse(G, buyer);
  if (o.type !== 'loan' && (buyer.transferBudget < o.fee || !playerAccepts(G, p, buyer, o.wage, an).ok && !p.unhappy)) { o.status = 'failed'; o.updated = G.date; msgOffer(G, o, `Deal for ${p.name} fell through`, `${buyer.name} could not complete the move.`); return; }
  completeOffer(G, o, p, buyer);
}

/** Create an offer. For the user buying: {playerId, toClubId (default user club), fee, type, wage, years, wageShare, releaseClause}. */
export function makeOffer(G, { playerId, toClubId = G.userClubId, fee = 0, type = 'transfer', wage = null, years = null, wageShare = 1, releaseClause = null, until = null } = {}) {
  const p = G.players[playerId], buyer = G.clubs[toClubId];
  if (!p || !buyer) return { ok: false, reason: 'unknown' };
  if (G.userClubId == null) return { ok: false, reason: 'unemployed' };
  const a = ageOf(p, G.date);
  if (p.clubId == null) { // free agent
    return C.signFreeAgent(G, playerId, toClubId, { wage: wage ?? undefined, years: years ?? undefined });
  }
  if (!windowOpen(G)) return { ok: false, reason: 'window_closed' };
  if (p.clubId === toClubId) return { ok: false, reason: 'own_player' };
  if (G.market.offers.some(o => o.playerId === playerId && !TERMINAL.has(o.status) && o.direction !== 'in')) return { ok: false, reason: 'offer_exists' };
  if (p.loan) return { ok: false, reason: 'on_loan' };
  const userBuying = toClubId === G.userClubId, userSelling = p.clubId === G.userClubId;
  if (!userBuying && !userSelling) return { ok: false, reason: 'not_your_deal' };
  if (userBuying) {
    if (fee > buyer.transferBudget) return { ok: false, reason: 'budget' };
    if (buyer.playerIds.length >= 40) return { ok: false, reason: 'squad_full' };
    const w = wage ?? V.wageDemand(G, p, buyer);
    if (type !== 'loan' && wageBill(G, buyer) + w > buyer.wageBudget) return { ok: false, reason: 'wage_budget' };
  }
  const o = { id: G.nextIds.offer++, playerId, buyerId: toClubId, sellerId: p.clubId, fromClubId: toClubId, toClubId: p.clubId, direction: userBuying ? 'out' : 'sell', type, fee: Math.max(0, Math.round(fee)), wage: wage ?? (userBuying ? Math.round(V.wageDemand(G, p, buyer)) : null),
    years: years ?? defaultYears(a), wageShare: type === 'loan' ? wageShare : 1, releaseClause, until: type === 'loan' ? (until || seasonEndDate(G)) : null,
    status: 'pending_club', created: G.date, updated: G.date, respondOn: addDays(G.date, 1), round: 0 };
  G.market.offers.push(o);
  return { ok: true, offerId: o.id, respondOn: o.respondOn };
}

/** Respond to an offer: 'accept' | 'reject' | 'counter' (counterFee for fee, terms {wage, years} for player contract talks). */
export function respondToOffer(G, offerId, action, counterFee = null, terms = null) {
  const o = G.market.offers.find(x => x.id === offerId); if (!o) return { ok: false, reason: 'unknown_offer' };
  if (TERMINAL.has(o.status)) return { ok: false, reason: 'closed', status: o.status };
  const p = G.players[o.playerId]; if (!p) return { ok: false, reason: 'unknown_player' };
  if (o.direction === 'in') {
    if (action === 'reject') { o.status = 'rejected_club'; o.updated = G.date; (G.market.cool ||= {})[`${p.id}-${o.buyerId}`] = addDays(G.date, 45); return { ok: true, status: o.status }; }
    if (!windowOpen(G)) { o.status = 'expired'; return { ok: false, reason: 'window_closed' }; }
    if (o.status !== 'pending_user') return { ok: false, reason: 'not_awaiting_you', status: o.status };
    if (action === 'accept') {
      if (p.clubId !== o.sellerId) { o.status = 'failed'; return { ok: false, reason: 'player_gone' }; }
      const uc = G.clubs[o.sellerId];
      if (uc.playerIds.length <= 16) return { ok: false, reason: 'squad_too_small' };
      const buyer = G.clubs[o.buyerId]; const ok = completeIn(G, o, p, buyer);
      return { ok: o.status === 'completed', status: o.status };
    }
    if (action === 'counter') {
      if (!(counterFee > 0)) return { ok: false, reason: 'no_fee' };
      o.counterFee = Math.round(counterFee); o.status = 'pending_ai'; o.respondOn = addDays(G.date, 1); o.updated = G.date; return { ok: true, status: o.status };
    }
    return { ok: false, reason: 'bad_action' };
  }
  // user-initiated offers
  const buyer = G.clubs[o.buyerId];
  if (action === 'reject') { o.status = 'withdrawn'; o.updated = G.date; return { ok: true, status: o.status }; }
  if (o.status === 'club_counter') {
    if (action === 'accept') {
      o.fee = o.counterFee;
      if (o.direction === 'sell') { o.wage = V.wageDemand(G, p, buyer) * 1.05; return { ok: completeOffer(G, o, p, buyer), status: o.status }; }
      if (o.fee > buyer.transferBudget) { return { ok: false, reason: 'budget' }; }
      playerPhase(G, o, p, buyer, 'counter accepted'); return { ok: true, status: o.status };
    }
    if (action === 'counter') {
      if (!(counterFee > 0) || (o.round || 0) >= 4) return { ok: false, reason: 'negotiation_over' };
      o.fee = Math.round(counterFee); o.round = (o.round || 0) + 1; o.status = 'pending_club'; o.respondOn = addDays(G.date, 1); o.updated = G.date; return { ok: true, status: o.status };
    }
  }
  if (o.status === 'player_counter') {
    if (action === 'accept') { o.wage = o.counterWage; o.years = o.counterYears; return { ok: completeOffer(G, o, p, buyer), status: o.status }; }
    if (action === 'counter' && terms) { o.wage = terms.wage ?? o.wage; o.years = terms.years ?? o.years; return playerPhaseNow(G, o, p, buyer); }
  }
  return { ok: false, reason: 'bad_action', status: o.status };
}
function playerPhaseNow(G, o, p, buyer) { playerPhase(G, o, p, buyer, 'terms'); return { ok: true, status: o.status }; }

/** Withdraw one of the user's open offers. */
export function withdrawOffer(G, offerId) { return respondToOffer(G, offerId, 'reject'); }

/** Offers list with display data. filter {direction, active:true}. */
export function listOffers(G, { direction = null, activeOnly = false } = {}) {
  return G.market.offers.filter(o => (!direction || o.direction === direction) && (!activeOnly || !TERMINAL.has(o.status))).map(o => {
    const p = G.players[o.playerId];
    return { ...o, playerName: p?.name, buyerName: G.clubs[o.buyerId]?.name, sellerName: G.clubs[o.sellerId]?.name, active: !TERMINAL.has(o.status), awaitingUser: o.status === 'pending_user' || o.status === 'club_counter' || o.status === 'player_counter' };
  });
}

// ---------------- listing & shortlist ----------------
/** Toggle transfer-listing of one of the user's players; returns new state. */
export function listPlayer(G, id, flag = null) {
  const p = G.players[id]; if (!p) return null;
  p.listed = flag == null ? !p.listed : !!flag;
  const L = G.market.listed; const i = L.indexOf(id);
  if (p.listed && i < 0) L.push(id); if (!p.listed && i >= 0) L.splice(i, 1);
  return p.listed;
}
/** Toggle availability for loan. */
export function listForLoan(G, id, flag = null) {
  const L = (G.market.loanList ||= []); const i = L.indexOf(id);
  const on = flag == null ? i < 0 : !!flag;
  if (on && i < 0) L.push(id); if (!on && i >= 0) L.splice(i, 1);
  return on;
}
/** Toggle shortlist membership; returns true if now shortlisted. */
export function toggleShortlist(G, id) {
  const S = G.market.shortlist; const i = S.indexOf(id);
  if (i >= 0) { S.splice(i, 1); return false; } S.push(id); return true;
}
/** Shortlisted players as search rows. */
export function shortlistRows(G) { return G.market.shortlist.filter(id => G.players[id]).map(id => row(G, G.players[id], true)); }

// ---------------- search ----------------
const NORM = new WeakMap();
const strip = s => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
function normName(G, p) {
  let m = NORM.get(G); if (!m) { m = new Map(); NORM.set(G, m); }
  let v = m.get(p.id); if (v === undefined) { v = strip(`${p.name} ${p.first || ''} ${p.last || ''}`); m.set(p.id, v); }
  return v;
}
/** Estimated potential range [lo, hi] as seen by the user's scouts (exact when no hidden growth is left). */
export function potRange(G, p) {
  const o = ovr(p), a = ageOf(p, G.date);
  if (a >= 29 || p.pot <= o) return [o, o];
  const own = p.clubId === G.userClubId, ul = G.userClubId != null ? G.clubs[G.userClubId].leagueId : null;
  const c = p.clubId != null ? G.clubs[p.clubId] : null;
  const spread = own ? 2 : (c && c.leagueId === ul) ? 4 : 8;
  const shift = (hash01('scout', p.id, G.season) - 0.5) * spread; // true value always inside range
  const est = p.pot + shift;
  return [Math.max(o, Math.round(est - spread)), Math.min(99, Math.round(est + spread))];
}
function row(G, p, withAsk = false) {
  const a = ageOf(p, G.date), c = p.clubId != null ? G.clubs[p.clubId] : null, [pl, ph] = potRange(G, p);
  return { id: p.id, name: p.name, age: a, natId: p.natId, nat: G.nations?.[p.natId] || '', pos: p.pos, alt: p.alt, ovr: ovr(p), dyn: dynOvr(p), form: Math.round((p.form || 0) * 10) / 10,
    potLo: pl, potHi: ph, value: p.value || 0, wage: p.contract?.wage ?? 0, until: p.contract?.until ?? null, yearsLeft: p.contract ? Math.round(yearsLeft(p, G.date) * 10) / 10 : 0,
    clubId: p.clubId, club: c ? c.name : 'Free agent', leagueId: c ? c.leagueId : null, injured: !!p.injury, listed: !!p.listed, loan: !!p.loan, fitness: Math.round(p.fitness),
    shortlisted: G.market.shortlist.includes(p.id), ask: withAsk && c ? V.askingPrice(G, p) : undefined, freeAgent: p.clubId == null };
}
/** Filter/sort/paginate all players. Filters: text,pos(GK|DEF|MID|ATT or generic pos or array),ageMin,ageMax,ovrMin,ovrMax,valueMin,valueMax,leagueId,clubId,natId,expiring,freeAgents,listed,potMin,foot,hideOwn,sort(ovr|value|age|pot|wage|name),desc,page,pageSize. */
export function searchPlayers(G, f = {}) {
  const text = f.text ? strip(f.text.trim()) : '';
  const posSet = f.pos ? (Array.isArray(f.pos) ? f.pos : [f.pos]) : null;
  const leagues = f.leagueId ? (Array.isArray(f.leagueId) ? f.leagueId : [f.leagueId]) : null;
  const yNow = +G.date.slice(0, 4), mmdd = G.date.slice(5);
  const out = [];
  for (const id in G.players) {
    const p = G.players[id];
    if (f.freeAgents && p.clubId != null) continue;
    if (f.clubId != null && p.clubId !== f.clubId) continue;
    if (f.hideOwn && p.clubId === G.userClubId) continue;
    if (f.natId != null && p.natId !== f.natId) continue;
    if (f.listed && !p.listed) continue;
    if (f.valueMax != null && p.value > f.valueMax) continue;
    if (f.valueMin != null && p.value < f.valueMin) continue;
    if (f.foot && p.foot !== f.foot) continue;
    if (posSet && !posSet.some(s => s === p.pos || s === coarse(p.pos) || p.alt?.includes(s))) continue;
    if (leagues) { const c = p.clubId != null ? G.clubs[p.clubId] : null; if (!c || !leagues.includes(c.leagueId)) continue; }
    const by = +p.born.slice(0, 4), a = yNow - by - (mmdd < p.born.slice(5) ? 1 : 0);
    if (f.ageMin != null && a < f.ageMin) continue;
    if (f.ageMax != null && a > f.ageMax) continue;
    if (f.expiring && (!p.contract || yearsLeft(p, G.date) > 1)) continue;
    if (text && !normName(G, p).includes(text)) continue;
    const o = ovr(p);
    if (f.ovrMin != null && o < f.ovrMin) continue;
    if (f.ovrMax != null && o > f.ovrMax) continue;
    let ph = 0;
    if (f.potMin != null || f.sort === 'pot') { ph = potRange(G, p)[1]; if (f.potMin != null && ph < f.potMin) continue; }
    out.push([id, o, a, ph]);
  }
  const sort = f.sort || 'ovr', dir = f.desc === false ? -1 : 1;
  const key = sort === 'ovr' ? x => x[1] : sort === 'age' ? x => x[2] : sort === 'pot' ? x => x[3] : sort === 'value' ? x => G.players[x[0]].value : sort === 'wage' ? x => G.players[x[0]].contract?.wage || 0 : null;
  if (key) out.sort((x, y) => dir * (key(y) - key(x)) || (y[1] - x[1])); else out.sort((x, y) => dir * G.players[x[0]].name.localeCompare(G.players[y[0]].name));
  const size = f.pageSize || 30, page = f.page || 0;
  return { total: out.length, page, pages: Math.ceil(out.length / size), rows: out.slice(page * size, page * size + size).map(x => row(G, G.players[x[0]], true)) };
}
