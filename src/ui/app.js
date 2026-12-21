// App shell: router, top bar, tabs, boot.
import { h, clear, toast } from './dom.js';
import { icon } from './icons.js';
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
  [/^\/start(?:\/(name|league|club|saves))?$/, step => startScreen(step), null, true],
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
  const prim = TAB_PRIMARY[hit[2]];
  document.getElementById('btabs').style.display = bare ? 'none' : '';
  if (bare) document.getElementById('tabs').style.display = 'none'; else paintStrip(prim, hit[2]);
  document.getElementById('top').classList.toggle('sub', !hit[3] && !SUBS[prim]?.some(x => x[2] === path) );
  document.querySelectorAll('#btabs a').forEach(a => a.classList.toggle('on', a.dataset.ptab === prim));
  let node;
  try { node = await hit[1](...params.map(x => (x === '' ? undefined : x))); }
  catch (e) { console.error(e); node = h('div', { class: 'card' }, h('h3', null, 'Something went wrong'), h('pre', { style: { whiteSpace: 'pre-wrap', fontSize: '12px', color: '#ff9a9a' } }, String(e && e.stack || e)), h('button', { class: 'btn block', onclick: () => go('/home') }, 'Go home')); }
  if (myTok !== token) { node && node._stop && node._stop(); return; }
  cleanup = node && node._stop ? () => node._stop() : null;
  clear(v); if (node) v.appendChild(node);
  v.scrollTop = prevScroll; lastHash = hashKey;
  updateChrome();
}

const PRIMARY = [['home', 'Home', '/home', 'home'], ['squad', 'Squad', '/squad', 'shirt'], ['tactics', 'Tactics', '/tactics', 'clipboard'], ['transfers', 'Transfers', '/transfers', 'swap'], ['more', 'More', '/more', 'more']];
// sub-page strip under the header for sections that have sub-pages: [routeTab, label, path]
const SUBS = {
  home: [['home', 'Overview', '/home'], ['matches', 'Matches', '/matches'], ['comps', 'Competitions', '/comps'], ['calendar', 'Calendar', '/calendar']],
  squad: [['squad', 'Squad', '/squad'], ['training', 'Training', '/training'], ['staff', 'Staff', '/staff']],
  transfers: [['transfers', 'Market', '/transfers'], ['finance', 'Finances', '/finance']],
};
const TAB_PRIMARY = { home: 'home', inbox: 'home', matches: 'home', comps: 'home', calendar: 'home', squad: 'squad', training: 'squad', staff: 'squad', tactics: 'tactics', transfers: 'transfers', finance: 'transfers', more: 'more' };

function paintStrip(prim, cur) {
  const strip = document.getElementById('tabs'); const subs = SUBS[prim];
  if (!subs) { strip.style.display = 'none'; return; }
  strip.style.display = '';
  clear(strip);
  subs.forEach(([k, l, p]) => strip.appendChild(h('a', { href: '#' + p, 'data-tab': k, class: k === cur ? 'on' : '' }, l)));
}

function shell() {
  const app = document.getElementById('app');
  app.innerHTML = '';
  let pressT = null, longFired = false;
  const cont = h('div', { class: 'cont' },
    h('button', { id: 'btn-continue', onclick: () => { if (longFired) { longFired = false; return; } isRunning() ? stopContinue() : continueGame(); },
      onpointerdown: () => { longFired = false; pressT = setTimeout(() => { longFired = true; timeMenu(); }, 520); }, onpointerup: () => clearTimeout(pressT), onpointerleave: () => clearTimeout(pressT), onpointercancel: () => clearTimeout(pressT), oncontextmenu: e => e.preventDefault() }, 'Continue'),
    h('button', { class: 'cm', id: 'btn-time', 'aria-label': 'Time options', onclick: () => timeMenu() }, icon('chev', 14, 'rot')));
  const bell = h('button', { class: 'hbtn', id: 'btn-inbox', 'aria-label': 'Inbox', onclick: () => go('/inbox') }, icon('bell', 21), h('i', { class: 'dot', id: 'dot-inbox', hidden: true }));
  app.append(
    h('header', { class: 'top', id: 'top', style: { display: 'none' } },
      h('button', { class: 'back', 'aria-label': 'Back', onclick: () => (history.length > 1 ? history.back() : go('/home')) }, icon('back', 22)),
      h('span', { id: 'top-crest', class: 'tcrest' }),
      h('div', { class: 'club' }, h('b', { id: 'top-name' }, 'Touchline Manager'), h('span', { id: 'top-sub' }, '')),
      bell, cont),
    h('nav', { class: 'tabs', id: 'tabs', style: { display: 'none' } }),
    h('div', { class: 'progress', id: 'progress' }, h('span', { class: 'grow' }, ''), h('button', { class: 'btn sm', onclick: stopContinue }, 'Stop')),
    h('main', { id: 'view' }),
    h('nav', { class: 'btabs', id: 'btabs', style: { display: 'none' } }, PRIMARY.map(([k, l, p, ic]) => {
      const a = h('a', { href: '#' + p, 'data-ptab': k }, icon(ic, 22), h('span', null, l));
      if (k === 'transfers') a.appendChild(h('i', { class: 'dot', hidden: true }));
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
