// FM-inspired role catalogue. Each role has key attributes (for role suitability) and "effects" used by the match engine.
import { posOvr, formulaOvr, slotToPos, posSimilarity } from './ratings.js';

/** Effect keys (all roughly -1..+1 modifiers; 0 = neutral). */
export const EFFECT_KEYS = ['shoot', 'box', 'cutIn', 'cross', 'wide', 'creative', 'buildUp', 'progress', 'press', 'defend', 'rest', 'runs',
  'aerial', 'dribble', 'longPass', 'drop', 'sweep', 'dist', 'agg', 'fatigue', 'invol'];

const parse = s => { const o = {}; for (const t of s.split(/\s+/)) { if (!t) continue; const [k, v] = t.split(':'); o[k] = v ? +v : 1; } return o; };
const A = { // attribute shorthands
  sp: 'shortPassing', lp: 'longPassing', vi: 'vision', bc: 'ballControl', dr: 'dribbling', co: 'composure', fi: 'finishing', po: 'positioning',
  he: 'headingAccuracy', ju: 'jumping', st: 'strength', ag: 'aggression', da: 'defensiveAwareness', stt: 'standingTackle', slt: 'slidingTackle',
  inte: 'interceptions', cr: 'crossing', sta: 'stamina', ac: 'acceleration', spr: 'sprintSpeed', re: 'reactions', ls: 'longShots', sh: 'shotPower',
};
// key attr strings use shorthand keys expanded here
const keyOf = s => { const o = {}; for (const [k, v] of Object.entries(parse(s))) o[A[k] || k] = v; return o; };

