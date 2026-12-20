// Simplified UEFA competitions (UCL/UEL/UECL, 36-team league phase), UEFA Super Cup, Club World Cup. Owner: WORLD
//
// "Simplified Europe": no qualifying rounds. Entrants come from league positions of the playable top flights, domestic
// cup winners (UEL), title holders, and the strongest clubs of cupOnly countries (per-country quotas, best clubs by strength).
import { R } from '../core/rng.js';
import { sum } from '../core/util.js';
import { fmt } from '../core/date.js';
import { wk, EURO_WEEKS } from './grid.js';
import * as cups from './cups.js';
import * as finance from './finance.js';
import { addFixture, applyToTable, sortTable, makeRound, settleTie, msg, involvesUser, cname, clubStrength, koName } from './competitions.js';

/** Competition meta: size, matches, prize money (euros). */
export const EURO = {
  UCL: { name: 'UEFA Champions League', md: 8, days: [1, 2], final: [37, 5], cross: false,
    prize: { part: 18620000, win: 2100000, draw: 700000, pos: 275000, r16: 11000000, qf: 12500000, sf: 15000000, fin: 18500000, champ: 6500000 } },
  UEL: { name: 'UEFA Europa League', md: 8, days: [3], final: [36, 2], cross: false,
    prize: { part: 4310000, win: 450000, draw: 150000, pos: 60000, r16: 1700000, qf: 2400000, sf: 4000000, fin: 7000000, champ: 5000000 } },
  UECL: { name: 'UEFA Conference League', md: 6, days: [3], final: [37, 2], cross: true,
    prize: { part: 3170000, win: 400000, draw: 133000, pos: 40000, r16: 1000000, qf: 1300000, sf: 2500000, fin: 5000000, champ: 4000000 } },
};
const LP_WEEKS = EURO_WEEKS.slice(0, 8), UECL_WEEKS = [EURO_WEEKS[0], EURO_WEEKS[1], EURO_WEEKS[2], EURO_WEEKS[3], EURO_WEEKS[4], EURO_WEEKS[5]];
const KO_WEEKS = [[23, 24], [26, 27], [30, 31], [33, 34]];   // playoff, R16, QF, SF
const euroSeed = (G, id) => { const c = G.clubs[id]; return (c.euroCoef || 0) * 3 + c.prestige + (c.strength0 || 0) * 0.01; };

// ---------------------------------------------------------------- qualification
const topFlights = G => Object.values(G.leagues).filter(L => L.kind === 'playable' && L.tier === 1 && L.europe && (L.europe.ucl + L.europe.uel + L.europe.uecl) > 0);

function leagueOrder(G, L, orders) {
  if (orders?.[L.id]) return orders[L.id];
  return [...L.clubIds].filter(id => G.clubs[id]).sort((a, b) => (G.clubs[b].prestige - G.clubs[a].prestige) || ((G.clubs[b].strength0 ?? 0) - (G.clubs[a].strength0 ?? 0)));
}

