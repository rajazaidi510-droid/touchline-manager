// More menu, club view, manager & jobs, save/load, settings.
import { h, card, pill, crest, rt, empty, pageTitle, sheet, confirmSheet, toast, busy, tick, bar, stars, posBadge, toggle } from './dom.js';
import { S, go, club, clubName, userClub, ovrOf, ageOf, rerender, formOf, clubFixtures, nationName } from './ctx.js';
import { managers, state, safe } from './api.js';
import { posInLeague, ordinal, EXPECT } from './helpers.js';
import { formPills } from './home.js';
import { fixtureRow } from './matches.js';
import { icon } from './icons.js';
import { maybeTour } from './tour.js';
import { fmtMoney } from '../core/util.js';
import { fmt } from '../core/date.js';
import { autosave, setGame, loadSlot, updateChrome } from './actions.js';

const link = (path, title, sub, ico) => h('div', { class: 'item chev', onclick: () => go(path) }, ico ? h('span', { class: 'mu' }, icon(ico, 20)) : null, h('div', { class: 'grow' }, h('div', { class: 't' }, title), sub ? h('div', { class: 's' }, sub) : null));

export function moreScreen() {
  const G = S.G, c = userClub(), m = G.managers[G.userManagerId];
  const grp = (t, ...kids) => h('div', null, h('div', { class: 'sec' }, h('span', null, t)), h('div', { class: 'card flush list' }, ...kids));
  return h('div', null, pageTitle('More'),
    grp('Club', link('/club/' + (c ? c.id : ''), 'Club profile', c ? c.name : 'You have no club', 'shirt')),
    grp('Manager', link('/manager', 'Manager profile', m && m.name ? m.name : '', 'user'), link('/jobs', 'Jobs & vacancies', c ? 'Offers and open positions' : 'You are unemployed', 'flag')),
    grp('Game', link('/saves', 'Save / Load', 'Slots and autosave', 'chart'), link('/settings', 'Settings', 'About and app options', 'gear')));
}

// ---------- club ----------
export function clubScreen(id) {
  const G = S.G, c = id ? club(+id) : userClub();
  if (!c) return empty(id ? 'Club not found' : 'No club');
  const own = c.id === G.userClubId, L = G.leagues[c.leagueId], mgr = G.managers[c.managerId];
  const ps = c.playerIds.map(i => G.players[i]).filter(Boolean).sort((a, b) => ovrOf(b) - ovrOf(a));
  const pos = posInLeague(c.id);
  const root = h('div', null, h('div', { class: 'hero' }, h('div', { class: 'row' }, crest(c), h('div', { class: 'grow' }, h('div', { class: 'b', style: { fontSize: '20px' } }, c.name), h('div', { class: 'mu sm' }, `${L?.name || ''} · ${c.country}`)))),
    h('div', { class: 'card' }, h('div', { class: 'kv' },
      h('div', null, h('span', null, 'Prestige'), h('b', { class: 'stars' }, stars(c.prestige / 20))), h('div', null, h('span', null, 'League position'), h('b', null, pos ? `${ordinal(pos.pos)} (${pos.row.pts} pts)` : '-')),
      h('div', null, h('span', null, 'Manager'), h('b', null, mgr ? mgr.name : 'Vacant')), h('div', null, h('span', null, 'Style'), h('b', null, mgr?.style ? String(mgr.style).replace('_', ' ') : '-')),
      h('div', null, h('span', null, 'Stadium'), h('b', null, (c.capacity || 0).toLocaleString('en-GB'))), h('div', null, h('span', null, 'Ticket price'), h('b', null, '€' + c.ticketPrice)),
      h('div', null, h('span', null, 'Best XI avg'), h('b', null, (ps.slice(0, 11).reduce((s, p) => s + ovrOf(p), 0) / Math.max(1, Math.min(11, ps.length))).toFixed(1))), h('div', null, h('span', null, 'Form'), formPills(formOf(c.id))))));
  if (own) root.appendChild(h('div', { class: 'card' }, h('div', { class: 'row' }, h('button', { class: 'btn grow', onclick: () => go('/squad') }, 'Squad'), h('button', { class: 'btn grow', onclick: () => go('/finance') }, 'Finances'))));
  const recent = clubFixtures(c.id).filter(f => f.result).slice(-5).reverse();
  if (recent.length) root.appendChild(h('div', { class: 'card flush' }, h('div', { style: { padding: '12px 12px 4px' } }, h('h3', null, 'Recent results')), h('div', { class: 'list' }, recent.map(f => fixtureRow(f, c.id)))));
  root.appendChild(h('div', { class: 'card flush' }, h('div', { style: { padding: '12px 12px 4px' } }, h('h3', null, 'Squad')), h('div', { class: 'list' }, ps.slice(0, 40).map(p => h('div', { class: 'item chev', onclick: () => go('/player/' + p.id) }, posBadge(p.pos), h('div', { class: 'grow' }, h('div', { class: 't ell' }, p.name), h('div', { class: 's' }, `${ageOf(p)}y · ${fmtMoney(p.value || 0)}`)), rt(ovrOf(p)))))));
  return root;
}