const ALL = ['De', 'Su', 'At'];
export const ROLES = [];
const ROLE_BY_ID = {};
function def(id, name, positions, duties, key, fx, desc = '') {
  const r = { id, name, positions: positions.split(' '), duties: duties.split(' '), keyAttrs: keyOf(key), effects: parse(fx), desc };
  ROLES.push(r); ROLE_BY_ID[id] = r; return r;
}
const GKA = 'gkDiving:3 gkHandling:3 gkReflexes:3 gkPositioning:3 re';
// ---- Goalkeepers
def('goalkeeper', 'Goalkeeper', 'GK', 'De', GKA + ' gkKicking:0.5', '', 'Shot-stopper, stays on the line.');
def('sweeperKeeper', 'Sweeper Keeper', 'GK', 'De Su At', GKA + ' gkKicking:1.5 sp:1 co:1 da:1 ac:1', 'sweep:0.8 dist:0.5 buildUp:0.4', 'Sweeps behind a high line and starts attacks.');
// ---- Centre-backs
def('centralDefender', 'Central Defender', 'CB', ALL.join(' '), 'da:3 stt:2 slt inte:2 he:2 st:2 ju', 'defend:0.5 aerial:0.3', 'Solid, no-frills defender.');
def('ballPlayingDefender', 'Ball-Playing Defender', 'CB', ALL.join(' '), 'da:2 stt:2 inte:2 he sp:2 lp:2 co:2 bc vi', 'defend:0.3 buildUp:0.6 progress:0.4 longPass:0.3', 'Steps out and splits lines with passes.');
def('noNonsenseCB', 'No-Nonsense Centre-Back', 'CB', 'De', 'da:2 stt:2 slt he:2 ju:2 st:2.5 ag:2 inte', 'defend:0.6 aerial:0.5 buildUp:-0.5 agg:0.3 longPass:0.2', 'Clears everything, never plays out.');
def('wideCB', 'Wide Centre-Back', 'CB', ALL.join(' '), 'da:2 stt:2 slt inte:2 spr ac sta:2 cr', 'defend:0.3 wide:0.35 progress:0.3 rest:-0.1 cross:0.1', 'Covers the channels, overlaps in a back three.');
def('libero', 'Libero', 'CB', 'De Su', 'da:2 inte:2 lp:2 vi:2 bc:2 sp:2 co:2 stt', 'buildUp:0.7 progress:0.6 creative:0.2 sweep:0.2', 'Sweeper who carries and distributes.');
// ---- Full-backs / wing-backs
const FB = 'LB RB LWB RWB';
def('fullBack', 'Full-Back', FB, ALL.join(' '), 'stt:2 slt da:2 inte:2 cr sta:2 spr ac', 'defend:0.3 wide:0.3 cross:0.3', 'Balanced flank defender.');
def('wingBack', 'Wing-Back', FB, ALL.join(' '), 'cr:2 sta:3 spr:2 ac:2 dr bc sp stt da', 'wide:0.6 cross:0.5 progress:0.3 rest:-0.2 fatigue:0.2', 'Provides width and delivery all game.');
def('completeWingBack', 'Complete Wing-Back', FB, 'Su At', 'cr:2 sta:3 spr:2 ac:2 dr:2 bc:2 sp:2 vi', 'wide:0.7 cross:0.5 creative:0.3 dribble:0.3 progress:0.5 rest:-0.5 fatigue:0.4', 'Roams the whole flank, creates and crosses.');
def('invertedFullBack', 'Inverted Full-Back', FB, 'De', 'da:2 stt:2 inte:2 sp:2 lp bc co:2 vi', 'wide:-0.5 buildUp:0.6 progress:0.3 defend:0.3 cross:-0.4 rest:0.1', 'Tucks into midfield in possession.');
def('invertedWingBack', 'Inverted Wing-Back', FB, ALL.join(' '), 'sp:2 bc:2 vi dr sta:2 stt da inte co', 'wide:-0.3 buildUp:0.5 creative:0.3 progress:0.5 cutIn:0.3 rest:-0.2', 'Drifts inside to add a midfield body.');
def('noNonsenseFB', 'No-Nonsense Full-Back', FB, 'De', 'stt:2 slt:2 da:2 inte he ju st ag:2 spr', 'defend:0.6 buildUp:-0.4 cross:-0.3 aerial:0.2 agg:0.3 wide:0.1', 'Defends first, second and third.');
// ---- Defensive midfield (and CM where listed)
def('defensiveMidfielder', 'Defensive Midfielder', 'CDM CM', 'De Su', 'da:2 stt:2 inte:2 sp:2 bc co re sta st', 'defend:0.45 rest:0.3 buildUp:0.2 press:0.1', 'Screens the back line.');
def('anchor', 'Anchor', 'CDM', 'De', 'da:3 inte:3 stt:2 po co st ag', 'defend:0.8 rest:0.8 buildUp:0.1 press:-0.2 runs:-0.5', 'Sits in front of the centre-backs.');
def('halfBack', 'Half-Back', 'CDM', 'De', 'da:3 inte:2 stt:2 sp:2 co:2 po st', 'defend:0.6 rest:0.5 buildUp:0.3 drop:0.5', 'Drops between the centre-backs in possession.');
def('deepLyingPlaymaker', 'Deep-Lying Playmaker', 'CDM CM', 'De Su', 'sp:3 lp:2.5 vi:3 co:2 bc:2 da', 'buildUp:0.8 creative:0.4 progress:0.4 longPass:0.4 defend:0.1', 'Dictates tempo from deep.');
def('ballWinningMidfielder', 'Ball-Winning Midfielder', 'CDM CM', 'De Su', 'stt:3 slt:2 ag:2 sta:2 inte:2 st re da', 'press:0.7 defend:0.5 agg:0.5 fatigue:0.3 buildUp:-0.1', 'Hunts the ball down.');
def('regista', 'Regista', 'CDM CM', 'Su', 'lp:3 vi:3 sp:3 co bc:2 curve', 'buildUp:0.7 creative:0.7 progress:0.6 longPass:0.6 defend:-0.1 rest:0.1 press:-0.3', 'Free-roaming deep creator.');
def('roamingPlaymaker', 'Roaming Playmaker', 'CDM CM', 'Su', 'sp:2 vi:2 sta:2 ac dr bc:2 ag co', 'creative:0.5 progress:0.6 press:0.3 rest:-0.2 fatigue:0.3 dribble:0.2', 'Drifts into pockets to receive and carry.');
def('segundoVolante', 'Segundo Volante', 'CDM CM', 'Su At', 'sta:3 da inte sh po ls ac stt', 'runs:0.5 shoot:0.3 box:0.4 press:0.3 defend:0.2 rest:-0.2 fatigue:0.3', 'Second runner from deep into the box.');
// ---- Central midfield
def('centralMidfielder', 'Central Midfielder', 'CM CDM CAM', ALL.join(' '), 'sp:2 bc:2 vi lp sta da stt re', 'buildUp:0.2 creative:0.1 defend:0.1', 'Does a bit of everything.');
def('boxToBox', 'Box-to-Box Midfielder', 'CM', 'Su', 'sta:3 st sp bc po da ls ac', 'runs:0.4 box:0.3 press:0.4 defend:0.2 shoot:0.2 fatigue:0.5 progress:0.4', 'Covers every blade of grass.');
def('mezzala', 'Mezzala', 'CM', 'Su At', 'dr sp vi po ls sta ac bc', 'wide:0.3 creative:0.4 box:0.3 shoot:0.3 progress:0.3 rest:-0.3 runs:0.3', 'Attacks the half-spaces.');
def('carrilero', 'Carrilero', 'CM', 'Su', 'sta:2 sp:2 po da inte bc re', 'wide:0.2 buildUp:0.3 progress:0.3 defend:0.2 rest:0.2', 'Shuttler who shields the flank.');
def('advancedPlaymaker', 'Advanced Playmaker', 'CM CAM', 'Su At', 'vi:3 sp:3 bc:2 dr:2 co lp curve', 'creative:0.8 progress:0.5 buildUp:0.3 shoot:0.1 defend:-0.2 rest:-0.2', 'Pulls the strings between the lines.');
// ---- Attacking midfield
def('attackingMidfielder', 'Attacking Midfielder', 'CAM', 'Su At', 'sp:2 vi:2 dr:2 po fi bc:2 ls', 'creative:0.4 shoot:0.3 box:0.3', 'Links midfield and attack.');
def('shadowStriker', 'Shadow Striker', 'CAM', 'At', 'po:3 fi:2 ac spr co dr re', 'runs:0.7 box:0.6 shoot:0.5 press:0.3 creative:-0.1', 'Bursts beyond the striker.');
def('enganche', 'Enganche', 'CAM', 'Su', 'vi:3 sp:3 bc:2 dr co curve lp', 'creative:0.9 shoot:0.1 press:-0.6 defend:-0.5 rest:-0.4 invol:0.4 fatigue:-0.2', 'Static playmaker; team is built around him.');
def('trequartista', 'Trequartista', 'CAM ST', 'At', 'vi dr:3 bc:3 fi sp ag co', 'creative:0.6 shoot:0.4 dribble:0.5 box:0.2 press:-0.6 defend:-0.6 rest:-0.5 invol:0.2', 'Free role number ten, defensively exempt.');
// ---- Wide midfield / wingers
const WIDE = 'LM RM LW RW';
def('wideMidfielder', 'Wide Midfielder', 'LM RM', ALL.join(' '), 'cr sta:2 sp bc da stt', 'wide:0.4 cross:0.3 defend:0.2', 'Does the whole flank.');
def('winger', 'Winger', WIDE, 'Su At', 'cr:3 dr:3 ac:2 spr:2 bc ag sta', 'wide:0.8 cross:0.6 dribble:0.4 cutIn:-0.2', 'Hugs the touchline, beats his man, crosses.');
def('widePlaymaker', 'Wide Playmaker', WIDE, 'Su At', 'vi:3 sp:3 cr bc dr curve', 'wide:0.3 creative:0.6 cross:0.2 progress:0.4 cutIn:0.2', 'Creator who starts from the flank.');
def('defensiveWinger', 'Defensive Winger', 'LM RM', 'De Su', 'sta:3 da stt inte cr ac', 'wide:0.5 defend:0.4 press:0.4 cross:0.3 rest:0.2', 'Tracks back, hard-working wide man.');
def('invertedWinger', 'Inverted Winger', WIDE, 'Su At', 'dr:3 bc:2 sp vi fi ls curve ac', 'wide:0.2 cutIn:0.6 shoot:0.4 creative:0.3 cross:-0.3', 'Cuts in on his stronger foot.');
def('insideForward', 'Inside Forward', 'LW RW LM RM', 'Su At', 'dr:3 fi:3 ac:2 spr:2 po:2 co bc sh', 'cutIn:0.8 shoot:0.7 box:0.4 runs:0.3 cross:-0.5 wide:-0.2 creative:0.1', 'Cuts inside to shoot and finish.');
def('wideTargetForward', 'Wide Target Forward', 'LW RW LM RM', 'Su At', 'he:3 ju:3 st:3 po fi bal:1 cr', 'aerial:0.8 wide:0.5 box:0.4 shoot:0.3 cross:-0.2 dribble:-0.3', 'Aerial outlet out wide for crosses and long balls.');
def('raumdeuter', 'Raumdeuter', 'LW RW LM RM', 'At', 'po:3 fi:3 co re:3 ac sh', 'cutIn:0.6 shoot:0.6 box:0.8 runs:0.6 invol:-0.5 press:-0.3 defend:-0.4', 'Hunts pockets of space; quiet until he scores.');
// ---- Strikers
def('advancedForward', 'Advanced Forward', 'ST', 'At', 'fi:3 ac:2 spr:2 po:3 co dr bc', 'runs:0.8 shoot:0.5 box:0.5 press:0.1 invol:-0.2', 'Runs in behind the line.');
def('poacher', 'Poacher', 'ST', 'At', 'fi:4 po:4 re:2 co:2 sh volleys ac', 'box:0.9 shoot:0.6 invol:-0.7 press:-0.3 runs:0.3', 'Lives in the six-yard box.');
def('completeForward', 'Complete Forward', 'ST', 'Su At', 'fi dr sp he st po ac vi bc', 'shoot:0.4 creative:0.3 runs:0.3 box:0.3 aerial:0.3 drop:0.1 dribble:0.2 invol:0.3', 'Does everything a striker can.');
def('targetForward', 'Target Forward', 'ST', 'De Su At', 'he:3 st:3 ju:3 fi bal:1 po co', 'aerial:0.9 box:0.3 shoot:0.3 invol:0.1 drop:-0.1 dribble:-0.5 runs:-0.4 press:-0.1', 'Aerial focal point for long balls and crosses.');
def('deepLyingForward', 'Deep-Lying Forward', 'ST', 'De Su', 'sp:2 vi:2 bc:3 fi st co dr', 'drop:0.6 creative:0.5 shoot:0.1 box:-0.2 invol:0.4 progress:0.3 runs:-0.2', 'Drops to link play.');
def('falseNine', 'False Nine', 'ST', 'Su', 'vi:3 dr:3 bc:3 sp:3 fi co ag', 'drop:0.9 creative:0.7 dribble:0.4 box:-0.3 shoot:0.1 invol:0.6 progress:0.3 runs:-0.3', 'Vacates the box to create overloads.');
def('pressingForward', 'Pressing Forward', 'ST', 'De Su At', 'sta:3 ag:2 ac:2 fi po re spr', 'press:0.9 shoot:0.3 runs:0.3 fatigue:0.6 box:0.2', 'First defender who leads the press.');

