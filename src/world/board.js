// Board expectations, confidence, sackings. Owner: WORLD
import { R } from '../core/rng.js';
import { clamp } from '../core/util.js';
import { table, msg } from './competitions.js';
import * as managers from './managers.js';
import { revEst } from './finance.js';

const ordinal = n => `${n}${['st', 'nd', 'rd'][(n % 100 >= 11 && n % 100 <= 13) ? 9 : n % 10 - 1] || 'th'}`;
const LABEL = { title: 'win the title', ucl: 'qualify for the Champions League', europe: 'qualify for Europe', top_half: 'finish in the top half', mid: 'finish in mid-table safety', survive: 'avoid relegation', promotion: 'win promotion' };

/** Position cut-off (best acceptable finish) for an expectation in a league of n clubs. */
export function cutoff(exp, L, n) {
  const u = L.europe?.ucl || 0, e = L.europe?.uel || 0;
  switch (exp) {
    case 'title': return n >= 16 && u >= 3 ? 2 : 1;
    case 'ucl': return Math.max(2, u);
    case 'europe': return Math.max(3, u + e);
    case 'top_half': return Math.ceil(n / 2);
    case 'mid': return n - (L.relegationSpots || 3) - 1;
    case 'survive': return n - (L.relegationSpots || 0);
    case 'promotion': return (L.promotionSpots || 2) + (L.playoff ? 3 : 0) - (L.playoff ? 1 : 0);
    default: return Math.ceil(n / 2);
  }
}

/** Set every club's board expectation from its prestige rank in its league (season start). */
export function setExpectations(G) {
  for (const L of Object.values(G.leagues)) {
    if (L.kind !== 'playable' && L.kind !== 'hidden') continue;
    const ids = L.clubIds.filter(id => G.clubs[id]).sort((a, b) => (G.clubs[b].prestige - G.clubs[a].prestige) || ((G.clubs[b].strength0 ?? 0) - (G.clubs[a].strength0 ?? 0)));
    const n = ids.length, u = L.europe?.ucl || 0, e = L.europe?.uel || 0, rel = L.relegationSpots || 3;
    ids.forEach((id, i) => {
      const r = i + 1, c = G.clubs[id]; let exp;
      if (L.promoteTo) exp = r <= Math.max(3, L.promotionSpots + 1) ? 'promotion' : r <= n / 2 ? 'top_half' : r > n - rel - 3 ? 'survive' : 'mid';
      else if (u > 0) exp = r <= (u >= 3 && n >= 16 ? 2 : 1) ? 'title' : r <= u + (u >= 3 ? 0 : 1) ? 'ucl' : r <= u + e ? 'europe' : r <= n / 2 ? 'top_half' : r > n - (L.relegationSpots || 3) - 3 ? 'survive' : 'mid';
      else exp = r <= 2 ? 'ucl' : r <= n / 2 ? 'top_half' : 'mid';
      const prev = c.board?.confidence;
      c.board = { expectation: exp, confidence: prev == null ? 62 : Math.round(prev * 0.5 + 62 * 0.5) };
    });
  }
  return null;
}

function cupBonus(G, id) {
  let b = 0;
  for (const c of Object.values(G.comps)) {
    if (c.type !== 'cup' || c.playoff || c.done || !c.rounds?.length || !c.clubIds.includes(id)) continue;
    const ri = c.rounds.length - 1, rd = c.rounds[ri];
    if (ri >= (c.nRounds ?? 5) - 3 && rd.ties.some(t => (t.a === id || t.b === id) && (t.winner == null || t.winner === id))) b += 3;
  }
  return b;
}

/** Replace an AI manager (sack and hire). Uses managers.sack/hire when the market module provides them. */
export function replaceManager(G, clubId) {
  const c = G.clubs[clubId]; if (!c) return null;
  const oldId = c.managerId;
  if (typeof managers.sack === 'function') managers.sack(G, clubId);
  else if (oldId && G.managers[oldId]) { G.managers[oldId].clubId = null; G.managers[oldId].reputation = Math.max(10, (G.managers[oldId].reputation || 40) - 4); c.managerId = null; }
  if (typeof managers.hire === 'function') managers.hire(G, clubId);
  if (c.managerId == null || c.managerId === oldId) {
    let best = null, bv = 1e9;
    for (const m of Object.values(G.managers)) { if (m.clubId != null || m.isUser || m.id === oldId) continue; const d = Math.abs((m.reputation || 40) - c.prestige); if (d < bv) { bv = d; best = m; } }
    if (!best) {
      const id = 'm' + G.nextIds.manager++;
      best = G.managers[id] = { id, name: `Manager ${id}`, natId: null, age: 48, clubId: null, reputation: Math.max(20, c.prestige - 8), style: R.pick(['possession', 'gegenpress', 'counter', 'direct', 'pragmatic', 'wing_play']), flex: 0.6, attack: 12, defence: 12, youth: 10, manMgmt: 12, preferredFormations: ['4-2-3-1'], history: [], isUser: false };
    }
    best.clubId = clubId; c.managerId = best.id;
  }
  c.board.confidence = 55;
  return c.managerId;
}

