// Domestic cups, league cups, super cups, ENG2 playoff, Intercontinental Cup. Owner: WORLD
import { R } from '../core/rng.js';
import { diffDays, fmt } from '../core/date.js';
import { wk } from './grid.js';
import * as finance from './finance.js';
import { drawPairs, koName, makeRound, settleTie, msg, involvesUser, cname } from './competitions.js';

const REF = '2026-09-07';
/**
 * Domestic cups. weeks = week-grid slots (see calendar.js) of the non-final rounds (the last n are used for n+1 rounds),
 * fin = final slot {k week, d weekday 0=Mon}, day = weekday of ordinary rounds, lf = prize scale.
 */
export const SPECS = [
  { key: 'FACUP', name: 'FA Cup', leagues: ['ENG1', 'ENG2', 'ENG3'], weeks: [4, 9, 12, 17, 22, 29, 32], fin: { k: 36, d: 5 }, day: 1, neutralSF: true, lf: 1 },
  { key: 'EFLCUP', name: 'EFL Cup', leagues: ['ENG1', 'ENG2', 'ENG3'], weeks: [-4, -2, 2, 7, 14, 18], fin: { k: 25, d: 2 }, day: 2, lf: 0.5, league: true },
  { key: 'CDR', name: 'Copa del Rey', leagues: ['ESP1', 'ESP2'], weeks: [4, 9, 12, 21, 29, 32], fin: { k: 36, d: 6 }, day: 1, lf: 0.8 },
  { key: 'COPPA', name: 'Coppa Italia', leagues: ['ITA1', 'ITA2'], weeks: [2, 7, 12, 21, 29, 32], fin: { k: 36, d: 5 }, day: 2, lf: 0.7 },
  { key: 'DFBPOKAL', name: 'DFB-Pokal', leagues: ['GER1', 'GER2'], weeks: [4, 9, 12, 22, 29, 32], fin: { k: 36, d: 5 }, day: 1, lf: 0.75 },
  { key: 'CDF', name: 'Coupe de France', leagues: ['FRA1', 'FRA2'], weeks: [4, 9, 12, 22, 29, 32], fin: { k: 36, d: 6 }, day: 2, lf: 0.5 },
  { key: 'TACA', name: 'Taça de Portugal', leagues: ['POR1'], weeks: [12, 22, 29, 32], fin: { k: 36, d: 6 }, day: 1, lf: 0.3 },
  { key: 'TACALIGA', name: 'Taça da Liga', leagues: ['POR1'], weeks: [-1, 7, 14, 18], fin: { k: 25, d: 2 }, day: 2, lf: 0.2, league: true },
  { key: 'KNVB', name: 'KNVB Beker', leagues: ['NED1'], weeks: [9, 12, 22, 32], fin: { k: 36, d: 6 }, day: 1, lf: 0.25 },
  { key: 'BECUP', name: 'Belgian Cup', leagues: ['BEL1'], weeks: [4, 12, 22, 32], fin: { k: 36, d: 6 }, day: 2, lf: 0.2 },
  { key: 'TRCUP', name: 'Türkiye Kupası', leagues: ['TUR1'], weeks: [4, 12, 22, 32], fin: { k: 36, d: 6 }, day: 1, lf: 0.35 },
];
/** Super cups: n teams (2 = one match, 4 = semis + final); when = week-grid dates relative to league start (pre) or fixed weeks. */
export const SUPERS = [
  { key: 'COMSHIELD', name: 'FA Community Shield', league: 'ENG1', cup: 'FACUP', n: 2, pre: { back: 1, d: 6 }, lf: 1 },
  { key: 'SUPERCOPA', name: 'Supercopa de España', league: 'ESP1', cup: 'CDR', n: 4, fixed: { semis: [17, [1, 2]], final: [18, 2] }, lf: 0.8 },
  { key: 'SUPERCOPPA', name: 'Supercoppa Italiana', league: 'ITA1', cup: 'COPPA', n: 4, fixed: { semis: [14, [1, 2]], final: [15, 2] }, lf: 0.7 },
  { key: 'DFLSUPERCUP', name: 'DFL-Supercup', league: 'GER1', cup: 'DFBPOKAL', n: 2, pre: { back: 1, d: 5 }, lf: 0.75 },
  { key: 'TDC', name: 'Trophée des Champions', league: 'FRA1', cup: 'CDF', n: 2, pre: { back: 1, d: 5 }, lf: 0.5 },
  { key: 'SUPERTACA', name: 'Supertaça Cândido de Oliveira', league: 'POR1', cup: 'TACA', n: 2, pre: { back: 1, d: 5 }, lf: 0.3 },
  { key: 'JCS', name: 'Johan Cruijff Schaal', league: 'NED1', cup: 'KNVB', n: 2, pre: { back: 1, d: 6 }, lf: 0.25 },
  { key: 'BESUPER', name: 'Belgian Super Cup', league: 'BEL1', cup: 'BECUP', n: 2, pre: { back: 1, d: 5 }, lf: 0.2 },
  { key: 'TRSUPER', name: 'Turkish Super Cup', league: 'TUR1', cup: 'TRCUP', n: 2, pre: { back: 1, d: 5 }, lf: 0.35 },
];