// 'bal' was a typo-proof shorthand for balance
for (const r of ROLES) if (r.keyAttrs.bal !== undefined) { r.keyAttrs.balance = r.keyAttrs.bal; delete r.keyAttrs.bal; }

/** Look up a role by id (tolerates the legacy 'GK' id used in the SPEC example). */
export function getRole(id) { return ROLE_BY_ID[id] || (id === 'GK' ? ROLE_BY_ID.goalkeeper : null); }

const DEFAULT_ROLE = { GK: 'goalkeeper', CB: 'centralDefender', LB: 'fullBack', RB: 'fullBack', LWB: 'wingBack', RWB: 'wingBack', CDM: 'defensiveMidfielder',
  CM: 'centralMidfielder', LM: 'wideMidfielder', RM: 'wideMidfielder', CAM: 'attackingMidfielder', LW: 'winger', RW: 'winger', ST: 'completeForward' };
/** Default role id for a generic position. */
export const defaultRoleFor = pos => DEFAULT_ROLE[pos] || 'centralMidfielder';

const DUTY_FX = {
  De: { rest: 0.3, defend: 0.2, shoot: -0.2, box: -0.15, runs: -0.2, progress: -0.1, press: 0.0, wide: -0.1, fatigue: -0.1 },
  Su: {},
  At: { rest: -0.3, shoot: 0.2, box: 0.2, runs: 0.25, defend: -0.15, wide: 0.1, progress: 0.1, fatigue: 0.1 },
};
const fxCache = {};
/** Combined effect vector (role + duty) as a plain object with every EFFECT_KEY present. */
export function effectsFor(roleId, duty = 'Su') {
  const k = roleId + '|' + duty; if (fxCache[k]) return fxCache[k];
  const r = ROLE_BY_ID[roleId]; const o = {}; const d = DUTY_FX[duty] || {};
  for (const e of EFFECT_KEYS) o[e] = (r?.effects[e] || 0) + (d[e] || 0);
  return (fxCache[k] = o);
}

