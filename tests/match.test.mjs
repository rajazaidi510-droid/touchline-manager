// MATCH agent tests: roles, tactics, AI adaptation, match engine invariants. Run: node tests/match.test.mjs
import assert from 'node:assert/strict';
import { R } from '../src/core/rng.js';
import { loadG, clubByName } from './_load.mjs';
import * as roles from '../src/engine/roles.js';
import * as tac from '../src/engine/tactics.js';
import * as ai from '../src/engine/ai_tactics.js';
import * as match from '../src/engine/match.js';
import * as quick from '../src/engine/quicksim.js';

let pass = 0, fail = 0;
const test = (name, fn) => { try { fn(); pass++; console.log('  ok  ', name); } catch (e) { fail++; console.log('  FAIL', name, '\n      ', e.message); } };
const G = loadG(3); R.seed(77);
const cid = n => clubByName(G, n).id;
const fx = (h, a, extra = {}) => ({ id: Math.floor(R.next() * 1e6), date: G.date, home: h, away: a, compId: 'test', ...extra });
const setMgr = (clubId, style, flex) => { const m = G.managers[G.clubs[clubId].managerId]; m.style = style; m.flex = flex; };

console.log('roles');
test('role catalogue is complete', () => {
  assert.ok(roles.ROLES.length >= 40);
  for (const id of ['insideForward', 'wideTargetForward', 'raumdeuter', 'pressingForward', 'sweeperKeeper', 'invertedFullBack', 'regista', 'falseNine', 'mezzala', 'segundoVolante', 'libero', 'enganche', 'trequartista']) assert.ok(roles.getRole(id), id);
  for (const r of roles.ROLES) { assert.ok(r.positions.length && r.duties.length && Object.keys(r.keyAttrs).length, r.id); for (const k of Object.keys(r.effects)) assert.ok(roles.EFFECT_KEYS.includes(k), r.id + ' ' + k); }
});
test('roleRating in range and role-sensitive', () => {
  const haaland = Object.values(G.players).find(p => p.name === 'Erling Haaland');
  const poach = roles.roleRating(haaland, 'poacher', 'At', 'ST'), tgt = roles.roleRating(haaland, 'targetForward', 'Su', 'ST'), dlp = roles.roleRating(haaland, 'deepLyingPlaymaker', 'Su', 'CM');
  for (const v of [poach, tgt, dlp]) assert.ok(v >= 1 && v <= 99);
  assert.ok(poach > dlp + 10, `poacher ${poach} vs DLP ${dlp}`);
  const sug = roles.roleSuitability(haaland, 'ST'); assert.ok(sug.length > 8 && sug[0].rating >= sug[sug.length - 1].rating);
});
test('rolesForSlot returns position-appropriate roles', () => {
  assert.ok(roles.rolesForSlot('ST').some(r => r.id === 'falseNine'));
  assert.ok(!roles.rolesForSlot('ST').some(r => r.id === 'invertedFullBack'));
  assert.ok(roles.rolesForSlot('RW').some(r => r.id === 'insideForward') && roles.rolesForSlot('LW').some(r => r.id === 'wideTargetForward'));
  assert.ok(roles.rolesForSlot('GK').every(r => r.positions.includes('GK')));
  assert.ok(roles.rolesForSlot('LAM').some(r => r.id === 'insideForward'));
});

console.log('tactics');
test('formations well formed', () => {
  assert.ok(Object.keys(tac.FORMATIONS).length >= 14);
  for (const f of Object.values(tac.FORMATIONS)) { assert.equal(f.slots.length, 11, f.id); assert.equal(f.slots[0].pos, 'GK'); for (const s of f.slots) { assert.ok(s.x >= 0 && s.x <= 100 && s.y >= 0 && s.y <= 100); assert.ok(roles.roleAllowed(s.pos, s.role, s.duty), `${f.id} ${s.pos} ${s.role}/${s.duty}`); } }
});
test('default tactics valid for every playable club', () => {
  let n = 0;
  for (const L of Object.values(G.leagues)) if (L.kind === 'playable') for (const id of L.clubIds) { const t = G.clubs[id].tactic; const e = tac.validateTactic(G, id, t); assert.deepEqual(e, [], G.clubs[id].name + ': ' + e.join(';')); assert.equal(t.bench.length, Math.min(9, G.clubs[id].playerIds.length - 11)); n++; }
  assert.ok(n > 100);
});
test('autoPickLineup skips injured/banned and respects fillOnly', () => {
  const id = cid('Arsenal'); const t = JSON.parse(JSON.stringify(G.clubs[id].tactic));
  const p0 = G.players[t.lineup[9]], p1 = G.players[t.lineup[3]];
  p0.injury = { type: 'x', until: '2027-01-01' }; p1.bans = { 'league:ENG1': 1 };
  const e = tac.validateTactic(G, id, t, { compGroup: 'league:ENG1' }); assert.ok(e.length >= 2);
  const t2 = tac.autoPickLineup(G, id, JSON.parse(JSON.stringify(t)), { fillOnly: true, compGroup: 'league:ENG1' });
  assert.deepEqual(tac.validateTactic(G, id, t2, { compGroup: 'league:ENG1' }), []);
  assert.ok(!t2.lineup.includes(p0.id) && !t2.lineup.includes(p1.id));
  assert.equal(t2.lineup.filter((x, i) => x === t.lineup[i]).length, 9);
  p0.injury = null; p1.bans = {};
});
test('rotation changes the XI in minor competitions', () => {
  const id = cid('Manchester City'); const base = tac.autoPickLineup(G, id, JSON.parse(JSON.stringify(G.clubs[id].tactic)), { fast: true });
  let diff = 0; for (let k = 0; k < 10; k++) { const r = tac.autoPickLineup(G, id, JSON.parse(JSON.stringify(G.clubs[id].tactic)), { fast: true, rotate: true, rotateAmount: 1.5 }); diff += r.lineup.filter((x, i) => x !== base.lineup[i]).length; }
  assert.ok(diff > 8, 'rotation diff ' + diff);
});
test('validateTactic catches problems', () => {
  const id = cid('Arsenal'); const t = JSON.parse(JSON.stringify(G.clubs[id].tactic));
  t.lineup[4] = t.lineup[5]; assert.ok(tac.validateTactic(G, id, t).some(e => /twice/.test(e)));
  const t3 = JSON.parse(JSON.stringify(G.clubs[id].tactic)); t3.lineup[0] = t3.lineup[8]; assert.ok(tac.validateTactic(G, id, t3).length > 0);
});
test('tacticProfile reflects instructions and players', () => {
  const id = cid('Arsenal'); const t = JSON.parse(JSON.stringify(G.clubs[id].tactic));
  const a = tac.tacticProfile(G, id, t, { fresh: true }); t.oop.press = 5; t.oop.block = 'high'; const b = tac.tacticProfile(G, id, t, { fresh: true });
  assert.ok(b.pressLvl > a.pressLvl && b.line > a.line); assert.ok(a.defQ > 60 && a.defQ < 95 && a.rest >= 0 && a.rest <= 1);
});