/** Week-grid weeks occupied by a league's cups/super cups (league midweek rounds avoid them). */
export function blockedWeeks(G, L) {
  const s = new Set();
  for (const sp of SPECS) if (sp.leagues.includes(L.id)) { sp.weeks.forEach(k => s.add(k)); s.add(sp.fin.k); }
  for (const sp of SUPERS) if (sp.league === L.id && sp.fixed) { s.add(sp.fixed.semis[0]); s.add(sp.fixed.final[0]); }
  return s;
}

const kStartOf = (G, L) => {
  let sd = L.startDate; if (!sd) sd = Object.values(G.leagues).find(o => o.id === L.promoteTo)?.startDate || '2026-08-15';
  return Math.floor(diffDays(REF, sd) / 7);
};
const seedVal = (G, id) => (G.clubs[id]?.prestige ?? 0) + (G.clubs[id]?.strength0 ?? 0) * 0.01;
const cupWord = n => (n === 2 ? 'Final' : koName(n));

function compBase(G, spec, kind, ids) {
  const yy = String(G.season + 1).slice(2);
  return { id: `${spec.key}-${G.season}`, key: spec.key, type: kind, name: `${spec.name} ${G.season}/${yy}`, season: G.season, clubIds: [...ids], rounds: [], plan: [], pending: [],
    fixtureIds: [], scorers: {}, winner: null, runnerUp: null, done: false, lf: spec.lf ?? 1, leagueIds: spec.leagues || [spec.league] };
}

/** Build all domestic cups, league cups and super cups for the season. */
export function setupCups(G) {
  for (const spec of SPECS) {
    const ids = [];
    for (const lid of spec.leagues) { const L = G.leagues[lid]; if (L) for (const id of L.clubIds) if (G.clubs[id]) ids.push(id); }
    buildCup(G, spec, ids);
  }
  for (const sp of SUPERS) buildSuper(G, sp);
}

function buildCup(G, spec, ids) {
  const N = ids.length; if (N < 4) return null;
  const P = 2 ** Math.floor(Math.log2(N)), prelim = N > P, Rn = Math.log2(P) + (prelim ? 1 : 0);
  let weeks = [...spec.weeks]; while (weeks.length < Rn - 1) weeks.unshift(weeks[0] - 2);
  const used = weeks.slice(weeks.length - (Rn - 1));
  const comp = compBase(G, spec, 'cup', ids); comp.prelim = prelim; comp.P = P; comp.nRounds = Rn; comp.spec = spec.key;
  for (let i = 0; i < Rn; i++) {
    const fin = i === Rn - 1, s = prelim ? i - 1 : i, teams = fin ? 2 : (prelim && i === 0 ? 0 : P / 2 ** s);
    comp.plan.push({ d1: fin ? wk(G.season, spec.fin.k, spec.fin.d) : wk(G.season, used[i], spec.day), legs: 1,
      neutral: fin || (spec.neutralSF && teams === 4), name: prelim && i === 0 ? 'Preliminary round' : cupWord(teams) });
  }
  G.comps[comp.id] = comp;
  let play = ids;
  if (prelim) {
    const sorted = [...ids].sort((a, b) => seedVal(G, a) - seedVal(G, b));
    play = sorted.slice(0, 2 * (N - P)); comp.pending = sorted.slice(2 * (N - P));
  }
  startRound(G, comp, drawPairs(play), 0);
  return comp;
}

function startRound(G, comp, pairs, ri) {
  const pl = comp.plan[ri];
  const fix = d => (d <= G.date ? addDaysSafe(G.date, 3) : d);
  const d1 = Array.isArray(pl.d1) ? pl.d1.map(fix) : fix(pl.d1);
  const rd = makeRound(G, comp, pl.name, pairs, { d1, d2: pl.d2 ? (Array.isArray(pl.d2) ? pl.d2.map(fix) : fix(pl.d2)) : null, legs: pl.legs, neutral: pl.neutral });
  announceRound(G, comp, rd);
  return rd;
}
function addDaysSafe(d, n) { const x = new Date(d + 'T00:00:00Z'); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); }