/** Roles that can be played in a tactic slot (slot code like 'LAM' or generic position). */
export function rolesForSlot(slot) {
  const gp = slotToPos(slot);
  const want = new Set([gp]);
  if (slot === 'LAM' || slot === 'RAM') { want.add(slot === 'LAM' ? 'LW' : 'RW'); want.add('LM'); want.add('RM'); }
  if (gp === 'LW' || gp === 'RW') { want.add('LM'); want.add('RM'); }
  if (gp === 'LM' || gp === 'RM') { want.add('LW'); want.add('RW'); }
  if (gp === 'LB' || gp === 'RB' || gp === 'LWB' || gp === 'RWB') { for (const x of ['LB', 'RB', 'LWB', 'RWB']) want.add(x); }
  if (gp === 'CAM') { want.add('ST'); }
  return ROLES.filter(r => r.positions.some(p => want.has(p)) && !(gp === 'CAM' && r.positions.length === 1 && r.positions[0] === 'ST'));
}
/** True if role/duty is valid in a slot. */
export function roleAllowed(slot, roleId, duty) {
  const r = ROLE_BY_ID[roleId]; if (!r) return false;
  if (duty && !r.duties.includes(duty)) return false;
  return rolesForSlot(slot).includes(r);
}

const DUTY_ATTRS = { At: { finishing: 1, positioning: 1, dribbling: 1, acceleration: 0.5, shotPower: 0.5 }, De: { defensiveAwareness: 1, standingTackle: 1, interceptions: 1, strength: 0.5 }, Su: null };
function attrScore(attrs, w) { let s = 0, t = 0; for (const k in w) { s += (attrs[k] || 0) * w[k]; t += w[k]; } return t ? s / t : 0; }