console.log('AI tactics');
const bigId = cid('Manchester City'), minnowId = cid('Hull'), midId = cid('Brentford'), mid2 = cid('Fulham'), arsId = cid('Arsenal'), weak2 = cid('Coventry');
test('mid-table side vs elite side sits in a low/mid block and counters', () => {
  setMgr(midId, 'possession', 0.7);
  const t = ai.chooseMatchTactic(G, midId, fx(bigId, midId));
  assert.ok(t.oop.block !== 'high', t.meta.label); assert.ok(t.ip.mentality <= 3 && t.oop.press <= 3, t.meta.label); assert.ok(t.ip.counter, t.meta.label);
});
test('same side vs a weaker side presses high on the front foot', () => {
  const t = ai.chooseMatchTactic(G, midId, fx(midId, minnowId));
  assert.equal(t.oop.block, 'high', t.meta.label); assert.ok(t.ip.mentality >= 5 && t.oop.press >= 4, t.meta.label); assert.ok(!t.ip.counter);
});
test('away underdogs are more cautious than home underdogs', () => {
  const home = ai.chooseMatchTactic(G, midId, fx(midId, arsId)), away = ai.chooseMatchTactic(G, midId, fx(arsId, midId));
  assert.ok(away.meta.C > home.meta.C, `${away.meta.C} vs ${home.meta.C}`);
});
test('two weak sides do not park the bus', () => {
  setMgr(minnowId, 'park_bus', 0.6); setMgr(weak2, 'pragmatic', 0.6);
  const t = ai.chooseMatchTactic(G, minnowId, fx(minnowId, weak2)); assert.notEqual(t.oop.block, 'low', t.meta.label); assert.ok(t.ip.mentality >= 3);
});
test('two elite sides: front foot, no low block', () => {
  setMgr(bigId, 'possession', 0.9); setMgr(arsId, 'possession', 0.9);
  for (const [h, a] of [[bigId, arsId], [arsId, bigId]]) { const t = ai.chooseMatchTactic(G, a, fx(h, a)); assert.notEqual(t.oop.block, 'low', t.meta.label); assert.ok(t.ip.mentality >= 4, t.meta.label); }
});
test('elite side vs minnow: possession + high line + high press', () => {
  const t = ai.chooseMatchTactic(G, bigId, fx(bigId, minnowId)); assert.equal(t.oop.block, 'high'); assert.ok(t.oop.press >= 4); assert.ok(t.ip.mentality >= 5); assert.notEqual(t.ip.passing, 'direct');
});
test('stubborn managers adapt less than flexible ones', () => {
  setMgr(midId, 'park_bus', 0.05); const stub = ai.chooseMatchTactic(G, midId, fx(midId, minnowId)); setMgr(midId, 'park_bus', 1); const flex = ai.chooseMatchTactic(G, midId, fx(midId, minnowId));
  assert.ok(flex.ip.mentality > stub.ip.mentality, `${flex.ip.mentality} vs ${stub.ip.mentality}`); assert.ok(flex.oop.press >= stub.oop.press);
  setMgr(midId, 'possession', 0.7);
});
test('second leg: protecting an aggregate lead is more cautious than trailing', () => {
  G.fixtures[777001] = { id: 777001, home: mid2, away: midId, result: { hg: 0, ag: 2 } }; // mid2 lost 0-2 at home -> midId lead by 2
  const lead = ai.chooseMatchTactic(G, midId, fx(midId, mid2, { leg: 2, firstLegId: 777001, ko: true }));
  const trail = ai.chooseMatchTactic(G, mid2, fx(midId, mid2, { leg: 2, firstLegId: 777001, ko: true }));
  assert.ok(lead.meta.C > trail.meta.C + 0.6, `${lead.meta.C} ${trail.meta.C}`); delete G.fixtures[777001];
});
test('inMatchAdjust: chasing and protecting', () => {
  const t = ai.chooseMatchTactic(G, midId, fx(midId, mid2));
  const chase = ai.inMatchAdjust({ tactic: t, minute: 80, goalDiff: -1, redOwn: 0, redOpp: 0, agg: null, ko: false, flex: 0.7, style: 'possession', C0: 0, gap: 0 });
  assert.ok(chase && chase.ip.mentality > t.ip.mentality && chase.subMode === 'attack');
  const prot = ai.inMatchAdjust({ tactic: t, minute: 82, goalDiff: 1, redOwn: 0, redOpp: 0, agg: null, ko: false, flex: 0.7, style: 'possession', C0: 0.3, gap: -2 });
  assert.ok(prot && prot.ip.mentality < t.ip.mentality && prot.ip.timeWasting && prot.subMode === 'defend');
  const red = ai.inMatchAdjust({ tactic: t, minute: 30, goalDiff: 0, redOwn: 1, redOpp: 0, agg: null, ko: false, flex: 0.7, style: 'x', C0: 0, gap: 0 });
  assert.ok(red && red.ip.mentality < t.ip.mentality);
  assert.equal(ai.inMatchAdjust({ tactic: t, minute: 20, goalDiff: 0, redOwn: 0, redOpp: 0, agg: null, ko: false, flex: 0.7, style: 'x', C0: 0, gap: 0 }), null);
});
test('describeTactic labels', () => {
  const t = ai.chooseMatchTactic(G, midId, fx(bigId, midId)); assert.match(ai.describeTactic(t), /Low block|Mid block/); assert.match(ai.describeTactic(ai.chooseMatchTactic(G, bigId, fx(bigId, minnowId))), /High press/);
});

