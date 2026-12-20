// App-level actions: continue loop, autosave, game switching.
import { S, go, userFixtureToday, userClub, rerender } from './ctx.js';
import { game, state } from './api.js';
import { toast, tick } from './dom.js';
import { fmt } from '../core/date.js';

let running = false;
export const isRunning = () => running;
export const stopContinue = () => { running = false; };

/** Persist to the auto slot (fire and forget, never overlaps itself). */
export async function autosave(slot = 'auto') {
  const G = S.G; if (!G || S.saving) return;
  S.saving = true;
  try { await state.saveGame(G, slot); } catch (e) { console.warn('autosave failed', e); toast('Autosave failed: ' + (e.message || e)); }
  finally { S.saving = false; }
}

export function setGame(G) { S.G = G; updateChrome(); }

export function updateChrome() {
  const G = S.G;
  const c = userClub();
  const name = document.getElementById('top-name'), sub = document.getElementById('top-sub'), btn = document.getElementById('btn-continue');
  if (!name) return;
  name.textContent = G ? (c ? c.name : 'Unemployed') : 'Touchline Manager';
  sub.textContent = G ? fmt(G.date) : '';
  if (btn) {
    const mf = G && userFixtureToday();
    btn.textContent = running ? 'Stop' : mf ? 'Match day' : 'Continue';
    btn.className = 'btn ' + (mf ? 'blue' : 'pri');
  }
  const tabs = document.getElementById('tabs');
  if (tabs && G) {
    const unread = G.inbox.some(m => !m.read && m.urgent);
    const offers = c ? (G.market.offers || []).some(o => o && o.status === 'pending' && S.G.players[o.playerId]?.clubId === c.id && o.toClubId !== c.id) : false;
    tabs.querySelector('[data-tab=home] .dot')?.toggleAttribute('hidden', !unread);
    tabs.querySelector('[data-tab=transfers] .dot')?.toggleAttribute('hidden', !offers);
  }
}

function setProgress(on, text) {
  const p = document.getElementById('progress'); if (!p) return;
  p.classList.toggle('on', on);
  if (text != null) p.querySelector('.grow').textContent = text;
}

/** Advance the game in time-sliced chunks until something needs the user. */
export async function continueGame() {
  const G = S.G; if (!G) return;
  if (running) { running = false; return; }
  const mf = userFixtureToday();
  if (mf) return go('/matchday/' + mf.id);
  running = true; updateChrome();
  const start = G.date; let days = 0, res = null;
  setProgress(true, 'Simulating… ' + fmt(G.date));
  try {
    while (running && days < 150) {
      const t0 = performance.now();
      while (running && performance.now() - t0 < 25 && days < 150) {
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
  running = false; setProgress(false); updateChrome();
  autosave();
  const evs = (res && res.events) || [];
  if (res && res.reason === 'match') { go('/matchday/' + res.fixtureId); return; }
  if (!res && days === 0) return;
  if (res && res.reason === 'sacked' || evs.some(e => e.type === 'sacked')) { toast('You have been sacked', 3500); go('/jobs'); return; }
  if (res && res.reason === 'inbox') { toast('Urgent message in your inbox', 2500); go('/home'); return; }
  if (res) { toast(evs.find(e => e.text)?.text || 'Paused: ' + res.reason, 2500); go('/home'); return; }
  toast(`Advanced to ${fmt(G.date)}`); rerender();
}

export async function loadSlot(slot) {
  const G = await state.loadGame(slot);
  if (!G) { toast('Save not found'); return false; }
  setGame(G); return true;
}
