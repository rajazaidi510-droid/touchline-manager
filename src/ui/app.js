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
import { trainingScreen, trainPlayerScreen } from './training.js';
import { staffScreen } from './staff.js';
import { calendarScreen, timeMenu } from './calendar.js';
import { bidScreen, offerScreen, contractScreen, incomingScreen } from './negotiate.js';

// [regex, render(params...), tab, isRoot]
const ROUTES = [
  [/^\/start$/, () => startScreen(), null, true],
  [/^\/home$/, homeScreen, 'home', true],
  [/^\/inbox$/, inboxScreen, 'inbox', true],
  [/^\/msg\/(\d+)$/, messageScreen, 'inbox'],
  [/^\/squad$/, squadScreen, 'squad', true],
  [/^\/player\/(\d+)$/, playerScreen, 'squad'],
  [/^\/tactics$/, tacticsScreen, 'tactics', true],
  [/^\/matches$/, matchesScreen, 'matches', true],
  [/^\/matchday\/(\d+)$/, matchDayScreen, 'matches'],
  [/^\/report\/(\d+)(\/live)?$/, (id, live) => reportScreen(id, !!live), 'matches'],
  [/^\/training$/, trainingScreen, 'training', true],
  [/^\/training\/(\d+)$/, trainPlayerScreen, 'training'],
  [/^\/staff$/, staffScreen, 'staff', true],
  [/^\/calendar$/, calendarScreen, 'calendar', true],
  [/^\/bid\/(\d+)$/, bidScreen, 'transfers'],
  [/^\/offer\/(\d+)$/, offerScreen, 'transfers'],
  [/^\/contract\/(\d+)$/, (id) => contractScreen(id, 'offer'), 'transfers'],
  [/^\/renew\/(\d+)$/, (id) => contractScreen(id, 'renew'), 'squad'],
  [/^\/incoming\/(\d+)$/, incomingScreen, 'transfers'],
  [/^\/comps$/, compsScreen, 'comps', true],
  [/^\/comp\/([^/]+)$/, compScreen, 'comps'],
  [/^\/transfers(?:\/(\w+))?$/, transfersScreen, 'transfers', true],
  [/^\/finance$/, financeScreen, 'finance', true],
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
  document.querySelectorAll('#tabs a').forEach(a => { const on = a.dataset.tab === hit[2]; a.classList.toggle('on', on); if (on) { const tb = document.getElementById('tabs'); tb.scrollTo({ left: Math.max(0, a.offsetLeft - (tb.clientWidth - a.offsetWidth) / 2) }); } });
  let node;
  try { node = await hit[1](...params.map(x => (x === '' ? undefined : x))); }
  catch (e) { console.error(e); node = h('div', { class: 'card' }, h('h3', null, 'Something went wrong'), h('pre', { style: { whiteSpace: 'pre-wrap', fontSize: '12px', color: '#ff9a9a' } }, String(e && e.stack || e)), h('button', { class: 'btn block', onclick: () => go('/home') }, 'Go home')); }
  if (myTok !== token) { node && node._stop && node._stop(); return; }
  cleanup = node && node._stop ? () => node._stop() : null;
  clear(v); if (node) v.appendChild(node);
  v.scrollTop = prevScroll; lastHash = hashKey;
  updateChrome();
}

const TABS = [['home', 'Home', '/home'], ['squad', 'Squad', '/squad'], ['tactics', 'Tactics', '/tactics'], ['training', 'Training', '/training'], ['matches', 'Matches', '/matches'], ['transfers', 'Transfers', '/transfers'],
  ['inbox', 'Inbox', '/inbox'], ['comps', 'Competitions', '/comps'], ['finance', 'Finances', '/finance'], ['staff', 'Staff', '/staff'], ['calendar', 'Calendar', '/calendar'], ['more', 'More', '/more']];

function shell() {
  const app = document.getElementById('app');
  app.innerHTML = '';
  let pressT = null, longFired = false;
  const cont = h('div', { class: 'cont' },
    h('button', { id: 'btn-continue', onclick: () => { if (longFired) { longFired = false; return; } isRunning() ? stopContinue() : continueGame(); },
      onpointerdown: () => { longFired = false; pressT = setTimeout(() => { longFired = true; timeMenu(); }, 520); }, onpointerup: () => clearTimeout(pressT), onpointerleave: () => clearTimeout(pressT), onpointercancel: () => clearTimeout(pressT), oncontextmenu: e => e.preventDefault() }, 'Continue ▸'),
    h('button', { class: 'cm', id: 'btn-time', 'aria-label': 'Time options', onclick: () => timeMenu() }, '▾'));
  app.append(
    h('header', { class: 'top', id: 'top', style: { display: 'none' } },
      h('button', { class: 'back', 'aria-label': 'Back', onclick: () => (history.length > 1 ? history.back() : go('/home')) }, '‹'),
      h('div', { class: 'club' }, h('b', { id: 'top-name' }, 'Touchline Manager'), h('span', { id: 'top-sub' }, '')),
      cont),
    h('nav', { class: 'tabs', id: 'tabs', style: { display: 'none' } }, TABS.map(([k, l, p]) => {
      const a = h('a', { href: '#' + p, 'data-tab': k }, l);
      if (k === 'inbox' || k === 'transfers') a.appendChild(h('i', { class: 'dot', hidden: true }));
      return a;
    })),
    h('div', { class: 'progress', id: 'progress' }, h('span', { class: 'grow' }, ''), h('button', { class: 'btn sm', onclick: stopContinue }, 'Stop')),
    h('main', { id: 'view' }));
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