/** Rating 1..99 of a player in a role/duty. slotCode optional: picks the generic position (else role's first position matching the player). */
export function roleRating(p, roleId, duty = 'Su', slotCode = null) {
  const role = ROLE_BY_ID[roleId] || ROLE_BY_ID[defaultRoleFor(slotCode ? slotToPos(slotCode) : p.pos)];
  let pos = slotCode ? slotToPos(slotCode) : p.pos;
  if (!role.positions.includes(pos)) {
    let bs = -1; for (const q of role.positions) { const v = posSimilarity(pos, q); if (v > bs) { bs = v; pos = q; } }
  }
  const base = posOvr(p, pos);
  if (pos === 'GK') return clamp99(base + 0.3 * (attrScore(p.attrs, role.keyAttrs) - formulaOvr(p.attrs, 'GK')));
  const delta = attrScore(p.attrs, role.keyAttrs) - formulaOvr(p.attrs, pos);
  let dd = 0;
  const da = DUTY_ATTRS[duty];
  if (da) dd = 0.12 * (attrScore(p.attrs, da) - formulaOvr(p.attrs, pos));
  return clamp99(base + 0.5 * delta + dd);
}
const clamp99 = v => Math.max(1, Math.min(99, Math.round(v)));

/** Ranked list of {roleId, name, duty, rating} for a player in a slot (for the UI role picker). */
export function roleSuitability(p, slot) {
  const out = [];
  for (const r of rolesForSlot(slot)) for (const d of r.duties) out.push({ roleId: r.id, name: r.name, duty: d, rating: roleRating(p, r.id, d, slot) });
  return out.sort((a, b) => b.rating - a.rating);
}
/** Roles a team should not field more than once (specialist roles). */
export const UNIQUE_ROLES = new Set(['regista', 'libero', 'falseNine', 'enganche', 'trequartista', 'advancedPlaymaker', 'deepLyingPlaymaker', 'anchor', 'halfBack', 'roamingPlaymaker', 'segundoVolante', 'sweeperKeeper', 'raumdeuter', 'poacher', 'targetForward', 'pressingForward', 'shadowStriker', 'deepLyingForward']);
/** Best {roleId,duty,rating} for a player in a slot (allowFn can exclude roles). */
export function bestRoleFor(p, slot, bonusFn = null, allowFn = null) {
  let best = null, bv = -1e9;
  for (const r of rolesForSlot(slot)) for (const d of r.duties) {
    if (allowFn && !allowFn(r)) continue;
    const rating = roleRating(p, r.id, d, slot); const v = rating + (bonusFn ? bonusFn(r, d, slot) : 0);
    if (v > bv) { bv = v; best = { roleId: r.id, duty: d, rating }; }
  }
  return best;
}