console.log('match engine');
const sampleFix = () => fx(arsId, cid('Chelsea'));
test('report has the SPEC shape and sane values', () => {
  const f = sampleFix(); const rep = match.simulate(G, f, ai.chooseMatchTactic(G, f.home, f), ai.chooseMatchTactic(G, f.away, f), {});
  for (const k of ['fixtureId', 'hg', 'ag', 'events', 'stats', 'ratings', 'motm', 'lineups', 'tacticsUsed', 'analysis', 'injuries', 'cards', 'minutes']) assert.ok(k in rep, k);
  for (const s of [rep.stats.home, rep.stats.away]) for (const k of ['poss', 'shots', 'sot', 'xg', 'passes', 'passPct', 'tackles', 'fouls', 'corners', 'offsides', 'ppda', 'fieldTilt', 'bigChances']) assert.ok(Number.isFinite(s[k]), k);
  assert.ok(Math.abs(rep.stats.home.poss + rep.stats.away.poss - 100) <= 1);
  const goals = rep.events.filter(e => ['goal', 'pen_goal', 'own_goal'].includes(e.type)); assert.equal(goals.length, rep.hg + rep.ag);
  assert.equal(rep.lineups.home.xi.length, 11); assert.equal(rep.lineups.away.xi.length, 11);
  for (const [id, r] of Object.entries(rep.ratings)) assert.ok(r >= 4 && r <= 10, id + ' ' + r);
  assert.ok(rep.ratings[rep.motm] >= 6.5); assert.ok(rep.analysis.length >= 3 && rep.analysis.length <= 6);
  for (const m of Object.values(rep.minutes)) assert.ok(m >= 0 && m <= 90);
  assert.equal(Object.keys(rep.minutes).length, 22 + rep.events.filter(e => e.type === 'sub').length);
});
test('simulate does not mutate G and is deterministic for a seed', () => {
  const f = sampleFix(), th = ai.chooseMatchTactic(G, f.home, f), ta = ai.chooseMatchTactic(G, f.away, f);
  const snap = JSON.stringify([G.clubs[f.home], G.clubs[f.away], G.clubs[f.home].playerIds.map(i => G.players[i]), G.clubs[f.away].playerIds.map(i => G.players[i]), th, ta]);
  R.seed(5); const a = match.simulate(G, f, th, ta, {}); R.seed(5); const b = match.simulate(G, f, th, ta, {});
  assert.equal(JSON.stringify(a), JSON.stringify(b));
  assert.equal(JSON.stringify([G.clubs[f.home], G.clubs[f.away], G.clubs[f.home].playerIds.map(i => G.players[i]), G.clubs[f.away].playerIds.map(i => G.players[i]), th, ta]), snap);
});
test('knockout fixtures never end level; extra time and penalties occur', () => {
  let et = 0, pens = 0; const a = cid('Fulham'), b = cid('Brentford');
  for (let i = 0; i < 200; i++) { const f = fx(a, b, { ko: true }); const rep = match.simulate(G, f, ai.chooseMatchTactic(G, a, f), ai.chooseMatchTactic(G, b, f), {}); assert.ok(rep.winner === a || rep.winner === b); if (rep.et) et++; if (rep.pens) { pens++; assert.ok(rep.pens.h !== rep.pens.a); assert.equal(rep.hg, rep.ag); } else if (!rep.et) assert.notEqual(rep.hg, rep.ag); for (const m of Object.values(rep.minutes)) assert.ok(m <= 120); }
  assert.ok(et > 20 && pens > 5, `et ${et} pens ${pens}`);
});
test('second leg decided on aggregate', () => {
  const a = cid('Fulham'), b = cid('Brentford'); G.fixtures[888001] = { id: 888001, home: b, away: a, result: { hg: 2, ag: 0 } }; // a trails 0-2
  let aWins = 0; for (let i = 0; i < 120; i++) { const f = fx(a, b, { ko: true, leg: 2, firstLegId: 888001 }); const rep = match.simulate(G, f, ai.chooseMatchTactic(G, a, f), ai.chooseMatchTactic(G, b, f), {}); const agg = rep.hg - rep.ag - 2; if (rep.winner === a) { aWins++; assert.ok(agg > 0 || (agg === 0 && rep.pens)); } else assert.ok(agg < 0 || (agg === 0 && rep.pens)); }
  assert.ok(aWins < 75, "aWins " + aWins); delete G.fixtures[888001];
});
test('speed: under 3.5 ms per match', () => {
  const f = sampleFix(), th = ai.chooseMatchTactic(G, f.home, f), ta = ai.chooseMatchTactic(G, f.away, f); const t0 = process.hrtime.bigint();
  for (let i = 0; i < 300; i++) match.simulate(G, f, th, ta, {}); const ms = Number(process.hrtime.bigint() - t0) / 1e6 / 300; console.log('       ms/match', ms.toFixed(2)); assert.ok(ms < 3.5, ms + ' ms');
});
test('tactics matter: high line concedes more chances to a pacey counter side than a deep line', () => {
  const a = cid('Fulham'), b = cid('Liverpool'); let hi = 0, lo = 0;
  for (let i = 0; i < 250; i++) for (const mode of [0, 1]) {
    const f = fx(a, b); const th = JSON.parse(JSON.stringify(ai.chooseMatchTactic(G, a, f))), ta = JSON.parse(JSON.stringify(ai.chooseMatchTactic(G, b, f)));
    ta.ip.counter = true; ta.ip.passing = 'direct'; th.ip.mentality = 4;
    if (mode) Object.assign(th.oop, { block: 'high', line: 'higher', press: 3, offsideTrap: false }); else Object.assign(th.oop, { block: 'low', line: 'deeper', press: 2 });
    const rep = match.simulate(G, f, th, ta, { noAI: true }); if (mode) hi += rep.stats.away.xg; else lo += rep.stats.away.xg;
  }
  assert.ok(hi > lo * 1.15, `high ${hi / 250} deep ${lo / 250}`);
});
test('pressing wins more turnovers against poor build-up than against press-resistant sides', () => {
  const ids = G.leagues.ENG1.clubIds; const prof = ids.map(id => [id, tac.tacticProfile(G, id, G.clubs[id].tactic, { fresh: true }).pressRes]).sort((x, y) => x[1] - y[1]); const poor = prof[0][0], good = prof[prof.length - 1][0], me = cid('Fulham');
  const run = opp => { let s = 0; for (let i = 0; i < 200; i++) { const f = fx(me, opp); const th = JSON.parse(JSON.stringify(G.clubs[me].tactic)), ta = JSON.parse(JSON.stringify(G.clubs[opp].tactic)); Object.assign(th.oop, { block: 'high', line: 'higher', press: 5 }); Object.assign(ta.ip, { passing: 'short', buildUp: 'playOut' }); s += match.simulate(G, f, th, ta, { noAI: true }).stats.home.highTurnovers; } return s / 200; };
  const a = run(poor), b = run(good); assert.ok(a > b * 1.2, `poor ${a} good ${b}`);
});
test('low block vs elite possession: favourite has the ball but fewer/lower-quality chances than vs open play', () => {
  let poss = 0, xgLow = 0, xgOpen = 0; const n = 200;
  for (let i = 0; i < n; i++) for (const mode of [0, 1]) {
    const f = fx(bigId, minnowId); const th = JSON.parse(JSON.stringify(ai.chooseMatchTactic(G, bigId, f))), ta = JSON.parse(JSON.stringify(ai.chooseMatchTactic(G, minnowId, f)));
    if (mode) Object.assign(ta.oop, { block: 'low', line: 'deeper', press: 1 }); else Object.assign(ta.oop, { block: 'high', line: 'higher', press: 3 });
    const rep = match.simulate(G, f, th, ta, { noAI: true }); if (mode) { poss += rep.stats.home.poss; xgLow += rep.stats.home.xg; } else xgOpen += rep.stats.home.xg;
  }
  assert.ok(poss / n > 53, 'possession ' + poss / n); assert.ok(xgLow < xgOpen * 0.95, `low ${xgLow / n} open ${xgOpen / n}`);
});
test('applyReport updates players (minutes, goals, cards, bans, injuries, fitness)', () => {
  let rep, f;
  for (let i = 0; i < 200; i++) { f = fx(arsId, cid('Chelsea')); G.comps.test = { id: 'ENG1-2026', type: 'league', leagueId: 'ENG1' }; f.compId = 'test'; rep = match.simulate(G, f, ai.chooseMatchTactic(G, f.home, f), ai.chooseMatchTactic(G, f.away, f), {}); if (rep.cards.some(c => c.red) && rep.hg + rep.ag > 0) break; }
  const ids = Object.keys(rep.minutes).map(Number); const before = ids.map(id => ({ id, apps: G.players[id].season.apps, mins: G.players[id].season.mins, fit: G.players[id].fitness }));
  match.applyReport(G, f, rep);
  for (const b of before) { const p = G.players[b.id]; assert.equal(p.season.apps, b.apps + 1); assert.equal(p.season.mins, b.mins + rep.minutes[b.id]); assert.ok(p.fitness < b.fit || b.fit <= 20); }
  const g = rep.events.filter(e => e.type === 'goal' || e.type === 'pen_goal').length; assert.equal(ids.reduce((s, id) => s + G.players[id].season.goals, 0) >= g, true);
  for (const c of rep.cards) if (c.red) assert.ok(G.players[c.playerId].bans['league:ENG1'] >= 1);
  assert.ok(G.players[ids[0]].ratings.length >= 1);
  for (const id of ids) { const p = G.players[id]; p.season = { apps: 0, starts: 0, mins: 0, goals: 0, assists: 0, cs: 0, yc: 0, rc: 0, ratingSum: 0, motm: 0 }; p.bans = {}; p.yellows = {}; p.injury = null; p.fitness = 100; p.ratings = []; }
});

