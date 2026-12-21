// Formations, default tactics, lineup selection, validation and the numeric team profile used by the match engine.
import { R } from '../core/rng.js';
import { clamp } from '../core/util.js';
import { posOvr, slotToPos } from './ratings.js';
import { getRole, defaultRoleFor, effectsFor, roleRating, bestRoleFor, roleAllowed, UNIQUE_ROLES } from './roles.js';

// ---------------------------------------------------------------- formations
// x: 0 (left touchline) .. 100 (right), y: 0 (own goal line) .. 100 (opponent goal line).
const DEF_ROLE = {
  GK: ['goalkeeper', 'De'], LCB: ['centralDefender', 'De'], CB: ['centralDefender', 'De'], RCB: ['centralDefender', 'De'],
  LB: ['fullBack', 'Su'], RB: ['fullBack', 'Su'], LWB: ['wingBack', 'Su'], RWB: ['wingBack', 'Su'],
  DM: ['defensiveMidfielder', 'De'], LDM: ['ballWinningMidfielder', 'De'], RDM: ['deepLyingPlaymaker', 'Su'],
  LCM: ['centralMidfielder', 'Su'], CM: ['centralMidfielder', 'Su'], RCM: ['boxToBox', 'Su'],
  LM: ['wideMidfielder', 'Su'], RM: ['wideMidfielder', 'Su'], LAM: ['invertedWinger', 'Su'], AM: ['attackingMidfielder', 'Su'], RAM: ['invertedWinger', 'Su'],
  LW: ['winger', 'Su'], RW: ['winger', 'Su'], LST: ['advancedForward', 'At'], RST: ['deepLyingForward', 'Su'], ST: ['completeForward', 'Su'],
};
const F = (name, rows) => ({ id: name, name, slots: rows.map(([pos, x, y]) => ({ pos, x, y, role: DEF_ROLE[pos][0], duty: DEF_ROLE[pos][1] })) });
const BACK4 = [['GK', 50, 5], ['LB', 14, 26], ['LCB', 37, 20], ['RCB', 63, 20], ['RB', 86, 26]];
const BACK3 = [['GK', 50, 5], ['LCB', 27, 21], ['CB', 50, 18], ['RCB', 73, 21]];
const BACK5 = [['GK', 50, 5], ['LWB', 9, 38], ['LCB', 27, 21], ['CB', 50, 18], ['RCB', 73, 21], ['RWB', 91, 38]];
/** All supported formations: { id, name, slots:[{pos,x,y,role,duty}] } (default roles included). */
export const FORMATIONS = {};
for (const f of [
  F('4-3-3', [...BACK4, ['LCM', 30, 50], ['CM', 50, 45], ['RCM', 70, 50], ['LW', 14, 78], ['ST', 50, 86], ['RW', 86, 78]]),
  F('4-3-3 DM', [...BACK4, ['DM', 50, 38], ['LCM', 32, 54], ['RCM', 68, 54], ['LW', 14, 78], ['ST', 50, 86], ['RW', 86, 78]]),
  F('4-2-3-1', [...BACK4, ['LDM', 38, 38], ['RDM', 62, 38], ['LW', 14, 68], ['AM', 50, 66], ['RW', 86, 68], ['ST', 50, 87]]),
  F('4-4-2', [...BACK4, ['LM', 14, 52], ['LCM', 38, 46], ['RCM', 62, 46], ['RM', 86, 52], ['LST', 40, 82], ['RST', 60, 82]]),
  F('4-4-2 Diamond', [...BACK4, ['DM', 50, 38], ['LCM', 30, 52], ['RCM', 70, 52], ['AM', 50, 66], ['LST', 40, 84], ['RST', 60, 84]]),
  F('4-1-4-1', [...BACK4, ['DM', 50, 36], ['LM', 14, 56], ['LCM', 38, 52], ['RCM', 62, 52], ['RM', 86, 56], ['ST', 50, 85]]),
  F('4-3-1-2', [...BACK4, ['LCM', 28, 48], ['CM', 50, 46], ['RCM', 72, 48], ['AM', 50, 66], ['LST', 40, 84], ['RST', 60, 84]]),
  F('4-2-2-2', [...BACK4, ['LDM', 38, 38], ['RDM', 62, 38], ['LAM', 27, 64], ['RAM', 73, 64], ['LST', 40, 84], ['RST', 60, 84]]),
  F('4-5-1', [...BACK4, ['LM', 14, 54], ['LCM', 33, 46], ['CM', 50, 52], ['RCM', 67, 46], ['RM', 86, 54], ['ST', 50, 85]]),
  F('4-4-1-1', [...BACK4, ['LM', 14, 52], ['LCM', 38, 46], ['RCM', 62, 46], ['RM', 86, 52], ['AM', 50, 68], ['ST', 50, 86]]),
  F('3-5-2', [...BACK3, ['LWB', 9, 46], ['DM', 50, 38], ['LCM', 33, 52], ['RCM', 67, 52], ['RWB', 91, 46], ['LST', 40, 84], ['RST', 60, 84]]),
  F('3-4-3', [...BACK3, ['LWB', 9, 46], ['LCM', 38, 46], ['RCM', 62, 46], ['RWB', 91, 46], ['LW', 18, 78], ['ST', 50, 86], ['RW', 82, 78]]),
  F('3-4-2-1', [...BACK3, ['LWB', 9, 46], ['LCM', 38, 46], ['RCM', 62, 46], ['RWB', 91, 46], ['LAM', 30, 68], ['RAM', 70, 68], ['ST', 50, 87]]),
  F('5-3-2', [...BACK5, ['LCM', 30, 52], ['CM', 50, 46], ['RCM', 70, 52], ['LST', 40, 82], ['RST', 60, 82]]),
  F('5-4-1', [...BACK5, ['LM', 18, 54], ['LCM', 38, 48], ['RCM', 62, 48], ['RM', 82, 54], ['ST', 50, 85]]),
]) FORMATIONS[f.id] = f;
/** Formation ids list. */
export const FORMATION_IDS = Object.keys(FORMATIONS);

const KIND = { GK: 'gk', LCB: 'cb', CB: 'cb', RCB: 'cb', LB: 'fb', RB: 'fb', LWB: 'wb', RWB: 'wb', DM: 'dm', LDM: 'dm', RDM: 'dm', LCM: 'cm', CM: 'cm', RCM: 'cm',
  LM: 'wm', RM: 'wm', LAM: 'am', AM: 'am', RAM: 'am', LW: 'wf', RW: 'wf', LST: 'st', RST: 'st', ST: 'st' };
