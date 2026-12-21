// Shared helpers for the MARKET modules (valuation, contracts, transfers, development, retraining, managers, youth).
import { R } from '../core/rng.js';
import { diffDays } from '../core/date.js';

/** Push an inbox message and return it. */
export function pushMsg(G, { type = 'info', title, body = '', urgent = false, action = null }) {
  const m = { id: G.nextIds.msg++, date: G.date, type, title, body, read: false };
  if (urgent) m.urgent = true;
  if (action) m.action = action;
  G.inbox.push(m);
  return m;
}

/** Push a news item (league-wide feed). */
export function pushNews(G, type, text, extra = {}) {
  if (!G.news) G.news = [];
  G.news.push({ date: G.date, type, text, ...extra });
  if (G.news.length > 300) G.news.splice(0, G.news.length - 200);
}

/** Calendar year of an ISO date. */ export const yearOf = d => +d.slice(0, 4);
/** Month of an ISO date. */ export const monthOf = d => +d.slice(5, 7);

/** Contract end date (June 30) nearest to `years` years after `date`. */
export function untilFor(date, years) {
  const y = yearOf(date) + years, m = monthOf(date);
  // date + years lands in year y at month m: nearest June 30 is y (m<=9) or y+1 (m>=10)
  let end = m >= 10 ? y + 1 : y;
  const minEnd = m >= 7 ? yearOf(date) + 1 : yearOf(date);
  if (end < minEnd) end = minEnd;
  return `${end}-06-30`;
}

/** Years left on a contract (float) at a date; free agents 0. */
export function yearsLeft(p, date) {
  if (!p.contract) return 0;
  const u = p.contract.until;
  return ((+u.slice(0, 4)) - (+date.slice(0, 4))) + ((+u.slice(5, 7)) - (+date.slice(5, 7))) / 12 + ((+u.slice(8, 10)) - (+date.slice(8, 10))) / 365;
}

/** Position group used for squad planning. */
const GROUP = { GK: 'GK', CB: 'CB', LB: 'LB', LWB: 'LB', RB: 'RB', RWB: 'RB', CDM: 'DM', CM: 'CM', CAM: 'AM', LM: 'LW', LW: 'LW', RM: 'RW', RW: 'RW', ST: 'ST' };
export const GROUPS = ['GK', 'CB', 'LB', 'RB', 'DM', 'CM', 'AM', 'LW', 'RW', 'ST'];
/** Squad-planning group of a generic position. */
export const groupOf = pos => GROUP[pos] || 'CM';
/** Desired minimum squad depth per group. */
export const REQUIRED = { GK: 3, CB: 4, LB: 2, RB: 2, DM: 2, CM: 3, AM: 2, LW: 2, RW: 2, ST: 3 };
/** Group a position belongs to for coarse search (GK/DEF/MID/ATT). */
export function coarse(pos) { return pos === 'GK' ? 'GK' : ['CB', 'LB', 'RB', 'LWB', 'RWB'].includes(pos) ? 'DEF' : ['CDM', 'CM', 'CAM'].includes(pos) ? 'MID' : 'ATT'; }

/** Default contract length by age. */
export function defaultYears(a) { return a <= 21 ? 5 : a <= 25 ? 4 : a <= 28 ? 4 : a <= 31 ? 3 : a <= 33 ? 2 : 1; }

/** Is a transfer window open at date d? Summer 1 Jul-1 Sep, winter 1 Jan-2 Feb. */
export function windowOpenOn(d) {
  const md = d.slice(5);
  return (md >= '07-01' && md <= '09-01') || (md >= '01-01' && md <= '02-02');
}

/** Total weekly wage bill of a club (loan-in players pay their loan share). */
export function wageBill(G, club) {
  let s = 0;
  for (const id of club.playerIds) {
    const p = G.players[id]; if (!p || !p.contract) continue;
    s += p.contract.wage * (p.loan ? (p.loan.wageShare ?? 1) : 1);
  }
  return s;
}

