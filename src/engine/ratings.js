// Shared player rating helpers. Position ratings come from attribute weights (FIFA-style),
// plus a per-player offset captured at import so the starting rating equals the source rating.
import { age as ageOn } from '../core/date.js';

export const ATTR_KEYS = ['acceleration','sprintSpeed','agility','balance','jumping','stamina','strength','reactions',
  'aggression','composure','interceptions','positioning','vision','ballControl','crossing','curve','dribbling','finishing',
  'freeKickAccuracy','headingAccuracy','longPassing','longShots','penalties','shortPassing','shotPower','slidingTackle',
  'standingTackle','volleys','defensiveAwareness','gkDiving','gkHandling','gkKicking','gkPositioning','gkReflexes'];

export const POSITIONS = ['GK','CB','LB','RB','LWB','RWB','CDM','CM','LM','RM','CAM','LW','RW','ST'];

export const ATTR_GROUPS = {
  Pace: ['acceleration','sprintSpeed'],
  Shooting: ['finishing','shotPower','longShots','volleys','penalties','positioning'],
  Passing: ['shortPassing','longPassing','vision','crossing','curve','freeKickAccuracy'],
  Dribbling: ['dribbling','ballControl','agility','balance','reactions','composure'],
  Defending: ['defensiveAwareness','standingTackle','slidingTackle','interceptions','headingAccuracy'],
  Physical: ['jumping','stamina','strength','aggression'],
  Goalkeeping: ['gkDiving','gkHandling','gkKicking','gkPositioning','gkReflexes'],
};

export const ATTR_LABELS = { acceleration:'Acceleration', sprintSpeed:'Sprint Speed', agility:'Agility', balance:'Balance',
  jumping:'Jumping', stamina:'Stamina', strength:'Strength', reactions:'Reactions', aggression:'Aggression', composure:'Composure',
  interceptions:'Interceptions', positioning:'Att. Positioning', vision:'Vision', ballControl:'Ball Control', crossing:'Crossing',
  curve:'Curve', dribbling:'Dribbling', finishing:'Finishing', freeKickAccuracy:'Free Kicks', headingAccuracy:'Heading',
  longPassing:'Long Passing', longShots:'Long Shots', penalties:'Penalties', shortPassing:'Short Passing', shotPower:'Shot Power',
  slidingTackle:'Sliding Tackle', standingTackle:'Standing Tackle', volleys:'Volleys', defensiveAwareness:'Def. Awareness',
  gkDiving:'GK Diving', gkHandling:'GK Handling', gkKicking:'GK Kicking', gkPositioning:'GK Positioning', gkReflexes:'GK Reflexes' };

