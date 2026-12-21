// AI manager tactical decisions: adapt to the opponent, venue, competition and in-match game state.
import { R } from '../core/rng.js';
import { clamp, lerp } from '../core/util.js';
import { FORMATIONS, STYLE_BASE, instructionsFromDims, autoPickLineup, teamStrength, bestFormationFor, compGroup, defaultTactic, slotKind, copySlots } from './tactics.js';
import { effectsFor, getRole } from './roles.js';

const dget = (G, id) => G.clubs[id];

// ---------------------------------------------------------------- situation -> target dimensions
const T_ATK = { ment: 6.2, block: 2.0, press: 4.5, line: 0.8, tempo: 0.3, dir: 0.15, width: 0.5, counter: 0, patience: 0.75, shoot: 0.25, cross: 0.45, tackle: 0.2 };
const T_BAL = { ment: 4.2, block: 1.0, press: 3.0, line: 0.0, tempo: 0.0, dir: 0.3, width: 0, counter: 0.3, patience: 0.5, shoot: 0.3, cross: 0.4, tackle: 0 };
const T_DEF = { ment: 2.3, block: 0.12, press: 1.7, line: -0.75, tempo: -0.2, dir: 0.55, width: -0.3, counter: 1, patience: 0.2, shoot: 0.45, cross: 0.4, tackle: 0.15 };
const DIM_KEYS = Object.keys(T_BAL);
function targetFor(C) {
  const c = clamp(C, -1.15, 1.15), out = {};
  const [a, b, t] = c < 0 ? [T_ATK, T_BAL, c + 1] : [T_BAL, T_DEF, c];
  for (const k of DIM_KEYS) out[k] = lerp(a[k], b[k], clamp(t, 0, 1.15));
  return out;
}

/** Power index of a club for matchup purposes (squad rating plus a little stature). */
function power(G, clubId, formation = null) { const c = dget(G, clubId); return teamStrength(G, clubId, formation) + 0.12 * (c.prestige - 70); }
const elite = (G, clubId, formation = null) => { const c = dget(G, clubId); return clamp(0.5 * (teamStrength(G, clubId, formation) - 76) / 9 + 0.5 * (c.prestige - 70) / 28, 0, 1); };

/** Compute the matchup context for a club: caution C (-1 attack .. +1 park the bus), power gap, eliteness. */
export function matchContext(G, clubId, fixture) {
  const club = dget(G, clubId), mgr = G.managers?.[club.managerId];
  if (fixture && (!dget(G, fixture.home) || !dget(G, fixture.away))) fixture = null;
  const home = fixture ? fixture.home === clubId : true, neutral = !!fixture?.neutral;
  const oppId = fixture ? (home ? fixture.away : fixture.home) : clubId;
  const own = power(G, clubId), opp = oppId === clubId ? own : power(G, oppId);
  const eo = elite(G, clubId), ep = oppId === clubId ? eo : elite(G, oppId);
  let gap = own - opp + (neutral ? 0 : home ? 2.2 : -1.0);
  let C = clamp(-gap / 9, -1.3, 1.3);
  const minE = Math.min(eo, ep);
  // two elite sides never park the bus; two weak sides never sit back from each other either
  if (C > 0) C *= 1 - 0.55 * minE; else C *= 1 + 0.15 * minE;
  const maxE = Math.max(eo, ep);
  if (maxE < 0.3 && Math.abs(gap) < 5) C -= 0.12;
  if (!neutral && !home) C += 0.08;
  // competition & stakes
  const comp = fixture && G.comps?.[fixture.compId];
  let agg = null;
  if (fixture?.firstLegId && G.fixtures[fixture.firstLegId]?.result) {
    const f1 = G.fixtures[fixture.firstLegId].result;
    // the leg-1 home side is this fixture's away side
    agg = home ? f1.ag - f1.hg : f1.hg - f1.ag; // own goals minus opponent goals in leg 1
    C += clamp(agg * 0.45, -1.0, 1.0);
  } else if (fixture?.leg === 1 && !home) C += 0.15;
  if (club.board?.expectation === 'title' || club.board?.expectation === 'ucl') C -= 0.05;
  return { C, gap, own, opp, eo, ep, home, neutral, oppId, agg, comp, mgr };
}