// ---- name pools by nationality (built once per G object) ----
const okFirst = s => typeof s === 'string' && /^[A-Za-zÀ-ÿ'’\-]{3,}$/.test(s);
/** Name pools { first:{natId:[...]}, last:{natId:[...]}, natCount:{clubId:{natId:n}} }. */
export function namePools(G) {
  const mk = (G.market ||= {});
  let pl = mk.pools;   // stored in G so a loaded game continues identically
  if (pl && pl.season === G.season) return pl;
  const first = {}, last = {}, cnt = {};
  for (const id in G.players) {
    const p = G.players[id]; if (p.generated && !p.first) continue;
    const n = p.natId;
    if (okFirst(p.first)) { const a = first[n] || (first[n] = []); if (a.length < 400) a.push(p.first); }
    if (p.last && /^[A-Za-zÀ-ÿ'’\- ]{2,}$/.test(p.last)) { const a = last[n] || (last[n] = []); if (a.length < 600) a.push(p.last); }
    if (p.clubId != null) { const c = cnt[p.clubId] || (cnt[p.clubId] = {}); c[n] = (c[n] || 0) + 1; }
  }
  pl = { first, last, cnt, season: G.season, nid: G.nextIds.player };
  mk.pools = pl;
  return pl;
}
/** Most common nationality among a club's players. */
export function clubNat(G, clubId) {
  const c = namePools(G).cnt[clubId]; if (!c) return 14;
  let b = null, bv = -1; for (const n in c) if (c[n] > bv) { bv = c[n]; b = +n; }
  return b;
}
/** Random name for a nationality (falls back to any pool). */
export function randomName(G, natId) {
  const pl = namePools(G);
  const f = pl.first[natId] || pl.first[clubNatFallback(pl)], l = pl.last[natId] || pl.last[clubNatFallback(pl)];
  return { first: R.pick(f), last: R.pick(l) };
}
function clubNatFallback(pl) { return Object.keys(pl.first).find(k => pl.first[k].length > 50) || Object.keys(pl.first)[0]; }

/** Days between dates (b - a). */ export const days = diffDays;

/** Remove a player id from a club's tactic lineup/bench (lineup slot becomes null; engine auto-fills). */
export function detachFromTactic(club, playerId) {
  const t = club.tactic; if (!t) return;
  if (Array.isArray(t.lineup)) for (let i = 0; i < t.lineup.length; i++) if (t.lineup[i] === playerId) t.lineup[i] = null;
  if (Array.isArray(t.bench)) t.bench = t.bench.filter(x => x !== playerId);
  if (t.takers) for (const k in t.takers) if (t.takers[k] === playerId) t.takers[k] = null;
}

/** Remove a player from his current club's squad list (no other state change). */
export function removeFromClub(G, p) {
  const c = p.clubId != null ? G.clubs[p.clubId] : null;
  if (c) {
    const i = c.playerIds.indexOf(p.id); if (i >= 0) c.playerIds.splice(i, 1);
    detachFromTactic(c, p.id);
  }
}

/** Move a player to a club (or null for free agent) with a new contract; clears loan/listing/retrain state. */
export function movePlayer(G, p, toClubId, contract, { keepLoan = false } = {}) {
  removeFromClub(G, p);
  if (!keepLoan) p.loan = null;
  p.clubId = toClubId;
  p.contract = contract;
  p.listed = false; p.unhappy = false;
  if (G.market.listed) { const i = G.market.listed.indexOf(p.id); if (i >= 0) G.market.listed.splice(i, 1); }
  if (G.market.loanList) { const i = G.market.loanList.indexOf(p.id); if (i >= 0) G.market.loanList.splice(i, 1); }
  if (toClubId != null) { G.clubs[toClubId].playerIds.push(p.id); p.lastMove = G.date; }
}

/** Fast age in whole years on a date (ISO strings). */
export function ageFast(born, date) {
  return (+date.slice(0, 4)) - (+born.slice(0, 4)) - (date.slice(5) < born.slice(5) ? 1 : 0);
}

/** Lazily keep the user's transfer budget within the cash he actually has (an AI club's budget is left alone). */
export function syncTransferBudget(G, c) {
  if (c && c.id === G.userClubId && c.transferBudget > Math.max(0, c.balance)) c.transferBudget = Math.max(0, Math.round(c.balance));
  return c ? c.transferBudget : 0;
}