// ---------- manager & jobs ----------
export function managerScreen() {
  const G = S.G, m = G.managers[G.userManagerId]; if (!m) return empty('No manager');
  const c = userClub();
  return h('div', null, pageTitle('Manager'), h('div', { class: 'card' }, h('div', { class: 'kv' },
    h('div', null, h('span', null, 'Name'), h('b', null, m.name)), h('div', null, h('span', null, 'Reputation'), h('b', null, Math.round(m.reputation))),
    h('div', null, h('span', null, 'Club'), h('b', null, c ? c.name : 'Unemployed')), h('div', null, h('span', null, 'Style'), h('b', null, String(m.style || '-').replace('_', ' '))),
    h('div', null, h('span', null, 'Attacking'), h('b', null, m.attack)), h('div', null, h('span', null, 'Defending'), h('b', null, m.defence)),
    h('div', null, h('span', null, 'Youth'), h('b', null, m.youth)), h('div', null, h('span', null, 'Man management'), h('b', null, m.manMgmt))),
    h('div', { style: { marginTop: '10px' } }, bar(m.reputation, 100))),
    h('div', { class: 'card flush' }, h('div', { style: { padding: '12px 12px 4px' } }, h('h3', null, 'Career history')),
      (m.history || []).length ? h('div', { class: 'list' }, [...m.history].reverse().map(x => h('div', { class: 'item' }, h('div', { class: 'grow' }, h('div', { class: 't' }, clubName(x.clubId)), h('div', { class: 's' }, `${x.season}/${String(x.season + 1).slice(2)} · ${x.pos != null ? 'finished ' + ordinal(x.pos) : ''}`)), (x.trophies || []).length ? pill((x.trophies.length) + ' 🏆', 'y') : null))) : empty('No history yet')),
    h('button', { class: 'btn block', onclick: () => go('/jobs') }, 'Job market'));
}

const idOf = x => (typeof x === 'number' ? x : x?.clubId ?? x?.id);
const JOB_REASON = { no_vacancy: 'That club has no vacancy.', reputation_too_low: 'Your reputation is too low for that club.', preferred_other_candidate: 'They preferred another candidate.', already_yours: 'You already manage that club.', recently_rejected: 'They turned you down recently. Try again in a couple of months.', offer_expired: 'That job offer has expired.', expired: 'That job offer has expired.', no_offer: 'That job offer is no longer available.' };
export const jobReason = r => JOB_REASON[r] || String(r || 'Not possible right now').replace(/_/g, ' ');
export function jobsScreen() {
  const G = S.G, c = userClub();
  const raw = safe(managers.jobOffers, [G], []); const offers = (Array.isArray(raw) ? raw : []).map(x => ({ id: idOf(x), o: x })).filter(x => G.clubs[x.id]);
  const vac = Object.values(G.clubs).filter(x => (x.managerId == null || G.market.vacant?.[x.id]) && x.id !== G.userClubId && G.leagues[x.leagueId]?.kind !== 'pool' && !offers.some(o => o.id === x.id)).sort((a, b) => b.prestige - a.prestige).slice(0, 40);
  const root = h('div', null, pageTitle('Jobs'));
  if (!c) root.appendChild(h('div', { class: 'warn' }, 'You are unemployed. Apply for a vacancy or wait for offers (use Continue to pass time).'));
  root.appendChild(h('div', { class: 'card flush' }, h('div', { style: { padding: '12px 12px 4px' } }, h('h3', null, 'Job offers')),
    offers.length ? h('div', { class: 'list' }, offers.map(({ id }) => { const k = G.clubs[id]; return h('div', { class: 'item' }, crest(k), h('div', { class: 'grow', onclick: () => go('/club/' + id) }, h('div', { class: 't' }, k.name), h('div', { class: 's' }, `${G.leagues[k.leagueId]?.name || ''} · ${EXPECT[k.board?.expectation] || ''}`)),
      h('button', { class: 'btn sm pri', onclick: () => confirmSheet('Accept job at ' + k.name + '?', c ? `You will leave ${c.name}. This cannot be undone.` : 'You will become their manager.', 'Accept', () => { const r = safe(managers.acceptJob, [G, id], null); if (r === null || r.ok === false) toast(jobReason(r?.reason)); else { toast('Welcome to ' + k.name); updateChrome(); go('/home'); } }) }, 'Accept')); })) : empty('No offers at the moment')));
  root.appendChild(h('div', { class: 'card flush' }, h('div', { style: { padding: '12px 12px 4px' } }, h('h3', null, 'Vacancies')),
    vac.length ? h('div', { class: 'list' }, vac.map(k => h('div', { class: 'item' }, crest(k), h('div', { class: 'grow', onclick: () => go('/club/' + k.id) }, h('div', { class: 't' }, k.name), h('div', { class: 's' }, `${G.leagues[k.leagueId]?.name || ''} · ${'★'.repeat(Math.max(1, Math.round(k.prestige / 20)))}`)),
      h('button', { class: 'btn sm', 'data-apply': k.id, onclick: () => { const r = safe(managers.applyForJob, [G, k.id], null); if (r === null) { toast('Job market not available yet'); return; }
        if (r.accepted === false || r.ok === false) { toast(JOB_REASON[r.reason] || String(r.reason || 'Application rejected').replace(/_/g, ' '), 3000); return; }
        confirmSheet(k.name + ' want you!', `${k.name} offer you the job. Accepting is final once you start.${c ? ' You leave ' + c.name + '.' : ''}`, 'Accept job', () => { const a = safe(managers.acceptJob, [G, k.id], null); if (!a || a.ok === false) toast(jobReason(a?.reason)); else { toast('Welcome to ' + k.name); updateChrome(); go('/home'); } }); } }, 'Apply')))) : empty('No vacancies right now')));
  return root;
}

