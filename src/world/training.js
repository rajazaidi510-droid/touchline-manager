// Individual attribute training. A player has a fixed weekly training capacity (age, potential headroom,
// club facilities, manager youth skill) that is split across his focused attributes.
// player.training = { attrs:[key...], set:'date', by:'user'|'staff' } | null;  player.trainProg = { [attr]: 0..1 }.
import { hash01 } from '../core/rng.js';
import { clamp } from '../core/util.js';
import { ovr, formulaOvr, POSITIONS, ATTR_KEYS, ATTR_LABELS } from '../engine/ratings.js';
import { ageFast, pushMsg } from './market_util.js';

export const MAX_FOCUS = 8;
const BASE = 0.40;          // attribute points per week for an ideal young player (age <=19, big headroom, average club)
const FOCUS_BONUS = 1.12;   // focused training is slightly more effective than the same growth left to chance
const AGE_F = { 15: 1, 16: 1, 17: 1, 18: 1, 19: 1, 20: .95, 21: .9, 22: .8, 23: .7, 24: .6, 25: .5, 26: .42, 27: .35, 28: .3, 29: .25, 30: .18, 31: .14 };
const ageF = a => (a <= 19 ? 1 : AGE_F[a] ?? 0.1);
const headF = hr => (hr >= 6 ? 1 : hr <= 0 ? 0.2 : 0.2 + 0.8 * (hr / 6));
const PACE = new Set(['acceleration', 'sprintSpeed']);

// attribute weights per position (linear form of the shared rating formula)
const PW = {};
for (const pos of POSITIONS) { PW[pos] = {}; for (const a of ATTR_KEYS) { const w = formulaOvr({ [a]: 1 }, pos); if (w > 0) PW[pos][a] = w; } }
/** Attribute points needed per rating point for a position (used to balance normal growth against focused training). */
export const attrPerOvr = pos => { let s = 0; for (const a in PW[pos] || {}) s += PW[pos][a] ** 2; return s > 0 ? 1 / (1.3 * s * 1.1) : 8; };
/** Key attributes of a position, most important first: [[attr, weight], ...]. */
export function keyAttrs(pos) { return Object.entries(PW[pos] || PW.CM).sort((x, y) => y[1] - x[1]); }

/** Weekly attribute-point capacity of a player (shared across all focused attributes). */
export function capacityPerWeek(G, p) {
  const a = ageFast(p.born, G.date), club = p.clubId != null ? G.clubs[p.clubId] : null;
  const hr = (p.pot || 0) - ovr(p);
  const fac = 0.85 + 0.3 * (club ? club.prestige : 40) / 100;
  const m = club?.managerId ? G.managers[club.managerId] : null;
  const mgr = 0.9 + 0.01 * (m?.youth ?? 10);
  const pers = 0.9 + 0.2 * hash01('trn', p.id);
  return BASE * ageF(a) * headF(hr) * fac * mgr * pers * (p.injury ? 0.5 : 1);
}
function difficulty(p, k, a) {
  const v = p.attrs[k]; let d = v >= 92 ? 0.35 : v >= 88 ? 0.55 : v >= 84 ? 0.8 : 1;
  if (PACE.has(k) && a >= 21) d *= 0.5; else if ((k === 'agility' || k === 'balance' || k === 'jumping') && a >= 24) d *= 0.8;
  return d;
}
const label = k => ATTR_LABELS[k] || k;
const weeksLabel = w => (w < 1.5 ? 'about 1 week' : w > 60 ? 'over a year' : `about ${Math.round(w)} weeks`);

/** Training estimates for the UI: { attrs, count, capacityPerWeek, perAttrWeeksPerPoint, perAttr:{attr:{value,weeks}}, headroom, label, note, byStaff, suggested }. */
export function trainingInfo(G, playerId, attrsOverride = null) {
  const p = G.players[playerId]; if (!p) return null;
  const attrs = attrsOverride || p.training?.attrs || [];
  const cap = capacityPerWeek(G, p), n = Math.max(1, attrs.length), a = ageFast(p.born, G.date);
  const base = (n / (cap * FOCUS_BONUS));
  const perAttr = {};
  for (const k of attrs) perAttr[k] = { value: p.attrs[k], weeks: Math.round(base / difficulty(p, k, a) * 10) / 10 };
  const hr = (p.pot || 0) - ovr(p);
  const note = !attrs.length ? 'No individual focus set. He trains with the group and develops normally.'
    : a >= 30 ? 'Mostly maintenance at his age: progress will be slow.' : hr <= 0 ? 'He has reached his potential: progress will be very slow.'
    : attrs.length >= 4 ? 'Many focus areas share his training time, so each improves slowly.' : attrs.length === 1 ? 'Full focus on one attribute: the fastest way to improve it.' : 'Training time is split across the focus areas.';
  return { attrs: [...attrs], count: attrs.length, capacityPerWeek: Math.round(cap * 1000) / 1000, perAttrWeeksPerPoint: Math.round(base * 10) / 10, perAttr, headroom: hr,
    label: attrs.length ? `~${weeksLabel(base).replace('about ', '')} per point each` : 'No focus', note, byStaff: p.training?.by === 'staff', set: p.training?.set || null, suggested: suggestAttrs(G, p) };
}
/** Weeks per point (each attribute) a player would need if he focused on `n` attributes. */
export function estimateWeeks(G, playerId, n) { const p = G.players[playerId]; if (!p) return null; return Math.round(n / (capacityPerWeek(G, p) * FOCUS_BONUS) * 10) / 10; }

