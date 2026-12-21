// Match engine: possession-chain simulation with tactic interactions, player-level events, AI subs and in-match adjustments.
import { R } from '../core/rng.js';
import { clamp } from '../core/util.js';
import { addDays } from '../core/date.js';
import { posOvr, slotToPos } from './ratings.js';
import { getRole, defaultRoleFor } from './roles.js';
import { buildEntries, computeProfile, composites, autoPickLineup, repairSlots, compGroup, isAvailable, slotKind, slotXY, slotFromXY, copySlots, shapeLabel } from './tactics.js';
import { inMatchAdjust, describeTactic, matchContext, reactToShape } from './ai_tactics.js';

// ---------------------------------------------------------------- tuning constants
const K = {
  HOME: 0.9,            // home advantage in z-units on creation / pressure resistance / defence
  QG: 0.70,               // global gain on quality differences
  PRESS0: 0.17,          // press hit on build-up
  P_PROG: 0.345, P_LOSE1: 0.195,
  FOUL: 0.06,
  GAP0: 1.3, GAPB: 0.34, GAP_W: { bu: 0.35, pr: 0.35 },
  DAY_SD: 0.3, GK_SD: 0.4, FIN_SD: 0.25, XG_SD: 0.12, CONV_SD: 0.12,
  COMPACT: 0.08, SH_ATT: 0.7, Z1: 1, Z_MID: 0.05, Z_ATT: 0.09, Z_ATP: 0.0, Z_CV: 0.05, Z_CMP: 0.03, CH: 1, XGM: 1.12, TIE: 0.2, SCORE: 0.18, SH_EXP: 0.6, SH_OVA: 0.12, SH_BIAS: 0.2,
  CTR_REST: 0.2, CTR_PROG: 0.06, CTR_PRESS: 0.6, CTR_LINE: 0.6, CTR_WT: 0.05, CTR_ADJ: 0.4, DIR_PW: 0.25, DIR_PROG: 0.15,
  XG_CROSS: 0.082, XG_RUN: 0.20, XG_OPEN: 0.060, XG_LONG: 0.025, XG_CORNER: 0.070,
};
if (globalThis.__K) Object.assign(K, globalThis.__K); // tuning hook for experiments
const KS = { st: 1.0, wf: 0.62, am: 0.5, cm: 0.22, wm: 0.35, dm: 0.07, fb: 0.06, wb: 0.08, cb: 0.03, gk: 0 };
const KH = { st: 1, wf: 0.45, am: 0.3, cm: 0.25, wm: 0.12, dm: 0.12, cb: 0.18, fb: 0.04, wb: 0.04, gk: 0 };
const KHS = { st: 1, cb: 1.1, dm: 0.35, cm: 0.3, wf: 0.3, am: 0.2, wm: 0.1, fb: 0.12, wb: 0.1, gk: 0 };
const KL = { cm: 0.8, am: 0.9, dm: 0.7, wm: 0.6, wf: 0.5, st: 0.35, fb: 0.15, wb: 0.15, cb: 0.08, gk: 0 };
const KR = { st: 1, wf: 0.85, am: 0.5, wm: 0.5, cm: 0.2, wb: 0.1, fb: 0.05, dm: 0.05, cb: 0.01, gk: 0 };
const KC = { am: 1.2, wf: 0.9, wm: 1.0, cm: 0.85, wb: 0.8, fb: 0.55, dm: 0.45, st: 0.35, cb: 0.12, gk: 0.01 };
const KX = { wm: 1, wf: 0.8, wb: 1, fb: 0.85, am: 0.25, cm: 0.15, dm: 0.05, st: 0, cb: 0.02, gk: 0 };
const KF = { dm: 1.3, cm: 1.1, cb: 1.0, fb: 0.9, wb: 0.9, wm: 0.6, am: 0.55, wf: 0.5, st: 0.5, gk: 0.02 };
const KD = { cb: 1.4, fb: 0.9, wb: 0.7, dm: 1.2, cm: 0.8, wm: 0.35, am: 0.25, wf: 0.15, st: 0.12, gk: 0 };
const KI = { cb: 1.0, fb: 1.0, wb: 1.0, dm: 1.0, cm: 1.0, wm: 1.0, am: 1.0, wf: 1.0, st: 1.0, gk: 0.3 }; // involvement / passes
const CROSS_MOD = { low: { del: 0.04, hdr: -0.05, xg: 0.95 }, mixed: { del: 0, hdr: 0, xg: 1 }, whipped: { del: -0.02, hdr: 0.03, xg: 1.06 }, floated: { del: -0.05, hdr: 0.07, xg: 1.0 } };
const INJ = [[0.55, 'Knock', 3, 10], [0.25, 'Muscle strain', 10, 28], [0.1, 'Ankle sprain', 14, 35], [0.06, 'Hamstring tear', 28, 70], [0.04, 'Knee ligament', 70, 190]];
const pow = Math.pow;
const midD = d => d + 1.5 * Math.sign(d) * Math.max(0, Math.abs(d) - 0.45); // midfield superiority: linear for ordinary shapes, amplified for extreme ones
const ZERO_DAY = { all: 0, gk: 0, fin: 0, xg: 0, conv: 0 };
// // game-state: trailing sides push, leaders manage, level games tighten late (raises draw share)
// Soft nonlinearity on quality z-scores: steeper for elite squads, gentler for the very weakest (EA ratings are compressed at the top).
const nl = v => v > 0.9 ? 0.9 + (v - 0.9) * 1.3 : v < -1.0 ? -1.0 + (v + 1.0) * 0.6 : v;
// Residual style/shape corrections (goal-difference per match, measured on forced-style experiments + full-season loop) so no style or back-line is a free lunch.
const STYLE_ADJ = { possession: 0.16, gegenpress: 0.13, counter: -0.13, park_bus: -0.15, pragmatic: -0.065, wing_play: 0.085, direct: -0.115 };
const FORM_ADJ = { '3-5-2': -0.14, '3-4-3': 0.06, '3-4-2-1': -0.1, '5-3-2': -0.1, '5-4-1': -0.12, '4-5-1': -0.02, '4-3-3': 0.05, '4-2-3-1': 0.05, '4-4-2': -0.05, '4-4-1-1': 0.01 };
/** Residual formation adjustment; free ('Custom') formations get the one of their back-line size so a 5-at-the-back sketch is not a free lunch either. */
function formAdj(tac) {
  if (tac.formation !== 'Custom') return FORM_ADJ[tac.formation] || 0;
  let nb = 0; for (const s of tac.slots) { const k = slotKind(s.pos); if (k === 'cb' || k === 'fb' || k === 'wb') nb++; }
  return nb >= 5 ? -0.11 : nb === 3 ? -0.1 : 0.0;
}
// League goal environment (target goals per game in each league; engine produces ~2.85 on average).
const LEAGUE_GOALS = { ENG1: 2.85, ESP1: 2.65, ITA1: 2.62, GER1: 3.1, FRA1: 2.85, POR1: 2.7, NED1: 3.1, TUR1: 2.95, BEL1: 3.0, ENG2: 2.65 };

// ---------------------------------------------------------------- helpers
function pickW(w, n, tot, skip = -1) {
  if (skip >= 0) tot -= w[skip];
  if (tot <= 0) return skip === 0 ? Math.min(1, n - 1) : 0;
  let r = R.next() * tot;
  for (let i = 0; i < n; i++) { if (i === skip) continue; r -= w[i]; if (r <= 0) return i; }
  return n - 1 === skip ? n - 2 : n - 1;
}
const z = (v, mu, sd) => (v - mu) / sd;

function cloneTactic(t) {
  // bake x/y into every slot (so geometry survives re-ordering), normalise to exactly one keeper in slot 0
  const slots = copySlots(t.slots.map((s, i) => { const [x, y] = slotXY(t, i); return { ...s, x, y }; })), lineup = [...t.lineup];
  const gks = []; slots.forEach((s, i) => { if (s.pos === 'GK') gks.push(i); });
  if (!gks.length) { slots[0].pos = 'GK'; slots[0].role = 'goalkeeper'; slots[0].duty = 'De'; gks.push(0); }
  for (const i of gks.slice(1)) { slots[i].pos = slotFromXY(slots[i].x, Math.max(slots[i].y, 12)); slots[i].role = slots[i].duty = null; }
  const gi = gks[0];
  if (gi > 0) { [slots[0], slots[gi]] = [slots[gi], slots[0]]; [lineup[0], lineup[gi]] = [lineup[gi], lineup[0]]; }
  for (const s of slots) if (!getRole(s.role)) { s.role = defaultRoleFor(slotToPos(s.pos)); s.duty = getRole(s.role).duties.includes('Su') ? 'Su' : getRole(s.role).duties[0]; }
  return { formation: t.formation, slots, lineup, bench: [...(t.bench || [])], ip: { ...t.ip }, oop: { ...t.oop }, takers: { ...(t.takers || {}) } };
}