/** Build entrant lists. orders = {leagueId:[club ids by final position]}, cupWinners = {leagueId: clubId}, holders = {UCL,UEL}. */
export function buildEntrants(G, orders, cupWinners, holders = {}) {
  const q = { UCL: [], UEL: [], UECL: [] }, taken = new Set();
  const put = (k, id) => { if (id != null && G.clubs[id] && !taken.has(id)) { q[k].push(id); taken.add(id); return true; } return false; };
  for (const L of topFlights(G)) {
    const order = leagueOrder(G, L, orders), { ucl, uel, uecl } = L.europe;
    let n = 0; for (const id of order) { if (n >= ucl) break; if (put('UCL', id)) n++; }
    let left = uel; if (cupWinners?.[L.id] != null && put('UEL', cupWinners[L.id])) left--;
    for (const id of order) { if (left <= 0) break; if (put('UEL', id)) left--; }
    let l3 = uecl; for (const id of order) { if (l3 <= 0) break; if (put('UECL', id)) l3--; }
  }
  const strip = id => { for (const k of ['UEL', 'UECL']) { const i = q[k].indexOf(id); if (i >= 0) q[k].splice(i, 1); } };
  if (holders.UCL != null && G.clubs[holders.UCL] && !q.UCL.includes(holders.UCL)) { strip(holders.UCL); q.UCL.push(holders.UCL); taken.add(holders.UCL); }
  if (holders.UEL != null && G.clubs[holders.UEL] && !q.UCL.includes(holders.UEL) && !q.UEL.includes(holders.UEL)) { strip(holders.UEL); q.UEL.push(holders.UEL); taken.add(holders.UEL); }
  // fill from cupOnly countries (best clubs per country, quotas by country strength), then next-best playable clubs
  const need = { UCL: 36 - q.UCL.length, UEL: 36 - q.UEL.length, UECL: 36 - q.UECL.length };
  const countries = [];
  for (const L of Object.values(G.leagues)) {
    if (L.kind !== 'cupOnly') continue;
    const cl = L.clubIds.filter(id => G.clubs[id] && !taken.has(id)).map(id => ({ id, v: clubStrength(G, id) + 0.25 * G.clubs[id].prestige, country: L.id })).sort((a, b) => b.v - a.v);
    if (cl.length) countries.push({ id: L.id, cl, top: cl.slice(0, 3).reduce((s, x) => s + x.v, 0) / Math.min(3, cl.length) });
  }
  countries.sort((a, b) => b.top - a.top);
  const cap = i => (i < 4 ? 4 : i < 8 ? 4 : i < 12 ? 3 : 2);
  const total = need.UCL + need.UEL + need.UECL;
  let cands = [];
  for (let off = 0; off < 12; off++) {   // widen per-country quotas until enough clubs exist
    cands = []; countries.forEach((c, i) => cands.push(...c.cl.slice(0, cap(i) + off)));
    if (cands.length >= total) break;
  }
  cands.sort((a, b) => b.v - a.v);
  let pick = cands.slice(0, total);
  if (pick.length < total) {   // not enough cupOnly clubs: next-best playable clubs
    const have = new Set(pick.map(x => x.id));
    const extra = [];
    for (const L of Object.values(G.leagues)) if (L.kind === 'playable') for (const id of L.clubIds) if (!taken.has(id) && !have.has(id)) extra.push({ id, v: clubStrength(G, id) * 0.8 + 0.2 * G.clubs[id].prestige - 5 });
    extra.sort((a, b) => b.v - a.v); pick = pick.concat(extra.slice(0, total - pick.length));
  }
  const used = new Set();
  const takeFor = (k, count, onePerCountry) => {
    const ctry = new Set();
    for (const x of pick) {
      if (count <= 0) break; if (used.has(x.id)) continue;
      const cc = G.clubs[x.id].country; if (onePerCountry && ctry.has(cc)) continue;
      q[k].push(x.id); used.add(x.id); ctry.add(cc); count--;
    }
  };
  takeFor('UCL', need.UCL, true); takeFor('UCL', 36 - q.UCL.length, false);
  takeFor('UEL', 36 - q.UEL.length, false); takeFor('UECL', 36 - q.UECL.length, false);
  return q;
}

