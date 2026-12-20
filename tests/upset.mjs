// Elite-vs-minnow upset check. Usage: node tests/upset.mjs [n=400]
import { R } from '../src/core/rng.js';
import { loadG, clubByName } from './_load.mjs';
import * as M from '../src/engine/match.js';
import * as AI from '../src/engine/ai_tactics.js';
const n = +(process.argv[2] || 400); const G = loadG(7); R.seed(99);
let fid = 1;
function run(hn, an) {
  const h = clubByName(G, hn), a = clubByName(G, an); if (!h || !a) return console.log('missing', hn, an);
  let w = 0, d = 0, l = 0, g = 0, ga = 0;
  for (let i = 0; i < n; i++) { const f = { id: fid++, date: G.date, home: h.id, away: a.id, compId: 'cal' }; const r = M.simulate(G, f, AI.chooseMatchTactic(G, h.id, f), AI.chooseMatchTactic(G, a.id, f), {}); if (r.hg > r.ag) w++; else if (r.hg === r.ag) d++; else l++; g += r.hg; ga += r.ag; }
  console.log(`${h.short} v ${a.short}: W ${(100 * w / n).toFixed(0)} D ${(100 * d / n).toFixed(0)} L ${(100 * l / n).toFixed(0)}  goals ${(g / n).toFixed(2)}-${(ga / n).toFixed(2)}`);
}
for (const [h, a] of [['Bayern', 'Paderborn'], ['Manchester City', 'Hull'], ['Real Madrid', 'Getafe'], ['Arsenal', 'Coventry'], ['Hull', 'Manchester City'], ['Brentford', 'Fulham']]) run(h, a);