/** Slot kind: gk, cb, fb, wb, dm, cm, wm, am, wf, st. */
export const slotKind = s => KIND[s] || 'cm';

// ---------------------------------------------------------------- free / custom placement
/**
 * Slot code for a pitch coordinate: x 0 (left) .. 100 (right), y 0 (own goal) .. 100 (opponent goal).
 * y<10 GK; wide (x<24 or x>76): <31 LB/RB, <48 LWB/RWB, <62 LM/RM, else LW/RW; central: <31 LCB/CB/RCB, <43 LDM/DM/RDM, <58 LCM/CM/RCM, <74 LAM/AM/RAM, else LST/ST/RST.
 */
export function slotFromXY(x, y) {
  x = clamp(+x || 0, 0, 100); y = clamp(+y || 0, 0, 100);
  if (y < 10) return 'GK';
  const left = x < 50;
  if (x < 24 || x > 76) {
    if (y < 31) return left ? 'LB' : 'RB';
    if (y < 48) return left ? 'LWB' : 'RWB';
    if (y < 62) return left ? 'LM' : 'RM';
    return left ? 'LW' : 'RW';
  }
  if (y < 31) return x < 42 ? 'LCB' : x > 58 ? 'RCB' : 'CB';
  if (y < 43) return x < 42 ? 'LDM' : x > 58 ? 'RDM' : 'DM';
  if (y < 58) return x < 40 ? 'LCM' : x > 60 ? 'RCM' : 'CM';
  if (y < 74) return x < 35 ? 'LAM' : x > 65 ? 'RAM' : 'AM';
  return x < 44 ? 'LST' : x > 56 ? 'RST' : 'ST';
}
/** Default pitch coordinate of each slot code (used when a slot has no x/y and no formation entry). */
export const DEFAULT_XY = { GK: [50, 5], LB: [14, 26], LCB: [37, 20], CB: [50, 19], RCB: [63, 20], RB: [86, 26], LWB: [9, 40], RWB: [91, 40], LDM: [38, 38], DM: [50, 38], RDM: [62, 38],
  LCM: [32, 50], CM: [50, 48], RCM: [68, 50], LM: [14, 54], RM: [86, 54], LAM: [28, 66], AM: [50, 66], RAM: [72, 66], LW: [14, 78], RW: [86, 78], LST: [40, 84], ST: [50, 86], RST: [60, 84] };
/** Effective [x,y] of slot i of a tactic: its own x,y, else the FORMATIONS entry (same index/code), else the per-code default. */
export function slotXY(tactic, i) {
  const s = tactic.slots?.[i]; if (!s) return [50, 50];
  if (Number.isFinite(s.x) && Number.isFinite(s.y)) return [clamp(s.x, 0, 100), clamp(s.y, 0, 100)];
  const fs = FORMATIONS[tactic.formation]?.slots?.[i];
  if (fs && fs.pos === s.pos) return [fs.x, fs.y];
  return DEFAULT_XY[s.pos] || [50, 50];
}
/** Copy the current formation into a free 'Custom' formation (every slot gets explicit x,y). Mutates and returns the tactic. */
export function customFromFormation(tactic) {
  if (!tactic) return tactic;
  tactic.slots.forEach((s, i) => { const [x, y] = slotXY(tactic, i); s.x = x; s.y = y; });
  tactic.formation = 'Custom';
  return tactic;
}
/** Move slot i to (x,y) in a custom tactic: re-derives the slot code (and a valid role if the old one no longer fits). Mutates and returns the tactic. */
export function setSlotXY(tactic, i, x, y) {
  if (tactic.formation !== 'Custom') customFromFormation(tactic);
  const s = tactic.slots[i]; if (!s) return tactic;
  s.x = clamp(x, 0, 100); s.y = clamp(y, 0, 100);
  const pos = slotFromXY(s.x, s.y);
  if (pos !== s.pos) {
    s.pos = pos;
    if (!roleAllowed(pos, s.role, s.duty)) { s.role = defaultRoleFor(slotToPos(pos)); const r = getRole(s.role); s.duty = r && r.duties.includes('Su') ? 'Su' : (r ? r.duties[0] : 'Su'); }
  }
  return tactic;
}
/** Shape label from the y-bands of the 10 outfield slots, e.g. "4-3-3", "2-3-5" or "3-0-4-3" (back-mid-attacking-forward bands collapse to defenders / midfielders / forwards). */
export function shapeLabel(tactic) {
  let d = 0, m = 0, f = 0;
  for (let i = 0; i < tactic.slots.length; i++) { const s = tactic.slots[i]; if (s.pos === 'GK') continue; const y = slotXY(tactic, i)[1]; if (y < 31) d++; else if (y < 74) m++; else f++; }
  return m ? `${d}-${m}-${f}` : `${d}-${f}`;
}
/** Index of the goalkeeper slot (-1 if none). */
export const gkIndex = tactic => (tactic.slots || []).findIndex(s => s.pos === 'GK');
/** Copy slot definitions (pos, role, duty and coordinates). */
export const copySlots = slots => slots.map(s => (Number.isFinite(s.x) && Number.isFinite(s.y) ? { pos: s.pos, role: s.role, duty: s.duty, x: s.x, y: s.y } : { pos: s.pos, role: s.role, duty: s.duty }));