/** Season-1 approximation: rank by prestige within each league; the cup winner is the best club outside the UCL places. */
export function approxQualification(G) {
  const cw = {};
  for (const L of topFlights(G)) { const o = leagueOrder(G, L, null); cw[L.id] = o[L.europe.ucl] ?? null; }
  return buildEntrants(G, null, cw, {});
}
/** Compute qualification for the NEXT season from the season that is ending (call before comps are cleared). */
export function computeQualification(G) {
  const orders = {}, cw = {};
  for (const L of topFlights(G)) {
    const lc = G.comps[`${L.id}-${G.season}`];
    if (lc) { const rows = lc.final ? lc.final : sortTable(G, lc, lc.table).map(r => r.clubId); orders[L.id] = rows; }
    const spec = cups.SPECS.find(s => !s.league && s.leagues.includes(L.id) && s.key !== 'EFLCUP' && s.key !== 'TACALIGA');
    if (spec) cw[L.id] = G.comps[`${spec.key}-${G.season}`]?.winner ?? null;
  }
  const holders = { UCL: G.comps[`UCL-${G.season}`]?.winner ?? null, UEL: G.comps[`UEL-${G.season}`]?.winner ?? null };
  const q = buildEntrants(G, orders, cw, holders);
  G.qualif = { season: G.season + 1, ...q, holders, super: cups.computeSupers(G) };
  return G.qualif;
}

// ---------------------------------------------------------------- league phase draw
function bijection(srcs, dsts, ok) {
  let nodes = 0;
  const part = new Map(), used = new Set(), left = new Set(srcs);
  const rec = () => {
    if (!left.size) return true;
    if (++nodes > 2500) return false;
    let bs = null, bo = null;
    for (const s of left) {   // most-constrained source first
      const o = dsts.filter(d => !used.has(d) && ok(s, d, part));
      if (!bo || o.length < bo.length) { bs = s; bo = o; if (!o.length) return false; }
    }
    left.delete(bs);
    for (const d of R.shuffle(bo)) { part.set(bs, d); used.add(d); if (rec()) return true; part.delete(bs); used.delete(d); }
    left.add(bs);
    return false;
  };
  return rec() ? part : null;
}
function drawMatches(G, pots, crossOnly) {
  const country = id => G.clubs[id].country, viol = (a, b) => (country(a) === country(b) ? 1 : 0);
  const count = part => { let v = 0; for (const [a, b] of part) v += viol(a, b); return v; };
  const comps = [];
  for (let i = 0; i < 4; i++) for (let j = i; j < 4; j++) { if (i === j && crossOnly) continue; comps.push([i, j]); }
  const matches = [];
  for (const [i, j] of comps) {
    let done = null;
    for (const budget of [0, 1, 2, 3, 5, 9, 99]) {
      for (let t = 0; t < (budget === 0 ? 12 : 6) && !done; t++) {
        let res = [];
        if (i === j) {
          const pi = bijection(pots[i], pots[i], (a, b, part) => a !== b && part.get(b) !== a && count(part) + viol(a, b) <= budget);
          if (!pi) continue;
          for (const [a, b] of pi) res.push([a, b]);
        } else {
          const pi = bijection(pots[i], pots[j], (a, b, part) => count(part) + viol(a, b) <= budget); if (!pi) continue;
          const used = count(pi), inv = new Map([...pi].map(([a, b]) => [b, a]));
          const sg = bijection(pots[j], pots[i], (b, a, part) => inv.get(b) !== a && used + count(part) + viol(a, b) <= budget); if (!sg) continue;
          for (const [a, b] of pi) res.push([a, b]); for (const [b, a] of sg) res.push([b, a]);
        }
        done = res;
      }
      if (done) break;
    }
    matches.push(...(done || []));
  }
  return matches;
}
/** Split matches (edges) into n matchdays where every team plays once (randomised perfect-matching extraction). */
function colourMatches(matches, ids, nMD) {
  for (let attempt = 0; attempt < 400; attempt++) {
    const alive = new Set(matches.map((_, i) => i)), adj = new Map(ids.map(id => [id, []]));
    matches.forEach((m, i) => { adj.get(m[0]).push(i); adj.get(m[1]).push(i); });
    const days = []; let ok = true;
    for (let md = 0; md < nMD && ok; md++) {
      const matched = new Set(), chosen = []; let nodes = 0;
      const rec = () => {
        if (++nodes > 4000) return false;
        let bv = null, bl = null;
        for (const v of ids) {
          if (matched.has(v)) continue;
          const l = adj.get(v).filter(e => alive.has(e) && !matched.has(matches[e][0] === v ? matches[e][1] : matches[e][0]));
          if (!bl || l.length < bl.length) { bv = v; bl = l; if (l.length === 0) return false; }
        }
        if (bv == null) return true;
        for (const e of R.shuffle(bl)) {
          matched.add(matches[e][0]); matched.add(matches[e][1]); chosen.push(e);
          if (rec()) return true;
          matched.delete(matches[e][0]); matched.delete(matches[e][1]); chosen.pop();
        }
        return false;
      };
      if (rec()) { for (const e of chosen) alive.delete(e); days.push(chosen.map(e => matches[e])); } else ok = false;
    }
    if (ok) return days;
  }
  return null;
}

