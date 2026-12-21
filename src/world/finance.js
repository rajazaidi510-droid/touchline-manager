// Club finances: wages, gate, TV, commercial, prize money, summaries. Owner: WORLD
import { R } from '../core/rng.js';
import { clamp, sum } from '../core/util.js';
import { month, dayOfMonth } from '../core/date.js';
import { pushMsg, syncTransferBudget } from './market_util.js';

const WAGE_SHARE = 0.58;      // wage bill / revenue used by the data generator
const OTHER_COST = 0.30;      // stadium, staff, youth, travel as share of revenue
const TV_MERIT = 0.25, TV_FACILITY = 0.25;   // share of the TV pool (rest is equal share)

/** Blank per-season finance record. */
export const blankFin = () => ({ tv: 0, gate: 0, commercial: 0, prize: 0, sales: 0, wages: 0, purchases: 0, other: 0, bonuses: 0, fees: 0, instalmentsOut: 0, instalmentsIn: 0, addOnsOut: 0, addOnsIn: 0 });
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
  payPayables(G); checkClauses(G); checkPromises(G);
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
    if (c.id === G.userClubId) syncTransferBudget(G, c);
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
  if (report) { matchBonuses(G, fixture, report); trackPromises(G, fixture, report); }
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
  const income = { tv: f.tv, gate: f.gate, commercial: f.commercial, prize: f.prize, sales: f.sales, instalments: f.instalmentsIn || 0, addOns: f.addOnsIn || 0 };
  income.total = sum(Object.values(income));
  const expenses = { wages: f.wages, purchases: f.purchases, other: f.other || 0, bonuses: f.bonuses || 0, fees: f.fees || 0, instalments: f.instalmentsOut || 0, addOns: f.addOnsOut || 0 };
  expenses.total = sum(Object.values(expenses));
  const status = c.balance < -0.25 * rev ? 'crisis' : c.balance < 0 ? 'debt' : c.balance < 0.1 * rev ? 'tight' : 'healthy';
  return {
    clubId, balance: c.balance, transferBudget: Math.round(c.transferBudget), wageBudget: c.wageBudget, wageBill: bills,
    wageRatio: c.wageBudget ? bills / c.wageBudget : 0, wageHeadroom: c.wageBudget - bills, estRevenue: rev, status,
    income, expenses, net: income.total - expenses.total, history: (c.finHistory || []).slice(-5),
    recentPrizes: (c.prizeLog || []).slice(-8),
    payables: payablesOf(G, clubId),
  };
}

// ---------------- v2: transfer money flows & contract bonuses ----------------
const addMonths = (date, n) => { let y = +date.slice(0, 4), m = +date.slice(5, 7) - 1 + n, d = +date.slice(8, 10); y += Math.floor(m / 12); m = ((m % 12) + 12) % 12; d = Math.min(d, 28); return `${y}-${String(m + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`; };
const isUser = (G, ...ids) => G.userClubId != null && ids.includes(G.userClubId);

/** Create monthly payables for an instalment deal: `months` equal payments from `from` to `to`, first one month after `date`. */
export function schedulePayables(G, from, to, amount, months, date, ref) {
  amount = Math.round(amount); months = Math.max(1, Math.round(months)); if (!(amount > 0)) return;
  const list = (G.market.payables ||= []); const each = Math.floor(amount / months); let rest = amount;
  for (let i = 1; i <= months; i++) { const a = i === months ? rest : each; rest -= a; list.push({ from, to, amount: a, due: addMonths(date, i), ref }); }
}

/** Pay every instalment due on or before today (from-club balance down, to-club balance up). Returns number paid. */
export function payPayables(G) {
  const list = G.market.payables; if (!list || !list.length) return 0;
  let n = 0; const keep = [];
  for (const x of list) {
    if (x.due > G.date) { keep.push(x); continue; }
    const a = G.clubs[x.from], b = G.clubs[x.to];
    if (a) { a.balance -= x.amount; fin(a).instalmentsOut = (fin(a).instalmentsOut || 0) + x.amount; }
    if (b) { b.balance += x.amount; b.transferBudget += x.amount * 0.7; fin(b).instalmentsIn = (fin(b).instalmentsIn || 0) + x.amount; }
    n++;
  }
  G.market.payables = keep; return n;
}