function makeTeam(G, clubId, tactic, side, fixture, comp) {
  const club = G.clubs[clubId];
  const date = fixture.date || G.date, group = compGroup(G, fixture);
  const src = { ...tactic, slots: Array.isArray(tactic.slots) ? tactic.slots.map(x => ({ ...x })) : [], lineup: Array.isArray(tactic.lineup) ? [...tactic.lineup] : [], bench: Array.isArray(tactic.bench) ? [...tactic.bench] : [] };
  repairSlots(src);
  // sanitise: 11 distinct, available (not injured / banned in this competition / foreign) players, else repair from the squad like an auto-pick
  const okp = id => id != null && isAvailable(G.players[id], clubId, date, group);
  const seen0 = new Set(); let needFix = src.lineup.length !== 11;
  for (let i = 0; i < 11 && !needFix; i++) { const id = src.lineup[i]; if (!okp(id) || seen0.has(id)) needFix = true; else seen0.add(id); }
  if (!needFix) { const b = new Set(src.lineup); for (const id of src.bench) { if (!okp(id) || b.has(id)) { needFix = true; break; } b.add(id); } }
  if (needFix) { src.lineup = src.lineup.slice(0, 11); autoPickLineup(G, clubId, src, { fast: true, fillOnly: true, date, compGroup: group }); }
  let tac = cloneTactic(src);
  const T = { opp: null, neutral: !!fixture.neutral, side, clubId, club, name: club.short || club.name, base: tac, tac, roster: [], slotR: new Array(11).fill(-1), comp, subsLeft: 5, subPlan: [], subsMade: 0, manDown: 0,
    reds: 0, goals: 0, ents: [], entR: [], dirty: true, subMode: null, adj: 0, label: '' };
  const add = (id, slot) => {
    const p = G.players[id]; if (!p) return -1;
    const e = clamp(((p.fitness ?? 100) / 100) * (0.94 + 0.06 * (p.sharpness ?? 70) / 100), 0.35, 1);
    T.roster.push({ id, p, name: p.name, slot, on: slot >= 0, e, tIn: slot >= 0 ? 0 : -1, tOut: -1, goals: 0, assists: 0, kp: 0, shots: 0, sot: 0, xg: 0, saves: 0, tkl: 0, itc: 0, fouls: 0, yc: 0, rc: 0, og: 0, pm: 0, ga: 0, gf: 0, pensWon: 0, pensCon: 0, inj: false, conceded: 0, kind: slot >= 0 ? slotKind(tac.slots[slot].pos) : 'sub' });
    return T.roster.length - 1;
  };
  for (let i = 0; i < 11; i++) { const id = tac.lineup[i]; T.slotR[i] = id != null && G.players[id] && !T.roster.some(r => r.id === id) ? add(id, i) : -1; }
  T.manDown = T.slotR.filter(r => r < 0).length; // short-handed squad: play with fewer
  const seen = new Set(tac.lineup);
  for (const id of tac.bench) if (!seen.has(id) && G.players[id]) { seen.add(id); add(id, -1); }
  return T;
}

/** Residual cost/benefit of a counter-attacking instruction (goal-difference units / 2.7): it pays for the side that is the underdog on the day and costs the dominant side that gives up the ball. */
const qOf = t => (t.raw.bu + t.raw.pr + t.raw.cr + t.raw.dq) / 4;
function ctrAdj(t) {
  if (!t.counter || !t.opp || !t.opp.raw || !t.raw) return 0;
  return -K.CTR_ADJ * clamp(qOf(t) - qOf(t.opp) + 0.2, -0.8, 2.0) / 2.7;
}

// ---------------------------------------------------------------- gap compression (real-world upset level)
const ZF = ['bu', 'pr', 'cr', 'dr', 'pa', 'pd', 'aeA', 'aeD', 'dq', 'gkz'];
/** Compress very large quality gaps (the weak side is never as helpless, the elite side never as dominant, as raw ratings imply). Reads T.raw, writes the effective z fields. */
function balance(A, B) {
  const q = T => (T.raw.bu + T.raw.pr + T.raw.cr + T.raw.dq) / 4;
  const qa = q(A), qb = q(B), d = qa - qb, ad = Math.abs(d);
  let sa = 0, sb = 0;
  if (ad > K.GAP0) { const k = (K.GAP0 + K.GAPB * (ad - K.GAP0)) / ad, m = (qa + qb) / 2; sa = (1 - k) * (qa - m); sb = (1 - k) * (qb - m); }
  for (const f of ZF) { const w = K.GAP_W[f] ?? 1; A[f] = A.raw[f] - w * sa; B[f] = B.raw[f] - w * sb; }
  A.setQ = 0.5 * A.crossQ + 0.5 * A.aeA; B.setQ = 0.5 * B.crossQ + 0.5 * B.aeA;
}

// ---------------------------------------------------------------- team state (profile -> match numbers)
function rebuild(G, T, comp, opp) {
  const en = new Array(11).fill(0), ids = new Array(11).fill(null);
  for (let i = 0; i < 11; i++) { const ri = T.slotR[i]; if (ri >= 0) { ids[i] = T.roster[ri].id; en[i] = T.roster[ri].e; } }
  const ents = buildEntries(G, T.tac, en, ids, comp);
  const P = computeProfile(ents, T.tac, { noRating: true });
  T.P = P; T.ents = ents; T.entR = ents.map(e => T.slotR[e.i]);
  const md = T.manDown, n = ents.length;
  let avgE = 0, cnt = 0; for (const e of ents) { avgE += e.e; cnt++; } avgE = cnt ? avgE / cnt : 0.8; T.avgE = avgE;
  const ha = T.side === 0 && !T.neutral ? K.HOME : 0; T.ha = ha > 0 ? 1 : 0; const g = K.QG;
  T.bu = g * nl(z(P.buildUp, 74, 4.5)) - 0.12 * md;
  T.pr = g * nl(z(P.pressRes, 73, 4)) + ha - 0.4 * md;
  T.cr = g * nl(z(P.creat, 75, 4.5)) + ha - 0.4 * md;
  T.dr = g * z(P.drib, 76.5, 4) - 0.2 * md;
  T.pa = g * z(P.paceA, 77, 4.2) - 0.15 * md;
  T.pd = g * z(P.paceD, 70, 5) - 0.2 * md;
  T.aeA = g * z(P.aerA, 75.5, 4.2); T.aeD = g * z(P.aerD, 76, 3.5) - 0.1 * md;
  T.dq = g * nl(z(P.defQ, 74, 4)) + ha - 0.5 * md;
  T.gkz = g * nl(z(P.gk, 78, 4.5));
  const dy = T.day || ZERO_DAY;
  T.bu += 0.5 * dy.all; T.pr += dy.all; T.cr += dy.all; T.dq += 0.8 * dy.all; T.dr += 0.4 * dy.all; T.gkz += dy.gk; T.aeD += 0.3 * dy.all;
  T.crossQ = g * z(P.crossQ, 72.7, 4.5);
  T.setQ = 0.5 * T.crossQ + 0.5 * T.aeA;
  const pcz = z(P.pressCap, 73, 3.5);
  const sh = P.shape; T.sh = sh;
  T.raw = {}; for (const f of ZF) T.raw[f] = T[f];
  if (T.opp && T.opp.raw) balance(T, T.opp);
  T.pressEff = clamp(P.pressLvl, 0, 1) * (0.5 + 0.5 * avgE) * clamp(1 + 0.11 * pcz, 0.7, 1.3) * (1 - 0.12 * md) * clamp(1 + K.COMPACT * sh.compact + 0.05 * dy.all, 0.8, 1.2);
  { const sm = a => { const m = (a[0] + a[1] + a[2]) / 3; return a.map(v => 0.6 * v + 0.4 * m); }; T.cvE = sm(sh.cover); T.atE = sm(sh.att); }
  T.cvr = sh.cover; T.atr = sh.att; T.atTot = sh.attTot; T.cvTot = sh.coverTot; T.midc = clamp(Math.log(sh.mid), -0.9, 0.6); T.compact = sh.compact;
  T.line = P.line; T.dir = P.dir; T.tempo = P.tempo; T.counter = P.counter;
  T.rest = clamp(P.rest - 0.055 * (P.ment - 4) - K.CTR_REST * P.counter, 0, 1);
  T.ment = P.ment; T.patience = P.patience; T.sweep = P.sweep; T.offTrap = P.offTrap; T.forceOut = P.forceOut; T.noShortGK = P.noShortGK; T.tackling = P.tackling; T.counterPress = P.counterPress;
  T.pz0 = T.pressEff * (0.2 + 0.8 * P.line);          // pressure on the opponent's build-up
  T.pz1 = T.pressEff * (0.5 + 0.5 * P.line);          // pressure in midfield
  const ct = CROSS_MOD[P.crossType] || CROSS_MOD.mixed; T.ct = ct;
  T.wCross = clamp(0.20 + 0.28 * P.wideAtt + 0.10 * P.widthI + 0.2 * P.dir, 0.1, 0.9) * (1 + 0.05 * T.crossQ) * clamp(1 + K.CH * 0.10 * (sh.wide - sh.wideRef), 0.6, 1.5);
  { const f = P.focus, wi = P.widthI; const raw = sh.attRaw; T.chW = [(raw[0] + 0.05) * (f === 'left' ? 1.9 : f === 'right' ? 0.7 : 1) * (1 + 0.2 * wi), (raw[1] + 0.05) * (f === 'center' ? 1.9 : 1) * (1 - 0.2 * wi), (raw[2] + 0.05) * (f === 'right' ? 1.9 : f === 'left' ? 0.7 : 1) * (1 + 0.2 * wi)]; T.chT = T.chW[0] + T.chW[1] + T.chW[2]; }
  T.wThrough = 0.20 + 0.14 * T.pa + K.CTR_WT * P.counter + 0.6 * P.dir + 0.05 * (P.ment - 4);
  T.wCut = 0.20 + 0.16 * clamp(P.cutIn, -1, 3) + 0.14 * P.dribbleMore + 0.04 * T.dr;
  T.wLong = 0.06 + 0.11 * P.shootOnSight + 0.03 * (4 - P.ment) * 0 + 0.03 * (1 - clamp(P.patience, 0, 1));
  T.wWork = clamp(P.patience, 0, 1) * 0.55;
  T.foulP = K.FOUL * (1 + 0.22 * P.tackling) * (0.82 + 0.0045 * (P.aggr - 50)) * (1 + 0.12 * (T.pressEff - 0.5));
  // player weights
  const w = T.w || (T.w = {});
  const L = ents.length;
  const A = (k) => (w[k] || (w[k] = new Float64Array(11)));
  const wOpen = A('open'), wHX = A('headX'), wHS = A('headS'), wLg = A('long'), wRn = A('run'), wCr = A('create'), wCx = A('crosser'), wFl = A('foul'), wDf = A('def'), wIv = A('inv');
  const tot = (T.wt = { open: 0, headX: 0, headS: 0, long: 0, run: 0, create: 0, crosser: 0, foul: 0, def: 0, inv: 0 });
  for (let k = 0; k < L; k++) {
    const e = ents[k], kd = e.kind, fx = e.fx, c = e.c, at = e.p.attrs;
    const q = (c.fin * e.mt + e.f) / 70;
    wOpen[k] = (KS[kd] ?? 0.1) * Math.max(0.05, 1 + fx.shoot * 0.9 + fx.box * 0.5) * pow(q, 2.5);
    wHX[k] = (KH[kd] ?? 0.1) * Math.max(0.05, 1 + fx.aerial * 0.8 + fx.box * 0.3) * pow(c.aerA / 66, 2.5);
    wHS[k] = (KHS[kd] ?? 0.1) * Math.max(0.05, 1 + fx.aerial * 0.6) * pow(c.aerA / 66, 2.5);
    wLg[k] = (KL[kd] ?? 0.1) * Math.max(0.05, 1 + fx.shoot * 0.6) * pow(at.longShots / 68, 2.5);
    wRn[k] = (KR[kd] ?? 0.05) * Math.max(0.05, 1 + fx.runs * 0.9) * pow(c.paceA / 70, 2) * (0.7 + 0.3 * (c.fin / 70));
    wCr[k] = (KC[kd] ?? 0.2) * Math.max(0.05, 1 + fx.creative * 0.8 + fx.cross * 0.2) * pow(c.creat / 69, 2);
    wCx[k] = (KX[kd] ?? 0.02) * Math.max(0.05, 1 + fx.cross * 0.8) * pow(c.crossQ / 68, 2);
    wFl[k] = (KF[kd] ?? 0.5) * pow(c.aggr / 62, 1.6) * Math.max(0.3, 1 + fx.agg * 0.7);
    wDf[k] = (KD[kd] ?? 0.2) * Math.max(0.1, 1 + fx.defend * 0.7 + fx.press * 0.3) * (c.defQ / 70);
    wIv[k] = (KI[kd] ?? 1) * Math.max(0.2, 1 + fx.invol * 0.8 + fx.buildUp * 0.4);
    tot.open += wOpen[k]; tot.headX += wHX[k]; tot.headS += wHS[k]; tot.long += wLg[k]; tot.run += wRn[k]; tot.create += wCr[k]; tot.crosser += wCx[k]; tot.foul += wFl[k]; tot.def += wDf[k]; tot.inv += wIv[k];
  }
  T.L = L; T.dirty = false;
}

