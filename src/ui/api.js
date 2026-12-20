// Defensive adapters over engine/world modules. All calls are guarded: a stub (null) or a throw degrades gracefully.
import * as ratings from '../engine/ratings.js';
import * as tactics from '../engine/tactics.js';
import * as roles from '../engine/roles.js';
import * as aiTactics from '../engine/ai_tactics.js';
import * as game from '../core/game.js';
import * as state from '../core/state.js';
import * as transfers from '../world/transfers.js';
import * as contracts from '../world/contracts.js';
import * as retraining from '../world/retraining.js';
import * as managers from '../world/managers.js';
import * as finance from '../world/finance.js';
import * as competitions from '../world/competitions.js';
import * as valuation from '../world/valuation.js';
import * as board from '../world/board.js';
import { R } from '../core/rng.js';
import { S } from './ctx.js';

// training.js is new in round 2: load it softly so the UI still boots if it is absent.
export let training = null;
try { training = await import('../world/training.js'); } catch (e) { training = null; }

export { ratings, tactics, roles, aiTactics, game, state, transfers, contracts, retraining, managers, finance, competitions, valuation, board };

/** Call fn guardedly; returns fallback on stub/throw. */
export function safe(fn, args = [], fallback = null) {
  if (typeof fn !== 'function') return fallback;
  try { const r = fn(...args); return r == null ? fallback : r; } catch (e) { console.warn('[ui] call failed', fn.name, e); return fallback; }
}
/** Run fn without disturbing the persisted RNG stream (for UI previews). */
export function preview(fn) {
  const st = R.getState();
  try { return fn(); } catch (e) { console.warn('[ui] preview failed', e); return null; } finally { R.setState(st); }
}

// ---------- formations ----------
const GUESS_Y = { GK: 91, CB: 76, LB: 74, RB: 74, LWB: 62, RWB: 62, CDM: 61, CM: 48, LM: 46, RM: 46, CAM: 34, LW: 24, RW: 24, ST: 13 };
const slotPos = c => { try { return ratings.slotToPos(c); } catch { return c; } };

function normFormation(name, def) {
  const arr = Array.isArray(def) ? def : (def && (def.slots || def.positions)) || [];
  let slots = arr.map(s => (typeof s === 'string' ? { pos: s } : { ...s, pos: s.pos || s.slot || s.code || s.id }));
  const scale = slots.some(s => (s.x ?? 0) > 1.001 || (s.y ?? 0) > 1.001) ? 1 : 100;
  const have = slots.length && slots.every(s => typeof s.x === 'number' && typeof s.y === 'number');
  if (have) {
    slots = slots.map(s => ({ ...s, x: s.x * scale, y: s.y * scale }));
    const gk = slots.find(s => s.pos === 'GK');
    if (gk && gk.y < 50) slots = slots.map(s => ({ ...s, y: 100 - s.y }));
    const L = slots.filter(s => /^L/.test(s.pos)), Rr = slots.filter(s => /^R/.test(s.pos));
    if (L.length && Rr.length && L.reduce((a, s) => a + s.x, 0) / L.length > Rr.reduce((a, s) => a + s.x, 0) / Rr.length) slots = slots.map(s => ({ ...s, x: 100 - s.x }));
  } else {
    // heuristic layout
    const rows = {};
    slots.forEach((s, i) => { s._i = i; const y = GUESS_Y[slotPos(s.pos)] ?? 50; (rows[y] ||= []).push(s); });
    for (const y in rows) {
      const r = rows[y]; r.sort((a, b) => xRank(a.pos) - xRank(b.pos));
      r.forEach((s, i) => { s.y = +y; s.x = r.length === 1 ? 50 : 14 + (72 * i) / (r.length - 1); });
    }
    slots.sort((a, b) => a._i - b._i);
  }
  return { name, label: def?.name || name, slots };
}
const xRank = p => (/^L/.test(p) ? 0 : /^R/.test(p) ? 2 : 1);

export function formationList() {
  const F = tactics.FORMATIONS; if (!F) return [];
  const entries = Array.isArray(F) ? F.map(f => [f.id || f.name, f]) : Object.entries(F);
  return entries.map(([n, d]) => normFormation(n, d)).filter(f => f.slots.length === 11);
}
export const formationByName = n => formationList().find(f => f.name === n) || null;

// ---------- roles ----------
let roleMap = null;
function roleIndex() { if (!roleMap) { roleMap = {}; for (const r of roles.ROLES || []) roleMap[r.id] = r; } return roleMap; }
export const roleName = id => roleIndex()[id]?.name || String(id || '').replace(/_/g, ' ');
export function rolesForSlot(slotCode) {
  const list = safe(roles.rolesForSlot, [slotCode], []);
  return (Array.isArray(list) ? list : []).map(r => (typeof r === 'string' ? roleIndex()[r] || { id: r, name: r, duties: ['De', 'Su', 'At'] } : r));
}
export function roleRate(p, roleId, duty) {
  const v = safe(roles.roleRating, [p, roleId, duty], null);
  return typeof v === 'number' ? Math.round(v) : null;
}
export const DUTY_NAMES = { De: 'Defend', Su: 'Support', At: 'Attack' };
export const posRate = (p, slotCode) => { try { return ratings.posOvr(p, slotPos(slotCode)); } catch { return 0; } };

