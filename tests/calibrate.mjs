// Calibration harness for the match engine. Usage: node tests/calibrate.mjs [matches=3000] [seasons=1]
import { R } from '../src/core/rng.js';
import { loadG, clubByName } from './_load.mjs';
import * as M from '../src/engine/match.js';
import * as AI from '../src/engine/ai_tactics.js';
import * as T from '../src/engine/tactics.js';

const LEAGUES = ['ENG1', 'ESP1', 'GER1', 'ITA1', 'FRA1'];
let fid = 1;
const mkFix = (G, h, a, extra = {}) => ({ id: fid++, date: G.date, home: h, away: a, compId: 'cal', ...extra });

/** Simulate random same-league matches; returns aggregate numbers. */
export function randomMatches(G, n, { leagues = LEAGUES, cb = null } = {}) {
  const A = { n: 0, hg: 0, ag: 0, hw: 0, d: 0, aw: 0, shots: 0, sot: 0, xg: 0, z0: 0, reds: 0, pens: 0, fouls: 0, yc: 0, corners: 0, off: 0, passes: 0, passOk: 0, poss: 0, inj: 0, tkl: 0, big: 0, ppda: 0, ratings: 0, rn: 0, ms: 0, goals: 0, own: 0, subs: 0, hxg: 0, axg: 0 };
  const t0 = process.hrtime.bigint();
  for (let i = 0; i < n; i++) {
    const L = G.leagues[R.pick(leagues)]; const ids = L.clubIds;
    let h = R.pick(ids), a = R.pick(ids); while (a === h) a = R.pick(ids);
    const f = mkFix(G, h, a);
    const th = AI.chooseMatchTactic(G, h, f), ta = AI.chooseMatchTactic(G, a, f);
    const rep = M.simulate(G, f, th, ta, {});
    A.n++; A.hg += rep.hg; A.ag += rep.ag; if (rep.hg > rep.ag) A.hw++; else if (rep.hg < rep.ag) A.aw++; else A.d++; if (!rep.hg && !rep.ag) A.z0++;
    for (const s of [rep.stats.home, rep.stats.away]) { A.shots += s.shots; A.sot += s.sot; A.xg += s.xg; A.reds += s.reds; A.fouls += s.fouls; A.yc += s.yellows; A.corners += s.corners; A.off += s.offsides; A.passes += s.passes; A.passOk += s.passes * s.passPct / 100; A.tkl += s.tackles + s.interceptions; A.big += s.bigChances; A.ppda += s.ppda; }
    A.hxg += rep.stats.home.xg; A.axg += rep.stats.away.xg;
    A.pens += rep.events.filter(e => e.type === 'pen_goal' || e.type === 'miss_pen').length; A.inj += rep.injuries.length; A.own += rep.events.filter(e => e.type === 'own_goal').length; A.subs += rep.events.filter(e => e.type === 'sub').length;
    for (const r of Object.values(rep.ratings)) { A.ratings += r; A.rn++; }
    if (cb) cb(rep, f, th, ta);
  }
  A.ms = Number(process.hrtime.bigint() - t0) / 1e6 / n;
  return A;
}
export function summary(A) {
  const n = A.n, tm = 2 * n, r = (x, d = 2) => +x.toFixed(d);
  return { matches: n, goalsPerGame: r((A.hg + A.ag) / n), homeGoals: r(A.hg / n), awayGoals: r(A.ag / n), homeWin: r(100 * A.hw / n, 1), draw: r(100 * A.d / n, 1), awayWin: r(100 * A.aw / n, 1), zeroZero: r(100 * A.z0 / n, 1),
    shotsPerTeam: r(A.shots / tm, 1), sotPerTeam: r(A.sot / tm, 1), xgTotal: r(A.xg / n), xgHome: r(A.hxg / n), xgAway: r(A.axg / n), redsPerGame: r(A.reds / n, 3), pensPerGame: r(A.pens / n, 3), foulsPerTeam: r(A.fouls / tm, 1),
    yellowsPerGame: r(A.yc / n, 2), cornersPerTeam: r(A.corners / tm, 1), offsidesPerTeam: r(A.off / tm, 1), passesPerTeam: r(A.passes / tm, 0), passPct: r(100 * A.passOk / A.passes, 1), bigChancesPerTeam: r(A.big / tm, 2),
    ppda: r(A.ppda / tm, 1), injuriesPerGame: r(A.inj / n, 2), ownGoalsPerGame: r(A.own / n, 3), subsPerGame: r(A.subs / n, 1), avgRating: r(A.ratings / A.rn, 2), msPerMatch: r(A.ms, 2) };
}