// ---------------------------------------------------------------- main simulation
/** Simulate a match instantly. Returns a MatchReport (does not mutate G). */
export function simulate(G, fixture, homeTactic, awayTactic, opts = {}) {
  const hc = G.clubs[fixture.home], ac = G.clubs[fixture.away];
  if (!hc || !ac) return null;
  homeTactic = homeTactic || hc.tactic; awayTactic = awayTactic || ac.tactic;
  if (!homeTactic || !awayTactic) return null;
  const comp = new Map();
  const T = [makeTeam(G, fixture.home, homeTactic, 0, fixture, comp), makeTeam(G, fixture.away, awayTactic, 1, fixture, comp)];
  if (!T[0].roster.length || !T[1].roster.length) return forfeitReport(G, fixture, T);
  const compo = G.comps?.[fixture.compId];
  const neutral = !!fixture.neutral;
  if (neutral) { /* no home advantage */ }
  // knock-out needs
  let aggBefore = 0, needWinner = false, twoLegAgg = false;
  if (fixture.firstLegId && G.fixtures[fixture.firstLegId]?.result) { const r1 = G.fixtures[fixture.firstLegId].result; aggBefore = r1.ag - r1.hg; needWinner = true; twoLegAgg = true; } // home-side aggregate diff before this match
  else if (fixture.ko) needWinner = true;

  const events = [], score = [0, 0];
  const st = [mkStats(), mkStats()];
  let clock = 0, att = R.next() < 0.5 ? 0 : 1, zone = 0, flag = 0, recycle = 0, z2n = 0, chNow = 1, ovNow = 0, shRaw = 0;
  let end = 5400, stoppageSet = false, phase = 0; // phase 0 = 90, 1 = extra time
  let curMin = 0;
  const minOf = () => Math.floor(clock / 60) + 1;
  const labelOf = (m) => (m > 90 && phase === 0 ? `90+${m - 90}` : m > 120 ? `120+${m - 120}` : String(m));
  const ev = (type, t, player, extra = {}) => { const m = Math.min(minOf(), phase === 0 ? 90 + 9 : 129); events.push({ min: m, label: labelOf(m), type, club: T[t].clubId, player: player ? player.id : null, ...extra }); };
  T[0].opp = T[1]; T[1].opp = T[0];
  const userSide = [T[0].clubId === opts.userClubId, T[1].clubId === opts.userClubId];
  for (let t = 0; t < 2; t++) { const sd = opts.noVariance ? 0 : 1; T[t].day = { all: sd * R.normal(0, K.DAY_SD), gk: sd * R.normal(0, K.GK_SD), fin: sd * R.normal(0, K.FIN_SD), xg: sd * R.normal(0, K.XG_SD), conv: sd * R.normal(0, K.CONV_SD) }; }
  for (let t = 0; t < 2; t++) { planSubs(T[t]); rebuild(G, T[t], comp); T[t].P0 = T[t].P; }
  for (let t = 0; t < 2; t++) if (!userSide[t] && !opts.noAI) { const nb = reactToShape(T[t].base, T[t].P0.shape, T[1 - t].P0.shape); if (nb !== T[t].base) { T[t].base = nb; T[t].tac = nb; T[t].dirty = true; rebuild(G, T[t], comp); T[t].P0 = T[t].P; } }
  const ctxCache = [null, null];
  const flex = [0.6, 0.6], style = ['pragmatic', 'pragmatic'];
  for (let t = 0; t < 2; t++) { const m = G.managers?.[T[t].club.managerId]; if (m) { flex[t] = m.flex ?? 0.6; style[t] = m.style || 'pragmatic'; } }
  const lgOf = (id) => LEAGUE_GOALS[G.clubs[id]?.leagueId] || 2.85;
  const lgF = fixture.neutral || compo?.type === 'europe' ? 1 : (LEAGUE_GOALS[compo?.leagueId] || lgOf(fixture.home)) / 2.7;
  for (let t = 0; t < 2; t++) T[t].adj = ((STYLE_ADJ[style[t]] || 0) + formAdj(T[t].tac)) / 2.7;
  T[0].label = describeTactic(T[0].tac); T[1].label = describeTactic(T[1].tac);

  // ----- shots
  function shotOutcome(a, shotType, xg, fromFlag) {
    const A = T[a], D = T[1 - a], sa = st[a], sd = st[1 - a];
    // shooter
    let ki, w, tot;
    if (shotType === 'head') { w = A.w.headX; tot = A.wt.headX; } else if (shotType === 'headS') { w = A.w.headS; tot = A.wt.headS; }
    else if (shotType === 'long') { w = A.w.long; tot = A.wt.long; } else if (shotType === 'run') { w = A.w.run; tot = A.wt.run; } else { w = A.w.open; tot = A.wt.open; }
    ki = pickW(w, A.L, tot);
    const sh = A.roster[A.entR[ki]], se = A.ents[ki];
    // assister
    let asst = null;
    if (shotType !== 'long' && shotType !== 'free' && R.next() < (shotType === 'head' ? 0.92 : shotType === 'headS' ? 0.95 : shotType === 'run' ? 0.85 : 0.72)) {
      const cw = shotType === 'head' ? A.w.crosser : A.w.create, ct = shotType === 'head' ? A.wt.crosser : A.wt.create;
      const ai = pickW(cw, A.L, ct, ki); if (ai !== ki) asst = A.roster[A.entR[ai]];
    }
    const at = sh.p.attrs, mt = se.mt;
    const fq = (shotType === 'head' || shotType === 'headS') ? (at.headingAccuracy * 0.5 + at.finishing * 0.2 + at.jumping * 0.15 + at.positioning * 0.15) : (at.finishing * 0.55 + at.composure * 0.2 + at.positioning * 0.1 + at.shotPower * 0.15);
    const fz = ((shotType === 'long' ? at.longShots * 0.6 + at.shotPower * 0.4 : fq) * mt + se.f - 74) / 14 + A.day.fin;
    xg *= clamp(1 - 0.05 * D.dq + 0.03 * A.cr + 0.04 * A.ha, 0.8, 1.25) * lgF * Math.exp(A.adj - D.adj + ctrAdj(A) - ctrAdj(D) + A.day.xg) * K.XGM * clamp(Math.exp(shRaw - K.SH_BIAS), 0.6, 1.9);
    if (clock > 3000) { const gdn = score[a] - score[1 - a]; xg *= gdn < 0 ? 1 + K.SCORE * Math.min(2, -gdn) : gdn > 0 ? 1 - K.SCORE * Math.min(2, gdn) : clock > 3900 ? 1 - K.TIE : 1; }
    const gz = D.gkz;
    const xgAdj = clamp(xg * clamp(1 + 0.22 * fz, 0.55, 1.6) * clamp(1 - 0.17 * gz, 0.6, 1.4), 0.002, 0.95);
    sa.shots++; sa.xg += xg; sh.shots++; sh.xg += xg; sa.xgPh[phase ? 2 : clock < 2700 ? 0 : 1] += xg;
    sa.xgType[shotType] = (sa.xgType[shotType] || 0) + xg;
    if (fromFlag === 1 || fromFlag === 3 || fromFlag === 2) { sa.fastShots++; sa.fastXg += xg; }
    const big = xg >= 0.25; if (big) sa.big++;
    if (asst) { asst.kp++; }
    const pBlock = (shotType === 'long' ? 0.3 : 0.19) * (1 - Math.min(0.85, xg * 2.2)) * (1 + 0.1 * D.dq);
    const pOT = clamp(0.37 + 1.0 * xg - (shotType === 'long' ? 0.05 : 0), 0.25, 0.9);
    const r = R.next();
    if (r < pBlock) { sa.blocked++; if (big) ev('chance', a, sh.p, { xg: +xg.toFixed(2), text: `${sh.name} is denied by a block` }); return { res: 'block', sh }; }
    sa.onTargetCand++;
    if (R.next() > pOT) {
      if (R.next() < 0.09) { ev('woodwork', a, sh.p, { xg: +xg.toFixed(2), text: `${sh.name} hits the woodwork` }); return { res: 'wood', sh }; }
      if (big) ev('chance', a, sh.p, { xg: +xg.toFixed(2), text: `${sh.name} misses a big chance` });
      return { res: 'off', sh };
    }
    sa.sot++; sh.sot++; sa.psxg += xgAdj;
    const pg = clamp(xgAdj / ((1 - pBlock) * pOT) * Math.exp(A.day.conv), 0.0, 0.97);
    if (R.next() < pg) {
      sa.goals++; score[a]++; sh.goals++; A.goals++;
      if (asst) asst.assists++;
      const m = minOf();
      const text = `${sh.name} scores${asst ? ` (assist ${asst.name})` : ''}`;
      ev('goal', a, sh.p, { assist: asst ? asst.id : null, xg: +xg.toFixed(2), text, shotType });
      for (const mm of A.roster) if (mm.on) mm.gf++; for (const mm of D.roster) if (mm.on) { mm.ga++; }
      return { res: 'goal', sh };
    }
    // save by keeper
    const gkm = D.roster[D.slotR[0]];
    if (gkm && gkm.on) { gkm.saves++; }
    sd.saves++;
    if (big) ev('save', 1 - a, gkm ? gkm.p : null, { xg: +xg.toFixed(2), text: `${gkm ? gkm.name : 'Keeper'} denies ${sh.name}` });
    return { res: 'save', sh };
  }

  // after shot: update possession state
  function afterShot(a, o, fromCorner = false) {
    const res = o.res;
    if (res === 'goal') { give(1 - a, 0, 0); clock += 38; recycle = 0; return; }
    if (res === 'save') { if (R.next() < 0.24 && !fromCorner) return corner(a); give(1 - a, 0, 5); return; }
    if (res === 'block') { if (R.next() < 0.33 && !fromCorner) return corner(a); give(1 - a, 1, 0); return; }
    if (res === 'wood') { if (R.next() < 0.3) { return; } give(1 - a, 0, 5); return; }
    give(1 - a, 0, 5); // off target: goal kick
  }
  function give(a, z0, f0) { if (a !== att) { st[a].poss++; } att = a; zone = z0; flag = f0; recycle = 0; z2n = 0; }

  function corner(a) {
    const A = T[a], D = T[1 - a], sa = st[a];
    sa.corners++; clock += 18; ovNow = 0; shRaw = 0;
    const ae = A.aeA - D.aeD, q = 0.5 * A.crossQ + 0.5 * (A.aeA - D.aeD);
    const taker = pickW(A.w.crosser, A.L, A.wt.crosser);
    if (R.next() < clamp(0.33 + 0.075 * ae + 0.04 * A.crossQ - 0.03 * D.gkz, 0.15, 0.55)) {
      const xg = clamp(K.XG_CORNER * (1 + 0.3 * ae) * (0.8 + 0.4 * R.next()), 0.02, 0.2);
      sa.setShots++;
      const o = shotOutcome(a, 'headS', xg, 0);
      sa.setXg += xg; if (o.res === 'goal') sa.setGoals++;
      if (o.res === 'goal') { give(1 - a, 0, 0); clock += 38; return; }
      afterShot(a, o, true); return;
    }
    if (R.next() < 0.1) { return corner(a); }
    give(1 - a, 1, 0);
  }

  function penalty(a, fouler) {
    const A = T[a], D = T[1 - a], sa = st[a];
    sa.pens++;
    let tk = A.roster.find(m => m.on && m.id === A.tac.takers?.pen);
    if (!tk) { let b = -1, bv = -1; for (let i = 0; i < A.roster.length; i++) { const m = A.roster[i]; if (m.on && m.kind !== 'gk') { const v = m.p.attrs.penalties; if (v > bv) { bv = v; b = i; } } } tk = A.roster[b] || A.roster[A.slotR[1]]; }
    const pen = (tk.p.attrs.penalties * 0.6 + tk.p.attrs.composure * 0.25 + tk.p.attrs.finishing * 0.15);
    const p = clamp(0.77 + 0.0055 * (pen - 75) - 0.03 * D.gkz, 0.55, 0.92);
    sa.shots++; sa.xg += 0.76; sa.big++; tk.shots++; tk.xg += 0.76; sa.xgType.pen = (sa.xgType.pen || 0) + 0.76;
    ev('pen_won', a, null, { text: 'Penalty awarded' });
    if (R.next() < p) {
      sa.goals++; score[a]++; tk.goals++; A.goals++; sa.sot++; tk.sot++;
      for (const mm of A.roster) if (mm.on) mm.gf++; for (const mm of D.roster) if (mm.on) mm.ga++;
      ev('pen_goal', a, tk.p, { xg: 0.76, text: `${tk.name} converts the penalty` });
      give(1 - a, 0, 0); clock += 60;
    } else {
      tk.pm++; const gkm = D.roster[D.slotR[0]]; const saved = R.next() < 0.7;
      if (saved) { sa.sot++; tk.sot++; if (gkm) gkm.saves++; st[1 - a].saves++; }
      ev('miss_pen', a, tk.p, { xg: 0.76, text: saved ? `${tk.name}'s penalty is saved` : `${tk.name} misses the penalty` });
      give(1 - a, 0, 5); clock += 40;
    }
  }

  function foul(d, a, inBox) {
    // team d fouls team a
    const D = T[d], sd = st[d];
    sd.fouls++;
    const fi = pickW(D.w.foul, D.L, D.wt.foul); const fm = D.roster[D.entR[fi]]; fm.fouls++;
    const hot = zone === 2 || inBox;
    const aggf = clamp(0.7 + 0.3 * (fm.p.attrs.aggression / 70), 0.5, 1.5);
    const pY = clamp(0.15 * (1 + 0.3 * D.tackling) * aggf * (hot ? 1.5 : 1) * (fm.yc ? 0.55 : 1), 0, 0.6);
    const pR = (0.0013 + 0.0016 * (D.tackling > 0 ? 1 : 0)) * (hot ? 2.2 : 1);
    const r = R.next();
    if (r < pR) card(d, fm, 'red');
    else if (r < pR + pY) { if (fm.yc >= 1) card(d, fm, 'red2'); else card(d, fm, 'yellow'); }
    if (inBox) { penalty(a, fm); return true; }
    return false;
  }
  function card(t, m, kind) {
    const D = T[t];
    if (kind === 'yellow') { m.yc++; st[t].yellows++; ev('yellow', t, m.p, { text: `${m.name} is booked` }); return; }
    if (kind === 'red2') { m.yc++; st[t].yellows++; ev('yellow', t, m.p, { text: `${m.name} is booked` }); }
    m.rc++; st[t].reds++; D.reds++; D.manDown++;
    ev('red', t, m.p, { text: kind === 'red2' ? `${m.name} is sent off for a second yellow` : `${m.name} is sent off`, second: kind === 'red2' });
    sendOff(t, m);
  }
  function sendOff(t, m) {
    const D = T[t]; m.on = false; m.tOut = clock / 60;
    const si = D.slotR.indexOf(D.roster.indexOf(m)); if (si >= 0) D.slotR[si] = -1;
    if (si === 0) { // keeper off: bring on sub keeper for an outfield player if possible
      const gi = D.roster.findIndex(x => !x.on && x.tIn < 0 && x.p.pos === 'GK');
      if (gi >= 0 && D.subsLeft > 0) {
        let worst = -1, wv = 1e9; for (let i = 1; i < 11; i++) { const ri = D.slotR[i]; if (ri < 0) continue; const mm = D.roster[ri]; const v = posOvr(mm.p, slotToPos(D.tac.slots[i].pos)) + (mm.p.pos === 'ST' ? 5 : 0); if (v < wv) { wv = v; worst = i; } }
        if (worst >= 0) { const out = D.roster[D.slotR[worst]]; out.on = false; out.tOut = clock / 60; D.roster[gi].on = true; D.roster[gi].tIn = clock / 60; D.roster[gi].slot = 0; D.roster[gi].kind = 'gk'; D.slotR[0] = gi; D.slotR[worst] = -1; D.subsLeft--; D.subsMade++; ev('sub', t, D.roster[gi].p, { off: out.id, text: `${D.roster[gi].name} replaces ${out.name}` }); }
      } else { /* outfield goes in goal: just leave a hole; rating penalty handled via manDown */ }
    }
    D.dirty = true; rebuild(G, D, comp);
  }

  function injure(t) {
    const D = T[t];
    // choose on-pitch member weighted by tiredness
    let tot = 0; const ws = [];
    for (let i = 0; i < 11; i++) { const ri = D.slotR[i]; if (ri < 0) { ws.push(0); continue; } const m = D.roster[ri]; const w = (m.kind === 'gk' ? 0.15 : 1) * (1.4 - m.e) * (0.8 + 0.4 * (100 - (m.p.fitness ?? 100)) / 40 * 0 + 0.4); ws.push(w); tot += w; }
    if (tot <= 0) return;
    let r = R.next() * tot, si = 0; for (let i = 0; i < 11; i++) { r -= ws[i]; if (r <= 0) { si = i; break; } }
    const m = D.roster[D.slotR[si]]; m.inj = true;
    let x = R.next(), kind = INJ[0]; for (const k of INJ) { x -= k[0]; if (x <= 0) { kind = k; break; } }
    m.injury = { type: kind[1], days: R.int(kind[2], kind[3]) };
    ev('injury', t, m.p, { text: `${m.name} is injured (${kind[1]})`, days: m.injury.days });
    st[t].injuries++;
    if (D.subsLeft > 0 + (phase ? 1 : 0) && makeSub(t, si, 'injury')) return;
    m.on = false; m.tOut = clock / 60; D.slotR[si] = -1; D.manDown++; D.dirty = true; // plays on with ten
  }

  function planSubs(Tm) {
    const n = R.next() < 0.28 ? 3 : R.next() < 0.45 ? 4 : 5; const base = [R.int(52, 66), R.int(62, 74), R.int(70, 80), R.int(76, 85), R.int(80, 88)];
    Tm.subPlan = base.slice(0, n).sort((a, b) => a - b);
  }
  function makeSub(t, forceSlot = -1, reason = 'tactical') {
    const D = T[t];
    if (D.subsLeft <= 0) return false;
    // choose outgoing
    let si = forceSlot;
    if (si < 0) {
      let bv = -1e9;
      for (let i = 1; i < 11; i++) {
        const ri = D.slotR[i]; if (ri < 0) continue; const m = D.roster[ri]; const kd = slotKind(D.tac.slots[i].pos);
        let v = (1 - m.e) * 60 + (m.yc ? 7 * (kd === 'cb' || kd === 'dm' || kd === 'fb' ? 1.4 : 1) : 0) + R.next() * 6;
        if (D.subMode === 'attack') v += (kd === 'dm' || kd === 'cb' || kd === 'fb' || kd === 'cm') ? 9 - (kd === 'cb' ? 6 : 0) : -4;
        else if (D.subMode === 'defend') v += (kd === 'st' || kd === 'wf' || kd === 'am' || kd === 'wm') ? 10 : -3;
        if (v > bv) { bv = v; si = i; }
      }
      if (si < 0) return false;
    }
    const outM = D.roster[D.slotR[si]]; const gp = slotToPos(D.tac.slots[si].pos);
    let best = -1, bv = -1e9;
    for (let j = 0; j < D.roster.length; j++) {
      const m = D.roster[j]; if (m.on || m.tIn >= 0 || m.inj) continue;
      if (si !== 0 && m.p.pos === 'GK') continue; if (si === 0 && m.p.pos !== 'GK') continue;
      let v = posOvr(m.p, gp) + (m.p.form || 0);
      if (D.subMode === 'attack' && ['ST', 'LW', 'RW', 'CAM'].includes(m.p.pos)) v += 6;
      if (D.subMode === 'defend' && ['CB', 'CDM', 'LB', 'RB'].includes(m.p.pos)) v += 6;
      v += R.next() * 2; if (v > bv) { bv = v; best = j; }
    }
    if (best < 0) return false;
    const inM = D.roster[best];
    outM.on = false; outM.tOut = clock / 60; inM.on = true; inM.tIn = clock / 60; inM.slot = si; inM.kind = slotKind(D.tac.slots[si].pos);
    D.slotR[si] = best; D.subsLeft--; D.subsMade++; D.dirty = true;
    ev('sub', t, inM.p, { off: outM.id, text: `${inM.name} replaces ${outM.name}`, reason });
    return true;
  }

  function tacticCheck(t, minute) {
    if (userSide[t] || opts.noAI) return;
    const D = T[t], O = T[1 - t];
    if (!ctxCache[t]) { try { ctxCache[t] = matchContext(G, D.clubId, fixture); } catch { ctxCache[t] = { C: 0, gap: 0 }; } }
    const gd = score[t] - score[1 - t];
    const s = { tactic: D.base, minute, goalDiff: gd, redOwn: D.reds, redOpp: O.reds, agg: twoLegAgg ? (t === 0 ? aggBefore : -aggBefore) + gd : null, ko: needWinner, flex: flex[t], style: style[t], C0: ctxCache[t].C, gap: ctxCache[t].gap };
    const r = inMatchAdjust(s);
    const mode = r ? r.subMode : null;
    if (r) {
      D.tac = { ...D.base, ip: r.ip, oop: r.oop }; D.dirty = true; D.subMode = mode;
      const lab = describeTactic(D.tac);
      if (lab !== D.label) { D.label = lab; ev('tactic', t, null, { text: r.text ? `${D.name}: ${r.text} (${lab})` : `${D.name} switch to ${lab}` }); }
    } else if (D.tac !== D.base) { D.tac = D.base; D.dirty = true; D.subMode = null; }
    // bring forward a tactical sub when a mode is requested
    if (mode && D.subsLeft > 0 && D.subPlan.length && D.subPlan[0] > minute + 4 && minute >= 55) D.subPlan[0] = minute + 1;
  }

  function minuteTick(m) {
    for (let t = 0; t < 2; t++) {
      const D = T[t]; const P = D.P;
      const base = 0.0021 + 0.0016 * D.pressEff + 0.0055 * (D.tempo - 1) + (phase ? 0.0012 : 0);
      for (let i = 0; i < 11; i++) {
        const ri = D.slotR[i]; if (ri < 0) continue; const mm = D.roster[ri];
        const e = D.ents.find(x => x.i === i); const stam = mm.p.attrs.stamina;
        const dr = base * clamp(1.28 - 0.0072 * stam, 0.7, 1.4) * (1 + 0.3 * (e ? e.fx.fatigue : 0)) * (mm.kind === 'gk' ? 0.25 : 1);
        mm.e = Math.max(0.2, mm.e - dr);
      }
      if (m % 15 === 0 || D.dirty) rebuild(G, D, comp);
      if (R.next() < 0.00135 * (1 + 0.7 * D.pressEff + 0.5 * (1 - D.avgE)) * (D.reds ? 0.9 : 1)) { injure(t); if (D.dirty) rebuild(G, D, comp); }
      // scheduled substitutions
      while (D.subPlan.length && m >= D.subPlan[0] && D.subsLeft > 0) { D.subPlan.shift(); makeSub(t); if (D.dirty) rebuild(G, D, comp); }
      if (D.dirty) rebuild(G, D, comp);
    }
    const adj = phase === 0 ? [46, 58, 66, 73, 78, 83] : [91, 100, 106, 112];
    if (adj.includes(m)) { for (let t = 0; t < 2; t++) { tacticCheck(t, m); if (T[t].dirty) rebuild(G, T[t], comp); } }
    if (phase === 1 && m === 91) for (let t = 0; t < 2; t++) { T[t].subsLeft += 1; T[t].subPlan = [R.int(92, 100), R.int(103, 110)].slice(0, T[t].subsLeft > 0 ? 2 : 0); }
  }

  // ----- the possession loop
  function playPeriod(untilSec) {
    let nextMin = Math.floor(clock / 60) + 1; let guard = 0; let lastClock = clock, lastAtt = att;
    while (clock < end && guard++ < 6000) {
      st[lastAtt].secs += clock - lastClock; lastClock = clock; lastAtt = att;
      while (nextMin * 60 <= clock) { minuteTick(nextMin); nextMin++; }
      if (!stoppageSet && phase === 0 && clock >= 5400) {
        stoppageSet = true;
        let sec = 60 * (1.1 + 0.33 * (score[0] + score[1]) + 0.2 * (T[0].subsMade + T[1].subsMade) + 0.35 * (st[0].reds + st[1].reds) + 0.15 * (st[0].injuries + st[1].injuries) + R.float(0, 1.7));
        if (T[0].tac.ip.timeWasting || T[1].tac.ip.timeWasting) sec += 50;
        end = 5400 + clamp(sec, 70, 480);
        if (clock >= end) break;
      }
      const A = T[att], D = T[1 - att], sa = st[att], sd = st[1 - att];
      const jit = 0.75 + 0.5 * R.next();
      const waste = A.P.timeWaste && score[att] > score[1 - att] ? 1.6 : 1;
      let dt = 7;
      // fouls (zones 1-2)
      if (zone > 0 && R.next() < D.foulP * (zone === 2 ? 1.1 : 0.95)) {
        const inBox = zone === 2 && R.next() < 0.038;
        if (foul(1 - att, att, inBox)) { clock += 12; continue; }
        clock += 14 * jit * waste;
        if (zone === 2) {
          // free kick in the final third
          if (R.next() < 0.28) { const o = shotOutcome(att, 'long', 0.055 * (1 + 0.1 * A.crossQ), 0); afterShot(att, o); continue; }
          if (R.next() < 0.45) { st[att].crosses++; const ae = A.aeA - D.aeD; if (R.next() < 0.40 + 0.1 * ae) { const o = shotOutcome(att, 'headS', 0.07 * (1 + 0.28 * ae), 0); afterShot(att, o); continue; } give(1 - att, 1, 0); continue; }
        }
        continue;
      }
      if (zone === 0) {
        const pLong = clamp(A.dir + (flag === 5 ? A.noShortGKopp(D) : 0), 0.02, 0.9);
        if (R.next() < pLong) {
          dt = 6; sa.passes += 1; sa.long++;
          const pw = clamp(0.40 + 0.17 * (A.aeA - D.aeD * 0.85) - 0.03 * (D.line - 0.5) - K.DIR_PW * (A.dir - 0.2), 0.2, 0.7);
          if (R.next() < pw) { sa.passesOk += 1; if (R.next() < 0.5) { zone = 2; flag = 4; } else { zone = 1; flag = 4; } z2n = 0; }
          else { sd.def01++; sd.tkl++; give(1 - att, 1, 0); }
        } else {
          dt = 11; const np = 1 + (R.next() < 0.6 ? 1 : 0); sa.passes += np; sa.pass01 += np;
          const pLose = clamp(0.020 + K.PRESS0 * D.pz0 * clamp(0.62 - 0.30 * A.pr - 0.12 * A.bu, 0.1, 1.3) * (flag === 5 ? 1.15 : 1) * (A.dir > 0.3 ? 0.9 : 1), 0.008, 0.4);
          const r = R.next();
          if (r < pLose) { sa.passesOk += np - 1; sd.def01++; sd.highWins++; if (R.next() < 0.5) sd.tkl++; else sd.itc++; give(1 - att, 2, 2); }
          else if (r < pLose + clamp(D.pz0 * 0.075 * (1 + 0.5 * A.pr), 0, 0.15)) { sa.passesOk += np; sa.bypass++; zone = 2; flag = 3; z2n = 0; }
          else { sa.passesOk += np; zone = 1; flag = 0; }
        }
        clock += dt * jit * waste / A.tempo; continue;
      }
      if (zone === 1) {
        dt = 13; const np = 2; sa.passes += np; sa.pass01 += np;
        const pLose = clamp(K.P_LOSE1 + 0.12 * (D.pz1 - 0.42) - 0.045 * A.pr - 0.02 * A.bu + 0.009 * (A.ment - 4) + (flag === 4 ? 0.05 : 0) + 0.02 * recycle - 0.012 * A.ha - K.Z1 * (K.Z_MID * midD(A.midc - D.midc) - K.Z_CMP * D.compact + K.Z_ATT * Math.log(clamp(A.atTot, 0.4, 2.2))), 0.07, 0.4);
        const pProg = clamp(K.P_PROG + 0.055 * A.cr - 0.045 * D.dq - 0.10 * (1 - D.line) + 0.018 * (A.ment - 4) + 0.03 * (A.tempo - 1) / 0.14 - K.CTR_PROG * A.counter - K.DIR_PROG * (A.dir - 0.2) - 0.02 * recycle + 0.02 * A.ha + K.Z1 * (K.Z_MID * midD(A.midc - D.midc) + K.Z_ATP * Math.log(clamp(A.atTot, 0.4, 2.2)) - K.Z_CV * Math.log(clamp(D.cvTot, 0.3, 1.6))), 0.12, 0.62);
        const r = R.next();
        if (r < pLose) {
          sa.passesOk += 1; sd.def01++; if (R.next() < 0.5) sd.tkl++; else sd.itc++;
          const pc = clamp(D.counter * (0.20 + 0.40 * (1 - A.rest)) * (1 - 0.3 * A.counterPress) * (1 - K.CTR_PRESS * D.pressEff) * (1 + K.CTR_LINE * (A.line - 0.4)) + 0.04 * (1 - A.rest), 0, 0.7);
          if (R.next() < pc) { sd.counters++; give(1 - att, 2, 1); } else give(1 - att, 1, 0);
        } else if (r < pLose + pProg) { sa.passesOk += np; zone = 2; z2n = 0; if (flag !== 4) flag = 0; }
        else { sa.passesOk += np; recycle++; dt = 14; }
        clock += dt * jit * waste / A.tempo; continue;
      }
      // ---- zone 2
      sa.z2++; z2n++;
      { let rc = R.next() * A.chT; chNow = rc < A.chW[0] ? 0 : rc < A.chW[0] + A.chW[1] ? 1 : 2; ovNow = -Math.log(clamp(D.cvE[2 - chNow], 0.25, 1.6)); shRaw = K.SH_EXP * ovNow + K.SH_OVA * Math.log((A.atE[chNow] + 0.5) / 1.5) + K.SH_ATT * Math.log(clamp(A.atTot, 0.4, 2.2)); }
      if (flag !== 4 && R.next() < 0.032 + 0.07 * D.offTrap + 0.06 * (D.line - 0.4) + 0.02 * (A.pa - D.pd)) { sa.offsides++; clock += 8 * jit; give(1 - att, 0, 0); continue; }
      dt = 10; sa.passes += 1;
      const cp = 1 - D.line;
      const fast = flag === 1 || flag === 2 || flag === 3;
      let wC = A.wCross * (1 + 0.55 * cp) * (fast ? 0.45 : 1) * (K.CH ? (chNow === 1 ? 0.8 : 1.25) : 1), wT = A.wThrough * (1 - 0.3 * cp + 0.5 * (D.line - 0.5)) * (fast ? (flag === 1 ? 3.6 : 2.6) : 1) * (flag === 4 ? 0.7 : 1);
      let wK = A.wCut * (1 + 0.1 * cp) * (fast ? 0.7 : 1), wL = A.wLong * (1 + 1.5 * cp) * (fast ? 0.5 : 1), wW = A.wWork * (1 + 0.6 * cp) * (fast ? 0.1 : 1) * (z2n > 3 ? 0.3 : 1);
      if (flag === 4) { wC *= 1.2; }
      wC = Math.max(0.01, wC); wT = Math.max(0.01, wT); wK = Math.max(0.01, wK);
      const tw = wC + wT + wK + wL + wW; let r = R.next() * tw;
      if ((r -= wC) < 0) { // cross
        sa.crosses++; sa.passes += 1; dt = 11;
        const ct = A.ct;
        const pDel = clamp(0.32 + 0.04 * ovNow + 0.05 * A.crossQ - 0.05 * D.forceOut + ct.del - 0.05 * (1 - A.P.widthI * 0) + (D.line < 0.3 ? 0.03 : 0), 0.15, 0.5);
        if (R.next() > pDel) { sa.passesOk += 0; if (R.next() < 0.27) { clock += dt * jit; corner(att); continue; } sd.def2++; sd.tkl += R.next() < 0.5 ? 1 : 0; give(1 - att, 1, 0); }
        else {
          sa.crossOk++; const ae = A.aeA - D.aeD;
          if (R.next() < clamp(0.44 + 0.17 * ae + ct.hdr, 0.18, 0.80)) { const xg = clamp(K.XG_CROSS * (1 + 0.38 * ae) * ct.xg * (0.75 + 0.5 * R.next()), 0.02, 0.35); const o = shotOutcome(att, 'head', xg, flag); afterShot(att, o); }
          else if (R.next() < 0.0035) { // own goal
            const di = pickW(D.w.def, D.L, D.wt.def); const dm = D.roster[D.entR[di]]; sa.goals++; score[att]++; A.goals++; dm.og++;
            for (const mm of A.roster) if (mm.on) mm.gf++; for (const mm of D.roster) if (mm.on) mm.ga++;
            ev('own_goal', 1 - att, dm.p, { text: `${dm.name} turns the ball into his own net` }); give(1 - att, 0, 0); clock += 38;
          } else { if (R.next() < 0.15) { clock += dt * jit; corner(att); continue; } sd.def2++; sd.itc += R.next() < 0.5 ? 1 : 0; give(1 - att, 1, 0); }
        }
      } else if ((r -= wT) < 0) { // through ball / run in behind
        sa.passes += 1; dt = 9; sa.through++;
        const fb = flag === 1 ? 0.17 : flag === 2 ? 0.10 : flag === 3 ? 0.13 : flag === 4 ? 0.0 : 0;
        const pS = clamp(0.18 + 0.055 * A.cr + 0.075 * (A.pa - D.pd) * (0.45 + 0.75 * D.line) - 0.10 * D.sweep - 0.035 * D.dq + fb + 0.15 * ovNow, 0.04, 0.62);
        const r2 = R.next();
        if (r2 < pS) { sa.passesOk += 1; const xg = clamp((K.XG_RUN + 0.20 * (R.next() - 0.35)) * (fast ? 1.1 : 1), 0.06, 0.65); const o = shotOutcome(att, 'run', xg, flag); afterShot(att, o); }
        else if (r2 < pS + clamp(0.07 + 0.12 * D.offTrap + 0.12 * (D.line - 0.5), 0.02, 0.4)) { sa.offsides++; give(1 - att, 0, 0); }
        else { sd.def2++; sd.itc++; if (R.next() < 0.28) give(1 - att, 0, 5); else give(1 - att, 1, 0); }
      } else if ((r -= wK) < 0) { // dribble / cut inside
        sa.dribbles++; dt = 9;
        const pS = clamp(0.34 + 0.055 * A.dr - 0.04 * D.dq + 0.05 * ovNow, 0.18, 0.55);
        if (R.next() < pS) { const xg = K.XG_OPEN * (0.7 + 0.9 * R.next()) * (flag === 4 ? 0.9 : 1); const o = shotOutcome(att, 'open', xg, flag); afterShot(att, o); }
        else { sd.def2++; sd.tkl++; give(1 - att, 1, 0); }
      } else if ((r -= wL) < 0) { // shot from range
        dt = 7; const xg = K.XG_LONG * (0.7 + 0.9 * R.next()); const o = shotOutcome(att, 'long', xg, flag); afterShot(att, o);
      } else { // recycle in the final third
        dt = 13; sa.passes += 1;
        const x = R.next();
        if (x < 0.20 + 0.10 * (1 - A.pr * 0.3)) { sd.def2++; if (R.next() < 0.5) sd.tkl++; else sd.itc++; give(1 - att, 1, 0); }
        else if (x < 0.42) { zone = 1; recycle = 1; }
        else flag = 0;
      }
      clock += dt * jit * waste / A.tempo;
    }
  }
  // helper used above (keeper kick pressure): extra long-ball tendency on goal kicks vs a team that presses the keeper
  for (const t of T) t.noShortGKopp = (opp) => (opp.noShortGK ? 0.22 : 0.02) + (t.P.gkDist < 55 ? 0.04 : 0);

  // kick-off
  st[att].poss++;
  playPeriod();
  let et = false, pens = null, winner = null;
  const fin90 = [score[0], score[1]];
  // knockout continuation
  const level = needWinner && (twoLegAgg ? (score[0] - score[1] + aggBefore) === 0 : score[0] === score[1]);
  if (level) {
    et = true; phase = 1; stoppageSet = true; clock = Math.max(clock, 5400);
    ev('tactic', 0, null, { text: 'Extra time' });
    for (let t = 0; t < 2; t++) { for (const m of T[t].roster) if (m.on) m.e = Math.min(1, m.e + 0.04); rebuild(G, T[t], comp); }
    end = 5400 + 1800 + 0; clock = Math.max(clock, 5400 + R.float(60, 150));
    playPeriod();
    if (twoLegAgg ? score[0] - score[1] + aggBefore === 0 : score[0] === score[1]) {
      pens = shootout(T, G);
      ev('pens', 0, null, { text: `Penalty shootout ${pens.h}-${pens.a}` });
      winner = pens.h > pens.a ? T[0].clubId : T[1].clubId;
    }
  }
  if (!winner) {
    if (twoLegAgg) { const agg = score[0] - score[1] + aggBefore; winner = agg > 0 ? T[0].clubId : agg < 0 ? T[1].clubId : null; }
    else winner = score[0] > score[1] ? T[0].clubId : score[1] > score[0] ? T[1].clubId : null;
    if (needWinner && !twoLegAgg && !winner) winner = null;
  }
  return buildReport(G, fixture, T, st, score, events, { et, pens, winner, clock, fin90, minsEnd: et ? 120 : 90, aggBefore, twoLegAgg, userSide });
}