export function describe(tactic) {
  if (!tactic) return '';
  return safe(aiTactics.describeTactic, [tactic], null) || `${MENT[(tactic.ip?.mentality || 4) - 1]}, ${tactic.oop?.block || 'mid'} block`;
}
export const MENT = ['Very Defensive', 'Defensive', 'Cautious', 'Balanced', 'Positive', 'Attacking', 'Very Attacking'];

// ---------- presets ----------
export const PRESETS = {
  'Low Block Counter': { ip: { mentality: 2, passing: 'direct', tempo: 'normal', width: 'normal', buildUp: 'longBall', focus: 'mixed', crosses: 'mixed', counter: true, dribbleMore: false, shootOnSight: false, workIntoBox: false, timeWasting: true, overlap: false },
    oop: { block: 'low', line: 'deeper', press: 1, tackling: 'normal', offsideTrap: false, counterPress: false, regroup: true, forceOutside: true, preventGKShort: false } },
  'Mid Block Pragmatic': { ip: { mentality: 4, passing: 'mixed', tempo: 'normal', width: 'normal', buildUp: 'mixed', focus: 'mixed', crosses: 'mixed', counter: true, dribbleMore: false, shootOnSight: false, workIntoBox: true, timeWasting: false, overlap: false },
    oop: { block: 'mid', line: 'normal', press: 3, tackling: 'normal', offsideTrap: false, counterPress: false, regroup: true, forceOutside: false, preventGKShort: false } },
  'Gegenpress': { ip: { mentality: 6, passing: 'direct', tempo: 'high', width: 'wide', buildUp: 'mixed', focus: 'mixed', crosses: 'low', counter: true, dribbleMore: false, shootOnSight: false, workIntoBox: false, timeWasting: false, overlap: true },
    oop: { block: 'high', line: 'higher', press: 5, tackling: 'getStuckIn', offsideTrap: true, counterPress: true, regroup: false, forceOutside: true, preventGKShort: true } },
  'Possession': { ip: { mentality: 5, passing: 'short', tempo: 'low', width: 'normal', buildUp: 'playOut', focus: 'mixed', crosses: 'low', counter: false, dribbleMore: false, shootOnSight: false, workIntoBox: true, timeWasting: false, overlap: false },
    oop: { block: 'high', line: 'higher', press: 4, tackling: 'normal', offsideTrap: true, counterPress: true, regroup: false, forceOutside: false, preventGKShort: false } },
  'Wing Play': { ip: { mentality: 5, passing: 'mixed', tempo: 'normal', width: 'wide', buildUp: 'mixed', focus: 'mixed', crosses: 'whipped', counter: false, dribbleMore: true, shootOnSight: false, workIntoBox: false, timeWasting: false, overlap: true },
    oop: { block: 'mid', line: 'normal', press: 3, tackling: 'normal', offsideTrap: false, counterPress: false, regroup: true, forceOutside: false, preventGKShort: false } },
  'Direct': { ip: { mentality: 5, passing: 'direct', tempo: 'high', width: 'normal', buildUp: 'longBall', focus: 'center', crosses: 'floated', counter: true, dribbleMore: false, shootOnSight: true, workIntoBox: false, timeWasting: false, overlap: false },
    oop: { block: 'mid', line: 'normal', press: 3, tackling: 'getStuckIn', offsideTrap: false, counterPress: false, regroup: true, forceOutside: false, preventGKShort: false } },
};

// ---------- players ----------
export function searchLocal(f) {
  const G = S.G, out = [];
  const q = (f.text || '').toLowerCase().trim();
  const lg = f.leagueId;
  const groups = f.group ? { GK: ['GK'], DEF: ['CB', 'LB', 'RB', 'LWB', 'RWB'], MID: ['CDM', 'CM', 'LM', 'RM', 'CAM'], ATT: ['LW', 'RW', 'ST'] }[f.group] : null;
  for (const p of Object.values(G.players)) {
    if (p.clubId === G.userClubId && !f.includeOwn) continue;
    if (q && !p.name.toLowerCase().includes(q)) continue;
    if (f.pos && p.pos !== f.pos && !(p.alt || []).includes(f.pos)) continue;
    if (groups && !groups.includes(p.pos)) continue;
    const a = ratings.age(p, G.date);
    if (f.minAge && a < f.minAge) continue; if (f.maxAge && a > f.maxAge) continue;
    if (f.freeAgents && p.clubId != null) continue;
    if (lg && G.clubs[p.clubId]?.leagueId !== lg) continue;
    if (f.natId && p.natId !== f.natId) continue;
    if (f.listed && !(p.listed || G.market.listed.includes(p.id))) continue;
    if (f.expiring && !(p.contract && p.contract.until <= (G.season + 1) + '-06-30')) continue;
    if (f.maxValue && p.value > f.maxValue) continue;
    const o = ratings.ovr(p);
    if (f.minOvr && o < f.minOvr) continue; if (f.maxOvr && o > f.maxOvr) continue;
    out.push(p);
  }
  return out;
}
