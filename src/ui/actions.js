// App-level actions: continue loop, autosave, game switching.
import { S, go, userFixtureToday, userClub, rerender } from './ctx.js';
import { game, state } from './api.js';
import { toast, tick, crest, clear, sheet, h } from './dom.js';
import { fmt, fmtShort } from '../core/date.js';

let running = false, loopActive = false;
export const isRunning = () => running;
export const stopContinue = () => { running = false; };

/** Persist to the auto slot (fire and forget, never overlaps itself). */
export async function autosave(slot = 'auto') {
  const G = S.G; if (!G || S.saving) return;
  S.saving = true;
  try { await state.saveGame(G, slot); } catch (e) { console.warn('autosave failed', e); toast('Autosave failed: ' + (e.message || e)); }
  finally { S.saving = false; }
}

import { setCheckpointHook } from './compat.js';
setCheckpointHook(() => autosave());
export function setGame(G) { S.G = G; updateChrome(); }

export function updateChrome() {
  const G = S.G;
  const c = userClub();
  const name = document.getElementById('top-name'), sub = document.getElementById('top-sub'), btn = document.getElementById('btn-continue');
  if (!name) return;
  name.textContent = G ? (c ? c.name : 'Unemployed') : 'Touchline Manager';
  sub.textContent = G ? fmt(G.date) : '';
  const tc = document.getElementById('top-crest');
  if (tc) { const key = c ? c.id : ''; if (tc.dataset.k !== String(key)) { tc.dataset.k = key; clear(tc); if (c) tc.appendChild(crest(c, 24)); } }
  if (btn) {
    const mf = G && userFixtureToday();
    const urg = G && firstUrgent();
    btn.textContent = running ? 'Stop' : urg ? 'Open message' : mf ? 'Match day' : 'Continue';
    btn.className = running ? 'stop' : (mf || urg) ? 'blue' : '';
  }
  if (G) {
    const unread = G.inbox.filter(m => !m.read).length;
    const offers = c ? (G.market.offers || []).filter(o => o && (o.status === 'pending_user' || o.status === 'club_counter' || o.status === 'player_counter' || o.status === 'club_accepted') && o.direction !== 'in' || (o && o.direction === 'in' && o.status === 'pending_user')).length : 0;
    const d1 = document.getElementById('dot-inbox'); if (d1) { d1.textContent = unread > 99 ? '99+' : unread; d1.toggleAttribute('hidden', !unread); }
    const d2 = document.querySelector('#btabs [data-ptab=transfers] .dot'); if (d2) { d2.textContent = offers; d2.toggleAttribute('hidden', !offers); }
  }
}

/** First unread urgent message (FM-style: the game stops here and opens it). */
export function firstUrgent() {
  const G = S.G; if (!G) return null;
  const pid = G.pendingOpen;
  if (pid != null) { const m = G.inbox.find(x => x.id === pid && !x.read); if (m) return m; }
  return G.inbox.find(m => !m.read && m.urgent) || null;
}
/** Open the urgent message automatically (called after any stop). */
export function openUrgent() {
  const m = firstUrgent(); if (!m) return false;
  if (S.G.pendingOpen != null) S.G.pendingOpen = null;
  go('/msg/' + m.id); return true;
}

function setProgress(on, text) {
  const p = document.getElementById('progress'); if (!p) return;
  p.classList.toggle('on', on);
  if (text != null) p.querySelector('.grow').textContent = text;
}

