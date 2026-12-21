// Position retraining: familiarity rises over weeks; can then become the primary position.
import { diffDays, addDays } from '../core/date.js';
import { clamp } from '../core/util.js';
import { posSimilarity, POSITIONS, age as ageOf } from '../engine/ratings.js';
import { pushMsg } from './market_util.js';

/** Start retraining a player into a new position. Returns {ok, weeks, reason}. */
export function startRetrain(G, playerId, pos) {
  const p = G.players[playerId];
  if (!p) return { ok: false, reason: 'unknown_player' };
  if (!POSITIONS.includes(pos)) return { ok: false, reason: 'bad_position' };
  if (pos === 'GK' || p.pos === 'GK') return { ok: false, reason: 'goalkeepers_cannot_retrain' };
  if (p.retrain) return { ok: false, reason: 'already_retraining' };
  if ((p.fam[pos] ?? 0) >= 18) return { ok: false, reason: 'already_familiar' };
  if (p.injury) return { ok: false, reason: 'injured' };
  // best similarity from any position he knows well
  let sim = 0; for (const q of POSITIONS) if ((p.fam[q] ?? 0) >= 16) sim = Math.max(sim, posSimilarity(q, pos));
  const a = ageOf(p, G.date);
  let weeks = 2 + (1 - sim) * 7.5;
  weeks *= a <= 20 ? 0.8 : a <= 24 ? 0.9 : a <= 27 ? 1.0 : a <= 30 ? 1.2 : 1.45;
  let known = 0; for (const q of POSITIONS) known += p.fam[q] ?? 0; // versatility: broad base of familiarities
  if (known / POSITIONS.length >= 9.5) weeks *= 0.9;
  weeks = clamp(Math.round(weeks), 2, 8);
  p.retrain = { pos, start: G.date, days: weeks * 7, need: 18, from: p.fam[pos] ?? 0, phase: 1, clubId: p.clubId };
  (G.market.retrain ||= []).push(p.id);
  return { ok: true, weeks };
}

/** Cancel an ongoing retraining. */
export function cancelRetrain(G, playerId) {
  const p = G.players[playerId]; if (!p || !p.retrain) return false;
  p.retrain = null; G.market.retrain = (G.market.retrain || []).filter(x => x !== playerId); return true;
}

/** Daily: raise familiarity of retraining players. */
export function daily(G) {
  const list = G.market.retrain; if (!list || !list.length) return true;
  const keep = [];
  for (const id of list) {
    const p = G.players[id]; if (!p || !p.retrain) continue;
    const r = p.retrain;
    if (r.clubId === undefined) r.clubId = p.clubId;
    if (r.clubId !== p.clubId) { p.retrain = null; continue; } // transferred, released or loaned out: programme ends
    if (p.injury) { r.start = addDays(r.start, 1); keep.push(id); continue; } // no progress while injured
    const t = diffDays(r.start, G.date) / r.days;
    if (t < 1) { p.fam[r.pos] = Math.round((r.from + (18 - r.from) * t) * 10) / 10; keep.push(id); continue; }
    if (r.phase === 1) {
      r.phase = 2; p.fam[r.pos] = 18;
      if (p.clubId != null && p.clubId === G.userClubId) pushMsg(G, { type: 'retrain', title: `${p.name} is now comfortable as ${r.pos}`, body: `${p.name} has adapted to playing as a ${r.pos}. His familiarity will keep improving for a few more weeks.` });
    }
    const t2 = clamp((t - 1) / 0.6, 0, 1);
    p.fam[r.pos] = Math.round((18 + 2 * t2) * 10) / 10;
    if (t2 >= 1) { p.fam[r.pos] = 20; p.retrain = null; continue; }
    keep.push(id);
  }
  G.market.retrain = keep;
  return true;
}

/** Make a position (familiarity >= 18) the player's primary position. */
export function setPrimaryPosition(G, id, pos) {
  const p = G.players[id]; if (!p) return { ok: false, reason: 'unknown_player' };
  if (pos === p.pos) return { ok: true };
  if (pos === 'GK' || p.pos === 'GK') return { ok: false, reason: 'goalkeepers_cannot_retrain' };
  if ((p.fam[pos] ?? 0) < 18) return { ok: false, reason: 'not_familiar_enough' };
  const old = p.pos;
  p.alt = (p.alt || []).filter(x => x !== pos); if (!p.alt.includes(old)) p.alt.push(old);
  p.pos = pos; p.fam[pos] = 20; p.fam[old] = Math.max(p.fam[old] ?? 0, 18);
  return { ok: true };
}