/** Monthly board review: confidence, warnings and sackings. */
export function monthly(G) {
  const ux = G.userClubId;
  for (const L of Object.values(G.leagues)) {
    if (L.kind !== 'playable' && L.kind !== 'hidden') continue;
    const comp = G.comps[`${L.id}-${G.season}`]; if (!comp || comp.done) continue;
    const rows = table(G, comp.id), n = rows.length;
    for (const r of rows) {
      const c = G.clubs[r.clubId]; if (!c?.board) continue;
      const g = r.p, w = Math.min(1, g / 12);
      const cut = cutoff(c.board.expectation, L, n);
      const perf = (cut - r.pos) / n;
      const f5 = r.form.slice(-5), fp = f5.length ? f5.reduce((s, x) => s + (x === 'W' ? 3 : x === 'D' ? 1 : 0), 0) / f5.length - 1.4 : 0;
      const rev = revEst(G, c);
      const fin = c.balance < -0.25 * rev ? -14 : c.balance < 0 ? -6 : 0;
      const raw = 58 + perf * 90 * w + fp * 9 * w + fin + cupBonus(G, c.id);
      c.board.confidence = Math.round(clamp(c.board.confidence * 0.65 + raw * 0.35, 0, 100));
      const conf = c.board.confidence;
      if (c.id === ux) {
        const key = `${G.season}-${G.date.slice(0, 7)}`;
        if (conf < 10 && g >= 12) { sackUser(G, c); continue; }
        if (c.board.warned !== key && g >= 6) {
          if (conf < 22) { c.board.warned = key; msg(G, { type: 'board', title: 'Board: your position is under threat', body: `Confidence ${conf}%. The board expect you to ${LABEL[c.board.expectation]}; you are ${ordinal(r.pos)}. Results must improve immediately.`, urgent: true }); }
          else if (conf < 38) { c.board.warned = key; msg(G, { type: 'board', title: 'Board: concerns about results', body: `Confidence ${conf}%. Expectation: ${LABEL[c.board.expectation]}. Currently ${ordinal(r.pos)}.` }); }
        }
        if (c.balance < 0 && c.board.finWarn !== key) { c.board.finWarn = key; msg(G, { type: 'board', title: 'Board: club is in debt', body: 'The club balance is negative. Transfer spending is restricted until finances recover.' }); }
      } else if (g >= 10 && conf < 15 && R.chance(0.5)) {
        replaceManager(G, c.id);
      }
    }
  }
  return null;
}

function sackUser(G, c) {
  const um = G.managers[G.userManagerId];
  replaceManager(G, c.id);
  if (c.managerId === G.userManagerId) { c.managerId = null; }
  if (um) { um.clubId = null; um.reputation = Math.max(10, (um.reputation || 40) - 8); }
  if (c.managerId == null || c.managerId === G.userManagerId) { /* ensure a replacement exists */ replaceManager(G, c.id); }
  msg(G, { type: 'sacked', title: 'You have been sacked', body: `${c.name} have relieved you of your duties after a poor run of results. You can apply for other jobs from the manager market.`, urgent: true });
}

/** End-of-season review against expectations: reputation, confidence, message. Returns [{clubId,pos,expectation,verdict}]. */
export function evaluateSeason(G) {
  const out = [];
  for (const L of Object.values(G.leagues)) {
    if (L.kind !== 'playable' && L.kind !== 'hidden') continue;
    const comp = G.comps[`${L.id}-${G.season}`]; if (!comp) continue;
    const rows = table(G, comp.id), n = rows.length;
    for (const r of rows) {
      const c = G.clubs[r.clubId]; if (!c?.board) continue;
      const cut = cutoff(c.board.expectation, L, n);
      const verdict = r.pos <= cut - Math.max(2, Math.round(n * 0.12)) ? 'exceeded' : r.pos <= cut ? 'met' : r.pos <= cut + Math.max(2, Math.round(n * 0.12)) ? 'narrowly missed' : 'failed';
      c.board.last = { season: G.season, pos: r.pos, expectation: c.board.expectation, verdict };
      const d = verdict === 'exceeded' ? 14 : verdict === 'met' ? 6 : verdict === 'narrowly missed' ? -8 : -20;
      c.board.confidence = Math.round(clamp(c.board.confidence + d, 5, 100));
      const m = G.managers[c.managerId];
      if (m) m.reputation = clamp((m.reputation || 40) + (verdict === 'exceeded' ? 3 : verdict === 'met' ? 1 : verdict === 'failed' ? -3 : -1), 1, 100);
      out.push({ clubId: c.id, pos: r.pos, expectation: c.board.expectation, verdict });
      if (c.id === G.userClubId) msg(G, { type: 'board', title: `Board season review: ${verdict}`, body: `You finished ${ordinal(r.pos)}; the board expected you to ${LABEL[c.board.expectation]}. Confidence now ${c.board.confidence}%.` });
      else if (c.board.confidence < 8 && R.chance(0.6)) replaceManager(G, c.id);
    }
  }
  return out;
}