// ---------------------------------------------------------------- styles & instructions
/** Baseline tactical dimensions per manager style (ment 1..7, block 0..2, press 1..5, line -1..1, tempo -1..1, dir/counter/patience/cross/shoot 0..1, width -1..1, tackle -1..1). */
export const STYLE_BASE = {
  possession: { ment: 4.9, block: 1.15, press: 3.3, line: 0.35, tempo: -0.1, dir: 0.08, width: 0.1, counter: 0, patience: 0.8, cross: 0.25, shoot: 0.25, tackle: -0.1, focus: 'mixed', crossType: 'low' },
  gegenpress: { ment: 5.3, block: 1.75, press: 4.6, line: 0.65, tempo: 0.45, dir: 0.3, width: 0, counter: 0.2, patience: 0.35, cross: 0.4, shoot: 0.5, tackle: 0.4, focus: 'mixed', crossType: 'mixed' },
  counter: { ment: 3.6, block: 0.55, press: 2.3, line: -0.3, tempo: 0.3, dir: 0.5, width: 0, counter: 1, patience: 0.2, cross: 0.35, shoot: 0.4, tackle: 0.1, focus: 'mixed', crossType: 'mixed' },
  direct: { ment: 4.3, block: 1.0, press: 2.8, line: 0, tempo: 0.25, dir: 0.85, width: 0.1, counter: 0.3, patience: 0.15, cross: 0.55, shoot: 0.5, tackle: 0.3, focus: 'mixed', crossType: 'floated' },
  pragmatic: { ment: 4.0, block: 1.0, press: 2.8, line: 0, tempo: 0, dir: 0.4, width: 0, counter: 0.4, patience: 0.5, cross: 0.4, shoot: 0.35, tackle: 0.1, focus: 'mixed', crossType: 'mixed' },
  wing_play: { ment: 4.6, block: 1.1, press: 3.0, line: 0.1, tempo: 0.15, dir: 0.4, width: 0.9, counter: 0.1, patience: 0.4, cross: 0.8, shoot: 0.3, tackle: 0, focus: 'mixed', crossType: 'whipped' },
  park_bus: { ment: 2.2, block: 0.1, press: 1.6, line: -0.75, tempo: -0.2, dir: 0.6, width: -0.2, counter: 0.9, patience: 0.2, cross: 0.4, shoot: 0.3, tackle: 0.35, focus: 'mixed', crossType: 'mixed' },
};
/** Convert tactical dimensions to concrete ip/oop instructions. */
export function instructionsFromDims(d) {
  const ip = {
    mentality: Math.round(clamp(d.ment, 1, 7)), passing: d.dir < 0.25 ? 'short' : d.dir < 0.6 ? 'mixed' : 'direct',
    tempo: d.tempo < -0.3 ? 'low' : d.tempo > 0.3 ? 'high' : 'normal', width: d.width < -0.4 ? 'narrow' : d.width > 0.4 ? 'wide' : 'normal',
    buildUp: d.dir > 0.7 ? 'longBall' : d.dir < 0.3 ? 'playOut' : 'mixed', focus: d.focus || 'mixed', crosses: d.crossType || 'mixed',
    counter: d.counter > 0.5, dribbleMore: !!d.dribbleMore, shootOnSight: d.shoot > 0.6, workIntoBox: d.patience > 0.6, timeWasting: !!d.timeWasting, overlap: d.width > 0.4,
  };
  const oop = {
    block: d.block < 0.7 ? 'low' : d.block < 1.4 ? 'mid' : 'high', line: d.line < -0.35 ? 'deeper' : d.line > 0.35 ? 'higher' : 'normal',
    press: Math.round(clamp(d.press, 1, 5)), tackling: d.tackle < -0.4 ? 'stayOnFeet' : d.tackle > 0.4 ? 'getStuckIn' : 'normal',
    offsideTrap: d.line > 0.5 && d.block >= 1.4, counterPress: d.press >= 3.8, regroup: d.block < 0.7, forceOutside: d.block < 1.4 && d.press < 3.4,
    preventGKShort: d.press >= 4.1 && d.block >= 1.4,
  };
  return { ip, oop };
}

// ---------------------------------------------------------------- availability
/** Competition group used for bans/yellows: 'league:ENG1', 'cup:FACUP', 'europe'. */
export function compGroup(G, fixture) {
  const c = fixture && G.comps?.[fixture.compId]; if (!c) return null;
  if (c.type === 'league') return 'league:' + (c.leagueId || c.id.split('-')[0]);
  if (c.type === 'europe' || c.type === 'intercontinental' || c.type === 'cwc') return c.type === 'europe' ? 'europe' : c.type;
  return 'cup:' + (c.cupId || String(c.id).replace(/-\d{4}$/, ''));
}
/** Can the player be picked on a date (not injured/banned/away on loan)? */
export function isAvailable(p, clubId, date, group = null) {
  if (!p || p.clubId !== clubId) return false;
  if (p.injury && (!p.injury.until || p.injury.until > date)) return false;
  if (group && p.bans && p.bans[group] > 0) return false;
  return true;
}

// ---------------------------------------------------------------- picking
const cacheOf = new WeakMap();
function cache(G) { let c = cacheOf.get(G); if (!c) { c = { squad: new Map(), form: new Map() }; cacheOf.set(G, c); } return c; }

const dynPos = (p, pos) => posOvr(p, pos) + (p.form || 0);
function condPenalty(p, rotate) {
  const f = p.fitness ?? 100, s = p.sharpness ?? 70;
  return Math.max(0, 92 - f) * (rotate ? 0.45 : 0.22) + Math.max(0, 84 - f) * (rotate ? 0.55 : 0.4) + Math.max(0, 65 - s) * 0.07;
}

/** Make tactic.slots exactly 11 entries with one keeper (pad from the formation / a 4-3-3, drop surplus outfield slots). Mutates and returns the tactic. */
export function repairSlots(tactic) {
  if (!tactic) return tactic;
  if (!Array.isArray(tactic.slots)) tactic.slots = [];
  tactic.slots = tactic.slots.filter(s => s && typeof s === 'object');
  if (tactic.slots.length === 11) return tactic;
  const ref = (FORMATIONS[tactic.formation] || FORMATIONS['4-3-3']).slots;
  while (tactic.slots.length > 11) { // drop surplus: last non-keeper slot
    let k = tactic.slots.length - 1; if (tactic.slots[k].pos === 'GK' && k > 0) k--;
    tactic.slots.splice(k, 1);
  }
  const have = new Set(tactic.slots.map(s => s.pos));
  for (const r of ref) { if (tactic.slots.length >= 11) break; if (r.pos === 'GK' && have.has('GK')) continue; tactic.slots.push({ pos: r.pos, role: r.role, duty: r.duty }); }
  while (tactic.slots.length < 11) tactic.slots.push({ pos: 'CM', role: defaultRoleFor('CM'), duty: 'Su' });
  if (Array.isArray(tactic.lineup)) tactic.lineup = tactic.lineup.slice(0, 11);
  return tactic;
}