// ---------------------------------------------------------------- build competitions
function entrantsFor(G) {
  const q = G.qualif;
  return q && q.season === G.season ? q : approxQualification(G);
}

/** Create UCL, UEL, UECL and the UEFA Super Cup for the season. */
export function setupEurope(G) {
  const q = entrantsFor(G);
  const yy = String(G.season + 1).slice(2);
  for (const key of ['UCL', 'UEL', 'UECL']) {
    const meta = EURO[key], ids = q[key].filter(id => G.clubs[id]);
    if (ids.length < 8) continue;
    const comp = { id: `${key}-${G.season}`, key, type: 'europe', name: `${meta.name} ${G.season}/${yy}`, season: G.season, clubIds: [...ids], table: {}, rounds: [],
      plan: [], fixtureIds: [], scorers: {}, stage: 'league', total: 0, played: 0, winner: null, done: false, leagueIds: [], pos: {} };
    for (const id of ids) comp.table[id] = { p: 0, w: 0, d: 0, l: 0, gf: 0, ga: 0, pts: 0, form: [] };
    G.comps[comp.id] = comp;
    const sorted = [...ids].sort((a, b) => euroSeed(G, b) - euroSeed(G, a)), size = Math.ceil(sorted.length / 4);
    comp.pots = [0, 1, 2, 3].map(i => sorted.slice(i * size, (i + 1) * size));
    let days = null;
    if (ids.length === 36) {
      for (let t = 0; t < 12 && !days; t++) { const ms = drawMatches(G, comp.pots, meta.cross); if (ms.length === (meta.md * 36) / 2) days = colourMatches(ms, ids, meta.md); }
    }
    if (!days) days = fallbackDays(G, ids, meta.md);
    const weeks = key === 'UECL' ? UECL_WEEKS : LP_WEEKS;
    days.forEach((dm, d) => {
      for (const [h, a] of dm) {
        const dd = meta.days.length === 1 ? meta.days[0] : R.pick(meta.days);
        const f = addFixture(G, { date: wk(G.season, weeks[d], dd), compId: comp.id, round: `Matchday ${d + 1}`, home: h, away: a, md: d + 1 });
        comp.total++;
      }
    });
    // knockout plan
    const dayArr = meta.days.map(d => d);
    const mk = (k1, k2) => ({ d1: dayArr.map(d => wk(G.season, k1, d)), d2: dayArr.map(d => wk(G.season, k2, d)) });
    comp.plan = [
      { ...mk(...KO_WEEKS[0]), legs: 2, name: 'Knockout play-offs', short: 'Play-off' },
      { ...mk(...KO_WEEKS[1]), legs: 2, name: 'Round of 16', short: 'R16' },
      { ...mk(...KO_WEEKS[2]), legs: 2, name: 'Quarter-finals', short: 'QF' },
      { ...mk(...KO_WEEKS[3]), legs: 2, name: 'Semi-finals', short: 'SF' },
      { d1: wk(G.season, meta.final[0], meta.final[1]), legs: 1, neutral: true, name: 'Final', short: 'Final' },
    ];
    if (involvesUser(G, ...ids)) {
      const u = G.userClubId, own = comp.fixtureIds.map(i => G.fixtures[i]).filter(f => f.home === u || f.away === u);
      msg(G, { type: 'europe', title: `${meta.name}: league phase draw`, body: `${cname(G, u)} play ${own.length} league-phase matches. First: ${own.length ? `${cname(G, own[0].home === u ? own[0].away : own[0].home)} on ${fmt(own[0].date)}` : 'TBC'}.` });
    }
  }
  setupSuperCup(G);
}

