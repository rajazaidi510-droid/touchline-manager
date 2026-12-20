// Multi-season integration run. Usage: node tests/seasons.mjs [seasons] [userClubName]
import fs from 'node:fs';
import { newGame } from '../src/core/state.js';
import { advanceDay, userFixtureToday, playUserMatch, prepareUserTactic } from '../src/core/game.js';
import * as competitions from '../src/world/competitions.js';
import { ovr } from '../src/engine/ratings.js';
const data = { players: JSON.parse(fs.readFileSync('data/players.json')), world: JSON.parse(fs.readFileSync('data/world.json')) };
const N = +(process.argv[2] || 1), uname = process.argv[3];
const uc = uname ? data.world.clubs.find(c => c.name === uname)?.id : null;
const G = newGame(data, { userClubId: uc, seed: 7 });
const t0 = Date.now(); let days = 0, errs = 0;
const startSeason = G.season;
const summary = s => {
  const out = [];
  for (const L of ['ENG1','ESP1','ITA1','GER1','FRA1','POR1','NED1','TUR1','BEL1','ENG2']) {
    const id = `${L}-${s}`; if (!G.comps[id]) continue;
    const t = competitions.table(G, id);
    out.push(`${L}: 1.${G.clubs[t[0].clubId].name} ${t[0].pts} | 2.${G.clubs[t[1].clubId].name} ${t[1].pts} | 3.${G.clubs[t[2].clubId].name} ${t[2].pts} | last ${G.clubs[t.at(-1).clubId].name} ${t.at(-1).pts}`);
  }
  return out.join('\n');
};
let snap = null;
while (G.season < startSeason + N) {
  if (G.date.endsWith('-06-29')) snap = summary(G.season);
  const uf = userFixtureToday(G);
  if (uf) { try { playUserMatch(G, uf.id, prepareUserTactic(G)); } catch (e) { errs++; console.error(e); break; } }
  G.inbox.forEach(m => m.read = true);
  try { advanceDay(G); } catch (e) { errs++; console.error('ERR', G.date, e); break; }
  days++;
  if (G.date.endsWith('-07-01')) {
    const h = G.history.seasons.at(-1);
    console.log(`=== Season ${G.season - 1} done in ${((Date.now() - t0) / 1000).toFixed(1)}s ===`);
    console.log(snap);
    if (h) console.log('Winners:', Object.entries(h.winners || {}).map(([k, v]) => `${k}:${G.clubs[v]?.name}`).join(', '));
    const top = Object.values(G.players).sort((a, b) => ovr(b) - ovr(a)).slice(0, 8).map(p => `${p.name} ${ovr(p)}`).join(', ');
    console.log('Top players:', top, '| population', Object.keys(G.players).length);
    console.log('Big transfers:', G.market.history.filter(t => t.season === G.season - 1 || true).sort((a, b) => (b.fee || 0) - (a.fee || 0)).slice(0, 5).map(t => `${G.players[t.playerId]?.name} ${Math.round((t.fee||0)/1e6)}M`).join(', '));
  }
}
console.log('days', days, 'errors', errs, 'total', ((Date.now() - t0) / 1000).toFixed(1), 's', 'saveSize MB', (JSON.stringify(G).length / 1e6).toFixed(1));
if (uc) { const c = G.clubs[uc]; console.log('user club', c.name, 'board', JSON.stringify(c.board), 'balance', c.balance, 'userClubId now', G.userClubId); }