function announceRound(G, comp, rd) {
  const u = G.userClubId; if (u == null) return;
  const tie = rd.ties.find(t => t.a === u || t.b === u); if (!tie) return;
  const f = G.fixtures[tie.f[0]], opp = tie.a === u ? tie.b : tie.a;
  const where = f.neutral ? 'at a neutral venue' : f.home === u ? 'at home' : 'away';
  msg(G, { type: 'cup', title: `${comp.name.replace(/ \d+\/\d+$/, '')}: ${rd.name}`, body: `You face ${cname(G, opp)} ${where} on ${fmt(f.date)}.` });
}

function roundPrize(comp, ri) {
  const base = 100000 * (comp.lf ?? 1), exp = Math.max(0, ri - (comp.prelim ? 1 : 0));
  return base * Math.pow(1.8, exp);
}

/** Result hook for every knockout-style competition (cups, super cups, playoff, Intercontinental). */
export function onResult(G, f, comp) {
  const r = settleTie(G, comp, f); if (!r) return null;
  const { tie, roundDone } = r, ri = f.ri, last = ri === comp.plan.length - 1;
  const nm = comp.name.replace(/ \d+\/\d+$/, '');
  finance.addPrize(G, tie.winner, roundPrize(comp, ri) * (comp.type === 'cup' ? 1 : 3), comp.key);
  if (involvesUser(G, tie.loser)) msg(G, { type: 'cup', title: last ? `${nm}: beaten in the final` : `Knocked out of the ${nm}`, body: `${cname(G, tie.winner)} won the tie against ${cname(G, tie.loser)}.` });
  else if (involvesUser(G, tie.winner) && !last) msg(G, { type: 'cup', title: `${nm}: you are through`, body: `${cname(G, tie.winner)} beat ${cname(G, tie.loser)}.` });
  if (last && tie.winner != null) {
    comp.winner = tie.winner; comp.runnerUp = tie.loser; comp.done = true;
    if (comp.type === 'cup') finance.addPrize(G, tie.winner, 1500000 * (comp.lf ?? 1), comp.key + ' winner');
    if (involvesUser(G, tie.winner)) msg(G, { type: 'title', title: `${nm} winners!`, body: `${cname(G, tie.winner)} lift the trophy after beating ${cname(G, tie.loser)}.` });
    else if (G.leagues[comp.leagueIds?.[0]]?.kind === 'playable' && comp.type !== 'playoff') msg(G, { type: 'news', title: `${cname(G, tie.winner)} win the ${nm}`, body: `Beat ${cname(G, tie.loser)} in the final.` });
  }
  if (roundDone && !last) advance(G, comp);
  return null;
}

/** Draw and create the next round once the current one is complete. */
export function advance(G, comp) {
  const rd = comp.rounds[comp.rounds.length - 1];
  const ri = comp.rounds.length;
  let teams = rd.ties.map(t => t.winner);
  let pairs;
  if (comp.prelim && ri === 1) teams = [...teams, ...comp.pending];
  if (comp.drawFixed) { pairs = []; for (let i = 0; i + 1 < teams.length; i += 2) pairs.push([teams[i], teams[i + 1]]); }
  else pairs = drawPairs(teams);
  startRound(G, comp, pairs, ri);
}

// ---------------------------------------------------------------- super cups
/** Entrants of a super cup: from G.qualif (real previous winners) or the season-1 approximation by prestige. */
export function superEntrants(G, sp) {
  const q = G.qualif;
  if (q && q.season === G.season && q.super?.[sp.key]) return q.super[sp.key];
  const L = G.leagues[sp.league]; if (!L) return [];
  const ranked = [...L.clubIds].filter(id => G.clubs[id]).sort((a, b) => seedVal(G, b) - seedVal(G, a));
  return ranked.slice(0, sp.n);   // season 1 approximation: champion = strongest, cup winner = second strongest (...top 4 for four-team cups)
}

/** Compute next season's super-cup entrants from the finishing season's results (call before comps are cleared). */
export function computeSupers(G) {
  const out = {};
  for (const sp of SUPERS) {
    const lc = G.comps[`${sp.league}-${G.season}`], cc = G.comps[`${sp.cup}-${G.season}`];
    if (!lc?.final) continue;
    const list = [];
    const add = id => { if (id != null && !list.includes(id)) list.push(id); };
    add(lc.winner);
    if (sp.n === 2) { add(cc?.winner); for (const id of lc.final) add(id); }
    else { add(lc.final[1]); add(cc?.winner); add(cc?.runnerUp); for (const id of lc.final) add(id); }
    out[sp.key] = list.slice(0, sp.n);
  }
  return out;
}