/** Fill tactic.lineup/bench (and takers) from the club's available players. opts: {rotate, date, fillOnly, compGroup, fast, assignRoles, rotateAmount}. Mutates and returns the tactic. */
export function autoPickLineup(G, clubId, tactic, opts = {}) {
  const club = G.clubs[clubId]; if (!club) return tactic;
  const date = opts.date || G.date; const group = opts.compGroup || null;
  if (!tactic) tactic = defaultTactic(G, clubId, null, { noPick: true });
  repairSlots(tactic);
  const slots = tactic.slots;
  const cands = [];
  for (const id of club.playerIds) { const p = G.players[id]; if (isAvailable(p, clubId, date, group)) cands.push(p); }
  const used = new Set(); const lineup = new Array(11).fill(null);
  if (opts.fillOnly && Array.isArray(tactic.lineup)) {
    for (let i = 0; i < 11; i++) { const id = tactic.lineup[i]; const p = G.players[id]; if (id != null && !used.has(id) && isAvailable(p, clubId, date, group)) { lineup[i] = id; used.add(id); } }
  }
  const gi = Math.max(0, gkIndex(tactic));
  const memo = new Map();
  const roleBased = !opts.fast && !opts.assignRoles;
  const rot = !!opts.rotate; const amt = opts.rotateAmount ?? 1;
  const score = (p, i) => {
    const k = p.id * 16 + i; let v = memo.get(k); if (v !== undefined) return v;
    const s = slots[i];
    let base = roleBased ? roleRating(p, s.role, s.duty, s.pos) : posOvr(p, slotToPos(s.pos));
    base += (p.form || 0) - condPenalty(p, rot);
    if (rot && i !== gi) base -= amt * (R.next() * 4);
    if (i === gi && p.pos !== 'GK') base -= 25;
    if (i !== gi && p.pos === 'GK') base -= 25;
    memo.set(k, base); return base;
  };
  const free = [], pool = cands.filter(p => !used.has(p.id));
  for (let i = 0; i < 11; i++) if (lineup[i] == null) free.push(i);
  // GK first
  const order = free.slice().sort((a, b) => (a === gi ? -1 : b === gi ? 1 : 0));
  if (free.length === 11) {
    const n = pool.length, sc = new Float64Array(11 * n);
    for (let i = 0; i < 11; i++) for (let j = 0; j < n; j++) sc[i * n + j] = score(pool[j], i);
    const sDone = new Uint8Array(11), pDone = new Uint8Array(n);
    for (let round = 0; round < 11; round++) {
      let bi = -1, bj = -1, bv = -1e9;
      for (let i = 0; i < 11; i++) { if (sDone[i]) continue; for (let j = 0; j < n; j++) { if (pDone[j]) continue; const v = sc[i * n + j] + (i === gi && round === 0 ? 1000 : 0); if (v > bv) { bv = v; bi = i; bj = j; } } }
      if (bi < 0) break; sDone[bi] = 1; pDone[bj] = 1; lineup[bi] = pool[bj].id; used.add(pool[bj].id);
    }
    // swap improvement
    for (let pass = 0; pass < 2; pass++) for (let i = 0; i < 11; i++) for (let j = i + 1; j < 11; j++) {
      if (i === gi || j === gi) continue;
      const a = G.players[lineup[i]], b = G.players[lineup[j]]; if (!a || !b) continue;
      if (score(a, j) + score(b, i) > score(a, i) + score(b, j) + 0.5) { lineup[i] = b.id; lineup[j] = a.id; }
    }
  } else {
    for (const i of order) {
      let best = null, bv = -1e9;
      for (const p of pool) { if (used.has(p.id)) continue; const v = score(p, i); if (v > bv) { bv = v; best = p; } }
      if (best) { lineup[i] = best.id; used.add(best.id); }
    }
  }
  // last resort: fewer than 11 available players -> allow anyone at the club (even injured) so a match can be played
  for (let i = 0; i < 11; i++) if (lineup[i] == null) {
    const p = club.playerIds.map(id => G.players[id]).find(q => q && !used.has(q.id));
    if (p) { lineup[i] = p.id; used.add(p.id); }
  }
  tactic.lineup = lineup;
  // roles for AI
  if (opts.assignRoles) {
    const cnt = {};
    const allow = r => (cnt[r.id] || 0) < (UNIQUE_ROLES.has(r.id) ? 1 : 2);
    // assign best-fitting players first so specialist roles go to the players who suit them most
    const idxs = [...Array(11).keys()].sort((a, b) => (G.players[lineup[b]] ? posOvr(G.players[lineup[b]], slotToPos(slots[b].pos)) : 0) - (G.players[lineup[a]] ? posOvr(G.players[lineup[a]], slotToPos(slots[a].pos)) : 0));
    for (const i of idxs) {
      const p = G.players[lineup[i]]; if (!p) continue;
      const b = bestRoleFor(p, slots[i].pos, opts.roleBonus || null, allow);
      if (b) { slots[i].role = b.roleId; slots[i].duty = b.duty; cnt[b.roleId] = (cnt[b.roleId] || 0) + 1; }
    }
  }
  // bench
  const keep = opts.fillOnly && Array.isArray(tactic.bench) ? tactic.bench.filter(id => !used.has(id) && isAvailable(G.players[id], clubId, date, group)) : [];
  const benchIds = [...keep]; const bset = new Set(benchIds);
  const rest = cands.filter(p => !used.has(p.id) && !bset.has(p.id));
  const grp = p => (p.pos === 'GK' ? 'GK' : ['CB', 'LB', 'RB', 'LWB', 'RWB'].includes(p.pos) ? 'DEF' : ['CDM', 'CM', 'CAM', 'LM', 'RM'].includes(p.pos) ? 'MID' : 'ATT');
  const quality = p => posOvr(p, p.pos) + (p.form || 0) - condPenalty(p, false) * 0.5 + (rot ? R.next() * 3 : 0);
  const need = { GK: 1, DEF: 3, MID: 3, ATT: 2 };
  for (const id of benchIds) { const g = grp(G.players[id]); if (need[g] > 0) need[g]--; }
  rest.sort((a, b) => quality(b) - quality(a));
  for (const g of ['GK', 'DEF', 'MID', 'ATT']) for (const p of rest) { if (need[g] <= 0) break; if (grp(p) === g && !bset.has(p.id)) { benchIds.push(p.id); bset.add(p.id); need[g]--; } }
  for (const p of rest) { if (benchIds.length >= 9) break; if (!bset.has(p.id)) { benchIds.push(p.id); bset.add(p.id); } }
  tactic.bench = benchIds.slice(0, 9);
  setTakers(G, tactic);
  return tactic;
}