/** A side with no registered players cannot play: the fixture is awarded 3-0 to the other side (home loses if both are empty). */
function forfeitReport(G, fixture, T) {
  const homeWins = T[0].roster.length > 0 && !T[1].roster.length;
  const emptySide = () => ({ poss: 50, shots: 0, sot: 0, xg: 0, passes: 0, passPct: 0, tackles: 0, interceptions: 0, fouls: 0, corners: 0, offsides: 0, ppda: 0, fieldTilt: 50, bigChances: 0, yellows: 0, reds: 0, saves: 0, crosses: 0, blocked: 0, highTurnovers: 0, counters: 0, headXg: 0, runXg: 0, setPieceXg: 0 });
  const forfeitTac = { formation: '-', shape: '-', mentality: 4, block: 'mid', press: 3, line: 'standard', passing: 'mixed', tempo: 'normal', width: 'normal', counter: false, label: 'Forfeit', finalLabel: 'Forfeit' };
  const hg = homeWins ? 3 : 0, ag = homeWins ? 0 : 3;
  const winner = (fixture.ko || fixture.firstLegId) ? (homeWins ? T[0].clubId : T[1].clubId) : null;
  return { fixtureId: fixture.id, hg, ag, et: false, pens: null, winner, events: [], stats: { home: emptySide(), away: emptySide() }, ratings: {}, motm: null,
    lineups: { home: { xi: [], subsUsed: [] }, away: { xi: [], subsUsed: [] } }, tacticsUsed: { home: forfeitTac, away: forfeitTac }, analysis: [`${(homeWins ? T[1] : T[0]).name} could not field a team: the match was awarded 3-0.`], injuries: [], cards: [], minutes: {}, fatigue: {}, meta: { goals90: [hg, ag], forfeit: true } };
}