function fallbackDays(G, ids, nMD) {
  // degenerate sizes: simple round robin truncated to nMD matchdays
  const t = R.shuffle([...ids]); if (t.length % 2) t.push(-1);
  const days = [];
  for (let r = 0; r < Math.min(nMD, t.length - 1); r++) {
    const d = [];
    for (let i = 0; i < t.length / 2; i++) { const a = t[i], b = t[t.length - 1 - i]; if (a !== -1 && b !== -1) d.push((r + i) % 2 ? [a, b] : [b, a]); }
    days.push(d); t.splice(1, 0, t.pop());
  }
  return days;
}

function setupSuperCup(G) {
  const hist = G.history?.seasons?.[G.history.seasons.length - 1];
  const ucl = G.comps[`UCL-${G.season}`], uel = G.comps[`UEL-${G.season}`]; if (!ucl || !uel) return;
  let a = hist?.winners?.UCL ?? null, b = hist?.winners?.UEL ?? null;
  const best = c => [...c.clubIds].sort((x, y) => euroSeed(G, y) - euroSeed(G, x));
  if (a == null || !G.clubs[a]) a = best(ucl)[0];
  if (b == null || !G.clubs[b] || b === a) b = best(uel)[0];
  const comp = { id: `UEFASUPER-${G.season}`, key: 'UEFASUPER', type: 'supercup', name: `UEFA Super Cup ${G.season}`, season: G.season, clubIds: [a, b], rounds: [],
    plan: [{ d1: wk(G.season, -4, 2), legs: 1, neutral: true, name: 'Final' }], pending: [], fixtureIds: [], scorers: {}, winner: null, done: false, lf: 3, leagueIds: [], drawFixed: true };
  G.comps[comp.id] = comp;
  const rd = makeRound(G, comp, 'Final', [[a, b]], { d1: comp.plan[0].d1, neutral: true });
  if (involvesUser(G, a, b)) msg(G, { type: 'cup', title: 'UEFA Super Cup', body: `${cname(G, a)} v ${cname(G, b)} on ${fmt(rd.date)}.` });
}

// ---------------------------------------------------------------- results
const pts = (G, c, id, n) => { const k = G.clubs[id]; if (k) k.euroSeasonPts = (k.euroSeasonPts || 0) + n; };

/** Result hook for UEFA competitions and the Club World Cup. */
export function onResult(G, f, comp) {
  if (comp.type === 'cwc') return onCwc(G, f, comp);
  const meta = EURO[comp.key], P = meta.prize;
  if (f.ri == null) {   // league phase
    const { hg, ag } = f.result;
    applyToTable(comp.table, f.home, f.away, hg, ag); comp.played++;
    const w = hg > ag ? f.home : ag > hg ? f.away : null;
    if (w != null) { finance.addPrize(G, w, P.win, comp.key + ' win'); pts(G, comp, w, 2); } else { finance.addPrize(G, f.home, P.draw, comp.key); finance.addPrize(G, f.away, P.draw, comp.key); pts(G, comp, f.home, 1); pts(G, comp, f.away, 1); }
    if (comp.played >= comp.total && comp.stage === 'league') finishLeaguePhase(G, comp);
    return null;
  }
  const r = settleTie(G, comp, f); if (!r) return null;
  const { tie, roundDone } = r, last = f.ri === comp.plan.length - 1 || comp.rounds[f.ri].name === 'Final';
  if (involvesUser(G, tie.loser)) msg(G, { type: 'europe', title: `${meta.name}: ${last ? 'beaten in the final' : 'knocked out'}`, body: `${cname(G, tie.winner)} progress at the expense of ${cname(G, tie.loser)}.` });
  else if (involvesUser(G, tie.winner) && !last) msg(G, { type: 'europe', title: `${meta.name}: through to the next round`, body: `Beat ${cname(G, tie.loser)}.` });
  if (last) {
    comp.winner = tie.winner; comp.runnerUp = tie.loser; comp.done = true;
    finance.addPrize(G, tie.winner, P.champ, comp.key + ' winners'); pts(G, comp, tie.winner, 1);
    if (involvesUser(G, tie.winner)) msg(G, { type: 'title', title: `${meta.name} winners!`, body: `${cname(G, tie.winner)} are champions of Europe.` });
    else msg(G, { type: 'news', title: `${cname(G, tie.winner)} win the ${meta.name}`, body: `Beat ${cname(G, tie.loser)} in the final.` });
  } else if (roundDone) nextKO(G, comp);
  return null;
}

