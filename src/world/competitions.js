// Competition engine: fixtures registry, league tables, knockout ties, result recording. Owner: WORLD
import { R } from '../core/rng.js';
import { addDays } from '../core/date.js';
import { ovr } from '../engine/ratings.js';
import * as cups from './cups.js';
import * as europe from './europe.js';
import * as finance from './finance.js';

/** Push an inbox message. */
export function msg(G, { type = 'news', title, body = '', urgent = false, action = null }) {
  G.inbox.push({ id: G.nextIds.msg++, date: G.date, type, title, body, read: false, ...(urgent ? { urgent: true } : {}), ...(action ? { action } : {}) });
}
/** True when the user's club is among the ids. */
export const involvesUser = (G, ...ids) => G.userClubId != null && ids.some(i => i === G.userClubId);
/** Club display name. */
export const cname = (G, id) => G.clubs[id]?.name ?? '?';

/** Create and register a fixture. */
export function addFixture(G, o) {
  const f = { id: G.nextIds.fixture++, date: o.date, compId: o.compId, round: o.round, home: o.home, away: o.away, neutral: !!o.neutral,
    leg: o.leg ?? null, tieId: o.tieId ?? null, result: null };
  if (o.firstLegId != null) f.firstLegId = o.firstLegId;
  if (o.ko) f.ko = true;
  if (o.md != null) f.md = o.md;
  if (o.ri != null) f.ri = o.ri;
  G.fixtures[f.id] = f;
  (G.fixturesByDate[f.date] ||= []).push(f.id);
  const c = G.comps[o.compId]; if (c) (c.fixtureIds ||= []).push(f.id);
  return f;
}
/** Set of club ids with a fixture on a date. */
export function busyOn(G, date) {
  const s = new Set();
  for (const id of G.fixturesByDate[date] || []) { const f = G.fixtures[id]; if (f) { s.add(f.home); s.add(f.away); } }
  return s;
}
/** First date >= date on which none of the clubs plays (shifts forward by up to max days). */
export function freeDate(G, date, clubs, max = 6) {
  for (let i = 0; i <= max; i++) {
    const d = addDays(date, i), b = busyOn(G, d);
    if (!clubs.some(c => b.has(c))) return d;
  }
  return date;
}

/** Average rating of a club's best 14 players (falls back to seed strength). */
export function clubStrength(G, clubId) {
  const c = G.clubs[clubId]; if (!c) return 50;
  const v = [];
  for (const pid of c.playerIds) { const p = G.players[pid]; if (p) v.push(ovr(p)); }
  if (v.length < 8) return c.strength0 ?? c.prestige;
  v.sort((a, b) => b - a);
  const n = Math.min(14, v.length); let s = 0; for (let i = 0; i < n; i++) s += v[i];
  return s / n;
}

// ---------------------------------------------------------------- tables
/** Blank table row. */
export const blankRow = () => ({ p: 0, w: 0, d: 0, l: 0, gf: 0, ga: 0, pts: 0, form: [] });
/** Apply a result to a table object. */
export function applyToTable(table, h, a, hg, ag) {
  const H = table[h] ||= blankRow(), A = table[a] ||= blankRow();
  H.p++; A.p++; H.gf += hg; H.ga += ag; A.gf += ag; A.ga += hg;
  if (hg > ag) { H.w++; A.l++; H.pts += 3; H.form.push('W'); A.form.push('L'); }
  else if (hg < ag) { A.w++; H.l++; A.pts += 3; H.form.push('L'); A.form.push('W'); }
  else { H.d++; A.d++; H.pts++; A.pts++; H.form.push('D'); A.form.push('D'); }
  if (H.form.length > 6) H.form.shift(); if (A.form.length > 6) A.form.shift();
}

function h2hSort(G, comp, ids, base) {
  // mini league among tied clubs
  const set = new Set(ids), t = {};
  for (const fid of comp.fixtureIds || []) {
    const f = G.fixtures[fid]; if (!f?.result || !set.has(f.home) || !set.has(f.away)) continue;
    applyToTable(t, f.home, f.away, f.result.hg, f.result.ag);
  }
  return [...ids].sort((a, b) => {
    const A = t[a] || blankRow(), B = t[b] || blankRow();
    return (B.pts - A.pts) || ((B.gf - B.ga) - (A.gf - A.ga)) || (B.gf - A.gf) || base(a, b);
  });
}