function mkStats() {
  return { poss: 0, secs: 0, shots: 0, sot: 0, goals: 0, xg: 0, psxg: 0, passes: 0, passesOk: 0, tkl: 0, itc: 0, fouls: 0, corners: 0, offsides: 0, big: 0, blocked: 0, onTargetCand: 0, yellows: 0, reds: 0,
    pass01: 0, def01: 0, highWins: 0, z2: 0, crosses: 0, crossOk: 0, through: 0, dribbles: 0, long: 0, bypass: 0, counters: 0, fastShots: 0, fastXg: 0, setShots: 0, setXg: 0, setGoals: 0, pens: 0, saves: 0, def2: 0, injuries: 0,
    xgPh: [0, 0, 0], xgType: {} };
}

// ---------------------------------------------------------------- penalty shootout
function shootout(T, G) {
  const order = t => {
    const xi = t.roster.filter(m => m.on).slice().sort((a, b) => b.p.attrs.penalties - a.p.attrs.penalties);
    const gk = xi.filter(m => m.kind === 'gk'); const rest = xi.filter(m => m.kind !== 'gk'); return [...rest, ...gk];
  };
  const o = [order(T[0]), order(T[1])]; let sc = [0, 0], n = [0, 0]; const gkz = [T[0].gkz || 0, T[1].gkz || 0];
  const kick = t => { const m = o[t][n[t] % o[t].length]; n[t]++; const q = (m.p.attrs.penalties * 0.55 + m.p.attrs.composure * 0.35 + m.p.attrs.finishing * 0.1); return R.next() < clamp(0.76 + 0.006 * (q - 75) - 0.04 * gkz[1 - t], 0.5, 0.93); };
  for (let r = 0; r < 5; r++) {
    for (let t = 0; t < 2; t++) { if (kick(t)) sc[t]++; const left = [4 - r + (t === 0 ? 1 : 0), 4 - r]; const rem0 = 5 - n[0], rem1 = 5 - n[1]; if (sc[0] > sc[1] + rem1 || sc[1] > sc[0] + rem0) return { h: sc[0], a: sc[1] }; }
  }
  let guard = 0;
  while (sc[0] === sc[1] && guard++ < 40) { const a = kick(0), b = kick(1); if (a) sc[0]++; if (b) sc[1]++; }
  if (sc[0] === sc[1]) sc[R.next() < 0.5 ? 0 : 1]++;
  return { h: sc[0], a: sc[1] };
}

