// Player development: form, sharpness, monthly growth/decline, injuries, retirement.
import { R, hash01 } from '../core/rng.js';
import { diffDays, addDays, seasonOf, age as ageOn } from '../core/date.js';
import { clamp } from '../core/util.js';
import { ovr, formulaOvr, POSITIONS, ATTR_KEYS } from '../engine/ratings.js';
import { pushMsg, removeFromClub } from './market_util.js';
import * as TR from './training.js';

// attribute importance per position, derived from the shared rating formula (linear)
const PW = {};
for (const pos of POSITIONS) { PW[pos] = {}; for (const a of ATTR_KEYS) { const w = formulaOvr({ [a]: 1 }, pos); if (w > 0) PW[pos][a] = w; } }
const PHYS = { acceleration: 3, sprintSpeed: 3, agility: 2, stamina: 2, balance: 1, jumping: 1.5, strength: 0.7 };
const GROW = { strength: 1.3, stamina: 1.2, jumping: 1.1, aggression: 1.1, reactions: 1.3, composure: 1.3, vision: 1.3, positioning: 1.3, interceptions: 1.3, defensiveAwareness: 1.3, acceleration: 0.5, sprintSpeed: 0.5, agility: 0.7 };
const GK_DEC = { gkReflexes: 1.6, gkDiving: 1.4, gkHandling: 0.9, gkPositioning: 0.7, gkKicking: 0.4, reactions: 1.2 };

/** Add (delta>0) or remove (delta<0) rating points on a player by nudging position-relevant attributes. */
export function adjustOvr(p, delta, kind = 'auto') {
  if (!delta) return;
  const w = PW[p.pos]; const keys = Object.keys(w);
  const up = delta > 0; const start = ovr(p); const target = start + delta;
  const pref = k => (up ? (GROW[k] || 1) : (p.pos === 'GK' ? (GK_DEC[k] || 0.2) : (PHYS[k] || 0.4)));
  for (let i = 0; i < 40; i++) {
    const k = R.weighted(keys, kk => (up ? (p.attrs[kk] < 99 ? 1 : 0) : (p.attrs[kk] > 1 ? 1 : 0)) * w[kk] * pref(kk));
    const step = R.chance(0.3) ? 2 : 1;
    p.attrs[k] = clamp(p.attrs[k] + (up ? step : -step), 1, 99);
    const o = ovr(p);
    if (up ? o >= target : o <= target) break;
  }
}

/** Expected annual rating change from age alone (decline). */
function declineFor(a, pos) {
  if (pos === 'GK') a -= 3;
  if (a <= 28) return 0;
  const t = { 29: -0.08, 30: -0.45, 31: -0.75, 32: -1.2, 33: -1.7, 34: -2.4, 35: -3.0 };
  return t[a] ?? -3.5;
}
const GF = { 15: .36, 16: .36, 17: .36, 18: .34, 19: .32, 20: .3, 21: .28, 22: .26, 23: .25, 24: .24, 25: .24, 26: .24 };

/** After a match: update recent ratings, form, sharpness, monthly counters. */
export function afterMatch(G, report, fixture) {
  if (!report || !report.minutes) return;
  const date = fixture?.date || G.date;
  for (const id in report.minutes) {
    const mins = report.minutes[id]; if (!(mins > 0)) continue;
    const p = G.players[id]; if (!p) continue;
    p.sharpness = Math.min(100, (p.sharpness ?? 70) + 3 + (mins / 90) * 6);
    p.lastApp = date; p.mm = (p.mm || 0) + mins;
    const r = report.ratings?.[id];
    if (r != null && mins >= 15) {
      p.ratings.push(Math.round(r * 10) / 10); if (p.ratings.length > 6) p.ratings.shift();
      p.rsum = (p.rsum || 0) + r; p.rn = (p.rn || 0) + 1;
      let s = 0; for (const x of p.ratings) s += x;
      const avg = s / p.ratings.length;
      p.form = Math.round(clamp((avg - 6.7) * 2.2 * Math.min(1, p.ratings.length / 3), -3, 3) * 10) / 10;
    }
  }
}

