// App shell: router, top bar, tabs, boot.
import { h, clear, toast } from './dom.js';
import { S, go, userClub } from './ctx.js';
import { continueGame, stopContinue, updateChrome, autosave, isRunning } from './actions.js';
import { startScreen } from './start.js';
import { homeScreen, inboxScreen, messageScreen } from './home.js';
import { squadScreen } from './squad.js';
import { playerScreen } from './player.js';
import { tacticsScreen } from './tactics.js';
import { matchDayScreen, reportScreen } from './match.js';
import { matchesScreen, compsScreen, compScreen } from './matches.js';
import { transfersScreen } from './transfers.js';
import { financeScreen } from './finance.js';
import { moreScreen, clubScreen, managerScreen, jobsScreen, savesScreen, settingsScreen } from './more.js';

// [regex, render(params...), tab, isRoot]
const ROUTES = [
  [/^\/start$/, () => startScreen(), null, true],
  [/^\/home$/, homeScreen, 'home', true],
  [/^\/inbox$/, inboxScreen, 'home'],
  [/^\/msg\/(\d+)$/, messageScreen, 'home'],
  [/^\/squad$/, squadScreen, 'squad', true],
  [/^\/player\/(\d+)$/, playerScreen, 'squad'],
  [/^\/tactics$/, tacticsScreen, 'tactics', true],
  [/^\/matches$/, matchesScreen, 'matches', true],
  [/^\/matchday\/(\d+)$/, matchDayScreen, 'matches'],
  [/^\/report\/(\d+)(\/live)?$/, (id, live) => reportScreen(id, !!live), 'matches'],
  [/^\/comps$/, compsScreen, 'more'],
  [/^\/comp\/([^/]+)$/, compScreen, 'more'],
  [/^\/transfers(?:\/(\w+))?$/, transfersScreen, 'transfers', true],
  [/^\/finance$/, financeScreen, 'more'],
  [/^\/more$/, moreScreen, 'more', true],
  [/^\/club\/?(\d*)$/, clubScreen, 'more'],
  [/^\/manager$/, managerScreen, 'more'],
  [/^\/jobs$/, jobsScreen, 'more'],
  [/^\/saves$/, savesScreen, 'more'],
  [/^\/settings$/, settingsScreen, 'more'],
];

let lastHash = null, token = 0, cleanup = null;
const view = () => document.getElementById('view');

async function render() {
  if (location.hash !== render.lastHash) document.querySelectorAll('body > .ov').forEach(o => o.remove()); // close open sheets when the route changes
  render.lastHash = location.hash;
  const myTok = ++token;
  const path = decodeURIComponent((location.hash || '').replace(/^#/, '')) || (S.G ? '/home' : '/start');
  const hashKey = location.hash;
  let target = path;
  if (!S.G && !path.startsWith('/start')) target = '/start';
  if (target !== path) { location.replace('#' + target); return; }
  const v = view();
  const prevScroll = hashKey === lastHash ? v.scrollTop : 0;
  if (cleanup) { try { cleanup(); } catch {} cleanup = null; }
  let hit = null, params = [];
  for (const r of ROUTES) { const m = path.match(r[0]); if (m) { hit = r; params = m.slice(1); break; } }
  if (!hit) { location.replace(S.G ? '#/home' : '#/start'); return; }
  const bare = hit[2] == null;
  document.getElementById('top').style.display = bare ? 'none' : '';
  document.getElementById('tabs').style.display = bare ? 'none' : '';
  document.getElementById('top').classList.toggle('sub', !hit[3]);
  document.querySelectorAll('#tabs a').forEach(a => a.classList.toggle('on', a.dataset.tab === hit[2]));
  let node;
  try { node = await hit[1](...params.map(x => (x === '' ? undefined : x))); }
  catch (e) { console.error(e); node = h('div', { class: 'card' }, h('h3', null, 'Something went wrong'), h('pre', { style: { whiteSpace: 'pre-wrap', fontSize: '12px', color: '#ff9a9a' } }, String(e && e.stack || e)), h('button', { class: 'btn block', onclick: () => go('/home') }, 'Go home')); }
  if (myTok !== token) { node && node._stop && node._stop(); return; }
  cleanup = node && node._stop ? () => node._stop() : null;
  clear(v); if (node) v.appendChild(node);
  v.scrollTop = prevScroll; lastHash = hashKey;
  updateChrome();
}

const icons = {
  home: '<path d="M3 11l9-8 9 8M5 10v10h14V10"/>', squad: '<circle cx="9" cy="8" r="3.2"/><path d="M3 20c0-3.5 2.7-6 6-6s6 2.5 6 6"/><circle cx="17" cy="9" r="2.4"/><path d="M17 14c2.5 0 4.5 2 4.5 5"/>',
  tactics: '<rect x="3" y="3" width="18" height="18" rx="2"/><path d="M3 12h18"/><circle cx="12" cy="12" r="3"/><path d="M8 3v3h8V3M8 21v-3h8v3"/>',
  matches: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/>', transfers: '<path d="M4 8h14l-3-3M20 16H6l3 3"/>', more: '<circle cx="5" cy="12" r="1.6"/><circle cx="12" cy="12" r="1.6"/><circle cx="19" cy="12" r="1.6"/>',
};
const TABS = [['home', 'Home', '/home'], ['squad', 'Squad', '/squad'], ['tactics', 'Tactics', '/tactics'], ['matches', 'Matches', '/matches'], ['transfers', 'Transfers', '/transfers'], ['more', 'More', '/more']];

function shell() {
  const app = document.getElementById('app');
  app.innerHTML = '';
  app.append(
    h('header', { class: 'top', id: 'top', style: { display: 'none' } },
      h('button', { class: 'back', 'aria-label': 'Back', onclick: () => (history.length > 1 ? history.back() : go('/home')) }, '‹'),
      h('div', { class: 'club' }, h('b', { id: 'top-name' }, 'Touchline Manager'), h('span', { id: 'top-sub' }, '')),
      h('button', { class: 'btn pri', id: 'btn-continue', onclick: () => (isRunning() ? stopContinue() : continueGame()) }, 'Continue')),
    h('div', { class: 'progress', id: 'progress' }, h('span', { class: 'grow' }, ''), h('button', { class: 'btn sm', onclick: stopContinue }, 'Stop')),
    h('main', { id: 'view' }),
    h('nav', { class: 'tabs', id: 'tabs', style: { display: 'none' } }, TABS.map(([k, l, p]) => {
      const a = h('a', { href: '#' + p, 'data-tab': k }, h('span', { html: `<svg viewBox="0 0 24 24">${icons[k]}</svg>` }), l);
      if (k === 'home' || k === 'transfers') a.appendChild(h('i', { class: 'dot', hidden: true }));
      return a;
    })));
}

function boot() {
  shell();
  window.addEventListener('hashchange', render);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden' && S.G) autosave(); });
  window.addEventListener('pagehide', () => { if (S.G) autosave(); });
  window.addEventListener('error', e => console.warn('window error', e.message));
  if (!location.hash) location.replace('#/start'); else render();
  if ('serviceWorker' in navigator && location.protocol !== 'file:') navigator.serviceWorker.register('sw.js').catch(e => console.warn('SW failed', e));
}
window.__touchline = S;
boot();