// ---------------------------------------------------------------- role bias by manager style
const STYLE_FX = {
  possession: { buildUp: 0.8, creative: 0.6, progress: 0.5, drop: 0.3, longPass: -0.4, aerial: -0.2 },
  gegenpress: { press: 1.0, fatigue: 0.15, runs: 0.4, rest: -0.2, buildUp: -0.1 },
  counter: { runs: 0.8, rest: 0.5, longPass: 0.3, defend: 0.3, progress: 0.2, press: -0.2 },
  direct: { aerial: 0.8, longPass: 0.6, runs: 0.4, drop: -0.2, buildUp: -0.3 },
  pragmatic: { defend: 0.3, rest: 0.2 },
  wing_play: { wide: 0.8, cross: 0.8, cutIn: -0.2, aerial: 0.3 },
  park_bus: { defend: 0.8, rest: 0.8, press: -0.2, runs: -0.2 },
};
function roleBonusFor(style) {
  const w = STYLE_FX[style] || STYLE_FX.pragmatic;
  return (r, duty) => { const fx = effectsFor(r.id, duty); let s = 0; for (const k in w) s += w[k] * fx[k]; return s * 3; };
}
const DUTY_ORDER = ['De', 'Su', 'At'];
function shiftDuty(slot, dir) {
  const r = getRole(slot.role); if (!r) return;
  const i = DUTY_ORDER.indexOf(slot.duty); const j = clamp(i + dir, 0, 2);
  if (r.duties.includes(DUTY_ORDER[j])) slot.duty = DUTY_ORDER[j];
}

// ---------------------------------------------------------------- main entry
/** Choose the tactic an AI club uses for a fixture, adapting style, block, press, formation, roles and lineup to the opponent and situation. */
export function chooseMatchTactic(G, clubId, fixture, opts = {}) {
  const club = dget(G, clubId); if (!club) return null;
  if (fixture && (!dget(G, fixture.home) || !dget(G, fixture.away))) fixture = null; // unknown opponent: pick a neutral, balanced approach
  const mgr = G.managers?.[club.managerId];
  const style = mgr?.style && STYLE_BASE[mgr.style] ? mgr.style : 'pragmatic';
  const flex = clamp(mgr?.flex ?? 0.6, 0, 1);
  const ctx = matchContext(G, clubId, fixture);
  const { C } = ctx;

  // formation: manager preferences, with situational alternatives for flexible managers
  const prefs = (mgr?.preferredFormations || []).filter(f => FORMATIONS[f]);
  if (club.tactic?.formation && !prefs.includes(club.tactic.formation)) prefs.push(club.tactic.formation);
  if (!prefs.length) prefs.push('4-3-3', '4-2-3-1');
  const cands = prefs.slice(0, 3);
  let alts = [];
  if (C > 0.65 && flex > 0.4) alts = ['5-4-1', '4-1-4-1', '5-3-2', '4-4-2'];
  else if (C < -0.7 && flex > 0.4) alts = ['4-3-3', '4-2-3-1', '3-4-3'];
  let formation = bestFormationFor(G, clubId, cands);
  if (alts.length) {
    const base = teamStrength(G, clubId, formation);
    let bestAlt = null, bv = base - 1.0 * (1 - flex) - 0.8;
    for (const a of alts) { const v = teamStrength(G, clubId, a) + 0.4; if (v > bv) { bv = v; bestAlt = a; } }
    if (bestAlt && !cands.includes(bestAlt)) formation = bestAlt; else if (bestAlt && cands.includes(bestAlt)) formation = bestAlt;
  }

  // dimensions: blend style baseline toward the situational target by flexibility
  const base = STYLE_BASE[style], tgt = targetFor(C);
  const w = 0.42 + 0.53 * flex;
  const d = {};
  for (const k of DIM_KEYS) d[k] = lerp(base[k], tgt[k], k === 'counter' ? Math.min(1, w + 0.1) : w);
  d.focus = base.focus; d.crossType = base.crossType;
  // elite vs elite and weak vs weak: front-foot, no bus parking
  const minE = Math.min(ctx.eo, ctx.ep);
  d.ment += 0.7 * minE; d.press += 0.6 * minE; d.line += 0.15 * minE;
  if (Math.max(ctx.eo, ctx.ep) < 0.3 && Math.abs(ctx.gap) < 5) { d.block = Math.max(d.block, 1.0); d.press = Math.max(d.press, 3.0); d.ment = Math.max(d.ment, 4); d.tempo += 0.1; }
  // when the opponent will sit deep and we are favourites: width, patience, shoot from range
  const oppDeep = C < -0.4;
  if (oppDeep) { d.width = Math.max(d.width, 0.45); d.patience = Math.max(d.patience, 0.65); d.shoot = Math.max(d.shoot, 0.4); d.cross = Math.max(d.cross, 0.55); d.crossType = d.crossType === 'low' ? 'mixed' : d.crossType; d.dir = Math.min(d.dir, 0.3); }
  // opponent is a high-press side and our build-up is weak: go longer
  const oppId = ctx.oppId, opp = dget(G, oppId), omgr = G.managers?.[opp?.managerId];
  if (omgr && (omgr.style === 'gegenpress') && C >= -0.2) d.dir = Math.min(0.85, d.dir + 0.12);
  d.dribbleMore = d.ment > 5.5 && style !== 'direct';
  d.timeWasting = false;
  // ko & aggregate stakes
  if (ctx.agg != null && ctx.agg <= -2) { d.ment += 0.8; d.line += 0.2; }

  const { ip, oop } = instructionsFromDims(d);
  // lineup
  const ko = !!fixture?.ko || fixture?.leg != null; const compType = ctx.comp?.type;
  let rotate = false, amt = 1;
  if (fixture && compType && compType !== 'league') {
    const minor = compType === 'cup' && !/final|semi|sf/i.test(fixture.round || '') || compType === 'europe' && /^MD|group/i.test(fixture.round || '') && ctx.gap > 6;
    if (minor && ctx.gap > 2) { rotate = true; amt = clamp(0.6 + (ctx.gap - 2) / 8, 0.6, 1.6); }
  }
  const tactic = { formation, slots: copySlots(FORMATIONS[formation].slots), lineup: [], bench: [], ip, oop, takers: {} };
  autoPickLineup(G, clubId, tactic, { fast: true, assignRoles: true, roleBonus: roleBonusFor(style), rotate, rotateAmount: amt, date: fixture?.date || G.date, compGroup: fixture ? compGroup(G, fixture) : null });
  // duties follow caution
  if (C > 0.5) tactic.slots.forEach(s => { const k = slotKind(s.pos); if (['fb', 'wb', 'cm', 'dm', 'wm', 'am'].includes(k)) shiftDuty(s, -1); });
  else if (C < -0.5) {
    let fbShift = 0;
    tactic.slots.forEach(s => { const k = slotKind(s.pos); if (['wb', 'wm', 'am', 'wf'].includes(k)) shiftDuty(s, 1); else if (k === 'fb' && fbShift < 1) { shiftDuty(s, 1); fbShift++; } });
  }
  tactic.meta = { C: +C.toFixed(2), gap: +ctx.gap.toFixed(1), style, flex, label: describeTactic(tactic) };
  return tactic;
}