/** Choose penalty / free-kick / corner takers and captain from the XI. */
export function setTakers(G, tactic) {
  const xi = tactic.lineup.map(id => G.players[id]).filter(Boolean); if (!xi.length) return;
  const by = f => xi.reduce((b, p) => (f(p) > f(b) ? p : b), xi[0]);
  const out = xi.filter(p => p.pos !== 'GK'); const pool = out.length ? out : xi;
  const byo = f => pool.reduce((b, p) => (f(p) > f(b) ? p : b), pool[0]);
  const t = tactic.takers || (tactic.takers = {});
  const ok = id => id != null && tactic.lineup.includes(id);
  if (!ok(t.pen)) t.pen = byo(p => p.attrs.penalties * 0.6 + p.attrs.composure * 0.25 + p.attrs.finishing * 0.15).id;
  if (!ok(t.fk)) t.fk = byo(p => p.attrs.freeKickAccuracy * 0.5 + p.attrs.curve * 0.3 + p.attrs.longShots * 0.2).id;
  if (!ok(t.corner)) t.corner = byo(p => p.attrs.crossing * 0.5 + p.attrs.curve * 0.3 + p.attrs.longPassing * 0.2).id;
  if (!ok(t.captain)) t.captain = by(p => p.attrs.composure + p.attrs.reactions * 0.5 + p.attrs.aggression * 0.2 + Math.min(10, (G.date ? (+G.date.slice(0, 4) - +p.born.slice(0, 4)) : 25)) * 2).id;
}

/** Build a complete tactic for a club (manager style/formation preference, best XI and roles). */
export function defaultTactic(G, clubId, formation = null, opts = {}) {
  const club = G.clubs[clubId]; if (!club) return null;
  const mgr = G.managers?.[club.managerId];
  const prefs = mgr?.preferredFormations?.filter(f => FORMATIONS[f]) || [];
  const fid = formation && FORMATIONS[formation] ? formation : (prefs[0] || '4-3-3');
  const F0 = FORMATIONS[fid];
  const style = STYLE_BASE[mgr?.style] || STYLE_BASE.pragmatic;
  const { ip, oop } = instructionsFromDims(style);
  const tactic = { formation: fid, slots: copySlots(F0.slots), lineup: [], bench: [], ip, oop, takers: {} };
  if (!opts.noPick) autoPickLineup(G, clubId, tactic, { fast: true, assignRoles: true, date: G.date });
  return tactic;
}

/** Re-slot a tactic to a different formation keeping instructions (lineup is re-picked). */
export function changeFormation(G, clubId, tactic, formation, opts = {}) {
  const F0 = FORMATIONS[formation]; if (!F0) return tactic;
  tactic.formation = formation; tactic.slots = copySlots(F0.slots);
  tactic.lineup = []; tactic.bench = [];
  autoPickLineup(G, clubId, tactic, { fast: true, assignRoles: true, ...opts });
  return tactic;
}

// ---------------------------------------------------------------- validation
/** Validate a tactic for a club; returns an array of error strings (empty = ok). */
export function validateTactic(G, clubId, tactic, opts = {}) {
  const errs = [];
  if (!tactic) return ['No tactic'];
  const custom = tactic.formation === 'Custom';
  if (!custom && !FORMATIONS[tactic.formation]) errs.push('Unknown formation');
  if (!Array.isArray(tactic.slots) || tactic.slots.length !== 11) errs.push('Tactic needs 11 slots');
  else {
    const gks = tactic.slots.filter(s => s.pos === 'GK').length;
    if (gks !== 1) errs.push(gks === 0 ? 'You need a goalkeeper: exactly one slot must be the goalkeeper' : 'Only one goalkeeper is allowed');
    if (custom) tactic.slots.forEach((s, i) => { if (!(Number.isFinite(s.x) && Number.isFinite(s.y) && s.x >= 0 && s.x <= 100 && s.y >= 0 && s.y <= 100)) errs.push(`Slot ${i + 1} has no valid pitch position`); });
  }
  if (!Array.isArray(tactic.lineup) || tactic.lineup.length !== 11) { errs.push('Lineup needs 11 players'); return errs; }
  const date = opts.date || G.date, group = opts.compGroup || null; const seen = new Set();
  tactic.lineup.forEach((id, i) => {
    const p = G.players[id];
    if (id == null || !p) { errs.push(`Slot ${i + 1} is empty`); return; }
    if (seen.has(id)) errs.push(`${p.name} is selected twice`); seen.add(id);
    if (p.clubId !== clubId) errs.push(`${p.name} is not at this club`);
    else if (p.injury && p.injury.until > date) errs.push(`${p.name} is injured`);
    else if (group && p.bans?.[group] > 0) errs.push(`${p.name} is suspended`);
    const s = tactic.slots?.[i];
    if (s && !roleAllowed(s.pos, s.role, null) && s.role !== 'GK') errs.push(`Invalid role for ${s.pos}`);
    if (s && getRole(s.role) && !getRole(s.role).duties.includes(s.duty)) errs.push(`Invalid duty for ${s.role}`);
  });
  const gi = gkIndex(tactic); const gk = G.players[tactic.lineup[gi >= 0 ? gi : 0]]; if (gk && gk.pos !== 'GK') errs.push('Goalkeeper slot is not a goalkeeper');
  for (const id of tactic.bench || []) { if (seen.has(id)) errs.push('Bench player is also in the XI'); seen.add(id); const p = G.players[id]; if (!p || p.clubId !== clubId) errs.push('Bench player not at club'); }
  if ((tactic.bench || []).length > 9) errs.push('Bench too large');
  const ip = tactic.ip, oop = tactic.oop;
  if (!ip || !oop) errs.push('Missing instructions'); else if (!(ip.mentality >= 1 && ip.mentality <= 7)) errs.push('Bad mentality');
  return errs;
}