// ---------------------------------------------------------------- report
function buildReport(G, fixture, T, st, score, events, x) {
  const total = Math.max(1, st[0].secs + st[1].secs);
  const home = 0, away = 1;
  const mEnd = x.minsEnd;
  // distribute tackles/interceptions/passes to players
  for (let t = 0; t < 2; t++) {
    const D = T[t], s = st[t];
    for (let k = 0; k < s.tkl; k++) { const i = pickW(D.w.def, D.L, D.wt.def); D.roster[D.entR[i]].tkl++; }
    for (let k = 0; k < s.itc; k++) { const i = pickW(D.w.def, D.L, D.wt.def); D.roster[D.entR[i]].itc++; }
  }
  // possession from possession counts weighted by action time: approximate using passes (time-based tracked below)
  const posH = st[0].secs + st[1].secs > 0 ? st[0].secs / (st[0].secs + st[1].secs) : 0.5;
  const ppda = (a, b) => { const d = b.def01 + 0.5 * b.fouls * 0.35; return d > 0 ? +(a.pass01 / d).toFixed(1) : 99; };
  const tilt = st[0].z2 + st[1].z2 > 0 ? st[0].z2 / (st[0].z2 + st[1].z2) : 0.5;
  const mkSide = (i) => {
    const s = st[i], o = st[1 - i];
    const poss = Math.round((i === 0 ? posH : 1 - posH) * 100);
    return { poss, shots: s.shots, sot: s.sot, xg: +s.xg.toFixed(2), passes: Math.round(s.passes), passPct: s.passes ? Math.round(100 * clamp(1 - (o.def01 + o.def2 + 0.9 * (s.crosses - s.crossOk) + 0.5 * (s.long ? s.long * 0.4 : 0)) / s.passes, 0.3, 0.97)) : 0, tackles: s.tkl + s.itc * 0, interceptions: s.itc,
      fouls: s.fouls, corners: s.corners, offsides: s.offsides, ppda: ppda(o, s), fieldTilt: Math.round((i === 0 ? tilt : 1 - tilt) * 100), bigChances: s.big, yellows: s.yellows, reds: s.reds, saves: s.saves, crosses: s.crosses, blocked: s.blocked, highTurnovers: s.highWins, counters: s.counters, headXg: +((s.xgType.head || 0) + (s.xgType.headS || 0)).toFixed(2), runXg: +(s.xgType.run || 0).toFixed(2), setPieceXg: +s.setXg.toFixed(2) };
  };
  const stats = { home: mkSide(0), away: mkSide(1) };
  // ratings
  const ratings = {}, minutes = {}, lineups = { home: { xi: [], subsUsed: [] }, away: { xi: [], subsUsed: [] } }, injuries = [], cards = [];
  const resMargin = score[0] - score[1];
  let motm = null, motmV = -1;
  for (let t = 0; t < 2; t++) {
    const D = T[t], O = T[1 - t], gf = score[t], ga = score[1 - t]; const lu = t === 0 ? lineups.home : lineups.away;
    const teamRes = gf > ga ? 0.30 : gf < ga ? -0.30 : 0;
    const xgd = st[t].xg - st[1 - t].xg;
    for (const m of D.roster) {
      if (m.tIn < 0 && !m.on && m.tOut < 0) continue;
      const tIn = m.tIn < 0 ? 0 : m.tIn; const tOut = m.on ? mEnd : (m.tOut >= 0 ? m.tOut : mEnd);
      const mins = Math.max(m.tIn >= 0 ? 1 : 0, Math.round(tOut - tIn));
      minutes[m.id] = mins;
      if (m.slot >= 0 && m.tIn === 0) lu.xi.push(m.id); else if (m.tIn > 0) lu.subsUsed.push({ off: null, on: m.id, min: Math.round(m.tIn) });
      const kd = m.kind; const att = kd === 'st' || kd === 'wf' || kd === 'am', def = kd === 'cb' || kd === 'fb' || kd === 'wb' || kd === 'dm', gk = kd === 'gk';
      const share = mins / 90;
      let r = 6.42 + teamRes * 0.9 + clamp(xgd * 0.09, -0.25, 0.25) * (att ? 1 : def ? -0.3 : 0.5);
      // goals / assists diminishing
      r += (m.goals > 0 ? 0.85 + (m.goals > 1 ? 0.65 : 0) + (m.goals > 2 ? 0.5 : 0) : 0) + 0.55 * Math.min(m.assists, 3);
      r += 0.10 * Math.min(m.kp, 5) + 0.05 * (m.sot - m.goals) + 0.04 * m.shots * (att ? 0.5 : 1) - 0.03 * Math.max(0, m.shots - m.sot) * (att ? 0.6 : 1);
      r += 0.045 * (m.tkl + m.itc) * (def ? 0.8 : 1);
      if (gk) r += 0.13 * m.saves + (ga === 0 ? 0.45 : 0) - 0.15 * Math.max(0, ga - 1);
      else if (def) r += (ga === 0 ? 0.35 : 0) - 0.11 * ga * Math.min(1, share);
      else if (kd === 'cm') r += (ga === 0 ? 0.12 : 0) - 0.05 * ga;
      r -= 0.28 * m.yc + 1.6 * (m.rc ? 1 : 0) + 1.0 * m.og + 0.75 * m.pm + 0.6 * m.pensCon;
      r += R.normal(0, 0.33) + (m.p.form || 0) * 0.04;
      if (mins < 30) r = 6.1 + (r - 6.1) * 0.45;
      if (mins === 0) continue;
      r = clamp(Math.round(r * 10) / 10, 4.0, 10.0);
      ratings[m.id] = r;
      const mv = r + (m.goals ? 0.3 : 0) + (mins >= 60 ? 0.05 : 0) + gf * 0 + (t === (gf > ga ? t : -1) ? 0.15 : 0);
      if (mins >= 30 && mv > motmV) { motmV = mv; motm = m.id; }
      if (m.inj && m.injury) injuries.push({ playerId: m.id, type: m.injury.type, days: m.injury.days });
      if (m.yc || m.rc) cards.push({ playerId: m.id, club: D.clubId, yellow: m.yc, red: m.rc });
    }
  }
  // subs used with who went off
  for (const e of events) if (e.type === 'sub') { const lu = e.club === T[0].clubId ? lineups.home : lineups.away; const s = lu.subsUsed.find(u => u.on === e.player && u.off == null); if (s) s.off = e.off; }
  // late injuries not tied to subs (non-sub injuries after play) were added above via inj flag.
  const fatigue = {};
  for (const D of T) for (const m of D.roster) if (minutes[m.id] != null) fatigue[m.id] = { mins: minutes[m.id], e: +m.e.toFixed(2) };
  const tacticsUsed = { home: summarize(T[0]), away: summarize(T[1]) };
  const report = {
    fixtureId: fixture.id, hg: score[0], ag: score[1], et: x.et, pens: x.pens, winner: x.winner, events: events.sort((a, b) => a.min - b.min), stats, ratings, motm, lineups, tacticsUsed,
    analysis: [], injuries, cards, minutes, fatigue, meta: { goals90: x.fin90 },
  };
  report.analysis = analyse(G, fixture, T, st, report, x);
  if (globalThis.__matchHook) globalThis.__matchHook(fixture, report, T); // test/calibration hook
  return report;
}
function summarize(t) {
  const ip = t.base.ip, oop = t.base.oop;
  return { formation: t.base.formation, shape: shapeLabel(t.base), mentality: ip.mentality, block: oop.block, press: oop.press, line: oop.line, passing: ip.passing, tempo: ip.tempo, width: ip.width, counter: ip.counter,
    label: describeTactic(t.base), finalLabel: describeTactic(t.tac) };
}

