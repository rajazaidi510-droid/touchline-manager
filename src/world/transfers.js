// Transfer market: AI-to-AI deals, bids for the user's players, user offers/loans, search, shortlist.
import { R, hash01 } from '../core/rng.js';
import { addDays, diffDays } from '../core/date.js';
import { clamp, fmtMoney } from '../core/util.js';
import { ovr, dynOvr } from '../engine/ratings.js';
const ageOf = (p, date) => ageFast(p.born, date);
import * as V from './valuation.js';
import * as C from './contracts.js';
import * as Y from './youth.js';
import * as F from './finance.js';
import { ageFast, syncTransferBudget as syncTB, pushMsg, pushNews, untilFor, yearsLeft, groupOf, GROUPS, REQUIRED, coarse, defaultYears, windowOpenOn, wageBill, movePlayer, removeFromClub } from './market_util.js';

const ATT = 1.9;               // attempts per intended move (many fail)
const LAMBDA = { playable: 3.3, hidden: 2.7, cupOnly: 2.3, pool: 2.0 };
const TERMINAL = new Set(['completed', 'rejected_club', 'rejected_player', 'withdrawn', 'expired', 'failed']);
const near50 = x => Math.max(50, Math.round(x / 50) * 50);
const feeNice = v => v < 1e6 ? Math.round(v / 1e4) * 1e4 : v < 1e7 ? Math.round(v / 1e5) * 1e5 : Math.round(v / 5e5) * 5e5;

/** Is the transfer window open on the current date? */
export function windowOpen(G) { return windowOpenOn(G.date); }

// ---------------- player pool index (cached per G) ----------------
// The player index is stored in G.market.ix (saved with the game) and rebuilt on a fixed 28-day calendar grid, so a loaded game continues identically.
const dayBucket = date => Math.floor(Date.parse(date + 'T00:00:00Z') / 86400000 / 28);
function getIndex(G, force = false) {
  let ix = G.market.ix;
  if (!force && ix && ix.bucket === dayBucket(G.date)) return ix;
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
  const out = { date: G.date, bucket: dayBucket(G.date), ids: {}, ovrs: {}, fa, lvl };
  for (const g of GROUPS) { lists[g].sort((a, b) => b[0] - a[0]); out.ids[g] = lists[g].map(x => x[1]); out.ovrs[g] = lists[g].map(x => x[0]); }
  fa.sort((a, b) => b[0] - a[0]);
  G.market.ix = out; return out;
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
  // Only blockbuster deals get their own message; the rest go into a weekly round-up (FM-style digest).
  if (fee >= 8e7) pushMsg(G, { type: 'transfer_news', title: `Blockbuster: ${p.name} to ${to.name}`, body: text + '.' });
  else if (fee >= 2.5e7 || (userLeague && fee >= 1e7 && type !== 'loan')) (G.market.digest ||= []).push({ text, fee, userLeague });
}

/** Flush the weekly transfer round-up into one inbox message. */
function flushDigest(G) {
  const d = G.market.digest; if (!d || !d.length) return;
  d.sort((a, b) => b.fee - a.fee);
  const lines = d.slice(0, 15).map(x => '• ' + x.text);
  if (d.length > 15) lines.push(`…and ${d.length - 15} more in the news feed.`);
  pushMsg(G, { type: 'transfer_news', title: `Transfer round-up: ${d.length} deal${d.length > 1 ? 's' : ''} this week`, body: lines.join('\n') });
  G.market.digest = [];
}