console.log('custom formations');
const ALL_CODES = ['GK', 'LB', 'LCB', 'CB', 'RCB', 'RB', 'LWB', 'RWB', 'LDM', 'DM', 'RDM', 'LM', 'LCM', 'CM', 'RCM', 'RM', 'LAM', 'AM', 'RAM', 'LW', 'RW', 'LST', 'ST', 'RST'];
const SHAPES = {
  '2-3-5': [[37, 20], [63, 20], [30, 50], [50, 48], [70, 50], [14, 80], [38, 86], [50, 88], [62, 86], [86, 80]],
  '5-4-1': [[9, 38], [27, 21], [50, 18], [73, 21], [91, 38], [18, 54], [38, 48], [62, 48], [82, 54], [50, 85]],
  'three CBs two STs no wide': [[27, 21], [50, 18], [73, 21], [36, 44], [50, 40], [64, 44], [36, 60], [64, 60], [42, 85], [58, 85]],
  'no midfield 3-0-7': [[27, 21], [50, 18], [73, 21], [14, 80], [30, 84], [42, 86], [58, 86], [70, 84], [86, 80], [50, 88]],
  'ten at the back': [[10, 26], [25, 22], [37, 20], [50, 18], [63, 20], [75, 22], [90, 26], [30, 12], [50, 12], [70, 12]],
};
/** Build a custom tactic for a club from the AI tactic: outfield coordinates, auto lineup. */
function customTactic(clubId, pts, f = fx(clubId, clubId === cid('Fulham') ? mid2 : mid2)) {
  const t = JSON.parse(JSON.stringify(ai.chooseMatchTactic(G, clubId, f)));
  tac.customFromFormation(t); pts.forEach(([x, y], k) => tac.setSlotXY(t, k + 1, x, y));
  tac.autoPickLineup(G, clubId, t, { fast: true, assignRoles: true }); return t;
}
const stdTactic = (clubId, fid, f) => { const t = JSON.parse(JSON.stringify(ai.chooseMatchTactic(G, clubId, f))); tac.changeFormation(G, clubId, t, fid, { fast: true, assignRoles: true }); return t; };
test('slotFromXY: every built-in formation slot maps back to its own code', () => {
  for (const f of Object.values(tac.FORMATIONS)) for (const s of f.slots) assert.equal(tac.slotFromXY(s.x, s.y), s.pos, `${f.id} ${s.pos} (${s.x},${s.y})`);
  assert.equal(tac.slotFromXY(50, 3), 'GK'); assert.equal(tac.slotFromXY(10, 20), 'LB'); assert.equal(tac.slotFromXY(92, 40), 'RWB'); assert.equal(tac.slotFromXY(50, 90), 'ST');
  assert.equal(tac.slotFromXY(5, 60), 'LM'); assert.equal(tac.slotFromXY(95, 80), 'RW'); assert.equal(tac.slotFromXY(50, 65), 'AM'); assert.equal(tac.slotFromXY(-10, 200), 'LW');
  const codes = new Set(); for (let x = 0; x <= 100; x += 5) for (let y = 0; y <= 100; y += 5) codes.add(tac.slotFromXY(x, y)); for (const c of ALL_CODES) assert.ok(codes.has(c), 'reachable ' + c);
});
test('rolesForSlot and default roles work for every slot code', () => {
  for (const c of ALL_CODES) { assert.ok(roles.rolesForSlot(c).length > 0, c); const r = roles.defaultRoleFor(roles.rolesForSlot(c)[0].positions[0]); assert.ok(roles.getRole(r)); }
  for (const c of ALL_CODES) assert.ok(tac.slotKind(c)); for (const f of Object.values(tac.FORMATIONS)) for (const s of f.slots) assert.ok(Number.isFinite(s.x) && Number.isFinite(s.y));
});
test('customFromFormation copies the formation with x/y and validates; setSlotXY re-derives codes', () => {
  const id = cid('Arsenal'); const t = tac.customFromFormation(JSON.parse(JSON.stringify(G.clubs[id].tactic)));
  assert.equal(t.formation, 'Custom'); t.slots.forEach(s => assert.ok(Number.isFinite(s.x) && Number.isFinite(s.y)));
  assert.deepEqual(tac.validateTactic(G, id, t), []);
  const k = t.slots.findIndex(s => ['LW', 'RW', 'LM', 'RM', 'LWB', 'RWB'].includes(s.pos)); assert.ok(k >= 0); tac.setSlotXY(t, k, 50, 55); assert.equal(t.slots[k].pos, 'CM'); assert.ok(roles.roleAllowed('CM', t.slots[k].role, t.slots[k].duty));
  assert.deepEqual(tac.validateTactic(G, id, t), []); assert.equal(tac.shapeLabel(tac.customFromFormation({ formation: '4-3-3', slots: tac.FORMATIONS['4-3-3'].slots.map(s => ({ ...s })) })), '4-3-3');
});
test('validateTactic: exactly one goalkeeper slot, valid coordinates', () => {
  const id = cid('Arsenal'); const mk = () => tac.customFromFormation(JSON.parse(JSON.stringify(G.clubs[id].tactic)));
  const a = mk(); a.slots[0].pos = 'CB'; assert.ok(tac.validateTactic(G, id, a).some(e => /goalkeeper/i.test(e)), 'no GK');
  const b = mk(); b.slots[3].pos = 'GK'; assert.ok(tac.validateTactic(G, id, b).some(e => /one goalkeeper/i.test(e)), 'two GK');
  const c = mk(); delete c.slots[5].x; assert.ok(tac.validateTactic(G, id, c).some(e => /pitch position/i.test(e)));
  const d = mk(); const i = d.slots.findIndex(s => s.pos === 'LCB'); [d.lineup[0], d.lineup[i]] = [d.lineup[i], d.lineup[0]];
  assert.ok(tac.validateTactic(G, id, d).some(e => /goalkeeper/i.test(e)), 'outfielder in goal');
});
test('every odd shape simulates sanely (duplicates, 2 at the back, 5 up front, no midfield, 10 at the back)', () => {
  for (const [name, pts] of Object.entries(SHAPES)) {
    const id = cid('Brentford'); const f = fx(id, mid2); const th = customTactic(id, pts, f);
    assert.deepEqual(tac.validateTactic(G, id, th), [], name);
    for (let i = 0; i < 25; i++) {
      const rep = match.simulate(G, fx(id, mid2), th, ai.chooseMatchTactic(G, mid2, f), { userClubId: id });
      assert.ok(Number.isFinite(rep.hg) && Number.isFinite(rep.ag) && rep.hg < 15 && rep.ag < 15, name); assert.equal(rep.lineups.home.xi.length, 11, name);
      for (const v of Object.values(rep.ratings)) assert.ok(v >= 4 && v <= 10, name); for (const s of [rep.stats.home, rep.stats.away]) assert.ok(Number.isFinite(s.xg) && s.shots >= 0 && s.poss >= 0 && s.poss <= 100, name);
      assert.ok(rep.stats.home.poss + rep.stats.away.poss >= 98, name);
    }
  }
});
test('goalkeeper in a non-first slot is still the keeper', () => {
  const id = cid('Brentford'); const t = customTactic(id, SHAPES['5-4-1']); [t.slots[0], t.slots[7]] = [t.slots[7], t.slots[0]]; [t.lineup[0], t.lineup[7]] = [t.lineup[7], t.lineup[0]];
  assert.deepEqual(tac.validateTactic(G, id, t), []); const gkId = t.lineup[7]; assert.equal(G.players[gkId].pos, 'GK');
  const rep = match.simulate(G, fx(id, mid2), t, ai.chooseMatchTactic(G, mid2, fx(id, mid2)), { userClubId: id }); assert.ok(rep.minutes[gkId] >= 90 || rep.minutes[gkId] > 0);
  assert.ok(rep.lineups.home.xi.includes(gkId));
});
function avgOf(mkH, n = 350) {
  const id = cid('Brentford'); let gf = 0, ga = 0, xf = 0, xa = 0;
  for (let i = 0; i < n; i++) { const f = fx(id, mid2); const rep = match.simulate(G, f, mkH(f), ai.chooseMatchTactic(G, mid2, f), { userClubId: id }); gf += rep.hg; ga += rep.ag; xf += rep.stats.home.xg; xa += rep.stats.away.xg; }
  return { gf: gf / n, ga: ga / n, xf: xf / n, xa: xa / n };
}
test('2-3-5 scores more and concedes much more than 4-3-3; five at the back concedes less', () => {
  const id = cid('Brentford');
  const base = avgOf(f => stdTactic(id, '4-3-3', f), 500), wild = avgOf(f => customTactic(id, SHAPES['2-3-5'], f), 500), back = avgOf(f => customTactic(id, SHAPES['5-4-1'], f), 500);
  console.log('       4-3-3', JSON.stringify(base), '\n       2-3-5', JSON.stringify(wild), '\n       5-4-1', JSON.stringify(back));
  assert.ok(wild.xf > base.xf * 1.03, `2-3-5 xG for ${wild.xf} vs ${base.xf}`); assert.ok(wild.xa > base.xa * 1.5, `2-3-5 xG against ${wild.xa} vs ${base.xa}`);
  assert.ok(wild.ga > base.ga * 1.5, 'goals against'); assert.ok(back.ga < base.ga * 0.97, `5-4-1 concedes ${back.ga} vs ${base.ga}`); assert.ok(back.xf < base.xf, '5-4-1 creates less');
});
test('no midfield is punished: the side is out-played in the middle and concedes heavily', () => {
  const id = cid('Brentford'); const base = avgOf(f => stdTactic(id, '4-3-3', f), 400), nom = avgOf(f => customTactic(id, SHAPES['no midfield 3-0-7'], f), 400);
  assert.ok(nom.xa > base.xa * 1.6, `xGA ${nom.xa} vs ${base.xa}`); assert.ok(nom.ga > nom.gf, 'concedes more than it scores');
});
test('a free-placed shape that overloads one side exposes the opposite flank less cover (shape ratios)', () => {
  const mk = pts => { const t = { formation: 'Custom', slots: tac.FORMATIONS['4-3-3'].slots.map(s => ({ ...s })) }; pts.forEach(([x, y], k) => tac.setSlotXY(t, k + 1, x, y)); return tac.shapeOf(t); };
  const left = mk([[10, 26], [30, 20], [50, 20], [70, 22], [10, 40], [20, 45], [30, 48], [14, 80], [30, 85], [50, 86]]);
  assert.ok(left.cover[2] < left.cover[0] * 0.8, `cover ${left.cover}`); assert.ok(left.att[0] > left.att[2]);
  const std = tac.shapeOf({ formation: '4-4-2', slots: tac.FORMATIONS['4-4-2'].slots }); assert.ok(Math.abs(std.cover[0] - std.cover[2]) < 0.05 && std.coverTot > 0.8 && std.coverTot < 1.2);
});
test('reactToShape: AI sides attack the weak channel and sit deeper against all-out attacks', () => {
  const id = cid('Brentford'); const base = JSON.parse(JSON.stringify(G.clubs[id].tactic)); base.ip.focus = 'mixed'; base.ip.counter = false; base.oop.block = 'high'; base.oop.line = 'higher';
  const att = { cover: [1, 1, 1], coverTot: 1, attTot: 2.2 }; const r = ai.reactToShape(base, null, att); assert.ok(r.ip.counter && r.oop.block === 'mid');
  const weakRight = { cover: [1.1, 1.0, 0.4], coverTot: 0.85, attTot: 1 }; const r2 = ai.reactToShape(base, null, weakRight); assert.equal(r2.ip.focus, 'left'); // their right is mirrored onto our left
  assert.equal(ai.reactToShape(base, null, { cover: [1, 1, 1], coverTot: 1, attTot: 1 }), base);
});
test('real-world upset level: elite home side wins 70-88% vs the bottom side, draws 8-22%', () => {
  const big = cid('Bayern'), small = cid('Paderborn'); let w = 0, d = 0, l = 0; const n = 500;
  for (let i = 0; i < n; i++) { const f = fx(big, small); const r = match.simulate(G, f, ai.chooseMatchTactic(G, big, f), ai.chooseMatchTactic(G, small, f), {}); if (r.hg > r.ag) w++; else if (r.hg === r.ag) d++; else l++; }
  console.log(`       Bayern v Paderborn W${(100 * w / n).toFixed(0)} D${(100 * d / n).toFixed(0)} L${(100 * l / n).toFixed(0)}`);
  assert.ok(w / n > 0.70 && w / n < 0.88, 'win rate ' + w / n); assert.ok(d / n > 0.08 && d / n < 0.22, 'draw rate ' + d / n); assert.ok(l / n > 0.01, 'upsets happen');
});
test('league calibration holds: goals per game, result split, 0-0 share', () => {
  const ids = G.leagues.ENG1.clubIds; let n = 0, g = 0, hw = 0, dr = 0, z = 0;
  for (let i = 0; i < 1200; i++) { const h = R.pick(ids); let a = R.pick(ids); while (a === h) a = R.pick(ids); const f = fx(h, a); const r = match.simulate(G, f, ai.chooseMatchTactic(G, h, f), ai.chooseMatchTactic(G, a, f), {}); n++; g += r.hg + r.ag; if (r.hg > r.ag) hw++; else if (r.hg === r.ag) dr++; if (!r.hg && !r.ag) z++; }
  assert.ok(g / n > 2.5 && g / n < 3.1, 'goals ' + g / n); assert.ok(hw / n > 0.40 && hw / n < 0.52, 'home ' + hw / n); assert.ok(dr / n > 0.20 && dr / n < 0.31, 'draw ' + dr / n); assert.ok(z / n > 0.04 && z / n < 0.11, '0-0 ' + z / n);
});

