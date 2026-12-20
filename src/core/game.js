// Daily game loop orchestrator. Calls every module in a fixed order (see SPEC.md).
import { R } from './rng.js';
import { addDays, dow, dayOfMonth, month } from './date.js';
import * as match from '../engine/match.js';
import * as quicksim from '../engine/quicksim.js';
import * as aiTactics from '../engine/ai_tactics.js';
import * as tactics from '../engine/tactics.js';
import * as calendar from '../world/calendar.js';
import * as competitions from '../world/competitions.js';
import * as finance from '../world/finance.js';
import * as board from '../world/board.js';
import * as internationals from '../world/internationals.js';
import * as season from '../world/season.js';
import * as valuation from '../world/valuation.js';
import * as contracts from '../world/contracts.js';
import * as transfers from '../world/transfers.js';
import * as development from '../world/development.js';
import * as retraining from '../world/retraining.js';
import * as managers from '../world/managers.js';

const arr = x => (Array.isArray(x) ? x : []);

/** Fixtures scheduled for today. */
export const todaysFixtures = G => (G.fixturesByDate[G.date] || []).map(id => G.fixtures[id]).filter(Boolean);

/** The user's unplayed fixture today, if any. */
export function userFixtureToday(G) {
  if (!G.userClubId) return null;
  return todaysFixtures(G).find(f => !f.result && (f.home === G.userClubId || f.away === G.userClubId)) || null;
}

/** Next unplayed fixture for a club. */
export function nextFixture(G, clubId) {
  let best = null;
  for (const f of Object.values(G.fixtures)) {
    if (f.result || (f.home !== clubId && f.away !== clubId)) continue;
    if (!best || f.date < best.date) best = f;
  }
  return best;
}

function isHidden(G, f) {
  const c = G.comps[f.compId];
  return c && c.leagueId && G.leagues[c.leagueId]?.kind === 'hidden';
}

function finalizeResult(f, rep) {
  f.result = { hg: rep.hg, ag: rep.ag, et: !!rep.et, pens: rep.pens || null, winner: rep.winner ?? (rep.hg > rep.ag ? f.home : rep.ag > rep.hg ? f.away : null) };
}

/** Play one fixture (AI or with a provided tactic for the user side). Returns the report. */
export function playFixture(G, f, userTactic = null) {
  if (f.result) return null;
  if (isHidden(G, f)) {
    const r = quicksim.simulate(G, f) || { hg: R.poisson(1.45), ag: R.poisson(1.15), scorers: [] };
    finalizeResult(f, r);
    competitions.recordResult(G, f, r);
    return r;
  }
  const tac = side => {
    const cid = f[side];
    if (cid === G.userClubId && userTactic) return userTactic;
    return aiTactics.chooseMatchTactic(G, cid, f) || G.clubs[cid].tactic;
  };
  const rep = match.simulate(G, f, tac('home'), tac('away'), { userClubId: G.userClubId });
  if (!rep) return null;
  match.applyReport(G, f, rep);
  finalizeResult(f, rep);
  competitions.recordResult(G, f, rep);
  finance.onMatch(G, f, rep);
  development.afterMatch(G, rep, f);
  if (f.home === G.userClubId || f.away === G.userClubId || G.comps[f.compId]?.type !== 'league') G.reports[f.id] = rep;
  return rep;
}

/** Play the user's match with their tactic. */
export function playUserMatch(G, fixtureId, userTactic) {
  const f = G.fixtures[fixtureId];
  const t = userTactic || G.clubs[G.userClubId].tactic;
  R.setState(G.rngState);
  const rep = playFixture(G, f, t);
  G.rngState = R.getState();
  return rep;
}

function pruneReports(G) {
  const keepFrom = addDays(G.date, -45);
  for (const [id, r] of Object.entries(G.reports)) {
    const f = G.fixtures[id];
    if (!f) { delete G.reports[id]; continue; }
    const user = f.home === G.userClubId || f.away === G.userClubId;
    if (!user && f.date < keepFrom) delete G.reports[id];
  }
  if (G.inbox.length > 400) G.inbox = G.inbox.slice(-300);
}

/**
 * Advance one day. Stops early (without advancing) if the user has a match today.
 * Returns { events, stop, reason, fixtureId }.
 */
export function advanceDay(G) {
  R.setState(G.rngState);
  const events = [];
  const uf = userFixtureToday(G);
  if (uf) return { events, stop: true, reason: 'match', fixtureId: uf.id };

  events.push(...arr(calendar.dayTasks(G)), ...arr(internationals.dayTasks(G)));
  for (const f of todaysFixtures(G)) if (!f.result) playFixture(G, f);

  development.daily(G); retraining.daily(G);
  transfers.daily(G); contracts.daily(G);

  const oldSeason = G.season;
  G.date = addDays(G.date, 1);
  if (dow(G.date) === 1) { finance.weekly(G); valuation.weekly(G); development.weekly(G); pruneReports(G); }
  if (dayOfMonth(G.date) === 1) { board.monthly(G); managers.monthly(G); development.monthly(G); }
  if (month(G.date) === 7 && dayOfMonth(G.date) === 1) {
    season.rollover(G);
    events.push({ type: 'season', text: `Season ${G.season}/${String(G.season + 1).slice(2)} begins` });
  }
  if (G.userClubId && !G.clubs[G.userClubId]?.managerId?.startsWith('m0')) {
    // user was sacked during the day
    if (G.clubs[G.userClubId].managerId !== 'm0') { events.push({ type: 'sacked', stop: true }); G.userClubId = null; }
  }
  G.rngState = R.getState();
  const urgent = G.inbox.some(m => !m.read && m.urgent);
  const stop = events.some(e => e.stop) || urgent;
  return { events, stop, reason: stop ? (events.find(e => e.stop)?.type || 'inbox') : null };
}

/** Keep advancing until something needs the user (match day, urgent inbox, event) or maxDays pass. */
export function continueUntilEvent(G, maxDays = 120) {
  const all = [];
  for (let i = 0; i < maxDays; i++) {
    const r = advanceDay(G);
    all.push(...r.events);
    if (r.stop) return { ...r, events: all, days: i };
  }
  return { events: all, stop: false, reason: 'limit', days: maxDays };
}

/** Ensure the user's tactic has a valid lineup before a match (auto-fills gaps from injuries/bans). */
export function prepareUserTactic(G) {
  const c = G.clubs[G.userClubId]; if (!c) return null;
  if (!c.tactic) c.tactic = tactics.defaultTactic(G, c.id);
  const errs = tactics.validateTactic(G, c.id, c.tactic);
  if (errs && errs.length) tactics.autoPickLineup(G, c.id, c.tactic, { date: G.date, fillOnly: true });
  return c.tactic;
}