/** Execute a permanent transfer or free signing (all checks done by caller). opts: {releaseClause, bid (Bid), terms (Terms)}. */
function executeTransfer(G, p, buyer, fee, wage, years, { releaseClause = null, bid = null, terms = null } = {}) {
  const seller = p.clubId != null ? G.clubs[p.clubId] : null;
  inval(seller, buyer);
  const instAmt = Math.round(bid?.instalments?.amount || 0), instMonths = bid?.instalments?.months || 0;
  const nominal = fee + instAmt;
  if (seller) { seller.balance += fee; seller.transferBudget += fee * 0.7; seller.seasonFin.sales += fee; }
  buyer.balance -= fee; buyer.transferBudget -= fee + instAmt; buyer.seasonFin.purchases += fee;
  // sell-on percentages owed to former clubs are settled out of this sale
  if (seller && p.sellOn?.length) {
    for (const so of p.sellOn) {
      const payee = G.clubs[so.clubId]; const pay = Math.round(nominal * so.pct / 100); if (!payee || payee.id === seller.id || !(pay > 0)) continue;
      seller.balance -= pay; seller.seasonFin.sales -= pay; F.addIncome(G, payee.id, 'sales', pay); payee.transferBudget += pay * 0.7;
      if (payee.id === G.userClubId || seller.id === G.userClubId) pushMsg(G, { type: 'finance', title: `Sell-on fee: ${p.name}`, body: `${seller.name} pay ${payee.name} ${fmtMoney(pay)} (${so.pct}% sell-on clause).` });
    }
  }
  p.sellOn = null;
  const a = ageOf(p, G.date);
  const contract = { wage: near50(wage), until: untilFor(G.date, years ?? defaultYears(a)), releaseClause, signed: G.date };
  if (terms) { for (const k of ['appearanceFee', 'goalBonus', 'cleanSheetBonus', 'loyaltyBonus']) if (terms[k] > 0) contract[k] = Math.round(terms[k]); if (terms.role) contract.role = terms.role; }
  movePlayer(G, p, buyer.id, contract);
  p.lastClubId = seller ? seller.id : p.lastClubId;
  if (bid && seller) {
    if (instAmt > 0) F.schedulePayables(G, buyer.id, seller.id, instAmt, instMonths || 12, G.date, `inst:${p.id}`);
    if (bid.sellOn > 0) p.sellOn = [{ clubId: seller.id, pct: bid.sellOn }];
    const ids = (G.market.clauseIds ||= []);
    for (const ao of bid.addOns || []) {
      (p.clauses ||= []).push({ type: ao.type, threshold: ao.threshold || 1, amount: Math.round(ao.amount), payFrom: buyer.id, payTo: seller.id, paid: false, sinceDate: G.date, sinceSeason: G.season, prog: 0 });
      if (!ids.includes(p.id)) ids.push(p.id);
    }
  }
  if (terms && (terms.signingFee || terms.agentFee)) F.payOut(G, buyer.id, 'fees', (terms.signingFee || 0) + (terms.agentFee || 0));
  const rec = { playerId: p.id, name: p.name, from: seller ? seller.id : null, to: buyer.id, fee, type: seller ? 'transfer' : 'free', wage: p.contract.wage };
  let extra = '';
  if (bid && (instAmt || bid.addOns?.length || bid.sellOn)) {
    rec.total = nominal; rec.instalments = instAmt; rec.addOns = (bid.addOns || []).length; rec.addOnTotal = (bid.addOns || []).reduce((s, x) => s + x.amount, 0); rec.sellOn = bid.sellOn || 0;
    extra = ` (${[instAmt ? `${fmtMoney(instAmt)} in instalments` : '', rec.addOns ? `${fmtMoney(rec.addOnTotal)} in add-ons` : '', bid.sellOn ? `${bid.sellOn}% sell-on` : ''].filter(Boolean).join(', ')})`;
  }
  recordHistory(G, rec);
  announce(G, p, seller, buyer, fee, 'transfer', extra);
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
      { const st = aiStructure(fee, c); return executeTransfer(G, p, c, st.fee, wage, years, { bid: st.bid }); }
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

/** AI deals sometimes come with instalments, sell-ons or add-ons (same total value). Returns {fee (upfront), bid}. */
function aiStructure(fee, buyer) {
  if (fee < 3e6) return { fee, bid: null };
  const r = R.next();
  if (r < 0.22) { const up = R.float(0.55, 0.8), months = R.pick([12, 24, 24, 36]); return { fee: feeNice(fee * up), bid: mkBid(feeNice(fee * up), { instalments: { amount: feeNice(fee * (1 - up)), months } }) }; }
  if (r < 0.34) { const so = R.pick([10, 10, 15, 20]); return { fee: feeNice(fee * 0.93), bid: mkBid(feeNice(fee * 0.93), { sellOn: so }) }; }
  if (r < 0.44) { const up = R.float(0.82, 0.92); const ao = [{ type: R.pick(['apps', 'goals', 'ucl']), threshold: 25, amount: feeNice(fee * (1 - up)) }]; if (ao[0].type === 'ucl') ao[0].threshold = 1; if (ao[0].type === 'goals') ao[0].threshold = 10; return { fee: feeNice(fee * up), bid: mkBid(feeNice(fee * up), { addOns: ao }) }; }
  return { fee, bid: null };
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
  if (p.loan) { // a loaned-in player cannot be released: he goes back to his parent club
    const parent = G.clubs[p.loan.fromClubId]; inval(c, parent);
    removeFromClub(G, p);
    if (parent?.loanedOut) parent.loanedOut = parent.loanedOut.filter(x => x !== p.id);
    p.loan = null;
    if (parent) { p.clubId = parent.id; parent.playerIds.push(p.id); p.lastMove = G.date; return { ok: true, returned: true, reason: 'on_loan' }; }
    p.clubId = null; p.contract = null; p.listed = false; return { ok: true };
  }
  inval(c);
  removeFromClub(G, p); p.lastClubId = c ? c.id : p.lastClubId; p.clubId = null; p.contract = null; p.loan = null; p.listed = false;
  recordHistory(G, { playerId: p.id, name: p.name, from: c ? c.id : null, to: null, fee: 0, type: 'release', wage: 0 });
}

/** Top up small squads with free agents or generated youngsters. */
function fillSquad0(G, c, ix, minSize = 19, minGK = 0) {
  let guard = 0;
  while ((c.playerIds.length < minSize || (minGK && analyse(G, c).byGroup.GK.length < minGK)) && guard++ < 16) {
    const an = analyse(G, c);
    let g = GROUPS[0], bestW = -1; for (const gg of GROUPS) { const w = REQUIRED[gg] - an.byGroup[gg].length + R.float(0, 0.5); if (w > bestW) { bestW = w; g = gg; } }
    if (minGK && an.byGroup.GK.length < minGK) g = 'GK';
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

/** Top up a club's squad like an AI club would (free agents within the wage budget, else cheap youngsters): to `minSize` players incl. `minGK` goalkeepers. Returns the ids added. */
export function fillSquad(G, clubId, { minSize = 20, minGK = 2 } = {}) {
  const c = G.clubs[clubId]; if (!c) return [];
  const before = new Set(c.playerIds);
  fillSquad0(G, c, getIndex(G), Math.min(minSize, 39), minGK);
  return c.playerIds.filter(id => !before.has(id));
}
/** Keep the user's squad playable: when the Director of Football is delegated, or in an emergency (under 16 players), fill up to 20 incl. 2 keepers. */
function userSquadGuard(G) {
  const uc = G.clubs[G.userClubId]; if (!uc) return;
  const n = uc.playerIds.length, gk = uc.playerIds.reduce((t, id) => t + (G.players[id]?.pos === 'GK' ? 1 : 0), 0);
  const emergency = n < 16 || (n < 18 && gk < 1), dof = !!G.delegation?.transfers;
  if (!(emergency || (dof && (n < 20 || gk < 2)))) return;
  const added = fillSquad(G, uc.id, { minSize: 20, minGK: 2 });
  if (added.length) pushMsg(G, { type: 'transfer', title: emergency ? 'Squad emergency: players signed' : 'Director of Football: squad topped up', body: `${emergency ? 'Your squad had become too small to play. ' : ''}The club signed ${added.map(id => G.players[id]?.name).filter(Boolean).join(', ')} to bring the squad to ${uc.playerIds.length} players.` });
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
  let bid = mkBid(fee);
  if (fee >= 2e6) {
    const r = R.next();
    if (r < 0.28) { const up = R.float(0.55, 0.82), months = R.pick([12, 24, 24, 36]); bid = mkBid(feeNice(fee * up), { instalments: { amount: feeNice(fee * (1 - up) * 1.06), months } }); }
    else if (r < 0.42) { const up = R.float(0.8, 0.92); bid = mkBid(feeNice(fee * up), { addOns: [R.chance(0.5) ? { type: 'apps', threshold: 25, amount: feeNice(fee * (1 - up) * 1.3) } : { type: 'ucl', threshold: 1, amount: feeNice(fee * (1 - up) * 1.5) }] }); }
  }
  const off = { id: G.nextIds.offer++, playerId: p.id, fromClubId: b.id, toClubId: uc.id, buyerId: b.id, sellerId: uc.id, direction: 'in', type: 'transfer', fee: bid.fee, bid, wage, years: defaultYears(a), status: 'pending_user', created: G.date, expires: addDays(G.date, 5), round: 0 };
  G.market.offers.push(off);
  const dof = !!G.delegation?.transfers;
  pushMsg(G, { type: 'offer', title: `${b.name} bid ${fmtMoney(fee)} for ${p.name}`, body: `${b.name} have offered ${describeBid(bid)} for ${p.name} (value ${fmtMoney(val)}). The offer expires on ${off.expires}.`, urgent: !dof, action: { kind: 'offer', ref: off.id } });
  if (dof) dofRespondIn(G, off, p);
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
  if (new Date(G.date + 'T00:00:00Z').getUTCDay() === 1) flushDigest(G);
  const m = G.market; m.offers ||= []; m.history ||= [];
  const open = windowOpen(G);
  processOffers(G, open);
  if (G.market.delegated?.length) processDelegated(G);
  if (G.userClubId != null) userSquadGuard(G);
  if (G.delegation?.transfers && G.userClubId != null) for (const o of m.offers) if (o.direction === 'in' && o.status === 'pending_user' && G.players[o.playerId]) dofRespondIn(G, o, G.players[o.playerId]);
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
      if (c.playerIds.length < 19 && R.chance(0.5)) fillSquad0(G, c, ix);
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
    for (const c of clubs) if (c.playerIds.length < 17 && c.id !== G.userClubId) { ix ||= getIndex(G, true); fillSquad0(G, c, ix, 18); }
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
    if (c.playerIds.length < 18) fillSquad0(G, c, ix, 19);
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
    if (o.v2 && (o.status === 'club_accepted' || o.status === 'club_counter' || o.status === 'player_counter') && o.expires && o.expires < G.date) { o.status = 'expired'; o.updated = G.date; msgOffer(G, o, `Deal for ${p.name} lapsed`, 'The negotiation went cold and the deal is off.'); continue; }
    if (o.v2 && o.status === 'pending_club') { if (!open && p.clubId != null) { o.status = 'expired'; o.updated = G.date; msgOffer(G, o, `Bid for ${p.name} lapsed`, 'The transfer window closed.'); } else if (o.respondOn <= G.date) clubResponseV2(G, o, p); continue; }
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
    { const c = feeNice(ask * Math.max(need2, 0.99) * (1 + 0.04 * hash01('open', p.id, o.id))); o.counterFee = Math.max(o.fee, o.counterFee > 0 ? Math.min(o.counterFee, c) : c); } o.status = 'club_counter'; o.updated = G.date;
    msgOffer(G, o, `${seller.name} counter-offer for ${p.name}`, `${seller.name} want ${fmtMoney(o.counterFee)} for ${p.name} (you offered ${fmtMoney(o.fee)}).`, true); return;
  }
  o.status = 'rejected_club'; o.updated = G.date; o.reason = 'too_low';
  msgOffer(G, o, `${seller.name} rejected your bid for ${p.name}`, `${fmtMoney(o.fee)} is far below their valuation of ${fmtMoney(ask)}.`);
}

function loanResponseOut(G, o, p, buyer, seller) {
  const rank = squadRank(G, p), a = ageOf(p, G.date), val = p.value || 0;
  const ask = Math.round(val * (a <= 23 ? 0.03 : 0.06) * (1 + Math.max(0, ovr(p) - 75) * 0.06));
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
    if (buyer.id === G.userClubId) {
      syncTB(G, buyer);
      if (buyer.transferBudget < o.fee) { o.status = 'failed'; o.reason = 'budget'; o.updated = G.date; msgOffer(G, o, `Loan of ${p.name} collapsed`, `${buyer.name} cannot afford the loan fee any more.`); return false; }
      if (wageBill(G, buyer) + (p.contract?.wage || 0) * share > buyer.wageBudget) { o.status = 'failed'; o.reason = 'wage_budget'; o.updated = G.date; msgOffer(G, o, `Loan of ${p.name} collapsed`, `His wages no longer fit your wage budget.`); return false; }
    }
    if (p.loan || p.clubId == null) { o.status = 'failed'; o.updated = G.date; return false; }
    executeLoan(G, p, buyer, o.fee, share, o.until || seasonEndDate(G));
  } else {
    if (buyer.transferBudget < o.fee + (o.bid?.instalments?.amount || 0)) { o.status = 'failed'; o.reason = 'budget'; o.updated = G.date; msgOffer(G, o, `Deal for ${p.name} collapsed`, `${buyer.name} cannot afford ${fmtMoney(o.fee)} any more.`); return false; }
    executeTransfer(G, p, buyer, o.fee, o.wage, o.years, { releaseClause: o.releaseClause || null, bid: o.bid || null });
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
  const cb = o.counterBid || mkBid(o.counterFee || o.fee);
  const maxPay = Math.min(buyer.transferBudget * 0.7, V.askingPrice(G, p) * 1.15);
  const c = bidEff(G, p, cb, buyer);
  const upfrontOk = cb.fee + (cb.instalments?.amount || 0) <= buyer.transferBudget * 0.7;
  if (c <= maxPay * 0.995 && upfrontOk) { o.bid = cb; o.fee = cb.fee; return completeIn(G, o, p, buyer); }
  if (c <= maxPay * 1.12 && (o.round || 0) < 3) {
    const cur = bidEff(G, p, o.bid || mkBid(o.fee), buyer), target = Math.max(cur, Math.min(maxPay, (cur + c) / 2)), k = target / Math.max(1, c);
    o.bid = scaleBid(cb, k); o.fee = o.bid.fee; o.round = (o.round || 0) + 1; o.status = 'pending_user'; o.expires = addDays(G.date, 4); o.updated = G.date;
    msgOffer(G, o, `${buyer.name} improve their bid for ${p.name}`, `${buyer.name} raised their offer to ${describeBid(o.bid)}.`, !G.delegation?.transfers);
    if (G.delegation?.transfers) dofRespondIn(G, o, p);
    return;
  }
  o.status = 'withdrawn'; o.updated = G.date; (G.market.cool ||= {})[`${p.id}-${buyer.id}`] = addDays(G.date, 60);
  msgOffer(G, o, `${buyer.name} withdraw their interest in ${p.name}`, `They would not meet your price of ${describeBid(cb)}.`);
}
function completeIn(G, o, p, buyer) {
  if (!windowOpen(G)) { o.status = 'expired'; return; }
  const uc = G.clubs[o.sellerId];
  const an = analyse(G, buyer);
  if (o.type !== 'loan' && (buyer.transferBudget < o.fee + (o.bid?.instalments?.amount || 0) || !playerAccepts(G, p, buyer, o.wage, an).ok && !p.unhappy)) { o.status = 'failed'; o.updated = G.date; msgOffer(G, o, `Deal for ${p.name} fell through`, `${buyer.name} could not complete the move.`); return; }
  completeOffer(G, o, p, buyer);
}

/** Create an offer. For the user buying: {playerId, toClubId (default user club), fee, type, wage, years, wageShare, releaseClause}. */
export function makeOffer(G, { playerId, toClubId = G.userClubId, fee = 0, type = 'transfer', wage = null, years = null, wageShare = 1, releaseClause = null, until = null } = {}) {
  const p = G.players[playerId], buyer = G.clubs[toClubId];
  if (!p || !buyer) return { ok: false, reason: 'unknown' };
  if (G.userClubId == null) return { ok: false, reason: 'unemployed' };
  for (const x of [fee, wage, years, wageShare]) if (x != null && !(typeof x === 'number' && Number.isFinite(x))) return { ok: false, reason: 'invalid' };
  if (fee < 0 || (wage != null && wage <= 0)) return { ok: false, reason: 'invalid' };
  wageShare = clamp(wageShare ?? 1, 0, 1);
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
    syncTB(G, buyer);
    if (fee > buyer.transferBudget) return { ok: false, reason: 'budget' };
    if (buyer.playerIds.length >= 40) return { ok: false, reason: 'squad_full' };
    if (type !== 'loan' && fee <= 0) return { ok: false, reason: 'too_low' };
    const w = type === 'loan' ? (p.contract?.wage ?? V.wageDemand(G, p, buyer)) * wageShare : (wage ?? V.wageDemand(G, p, buyer));
    if (wageBill(G, buyer) + w > buyer.wageBudget) return { ok: false, reason: 'wage_budget' };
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
  if (o.v2 && o.direction === 'out') return respondV2(G, o, action, counterFee, terms);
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
      const cb = counterFee && typeof counterFee === 'object' ? normBid(counterFee) : normBid(mkBid(counterFee));
      if (!(cb.fee > 0)) return { ok: false, reason: 'no_fee' };
      o.counterBid = cb; o.counterFee = cb.fee; o.status = 'pending_ai'; o.respondOn = addDays(G.date, 1); o.updated = G.date; return { ok: true, status: o.status };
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
    return { ...o, playerName: p?.name, buyerName: G.clubs[o.buyerId]?.name, sellerName: G.clubs[o.sellerId]?.name, active: !TERMINAL.has(o.status), awaitingUser: o.status === 'pending_user' || o.status === 'club_counter' || o.status === 'player_counter' || o.status === 'club_accepted' };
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


// =====================================================================================================
// v2: two-stage negotiation (club fee with Bid, then player Terms), add-ons, sell-ons, delegation
// =====================================================================================================
const ADDON_TYPES = ['apps', 'goals', 'intlCaps', 'ucl', 'league'];
const sigmoid = x => 1 / (1 + Math.exp(-x));
const nearMoney = v => (v < 1e5 ? Math.round(v / 1e3) * 1e3 : v < 1e6 ? Math.round(v / 1e4) * 1e4 : v < 1e7 ? Math.round(v / 1e5) * 1e5 : Math.round(v / 5e5) * 5e5);

/** Build a Bid: {fee, instalments:{amount, months}, addOns:[{type, threshold, amount}], sellOn (0..50)}. */
export function mkBid(fee = 0, x = {}) { return normBid({ fee, instalments: x.instalments, addOns: x.addOns, sellOn: x.sellOn }); }
const ADDON_MAX = { apps: 75, goals: 30, intlCaps: 20, ucl: 1, league: 1 };
const finite = (x, d = 0) => (typeof x === 'number' || (typeof x === 'string' && x.trim() !== '')) && Number.isFinite(+x) ? +x : d;
/** True if a raw Bid is unusable (null, non-object, or numeric fields that are not finite numbers / are negative). */
export function bidInvalid(b) {
  if (!b || typeof b !== 'object' || Array.isArray(b)) return true;
  const bad = v => v !== undefined && v !== null && !(typeof v === 'number' && Number.isFinite(v));
  if (bad(b.fee) || b.fee < 0 || bad(b.sellOn)) return true;
  const inst = b.instalments;
  if (inst != null) { if (typeof inst !== 'object' || bad(inst.amount) || bad(inst.months) || inst.amount < 0) return true; }
  if (b.addOns != null) { if (!Array.isArray(b.addOns)) return true; for (const x of b.addOns) if (!x || typeof x !== 'object' || bad(x.amount) || bad(x.threshold) || x.amount < 0) return true; }
  return false;
}
/** Sanitise a Bid (clamps ranges, drops invalid add-ons). */
export function normBid(b) {
  b = b && typeof b === 'object' ? b : {};
  const inst = b.instalments && typeof b.instalments === 'object' ? b.instalments : {}; const amount = Math.max(0, Math.round(finite(inst.amount)));
  const addOns = (Array.isArray(b.addOns) ? b.addOns : []).filter(x => x && ADDON_TYPES.includes(x.type) && finite(x.amount) > 0).slice(0, 6)
    .map(x => ({ type: x.type, threshold: clamp(Math.round(finite(x.threshold, 1)), 1, ADDON_MAX[x.type]), amount: Math.round(finite(x.amount)) }));
  return { fee: Math.max(0, Math.round(finite(b.fee))), instalments: { amount, months: amount > 0 ? clamp(Math.round(finite(inst.months, 12)), 1, 60) : 0 }, addOns, sellOn: clamp(Math.round(finite(b.sellOn)), 0, 50) };
}
/** Cap the add-ons of a Bid to 55% of the asking price in total (scaled down proportionally). */
function capBid(G, p, bid) {
  const ask = p.clubId != null ? V.askingPrice(G, p) : 0, lim = 0.55 * ask;
  const tot = bid.addOns.reduce((t, x) => t + x.amount, 0);
  if (tot > lim) { const k = tot > 0 ? lim / tot : 0; bid.addOns = bid.addOns.map(x => ({ ...x, amount: Math.round(x.amount * k) })).filter(x => x.amount > 0); }
  return bid;
}
/** Money the buyer commits on a Bid for budget purposes: fee + instalments + likely value of add-ons. */
function outlay(G, p, buyer, bid) { let v = bid.fee + (bid.instalments?.amount || 0); for (const ao of bid.addOns || []) v += ao.amount * addOnProb(G, p, buyer, ao); return v; }
const scaleBid = (b, k) => normBid({ fee: feeNice(b.fee * k), instalments: { amount: feeNice((b.instalments?.amount || 0) * k), months: b.instalments?.months }, addOns: (b.addOns || []).map(x => ({ ...x, amount: feeNice(x.amount * k) })), sellOn: b.sellOn });
/** Nominal total of a Bid (fee + instalments + all add-ons). */
export const bidNominal = b => (b.fee || 0) + (b.instalments?.amount || 0) + (b.addOns || []).reduce((s, x) => s + x.amount, 0);
/** Short human description of a Bid. */
export function describeBid(b) {
  const parts = [fmtMoney(b.fee)];
  if (b.instalments?.amount > 0) parts.push(`${fmtMoney(b.instalments.amount)} over ${b.instalments.months} months`);
  if (b.addOns?.length) parts.push(`${b.addOns.length} add-on${b.addOns.length > 1 ? 's' : ''} worth up to ${fmtMoney(b.addOns.reduce((s, x) => s + x.amount, 0))}`);
  if (b.sellOn > 0) parts.push(`${b.sellOn}% sell-on`);
  return parts.join(' + ');
}

/** Probability that an add-on is eventually earned, given the player's age/level and the buying club. */
export function addOnProb(G, p, buyer, ao) {
  const a = ageOf(p, G.date), o = ovr(p), an = analyse(G, buyer), T = an.T;
  const start = clamp(0.55 + (o - T) / 10, 0.1, 0.95) * (a >= 34 ? 0.8 : 1);
  const eApps = 38 * start * 2.5;
  const gr = { ST: .42, LW: .26, RW: .26, CAM: .22, LM: .18, RM: .18, CM: .08, CDM: .04, CB: .05, GK: 0 }[p.pos] ?? .04;
  const thr = ao.threshold || 1;
  switch (ao.type) {
    case 'apps': return thr > eApps * 1.5 ? 0 : clamp(sigmoid((eApps - thr) / (0.25 * eApps + 4)), 0, 0.97);
    case 'goals': { const e = eApps * gr * (1 + (o - T) / 25); return e <= 0.01 || thr > e * 2.2 ? 0 : clamp(sigmoid((e - thr) / (0.35 * e + 1.2)), 0, 0.95); }
    case 'intlCaps': { const p0 = clamp((o - 68) / 16, 0.02, 0.9); return clamp(p0 / (1 + thr / 12) + Math.min(0.4, ((p.intl?.caps || 0) / Math.max(1, thr)) * 0.3), 0, 0.95); }
    case 'ucl': return clamp(Math.pow(clamp((buyer.prestige - 62) / 30, 0.03, 0.9), 1.1), 0.03, 0.9);
    case 'league': return clamp((buyer.prestige - 80) / 25, 0.01, 0.5);
    default: return 0.1;
  }
}
/** Value (euros) a selling club puts on a Bid: fee 100%, instalments ~90%, add-ons by probability, sell-on a small plus. */
export function bidEff(G, p, bid, buyer) {
  const m = bid.instalments?.months || 0;
  let v = bid.fee + (bid.instalments?.amount || 0) * clamp(0.95 - 0.0045 * m, 0.8, 0.94);
  for (const ao of bid.addOns || []) v += ao.amount * addOnProb(G, p, buyer, ao);
  if (bid.sellOn > 0) { const a = ageOf(p, G.date); v += bid.sellOn / 100 * (p.value || 0) * 0.15 * (a <= 23 ? 1 : a <= 27 ? 0.5 : a <= 28 ? 0.15 : 0); }
  return v;
}

/** Stage-1 numbers for the bid screen: {value, asking, minAcceptable:null, maxFee, suggested:Bid, ...}. */
export function bidTerms(G, playerId, buyerId = G.userClubId) {
  const p = G.players[playerId], buyer = G.clubs[buyerId]; if (!p) return null;
  syncTB(G, buyer);
  const fa = p.clubId == null; const value = p.value || V.marketValue(G, p);
  const asking = fa ? 0 : V.askingPrice(G, p);
  const maxFee = fa ? 0 : Math.max(5e5, nearMoney(asking * 3));
  return { playerId, value, asking, minAcceptable: null, maxFee, suggested: mkBid(asking), freeAgent: fa, releaseClause: p.contract?.releaseClause ?? null, listed: !!p.listed,
    yearsLeft: Math.round(yearsLeft(p, G.date) * 10) / 10, transferBudget: buyer ? Math.round(buyer.transferBudget) : 0, windowOpen: windowOpen(G), sellOnMax: 50, instalmentMonthsMax: 60,
    addOnTypes: { apps: [10, 20, 30, 50, 75], goals: [5, 10, 15, 20, 30], intlCaps: [1, 5, 10, 20], ucl: [1], league: [1] } };
}

function preBid(G, p, buyer, bid) {
  if (G.userClubId == null || !buyer) return { ok: false, reason: 'unemployed' };
  if (p.clubId === buyer.id) return { ok: false, reason: 'own_player' };
  if (p.clubId != null && !windowOpen(G)) return { ok: false, reason: 'window_closed' };
  if (p.loan) return { ok: false, reason: 'on_loan' };
  if (G.market.offers.some(o => o.playerId === p.id && !TERMINAL.has(o.status) && o.direction !== 'in' && o.buyerId === buyer.id)) return { ok: false, reason: 'offer_exists' };
  if (buyer.playerIds.length >= 40) return { ok: false, reason: 'squad_full' };
  syncTB(G, buyer);
  if (outlay(G, p, buyer, bid) > buyer.transferBudget) return { ok: false, reason: 'budget' };
  return { ok: true };
}

/** Stage 1: submit a club bid. Selling club answers next day (status club_accepted | club_counter | rejected_club). Returns {ok, offerId, reason}. */
export function startTransferBid(G, playerId, bid, opts = {}) {
  const p = G.players[playerId]; const buyer = G.clubs[opts.toClubId ?? G.userClubId]; if (!p || !buyer) return { ok: false, reason: 'unknown' };
  if (bidInvalid(bid)) return { ok: false, reason: 'invalid' };
  bid = normBid(bid);
  const fa = p.clubId == null;
  if (fa) bid = mkBid(0);
  else { if (!(bid.fee > 0)) return { ok: false, reason: 'too_low' }; capBid(G, p, bid); }
  const pre = preBid(G, p, buyer, bid); if (!pre.ok) return pre;
  const o = { id: G.nextIds.offer++, playerId, buyerId: buyer.id, sellerId: p.clubId, fromClubId: buyer.id, toClubId: p.clubId, direction: 'out', type: 'transfer', v2: true, stage: 1,
    fee: bid.fee, bid, status: 'pending_club', created: G.date, updated: G.date, respondOn: G.date, round: 0, playerRound: 0, wage: null, years: null, delegated: opts.delegated ?? null };
  G.market.offers.push(o);
  if (fa) { o.status = 'club_accepted'; o.stage = 2; o.expires = addDays(G.date, 14); return { ok: true, offerId: o.id, status: o.status, stage: 2 }; }
  return { ok: true, offerId: o.id, respondOn: o.respondOn, status: o.status, stage: 1 };
}

const msgFor = (G, o, title, body, urgent) => msgOffer(G, o, title, body, urgent && !o.delegated);

const MAX_CLUB_ROUNDS = 6;
function clubResponseV2(G, o, p) {
  const buyer = G.clubs[o.buyerId], seller = G.clubs[o.sellerId];
  if (!seller || p.clubId !== o.sellerId) { o.status = 'failed'; o.updated = G.date; msgFor(G, o, `Bid for ${p.name} failed`, 'The player is no longer available from that club.'); return; }
  o.round = (o.round || 0) + 1;
  const bid = o.bid, rank = squadRank(G, p), ask = V.askingPrice(G, p, { rank }), rc = p.contract?.releaseClause;
  const clause = rc && bid.fee >= rc;
  const need = clause ? 0 : sellerNeed(G, p, seller, buyer, rank);
  const bare = seller.playerIds.length <= 18, lastMoveBlock = p.lastMove && diffDays(p.lastMove, G.date) < 120 && !p.listed;
  const reject = (reason, body) => { o.status = 'rejected_club'; o.reason = reason; o.updated = G.date; msgFor(G, o, `${seller.name} rejected your bid for ${p.name}`, body); };
  if (!clause && (bare || need == null || lastMoveBlock)) return reject('not_for_sale', `${p.name} is not for sale at any price you can offer right now.`);
  let required = ask * Math.max(0.97, need || 0) * (1 + 0.06 * (hash01('bidmood', p.id, o.id) - 0.5));
  if (seller.balance < 0) required *= 0.94; if (seller.prestige >= 85) required *= 1.03;
  // The club's walk-away price is fixed when talks open: a weekly value bump must never push their demand up mid-negotiation.
  if (o.reserve > 0) required = Math.min(required, o.reserve); else o.reserve = required;
  let eff = bidEff(G, p, bid, buyer);
  const wantUp = 0.5 * required; if (bid.fee < wantUp) eff -= (wantUp - bid.fee) * 0.5;      // clubs dislike mostly-deferred money
  const ratio = eff / Math.max(1, required);
  const prevD = o.demand || 0, prevEff = o.lastEff || 0; o.lastEff = eff;
  // Accept: release clause, their reservation price met, or the bid is within touching distance of what they last asked for.
  if (clause || (bid.fee >= 0.5 * required && (ratio >= 1 || (prevD && eff >= prevD * 0.985)))) {
    o.status = 'club_accepted'; o.stage = 2; o.updated = G.date; o.expires = addDays(G.date, 10);
    msgFor(G, o, `${seller.name} accept your bid for ${p.name}`, `${seller.name} agreed ${describeBid(bid)}. Now negotiate personal terms with ${p.name}.`, true); return;
  }
  if (ratio >= 0.75 && o.round < MAX_CLUB_ROUNDS) {
    let D;
    if (!prevD) D = required * (1 + (ratio > 0.95 ? 0.02 : 0.05) + 0.04 * hash01('open', p.id, o.id));   // opening position: a little above their real price
    else {
      const improved = eff > prevEff * 1.01;
      if (!improved) { o.stalls = (o.stalls || 0) + 1; if (o.stalls >= 2) return reject('talks_ended', `${seller.name} have walked away. You kept offering the same money.`); }
      // Meet the buyer part of the way, never below their walk-away price, never above what they asked last time.
      const give = improved ? 0.22 + 0.2 * hash01('give', p.id, o.id) : 0;
      D = Math.min(prevD, Math.max(required, prevD - give * Math.max(0, prevD - eff)));
    }
    o.demand = D;
    let inst = bid.instalments.amount; const months = bid.instalments.months;
    if (inst * 0.9 > 0.35 * D) inst = feeNice(0.35 * D / 0.9);
    const addons = (bid.addOns || []).map(x => ({ ...x }));
    const aoVal = addons.reduce((s, x) => s + x.amount * addOnProb(G, p, buyer, x), 0);
    const soVal = bid.sellOn > 0 ? bidEff(G, p, { ...bid, fee: 0, instalments: { amount: 0, months: 0 }, addOns: [] }, buyer) : 0;
    const instEff = inst * clamp(0.95 - 0.0045 * months, 0.8, 0.94);
    let fee = feeNice(Math.max(bid.fee, 0.5 * required, D - instEff - aoVal - soVal));
    if (o.counterFee > 0 && fee > o.counterFee) fee = Math.max(bid.fee, o.counterFee);   // headline figure never goes up between rounds
    if (fee <= bid.fee && inst <= bid.instalments.amount) {                               // nothing left to ask for: take the deal
      o.status = 'club_accepted'; o.stage = 2; o.updated = G.date; o.expires = addDays(G.date, 10);
      msgFor(G, o, `${seller.name} accept your bid for ${p.name}`, `${seller.name} agreed ${describeBid(bid)}. Now negotiate personal terms with ${p.name}.`, true); return;
    }
    const last = o.round >= MAX_CLUB_ROUNDS - 1 || (prevD && D <= required * 1.001);
    o.finalCounter = !!last;
    o.counterBid = normBid({ fee, instalments: { amount: inst, months }, addOns: addons, sellOn: bid.sellOn });
    o.counterFee = fee; o.status = 'club_counter'; o.updated = G.date; o.expires = addDays(G.date, 10);
    msgFor(G, o, `${seller.name} ${last ? 'final offer' : 'counter-offer'} for ${p.name}`, `${seller.name} want ${describeBid(o.counterBid)} for ${p.name} (you offered ${describeBid(bid)}).${last ? ' They say this is as low as they will go.' : ''}`, true); return;
  }
  return reject(o.round >= MAX_CLUB_ROUNDS ? 'talks_ended' : 'too_low', o.round >= MAX_CLUB_ROUNDS ? `${seller.name} have lost patience and walked away from the talks.` : `${describeBid(bid)} is far below their valuation of ${fmtMoney(ask)}.`);
}

/** Revise your bid after a counter (or accept it with acceptCounter). Same flow: answer next day. */
export function reviseBid(G, offerId, bid) {
  const o = G.market.offers.find(x => x.id === offerId); if (!o || !o.v2 || o.direction !== 'out') return { ok: false, reason: 'unknown_offer' };
  if (o.status !== 'club_counter') return { ok: false, reason: 'not_awaiting_you', status: o.status };
  if ((o.round || 0) >= MAX_CLUB_ROUNDS) { o.status = 'rejected_club'; o.reason = 'talks_ended'; return { ok: false, reason: 'negotiation_over' }; }
  if (bidInvalid(bid)) return { ok: false, reason: 'invalid' };
  bid = normBid(bid); const buyer = G.clubs[o.buyerId], pl = G.players[o.playerId];
  if (!(bid.fee > 0) && pl?.clubId != null) return { ok: false, reason: 'too_low' };
  if (pl) capBid(G, pl, bid);
  syncTB(G, buyer);
  if (pl ? outlay(G, pl, buyer, bid) > buyer.transferBudget : bid.fee + bid.instalments.amount > buyer.transferBudget) return { ok: false, reason: 'budget' };
  o.bid = bid; o.fee = bid.fee; o.status = 'pending_club'; o.respondOn = G.date; o.updated = G.date; o.counterBid = null;
  return { ok: true, offerId, respondOn: o.respondOn, status: o.status };
}

/** Accept the club's counter-bid: fee agreed, moves to stage 2 (player contract). */
export function acceptCounter(G, offerId) {
  const o = G.market.offers.find(x => x.id === offerId); if (!o || !o.v2 || o.direction !== 'out') return { ok: false, reason: 'unknown_offer' };
  if (o.status !== 'club_counter' || !o.counterBid) return { ok: false, reason: 'no_counter', status: o.status };
  const buyer = G.clubs[o.buyerId], cb = o.counterBid, pl = G.players[o.playerId];
  syncTB(G, buyer);
  if ((pl ? outlay(G, pl, buyer, cb) : cb.fee + cb.instalments.amount) > buyer.transferBudget) return { ok: false, reason: 'budget' };
  o.bid = cb; o.fee = cb.fee; o.counterBid = null; o.status = 'club_accepted'; o.stage = 2; o.updated = G.date; o.expires = addDays(G.date, 10);
  return { ok: true, status: o.status, stage: 2 };
}

function respondV2(G, o, action, arg, terms) {
  if (action === 'reject') { o.status = 'withdrawn'; o.updated = G.date; return { ok: true, status: o.status }; }
  if (o.status === 'club_counter') {
    if (action === 'accept') return acceptCounter(G, o.id);
    if (action === 'counter') return reviseBid(G, o.id, arg && typeof arg === 'object' ? arg : (typeof arg === 'number' && Number.isFinite(arg) ? mkBid(arg) : null));
  }
  if (o.status === 'player_counter' && action === 'accept' && o.counterTerms) { const r = proposeContract(G, o.id, o.counterTerms); return { ok: r.status === 'completed', ...r }; }
  if ((o.status === 'club_accepted' || o.status === 'player_counter') && action === 'counter' && terms) { const r = proposeContract(G, o.id, terms); return { ok: r.status === 'completed', ...r }; }
  return { ok: false, reason: 'bad_action', status: o.status };
}

// ---------- stage 2: player contract ----------
/** What the player wants from a club: {terms: Terms, ranges, willing, reason, value, wageBudgetRoom}. */
export function contractDemand(G, playerId, clubId = G.userClubId) {
  const p = G.players[playerId], buyer = G.clubs[clubId]; if (!p || !buyer) return null;
  const a = ageOf(p, G.date), o = ovr(p), value = p.value || V.marketValue(G, p);
  let wage, years, willing = true, reason = null;
  if (p.clubId == null) { const d = C.freeAgentDemand(G, playerId, clubId); wage = d.wage; years = d.years; willing = d.willing; reason = d.reason; }
  else { wage = near50(V.wageDemand(G, p, buyer) * 1.03); years = defaultYears(a); }
  let role = C.deservedRole(G, p, buyer.id);
  const agentFee = o >= 68 ? Math.round(Math.max(value * 0.025, wage * 6) / 1e4) * 1e4 : 0;
  const pa = playerAccepts(G, p, buyer, wage, analyse(G, buyer));
  if (!pa.ok && pa.reason === 'wants_bigger_club') { willing = false; reason = reason || pa.reason; }
  if (!pa.ok && pa.reason === 'no_playing_time' && ROLES_IDX(role) < 3) role = 'first'; // he asks for a promise of regular football
  const terms = { wage, years, signingFee: 0, loyaltyBonus: 0, appearanceFee: 0, goalBonus: 0, cleanSheetBonus: 0, releaseClause: null, agentFee, role };
  return { terms, ranges: C.termRanges(wage, value), willing, reason, value, wageBudgetRoom: Math.round(buyer.wageBudget - wageBill(G, buyer)), currentWage: p.contract?.wage ?? 0, playerAge: a };
}

/** Stage 2: propose personal terms after the club agreed. Returns {ok, status:'completed'|'player_counter'|'rejected_player', counter?: Terms, reason, round, maxRounds:3}. */
export function proposeContract(G, offerId, terms) {
  if (!C.termsValid(terms)) return { ok: false, status: 'error', reason: 'invalid' };
  const o = G.market.offers.find(x => x.id === offerId); if (!o || !o.v2 || o.direction !== 'out') return { ok: false, status: 'error', reason: 'unknown_offer' };
  if (o.status !== 'club_accepted' && o.status !== 'player_counter') return { ok: false, status: 'error', reason: 'not_stage_two', offerStatus: o.status };
  const p = G.players[o.playerId], buyer = G.clubs[o.buyerId]; if (!p || !buyer) return { ok: false, status: 'error', reason: 'unknown' };
  if (p.clubId !== o.sellerId) { o.status = 'failed'; return { ok: false, status: 'error', reason: 'player_gone' }; }
  if (p.clubId != null && !windowOpen(G)) { o.status = 'expired'; return { ok: false, status: 'error', reason: 'window_closed' }; }
  if (buyer.playerIds.length >= 40) return { ok: false, status: 'error', reason: 'squad_full' };
  const dem = contractDemand(G, p.id, buyer.id), t = C.fullTerms(terms, dem.terms, { value: dem.value, wageRef: dem.terms.wage, agentMin: 0.5 * dem.terms.agentFee }), bid = o.bid;
  if (t.wage < dem.ranges.wage.min * 0.5) return { ok: false, status: 'error', reason: 'wage_invalid' };
  syncTB(G, buyer);
  if (bid.fee + bid.instalments.amount > buyer.transferBudget) return { ok: false, status: 'error', reason: 'budget' };
  if (wageBill(G, buyer) + t.wage > buyer.wageBudget) return { ok: false, status: 'error', reason: 'wage_budget' };
  o.playerRound = (o.playerRound || 0) + 1; const round = o.playerRound; o.terms = t; o.updated = G.date;
  const reject = reason => { o.status = 'rejected_player'; o.reason = reason; msgFor(G, o, `${p.name} rejects personal terms`, REJ[reason] || 'He turned down your contract offer.'); return { ok: true, status: 'rejected_player', reason, round, maxRounds: 3 }; };
  const an = analyse(G, buyer);
  const pa = p.clubId == null ? { ok: true } : playerAccepts(G, p, buyer, C.packageWeekly(t, p.pos), an);
  const target0 = dem.terms.wage * (1 - 0.015 * (round - 1));
  const agentF = d => (dem.terms.agentFee > 0 ? 1 - 0.05 * Math.max(0, dem.terms.agentFee - d.agentFee) / dem.terms.agentFee : 1);
  let ratio = C.packageWeekly(t, p.pos) / target0 * C.roleFactor(t.role, dem.terms.role) * agentF(t);
  if (t.releaseClause && t.releaseClause <= (p.value || 0) * 1.5) ratio *= 1.02;
  const yrsP = ageOf(p, G.date) <= 28 ? 3 : 1; if (t.years < yrsP) ratio *= 1 - 0.03 * (yrsP - t.years);
  let wantRole = null;
  if (!pa.ok) {
    if (pa.reason === 'wants_bigger_club' && ratio < 1.35) return reject('wants_bigger_club');
    if (pa.reason === 'no_playing_time' && ROLES_IDX(t.role) < 3) wantRole = 'first';
    else if (pa.reason === 'wage_too_low') ratio *= 0.9;
  }
  if (!wantRole && (ratio >= 1 || (ratio >= 0.97 && round >= 3))) return completeV2(G, o, p, buyer, t, round);
  if (ratio < 0.7 && !wantRole) return reject('insulted');
  if (round >= 3) return reject('talks_broken');
  // counter-offer: same package, wage raised to the player's price, role corrected
  const counterRole = wantRole || (ROLES_IDX(t.role) >= ROLES_IDX(dem.terms.role) ? t.role : dem.terms.role);
  const tgt = dem.terms.wage * (round === 1 ? 1.03 : 1.01) * (1 - 0.015 * round);
  const bonusEq = C.packageWeekly({ ...t, wage: 0, role: counterRole }, p.pos, t.years);
  const agentFee = dem.terms.agentFee > 0 && t.agentFee < dem.terms.agentFee * 0.6 ? dem.terms.agentFee : t.agentFee;
  const c = { ...t, role: counterRole, agentFee, wage: Math.max(t.wage, near50(Math.max(0, tgt / agentF({ agentFee }) / (t.releaseClause && t.releaseClause <= (p.value || 0) * 1.5 ? 1.02 : 1) - bonusEq))), years: ageOf(p, G.date) <= 28 ? Math.max(t.years, 3) : t.years };
  o.status = 'player_counter'; o.counterTerms = c; o.expires = addDays(G.date, 10);
  const why = wantRole ? 'wants a guaranteed role' : 'wants better terms';
  if (!o.delegated) msgOffer(G, o, `${p.name} counter-offer`, `${p.name} ${why}: €${c.wage.toLocaleString('en')} per week for ${c.years} years.`, false);
  return { ok: true, status: 'player_counter', counter: c, reason: wantRole ? 'wants_role' : 'wants_more', round, maxRounds: 3 };
}
const ROLES_IDX = r => C.ROLES.indexOf(r);
const REJ = { insulted: 'The offer was an insult and he has ended talks.', talks_broken: 'Talks have broken down after too many rounds.', wants_bigger_club: 'He does not want to join a club at your level.' };

function completeV2(G, o, p, buyer, t, round) {
  const bid = o.bid; syncTB(G, buyer);
  if (p.clubId != null && bid.fee + bid.instalments.amount > buyer.transferBudget) { o.status = 'failed'; o.reason = 'budget'; return { ok: false, status: 'error', reason: 'budget' }; }
  executeTransfer(G, p, buyer, bid.fee, t.wage, t.years, { releaseClause: t.releaseClause, bid, terms: t });
  o.status = 'completed'; o.updated = G.date; o.completedOn = G.date; o.wage = t.wage; o.years = t.years;
  const seller = G.clubs[o.sellerId];
  msgOffer(G, o, `${p.name} signs for ${buyer.name}`, `${p.name} has joined ${buyer.name}${seller ? ' from ' + seller.name : ' on a free transfer'}: ${describeBid(bid)}, €${t.wage.toLocaleString('en')} per week until ${p.contract.until.slice(0, 4)}.`);
  return { ok: true, status: 'completed', reason: 'signed', round, maxRounds: 3, contract: p.contract };
}

// ---------- delegation: Director of Football ----------
const cost = b => b.fee + (b.instalments?.amount || 0) + 0.5 * (b.addOns || []).reduce((s, x) => s + x.amount, 0);
/** Hand a target to the Director of Football: he negotiates both stages over the next days within {maxFee, maxWage} and reports by inbox. */
export function delegateTransfer(G, playerId, { maxFee = 0, maxWage = 0 } = {}) {
  const p = G.players[playerId]; if (!p) return { ok: false, reason: 'unknown_player' };
  if (G.userClubId == null) return { ok: false, reason: 'unemployed' };
  if (typeof maxFee !== 'number' || typeof maxWage !== 'number' || !Number.isFinite(maxFee) || !Number.isFinite(maxWage) || maxFee < 0 || maxWage <= 0) return { ok: false, reason: 'invalid' };
  if (p.loan) return { ok: false, reason: 'on_loan' };
  if (p.clubId === G.userClubId) return { ok: false, reason: 'own_player' };
  const list = (G.market.delegated ||= []);
  if (list.some(d => d.playerId === playerId && !d.done)) return { ok: false, reason: 'already_delegated' };
  if (p.clubId != null && !windowOpen(G)) return { ok: false, reason: 'window_closed' };
  const d = { id: list.reduce((m, x) => Math.max(m, x.id), 0) + 1, playerId, maxFee: Math.round(maxFee), maxWage: Math.round(maxWage), started: G.date, rounds: 0, offerId: null, done: false, result: null };
  list.push(d);
  return { ok: true, id: d.id };
}
/** Cancel an active delegated negotiation (withdraws its offer). */
export function cancelDelegation(G, id) {
  const d = (G.market.delegated || []).find(x => x.id === id); if (!d || d.done) return { ok: false, reason: 'unknown' };
  const o = d.offerId != null ? G.market.offers.find(x => x.id === d.offerId) : null; if (o && !TERMINAL.has(o.status)) { o.status = 'withdrawn'; o.updated = G.date; }
  d.done = true; d.result = 'cancelled'; d.finished = G.date; return { ok: true };
}
/** Delegated negotiations (active first) for the UI. */
export function listDelegations(G) { return (G.market.delegated || []).map(d => ({ ...d, playerName: G.players[d.playerId]?.name })); }

function dofEnd(G, d, ok, title, body) {
  if (!ok && d.offerId != null) { const o = G.market.offers.find(x => x.id === d.offerId); if (o && !TERMINAL.has(o.status)) { o.status = 'withdrawn'; o.updated = G.date; } }
  d.done = true; d.result = ok ? 'completed' : 'failed'; d.finished = G.date; pushMsg(G, { type: 'transfer', title: `Director of Football: ${title}`, body, action: { kind: 'offer', ref: d.offerId } }); }
function processDelegated(G) {
  for (const d of G.market.delegated) {
    if (d.done) continue;
    try { stepDelegated(G, d); } catch (e) { dofEnd(G, d, false, 'negotiation aborted', 'Something went wrong with the talks.'); }
  }
  G.market.delegated = G.market.delegated.filter(d => !d.done || diffDays(d.finished || G.date, G.date) < 30);
}
function stepDelegated(G, d) {
  const p = G.players[d.playerId], buyer = G.clubs[G.userClubId];
  if (!p || !buyer) return dofEnd(G, d, false, 'cancelled', 'The target is no longer available.');
  const name = p.name; syncTB(G, buyer);
  const lim = Math.min(d.maxFee, buyer.transferBudget, Math.max(0, buyer.balance));   // never spend cash the club does not have
  if (diffDays(d.started, G.date) > 25) { const o0 = G.market.offers.find(x => x.id === d.offerId); if (o0 && !TERMINAL.has(o0.status)) { o0.status = 'withdrawn'; } return dofEnd(G, d, false, `${name} talks dragged on`, `We could not finish the deal for ${name} in time.`); }
  let o = d.offerId != null ? G.market.offers.find(x => x.id === d.offerId) : null;
  if (!o) {
    const bt = bidTerms(G, p.id);
    if (!bt.freeAgent && bt.asking * 0.75 > lim) return dofEnd(G, d, false, `${name} is too expensive`, `${p.clubId != null ? G.clubs[p.clubId].name : 'The club'} value ${name} at around ${fmtMoney(bt.asking)}, above your limit of ${fmtMoney(lim)}.`);
    const fee = bt.freeAgent ? 0 : Math.min(lim, feeNice(bt.asking * 0.9));
    const r = startTransferBid(G, p.id, mkBid(fee), { delegated: d.id });
    if (!r.ok) return dofEnd(G, d, false, `could not open talks for ${name}`, `Reason: ${r.reason}.`);
    d.offerId = r.offerId; o = G.market.offers.find(x => x.id === r.offerId);
  }
  switch (o.status) {
    case 'pending_club': return;
    case 'club_counter': {
      const cb = o.counterBid;
      if (cost(cb) <= lim) { acceptCounter(G, o.id); break; }
      if (d.rounds >= 3) return dofEnd(G, d, false, `${name}: club wants too much`, `${G.clubs[o.sellerId]?.name} insist on ${describeBid(cb)}, over your limit of ${fmtMoney(lim)}.`);
      const nf = Math.min(lim, feeNice((o.bid.fee + cost(cb)) / 2));
      if (nf <= o.bid.fee) return dofEnd(G, d, false, `${name}: club wants too much`, `${G.clubs[o.sellerId]?.name} want ${describeBid(cb)}; our limit is ${fmtMoney(lim)}.`);
      d.rounds++; reviseBid(G, o.id, mkBid(nf)); return;
    }
    case 'rejected_club': case 'withdrawn': case 'failed': case 'expired': return dofEnd(G, d, false, `${name} deal collapsed`, `${G.clubs[o.sellerId]?.name || 'The club'} turned us down (${o.reason || o.status}).`);
    case 'rejected_player': return dofEnd(G, d, false, `${name} refused terms`, `The club agreed ${describeBid(o.bid)} but the player would not agree a contract (${o.reason}).`);
    case 'completed': return dofEnd(G, d, true, `signed ${name}`, `${name} joined for ${describeBid(o.bid)} on €${(o.wage || 0).toLocaleString('en')} per week.`);
  }
  if (o.status === 'club_accepted' || o.status === 'player_counter') {
    const dem = contractDemand(G, p.id, buyer.id);
    let t = o.status === 'player_counter' ? o.counterTerms : dem.terms;
    for (let i = 0; i < 3; i++) {
      const room = buyer.wageBudget - wageBill(G, buyer);
      const w = Math.min(t.wage, d.maxWage, room);
      if (w < t.wage * (i === 0 ? 0.6 : 0.85)) return dofEnd(G, d, false, `${name}: wage too high`, `${name} wants about €${t.wage.toLocaleString('en')} per week; your limit is €${Math.min(d.maxWage, Math.round(room)).toLocaleString('en')}.`);
      if (o.bid.fee + t.agentFee + t.signingFee > buyer.balance) return dofEnd(G, d, false, `${name}: cannot afford`, `The club cannot cover the fee and agent costs for ${name} from its cash balance.`);
      const r = proposeContract(G, o.id, { ...t, wage: near50(w) });
      if (r.status === 'completed') return dofEnd(G, d, true, `signed ${name}`, `${name} joined for ${describeBid(o.bid)} on €${(o.wage || 0).toLocaleString('en')} per week until ${p.contract.until.slice(0, 4)}.`);
      if (r.status === 'player_counter') { t = r.counter; continue; }
      return dofEnd(G, d, false, `${name} refused terms`, `${name} would not agree a contract (${r.reason}).`);
    }
    return dofEnd(G, d, false, `${name} refused terms`, 'Talks over wages broke down.');
  }
}

/** DoF answers an incoming bid for a user player (delegation.transfers): accept >= 1.3x value (1.8x for key players), counter, or reject. */
function dofRespondIn(G, o, p) {
  const buyer = G.clubs[o.buyerId]; const val = Math.max(1, p.value || V.marketValue(G, p));
  const eff = bidEff(G, p, o.bid || mkBid(o.fee), buyer);
  const uc = G.clubs[o.sellerId]; const key = squadRank(G, p) < 11;
  const ratio = eff / val; let verdict, body;
  if (uc.playerIds.length <= 17) { verdict = 'reject'; body = 'our squad is too small to sell.'; }
  else if (ratio >= (key ? 1.8 : 1.3)) { verdict = 'accept'; body = `the offer was ${Math.round(ratio * 100)}% of his value.`; }
  else if (!key && ratio >= 0.95 && (o.round || 0) < 3) { verdict = 'counter'; body = `asked for 130% of his value (${fmtMoney(nearMoney(val * 1.3))}).`; }
  else { verdict = 'reject'; body = key ? 'he is a key player for us.' : 'the offer was too low.'; }
  const act = verdict === 'accept' ? respondToOffer(G, o.id, 'accept') : verdict === 'counter' ? respondToOffer(G, o.id, 'counter', mkBid(nearMoney(val * 1.3))) : respondToOffer(G, o.id, 'reject');
  const failed = verdict === 'accept' && !act.ok;
  const word = failed ? 'accepted but could not be completed' : verdict === 'accept' ? 'accepted' : verdict === 'counter' ? 'countered' : 'rejected';
  pushMsg(G, { type: 'transfer', title: `Director of Football: bid for ${p.name} ${word}`, body: `${buyer.name} bid ${describeBid(o.bid || mkBid(o.fee))} for ${p.name}. Decision: ${word} (${failed ? act.reason || act.status : body})`, action: { kind: 'offer', ref: o.id } });
}