/** Daily: injuries heal, fitness recovers. */
export function daily(G) {
  const d = G.date;
  for (const id in G.players) {
    const p = G.players[id];
    if (p.injury) {
      if (!p.injury.len) p.injury.len = Math.max(1, diffDays(d, p.injury.until));
      if (d >= p.injury.until) {
        if (p.injury.len >= 60 && R.chance(0.35)) {
          const k = R.pick(['acceleration', 'sprintSpeed', 'stamina', 'agility']); p.attrs[k] = Math.max(1, p.attrs[k] - R.int(1, 2));
        }
        p.injury = null; p.fitness = Math.min(p.fitness, 75); p.sharpness = Math.max(30, (p.sharpness ?? 60) - 15);
      } else if (p.fitness < 100) p.fitness = Math.min(100, p.fitness + 1);
    } else if (p.fitness < 100) p.fitness = Math.min(100, p.fitness + 1 + 0.12 * (100 - p.fitness)); // slow recovery: ~89% after 4 days off a full match, ~95% after a week
  }
  return true;
}

/** Weekly: sharpness fades without games, form regresses for players who did not play. */
export function weekly(G) {
  const d = G.date;
  for (const id in G.players) {
    const p = G.players[id];
    const idle = !p.lastApp || diffDays(p.lastApp, d) > 7;
    if (idle) {
      p.sharpness = Math.max(25, (p.sharpness ?? 60) - (p.clubId == null ? 4 : 2.5));
      if (p.form) p.form = Math.round(p.form * 0.88 * 10) / 10;
    }
  }
  return true;
}

/** Monthly: growth, decline, retirement announcements. */
export function monthly(G) {
  const date = G.date, mo = +date.slice(5, 7);
  const mgrYouth = {}; // clubId -> multiplier
  for (const c of Object.values(G.clubs)) { const m = c.managerId ? G.managers[c.managerId] : null; mgrYouth[c.id] = 0.92 + 0.012 * (m ? m.youth : 10); }
  const offSeason = mo === 6 || mo === 7;
  for (const id in G.players) {
    const p = G.players[id]; const a = ageOn(p.born, date);
    const club = p.clubId != null ? G.clubs[p.clubId] : null;
    const o = ovr(p); const share = offSeason ? 0.7 : clamp((p.mm || 0) / 360, 0, 1.2);
    const avgR = p.rn ? p.rsum / p.rn : 6.8;
    let mv = 0;
    const prestige = club ? club.prestige : 20;
    if (a <= 26 && p.pot > o) {
      const gap = (p.pot - o) * Math.max(0.3, 1 - 0.07 * Math.max(0, o - 80));
      const play = a <= 17 ? 0.7 + 0.3 * Math.min(1, share) : 0.5 + 0.65 * Math.min(1, share);
      const tf = 0.32 + 0.85 * hash01("dev", p.id); // personal development trajectory (late bloomers / stallers)
      const mult = tf * play * (1 + clamp((avgR - 6.8) * 0.15, -0.15, 0.2)) * (0.88 + 0.24 * prestige / 100) * (club ? mgrYouth[club.id] : 0.9);
      mv = gap * (GF[a] ?? 0.3) * mult / 12 * 1.12 * (1.05 + 0.1 * clamp((p.pot - 72) / 14, 0, 1)) + R.normal(0, 0.06 * Math.sqrt(gap));
      if (p.training) mv *= 1 - TR.growthShare(G, p, mv); // focused training replaces part of the normal growth (no free doubling)
    } else if (a >= 29) {
      const dec = declineFor(a, p.pos);
      mv = dec / 12 * (1.1 - 0.2 * prestige / 100) * (1 - 0.15 * (share - 0.5)) * (p.training ? 0.92 : 1) + R.normal(0, 0.05);
    } else if (a >= 27 && a <= 28 && p.pot > o) {   // late prime: small continued gains for players with headroom
      mv = (p.pot - o) * 0.03 * (0.5 + share * 0.5) / 12 * 1.2 + R.normal(0, 0.05);
    } else mv = R.normal(0, 0.04);
    p.dv = (p.dv || 0) + mv;
    if (p.dv >= 1) { const n = Math.floor(p.dv); p.dv -= n; adjustOvr(p, Math.min(n, Math.max(0, p.pot - o + 1))); }
    else if (p.dv <= -1) { const n = Math.ceil(p.dv); p.dv -= n; adjustOvr(p, n); }
    if (p.pot < o) p.pot = o;
    p.mm = 0; p.rsum = 0; p.rn = 0;
    // retirement announcements in April
    if (mo === 4 && !p.retiring && a >= (p.pos === 'GK' ? 36 : 34) && p.clubId !== undefined) {
      const aa = p.pos === 'GK' ? a - 2 : a;
      const base = aa >= 40 ? 1 : { 34: .08, 35: .18, 36: .32, 37: .5, 38: .7, 39: .85 }[aa] ?? 1;
      const q = o >= 82 ? 0.5 : o >= 75 ? 0.8 : o < 55 ? 2.2 : o < 65 ? 1.6 : 1;
      if (R.chance(Math.min(1, base * q))) {
        p.retiring = true;
        if (p.clubId != null && p.clubId === G.userClubId) pushMsg(G, { type: 'retirement', title: `${p.name} to retire`, body: `${p.name} has announced he will retire at the end of the season.` });
      }
    }
  }
  return true;
}