const W = {
  GK: { gkDiving: 21, gkHandling: 21, gkKicking: 5, gkReflexes: 21, gkPositioning: 21, reactions: 11 },
  CB: { sprintSpeed: 2, jumping: 3, strength: 10, reactions: 5, aggression: 7, interceptions: 13, headingAccuracy: 10,
        defensiveAwareness: 14, standingTackle: 17, slidingTackle: 14, shortPassing: 5, ballControl: 4 },
  FB: { acceleration: 5, sprintSpeed: 7, stamina: 8, reactions: 8, interceptions: 12, ballControl: 7, crossing: 9,
        headingAccuracy: 4, shortPassing: 7, defensiveAwareness: 8, standingTackle: 11, slidingTackle: 14 },
  WB: { acceleration: 4, sprintSpeed: 6, stamina: 10, reactions: 8, interceptions: 12, ballControl: 8, crossing: 12,
        dribbling: 4, shortPassing: 10, defensiveAwareness: 7, standingTackle: 8, slidingTackle: 11 },
  CDM:{ shortPassing: 14, longPassing: 10, interceptions: 14, defensiveAwareness: 9, standingTackle: 12, slidingTackle: 5,
        ballControl: 10, reactions: 7, stamina: 6, strength: 4, aggression: 5, vision: 4 },
  CM: { shortPassing: 17, longPassing: 13, vision: 13, ballControl: 14, dribbling: 7, reactions: 8, interceptions: 5,
        defensiveAwareness: 5, standingTackle: 6, stamina: 6, longShots: 4, positioning: 6 },
  CAM:{ shortPassing: 16, vision: 14, ballControl: 15, dribbling: 13, reactions: 7, positioning: 9, finishing: 7,
        longShots: 5, agility: 3, acceleration: 4, shotPower: 5 },
  WM: { crossing: 10, shortPassing: 11, vision: 7, ballControl: 13, dribbling: 15, reactions: 7, positioning: 8,
        finishing: 6, longShots: 5, acceleration: 7, sprintSpeed: 6, stamina: 5 },
  W:  { crossing: 9, shortPassing: 9, vision: 6, ballControl: 14, dribbling: 16, reactions: 7, positioning: 9,
        finishing: 10, longShots: 4, acceleration: 7, sprintSpeed: 6, agility: 3 },
  ST: { finishing: 18, positioning: 13, headingAccuracy: 10, shotPower: 10, reactions: 8, dribbling: 7, ballControl: 10,
        volleys: 2, longShots: 3, acceleration: 4, sprintSpeed: 5, strength: 5 },
};
const POS_W = { GK: 'GK', CB: 'CB', LB: 'FB', RB: 'FB', LWB: 'WB', RWB: 'WB', CDM: 'CDM', CM: 'CM', LM: 'WM', RM: 'WM', CAM: 'CAM', LW: 'W', RW: 'W', ST: 'ST' };
// normalise weights to sum 1
for (const k in W) { const t = Object.values(W[k]).reduce((a, b) => a + b, 0); for (const a in W[k]) W[k][a] /= t; }

const SLOT_POS = { GK:'GK', LB:'LB', RB:'RB', LCB:'CB', CB:'CB', RCB:'CB', LWB:'LWB', RWB:'RWB', LDM:'CDM', DM:'CDM', RDM:'CDM',
  LM:'LM', RM:'RM', LCM:'CM', CM:'CM', RCM:'CM', LAM:'CAM', AM:'CAM', RAM:'CAM', LW:'LW', RW:'RW', LST:'ST', ST:'ST', RST:'ST', CF:'ST' };
/** Generic position for a tactic slot code. */
export const slotToPos = slot => SLOT_POS[slot] || slot;