/** Outstanding payables of a club: {owes:[...], owed:[...], totalOwes, totalOwed}. */
export function payablesOf(G, clubId) {
  const list = G.market.payables || []; const owes = [], owed = [];
  for (const x of list) { if (x.from === clubId) owes.push(x); else if (x.to === clubId) owed.push(x); }
  return { owes, owed, totalOwes: sum(owes, x => x.amount), totalOwed: sum(owed, x => x.amount) };
}

/** Spend on a bonus/fee category (kind: 'bonuses' | 'fees'). */
export function payOut(G, clubId, kind, amount) { const c = G.clubs[clubId]; if (!c || !(amount > 0)) return; amount = Math.round(amount); c.balance -= amount; fin(c)[kind] = (fin(c)[kind] || 0) + amount; }

const CS_POS = new Set(['GK', 'CB', 'LB', 'RB', 'LWB', 'RWB', 'CDM']);
/** Appearance / goal / clean-sheet bonuses for the players that appeared in a match report. */
function matchBonuses(G, fixture, report) {
  const mins = report.minutes; if (!mins) return;
  let goals = null;
  for (const id in mins) {
    if (!(mins[id] > 0)) continue;
    const p = G.players[id]; if (!p || !p.contract || p.clubId == null) continue;
    const k = p.contract; if (!(k.appearanceFee || k.goalBonus || k.cleanSheetBonus)) continue;
    const payer = p.loan ? p.loan.fromClubId : p.clubId;
    let amt = k.appearanceFee || 0;
    if (k.goalBonus) {
      if (!goals) { goals = {}; for (const e of report.events || []) if (e.type === 'goal' || e.type === 'pen_goal') goals[e.player] = (goals[e.player] || 0) + 1; }
      amt += (goals[id] || 0) * k.goalBonus;
    }
    if (k.cleanSheetBonus && mins[id] >= 60 && CS_POS.has(p.pos)) {
      const against = p.clubId === fixture.home ? report.ag : p.clubId === fixture.away ? report.hg : null;
      if (against === 0) amt += k.cleanSheetBonus;
    }
    if (amt > 0) payOut(G, payer, 'bonuses', amt);
  }
}

/** Yearly loyalty bonuses (paid on 1 July to players still under contract). Idempotent per year. */
export function payLoyalty(G) {
  const y = +G.date.slice(0, 4); if (G.market.loyaltyYear === y) return 0;
  G.market.loyaltyYear = y; let tot = 0;
  for (const c of Object.values(G.clubs)) for (const id of c.playerIds) {
    const p = G.players[id]; const b = p?.contract?.loyaltyBonus; if (!(b > 0) || p.contract.until < G.date) continue;
    payOut(G, p.loan ? p.loan.fromClubId : c.id, 'bonuses', b); if (isUser(G, c.id)) tot += b;
  }
  if (tot > 0) pushMsg(G, { type: 'finance', title: 'Loyalty bonuses paid', body: `Loyalty bonuses totalling ${Math.round(tot).toLocaleString('en')} euros were paid to your players.` });
  return tot;
}