function finishLeaguePhase(G, comp) {
  const meta = EURO[comp.key], P = meta.prize;
  const rows = sortTable(G, comp, comp.table, true);
  comp.final = rows.map(r => r.clubId); comp.stage = 'knockout';
  comp.pos = {}; rows.forEach((r, i) => { comp.pos[r.clubId] = i + 1; });
  rows.forEach((r, i) => { finance.addPrize(G, r.clubId, (rows.length - i) * P.pos, comp.key + ' league phase'); finance.addPrize(G, r.clubId, P.part, comp.key + ' participation'); });
  const ids = comp.final;
  if (G.userClubId != null && ids.includes(G.userClubId)) {
    const p = comp.pos[G.userClubId];
    msg(G, { type: 'europe', title: `${meta.name}: league phase finished ${p}${['st', 'nd', 'rd'][p - 1] || 'th'}`, body: p <= 8 ? 'You go straight into the round of 16.' : p <= 24 ? 'You are in the knockout play-offs.' : 'You are eliminated.' });
  }
  const pairs = [];
  for (let k = 0; k < 8; k++) pairs.push([ids[23 - k], ids[8 + k]]);   // unseeded hosts leg 1, seeded hosts leg 2
  const pl = comp.plan[0];
  makeRound(G, comp, pl.name, pairs, { d1: pl.d1, d2: pl.d2, legs: 2, shortName: pl.short });
  announce(G, comp, comp.rounds[0]);
}

function announce(G, comp, rd) {
  const u = G.userClubId; if (u == null) return;
  const tie = rd.ties.find(t => t.a === u || t.b === u); if (!tie) return;
  const opp = tie.a === u ? tie.b : tie.a, f = G.fixtures[tie.f[0]];
  msg(G, { type: 'europe', title: `${EURO[comp.key]?.name ?? comp.name}: ${rd.name}`, body: `You face ${cname(G, opp)}. First leg ${f.neutral ? 'at a neutral venue' : f.home === u ? 'at home' : 'away'} on ${fmt(f.date)}.` });
}

function nextKO(G, comp) {
  const P = EURO[comp.key].prize, ri = comp.rounds.length, prev = comp.rounds[ri - 1], pl = comp.plan[ri];
  let pairs = [];
  const hostSecond = (x, y) => ((comp.pos[x] ?? 99) > (comp.pos[y] ?? 99) ? [x, y] : [y, x]);   // worse seed hosts leg 1
  if (ri === 1) {
    const order = [1, 8, 4, 5, 3, 6, 2, 7];
    for (const s of order) { const top = comp.final[s - 1], pw = prev.ties[8 - s].winner; pairs.push([pw, top]); }
  } else {
    const w = prev.ties.map(t => t.winner);
    for (let i = 0; i + 1 < w.length; i += 2) pairs.push(pl.legs === 2 ? hostSecond(w[i], w[i + 1]) : [w[i], w[i + 1]]);
  }
  const stagePrize = [0, P.r16, P.qf, P.sf, P.fin][ri];
  const name = pl.name;
  makeRound(G, comp, name, pairs, { d1: pl.d1, d2: pl.d2, legs: pl.legs, neutral: !!pl.neutral, shortName: pl.short });
  for (const [a, b] of pairs) for (const id of [a, b]) { finance.addPrize(G, id, stagePrize, `${comp.key} ${name}`); pts(G, comp, id, 1); }
  announce(G, comp, comp.rounds[ri]);
}

