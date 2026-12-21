// Season calendar: week grid, league fixtures, international windows, transfer windows. Owner: WORLD
//
// Everything is placed on a week grid relative to base Monday B (first Monday on/after 7 Sep of the season year):
// week k starts on addDays(B, 7k). Weekends (Fri-Sun) of week k hold league rounds; Tue-Thu of week k hold cups and Europe.
// International windows cover [Fri before, Tue] around the base weeks in INTL_WEEKS, plus most of June.
import { R } from '../core/rng.js';
import { addDays, diffDays, month, dayOfMonth, dow } from '../core/date.js';
import { INTL_WEEKS, EURO_WEEKS, LAST_LEAGUE_WEEK, base, wk } from './grid.js';
import { ensureKeepers } from './youth.js';
import * as managers from './managers.js';
import * as cups from './cups.js';
import * as europe from './europe.js';

export { INTL_WEEKS, EURO_WEEKS, LAST_LEAGUE_WEEK, base, wk };
const REF_BASE = '2026-09-07';

/** International windows [{from,to,name}] of a season (Sep/Oct/Nov/Mar breaks and June). */
export function intlWindows(season) {
  const names = { 0: 'September', 5: 'October', 10: 'November', 28: 'March' };
  const w = INTL_WEEKS.map(k => ({ from: wk(season, k, -3), to: wk(season, k, 1), name: `${names[k]} international break` }));
  w.push({ from: `${season + 1}-06-08`, to: `${season + 1}-06-30`, name: 'Summer international window' });
  return w;
}
/** True when the date lies inside an international window of its season. */
export function isInternational(date) {
  const s = month(date) >= 7 ? +date.slice(0, 4) : +date.slice(0, 4) - 1;
  return intlWindows(s).some(w => date >= w.from && date <= w.to);
}
/** True when the transfer window is open on a date (1 Jul - 1 Sep, 1 Jan - 2 Feb). */
export function isTransferWindow(date) {
  const m = month(date), d = dayOfMonth(date);
  return (m === 7 || m === 8 || (m === 9 && d <= 1) || m === 1 || (m === 2 && d <= 2));
}

/** Double round robin by the circle method. Returns rounds of [home, away]; odd sizes get byes. */
export function doubleRoundRobin(ids) {
  const t = R.shuffle([...ids]); if (t.length % 2) t.push(-1);
  const m = t.length, first = [];
  for (let r = 0; r < m - 1; r++) {
    const pairs = [];
    for (let i = 0; i < m / 2; i++) {
      const a = t[i], b = t[m - 1 - i]; if (a === -1 || b === -1) continue;
      const aHome = i === 0 ? r % 2 === 0 : i % 2 === 0;   // alternates for a rotating team (index parity flips each round)
      pairs.push(aHome ? [a, b] : [b, a]);
    }
    first.push(pairs);
    t.splice(1, 0, t.pop());
  }
  const second = first.map(rd => rd.map(([h, a]) => [a, h]));
  return [...first, ...second];
}

function leagueStartRef(G, L) {
  if (L.startDate) return L.startDate;
  const parent = Object.values(G.leagues).find(o => o.startDate && o.id === L.promoteTo);
  return parent?.startDate || '2026-08-15';
}

/** Round slots (arrays of candidate dates, weighted day preference) for a league. */
export function leagueSlots(G, L, nRounds) {
  const season = G.season, B = base(season);
  const ref = diffDays(REF_BASE, leagueStartRef(G, L));
  const kStart = Math.floor(ref / 7), dayOff = ref - 7 * kStart;
  const blockedWk = new Set(INTL_WEEKS.map(k => k - 1));
  const wb = L.winterBreak ? [diffDays(REF_BASE, L.winterBreak[0]), diffDays(REF_BASE, L.winterBreak[1])] : null;
  const inBreak = rel => wb && rel >= wb[0] && rel <= wb[1];
  const slots = [];
  for (let k = kStart; k <= LAST_LEAGUE_WEEK; k++) {
    if (blockedWk.has(k)) continue;
    const days = [4, 5, 6].filter(d => (k > kStart || d >= dayOff) && !inBreak(7 * k + d));
    if (!days.length) continue;
    slots.push({ k, days: k === LAST_LEAGUE_WEEK ? [6] : days, weights: k === LAST_LEAGUE_WEEK ? [1] : days.map(d => (d === 4 ? 0.1 : d === 5 ? 0.6 : 0.3)) });
  }
  let need = nRounds - slots.length;
  if (need > 0) {
    const tops = L.europe && (L.europe.ucl + L.europe.uel + L.europe.uecl) > 0;
    const blocked = cups.blockedWeeks(G, L);
    const taken = new Set(slots.map(s => s.k * 10 + 1));
    const cand = [];
    const forced = L.country === 'England' ? [15, 16] : [];
    for (const k of forced) if (k > kStart && !blocked.has(k) && !inBreak(7 * k + 1)) { cand.push({ k, d: 1, forced: true }); }
    for (let k = kStart + 1; k <= 34; k++) {
      if (INTL_WEEKS.includes(k) || (tops && EURO_WEEKS.includes(k)) || blocked.has(k) || inBreak(7 * k + 1) || forced.includes(k)) continue;
      cand.push({ k, d: 1 });
    }
    const forcedPick = cand.filter(c => c.forced).slice(0, need);
    need -= forcedPick.length;
    const rest = cand.filter(c => !c.forced);
    const pick = [];
    if (need > 0) {
      if (rest.length >= need) for (let i = 0; i < need; i++) pick.push(rest[Math.floor(((i + 0.5) * rest.length) / need)]);
      else { pick.push(...rest); let extra = need - rest.length; for (const c of rest) { if (extra-- <= 0) break; pick.push({ k: c.k, d: 2 }); } }
    }
    for (const c of [...forcedPick, ...pick]) slots.push({ k: c.k, days: [c.d], weights: [1] });
  }
  slots.sort((a, b) => (a.k * 7 + a.days[0]) - (b.k * 7 + b.days[0]));
  return slots.slice(0, nRounds).map(s => ({ ...s, dates: s.days.map(d => addDays(B, 7 * s.k + d)) }));
}