console.log('availability / robustness');
const sim = (h, a, th, ta, extra = {}, o = {}) => match.simulate(G, fx(h, a, extra), th, ta, o);
test('banned players never play, and a ban is served (decremented) through applyReport', () => {
  const H = cid('Arsenal'), A = cid('Brentford'); const cp = JSON.parse(JSON.stringify(G.clubs[H].tactic));
  const f = fx(H, A, { compId: 'ENG1-2026' }); const grp = tac.compGroup(G, f);
  const star = G.players[cp.lineup[3]]; star.bans = { [grp]: 2 };
  try {
    for (let i = 0; i < 20; i++) { const r = match.simulate(G, f, cp, null, {}); assert.ok(!r.lineups.home.xi.includes(star.id) && !(star.id in r.minutes), 'banned player played'); assert.equal(r.lineups.home.xi.length, 11); assert.equal(new Set(r.lineups.home.xi).size, 11); }
    const r = match.simulate(G, f, cp, null, {}); const before = star.bans[grp]; match.applyReport(G, f, r); assert.equal(star.bans[grp], before - 1, 'ban decremented');
  } finally { delete star.bans; }
});
test('duplicate, short and long lineups are repaired to 11 distinct available players', () => {
  const H = cid('Arsenal'), A = cid('Brentford'); const base = () => JSON.parse(JSON.stringify(G.clubs[H].tactic));
  const t1 = base(); t1.lineup[4] = t1.lineup[5];
  const t2 = base(); t2.slots.pop(); t2.lineup.pop();
  const t3 = base(); t3.slots.push({ pos: 'ST', role: 'poacher', duty: 'At' }); t3.lineup.push(t3.bench[0]);
  const t4 = base(); t4.lineup[2] = null; t4.lineup[6] = 99999999;
  for (const t of [t1, t2, t3, t4]) { const r = sim(H, A, t, null); assert.ok(r); const xi = r.lineups.home.xi; assert.equal(xi.length, 11); assert.equal(new Set(xi).size, 11); for (const id of xi) assert.equal(G.players[id].clubId, H); }
  const t5 = base(); t5.slots.pop(); t5.lineup.pop(); assert.doesNotThrow(() => tac.autoPickLineup(G, H, t5, { fillOnly: true })); assert.equal(t5.lineup.length, 11);
});
test('injured starters are replaced; unknown clubs, tiny squads and empty squads do not break the engine', () => {
  const H = cid('Arsenal'), A = cid('Brentford'); const t = JSON.parse(JSON.stringify(G.clubs[H].tactic)); const inj = G.players[t.lineup[3]]; inj.injury = { type: 'x', until: '2099-01-01' };
  try { const r = sim(H, A, t, null); assert.ok(!(inj.id in r.minutes)); } finally { delete inj.injury; }
  assert.doesNotThrow(() => ai.chooseMatchTactic(G, H, { id: 1, date: G.date, home: H, away: 987654321 }));
  assert.equal(sim(H, 987654321, null, null), null);
  const ids = G.clubs[A].playerIds, keep = ids.slice(0, 8); G.clubs[A].playerIds = keep; for (const id of ids.slice(8)) G.players[id].clubId = null;
  try { const r = sim(H, A, null, null); assert.ok(r && r.lineups.away.xi.length <= 8 && r.lineups.away.xi.length > 0); for (const id of keep) G.players[id].clubId = null; G.clubs[A].playerIds = []; const f = sim(H, A, null, null); assert.ok(f && f.hg === 3 && f.ag === 0 || f.winner === H || (f.hg > f.ag)); assert.ok(f.meta.forfeit); const g = sim(A, H, null, null); assert.ok(g.ag === 3 && g.hg === 0); } finally { G.clubs[A].playerIds = ids; for (const id of ids) G.players[id].clubId = A; }
});
test('counter instruction is no free lunch: gain over default vs equal side stays small', () => {
  const H = cid('Brentford'), A = cid('Fulham'); const th = JSON.parse(JSON.stringify(G.clubs[H].tactic)); const ta = G.clubs[A].tactic;
  let d0 = 0, d1 = 0; const n = 250;
  for (let i = 0; i < n; i++) { const a = JSON.parse(JSON.stringify(th)); a.ip.counter = false; const b = JSON.parse(JSON.stringify(th)); b.ip.counter = true;
    const r0 = sim(H, A, a, ta, {}, { userClubId: H }), r1 = sim(H, A, b, ta, {}, { userClubId: H }); d0 += r0.hg - r0.ag; d1 += r1.hg - r1.ag; }
  assert.ok((d1 - d0) / n < 0.5, 'counter gain ' + ((d1 - d0) / n).toFixed(2));
});

test('quicksim returns plausible results incl. KO handling', () => {
  const L = G.leagues.ENG2; let g = 0, n = 0; for (let i = 0; i < 400; i++) { const h = R.pick(L.clubIds), a = R.pick(L.clubIds); if (h === a) continue; const r = quick.simulate(G, fx(h, a)); g += r.hg + r.ag; n++; assert.equal(r.scorers.length, r.hg + r.ag); }
  assert.ok(g / n > 2.2 && g / n < 3.3);
  for (let i = 0; i < 100; i++) { const r = quick.simulate(G, fx(L.clubIds[0], L.clubIds[1], { ko: true })); assert.ok(r.winner != null); }
});

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