/** Roll coefficient points into the rolling 5-season euroCoef (season rollover). */
export function rollCoefficients(G) {
  for (const c of Object.values(G.clubs)) {
    if (c.euroSeasonPts == null && !c.euroPts) continue;
    const arr = c.euroPts || []; arr.push(c.euroSeasonPts || 0); while (arr.length > 5) arr.shift();
    c.euroPts = arr; c.euroCoef = sum(arr); c.euroSeasonPts = 0;
  }
}

// ---------------------------------------------------------------- Club World Cup
/** FIFA Club World Cup: 32 teams (12 European by seed, 20 from pool leagues), June of the season ending in 2029, 2033, ... */
export function setupCWC(G) {
  if ((G.season + 1) % 4 !== 1) return null;
  const eu = [], perC = {};
  const holders = [G.comps[`UCL-${G.season}`]?.winner, G.comps[`UEL-${G.season}`]?.winner].filter(x => x != null);
  const cand = [];
  for (const L of Object.values(G.leagues)) if (L.kind === 'playable') for (const id of L.clubIds) cand.push(id);
  cand.sort((a, b) => euroSeed(G, b) - euroSeed(G, a));
  for (const id of [...holders, ...cand]) { if (eu.length >= 12) break; const cc = G.clubs[id].country; if (eu.includes(id) || (perC[cc] || 0) >= 4) continue; eu.push(id); perC[cc] = (perC[cc] || 0) + 1; }
  const others = [], perL = {};
  const pool = [];
  for (const lid of ['LIB', 'SUD', 'KSA1', 'MEX1', 'USA1', 'BRA1', 'ARG1', 'UAE1', 'CHN1', 'KOR1', 'COL1']) { const L = G.leagues[lid]; if (L) for (const id of L.clubIds) if (G.clubs[id]) pool.push({ id, lid, v: (G.clubs[id].strength0 || 50) + G.clubs[id].prestige * 0.3 }); }
  pool.sort((a, b) => b.v - a.v);
  for (const x of pool) { if (others.length >= 20) break; if ((perL[x.lid] || 0) >= 4) continue; others.push(x.id); perL[x.lid] = (perL[x.lid] || 0) + 1; }
  for (const x of pool) { if (others.length >= 20) break; if (!others.includes(x.id)) others.push(x.id); }
  const all = [...eu, ...others];
  if (all.length < 32) return null;
  const sorted = all.sort((a, b) => euroSeed(G, b) - euroSeed(G, a)), pots = [0, 1, 2, 3].map(i => R.shuffle(sorted.slice(i * 8, i * 8 + 8)));
  const Y = G.season + 1, letters = 'ABCDEFGH'.split('');
  const comp = { id: `CWC-${G.season}`, key: 'CWC', type: 'cwc', name: `FIFA Club World Cup ${Y}`, season: G.season, clubIds: [...all], rounds: [], plan: [], fixtureIds: [], scorers: {},
    groups: {}, groupTotal: 0, groupPlayed: 0, winner: null, done: false, leagueIds: [], pos: {} };
  G.comps[comp.id] = comp;
  const mdDates = [`${Y}-06-09`, `${Y}-06-13`, `${Y}-06-17`];
  letters.forEach((g, i) => {
    const t = pots.map(p => p[i]); comp.groups[g] = { clubIds: t, table: Object.fromEntries(t.map(id => [id, { p: 0, w: 0, d: 0, l: 0, gf: 0, ga: 0, pts: 0, form: [] }])) };
    const sch = [[[0, 1], [2, 3]], [[0, 2], [1, 3]], [[0, 3], [1, 2]]];
    sch.forEach((md, d) => md.forEach(([x, y]) => { const f = addFixture(G, { date: mdDates[d], compId: comp.id, round: `Group ${g} MD${d + 1}`, home: t[x], away: t[y], neutral: true, md: d + 1 }); f.group = g; comp.groupTotal++; }));
  });
  comp.plan = [
    { d1: `${Y}-06-21`, legs: 1, neutral: true, name: 'Round of 16', short: 'R16' }, { d1: `${Y}-06-24`, legs: 1, neutral: true, name: 'Quarter-finals', short: 'QF' },
    { d1: `${Y}-06-27`, legs: 1, neutral: true, name: 'Semi-finals', short: 'SF' }, { d1: `${Y}-06-30`, legs: 1, neutral: true, name: 'Final', short: 'Final' }];
  if (involvesUser(G, ...all)) msg(G, { type: 'cup', title: 'FIFA Club World Cup', body: `${cname(G, G.userClubId)} will play in the Club World Cup in June ${Y}.` });
  return comp;
}

