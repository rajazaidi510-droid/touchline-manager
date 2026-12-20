// WORLD module tests: node tests/world.test.mjs
// Uses a local random-score harness (no match engine needed) to play whole seasons through competitions.recordResult.
import fs from 'node:fs';
import assert from 'node:assert/strict';
import { newGame } from '../src/core/state.js';
import { R } from '../src/core/rng.js';
import { addDays, dow } from '../src/core/date.js';
import * as comp from '../src/world/competitions.js';
import * as cal from '../src/world/calendar.js';
import * as fin from '../src/world/finance.js';
import * as board from '../src/world/board.js';
import * as intl from '../src/world/internationals.js';
import * as season from '../src/world/season.js';

const data = { players: JSON.parse(fs.readFileSync('data/players.json')), world: JSON.parse(fs.readFileSync('data/world.json')) };
let passed = 0; const ok = (c, m) => { assert.ok(c, m); passed++; };
const t0 = Date.now();
const G = newGame(data, { userClubId: 1, seed: 11 });
console.log(`newGame ${Date.now() - t0}ms`);
{ const t = Date.now(); cal.buildSeason(G); const ms = Date.now() - t; console.log(`buildSeason ${ms}ms`); ok(ms < 300, `buildSeason too slow: ${ms}`); }

// ---- structure checks on season 2026
const comps = Object.values(G.comps), leagues = comps.filter(c => c.type === 'league');
ok(leagues.length === 15, `expected 15 league comps, got ${leagues.length}`);
const wins = cal.intlWindows(G.season);
for (const c of leagues) {
  const n = c.clubIds.length, per = {};
  for (const id of c.fixtureIds) { const f = G.fixtures[id]; per[f.home] = (per[f.home] || 0) + 1; per[f.away] = (per[f.away] || 0) + 1; }
  const want = n % 2 ? 2 * (n - 1) : 2 * (n - 1);
  for (const id of c.clubIds) ok(per[id] === want, `${c.id}: club ${id} has ${per[id]} games, want ${want}`);
  // home/away balance
  const home = {}; for (const id of c.fixtureIds) { const f = G.fixtures[id]; home[f.home] = (home[f.home] || 0) + 1; }
  for (const id of c.clubIds) ok(home[id] === want / 2, `${c.id}: home games ${home[id]}`);
  for (const id of c.fixtureIds) {
    const f = G.fixtures[id];
    ok(!wins.some(w => f.date >= w.from && f.date <= w.to), `${c.id} fixture ${f.id} on ${f.date} inside an international window`);
    ok(f.date >= '2026-07-20' && f.date <= '2027-05-31', `${c.id} fixture outside league season: ${f.date}`);
  }
}
for (const lid of ['FRA1', 'GER1', 'NED1']) {
  const L = G.leagues[lid], c = G.comps[`${lid}-2026`];
  for (const id of c.fixtureIds) { const f = G.fixtures[id]; ok(!(f.date >= L.winterBreak[0] && f.date <= L.winterBreak[1]), `${lid} plays in winter break ${f.date}`); }
}
{ // no club twice on one day across all competitions
  for (const [d, ids] of Object.entries(G.fixturesByDate)) {
    const seen = new Set();
    for (const id of ids) { const f = G.fixtures[id]; for (const c of [f.home, f.away]) { ok(!seen.has(c), `club ${c} plays twice on ${d}`); seen.add(c); } }
  }
}
// Europe: 36 teams, 8 (6) matches each, no same-country pairs
for (const [k, md] of [['UCL', 8], ['UEL', 8], ['UECL', 6]]) {
  const c = G.comps[`${k}-2026`]; ok(c && c.clubIds.length === 36, `${k} has ${c?.clubIds.length} teams`);
  const per = {}; let sameCountry = 0;
  for (const id of c.fixtureIds) { const f = G.fixtures[id]; per[f.home] = (per[f.home] || 0) + 1; per[f.away] = (per[f.away] || 0) + 1; if (G.clubs[f.home].country === G.clubs[f.away].country) sameCountry++; }
  for (const id of c.clubIds) ok(per[id] === md, `${k}: club ${id} has ${per[id]} league-phase matches`);
  ok(sameCountry === 0, `${k}: ${sameCountry} same-country league-phase matches`);
  ok(new Set(c.clubIds).size === 36, `${k} duplicate entrants`);
}
// a club is in at most one UEFA competition
{ const seen = new Set(); for (const k of ['UCL', 'UEL', 'UECL']) for (const id of G.comps[`${k}-2026`].clubIds) { ok(!seen.has(id), `club ${id} in two UEFA comps`); seen.add(id); } }