/** Sort a table object into ranked rows with tiebreakers: points, GD, GF, head-to-head. */
export function sortTable(G, comp, table, noH2H = false) {
  const rows = Object.entries(table).map(([id, r]) => ({ clubId: +id, ...r, gd: r.gf - r.ga }));
  rows.sort((a, b) => (b.pts - a.pts) || (b.gd - a.gd) || (b.gf - a.gf) || (a.clubId - b.clubId));
  if (!noH2H && comp) {
    let i = 0;
    while (i < rows.length) {
      let j = i + 1;
      while (j < rows.length && rows[j].pts === rows[i].pts && rows[j].gd === rows[i].gd && rows[j].gf === rows[i].gf) j++;
      if (j - i > 1) {
        const ids = h2hSort(G, comp, rows.slice(i, j).map(r => r.clubId), (a, b) => a - b);
        const m = new Map(rows.slice(i, j).map(r => [r.clubId, r]));
        ids.forEach((id, k) => { rows[i + k] = m.get(id); });
      }
      i = j;
    }
  }
  rows.forEach((r, k) => { r.pos = k + 1; });
  return rows;
}

/** Ranked league table rows [{clubId,pos,p,w,d,l,gf,ga,gd,pts,form}] for a competition (group: optional key for group stages). */
export function table(G, compId, group = null) {
  const comp = G.comps[compId]; if (!comp) return [];
  if (group != null && comp.groups?.[group]) return sortTable(G, comp, comp.groups[group].table, true);
  if (!comp.table) return [];
  return sortTable(G, comp, comp.table, comp.type === 'europe');
}
/** 1-based league position of a club in a competition (null if absent). */
export function standingsPos(G, compId, clubId) {
  const r = table(G, compId).find(x => x.clubId === clubId);
  return r ? r.pos : null;
}
/** Competition id for a league in the current season. */
export const leagueCompId = (G, leagueId, season = G.season) => `${leagueId}-${season}`;

/** Top scorers [{playerId,name,clubId,goals,assists}] in a competition. */
export function topScorers(G, compId, n = 10, by = 'g') {
  const c = G.comps[compId]; if (!c?.scorers) return [];
  return Object.entries(c.scorers).map(([pid, s]) => ({ playerId: +pid, name: G.players[pid]?.name ?? '?', clubId: s.c, goals: s.g, assists: s.a }))
    .sort((a, b) => (by === 'g' ? (b.goals - a.goals) || (b.assists - a.assists) : (b.assists - a.assists) || (b.goals - a.goals))).slice(0, n);
}

function tally(G, comp, f, rep) {
  if (!rep) return;
  const S = comp.scorers ||= {};
  const evs = rep.events || [];
  for (const e of evs) {
    if (e.type !== 'goal' && e.type !== 'pen_goal') continue;
    if (e.player != null) { const s = S[e.player] ||= { g: 0, a: 0, c: e.club }; s.g++; s.c = e.club ?? s.c; }
    if (e.assist != null) { const s = S[e.assist] ||= { g: 0, a: 0, c: e.club }; s.a++; }
  }
  if (!evs.length && Array.isArray(rep.scorers)) {
    for (const x of rep.scorers) {
      const pid = typeof x === 'object' ? (x.player ?? x.playerId ?? x.id) : x, cl = typeof x === 'object' ? x.club : G.players[pid]?.clubId;
      if (pid == null) continue; const s = S[pid] ||= { g: 0, a: 0, c: cl }; s.g++;
    }
  }
}

// ---------------------------------------------------------------- knockout machinery
/** Pair ids sequentially after a shuffle. */
export function drawPairs(ids) { const a = R.shuffle([...ids]); const out = []; for (let i = 0; i + 1 < a.length; i += 2) out.push([a[i], a[i + 1]]); return out; }

/** Name of a knockout round with n teams left. */
export function koName(n) {
  return n === 2 ? 'Final' : n === 4 ? 'Semi-finals' : n === 8 ? 'Quarter-finals' : n === 16 ? 'Round of 16' : n === 32 ? 'Round of 32'
    : n === 64 ? 'Round of 64' : n === 128 ? 'Round of 128' : 'Preliminary round';
}

/**
 * Create a knockout round. pairs=[[home/first, away/second]]; legs 1|2; dates {d1,d2}.
 * For two legs the first-listed team hosts leg 1. Returns the round record.
 */