/** Advance the game in time-sliced chunks until something needs the user. */
/** Continue = one day, like FM. untilMatch = old behaviour (run to the next match or decision). */
export async function continueGame(untilMatch = false) {
  const G = S.G; if (!G) return;
  if (running) { running = false; return; }   // a tap while the loop runs = Stop
  if (loopActive) return;                      // previous loop still winding down: ignore taps
  if (openUrgent()) return;
  const mf = userFixtureToday();
  if (mf) return go('/matchday/' + mf.id);
  loopActive = true; running = true; updateChrome();
  const start = G.date; let days = 0, res = null;
  setProgress(true, 'Simulating… ' + fmt(G.date));
  try {
    const cap = untilMatch ? 150 : 1;
    while (running && days < cap) {
      const t0 = performance.now();
      while (running && performance.now() - t0 < 25 && days < cap) {
        const r = game.advanceDay(G); days++;
        if (r && r.stop) { res = r; running = false; break; }
      }
      setProgress(true, `Simulating… ${fmt(G.date)}  (${days} days)`);
      const sub = document.getElementById('top-sub'); if (sub) sub.textContent = fmt(G.date);
      await tick(0);
    }
  } catch (e) {
    console.error(e); toast('Simulation error: ' + (e.message || e), 4000); running = false;
  }
  running = false; loopActive = false; setProgress(false); updateChrome();
  autosave();
  const evs = (res && res.events) || [];
  const sum = days >= 7 ? summarize(start, G.date) : null;
  const route = () => {
    if (res && res.reason === 'match') { go('/matchday/' + res.fixtureId); return; }
    if (!res && days === 0) return;
    if (res && res.reason === 'sacked' || evs.some(e => e.type === 'sacked')) { toast('You have been sacked', 3500); go('/jobs'); return; }
    if (res && (res.reason === 'inbox' || firstUrgent())) { if (openUrgent()) return; go('/home'); return; }
    if (res) { toast(evs.find(e => e.text)?.text || 'Paused: ' + res.reason, 2500); go('/home'); return; }
    if (untilMatch) toast(`Advanced to ${fmt(G.date)}`); rerender();
  };
  route();
  if (sum) setTimeout(() => showRunSummary(sum), 160);
}

/** Collect results, injuries and mail since a start date. */
function summarize(from, to) {
  const G = S.G, id = G.userClubId; const out = { from, to, results: [], injuries: [], mail: 0 };
  if (id != null) {
    for (const f of Object.values(G.fixtures)) if (f.result && f.date > from && f.date <= to && (f.home === id || f.away === id)) out.results.push(f);
    out.results.sort((a, b) => (a.date < b.date ? -1 : 1));
    const c = G.clubs[id]; if (c) for (const pid of c.playerIds) { const p = G.players[pid]; if (p && p.injury && p.injury.until > to && p.injury.since >= from) out.injuries.push(p); }
  }
  out.mail = G.inbox.filter(m => m.date > from && !m.read).length;
  return out;
}
function showRunSummary(sum) {
  const G = S.G, id = G.userClubId;
  sheet(`${fmtShort(sum.from)} to ${fmtShort(sum.to)}`, (b, close) => {
    const w = sum.results.filter(f => (f.home === id ? f.result.hg > f.result.ag : f.result.ag > f.result.hg)).length;
    const d = sum.results.filter(f => f.result.hg === f.result.ag).length, l = sum.results.length - w - d;
    b.appendChild(h('div', { class: 'stat3', id: 'run-summary' }, h('div', null, h('b', null, sum.results.length), h('span', null, 'Matches')), h('div', null, h('b', { class: 'grn' }, `${w}-${d}-${l}`), h('span', null, 'W-D-L')), h('div', null, h('b', null, sum.mail), h('span', null, 'New mail'))));
    sum.results.slice(-6).forEach(f => b.appendChild(h('div', { class: 'row', style: { minHeight: '34px', borderTop: '1px solid var(--bd)', cursor: 'pointer' }, onclick: () => { close(); go('/report/' + f.id); } }, h('span', { class: 'xs mu', style: { width: '46px' } }, fmtShort(f.date)), h('span', { class: 'grow ell' }, `${G.clubs[f.home]?.name} ${f.result.hg}-${f.result.ag} ${G.clubs[f.away]?.name}`))));
    if (sum.injuries.length) b.appendChild(h('div', { class: 'warn err', style: { margin: '8px 0 0' } }, 'Injured: ' + sum.injuries.map(p => p.name).join(', ')));
    b.appendChild(h('button', { class: 'btn pri block', style: { marginTop: '12px' }, onclick: close }, 'OK'));
  });
}

export async function loadSlot(slot) {
  let G = null;
  try { G = await state.loadGame(slot); }
  catch (e) { console.error(e); toast('This save is damaged and cannot be opened. You can delete it under Load / Delete saves.', 4500); return false; }
  if (!G) { toast('Save not found'); return false; }
  setGame(G); return true;
}