// ---------------------------------------------------------------- profile
const KW = { // per-kind weights for each aggregate
  build: { cb: 1.3, fb: 0.9, wb: 0.7, dm: 1.3, cm: 1.0, wm: 0.4, am: 0.5, wf: 0.2, st: 0.3 },
  pres: { cb: 1.1, fb: 0.9, wb: 0.7, dm: 1.2, cm: 1.1, wm: 0.6, am: 0.7, wf: 0.4, st: 0.4 },
  creat: { cb: 0.1, fb: 0.3, wb: 0.5, dm: 0.6, cm: 1.0, wm: 0.9, am: 1.4, wf: 0.9, st: 0.4 },
  def: { cb: 1.4, fb: 0.9, wb: 0.6, dm: 1.0, cm: 0.5, wm: 0.25, am: 0.12, wf: 0.1, st: 0.08 },
  aerD: { cb: 1.5, fb: 0.3, wb: 0.25, dm: 0.6, cm: 0.3, wm: 0.1, am: 0.1, wf: 0.1, st: 0.3 },
  aerA: { cb: 0.35, fb: 0.1, wb: 0.1, dm: 0.15, cm: 0.2, wm: 0.1, am: 0.3, wf: 0.5, st: 1.2 },
  fin: { cb: 0.05, fb: 0.1, wb: 0.1, dm: 0.1, cm: 0.3, wm: 0.5, am: 0.9, wf: 1.0, st: 1.5 },
  drib: { cb: 0.1, fb: 0.4, wb: 0.4, dm: 0.2, cm: 0.5, wm: 1.0, am: 1.0, wf: 1.0, st: 0.6 },
  paceA: { cb: 0.05, fb: 0.4, wb: 0.5, dm: 0.1, cm: 0.3, wm: 1.0, am: 0.8, wf: 1.5, st: 1.5 },
  paceD: { cb: 1.5, fb: 1.0, wb: 0.6, dm: 0.6, cm: 0.2, wm: 0.1, am: 0.05, wf: 0.05, st: 0.05 },
  press: { cb: 0.3, fb: 0.5, wb: 0.5, dm: 0.8, cm: 1.0, wm: 0.8, am: 0.8, wf: 0.8, st: 1.0 },
  cross: { cb: 0.02, fb: 0.7, wb: 0.9, dm: 0.05, cm: 0.1, wm: 1.0, am: 0.2, wf: 0.9, st: 0.02 },
};
// share of each composite that is "physical" (scaled harder by fatigue)
const PS = { defQ: 0.1, aerD: 0.55, aerA: 0.55, buildUp: 0, pressRes: 0.15, creat: 0, fin: 0, drib: 0.1, paceA: 1, paceD: 1, pressCap: 0.6, crossQ: 0, stamina: 1, aggr: 0 };

/** Per-player attribute composites at full energy (used by profiles and the match engine). */
export function composites(p) {
  const a = p.attrs;
  return {
    defQ: a.defensiveAwareness * 0.3 + a.standingTackle * 0.25 + a.slidingTackle * 0.13 + a.interceptions * 0.22 + a.strength * 0.1,
    aerD: a.headingAccuracy * 0.45 + a.jumping * 0.35 + a.strength * 0.2,
    aerA: a.headingAccuracy * 0.45 + a.jumping * 0.35 + a.strength * 0.2,
    buildUp: a.shortPassing * 0.35 + a.longPassing * 0.15 + a.vision * 0.15 + a.ballControl * 0.2 + a.composure * 0.15,
    pressRes: a.composure * 0.3 + a.ballControl * 0.25 + a.agility * 0.12 + a.balance * 0.08 + a.dribbling * 0.1 + a.strength * 0.07 + a.reactions * 0.08,
    creat: a.vision * 0.3 + a.shortPassing * 0.28 + a.crossing * 0.12 + a.dribbling * 0.15 + a.ballControl * 0.1 + a.curve * 0.05,
    fin: a.finishing * 0.5 + a.composure * 0.18 + a.positioning * 0.17 + a.shotPower * 0.15,
    drib: a.dribbling * 0.5 + a.ballControl * 0.25 + a.agility * 0.15 + a.acceleration * 0.1,
    paceA: (a.acceleration + a.sprintSpeed) / 2, paceD: (a.acceleration + a.sprintSpeed) / 2,
    pressCap: a.stamina * 0.35 + a.aggression * 0.2 + a.reactions * 0.2 + a.acceleration * 0.15 + a.interceptions * 0.1,
    crossQ: a.crossing * 0.55 + a.curve * 0.15 + a.longPassing * 0.15 + a.shortPassing * 0.15,
    stamina: a.stamina, aggr: a.aggression * 0.6 + (100 - a.composure) * 0.1 + 30,
  };
}
function wavg(ents, tab, fxKey, fxMul, name, minW = 0.02) {
  let s = 0, t = 0; const ps = PS[name];
  for (const e of ents) {
    if (e.kind === 'gk') continue;
    let w = (tab[e.kind] ?? 0.2) * (1 + (fxKey ? e.fx[fxKey] * fxMul : 0)); if (w < minW) w = minW;
    s += w * (e.c[name] * (ps * e.mp + (1 - ps) * e.mt) + e.f); t += w;
  }
  return t ? s / t : 50;
}

/** Entries for the XI of a tactic: [{p,slot,gp,kind,role,duty,fx,e,mt,mp,f,c}]. energy: optional array (0..1) per slot; comp: optional Map of composites. */
export function buildEntries(G, tactic, energy = null, lineup = null, comp = null) {
  const ids = lineup || tactic.lineup, out = [];
  for (let i = 0; i < 11; i++) {
    const p = G.players[ids[i]]; if (!p) continue;
    const s = tactic.slots[i]; const gp = slotToPos(s.pos);
    let role = getRole(s.role); if (!role) role = getRole(defaultRoleFor(gp));
    const duty = role.duties.includes(s.duty) ? s.duty : role.duties[0];
    const e = energy ? energy[i] : clamp(((p.fitness ?? 100) / 100) * (0.94 + 0.06 * (p.sharpness ?? 70) / 100), 0.3, 1);
    let c = comp && comp.get(p.id); if (!c) { c = composites(p); if (comp) comp.set(p.id, c); }
    const [sx, sy] = slotXY(tactic, i);
    out.push({ i, p, slot: s.pos, gp, x: sx, y: sy, kind: slotKind(s.pos), role, duty, fx: effectsFor(role.id, duty), e, mt: 0.88 + 0.12 * e, mp: 0.62 + 0.38 * e, f: p.form || 0, c });
  }
  return out;
}

const gv = (e, k) => e.p.attrs[k] * ({ acceleration: 1, sprintSpeed: 1, stamina: 1, strength: 1, jumping: 1, agility: 1, balance: 1 }[k] ? e.mp : e.mt) + e.f;