// ---------------------------------------------------------------- analysis (why the result happened)
function analyse(G, fixture, T, st, rep, x) {
  const out = []; const nm = i => T[i].name;
  const H = rep.stats.home, Aw = rep.stats.away; const S = [H, Aw];
  const goals = [rep.hg, rep.ag];
  const push = (score, text) => out.push({ score, text });
  for (let i = 0; i < 2; i++) {
    const me = S[i], op = S[1 - i], mt = T[i], ot = T[1 - i], ms = st[i], os = st[1 - i];
    // possession dominance neutralised by a deep block
    if (me.poss >= 57 && ot.base.oop.block === 'low' && me.xg < 1.35) push(8 + (me.poss - 57) / 4, `${nm(1 - i)}'s low block held: ${nm(i)} had ${me.poss}% possession but only ${me.xg.toFixed(1)} xG from ${me.shots} shots.`);
    else if (me.poss >= 58 && me.xg > op.xg + 0.6) push(5, `${nm(i)} controlled the game with ${me.poss}% possession and created ${me.xg.toFixed(1)} xG against ${op.xg.toFixed(1)}.`);
    // counter-attacking threat
    if (ms.fastXg >= 0.9 && (mt.base.ip.counter || me.poss < 47)) push(7 + ms.fastXg, `${nm(i)} were dangerous on the break: ${ms.fastShots} shots from fast transitions worth ${ms.fastXg.toFixed(1)} xG, from just ${me.poss}% possession.`);
    // high line exposed
    if (ot.P0 && ot.P0.line >= 0.62 && ms.xgType.run >= 0.7 && ms.big >= 2) push(8 + ms.big, `${nm(1 - i)}'s high line was exposed by pace: ${nm(i)} created ${ms.big} big chances with runs in behind.`);
    // pressing success
    if (ms.highWins >= 7) push(6 + ms.highWins / 3, `${nm(i)}'s press won the ball high ${ms.highWins} times (PPDA ${me.ppda}), forcing errors in ${nm(1 - i)}'s build-up.`);
    if (ot.P0 && ot.P0.pressLvl >= 0.75 && ms.bypass >= 4) push(6, `${nm(i)} bypassed the ${nm(1 - i)} press ${ms.bypass} times, finding space behind their midfield.`);
    // aerial
    if ((ms.xgType.head || 0) + (ms.xgType.headS || 0) >= 1.0 && ms.crosses >= 12) push(6 + (ms.xgType.head || 0), `${nm(i)}'s ${ms.crosses} crosses found their aerial edge: ${((ms.xgType.head || 0) + (ms.xgType.headS || 0)).toFixed(1)} xG came from headers.`);
    if (ms.crosses >= 22 && ms.xgType.head < 0.8) push(5, `${nm(i)} swung in ${ms.crosses} crosses but ${nm(1 - i)}'s aerial defence dealt with them (${((ms.xgType.head || 0)).toFixed(1)} xG from open-play headers).`);
    // set pieces
    if (ms.setGoals >= 1 && ms.setXg >= 0.2) push(6, `${nm(i)} made the most of ${ms.corners} corners, scoring ${ms.setGoals} from set pieces.`);
    // finishing vs xG
    if (goals[i] - me.xg >= 1.3) push(6 + (goals[i] - me.xg), `${nm(i)} were clinical: ${goals[i]} goals from ${me.xg.toFixed(1)} xG.`);
    if (me.xg - goals[i] >= 1.6 && me.shots >= 8) push(6 + (me.xg - goals[i]), `${nm(i)} were wasteful: ${me.xg.toFixed(1)} xG but only ${goals[i]} goal${goals[i] === 1 ? '' : 's'}.`);
    // goalkeeper
    const prevented = os.psxg - goals[1 - i];
    if (os.sot >= 5 && prevented >= 0.9) push(6 + prevented, `${nm(i)}'s goalkeeper was outstanding, saving ${os.sot - goals[1 - i]} of ${os.sot} efforts (about ${prevented.toFixed(1)} goals better than expected).`);
    // red card
    if (me.reds > 0) { const e = rep.events.find(e => e.type === 'red' && e.club === T[i].clubId); push(9, `${nm(i)} were reduced to ten men on ${e ? e.label : '?'}' and ${goals[1 - i] > goals[i] ? 'it proved costly' : 'held on well'}.`); }
    // fatigue
    const lateXg = os.xgPh[1] + os.xgPh[2] - (os.xgPh[0] * 0.5);
    if (mt.P0 && mt.P0.pressLvl >= 0.75 && ms.xgPh[0] > 0 && os.xgPh[1] >= 0.9 && me.poss > 50 && mt.avgE < 0.7) push(5, `${nm(i)}'s high-intensity approach cost them: they tired in the second half and ${nm(1 - i)} created ${os.xgPh[1].toFixed(1)} xG after the break.`);
  }
  // result vs expectation
  if (x.et) push(9, x.pens ? `Level after extra time, ${x.winner === T[0].clubId ? nm(0) : nm(1)} won the shootout ${Math.max(x.pens.h, x.pens.a)}-${Math.min(x.pens.h, x.pens.a)}.` : 'The tie was settled in extra time.');
  const dxg = H.xg - Aw.xg;
  if ((rep.hg - rep.ag) * dxg < 0 && Math.abs(dxg) >= 0.9) push(7, `${rep.hg > rep.ag ? nm(0) : rep.ag > rep.hg ? nm(1) : 'Neither side'} won against the run of play (xG ${H.xg.toFixed(1)} - ${Aw.xg.toFixed(1)}).`);
  if (rep.hg === rep.ag && Math.abs(dxg) < 0.5) push(3, `An even contest: ${H.xg.toFixed(1)} to ${Aw.xg.toFixed(1)} on xG and a fair share of the ball.`);
  if (Math.abs(H.fieldTilt - 50) >= 20) push(3 + Math.abs(H.fieldTilt - 50) / 10, `${H.fieldTilt > 50 ? nm(0) : nm(1)} lived in the final third (field tilt ${Math.max(H.fieldTilt, 100 - H.fieldTilt)}%).`);
  out.sort((a, b) => b.score - a.score);
  const res = []; const seen = new Set();
  for (const o of out) { if (res.length >= 5) break; if (!seen.has(o.text)) { seen.add(o.text); res.push(o.text); } }
  while (res.length < 3) {
    const fb = [`${nm(0)} ${H.shots}-${Aw.shots} on shots (${H.sot}-${Aw.sot} on target) with xG of ${H.xg.toFixed(1)} against ${Aw.xg.toFixed(1)}.`,
      `${nm(0)} set up in ${rep.tacticsUsed.home.label.toLowerCase()}; ${nm(1)} in ${rep.tacticsUsed.away.label.toLowerCase()}.`, `Possession finished ${H.poss}-${Aw.poss} with ${H.passes} and ${Aw.passes} passes.`];
    for (const f of fb) if (res.length < 3 && !seen.has(f)) { seen.add(f); res.push(f); }
  }
  return res;
}

