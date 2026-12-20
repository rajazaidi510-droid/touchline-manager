// Fast full-season check without the world loop (no transfers/development): double round-robin per league with AI tactics.
// Usage: node tests/season_fast.mjs <seed> [leagues comma list]  -> prints JSON rows in the same shape as tests/bias.mjs
import { R } from '../src/core/rng.js';
import { loadG } from './_load.mjs';
import * as M from '../src/engine/match.js';
import * as AI from '../src/engine/ai_tactics.js';
import * as T from '../src/engine/tactics.js';
const seed = +(process.argv[2] || 1);
const G = loadG(seed); R.seed(seed * 7919 + 1);
const LS = (process.argv[3] || 'ENG1,ESP1,ITA1,GER1,FRA1,POR1,NED1,TUR1,BEL1,ENG2').split(',');
const form = {}, goals = {}, games = {}; let fid = 1;
globalThis.__matchHook = (f, r, T2) => {
  for (const [i, cid] of [[0, f.home], [1, f.away]]) { const fm = (T2?.[i]?.tac || T2?.[i]?.base)?.formation || '?'; (form[cid] ||= {}); form[cid][fm] = (form[cid][fm] || 0) + 1; }
  const L = G.clubs[f.home].leagueId; goals[L] = (goals[L] || 0) + r.hg + r.ag; games[L] = (games[L] || 0) + 1;
};
const rows = [];
for (const lid of LS) {
  const L = G.leagues[lid]; if (!L) continue; const tab = {};
  for (const id of L.clubIds) tab[id] = { pts: 0, p: 0, gf: 0, ga: 0, s: T.teamStrength(G, id) };
  for (const h of L.clubIds) for (const a of L.clubIds) {
    if (h === a) continue; const f = { id: fid++, date: G.date, home: h, away: a, compId: 'cal' };
    const r = M.simulate(G, f, AI.chooseMatchTactic(G, h, f), AI.chooseMatchTactic(G, a, f), {});
    for (const [id, gf, ga] of [[h, r.hg, r.ag], [a, r.ag, r.hg]]) { const t = tab[id]; t.p++; t.gf += gf; t.ga += ga; t.pts += gf > ga ? 3 : gf === ga ? 1 : 0; }
  }
  for (const id of L.clubIds) { const c = G.clubs[id], m = G.managers[c.managerId] || {}; const fm = Object.entries(form[id] || {}).sort((x, y) => y[1] - x[1])[0]?.[0]; rows.push({ L: lid, club: c.name, ...tab[id], style: m.style, fm }); }
}
console.log(JSON.stringify({ rows, gpg: Object.fromEntries(Object.keys(goals).map(k => [k, +(goals[k] / games[k]).toFixed(2)])) }));