// ---------------------------------------------------------------- geometry of the XI (free-placement aware)
const CH_X = [17, 50, 83];
const memb = x => { const a = CH_X.map(c => Math.max(0, 1 - Math.abs(x - c) / 42)); const t = a[0] + a[1] + a[2] || 1; return [a[0] / t, a[1] / t, a[2] / t]; };
const COVER_W = { cb: 1, fb: 1, wb: 0.9, dm: 1, cm: 0.95, wm: 0.8, am: 0.7, wf: 0.6, st: 0.5, gk: 0 };
const ATT_W = { st: 1, wf: 1, am: 0.85, wm: 0.7, cm: 0.45, wb: 0.5, fb: 0.3, dm: 0.2, cb: 0.1, gk: 0 };
const dY = y => clamp((62 - y) / 44, 0, 1), aY = y => clamp((y - 45) / 40, 0, 1), mY = y => clamp(1 - Math.abs(y - 50) / 28, 0, 1);
/** Raw geometry sums per channel (left, centre, right) for a list of {kind,x,y,fx?}. */
function rawShape(list) {
  const cover = [0, 0, 0], att = [0, 0, 0], mid = [0, 0, 0]; let wide = 0; const ys = [];
  for (const e of list) {
    if (e.kind === 'gk') continue;
    const m = memb(e.x), fx = e.fx;
    const cw = (COVER_W[e.kind] ?? 0.7) * dY(e.y) * (1 + (fx ? 0.5 * fx.rest : 0));
    const aw = (ATT_W[e.kind] ?? 0.3) * aY(e.y) * (1 + (fx ? 0.3 * (fx.box + fx.runs + fx.shoot * 0.5) : 0));
    const mw = mY(e.y) * (e.kind === 'cb' ? 0.6 : 1);
    for (let c = 0; c < 3; c++) { cover[c] += cw * m[c]; att[c] += aw * m[c]; mid[c] += mw * m[c]; }
    if (e.y >= 45 && Math.abs(e.x - 50) >= 32) wide++;
    ys.push(e.y);
  }
  ys.sort((a, b) => a - b); const n = ys.length;
  const lo = n ? ys.slice(0, Math.min(3, n)) : [20], hi = n ? ys.slice(Math.max(0, n - 3)) : [80];
  const lineY = lo.reduce((a, b) => a + b, 0) / lo.length, topY = hi.reduce((a, b) => a + b, 0) / hi.length;
  return { cover, att, mid, wide, lineY, stretch: topY - lineY };
}
// reference geometry = average over the built-in formations (so ratios are ~1 for ordinary shapes)
const REF = (() => {
  const acc = { cover: [0, 0, 0], att: [0, 0, 0], mid: [0, 0, 0], wide: 0, lineY: 0, stretch: 0 }; let n = 0;
  for (const f of Object.values(FORMATIONS)) {
    const r = rawShape(f.slots.map(s => ({ kind: slotKind(s.pos), x: s.x, y: s.y, fx: null })));
    for (const k of ['cover', 'att', 'mid']) for (let c = 0; c < 3; c++) acc[k][c] += r[k][c];
    acc.wide += r.wide; acc.lineY += r.lineY; acc.stretch += r.stretch; n++;
  }
  for (const k of ['cover', 'att', 'mid']) for (let c = 0; c < 3; c++) acc[k][c] /= n;
  acc.wide /= n; acc.lineY /= n; acc.stretch /= n;
  // symmetric references per channel (left/right share the average)
  for (const k of ['cover', 'att', 'mid']) { const a = (acc[k][0] + acc[k][2]) / 2; acc[k][0] = a; acc[k][2] = a; }
  return acc;
})();
/** Ratios of the XI's shape against the reference formation shape: {cover:[l,c,r], att:[l,c,r], coverTot, attTot, mid, wide, lineY, stretch, compact}. */
export function computeShape(ents) {
  const r = rawShape(ents);
  const rt = (a, ref) => a.map((v, c) => Math.max(0.08, v / ref[c]));
  const sum = a => a[0] + a[1] + a[2];
  return { cover: rt(r.cover, REF.cover), att: rt(r.att, REF.att), coverTot: Math.max(0.08, sum(r.cover) / sum(REF.cover)), attTot: Math.max(0.08, sum(r.att) / sum(REF.att)), attRaw: r.att, mid: Math.max(0.08, sum(r.mid) / sum(REF.mid)),
    wide: r.wide, wideRef: REF.wide, lineY: r.lineY, lineRef: REF.lineY, stretch: r.stretch, compact: clamp((REF.stretch - r.stretch) / 20, -1, 1) };
}
/** Shape summary of a tactic (no players needed): same fields as computeShape. */
export function shapeOf(tactic) {
  const list = []; tactic.slots.forEach((s, i) => { const [x, y] = slotXY(tactic, i); list.push({ kind: slotKind(s.pos), x, y, fx: null }); });
  return computeShape(list);
}

