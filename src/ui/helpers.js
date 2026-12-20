// Derived data helpers shared by screens.
import { S, club, userClub } from './ctx.js';
import { competitions, safe } from './api.js';

export function userLeagueComp(clubId = S.G.userClubId) {
  const c = club(clubId); if (!c) return null;
  return Object.values(S.G.comps).find(x => x.type === 'league' && x.leagueId === c.leagueId) || null;
}
/** Competitions a club is entered in. */
export function compsOf(clubId) {
  return Object.values(S.G.comps).filter(c => (c.clubIds || []).includes(clubId) || (c.table && c.table[clubId]));
}
/** Normalised sorted table rows for a competition. */
export function tableRows(compId) {
  const comp = S.G.comps[compId]; if (!comp) return [];
  let rows = safe(competitions.table, [S.G, compId], null);
  if (Array.isArray(rows)) rows = rows.map(r => ({ ...r, clubId: r.clubId ?? r.id ?? r.club }));
  else if (comp.table) {
    rows = Object.entries(comp.table).map(([id, r]) => ({ ...r, clubId: +id }));
    rows.sort((a, b) => b.pts - a.pts || (b.gf - b.ga) - (a.gf - a.ga) || b.gf - a.gf || a.clubId - b.clubId);
  } else rows = [];
  return rows;
}
/** Zone class (z1..z5) and label for a league position. */
export function zoneOf(comp, pos, n) {
  const L = comp.leagueId ? S.G.leagues[comp.leagueId] : null;
  if (comp.type === 'europe') {
    if (n >= 30) return pos <= 8 ? ['z3', 'Round of 16'] : pos <= 24 ? ['z2', 'Play-off'] : ['z4', 'Eliminated'];
    return pos <= 8 ? ['z3', 'Qualify'] : null;
  }
  if (!L) return null;
  const e = L.europe || {};
  if (L.tier === 1 || L.kind === 'playable') {
    if (pos <= (e.ucl || 0)) return ['z1', 'Champions League'];
    if (pos <= (e.ucl || 0) + (e.uel || 0)) return ['z2', 'Europa League'];
    if (pos <= (e.ucl || 0) + (e.uel || 0) + (e.uecl || 0)) return ['z3', 'Conference League'];
  }
  if (L.promotionSpots && pos <= L.promotionSpots) return ['z5', 'Promotion'];
  if (L.playoff && L.promotionSpots && pos <= L.promotionSpots + 4) return ['z2', 'Play-offs'];
  if (L.relegationSpots && pos > n - L.relegationSpots) return ['z4', 'Relegation'];
  return null;
}
export const gd = r => (r.gf || 0) - (r.ga || 0);
export const posInLeague = (clubId = S.G.userClubId) => {
  const comp = userLeagueComp(clubId); if (!comp) return null;
  const rows = tableRows(comp.id); const i = rows.findIndex(r => r.clubId === clubId);
  return i < 0 ? null : { pos: i + 1, n: rows.length, row: rows[i], comp };
};
export const ordinal = n => n + (['th', 'st', 'nd', 'rd'][(n % 100 >> 3 ^ 1) && n % 10 < 4 ? n % 10 : 0]);
export const EXPECT = { title: 'Win the league', ucl: 'Qualify for the Champions League', europe: 'Qualify for Europe', top_half: 'Finish in the top half', mid: 'Finish mid-table', survive: 'Avoid relegation', promotion: 'Win promotion' };
export function formDots(form) {
  return (form || []).map(x => ({ W: 'g', D: 'y', L: 'r' }[x] || ''));
}
export const resultText = (f, clubId) => {
  const r = f.result; if (!r) return '';
  const us = f.home === clubId ? r.hg : r.ag, th = f.home === clubId ? r.ag : r.hg;
  let s = `${r.hg}-${r.ag}`; if (r.et) s += ' aet'; if (r.pens) s += ` (${r.pens.h}-${r.pens.a} pens)`;
  return { text: s, wdl: us > th ? 'W' : us < th ? 'L' : (r.winner === clubId ? 'W' : r.winner != null ? 'L' : 'D') };
};