// ---------- saves ----------
export async function savesScreen() {
  const G = S.G; const saves = (await state.listSaves().catch(() => [])).sort((a, b) => (b.savedAt || '').localeCompare(a.savedAt || ''));
  const root = h('div', null, pageTitle('Save / Load'));
  const doSave = async slot => { const b = busy('Saving…'); await tick(30); try { await state.saveGame(G, slot); toast('Saved to ' + slot); } catch (e) { toast('Save failed: ' + e.message, 3500); } finally { b.done(); rerender(); } };
  root.appendChild(h('div', { class: 'card' }, h('h3', null, 'Save current game'), h('div', { class: 'chips' }, ['slot1', 'slot2', 'slot3'].map(s => h('button', { class: 'btn', 'data-save': s, onclick: () => { if (saves.some(x => x.slot === s)) confirmSheet('Overwrite ' + s + '?', 'The existing save in this slot will be replaced and cannot be recovered.', 'Overwrite', () => doSave(s), true); else doSave(s); } }, s.replace('slot', 'Slot '))))));
  root.appendChild(h('div', { class: 'card flush' }, h('div', { style: { padding: '12px 12px 4px' } }, h('h3', null, 'Saved games')), saves.length ? h('div', { class: 'list' }, saves.map(s => h('div', { class: 'item' }, h('div', { class: 'grow' }, h('div', { class: 't' }, `${s.slot === 'auto' ? 'Autosave' : s.slot}: ${s.club}`), h('div', { class: 's' }, fmt(s.date))),
    h('button', { class: 'btn sm pri', onclick: () => confirmSheet('Load ' + s.slot + '?', 'Unsaved progress in the current game will be lost.', 'Load', async () => { const b = busy('Loading…'); await tick(30); try { if (await loadSlot(s.slot)) go('/home'); } finally { b.done(); } }) }, 'Load'),
    h('button', { class: 'btn sm dn', onclick: () => confirmSheet('Delete ' + s.slot + '?', 'This permanently deletes the save. It cannot be undone.', 'Delete', async () => { await state.deleteSave(s.slot); rerender(); }, true) }, 'Del')))) : empty('No saves')));
  return root;
}

// ---------- settings ----------
export function settingsScreen() {
  const G = S.G;
  const root = h('div', null, pageTitle('Settings'));
  if (G) {
    G.settings ||= { noSack: false };
    root.appendChild(h('div', { class: 'card' }, h('h3', null, 'Career'),
      toggle('Job security (no sacking)', !!G.settings.noSack, v => { G.settings.noSack = v; autosave(); toast(v ? 'Job security on: the board can no longer sack you' : 'Job security off: results matter again'); rerender(); },
        'The board can still complain, but never sacks you.')));
  }
  root.appendChild(h('div', { class: 'card' }, h('h3', null, 'Game'),
    h('div', { style: { display: 'grid', gap: '8px' } },
      h('button', { class: 'btn', onclick: async () => { await autosave(); toast('Saved'); } }, 'Save now'),
      h('button', { class: 'btn', id: 'btn-tour', onclick: () => maybeTour(true) }, 'Replay the intro tour'),
      h('button', { class: 'btn', onclick: () => confirmSheet('Quit to main menu?', 'The game autosaves first. You can continue from the main menu.', 'Quit', async () => { await autosave(); S.G = null; go('/start'); }) }, 'Quit to main menu'),
      h('button', { class: 'btn', onclick: async () => { try { const regs = await navigator.serviceWorker.getRegistrations(); await Promise.all(regs.map(r => r.unregister())); for (const k of await caches.keys()) await caches.delete(k); toast('Cache cleared. Reloading…'); setTimeout(() => location.reload(), 600); } catch (e) { toast('Not available: ' + e.message); } } }, 'Update app (clear cache, keep saves)'))));
  root.appendChild(h('p', { class: 'xs mu' }, 'Touchline Manager. All data is stored on this device (IndexedDB). Saves are never uploaded.'));
  return root;
}