export function makeRound(G, comp, name, pairs, { d1: D1, d2: D2 = null, legs = 1, neutral = false, shortName = null }) {
  const ri = comp.rounds.length;
  const rd = { name, legs, fixtureIds: [], ties: [], done: false, date: Array.isArray(D1) ? D1[0] : D1 };
  const sn = shortName || name;
  pairs.forEach(([a, b], i) => {
    const d1 = Array.isArray(D1) ? D1[i % D1.length] : D1;
    const tieId = `${comp.id}:${ri}:${i}`;
    const tie = { id: tieId, a, b, winner: null, f: [] };
    if (legs === 1) {
      const date = freeDate(G, d1, [a, b]);
      const f = addFixture(G, { date, compId: comp.id, round: sn, home: a, away: b, neutral, ko: true, tieId, ri });
      tie.f.push(f.id); rd.fixtureIds.push(f.id);
    } else {
      const da = freeDate(G, d1, [a, b]);
      const f1 = addFixture(G, { date: da, compId: comp.id, round: `${sn} L1`, home: a, away: b, leg: 1, tieId, ri });
      const db = freeDate(G, (Array.isArray(D2) ? D2[i % D2.length] : D2) || addDays(d1, 7), [a, b]);
      const f2 = addFixture(G, { date: db, compId: comp.id, round: `${sn} L2`, home: b, away: a, leg: 2, tieId, firstLegId: f1.id, ri });
      tie.f.push(f1.id, f2.id); rd.fixtureIds.push(f1.id, f2.id);
    }
    rd.ties.push(tie);
  });
  comp.rounds.push(rd);
  return rd;
}

/** Resolve the winner of a tie from its finished fixtures (null while pending). */
export function tieWinner(G, tie, seedFn = null) {
  const fs = tie.f.map(id => G.fixtures[id]);
  if (fs.some(f => !f.result)) return null;
  if (fs.length === 1) {
    const r = fs[0].result;
    return r.winner ?? (r.hg > r.ag ? fs[0].home : r.ag > r.hg ? fs[0].away : R.chance(0.5) ? fs[0].home : fs[0].away);
  }
  const [f1, f2] = fs;
  if (f2.result.winner != null) return f2.result.winner;
  const g = {}; g[f1.home] = f1.result.hg + f2.result.ag; g[f1.away] = f1.result.ag + f2.result.hg;
  if (g[f1.home] !== g[f1.away]) return g[f1.home] > g[f1.away] ? f1.home : f1.away;
  const p = f2.result.pens; if (p) return p.h > p.a ? f2.home : f2.away;
  return seedFn ? seedFn(tie) : (R.chance(0.5) ? f1.home : f1.away);
}

/** Aggregate score of a tie as {[clubId]:goals}. */
export function aggregate(G, tie) {
  const g = {}; for (const id of tie.f) { const f = G.fixtures[id]; if (!f.result) continue; g[f.home] = (g[f.home] || 0) + f.result.hg; g[f.away] = (g[f.away] || 0) + f.result.ag; }
  return g;
}

/** Update tie after a fixture; returns {tie, rd, roundDone} when a tie was just decided, else null. */
export function settleTie(G, comp, f) {
  const rd = comp.rounds[f.ri]; if (!rd) return null;
  const tie = rd.ties.find(t => t.id === f.tieId); if (!tie || tie.winner != null) return null;
  const w = tieWinner(G, tie);
  if (w == null) return null;
  tie.winner = w; tie.loser = w === tie.a ? tie.b : tie.a;
  const roundDone = rd.ties.every(t => t.winner != null);
  if (roundDone) rd.done = true;
  return { tie, rd, roundDone };
}

// ---------------------------------------------------------------- main entry
/** Record a finished fixture: tables, knockout progression, scorers, prizes and news. */
export function recordResult(G, f, report) {
  const comp = G.comps[f.compId]; if (!comp || !f.result) return null;
  tally(G, comp, f, report);
  if (comp.type === 'league') {
    applyToTable(comp.table, f.home, f.away, f.result.hg, f.result.ag);
    comp.played++;
    if (comp.played >= comp.total && !comp.done) finishLeague(G, comp);
    return null;
  }
  if (comp.type === 'europe' || comp.type === 'cwc') return europe.onResult(G, f, comp);
  return cups.onResult(G, f, comp);
}

function finishLeague(G, comp) {
  comp.done = true;
  const rows = table(G, comp.id);
  comp.winner = rows[0]?.clubId ?? null; comp.final = rows.map(r => r.clubId);
  const L = G.leagues[comp.leagueId];
  if (comp.winner != null) {
    const K = G.clubs[comp.winner];
    if (involvesUser(G, comp.winner)) msg(G, { type: 'title', title: `Champions! ${K.name} win the ${L.name}`, body: 'What a season. The title is yours.', urgent: false });
    else if (L.kind === 'playable') msg(G, { type: 'news', title: `${K.name} crowned ${L.name} champions`, body: '' });
  }
  if (G.userClubId && comp.clubIds.includes(G.userClubId)) {
    const pos = rows.findIndex(r => r.clubId === G.userClubId) + 1;
    msg(G, { type: 'season', title: `Final league position: ${pos}${['st', 'nd', 'rd'][pos - 1] || 'th'}`, body: `${G.clubs[G.userClubId].name} finished ${pos} of ${rows.length} in the ${L.name}.` });
  }
  if (L.playoff) cups.setupPlayoff(G, comp, rows);
}