/** Predict how the opponent is likely to set up (for the pre-match screen): returns {tactic,label}. Uses the AI logic without altering state. */
export function scoutOpponent(G, oppClubId, fixture) {
  const t = chooseMatchTactic(G, oppClubId, fixture);
  return { tactic: t, label: describeTactic(t) };
}

// ---------------------------------------------------------------- reading the opponent's shape (free formations)
/**
 * Adapt a tactic to the opponent's shape (tactics.computeShape ratios): focus on their weakest channel, sit a notch deeper and counter against an all-out attack,
 * push up and speed up against a thin back line. Returns the same object when nothing changes, else an adjusted shallow copy.
 */
export function reactToShape(tactic, ownShape, oppShape) {
  if (!tactic || !oppShape) return tactic;
  const ip = { ...tactic.ip }, oop = { ...tactic.oop }; let changed = false;
  const cv = oppShape.cover; let w = 0; for (let c = 1; c < 3; c++) if (cv[c] < cv[w]) w = c;
  if (cv[w] < 0.72 && (ip.focus || 'mixed') === 'mixed') { ip.focus = ['right', 'center', 'left'][w]; changed = true; } // opp x is mirrored relative to ours
  if (oppShape.attTot > 1.4) {
    if (!ip.counter) { ip.counter = true; changed = true; }
    if (oop.block === 'high') { oop.block = 'mid'; changed = true; }
    if (oop.line === 'higher') { oop.line = 'normal'; changed = true; }
  }
  if (oppShape.coverTot < 0.8) { if (ip.mentality < 7) { ip.mentality += 1; changed = true; } if (ip.tempo !== 'high') { ip.tempo = 'high'; changed = true; } }
  return changed ? { ...tactic, ip, oop } : tactic;
}

// ---------------------------------------------------------------- in-match
/**
 * In-match tactical adjustment for the AI. state: { tactic, minute, goalDiff (own-opp), redOwn, redOpp, agg (own-opp aggregate incl. this match or null),
 * ko, flex, style, C0, gap }. Returns null (no change) or { ip, oop, subMode:'attack'|'defend'|null, text }.
 */
