// Cheap strength-based simulation for hidden leagues (no tactics, no player-level model beyond scorers).
import { R } from '../core/rng.js';
import { clamp } from '../core/util.js';
import { teamStrength } from './tactics.js';
import { posOvr } from './ratings.js';

const SHOOT = { ST: 1, LW: 0.55, RW: 0.55, CAM: 0.5, LM: 0.3, RM: 0.3, CM: 0.2, CDM: 0.08, LB: 0.05, RB: 0.05, LWB: 0.06, RWB: 0.06, CB: 0.05, GK: 0 };
function scorerPool(G, clubId) {
  const c = G.clubs[clubId], out = [];
  for (const id of c.playerIds) {
    const p = G.players[id]; if (!p || (p.injury && p.injury.until > G.date)) continue;
    const w = (SHOOT[p.pos] ?? 0.1) * Math.pow(Math.max(30, posOvr(p, p.pos)) / 70, 3) * (0.4 + 0.6 * (p.fitness ?? 100) / 100);
    if (w > 0) out.push([p.id, w]);
  }
  return out;
}
function pickScorer(pool) {
  if (!pool.length) return null;
  let tot = 0; for (const x of pool) tot += x[1]; let r = R.next() * tot;
  for (const x of pool) { r -= x[1]; if (r <= 0) return x[0]; }
  return pool[pool.length - 1][0];
}
/** Simulate a fixture with a strength-based Poisson model. Returns { hg, ag, et, pens, winner, scorers:[{playerId, clubId, min, assist}] }. */
export function simulate(G, fixture) {
  const hs = teamStrength(G, fixture.home), as = teamStrength(G, fixture.away);
  // real-world upset level: very large gaps count for less, and every team has good and bad days
  let d = clamp(hs - as, -22, 22); if (Math.abs(d) > 7) d = Math.sign(d) * (7 + 0.5 * (Math.abs(d) - 7));
  const dayH = Math.exp(R.normal(0, 0.14)), dayA = Math.exp(R.normal(0, 0.14));
  const neutral = fixture.neutral ? 1 : 0;
  const lh = 1.5 * Math.exp(0.05 * d) * (neutral ? 0.92 : 1) * dayH, la = 1.14 * Math.exp(-0.05 * d) * (neutral ? 1.08 : 1) * dayA;
  let hg = R.poisson(lh), ag = R.poisson(la);
  const scorers = [];
  const hp = scorerPool(G, fixture.home), ap = scorerPool(G, fixture.away);
  const add = (side, n, from, to) => { for (let i = 0; i < n; i++) { const pool = side === 0 ? hp : ap; const pid = pickScorer(pool); if (pid == null) continue; const ap2 = pickScorer(pool); scorers.push({ playerId: pid, clubId: side === 0 ? fixture.home : fixture.away, min: R.int(from, to), assist: ap2 !== pid ? ap2 : null }); } };
  add(0, hg, 1, 90); add(1, ag, 1, 90);
  let et = false, pens = null, winner = null;
  let aggBefore = 0, twoLeg = false;
  if (fixture.firstLegId && G.fixtures[fixture.firstLegId]?.result) { const r1 = G.fixtures[fixture.firstLegId].result; aggBefore = r1.ag - r1.hg; twoLeg = true; }
  const need = !!fixture.ko || twoLeg;
  const level = () => (twoLeg ? hg - ag + aggBefore === 0 : hg === ag);
  if (need && level()) {
    et = true; const eh = R.poisson(lh * 0.33), ea = R.poisson(la * 0.33);
    hg += eh; ag += ea; add(0, eh, 91, 120); add(1, ea, 91, 120);
    if (level()) { const ph = clamp(0.5 + 0.012 * d, 0.35, 0.65); let h = 0, a = 0; for (let i = 0; i < 5; i++) { if (R.chance(0.76 + 0.004 * d)) h++; if (R.chance(0.76 - 0.004 * d)) a++; } while (h === a) { if (R.chance(0.76)) h++; if (R.chance(0.76)) a++; if (h === a && R.chance(0.05)) { if (R.chance(ph)) h++; else a++; } } pens = { h, a }; }
  }
  if (need) { if (pens) winner = pens.h > pens.a ? fixture.home : fixture.away; else { const agg = twoLeg ? hg - ag + aggBefore : hg - ag; winner = agg > 0 ? fixture.home : agg < 0 ? fixture.away : null; } }
  else winner = hg > ag ? fixture.home : ag > hg ? fixture.away : null;
  scorers.sort((a, b) => a.min - b.min);
  return { hg, ag, et, pens, winner, scorers };
}