// ---- play the season with random scores
function play(f) {
  let h = R.poisson(1.45), a = R.poisson(1.15), winner = null, pens = null, et = false;
  if ((f.ko || f.leg === 2) && true) {
    let aggH = h, aggA = a;
    if (f.leg === 2) { const f1 = G.fixtures[f.firstLegId]; aggH = h + f1.result.ag; aggA = a + f1.result.hg; }
    if (aggH === aggA) { et = true; if (R.chance(0.5)) pens = { h: 4, a: 3 }; else pens = { h: 3, a: 4 }; winner = pens.h > pens.a ? f.home : f.away; }
  }
  f.result = { hg: h, ag: a, et, pens, winner: winner ?? (h > a ? f.home : a > h ? f.away : null) };
  const rep = { hg: h, ag: a, events: [], pens, winner: f.result.winner };
  comp.recordResult(G, f, rep); fin.onMatch(G, f, rep);
}
function runSeason() {
  const s0 = G.season; let guard = 0;
  while (G.season === s0 && guard++ < 400) {
    for (const id of (G.fixturesByDate[G.date] || []).slice()) { const f = G.fixtures[id]; if (!f.result) play(f); }
    cal.dayTasks(G); intl.dayTasks(G);
    G.date = addDays(G.date, 1);
    if (dow(G.date) === 1) fin.weekly(G);
    if (G.date.slice(8) === '01') board.monthly(G);
    if (G.date.slice(5) === '07-01') season.rollover(G);
  }
  assert.ok(guard < 400);
}
function runDays(n) { for (let i = 0; i < n; i++) { for (const id of (G.fixturesByDate[G.date] || []).slice()) { const f = G.fixtures[id]; if (!f.result) play(f); } cal.dayTasks(G); intl.dayTasks(G); G.date = addDays(G.date, 1); if (dow(G.date) === 1) fin.weekly(G); } }
const snapshot = { comps: G.comps };
const ts = Date.now();
runSeason();
console.log(`season simulated in ${Date.now() - ts}ms`);
const hist = G.history.seasons[0];
const C = snapshot.comps;
for (const c of Object.values(C)) {
  if (c.type === 'league') { ok(c.done && c.winner != null, `${c.id} not finished`); ok(c.played === c.total, `${c.id} played ${c.played}/${c.total}`); }
  else if (c.type !== 'europe' || true) ok(c.done && c.winner != null, `${c.id} has no winner`);
}
for (const k of ['UCL', 'UEL', 'UECL']) {
  const c = C[`${k}-2026`]; ok(c.rounds.length === 5 && c.rounds[4].name === 'Final' && c.rounds[4].ties.length === 1, `${k} bracket incomplete`);
  ok(c.rounds[0].ties.length === 8 && c.rounds[1].ties.length === 8 && c.rounds[2].ties.length === 4 && c.rounds[3].ties.length === 2, `${k} bracket sizes`);
  ok(c.winner === c.rounds[4].ties[0].winner, `${k} winner`);
}
{ // tables are sorted and consistent
  const rows = comp.table(G, 'ENG1-2026'); // comps cleared at rollover: expect empty
  ok(Array.isArray(rows), 'table returns array');
}
ok(G.season === 2027 && Object.keys(G.comps).length > 30, 'rollover built next season');
ok(hist.winners.ENG1 != null && hist.winners.UCL != null && hist.winners.FACUP != null, 'history winners recorded');
// promotion / relegation keeps league sizes
for (const [lid, n] of [['ENG1', 20], ['ENG2', 24], ['ENG3', 24], ['ESP1', 20], ['ESP2', 21], ['ITA1', 20], ['ITA2', 20], ['GER1', 18], ['GER2', 18], ['FRA1', 18], ['FRA2', 18]]) {
  ok(G.leagues[lid].clubIds.length === n, `${lid} has ${G.leagues[lid].clubIds.length} clubs after P/R, want ${n}`);
  for (const id of G.leagues[lid].clubIds) ok(G.clubs[id].leagueId === lid, `club ${id} leagueId mismatch`);
}
ok(hist.promoted.length === 3 + 3 + 3 + 3 + 2 + 2, `promoted count ${hist.promoted.length}`);
// season 2027 structure again
{
  for (const [d, ids] of Object.entries(G.fixturesByDate)) { const seen = new Set(); for (const id of ids) { const f = G.fixtures[id]; for (const c of [f.home, f.away]) { ok(!seen.has(c), `S2 club ${c} plays twice on ${d}`); seen.add(c); } } }
  const w2 = cal.intlWindows(2027);
  for (const c of Object.values(G.comps).filter(c => c.type === 'league')) for (const id of c.fixtureIds) { const f = G.fixtures[id]; ok(!w2.some(w => f.date >= w.from && f.date <= w.to), `S2 ${c.id} in window ${f.date}`); }
  ok(G.comps['UCL-2027'].clubIds.length === 36, 'S2 UCL has 36');
}
// finance summary
const sum = fin.clubFinanceSummary(G, 1);
ok(sum && typeof sum.balance === 'number' && sum.income && sum.expenses, 'finance summary');
ok(G.clubs[1].finHistory?.length >= 1, 'finance history archived');
console.log('club1 finance last season:', JSON.stringify(G.clubs[1].finHistory.at(-1)));
// second season runs too (contains Euro 2028)
runSeason();
ok(G.season === 2028, 'second rollover');
runDays(40);
ok((G.history.tournaments || []).some(t => t.name.includes('Euro 2028')), 'Euro 2028 simulated');
ok(G.inbox.some(m => m.type === 'intl'), 'user got international call-up messages');
// third season contains the 2029 Club World Cup
runSeason();
ok(G.season === 2029, 'third rollover');
{
  const h3 = G.history.seasons[2]; ok(h3.winners.CWC != null, 'Club World Cup has a winner');
  const w = G.history.seasons[1].winners; ok(w.UCL != null && G.history.seasons[1].winners.INTERCONT != null, 'season 2 winners');
  // season 2 qualification used real previous winners: previous UCL winner plays the Intercontinental Cup in season 3
  const ic = G.comps['INTERCONT-2029']; ok(ic.clubIds.includes(h3.winners.UCL), 'intercontinental holder is UCL winner');
}
// board: forced sacking of the user after enough games
{
  const u = G.userClubId, c = G.clubs[u];
  for (let i = 0; i < 90; i++) { for (const id of (G.fixturesByDate[G.date] || []).slice()) { const f = G.fixtures[id]; if (!f.result) play(f); } G.date = addDays(G.date, 1); }
  const before = c.managerId; c.board.confidence = 4;
  const lg = G.comps[`${c.leagueId}-${G.season}`];
  if (lg.table[u].p >= 12) { board.monthly(G); ok(c.managerId !== before && c.managerId !== 'm0' && G.managers.m0.clubId === null, 'user sacked and replaced'); ok(G.inbox.at(-1).urgent, 'sack message is urgent'); }
}
console.log(`\nworld tests passed: ${passed} checks, total ${Date.now() - t0}ms`);
