// Club finances: wages, gate, TV, commercial, prize money, summaries. Owner: WORLD
import { R } from '../core/rng.js';
import { clamp, sum } from '../core/util.js';
import { month, dayOfMonth } from '../core/date.js';

const WAGE_SHARE = 0.58;      // wage bill / revenue used by the data generator
const OTHER_COST = 0.30;      // stadium, staff, youth, travel as share of revenue
const TV_MERIT = 0.25, TV_FACILITY = 0.25;   // share of the TV pool (rest is equal share)

/** Blank per-season finance record. */
export const blankFin = () => ({ tv: 0, gate: 0, commercial: 0, prize: 0, sales: 0, wages: 0, purchases: 0, other: 0 });
const fin = c => (c.seasonFin ||= blankFin());

/** Estimated annual revenue of a club (cached on the club, refreshed at season rollover). */
export function revEst(G, c) {
  if (!c.revEst) c.revEst = Math.round((c.wageBudget * 52) / WAGE_SHARE);
  return c.revEst;
}
const leagueOf = (G, c) => G.leagues[c.leagueId];
const isLeagueKind = (G, c) => { const k = leagueOf(G, c)?.kind; return k === 'playable'; };

/** Credit prize money to a club. */
export function addPrize(G, clubId, amount, label = '') {
  const c = G.clubs[clubId]; if (!c || !amount) return;
  amount = Math.round(amount); c.balance += amount; fin(c).prize += amount;
  (c.prizeLog ||= []).push({ date: G.date, amount, label }); if (c.prizeLog.length > 40) c.prizeLog.shift();
}
/** Generic income/expense adjuster for other modules. */
export function addIncome(G, clubId, kind, amount) { const c = G.clubs[clubId]; if (!c) return; c.balance += amount; fin(c)[kind] = (fin(c)[kind] || 0) + amount; }

function gateAnnualEst(G, c) { return c.capacity * 0.9 * c.ticketPrice * 0.82 * 23; }
function commercialAnnual(G, c) {
  const L = leagueOf(G, c), rev = revEst(G, c);
  if (!L || L.kind !== 'playable') return rev * 0.9;
  const n = L.clubIds.length || 18;
  const tvAvg = (L.tvPool || 0) / n;
  return Math.max(0.12 * rev, 0.85 * (rev - tvAvg - gateAnnualEst(G, c)));
}
/** Weekly wage bills per club id (loan wages split by wageShare). */
export function wageBills(G) {
  const bill = {};
  for (const p of Object.values(G.players)) {
    if (p.clubId == null || !p.contract) continue;
    const w = p.contract.wage || 0;
    if (p.loan && G.clubs[p.loan.fromClubId]) {
      const s = p.loan.wageShare ?? 0.5;
      bill[p.clubId] = (bill[p.clubId] || 0) + w * s; bill[p.loan.fromClubId] = (bill[p.loan.fromClubId] || 0) + w * (1 - s);
    } else bill[p.clubId] = (bill[p.clubId] || 0) + w;
  }
  return bill;
}

/** Weekly finance tick (Mondays): wages, running costs, commercial income, TV installments, debt rules. */
export function weekly(G) {
  const bills = wageBills(G);
  const payTv = (month(G.date) <= 5 || month(G.date) >= 8) && dayOfMonth(G.date) <= 7;
  const tvShares = payTv ? tvInstallments(G) : null;
  for (const c of Object.values(G.clubs)) {
    const f = fin(c), rev = revEst(G, c), L = leagueOf(G, c);
    c.wageBill = Math.round(bills[c.id] || 0);
    const wages = c.wageBill; c.balance -= wages; f.wages += wages;
    const other = Math.round((rev * OTHER_COST) / 52); c.balance -= other; f.other = (f.other || 0) + other;
    const comm = Math.round(commercialAnnual(G, c) / 52); c.balance += comm; f.commercial += comm;
    if (L && L.kind !== 'playable' && L.kind !== 'pool') {   // no matchday engine for these clubs: accrue gate flat
      const g = Math.round((rev * 0.1) / 52); c.balance += g; f.gate += g;
    }
    if (tvShares && tvShares[c.id]) { const t = Math.round(tvShares[c.id]); c.balance += t; f.tv += t; }
    // debt rules
    if (c.balance < 0) {
      const cap = Math.max(0, c.balance + 0.1 * rev);
      c.transferBudget = Math.min(c.transferBudget, cap);
      if (c.balance < -0.25 * rev) c.transferBudget = 0;
    }
    const ownerFloor = -0.6 * rev;
    if (c.id !== G.userClubId && c.balance < ownerFloor) c.balance = Math.round(-0.25 * rev);   // AI owners inject cash
  }
}

