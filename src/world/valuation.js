// Market value, wage demands and asking prices.
import { ovr, age as ageOf } from '../engine/ratings.js';
import { clamp } from '../core/util.js';
import { yearsLeft, ageFast } from './market_util.js';

// Anchor points (rating -> euros) for a prime-age outfield player at a top-league club; log-interpolated.
const VAL = [[30, 2e3], [40, 8e3], [45, 2e4], [50, 5e4], [55, 1.2e5], [60, 3.2e5], [65, 8.5e5], [70, 3e6], [75, 1.0e7], [80, 3.0e7], [85, 6.5e7], [88, 1.1e8], [91, 1.65e8], [95, 3.2e8], [99, 5e8]];
const WAGE = [[30, 300], [40, 500], [45, 800], [50, 1400], [55, 2800], [60, 6000], [65, 13000], [70, 27000], [75, 52000], [80, 100000], [85, 200000], [88, 280000], [91, 360000], [95, 520000], [99, 800000]];

function interp(T, r) {
  if (r <= T[0][0]) return T[0][1];
  for (let i = 1; i < T.length; i++) {
    if (r <= T[i][0]) { const [a, va] = T[i - 1], [b, vb] = T[i]; return va * Math.pow(vb / va, (r - a) / (b - a)); }
  }
  return T[T.length - 1][1];
}

const POT_W = { 15: .5, 16: .5, 17: .5, 18: .5, 19: .5, 20: .42, 21: .34, 22: .26, 23: .18, 24: .11, 25: .05 };
const POS_M = { ST: 1.12, LW: 1.08, RW: 1.08, CAM: 1.05, CM: 1.0, LM: 1.0, RM: 1.0, CDM: .97, CB: .98, LB: .92, RB: .92, LWB: .92, RWB: .92, GK: .65 };

/** Effective rating blending current ability and potential by age. */
export function effRating(o, pot, a, wScale = 1) {
  const w = (a <= 15 ? .5 : a >= 26 ? 0 : POT_W[a]) * wScale;
  const gap = Math.max(0, pot - o), g = Math.min(gap, 10) + 0.3 * Math.max(0, gap - 10);
  return o + g * w * (1 - Math.min(0.5, Math.max(0, (o - 80) / 40)));
}
/** Age multiplier on value (GKs age later). */
export function ageMult(a, pos) {
  if (pos === 'GK' && a >= 30) a -= 3;
  if (a <= 29) return 1;
  const t = { 30: .9, 31: .75, 32: .58, 33: .42, 34: .28, 35: .18, 36: .12, 37: .09 };
  return t[a] ?? .07;
}
function contractMult(yl) {
  if (yl >= 3) return 1;
  if (yl >= 2) return .96 + (yl - 2) * .04;
  if (yl >= 1) return .85 + (yl - 1) * .11;
  if (yl >= .5) return .62 + (yl - .5) * .46;
  return .3 + Math.max(0, yl) * .64;
}
function niceRound(v) {
  if (v < 1e5) return Math.max(1000, Math.round(v / 1000) * 1000);
  if (v < 1e6) return Math.round(v / 1e4) * 1e4;
  if (v < 1e7) return Math.round(v / 1e5) * 1e5;
  return Math.round(v / 5e5) * 5e5;
}
function prestigeOf(G, p) {
  const cid = p.loan ? p.loan.fromClubId : p.clubId;
  const c = cid != null ? G.clubs[cid] : null;
  if (!c) return { lp: 40, club: null };
  const L = G.leagues[c.leagueId];
  return { lp: 0.5 * (L ? L.reputation : 40) + 0.5 * c.prestige, club: c };
}

/** Realistic market value in euros. */
export function marketValue(G, p) {
  const o = ovr(p), a = ageFast(p.born, G.date);
  const eff = effRating(o, p.pot || o, a);
  const { lp } = prestigeOf(G, p);
  const leagueM = Math.min(1.08, 0.62 + 0.4 * (lp / 90));
  let v = interp(VAL, eff) * (POS_M[p.pos] || 1) * ageMult(a, p.pos) * contractMult(p.clubId == null ? 0 : yearsLeft(p, G.date)) * leagueM;
  v *= 1 + clamp(p.form || 0, -3, 3) * 0.015;
  if (p.injury) v *= 0.97;
  return niceRound(Math.min(v, 4.5e8));
}

/** Recompute cached p.value for every player (called Mondays). */
export function weekly(G) {
  for (const id in G.players) { const p = G.players[id]; p.value = marketValue(G, p); }
  return true;
}

/** Club wage multiplier (calibrated in contracts.initContracts; prestige-based fallback). */
export function clubWageScale(club) {
  if (!club) return 0.8;
  return club.wageScale ?? clamp(0.75 + 0.45 * Math.pow(Math.max(0, club.prestige - 45) / 55, 1.1), 0.75, 1.2);
}
/** Base weekly wage (ENG1 average club) for a player, no club adjustments. */
export function baseWage(p, a, o = ovr(p)) {
  const eff = effRating(o, p.pot || o, a, 0.5);
  let w = interp(WAGE, eff);
  if (a >= 35) w *= .7; else if (a >= 33) w *= .85;
  return w * (POS_M[p.pos] >= 1.05 ? 1.03 : p.pos === 'GK' ? 0.8 : 1);
}
/** Weekly wage a player would demand at a club. */
export function wageDemand(G, p, club) {
  club = club || G.clubs[p.clubId];
  const L = club ? G.leagues[club.leagueId] : null;
  const a = ageFast(p.born, G.date);
  let w = baseWage(p, a) * (L ? L.wageFactor : 0.3) * clubWageScale(club);
  const min = 400 + (L ? 2600 * L.wageFactor : 300);
  return Math.max(Math.round(min / 50) * 50, Math.round(w / 50) * 50);
}

/** Squad-rank info of a player at his club: {rank (0 = best), ovrs} */
function squadRank(G, p, o) {
  const c = G.clubs[p.clubId]; if (!c) return 99;
  let better = 0;
  for (const id of c.playerIds) { const q = G.players[id]; if (q && q !== p && ovr(q) > o) better++; }
  return better;
}

/** Fee the selling club demands (opts.buyerClubId optional). */
export function askingPrice(G, p, opts = {}) {
  const v = p.value > 0 ? p.value : marketValue(G, p);
  const c = G.clubs[p.loan ? p.loan.fromClubId : p.clubId];
  if (!c) return 0; // free agent
  let m = 1.0;
  const o = ovr(p);
  const rank = opts.rank != null ? opts.rank : squadRank(G, p, o);
  if (rank < 3) m *= 1.2; else if (rank < 11) m *= 1.08;
  const yl = yearsLeft(p, G.date);
  if (yl >= 4) m *= 1.08; else if (yl < 1) m *= 0.85;
  m *= 0.94 + 0.12 * (c.prestige / 100); // rich clubs drive a harder bargain
  if (p.listed) m *= 0.85;
  if (p.unhappy) m *= 0.8;
  if (rank >= 14 && (p.season?.mins || 0) < 300 && ageFast(p.born, G.date) >= 21) m *= 0.85; // not getting minutes
  if (p.contract?.releaseClause && opts.useClause) return p.contract.releaseClause;
  return niceRound(v * m);
}
