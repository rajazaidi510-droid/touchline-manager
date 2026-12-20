// Full-season style/formation bias measurement. Usage: node tests/bias.mjs <seed>  -> prints JSON rows
import fs from 'node:fs';
import { newGame } from '../src/core/state.js';
import { advanceDay } from '../src/core/game.js';
import * as competitions from '../src/world/competitions.js';
const data = { players: JSON.parse(fs.readFileSync('data/players.json')), world: JSON.parse(fs.readFileSync('data/world.json')) };
const G = newGame(data, { seed: +process.argv[2] });
const form = {}; let goals = {}, games = {};
globalThis.__matchHook = (f, r, T) => {
  const c = G.comps[f.compId]; if (c?.type !== 'league') return;
  for (const [i, cid] of [[0, f.home], [1, f.away]]) { const fm = (T?.[i]?.tac || T?.[i]?.base)?.formation || '?'; (form[cid] ||= {}); form[cid][fm] = (form[cid][fm] || 0) + 1; }
  goals[c.leagueId] = (goals[c.leagueId] || 0) + r.hg + r.ag; games[c.leagueId] = (games[c.leagueId] || 0) + 1;
};
while (G.date < '2027-06-01') advanceDay(G);
const rows = [];
for (const L of ['ENG1','ESP1','ITA1','GER1','FRA1','POR1','NED1','TUR1','BEL1','ENG2']) {
  for (const r of competitions.table(G, `${L}-2026`)) {
    const c = G.clubs[r.clubId], m = G.managers[c.managerId] || {};
    const fm = Object.entries(form[r.clubId] || {}).sort((a, b) => b[1] - a[1])[0]?.[0];
    rows.push({ L, club: c.name, pts: r.pts, p: r.p, gf: r.gf, ga: r.ga, s: c.strength0, style: m.style, fm });
  }
}
console.log(JSON.stringify({ rows, gpg: Object.fromEntries(Object.keys(goals).map(k => [k, +(goals[k] / games[k]).toFixed(2)])) }));
