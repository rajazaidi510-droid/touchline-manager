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
import * as training from '../world/training.js';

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
    if (cid === G.userClubId && userTactic && !G.delegation?.matches) return userTactic;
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
  if (!f || f.result) return null;
  // matches delegated to the assistant: the AI picks lineup and tactic like for any other club
  if (!G.delegation?.matches) { if (userTactic) { G.clubs[G.userClubId].tactic = userTactic; } prepareUserTactic(G, f); }
  const t = G.delegation?.matches ? null : G.clubs[G.userClubId].tactic;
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
  if (dow(G.date) === 1) { finance.weekly(G); valuation.weekly(G); development.weekly(G); training.weekly(G); pruneReports(G); }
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
  const urgentMsg = G.inbox.find(m => !m.read && m.urgent);
  const stop = events.some(e => e.stop) || !!urgentMsg;
  G.pendingOpen = urgentMsg ? urgentMsg.id : null;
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
export function prepareUserTactic(G, fixture = null) {
  const c = G.clubs[G.userClubId]; if (!c) return null;
  if (!c.tactic) c.tactic = tactics.defaultTactic(G, c.id);
  const f = fixture || userFixtureToday(G);
  const compGroup = f ? tactics.compGroup(G, f) : null;
  const date = f ? f.date : G.date;
  const errs = tactics.validateTactic(G, c.id, c.tactic, { compGroup, date });
  if (errs && errs.length) tactics.autoPickLineup(G, c.id, c.tactic, { date, fillOnly: true, compGroup });
  return c.tactic;
}

/** Default-fill fields added in later versions so old saves keep working. */
export function migrate(G) {
  if (!G.delegation) G.delegation = { transfers: false, renewals: false, training: false, matches: false };
  if (G.pendingOpen === undefined) G.pendingOpen = null;
  if (!G.settings) G.settings = { noSack: false };
  if (G.market && !G.market.payables) G.market.payables = [];
  return G;
}

/**
 * Skip forward to a date. Matches on the way are played automatically (assistant picks the team),
 * the game does NOT stop for urgent messages unless opts.stopOnUrgent. Used by "holiday" and "skip to date".
 * Returns { days, stopped, reason, summary:{results, transfersIn, transfersOut, injuries, messages} }.
 */
function* runUntilGen(G, untilDate, { onProgress, onCheckpoint, shouldStop, stopOnUrgent = false, holiday = false } = {}) {
  migrate(G);
  if (typeof untilDate !== 'string' || !/^\d{4}-\d\d-\d\d$/.test(untilDate) || new Date(untilDate + 'T00:00:00Z').toISOString().slice(0, 10) !== untilDate)
    return { days: 0, stopped: true, reason: 'invalid_date', summary: { from: G.date, results: [], transfersIn: [], transfersOut: [], injuries: [], messages: 0 } };
  const maxDate = addDays(G.date, 3 * 365);
  if (untilDate > maxDate) untilDate = maxDate; // hard cap: never run more than 3 years in one go
  const uc = G.userClubId;
  const summary = { from: G.date, results: [], transfersIn: [], transfersOut: [], injuries: [], messages: 0 };
  const squadBefore = uc ? new Set(G.clubs[uc].playerIds || []) : new Set();
  const inboxBefore = G.inbox.length ? G.inbox[G.inbox.length - 1].id : -1;
  const prevMatches = G.delegation.matches, prevRenewals = G.delegation.renewals;
  let days = 0, stopped = false, reason = 'reached';
  try {
    if (holiday) { G.delegation.matches = true; G.delegation.renewals = true; }
    while (G.date < untilDate) {
      if (shouldStop && shouldStop()) { stopped = true; reason = 'user'; break; }
      const uf = userFixtureToday(G);
      if (uf) {
        if (!holiday && !G.delegation.matches) { stopped = true; reason = 'match'; break; }
        const rep = playUserMatch(G, uf.id, null);
        if (rep) summary.results.push({ fixtureId: uf.id, date: uf.date, home: uf.home, away: uf.away, hg: rep.hg, ag: rep.ag });
        continue;
      }
      const r = advanceDay(G); days++;
      if (r.events.some(e => e.type === 'sacked')) { stopped = true; reason = 'sacked'; break; }
      if (holiday) for (const m of G.inbox) if (m.id > inboxBefore && m.urgent && !m.read && !m.actions?.length) m.read = true;
      if (stopOnUrgent && G.pendingOpen != null) { stopped = true; reason = 'inbox'; break; }
      if (onProgress && days % 3 === 0) onProgress({ date: G.date, days });
      if (onCheckpoint && days % 28 === 0) yield { checkpoint: true, days };
      yield days;
    }
  } finally { G.delegation.matches = prevMatches; G.delegation.renewals = prevRenewals; }
  if (uc && G.clubs[uc]) {
    const after = new Set(G.clubs[uc].playerIds || []);
    for (const id of after) if (!squadBefore.has(id)) summary.transfersIn.push(id);
    for (const id of squadBefore) if (!after.has(id)) summary.transfersOut.push(id);
    for (const id of after) { const p = G.players[id]; if (p?.injury && p.injury.until > G.date) summary.injuries.push(id); }
  }
  summary.messages = G.inbox.filter(m => m.id > inboxBefore).length;
  const urgent = G.inbox.find(m => !m.read && m.urgent);
  G.pendingOpen = urgent ? urgent.id : null;
  return { days, stopped, reason, summary };
}

function runUntil(G, untilDate, opts) { const it = runUntilGen(G, untilDate, opts); let r; while (!(r = it.next()).done); return r.value; }
/** Async version that yields to the browser every ~30 ms so the UI can repaint and the Stop button works. */
async function runUntilAsync(G, untilDate, opts) {
  const it = runUntilGen(G, untilDate, opts); let r, t = Date.now();
  while (!(r = it.next()).done) {
    if (r.value && r.value.checkpoint && opts.onCheckpoint) { try { await opts.onCheckpoint(G); } catch (e) { /* autosave failure must not stop the run */ } }
    if (Date.now() - t > 30) { await new Promise(res => setTimeout(res, 0)); t = Date.now(); }
  }
  return r.value;
}
export const holidayAsync = (G, untilDate, opts = {}) => runUntilAsync(G, untilDate, { ...opts, holiday: true });
export const skipToAsync = (G, untilDate, opts = {}) => runUntilAsync(G, untilDate, { stopOnUrgent: true, ...opts });

/** Holiday: assistant runs the club (matches included) until the date; urgent messages are handled or left unread. */
export const holiday = (G, untilDate, opts = {}) => runUntil(G, untilDate, { ...opts, holiday: true });

/** Skip to a date, stopping at the user's matches (unless matches are delegated) and at urgent messages. */
export const skipTo = (G, untilDate, opts = {}) => runUntil(G, untilDate, { stopOnUrgent: true, ...opts });