/** Season end: archive stats, revise potential, remove retirees, prune free agents. Returns {retired:[ids]}. */
export function seasonEnd(G) {
  const retired = [];
  for (const id of Object.keys(G.players)) {
    const p = G.players[id]; const a = ageOn(p.born, G.date); const s = p.season;
    if (s && s.apps > 0) {
      p.career.push({ season: seasonOf(addDays(G.date, -1)), clubId: p.loan ? p.loan.fromClubId : p.clubId, apps: s.apps, goals: s.goals, assists: s.assists, avgRating: Math.round(s.ratingSum / Math.max(1, s.apps) * 100) / 100 });
      if (p.career.length > 25) p.career.shift();
    }
    // potential revision (season stats may already have been archived by season.js: fall back to the career entry)
    const o = ovr(p);
    const fin = seasonOf(addDays(G.date, -1));
    const ce = p.career[p.career.length - 1];
    const st = s && s.apps > 0 ? { apps: s.apps, mins: s.mins, avg: s.ratingSum / s.apps } : (ce && ce.season === fin ? { apps: ce.apps, mins: ce.apps * 72, avg: ce.avgRating } : { apps: 0, mins: 0, avg: 6.5 });
    if (a <= 23) {
      if (st.mins >= 1500 && st.avg >= 7.2) p.pot = Math.min(97, p.pot + R.int(0, 3));
      else if (st.mins >= 900 && st.avg >= 6.9) p.pot = Math.min(97, p.pot + R.int(0, 1));
    }
    if (a >= 25) p.pot = Math.max(o, Math.round(o + (p.pot - o) * 0.6));
    if (p.pot < o) p.pot = o;
    if (s) { p.season = { apps: 0, starts: 0, mins: 0, goals: 0, assists: 0, cs: 0, yc: 0, rc: 0, ratingSum: 0, motm: 0 }; }
    p.ratings = p.ratings.slice(-3);
    if (p.retiring || a >= 41 || (p.pos === 'GK' ? a >= 43 : false)) retired.push(p.id);
  }
  // free-agent pool: older / weak unsigned players retire
  const fas = Object.values(G.players).filter(p => p.clubId == null && !retired.includes(p.id));
  fas.sort((x, y) => (ovr(y) + Math.max(0, y.pot - ovr(y)) * 0.5) - (ovr(x) + Math.max(0, x.pot - ovr(x)) * 0.5));
  fas.forEach((p, i) => { const a = ageOn(p.born, G.date); if (i >= 450 || a >= 37 || (i >= 150 && ovr(p) < 52)) retired.push(p.id); });
  for (const id of retired) {
    const p = G.players[id]; if (!p) continue;
    if (p.clubId != null && p.clubId === G.userClubId && p.retiring) pushMsg(G, { type: 'retirement', title: `${p.name} has retired`, body: `${p.name} hung up his boots after ${p.career.length} seasons on record.` });
    if (p.loan) { const par = G.clubs[p.loan.fromClubId]; if (par?.loanedOut) par.loanedOut = par.loanedOut.filter(x => x !== id); }
    removeFromClub(G, p);
    delete G.players[id];
  }
  const alive = i => !!G.players[i];
  G.market.shortlist = G.market.shortlist.filter(alive); G.market.listed = G.market.listed.filter(alive);
  if (G.market.loanList) G.market.loanList = G.market.loanList.filter(alive);
  if (G.market.retrain) G.market.retrain = G.market.retrain.filter(alive);
  G.market.offers = G.market.offers.filter(o => alive(o.playerId) && !['completed', 'rejected_club', 'rejected_player', 'withdrawn', 'expired', 'failed'].includes(o.status));
  return { retired };
}

/** Kept for compatibility with older callers. */
export function initPotential() { return null; }