/** Numeric team profile (attribute aggregates on ~40..90 scale plus instruction-derived tendencies). opts.noRating skips the role-rating average. */
export function computeProfile(ents, tactic, opts = {}) {
  const ip = tactic.ip || {}, oop = tactic.oop || {};
  const gk = ents.find(e => e.kind === 'gk');
  const P = {};
  P.gk = gk ? (gv(gk, 'gkDiving') * 0.28 + gv(gk, 'gkReflexes') * 0.28 + gv(gk, 'gkHandling') * 0.22 + gv(gk, 'gkPositioning') * 0.22) : 40;
  P.gkDist = gk ? (gv(gk, 'gkKicking') * 0.45 + gv(gk, 'shortPassing') * 0.25 + gv(gk, 'composure') * 0.3) + gk.fx.dist * 12 : 45;
  P.sweep = gk ? gk.fx.sweep * (0.55 + 0.45 * (gv(gk, 'reactions') + gv(gk, 'acceleration') + gv(gk, 'defensiveAwareness')) / 240) : 0;
  P.defQ = wavg(ents, KW.def, 'defend', 0.6, 'defQ');
  P.aerD = wavg(ents, KW.aerD, 'aerial', 0.5, 'aerD');
  P.aerA = wavg(ents, KW.aerA, 'aerial', 1.4, 'aerA');
  P.buildUp = wavg(ents, KW.build, 'buildUp', 0.7, 'buildUp');
  P.pressRes = wavg(ents, KW.pres, 'progress', 0.4, 'pressRes');
  P.creat = wavg(ents, KW.creat, 'creative', 1.0, 'creat');
  P.fin = wavg(ents, KW.fin, 'shoot', 1.0, 'fin');
  P.drib = wavg(ents, KW.drib, 'dribble', 0.8, 'drib');
  P.paceA = wavg(ents, KW.paceA, 'runs', 0.8, 'paceA');
  P.paceD = wavg(ents, KW.paceD, null, 0, 'paceD');
  P.pressCap = wavg(ents, KW.press, 'press', 0.8, 'pressCap');
  P.crossQ = wavg(ents, KW.cross, 'cross', 0.8, 'crossQ');
  P.stamina = wavg(ents, KW.press, null, 0, 'stamina');
  P.aggr = wavg(ents, KW.def, 'agg', 1.0, 'aggr');
  // rest defence: share of players that stay behind the ball
  let rs = 0;
  for (const e of ents) {
    const k = e.kind; if (k === 'gk') continue;
    const base = k === 'cb' ? 1.0 : k === 'dm' ? 0.7 : k === 'fb' ? 0.4 : k === 'wb' ? 0.3 : k === 'cm' ? 0.22 : k === 'wm' ? 0.08 : 0.0;
    rs += clamp(base + e.fx.rest * (k === 'cb' ? 0.2 : 0.55), 0, 1);
  }
  P.rest = clamp((rs - 2.0) / 3.2, 0, 1);
  P.wideAtt = ents.reduce((s, e) => s + (['wf', 'wm', 'fb', 'wb'].includes(e.kind) ? Math.max(0.1, 0.5 + e.fx.wide) : 0), 0) / 4;
  P.cutIn = ents.reduce((s, e) => s + (['wf', 'wm', 'am', 'wb', 'fb'].includes(e.kind) ? e.fx.cutIn : 0), 0);
  if (!opts.noRating) P.rating = ents.reduce((s, e) => s + roleRating(e.p, e.role.id, e.duty, e.slot), 0) / (ents.length || 1);
  // instructions -> tendencies
  const M = ip.mentality || 4;
  P.ment = M;
  P.tempo = ip.tempo === 'high' ? 1.14 : ip.tempo === 'low' ? 0.88 : 1;
  P.dir = clamp({ short: 0.05, mixed: 0.13, direct: 0.28 }[ip.passing || 'mixed'] + { playOut: -0.03, mixed: 0, longBall: 0.14 }[ip.buildUp || 'mixed'] + (M - 4) * 0.008 + (ip.tempo === 'high' ? 0.02 : 0), 0.02, 0.5);
  P.widthI = ip.width === 'wide' ? 1 : ip.width === 'narrow' ? -1 : 0;
  P.crossType = ip.crosses || 'mixed'; P.focus = ip.focus || 'mixed';
  P.counter = ip.counter ? 1 : 0;
  P.patience = (ip.workIntoBox ? 0.5 : 0.2) + (ip.passing === 'short' ? 0.25 : ip.passing === 'direct' ? -0.15 : 0.05) + (ip.tempo === 'low' ? 0.12 : ip.tempo === 'high' ? -0.1 : 0);
  P.shootOnSight = ip.shootOnSight ? 1 : 0;
  P.dribbleMore = ip.dribbleMore ? 1 : 0;
  P.timeWaste = ip.timeWasting ? 1 : 0;
  P.blockV = { low: 0, mid: 0.5, high: 1 }[oop.block || 'mid'];
  P.shape = computeShape(ents);
  P.line = clamp(0.5 * ({ low: 0.12, mid: 0.5, high: 0.88 }[oop.block || 'mid']) + 0.5 * (0.5 + { deeper: -0.3, normal: 0, higher: 0.3 }[oop.line || 'normal']) + clamp(0.011 * (P.shape.lineY - P.shape.lineRef), -0.22, 0.4), 0, 1);
  P.pressLvl = ((oop.press || 3) - 1) / 4;
  P.offTrap = oop.offsideTrap ? 1 : 0;
  P.tackling = oop.tackling === 'getStuckIn' ? 1 : oop.tackling === 'stayOnFeet' ? -1 : 0;
  P.counterPress = oop.counterPress ? 1 : 0;
  P.regroup = oop.regroup ? 1 : 0;
  P.forceOut = oop.forceOutside ? 1 : 0;
  P.noShortGK = oop.preventGKShort ? 1 : 0;
  return P;
}

/** Team profile for a club/tactic (fitness-aware unless opts.fresh). */
export function tacticProfile(G, clubId, tactic, opts = {}) {
  const t = tactic || G.clubs[clubId]?.tactic; if (!t) return null;
  const ents = buildEntries(G, t, opts.fresh ? new Array(11).fill(1) : opts.energy || null);
  return computeProfile(ents, t);
}

// ---------------------------------------------------------------- squad strength (cached per day)
/** Probable-XI strength (avg position rating + form) for a club in a given formation; cached per calendar day (never by time since first built, so save/load stays deterministic). */
export function teamStrength(G, clubId, formation = null) {
  const club = G.clubs[clubId]; if (!club) return 60;
  const c = cache(G); const fid = formation || club.tactic?.formation || '4-3-3';
  const key = clubId + '|' + fid; const hit = c.squad.get(key);
  const dn = dayNum(G.date);
  if (hit && Math.floor((dn + 3) / 7) === Math.floor((hit.dn + 3) / 7) && hit.n === club.playerIds.length) return hit.v; // same calendar week (Mon-Sun): fixed schedule, so save/load stays deterministic // keyed by calendar day only: a reloaded save recomputes exactly what the live game would
  const F0 = FORMATIONS[fid] || (fid === 'Custom' && club.tactic?.slots?.length === 11 ? { id: 'Custom', slots: club.tactic.slots } : FORMATIONS['4-3-3']);
  const tmp = { formation: F0.id, slots: copySlots(F0.slots), lineup: [], bench: [], ip: {}, oop: {}, takers: {} };
  autoPickLineup(G, clubId, tmp, { fast: true, date: G.date });
  let s = 0, n = 0;
  tmp.lineup.forEach((id, i) => { const p = G.players[id]; if (p) { s += dynPos(p, slotToPos(tmp.slots[i].pos)) * (i === 0 ? 0.9 : 1); n += i === 0 ? 0.9 : 1; } });
  const v = n ? s / n : 50; c.squad.set(key, { dn, n: club.playerIds.length, v });
  return v;
}
/** Best formation (from a candidate list) for the squad; cached per calendar day. */
export function bestFormationFor(G, clubId, candidates) {
  const c = cache(G); const key = clubId + '|' + candidates.join(','); const hit = c.form.get(key);
  const dn = dayNum(G.date);
  if (hit && Math.floor((dn + 3) / 7) === Math.floor((hit.dn + 3) / 7)) return hit.f;
  let best = candidates[0], bv = -1e9;
  candidates.forEach((f, i) => { const v = teamStrength(G, clubId, f) + (i === 0 ? 0.6 : i === 1 ? 0.2 : 0); if (v > bv) { bv = v; best = f; } });
  c.form.set(key, { dn, f: best }); return best;
}
const dayNum = d => Math.floor(Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10)) / 86400000);