/** Create the league competition and fixtures for a league. */
function buildLeague(G, L) {
  const ids = L.clubIds.filter(id => G.clubs[id]);
  if (ids.length < 2) return;
  const rounds = doubleRoundRobin(ids), slots = leagueSlots(G, L, rounds.length);
  const compId = `${L.id}-${G.season}`, yy = String(G.season + 1).slice(2);
  const comp = { id: compId, key: L.id, type: 'league', name: `${L.name} ${G.season}/${yy}`, season: G.season, leagueId: L.id, clubIds: [...ids],
    table: {}, fixtureIds: [], total: 0, played: 0, rounds: rounds.length, scorers: {}, winner: null, done: false };
  for (const id of ids) comp.table[id] = { p: 0, w: 0, d: 0, l: 0, gf: 0, ga: 0, pts: 0, form: [] };
  G.comps[compId] = comp;
  const shortSlots = slots.length < rounds.length;
  for (let r = 0; r < rounds.length; r++) {
    const s = slots[Math.min(r, slots.length - 1)];
    for (const [h, a] of rounds[r]) {
      const date = s.dates.length === 1 ? s.dates[0] : s.dates[R.weighted(s.dates.map((_, i) => i), i => s.weights[i])];
      const f = { id: G.nextIds.fixture++, date, compId, round: `MD${r + 1}`, home: h, away: a, neutral: false, leg: null, tieId: null, result: null, md: r + 1 };
      G.fixtures[f.id] = f; (G.fixturesByDate[date] ||= []).push(f.id); comp.fixtureIds.push(f.id); comp.total++;
    }
  }
  comp.compact = shortSlots;
}

/** Friday league games of clubs that played the day before (Thursday Europe etc.) move to Saturday or Sunday (min. 2 days rest). */
function relieveShortRest(G) {
  const clubsOn = d => { const s = new Set(); for (const id of G.fixturesByDate[d] || []) { const f = G.fixtures[id]; s.add(f.home); s.add(f.away); } return s; };
  const moveTo = (f, d) => {
    const arr = G.fixturesByDate[f.date]; arr.splice(arr.indexOf(f.id), 1);
    f.date = d; (G.fixturesByDate[d] ||= []).push(f.id);
  };
  for (const comp of Object.values(G.comps)) {
    if (comp.type !== 'league') continue;
    for (const id of comp.fixtureIds) {
      const f = G.fixtures[id]; if (!f || dow(f.date) !== 5) continue;
      const prev = clubsOn(addDays(f.date, -1));
      if (!prev.has(f.home) && !prev.has(f.away)) continue;
      for (const k of [1, 2]) {
        const d = addDays(f.date, k); if (isInternational(d)) continue;
        const has = (day, f2) => { const s = clubsOn(day); return s.has(f2.home) || s.has(f2.away); };
        if (has(d, f) || has(addDays(d, 1), f) || (k === 2 && has(addDays(d, -1), { home: f.home, away: f.away, id: f.id }) && (G.fixturesByDate[addDays(d, -1)] || []).some(x => x !== f.id && [G.fixtures[x].home, G.fixtures[x].away].some(t => t === f.home || t === f.away)))) continue;
        moveTo(f, d); break;
      }
    }
  }
}

/** Build every competition and fixture of G.season (leagues, cups, Europe, extras). */
export function buildSeason(G) {
  G.comps = {}; G.fixtures = {}; G.fixturesByDate = {};
  G.calendarInfo = { season: G.season, base: base(G.season), windows: intlWindows(G.season) };
  for (const L of Object.values(G.leagues)) if (L.kind === 'playable' || L.kind === 'hidden') buildLeague(G, L);
  cups.setupCups(G);
  europe.setupEurope(G);
  cups.setupIntercontinental(G);
  europe.setupCWC(G);
  relieveShortRest(G);
  G.windowOpen = isTransferWindow(G.date);
  return G.comps;
}

/** Daily calendar tasks: transfer window open/close events. */
export function dayTasks(G) {
  const events = [], open = isTransferWindow(G.date);
  if (G.windowOpen === undefined) G.windowOpen = open;
  if (open !== G.windowOpen) {
    G.windowOpen = open;
    const text = open ? 'The transfer window is now open.' : 'The transfer window has closed.';
    events.push({ type: 'window', open, text });
    G.inbox.push({ id: G.nextIds.msg++, date: G.date, type: 'window', title: open ? 'Transfer window open' : 'Transfer window closed', body: text, read: false });
  }
  if (open && G.userClubId != null) {
    // Deadline reminders, so a window never slips away unnoticed.
    if (!isTransferWindow(addDays(G.date, 1))) G.inbox.push({ id: G.nextIds.msg++, date: G.date, type: 'window', title: 'Transfer deadline day', body: 'The window shuts tonight. Any deal not agreed today will have to wait for the next window.', read: false, urgent: true });
    else if (!isTransferWindow(addDays(G.date, 7)) && isTransferWindow(addDays(G.date, 6))) G.inbox.push({ id: G.nextIds.msg++, date: G.date, type: 'window', title: 'One week left in the window', body: 'The transfer window closes in 7 days. Bids take a day for a reply, so leave time for counter-offers and contract talks.', read: false });
  }
  G.intlBreak = isInternational(G.date);
  managers.daily(G);
  if (dow(G.date) === 1) ensureKeepers(G);
  return events;
}
