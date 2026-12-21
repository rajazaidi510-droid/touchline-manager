// Shared UI state + navigation helpers.
import { age as ageOn, fmtShort } from '../core/date.js';
import { dynOvr, ovr } from '../engine/ratings.js';

export const S = { G: null, data: null, saving: false, listeners: [] };
export const getG = () => S.G;
export const userClub = () => (S.G && S.G.userClubId != null ? S.G.clubs[S.G.userClubId] : null);
export const club = id => (S.G && id != null ? S.G.clubs[id] : null);
export const player = id => (S.G ? S.G.players[id] : null);
export const clubName = id => club(id)?.name || (id == null ? 'Free agent' : '#' + id);

export const go = path => { if (location.hash === '#' + path) window.dispatchEvent(new HashChangeEvent('hashchange')); else location.hash = path; };
export const rerender = () => window.dispatchEvent(new HashChangeEvent('hashchange'));
/** Go back; falls back to a route when there is no history (fresh load / deep link). */
export const back = (fallback = '/home') => { if (history.length > 1) history.back(); else go(fallback); };
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** ISO date -> "8 Aug 2026". */
export const dY = d => (/^\d{4}-\d{2}-\d{2}/.test(d || '') ? `${+d.slice(8, 10)} ${MON[+d.slice(5, 7) - 1]} ${d.slice(0, 4)}` : d || '');
/** Replace ISO dates inside free text with readable ones. */
export const niceText = s => String(s == null ? '' : s).replace(/\b(\d{4}-\d{2}-\d{2})\b/g, (m, d) => dY(d));

export const ageOf = p => ageOn(p.born, S.G.date);
export const ovrOf = p => { try { return ovr(p); } catch { return p.eaOvr || 0; } };
export const dynOf = p => { try { return dynOvr(p); } catch { return ovrOf(p); } };

export const POS_GROUPS = { GK: ['GK'], DEF: ['CB', 'LB', 'RB', 'LWB', 'RWB'], MID: ['CDM', 'CM', 'LM', 'RM', 'CAM'], ATT: ['LW', 'RW', 'ST'] };
export const groupOf = pos => (POS_GROUPS.GK.includes(pos) ? 'GK' : POS_GROUPS.DEF.includes(pos) ? 'DEF' : POS_GROUPS.MID.includes(pos) ? 'MID' : 'ATT');
export const POS_ORDER = ['GK', 'CB', 'LB', 'RB', 'LWB', 'RWB', 'CDM', 'CM', 'LM', 'RM', 'CAM', 'LW', 'RW', 'ST'];

export const isInjured = p => !!(p.injury && p.injury.until > S.G.date);
export function compGroupOf(f) {
  if (!f) return null;
  const c = S.G.comps[f.compId]; if (!c) return null;
  if (c.type === 'league') return 'league:' + c.leagueId;
  if (c.type === 'europe') return 'europe';
  return 'cup:' + (c.cupId || c.id);
}
/** Reason a player cannot play (injury/ban) or null. */
export function unavailable(p, fixture) {
  if (isInjured(p)) return `Injured (${p.injury.type || 'injury'}, back ${dY(p.injury.until)})`;
  if (p.bans) {
    const g = compGroupOf(fixture);
    if (g && p.bans[g] > 0) return `Suspended (${p.bans[g]})`;
    if (!g) for (const k in p.bans) if (p.bans[k] > 0) return `Suspended (${k})`;
  }
  return null;
}
export const nationName = id => S.G?.nations?.[id] || S.data?.world?.nations?.[id] || '';

/** Next unplayed fixture of a club (cached per date). */
let nfCache = { key: '', map: {} };
export function nextFixtureOf(clubId) {
  const G = S.G; if (!G || clubId == null) return null;
  const key = G.date + '|' + Object.keys(G.fixtures).length;
  if (nfCache.key !== key) nfCache = { key, map: {} };
  if (clubId in nfCache.map) return nfCache.map[clubId];
  let best = null;
  for (const f of Object.values(G.fixtures)) {
    if (f.result || (f.home !== clubId && f.away !== clubId)) continue;
    if (!best || f.date < best.date || (f.date === best.date && f.id < best.id)) best = f;
  }
  return (nfCache.map[clubId] = best);
}
export function clubFixtures(clubId) {
  const out = [];
  for (const f of Object.values(S.G.fixtures)) if (f.home === clubId || f.away === clubId) out.push(f);
  return out.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.id - b.id));
}
export function userFixtureToday() {
  const G = S.G; if (!G || G.userClubId == null) return null;
  for (const id of G.fixturesByDate[G.date] || []) { const f = G.fixtures[id]; if (f && !f.result && (f.home === G.userClubId || f.away === G.userClubId)) return f; }
  return null;
}
export function formOf(clubId, n = 5) {
  const G = S.G; const out = [];
  const fx = clubFixtures(clubId).filter(f => f.result && f.date <= G.date);
  for (const f of fx.slice(-n)) {
    const us = f.home === clubId ? f.result.hg : f.result.ag, th = f.home === clubId ? f.result.ag : f.result.hg;
    out.push(us > th ? 'W' : us < th ? 'L' : (f.result.winner === clubId ? 'W' : f.result.winner != null ? 'L' : 'D'));
  }
  return out;
}
export const compName = f => S.G.comps[f.compId]?.name || f.compId;