const careerTotal = (p, k) => (p.season?.[k] || 0) + (p.career || []).reduce((s, x) => s + (x[k] || 0), 0);
/** Weekly check of add-on clauses on players (apps, goals, intl caps, UCL qualification, league title). Pays each clause once. */
export function checkClauses(G) {
  const ids = G.market.clauseIds; if (!ids || !ids.length) return 0;
  const keepIds = []; let paid = 0;
  const last = G.history?.seasons?.[G.history.seasons.length - 1];
  const ucl = G.comps?.[`UCL-${G.season}`];
  for (const id of ids) {
    const p = G.players[id]; if (!p || !p.clauses) continue;
    let open = false;
    for (const c of p.clauses) {
      if (c.paid) continue;
      if (p.clubId !== c.payFrom && !(p.loan && p.loan.fromClubId === c.payFrom)) { c.paid = true; c.voided = true; continue; } // player left: clause lapses
      let hit = false;
      if (c.type === 'apps' || c.type === 'goals') { const t = careerTotal(p, c.type); if (c.last == null) c.last = t; c.prog = (c.prog || 0) + Math.max(0, t - c.last); c.last = t; hit = c.prog >= c.threshold; }
      else if (c.type === 'intlCaps') { const t = p.intl?.caps || 0; if (c.last == null) c.last = t; c.prog = (c.prog || 0) + Math.max(0, t - c.last); c.last = t; hit = c.prog >= (c.threshold || 1); }
      else if (c.type === 'ucl') hit = !!(ucl && ucl.clubIds.includes(c.payFrom));
      else if (c.type === 'league') { const lg = G.clubs[c.payFrom]?.leagueId; hit = !!(last && last.season >= (c.sinceSeason ?? 0) && lg && last.winners?.[lg] === c.payFrom && last.season > (c.lastPaidSeason ?? -1)); }
      if (hit) {
        const a = G.clubs[c.payFrom], b = G.clubs[c.payTo], amt = Math.round(c.amount);
        if (a) { a.balance -= amt; fin(a).addOnsOut = (fin(a).addOnsOut || 0) + amt; }
        if (b) { b.balance += amt; b.transferBudget += amt * 0.7; fin(b).addOnsIn = (fin(b).addOnsIn || 0) + amt; }
        c.paid = true; c.paidOn = G.date; paid++;
        if (isUser(G, c.payFrom, c.payTo)) pushMsg(G, { type: 'finance', title: `Add-on triggered: ${p.name}`, body: `The ${c.type} add-on for ${p.name} has been met. ${a?.name} pay ${b?.name} ${amt.toLocaleString('en')} euros.` });
      } else open = true;
    }
    if (open) keepIds.push(id);
  }
  G.market.clauseIds = keepIds; return paid;
}

// ---------------- promised squad role: playing time vs promise ----------------
// A player signed with a role promise ('key'/'first'/'rotation') has contract.rg (club games since) and contract.ra (games he played).
const PROMISE_SHARE = { key: 0.65, first: 0.5, rotation: 0.25 };
function trackPromises(G, fixture, report) {
  const uid = G.userClubId; if (uid == null || (fixture.home !== uid && fixture.away !== uid) || !report.minutes) return;
  const c = G.clubs[uid]; if (!c) return;
  for (const id of c.playerIds) {
    const p = G.players[id]; const k = p?.contract; if (!k || !PROMISE_SHARE[k.role] || p.loan) continue;
    if (k.signed && k.signed === G.date && !k.rg) { k.rg = 0; k.ra = 0; }
    k.rg = (k.rg || 0) + 1; if (report.minutes[id] > 0) k.ra = (k.ra || 0) + 1;
  }
}
/** Weekly: players promised a bigger role than they get complain, then grow unhappy and ask to leave. */
function checkPromises(G) {
  const uid = G.userClubId, c = uid != null ? G.clubs[uid] : null; if (!c) return;
  for (const id of c.playerIds) {
    const p = G.players[id]; const k = p?.contract; if (!k || !PROMISE_SHARE[k.role] || p.loan || (k.rg || 0) < 12) continue;
    const share = (k.ra || 0) / k.rg, need = PROMISE_SHARE[k.role];
    if (share >= need * 0.6) { if (k.roleBroken && share >= need * 0.8) { k.roleBroken = 0; if (p.unhappy) p.unhappy = false; } continue; }
    const stage = k.roleBroken || 0;
    if (stage === 0 && k.rg >= 15) {
      k.roleBroken = 1; p.unhappy = true;
      pushMsg(G, { type: 'contract', title: `${p.name} unhappy with playing time`, body: `${p.name} was promised a ${k.role === 'key' ? 'key' : k.role === 'first' ? 'first-team' : 'rotation'} role but has played only ${k.ra || 0} of ${k.rg} games. He is frustrated and will be hard to keep.`, action: { kind: 'player', ref: id } });
    } else if (stage === 1 && k.rg >= 28) {
      k.roleBroken = 2; p.unhappy = true; p.listed = true;
      if (G.market.listed && !G.market.listed.includes(id)) G.market.listed.push(id);
      pushMsg(G, { type: 'contract', title: `${p.name} requests a transfer`, body: `${p.name} feels the club broke its promise about his role (${k.ra || 0} of ${k.rg} games). He has asked to be allowed to leave.`, action: { kind: 'player', ref: id } });
    }
  }
}