/** Play a full double round-robin for a league with AI tactics; returns sorted table. */
export function playSeason(G, leagueId, { applyRep = false } = {}) {
  const L = G.leagues[leagueId]; const tab = {}; for (const id of L.clubIds) tab[id] = { id, name: G.clubs[id].short, p: 0, w: 0, d: 0, l: 0, gf: 0, ga: 0, pts: 0, xgf: 0, xga: 0, power: T.teamStrength(G, id) };
  for (const h of L.clubIds) for (const a of L.clubIds) {
    if (h === a) continue; const f = mkFix(G, h, a);
    const rep = M.simulate(G, f, AI.chooseMatchTactic(G, h, f), AI.chooseMatchTactic(G, a, f), {});
    for (const [id, gf, ga, xf, xa] of [[h, rep.hg, rep.ag, rep.stats.home.xg, rep.stats.away.xg], [a, rep.ag, rep.hg, rep.stats.away.xg, rep.stats.home.xg]]) {
      const t = tab[id]; t.p++; t.gf += gf; t.ga += ga; t.xgf += xf; t.xga += xa; if (gf > ga) { t.w++; t.pts += 3; } else if (gf === ga) { t.d++; t.pts++; } else t.l++;
    }
  }
  return Object.values(tab).sort((a, b) => b.pts - a.pts || (b.gf - b.ga) - (a.gf - a.ga));
}

/** Controlled experiments: same fixture, different tactics. Returns averages of selected report fields. */
export function experiment(G, homeName, awayName, tacH, tacA, n = 600, mutate = null) {
  const h = typeof homeName === 'number' ? G.clubs[homeName] : clubByName(G, homeName), a = typeof awayName === 'number' ? G.clubs[awayName] : clubByName(G, awayName);
  const sum = {};
  const add = (k, v) => { sum[k] = (sum[k] || 0) + v; };
  for (let i = 0; i < n; i++) {
    const f = mkFix(G, h.id, a.id);
    const th = JSON.parse(JSON.stringify(AI.chooseMatchTactic(G, h.id, f))), ta = JSON.parse(JSON.stringify(AI.chooseMatchTactic(G, a.id, f)));
    if (tacH) Object.assign(th.ip, tacH.ip || {}), Object.assign(th.oop, tacH.oop || {});
    if (tacA) Object.assign(ta.ip, tacA.ip || {}), Object.assign(ta.oop, tacA.oop || {});
    if (mutate) mutate(th, ta, G);
    const rep = M.simulate(G, f, th, ta, { userClubId: -1, noAI: true });
    const H = rep.stats.home, A = rep.stats.away;
    add('hg', rep.hg); add('ag', rep.ag); add('hxg', H.xg); add('axg', A.xg); add('hshots', H.shots); add('ashots', A.shots); add('hposs', H.poss); add('hbig', H.bigChances); add('abig', A.bigChances);
    add('hpts', rep.hg > rep.ag ? 3 : rep.hg === rep.ag ? 1 : 0); add('hppda', H.ppda); add('appda', A.ppda); add('hHighTurn', H.highTurnovers); add('aHighTurn', A.highTurnovers);
    add('hHeadXg', H.headXg); add('aHeadXg', A.headXg); add('hRunXg', H.runXg); add('aRunXg', A.runXg); add('hCross', H.crosses); add('aCross', A.crosses); add('hCounters', H.counters); add('aCounters', A.counters);
  }
  const o = {}; for (const k in sum) o[k] = +(sum[k] / n).toFixed(2); return o;
}
const pick = (o, ks) => Object.fromEntries(ks.map(k => [k, o[k]]));
const weakest = (G, leagueId, field, low = true) => G.leagues[leagueId].clubIds.map(id => [id, T.tacticProfile(G, id, G.clubs[id].tactic, { fresh: true })[field]]).sort((a, b) => low ? a[1] - b[1] : b[1] - a[1])[0][0];