function buildSuper(G, sp) {
  const L = G.leagues[sp.league]; if (!L || L.kind !== 'playable') return;
  const ent = superEntrants(G, sp); if (ent.length < 2) return;
  const comp = compBase(G, { key: sp.key, name: sp.name, league: sp.league, lf: sp.lf }, 'supercup', ent);
  comp.spec = sp.key;
  G.comps[comp.id] = comp;
  if (sp.n === 2) {
    const k0 = kStartOf(G, L) - sp.pre.back;
    comp.plan.push({ d1: wk(G.season, k0, sp.pre.d), legs: 1, neutral: true, name: 'Final' });
    comp.drawFixed = true;
    startRound(G, comp, [[ent[0], ent[1]]], 0);
  } else {
    const [sk, sd] = sp.fixed.semis, [fk, fd] = sp.fixed.final;
    comp.plan.push({ d1: sd.map(d => wk(G.season, sk, d)), legs: 1, neutral: true, name: 'Semi-finals' });
    comp.plan.push({ d1: wk(G.season, fk, fd), legs: 1, neutral: true, name: 'Final' });
    comp.drawFixed = true;
    // seeds 1v4, 2v3 (champion / runner-up host the semi billing)
    startRound(G, comp, [[ent[0], ent[3] ?? ent[1]], [ent[1], ent[2] ?? ent[0]]].filter(p => p[0] !== p[1]), 0);
  }
}

// ---------------------------------------------------------------- ENG2 playoff
/** Create the Championship playoffs from the final league table rows (positions 3-6, two-legged semis, neutral final). */
export function setupPlayoff(G, leagueComp, rows) {
  if (rows.length < 6) return null;
  const L = G.leagues[leagueComp.leagueId];
  const spec = { key: `${L.id}PO`, name: `${L.name} Play-offs`, leagues: [L.id], lf: 0.8 };
  const comp = compBase(G, spec, 'cup', rows.slice(2, 6).map(r => r.clubId)); comp.playoff = true; comp.drawFixed = true; comp.kind = 'playoff';
  comp.plan.push({ d1: wk(G.season, 36, 3), d2: wk(G.season, 36, 6), legs: 2, neutral: false, name: 'Play-off semi-finals' });
  comp.plan.push({ d1: wk(G.season, 37, 6), legs: 1, neutral: true, name: 'Play-off final' });
  G.comps[comp.id] = comp;
  const s = rows.slice(2, 6).map(r => r.clubId);
  // higher seed hosts leg 2: first-listed team hosts leg 1
  startRound(G, comp, [[s[3], s[0]], [s[2], s[1]]], 0);
  return comp;
}

// ---------------------------------------------------------------- Intercontinental Cup
const NON_EUROPEAN = ['LIB', 'SUD', 'KSA1', 'MEX1', 'USA1', 'BRA1', 'ARG1', 'UAE1', 'CHN1', 'KOR1', 'COL1'];
/** Strongest non-European club in the pool leagues (by seed strength + prestige). */
export function bestNonEuropean(G, exclude = []) {
  let best = null, bv = -1;
  for (const lid of NON_EUROPEAN) {
    const L = G.leagues[lid]; if (!L) continue;
    for (const id of L.clubIds) { const c = G.clubs[id]; if (!c || exclude.includes(id)) continue; const v = (c.strength0 ?? 50) + c.prestige * 0.3; if (v > bv) { bv = v; best = id; } }
  }
  return best;
}
/** Intercontinental Cup: previous UCL winner (or strongest club in season 1) v best non-European club, December. */
export function setupIntercontinental(G) {
  const hist = G.history?.seasons?.[G.history.seasons.length - 1];
  let eu = hist?.winners?.UCL ?? null;
  if (eu == null || !G.clubs[eu]) {
    let bv = -1; for (const L of Object.values(G.leagues)) if (L.kind === 'playable') for (const id of L.clubIds) { const v = seedVal(G, id); if (v > bv) { bv = v; eu = id; } }
  }
  const other = bestNonEuropean(G); if (eu == null || other == null) return null;
  const comp = compBase(G, { key: 'INTERCONT', name: 'Intercontinental Cup', league: null, lf: 1 }, 'intercontinental', [eu, other]);
  comp.leagueIds = []; comp.drawFixed = true;
  comp.plan.push({ d1: wk(G.season, 14, 3), legs: 1, neutral: true, name: 'Final' });
  G.comps[comp.id] = comp;
  startRound(G, comp, [[eu, other]], 0);
  return comp;
}