// Position similarity (symmetric, 0..1). Left/right mirrors are filled automatically.
const SIM = {
  'CB|LB': .55, 'CB|LWB': .4, 'CB|CDM': .55, 'CB|CM': .25,
  'LB|RB': .75, 'LB|LWB': .9, 'LB|RWB': .65, 'LB|LM': .55, 'LB|CDM': .3,
  'LWB|RWB': .7, 'LWB|LM': .75, 'LWB|LW': .5, 'LWB|RB': .65,
  'CDM|CM': .85, 'CDM|CAM': .45,
  'CM|CAM': .8, 'CM|LM': .55, 'CM|LW': .35,
  'CAM|ST': .55, 'CAM|LW': .6, 'CAM|LM': .55,
  'LM|LW': .9, 'LM|RM': .75, 'LM|RW': .6, 'LM|ST': .35,
  'LW|RW': .8, 'LW|ST': .55, 'LW|RM': .6,
};
const mirror = p => p.replace(/^L/, '#').replace(/^R/, 'L').replace(/^#/, 'R');
const SIMF = {};
for (const [k, v] of Object.entries(SIM)) {
  const [a, b] = k.split('|');
  for (const [x, y] of [[a, b], [mirror(a), mirror(b)]]) { SIMF[x + '|' + y] = Math.max(SIMF[x + '|' + y] || 0, v); SIMF[y + '|' + x] = Math.max(SIMF[y + '|' + x] || 0, v); }
}
/** Similarity 0..1 between two generic positions. */
export function posSimilarity(a, b) {
  if (a === b) return 1;
  if (a === 'GK' || b === 'GK') return 0;
  return SIMF[a + '|' + b] ?? 0.15;
}

/** Raw attribute-formula rating for a generic position (no offset/familiarity). */
const WC = {}; // precompiled [keys[], weights[]] per weight set (for..in in the hot path is slow)
function compiled(name) { let c = WC[name]; if (!c) { const w = W[name]; c = WC[name] = [Object.keys(w), Object.values(w)]; } return c; }
export function formulaOvr(attrs, pos) {
  const c = compiled(POS_W[pos] || 'CM'); const k = c[0], w = c[1]; let s = 0;
  for (let i = 0; i < k.length; i++) s += (attrs[k[i]] || 0) * w[i];
  return s;
}

/** Default familiarity (0..20) of a player in each generic position. */
export function defaultFamiliarity(primary, alts = []) {
  const fam = {};
  for (const p of POSITIONS) {
    if (p === primary) fam[p] = 20;
    else if (alts.includes(p)) fam[p] = 18;
    else {
      let best = posSimilarity(primary, p);
      for (const a of alts) best = Math.max(best, posSimilarity(a, p) * 0.9);
      fam[p] = Math.round(best * 16);
    }
  }
  // wing-backs: EA has no WB positions, so full-backs and wide mids are naturally comfortable there
  for (const [wb, fb, wm] of [['LWB', 'LB', 'LM'], ['RWB', 'RB', 'RM']]) {
    if (primary === fb || alts.includes(fb)) fam[wb] = Math.max(fam[wb], 17);
    if (primary === wm || alts.includes(wm)) fam[wb] = Math.max(fam[wb], 13);
  }
  return fam;
}

/** Rating penalty from low familiarity (0 at 20). */
export const famPenalty = fam => Math.pow(Math.max(0, 20 - fam), 1.5) * 0.35;

/** Player rating in a generic position, including familiarity penalty. */
export function posOvr(p, pos) {
  if (p.pos === 'GK' && pos !== 'GK') return Math.max(1, Math.round(formulaOvr(p.attrs, pos) * 0.6));
  if (pos === 'GK' && p.pos !== 'GK') return Math.max(1, Math.round(formulaOvr(p.attrs, 'GK')));
  const fam = p.fam?.[pos] ?? 10;
  const v = formulaOvr(p.attrs, pos) + (p.ovrOffset || 0) - famPenalty(fam);
  return Math.max(1, Math.min(99, Math.round(v)));
}
/** Rating in primary position. */
export const ovr = p => posOvr(p, p.pos);
/** Rating including short-term form boost (-3..+3). */
export const dynOvr = p => Math.max(1, Math.min(99, ovr(p) + Math.round(p.form || 0)));
/** Best generic position by rating. */
export function bestPos(p) { let b = p.pos, bv = -1; for (const q of POSITIONS) { const v = posOvr(p, q); if (v > bv) { bv = v; b = q; } } return b; }
/** Player age on a date. */
export const age = (p, date) => ageOn(p.born, date);
/** Six FIFA-style face stats for display. */
export function faceStats(p) {
  const a = p.attrs, r = x => Math.round(x);
  if (p.pos === 'GK') return { DIV: a.gkDiving, HAN: a.gkHandling, KIC: a.gkKicking, REF: a.gkReflexes, SPD: r((a.acceleration + a.sprintSpeed) / 2), POS: a.gkPositioning };
  return {
    PAC: r(a.acceleration * .45 + a.sprintSpeed * .55),
    SHO: r(a.finishing * .45 + a.shotPower * .2 + a.longShots * .2 + a.positioning * .05 + a.volleys * .05 + a.penalties * .05),
    PAS: r(a.shortPassing * .35 + a.vision * .2 + a.crossing * .2 + a.longPassing * .15 + a.curve * .05 + a.freeKickAccuracy * .05),
    DRI: r(a.dribbling * .5 + a.ballControl * .3 + a.agility * .1 + a.balance * .05 + a.reactions * .05),
    DEF: r(a.defensiveAwareness * .3 + a.standingTackle * .3 + a.interceptions * .2 + a.slidingTackle * .1 + a.headingAccuracy * .1),
    PHY: r(a.strength * .5 + a.stamina * .25 + a.aggression * .2 + a.jumping * .05),
  };
}