function onCwc(G, f, comp) {
  const P = 800000;
  if (f.group) {
    const g = comp.groups[f.group];
    applyToTable(g.table, f.home, f.away, f.result.hg, f.result.ag); comp.groupPlayed++;
    const w = f.result.hg > f.result.ag ? f.home : f.result.ag > f.result.hg ? f.away : null;
    finance.addPrize(G, w ?? f.home, w != null ? 2000000 : 700000, 'CWC'); if (w == null) finance.addPrize(G, f.away, 700000, 'CWC');
    if (comp.groupPlayed >= comp.groupTotal) {
      const adv = {}; for (const k of Object.keys(comp.groups)) adv[k] = sortTable(G, comp, comp.groups[k].table, true).slice(0, 2).map(r => r.clubId);
      const pairs = [], L = Object.keys(adv);
      for (let i = 0; i < L.length; i += 2) { pairs.push([adv[L[i]][0], adv[L[i + 1]][1]]); pairs.push([adv[L[i + 1]][0], adv[L[i]][1]]); }
      const pl = comp.plan[0]; makeRound(G, comp, pl.name, pairs, { d1: pl.d1, neutral: true, shortName: pl.short });
      announce(G, comp, comp.rounds[0]);
    }
    return null;
  }
  const r = settleTie(G, comp, f); if (!r) return null;
  const { tie, roundDone } = r, ri = f.ri, last = ri === comp.plan.length - 1;
  finance.addPrize(G, tie.winner, 2500000 * (ri + 1), 'CWC');
  if (involvesUser(G, tie.loser)) msg(G, { type: 'cup', title: 'Club World Cup: eliminated', body: `${cname(G, tie.winner)} knocked you out.` });
  if (last) {
    comp.winner = tie.winner; comp.runnerUp = tie.loser; comp.done = true;
    if (involvesUser(G, tie.winner)) msg(G, { type: 'title', title: 'Club World Cup winners!', body: 'You are world champions.' });
    else msg(G, { type: 'news', title: `${cname(G, tie.winner)} win the Club World Cup`, body: '' });
  } else if (roundDone) {
    const w = comp.rounds[ri].ties.map(t => t.winner), pairs = [];
    for (let i = 0; i + 1 < w.length; i += 2) pairs.push([w[i], w[i + 1]]);
    const pl = comp.plan[ri + 1]; makeRound(G, comp, pl.name, pairs, { d1: pl.d1, neutral: true, shortName: pl.short });
    announce(G, comp, comp.rounds[ri + 1]);
  }
  return null;
}
