// Test helper (MATCH agent): load a game state, falling back to a minimal builder if other modules are mid-development.
import fs from 'node:fs';
import { R, hash01 } from '../src/core/rng.js';
import { age } from '../src/core/date.js';
import { newGame, initialPotential, START_DATE } from '../src/core/state.js';
import { formulaOvr, defaultFamiliarity } from '../src/engine/ratings.js';
import * as tactics from '../src/engine/tactics.js';

export function loadData() {
  return { players: JSON.parse(fs.readFileSync(new URL('../data/players.json', import.meta.url))), world: JSON.parse(fs.readFileSync(new URL('../data/world.json', import.meta.url))) };
}
const STYLES = ['possession', 'gegenpress', 'counter', 'direct', 'pragmatic', 'wing_play', 'park_bus'];
function assignStyles(G) {
  // if the market module has not produced varied managers, give clubs plausible styles by prestige
  const varied = new Set(Object.values(G.managers).map(m => m.style)).size > 2; if (varied) return;
  for (const c of Object.values(G.clubs)) {
    const m = G.managers[c.managerId]; if (!m) continue;
    const h = hash01('style', c.id), pr = c.prestige;
    m.style = pr >= 88 ? (h < 0.5 ? 'possession' : h < 0.8 ? 'gegenpress' : 'pragmatic')
      : pr >= 70 ? STYLES[Math.floor(h * 6)] : (h < 0.25 ? 'counter' : h < 0.45 ? 'direct' : h < 0.65 ? 'pragmatic' : h < 0.8 ? 'park_bus' : h < 0.9 ? 'wing_play' : 'possession');
    m.flex = 0.25 + 0.7 * hash01('flex', c.id);
    m.preferredFormations = [['4-3-3', '4-2-3-1', '4-4-2', '3-5-2', '4-1-4-1', '5-3-2', '3-4-3', '4-2-3-1'][Math.floor(hash01('f1', c.id) * 8)], ['4-2-3-1', '4-4-2', '4-3-3', '4-1-4-1'][Math.floor(hash01('f2', c.id) * 4)]];
  }
}
/** Load a full game state (real newGame if it works, else a minimal fallback). */
export function loadG(seed = 1) {
  const data = loadData();
  let G;
  try { G = newGame(data, { userClubId: null, seed }); } catch (e) {
    R.seed(seed);
    G = { version: 1, rngState: 0, date: START_DATE, season: 2026, userClubId: null, userManagerId: 'm0', leagues: {}, clubs: {}, players: {}, managers: {}, comps: {}, fixtures: {}, fixturesByDate: {}, reports: {}, inbox: [], market: { offers: [], history: [], shortlist: [], listed: [], loanList: [] }, nextIds: { player: 9e6, fixture: 1, offer: 1, msg: 1, manager: 1 }, history: { seasons: [] }, settings: {} };
    for (const L of data.world.leagues) G.leagues[L.id] = { ...L, clubIds: [...L.clubIds] };
    for (const c of data.world.clubs) G.clubs[c.id] = { id: c.id, name: c.name, short: c.short, leagueId: c.leagueId, country: c.country, prestige: c.prestige, playerIds: [], managerId: null, tactic: null, board: { expectation: 'mid', confidence: 60 } };
    const K = data.players.attrKeys;
    for (const row of data.players.players) {
      const [id, first, last, common, natId, born, foot, wf, sm, pos, alt, clubId, eaOvr, av, traits] = row; if (!G.clubs[clubId]) continue;
      const attrs = {}; K.forEach((k, i) => { attrs[k] = av[i]; });
      const p = { id, first, last, name: common || `${first} ${last}`, natId, born, foot, wf, sm, pos, alt, fam: defaultFamiliarity(pos, alt), attrs, traits, ovrOffset: Math.round((eaOvr - formulaOvr(attrs, pos)) * 10) / 10, pot: eaOvr, form: 0, ratings: [], fitness: 100, sharpness: 70, injury: null, bans: {}, yellows: {}, clubId, contract: null, loan: null, retrain: null, value: 0, season: { apps: 0, starts: 0, mins: 0, goals: 0, assists: 0, cs: 0, yc: 0, rc: 0, ratingSum: 0, motm: 0 }, career: [], intl: { caps: 0, goals: 0 } };
      G.players[id] = p; G.clubs[clubId].playerIds.push(id);
    }
    for (const c of Object.values(G.clubs)) { const id = 'm' + G.nextIds.manager++; G.managers[id] = { id, name: id, style: 'pragmatic', flex: 0.6, preferredFormations: ['4-2-3-1'], clubId: c.id }; c.managerId = id; }
  }
  assignStyles(G);
  for (const c of Object.values(G.clubs)) c.tactic = tactics.defaultTactic(G, c.id);
  return G;
}
export const clubByName = (G, s) => Object.values(G.clubs).find(c => c.name.includes(s) || c.short.includes(s));