// ---------------------------------------------------------------- applying a report to the world
/** Apply a match report to players/clubs: minutes, appearances, goals, cards/bans, injuries, fitness, season stats, clean sheets. */
export function applyReport(G, fixture, report) {
  if (!report) return;
  const group = compGroup(G, fixture); const thr = group && group.startsWith('league') ? 5 : group === 'europe' ? 3 : 3;
  const sides = [{ id: fixture.home, lu: report.lineups.home, gc: report.ag }, { id: fixture.away, lu: report.lineups.away, gc: report.hg }];
  const played = new Set(Object.keys(report.minutes).map(Number));
  const evBy = { goal: {}, assist: {}, yellow: {}, red: {} };
  for (const e of report.events) {
    if (e.type === 'goal' || e.type === 'pen_goal') { evBy.goal[e.player] = (evBy.goal[e.player] || 0) + 1; if (e.assist != null) evBy.assist[e.assist] = (evBy.assist[e.assist] || 0) + 1; }
    else if (e.type === 'yellow') evBy.yellow[e.player] = (evBy.yellow[e.player] || 0) + 1;
    else if (e.type === 'red') evBy.red[e.player] = (evBy.red[e.player] || 0) + 1;
  }
  const secondYellow = new Set(report.events.filter(e => e.type === 'red' && e.second).map(e => e.player));
  const xiAll = new Set([...report.lineups.home.xi, ...report.lineups.away.xi]);
  for (const sd of sides) {
    const club = G.clubs[sd.id]; if (!club) continue;
    for (const pid of club.playerIds) {
      const p = G.players[pid]; if (!p) continue;
      const mins = report.minutes[pid];
      if (mins == null) { // did not play: serve a ban if one was pending
        if (group && p.bans?.[group] > 0) p.bans[group]--;
        continue;
      }
      const s = p.season; s.apps++; if (xiAll.has(pid)) s.starts++; s.mins += mins;
      s.goals += evBy.goal[pid] || 0; s.assists += evBy.assist[pid] || 0;
      if (sd.gc === 0 && mins >= 60 && (p.pos === 'GK' || ['CB', 'LB', 'RB', 'LWB', 'RWB', 'CDM'].includes(p.pos))) s.cs++;
      const yc = evBy.yellow[pid] || 0, rc = evBy.red[pid] || 0;
      s.yc += yc; s.rc += rc;
      if (group) {
        p.bans = p.bans || {}; p.yellows = p.yellows || {};
        if (yc && !(secondYellow.has(pid))) { p.yellows[group] = (p.yellows[group] || 0) + yc; if (p.yellows[group] >= thr) { p.yellows[group] = 0; p.bans[group] = (p.bans[group] || 0) + 1; } }
        if (rc) p.bans[group] = (p.bans[group] || 0) + (secondYellow.has(pid) ? 1 : 3);
      }
      const rt = report.ratings[pid]; if (rt != null) { s.ratingSum += rt; p.ratings.push(rt); if (p.ratings.length > 6) p.ratings.shift(); }
      if (report.motm === pid) s.motm++;
      const f = report.fatigue?.[pid];
      const drop = f ? mins / 90 * (20 + 16 * (1 - Math.min(1, f.e + 0.12))) : mins / 90 * 22;
      p.fitness = clamp((p.fitness ?? 100) - drop, 20, 100);
    }
  }
  for (const inj of report.injuries || []) {
    const p = G.players[inj.playerId]; if (!p) continue;
    p.injury = { type: inj.type, until: addDays(fixture.date || G.date, inj.days) };
    p.fitness = Math.min(p.fitness ?? 100, 75);
  }
}