export function inMatchAdjust(state) {
  const { tactic, minute: m } = state; if (!tactic) return null;
  const flex = clamp(state.flex ?? 0.6, 0, 1);
  const need = state.agg != null ? -state.agg : -state.goalDiff; // goals needed to be level on the relevant scoreboard
  const lead = -need;
  const ip = { ...tactic.ip }, oop = { ...tactic.oop };
  let text = null, subMode = null;
  const trig = 72 - 17 * flex - (need >= 2 ? 12 : 0);
  const favourite = (state.gap ?? 0) > 3;
  const bump = (n) => { ip.mentality = clamp(ip.mentality + n, 1, 7); };
  if (need >= 1 && m >= trig) {
    const late = m >= 85 ? 3 : m >= 75 ? 2 : 1;
    bump(Math.min(3, late + (need >= 2 ? 1 : 0)));
    ip.tempo = 'high'; oop.press = clamp(oop.press + 1, 1, 5);
    if (m >= 70) { oop.line = 'higher'; if (oop.block === 'low') oop.block = 'mid'; else if (oop.block === 'mid' && m >= 78) oop.block = 'high'; }
    if (m >= 60) { ip.width = 'wide'; ip.timeWasting = false; ip.counter = false; }
    if (m >= 80) { ip.passing = 'direct'; ip.buildUp = 'longBall'; ip.crosses = 'floated'; ip.shootOnSight = true; }
    subMode = 'attack'; text = need >= 2 ? 'Throwing men forward chasing the game' : 'Pushing for an equaliser';
  } else if (lead >= 1 && m >= 66 + 8 * (1 - flex) && !(favourite && lead === 1 && m < 80 && (state.C0 ?? 0) < -0.4)) {
    const lateP = m >= 82 ? 2 : 1;
    bump(-Math.min(2, lateP + (lead >= 2 ? 0 : 0)));
    if (lead >= 2 && m >= 75) bump(favourite ? 0 : -1);
    ip.tempo = m >= 80 ? 'low' : 'normal'; ip.timeWasting = m >= 76; ip.counter = true;
    oop.line = m >= 78 ? 'deeper' : oop.line; if (m >= 78 && oop.block === 'high') oop.block = 'mid'; else if (m >= 82 && oop.block === 'mid') oop.block = 'low';
    oop.press = clamp(oop.press - 1, 1, 5);
    subMode = m >= 74 ? 'defend' : null; text = 'Protecting the lead';
  } else if (need === 0 && m >= 78 && state.ko) { bump(1); text = 'Going for the winner'; subMode = 'attack'; }
  else if (need === 0 && m >= 80 && favourite) { bump(1); ip.tempo = 'high'; text = 'Pressing for a winner'; subMode = 'attack'; }
  if (state.redOwn > state.redOpp) { bump(-1); oop.line = 'deeper'; oop.press = clamp(oop.press - 1, 1, 5); if (oop.block === 'high') oop.block = 'mid'; text = 'Reorganising after the red card'; }
  else if (state.redOpp > state.redOwn && need >= 0 && lead < 2) { bump(1); if (oop.block === 'low') oop.block = 'mid'; text = text || 'Pressing home the numerical advantage'; if (!subMode) subMode = null; }
  const same = ip.mentality === tactic.ip.mentality && ip.tempo === tactic.ip.tempo && ip.width === tactic.ip.width && ip.passing === tactic.ip.passing
    && ip.timeWasting === tactic.ip.timeWasting && oop.block === tactic.oop.block && oop.line === tactic.oop.line && oop.press === tactic.oop.press && ip.counter === tactic.ip.counter;
  if (same && !subMode) return null;
  return { ip, oop, subMode, text };
}

// ---------------------------------------------------------------- labels
/** Short human label for a tactic, e.g. "Low block, counter-attack" or "High press, possession". */
export function describeTactic(tactic) {
  if (!tactic || !tactic.ip || !tactic.oop) return 'Unknown';
  const { ip, oop } = tactic;
  let a;
  if (ip.mentality <= 1) a = 'Ultra-defensive'; else if (ip.mentality >= 7) a = 'All-out attack';
  else if (oop.block === 'high') a = oop.press >= 4 ? 'High press' : 'High line';
  else if (oop.block === 'mid') a = oop.press >= 4 ? 'Aggressive mid block' : 'Mid block';
  else a = 'Low block';
  let b;
  if (ip.counter && ip.passing !== 'short') b = 'counter-attack';
  else if (ip.passing === 'direct' || ip.buildUp === 'longBall') b = 'direct play';
  else if (ip.width === 'wide' && (ip.crosses === 'whipped' || ip.crosses === 'floated') && ip.passing !== 'short') b = 'wing play';
  else if (ip.passing === 'short' && ip.tempo !== 'high') b = 'possession';
  else if (ip.tempo === 'high') b = 'fast transitions';
  else b = 'balanced';
  return `${a}, ${b}`;
}