if (process.argv[1] && process.argv[1].endsWith('calibrate.mjs')) {
  const n = +(process.argv[2] || 3000), mode = process.argv[3] || 'all';
  const G = loadG(7); R.seed(12345);
  console.log('== aggregate calibration over', n, 'random top-5-league fixtures ==');
  console.log(summary(randomMatches(G, n)));
  if (mode === 'quick') process.exit(0);
  for (const lid of ['ENG1', 'ESP1', 'GER1']) {
    const tab = playSeason(G, lid);
    console.log(`\n== ${lid} season ==  champion ${tab[0].name} ${tab[0].pts}  | bottom ${tab[tab.length - 1].name} ${tab[tab.length - 1].pts}`);
    console.log(tab.map((t, i) => `${i + 1}. ${t.name} ${t.pts} (${t.gf}-${t.ga}) pwr${t.power.toFixed(1)}`).join('\n'));
  }
  console.log('\n== tactical sensitivity (800 sims each; H = home, A = away) ==');
  const N = 800;
  const lowBlock = { ip: { counter: true, passing: 'direct', tempo: 'normal', mentality: 2 }, oop: { block: 'low', line: 'deeper', press: 1, offsideTrap: false } };
  const highLine = { ip: { counter: false, passing: 'short', mentality: 5 }, oop: { block: 'high', line: 'higher', press: 4, offsideTrap: false } };
  const ks = ['hxg', 'axg', 'hbig', 'abig', 'hposs', 'hshots', 'ashots'];
  console.log('1) Hull away at Man City. Hull LOW BLOCK :', pick(experiment(G, 'Manchester City', 'Hull', null, lowBlock, N), ks));
  console.log('   Hull away at Man City. Hull HIGH LINE :', pick(experiment(G, 'Manchester City', 'Hull', null, highLine, N), ks));
  const poor = weakest(G, 'ENG1', 'pressRes'), good = weakest(G, 'ENG1', 'pressRes', false);
  const press5 = { ip: { mentality: 5 }, oop: { block: 'high', line: 'higher', press: 5, counterPress: true } }, press1 = { ip: { mentality: 4 }, oop: { block: 'mid', line: 'normal', press: 1 } };
  const same = { ip: { passing: 'short', buildUp: 'playOut', mentality: 4 }, oop: { block: 'mid', line: 'normal', press: 3 } };
  const fx = clubByName(G, 'Fulham').id;
  console.log(`2) Fulham press vs poor-passing ${G.clubs[poor].short} (press 5):`, pick(experiment(G, fx, poor, press5, same, N), ['hHighTurn', 'hppda', 'hxg', 'axg', 'hbig']));
  console.log(`   same, press 1                        :`, pick(experiment(G, fx, poor, press1, same, N), ['hHighTurn', 'hppda', 'hxg', 'axg', 'hbig']));
  console.log(`   Fulham press 5 vs press-resistant ${G.clubs[good].short}:`, pick(experiment(G, fx, good, press5, same, N), ['hHighTurn', 'hppda', 'hxg', 'axg', 'hbig', 'abig']));
  const hl = { ip: { mentality: 5 }, oop: { block: 'high', line: 'higher', press: 3, offsideTrap: false } }, dp = { ip: { mentality: 4 }, oop: { block: 'low', line: 'deeper', press: 2 } };
  const ctr = { ip: { counter: true, passing: 'direct', mentality: 4 }, oop: { block: 'mid', line: 'normal', press: 2 } };
  const fast = weakest(G, 'ENG1', 'paceA', false);
  console.log(`3) Fulham HIGH LINE vs pacey counter side ${G.clubs[fast].short}:`, pick(experiment(G, fx, fast, hl, ctr, N), ['axg', 'abig', 'aRunXg', 'hxg', 'hposs']));
  console.log(`   Fulham DEEP LINE vs same             :`, pick(experiment(G, fx, fast, dp, ctr, N), ['axg', 'abig', 'aRunXg', 'hxg', 'hposs']));
  const wing = { ip: { width: 'wide', crosses: 'floated', passing: 'mixed', mentality: 5 }, oop: {} }, central = { ip: { width: 'narrow', crosses: 'low', passing: 'short', mentality: 5 }, oop: {} };
  const weakAir = weakest(G, 'ENG1', 'aerD');
  console.log(`4) Fulham wide+floated crosses vs weak-aerial ${G.clubs[weakAir].short}:`, pick(experiment(G, fx, weakAir, wing, same, N), ['hHeadXg', 'hCross', 'hxg']));
  console.log(`   Fulham narrow/short                :`, pick(experiment(G, fx, weakAir, central, same, N), ['hHeadXg', 'hCross', 'hxg']));
  console.log('5) Elite (Man City H) vs minnow (Hull): City with possession/high line vs City cautious:');
  console.log('   possession/high line:', pick(experiment(G, 'Manchester City', 'Hull', { ip: { mentality: 6, passing: 'short' }, oop: { block: 'high', line: 'higher', press: 4 } }, lowBlock, N), ['hxg', 'axg', 'hposs', 'hpts']));
  console.log('   cautious (mentality 2, low block):', pick(experiment(G, 'Manchester City', 'Hull', { ip: { mentality: 2, passing: 'direct' }, oop: { block: 'low', line: 'deeper', press: 1 } }, lowBlock, N), ['hxg', 'axg', 'hposs', 'hpts']));
}