/** Installments of TV money for the month: equal share + facility fees (merit part is paid at season end). */
function tvInstallments(G) {
  const out = {};
  for (const L of Object.values(G.leagues)) {
    if (!(L.tvPool > 0) || L.kind === 'pool') continue;
    const ids = L.clubIds.filter(id => G.clubs[id]); if (!ids.length) continue;
    const pool = L.tvPool, eq = (pool * (1 - TV_MERIT - TV_FACILITY)) / ids.length;
    const tot = sum(ids, id => Math.pow(G.clubs[id].prestige, 2));
    for (const id of ids) {
      const fac = (pool * TV_FACILITY * Math.pow(G.clubs[id].prestige, 2)) / tot;
      out[id] = (eq + fac) / 10;
    }
  }
  return out;
}

/** Pay the merit share of a league's TV pool by final position (call at season end). rows = ranked table rows. */
export function payMerit(G, leagueId, rows) {
  const L = G.leagues[leagueId]; if (!L || !(L.tvPool > 0) || !rows?.length) return;
  const n = rows.length, pool = L.tvPool * TV_MERIT;
  const w = rows.map((_, i) => n - i), tot = sum(w);
  rows.forEach((r, i) => { const c = G.clubs[r.clubId]; if (!c) return; const a = Math.round((pool * w[i]) / tot); c.balance += a; fin(c).tv += a; });
}

/** Gate receipts and attendance for the home club of a played match. */
export function onMatch(G, fixture, report) {
  const c = G.clubs[fixture.home]; if (!c) return null;
  const comp = G.comps[fixture.compId];
  if (fixture.neutral || !comp || comp.type === 'intercontinental') return null;
  let pos = 0.5;
  const t = comp.table?.[c.id];
  if (comp.type === 'league' && t) {
    const n = Object.keys(comp.table).length || 1; let better = 0;
    for (const k in comp.table) if (comp.table[k].pts > t.pts) better++;
    pos = 1 - better / Math.max(1, n - 1);
  }
  const cf = comp?.type === 'europe' ? 1.35 : comp?.type === 'cup' ? 0.92 : 1;
  const fill = clamp(0.58 + 0.3 * (c.prestige / 100) + 0.07 * (pos - 0.5) * 2 + (comp?.type === 'europe' ? 0.06 : 0) + R.normal(0, 0.025), 0.4, 1);
  const att = Math.round(c.capacity * fill);
  const income = Math.round(att * c.ticketPrice * 0.82 * cf);
  c.balance += income; fin(c).gate += income;
  fixture.attendance = att;
  if (report) report.attendance = att;
  return { attendance: att, income };
}

/** Finance overview of a club for the UI. */
export function clubFinanceSummary(G, clubId) {
  const c = G.clubs[clubId]; if (!c) return null;
  const f = fin(c), rev = revEst(G, c), bills = c.wageBill ?? Math.round(sum(c.playerIds, id => G.players[id]?.contract?.wage || 0));
  const income = { tv: f.tv, gate: f.gate, commercial: f.commercial, prize: f.prize, sales: f.sales };
  income.total = sum(Object.values(income));
  const expenses = { wages: f.wages, purchases: f.purchases, other: f.other || 0 };
  expenses.total = sum(Object.values(expenses));
  const status = c.balance < -0.25 * rev ? 'crisis' : c.balance < 0 ? 'debt' : c.balance < 0.1 * rev ? 'tight' : 'healthy';
  return {
    clubId, balance: c.balance, transferBudget: Math.round(c.transferBudget), wageBudget: c.wageBudget, wageBill: bills,
    wageRatio: c.wageBudget ? bills / c.wageBudget : 0, wageHeadroom: c.wageBudget - bills, estRevenue: rev, status,
    income, expenses, net: income.total - expenses.total, history: (c.finHistory || []).slice(-5),
    recentPrizes: (c.prizeLog || []).slice(-8),
  };
}