/** Set the individual training focus (1..8 attributes). Returns {ok, info} or {ok:false, reason}. */
export function setTraining(G, playerId, attrs, by = 'user') {
  const p = G.players[playerId]; if (!p) return { ok: false, reason: 'unknown_player' };
  const list = [...new Set((attrs || []).filter(k => ATTR_KEYS.includes(k)))];
  if (!list.length) return clearTraining(G, playerId);
  if (list.length > MAX_FOCUS) return { ok: false, reason: 'too_many' };
  const pr = (p.trainProg ||= {}); for (const k of list) pr[k] = pr[k] || 0;   // progress of dropped attributes is kept (it decays weekly)
  p.training = { attrs: list, set: G.date, by };
  return { ok: true, info: trainingInfo(G, playerId) };
}
/** Remove the individual focus. */
export function clearTraining(G, playerId) { const p = G.players[playerId]; if (!p) return { ok: false, reason: 'unknown_player' }; p.training = null; return { ok: true, info: trainingInfo(G, playerId) }; }

/** Staff pick: the weakest key attributes of his position (2..4 depending on age and headroom). */
export function suggestAttrs(G, p, n = null) {
  const a = ageFast(p.born, G.date), hr = (p.pot || 0) - ovr(p);
  const cnt = n ?? (a >= 30 ? 2 : hr >= 8 ? 4 : hr >= 4 ? 3 : 2);
  const keys = keyAttrs(p.pos); const top = keys[0]?.[1] || 1;
  const pool = keys.filter(([k, w]) => w >= top * 0.35 && p.attrs[k] < 92);
  pool.sort((x, y) => (p.attrs[x[0]] - p.attrs[y[0]]) || (y[1] - x[1]));
  return pool.slice(0, clamp(cnt, 2, 4)).map(x => x[0]);
}

/** Share (0..0.85) of a player's normal monthly growth that his focused training replaces (so total growth stays realistic). */
export function growthShare(G, p, mvOvrPerMonth) {
  if (!p.training?.attrs?.length || !(mvOvrPerMonth > 0)) return 0;
  const D = capacityPerWeek(G, p) * FOCUS_BONUS * 52 / 12;
  const Nn = mvOvrPerMonth * attrPerOvr(p.pos);
  return clamp(D / (FOCUS_BONUS * Math.max(1e-6, Nn)), 0, 0.85);
}

/** Weekly (Mondays): staff set focus where delegated, then every focused attribute progresses. */
export function weekly(G) {
  const uid = G.userClubId, uc = uid != null ? G.clubs[uid] : null;
  if (uc && G.delegation?.training) {
    for (const id of uc.playerIds) {
      const p = G.players[id]; if (!p || p.loan) continue;
      if (!p.training || (p.training.by === 'staff' && ageFast(p.born, G.date) <= 40 && G.date >= addWeeks(p.training.set, 12))) setTraining(G, id, suggestAttrs(G, p), 'staff');
    }
  }
  for (const id in G.players) {
    const p = G.players[id]; const t = p.training;
    if (p.trainProg) { for (const k in p.trainProg) { if (t && t.attrs.includes(k)) continue; const v = p.trainProg[k] * 0.97; if (v < 0.02) delete p.trainProg[k]; else p.trainProg[k] = v; } }   // dropped attributes keep partial progress, decaying slowly
    if (!t) continue;
    if (p.clubId == null || p.clubId !== uid) { p.training = null; p.trainProg = {}; continue; }
    const a = ageFast(p.born, G.date), cap = capacityPerWeek(G, p) * FOCUS_BONUS, per = cap / t.attrs.length;
    const prog = (p.trainProg ||= {}); let gained = 0;
    for (const k of t.attrs) {
      if (p.attrs[k] >= 99) continue;
      let v = (prog[k] || 0) + per * difficulty(p, k, a);
      while (v >= 1 && p.attrs[k] < 99) { v -= 1; p.attrs[k]++; gained++; (p.trainGain ||= {})[k] = (p.trainGain[k] || 0) + 1; }
      prog[k] = v;
    }
    if (gained) { const o = ovr(p); if (o > p.pot) p.pot = o; }
  }
  return true;
}
function addWeeks(d, w) { const t = new Date(d + 'T00:00:00Z'); t.setUTCDate(t.getUTCDate() + 7 * w); return t.toISOString().slice(0, 10); }

/** No-op (training progresses weekly). */
export function daily() { return true; }
