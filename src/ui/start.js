// Start screen: continue / new game wizard / load / delete.
import { h, card, crest, busy, tick, toast, confirmSheet, clear, pill, toggle } from './dom.js';
import { S, go } from './ctx.js';
import { state } from './api.js';
import { setGame, autosave, loadSlot } from './actions.js';
import { fmtMoney } from '../core/util.js';
import { maybeTour } from './tour.js';
import { icon } from './icons.js';
import { fmt, fmtShort } from '../core/date.js';
const niceDate = d => { try { return /^\d{4}-\d{2}-\d{2}$/.test(d || '') ? fmt(d) : (d || ''); } catch { return d || ''; } };
const standalone = () => !!(navigator.standalone || (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches));

const st = { step: 'home', name: '', leagueId: null, saves: null, noSack: false };

async function fetchJSON(url) { const r = await fetch(url); if (!r.ok) throw new Error(url + ' ' + r.status); return r.json(); }
export async function loadWorld() { if (!S.data) S.data = {}; if (!S.data.world) S.data.world = await fetchJSON('data/world.json'); return S.data.world; }
async function loadPlayers() { if (!S.data.players) S.data.players = await fetchJSON('data/players.json'); return S.data.players; }

const stars = p => { const n = Math.max(1, Math.min(5, Math.round(p / 20))); return '★'.repeat(n) + '☆'.repeat(5 - n); };
/** Plain-language difficulty of a club inside its league (by prestige rank). */
function difficulty(club, league) {
  const ids = league.clubIds.map(id => S.data.world.clubs.find(c => c.id === id)).filter(Boolean).sort((a, b) => b.prestige - a.prestige);
  const r = ids.findIndex(c => c.id === club.id) / Math.max(1, ids.length - 1);
  return r <= 0.25 ? ['easy', 'Easy'] : r <= 0.7 ? ['med', 'Medium'] : ['hard', 'Hard'];
}
function expectation(club, league) {
  const ids = league.clubIds.map(id => S.data.world.clubs.find(c => c.id === id)).filter(Boolean).sort((a, b) => b.prestige - a.prestige);
  const rank = ids.findIndex(c => c.id === club.id) + 1, n = ids.length;
  if (league.tier > 1) return rank <= 4 ? 'Win promotion' : rank <= n / 2 ? 'Reach the play-offs' : rank <= n - 5 ? 'Finish mid-table' : 'Avoid relegation';
  if (rank <= 2) return 'Win the league'; if (rank <= 4) return 'Qualify for the Champions League'; if (rank <= 7) return 'Qualify for Europe';
  if (rank <= n / 2) return 'Finish in the top half'; if (rank <= n - 5) return 'Finish mid-table'; return 'Avoid relegation';
}

// Each setup step is its own route (#/start/name, /league, /club, /saves), so the on-screen back arrow
// and the iPhone swipe-back gesture both work.
const DEPTH = { home: 0, name: 1, saves: 1, league: 2, club: 3 };
const PARENT = { name: 'home', saves: 'home', league: 'name', club: 'league' };
const TITLE = { name: 'New career', saves: 'Saved games', league: 'Choose a league', club: 'Choose a club' };
let entryDepth = null;
const pathOf = step => (step === 'home' ? '/start' : '/start/' + step);
function goStep(step) { go(pathOf(step)); }
function goBack() {
  const cur = st.step, parent = PARENT[cur] || 'home';
  if (entryDepth != null && entryDepth < DEPTH[cur]) history.back();   // we came here by moving forward: step back in history
  else location.replace('#' + pathOf(parent));
}
export function startScreen(step = 'home') {
  if (!DEPTH.hasOwnProperty(step)) step = 'home';
  // Guard deep links / reloads into a step whose prerequisites are missing.
  if ((step === 'league' || step === 'club') && st.name.trim().length < 2) step = 'name';
  if (step === 'club' && !st.leagueId) step = 'league';
  if (location.hash !== '#' + pathOf(step)) history.replaceState(null, '', '#' + pathOf(step));
  if (entryDepth == null || step === 'home') entryDepth = DEPTH[step];
  st.step = step;
  const root = h('div', { class: 'start' });
  paint(root);
  return root;
}

async function paint(root) {
  clear(root);
  if (st.step === 'home') {
    root.appendChild(h('div', { class: 'splash' },
      h('div', { class: 'splash-pitch' }),
      h('div', { class: 'splash-in' },
        h('div', { class: 'splash-kicker' }, 'Season 2026/27'),
        h('div', { class: 'logo' }, h('span', { class: 'lg-ic' }, icon('ball', 30)), 'Touchline ', h('span', null, 'Manager')),
        h('div', { class: 'splash-sub' }, 'Build a club. Out-think the opposition. Win it all.'),
        h('div', { class: 'splash-facts' }, ['17,800 real players', '10 top leagues', 'Champions League · Europa · Conference'].map(t => h('span', null, t))))));
  } else {
    root.appendChild(h('div', { class: 'start-top' }, h('button', { class: 'sback', id: 'btn-start-back', 'aria-label': 'Back', onclick: goBack }, icon('back', 22)), h('span', null, TITLE[st.step] || '')));
    root.appendChild(h('div', { style: { margin: '8px 0 18px' } }, h('div', { class: 'logo' }, h('span', { class: 'lg-ic' }, icon('ball', 30)), 'Touchline ', h('span', null, 'Manager')), h('div', { class: 'mu' }, 'Offline football management. Your data stays on this phone.')));
  }
  if (st.step === 'home') return paintHome(root);
  if (st.step === 'name') return paintName(root);
  if (st.step === 'league') return paintLeague(root);
  if (st.step === 'club') return paintClub(root);
  if (st.step === 'saves') return paintSaves(root);
}

async function paintHome(root) {
  let saves = [];
  try { saves = await state.listSaves(); } catch (e) { console.warn(e); }
  st.saves = saves;
  const auto = saves.find(s => s.slot === 'auto') || [...saves].sort((a, b) => (b.savedAt || '').localeCompare(a.savedAt || ''))[0];
  if (auto) {
    root.appendChild(h('div', { class: 'hero' },
      h('div', { class: 'mu sm' }, 'Last save'),
      h('div', { class: 'b', style: { fontSize: '20px' } }, auto.club),
      h('div', { class: 'mu' }, `${auto.manager || ''} · ${niceDate(auto.date)}`),
      h('button', { class: 'btn pri block', style: { marginTop: '14px' }, id: 'btn-resume', onclick: async () => {
        const b = busy('Loading save…'); await tick(30);
        try { if (await loadSlot(auto.slot)) go('/home'); } finally { b.done(); }
      } }, 'Continue')));
  }
  root.appendChild(h('button', { class: 'btn pri block', id: 'btn-new', style: { marginBottom: '10px' }, onclick: () => { const go2 = () => goStep('name'); if (saves.some(x => x.slot === 'auto')) confirmSheet('Start a new career?', 'This will overwrite your current career (the autosave). Games in manual save slots are not affected.', 'New Game', go2, true); else go2(); } }, 'New Game'));
  if (saves.length) root.appendChild(h('button', { class: 'btn block', id: 'btn-load', onclick: () => goStep('saves') }, `Load / Delete saves (${saves.length})`));
  if (!standalone()) root.appendChild(h('p', { class: 'mu sm', style: { marginTop: '24px' } }, 'Tip: use your browser menu, "Add to Home screen", then open it once online. After that it runs fully offline.'));
}

function paintName(root) {
  const inp = h('input', { type: 'text', value: st.name, id: 'inp-name', maxlength: 28, autocomplete: 'off', autocapitalize: 'words', placeholder: 'e.g. Alex Morgan' });
  const next = h('button', { class: 'btn pri grow', id: 'btn-next', disabled: st.name.trim().length < 2, onclick: async () => {
      st.name = inp.value.trim();
      if (st.name.length < 2) { toast('Please enter your name'); return; }
      const b = busy('Loading league data…');
      try { await loadWorld(); goStep('league'); } catch (e) { toast('Could not load data: ' + e.message, 4000); } finally { b.done(); }
    } }, 'Next');
  inp.addEventListener('input', () => { next.disabled = inp.value.trim().length < 2; });
  root.appendChild(card('Who are you?', h('div', { class: 'xs mu', style: { marginBottom: '8px' } }, 'Your name appears in the news, on the board room wall and in job offers.'), inp));
  const optBox = h('div', { id: 'opt-nosack' });
  const paintOpt = () => { optBox.replaceChildren(toggle('Job security (no sacking)', st.noSack, v => { st.noSack = v; paintOpt(); },
    'The board can complain, but you can never be sacked. Play however you like. You can change this later in Settings.')); };
  paintOpt();
  root.appendChild(card('Career options', optBox));
  root.appendChild(h('div', { class: 'row' },
    h('button', { class: 'btn grow', onclick: goBack }, 'Back'),
    next));
}

async function paintLeague(root) {
  await loadWorld(); const w = S.data.world;
  const leagues = w.leagues.filter(l => l.kind === 'playable').sort((a, b) => b.reputation - a.reputation);
  const list = h('div', { class: 'card flush list' }, leagues.map(l => h('div', { class: 'item chev', 'data-league': l.id, onclick: () => { st.leagueId = l.id; goStep('club'); } },
    h('div', { class: 'grow' }, h('div', { class: 't' }, l.name), h('div', { class: 's' }, `${l.country} · ${l.clubIds.length} clubs · tier ${l.tier}`)),
    h('span', { class: 'stars' }, stars(l.reputation)))));
  root.appendChild(list);
  root.appendChild(h('button', { class: 'btn block', onclick: goBack }, 'Back'));
}

async function paintClub(root) {
  await loadWorld(); const w = S.data.world, L = w.leagues.find(l => l.id === st.leagueId);
  const clubs = L.clubIds.map(id => w.clubs.find(c => c.id === id)).filter(Boolean).sort((a, b) => b.strength - a.strength);
  root.appendChild(h('h3', { style: { margin: '0 0 10px' } }, L.name + ': choose a club'));
  root.appendChild(h('div', { class: 'card flush list' }, clubs.map(c => h('div', { class: 'item', 'data-club': c.id, onclick: () => confirmClub(c, L, root) },
    crest(c, 30),
    h('div', { class: 'grow' },
      h('div', { class: 't ell' }, c.name, ' ', h('span', { class: 'diff ' + difficulty(c, L)[0] }, difficulty(c, L)[1])),
      h('div', { class: 's' }, h('span', { class: 'stars' }, stars(c.prestige)), ' · ', expectation(c, L)),
      h('div', { class: 's' }, `Transfer ${fmtMoney(c.transferBudget)} · Wages ${fmtMoney(c.wageBudget)}/wk`)),
    h('div', { class: 'c' }, h('div', { class: 'b', style: { fontSize: '18px' } }, Math.round(c.strength)), h('div', { class: 'xs mu' }, 'squad'))))));
  root.appendChild(h('button', { class: 'btn block', onclick: goBack }, 'Back'));
}

function confirmClub(c, L, root) {
  const ov = h('div', { class: 'ov', onclick: e => { if (e.target === ov) ov.remove(); } },
    h('div', { class: 'sheet' },
      h('div', { class: 'sh' }, h('span', { class: 'row', style: { gap: '8px' } }, crest(c, 22), c.name), h('button', { onclick: () => ov.remove() }, '×')),
      h('div', { class: 'sb' },
        h('div', { class: 'kv', style: { marginBottom: '14px' } },
          kv('Difficulty', difficulty(c, L)[1]), kv('Prestige', stars(c.prestige)), kv('Board expects', expectation(c, L)),
          kv('Transfer budget', fmtMoney(c.transferBudget)), kv('Wage budget', fmtMoney(c.wageBudget) + '/wk'),
          kv('Squad rating', Math.round(c.strength)), kv('Stadium', c.capacity.toLocaleString('en-GB'))),
        h('button', { class: 'btn pri block', id: 'btn-start', onclick: () => { ov.remove(); begin(c.id); } }, `Manage ${c.short || c.name}`))));
  document.body.appendChild(ov);
}
const kv = (k, v) => h('div', null, h('span', null, k), h('b', null, v));

async function begin(clubId) {
  const b = busy('Loading player database…');
  try {
    await loadPlayers(); b.set('Building the football world… (this takes a few seconds)'); await tick(60);
    const G = state.newGame(S.data, { userClubId: clubId, managerName: st.name, seed: (Date.now() & 0x7fffffff), noSack: st.noSack });
    setGame(G); b.set('Saving…'); await autosave();
    st.step = 'home'; go('/home'); setTimeout(() => maybeTour(), 700);
  } catch (e) { console.error(e); toast('Failed to create game: ' + (e.message || e), 5000); }
  finally { b.done(); }
}

async function paintSaves(root) {
  const saves = (await state.listSaves().catch(() => [])).sort((a, b) => (b.savedAt || '').localeCompare(a.savedAt || ''));
  root.appendChild(h('h3', { style: { margin: '0 0 10px' } }, 'Saved games'));
  root.appendChild(saves.length ? h('div', { class: 'card flush list' }, saves.map(s => h('div', { class: 'item' },
    h('div', { class: 'grow' }, h('div', { class: 't' }, `${s.slot === 'auto' ? 'Autosave' : s.slot}: ${s.club}`), h('div', { class: 's' }, `${s.manager || ''} · ${niceDate(s.date)}`)),
    h('button', { class: 'btn sm pri', onclick: async () => { const b = busy('Loading…'); await tick(30); try { if (await loadSlot(s.slot)) go('/home'); } finally { b.done(); } } }, 'Load'),
    h('button', { class: 'btn sm dn', onclick: () => confirmSheet('Delete save?', `This permanently deletes "${s.slot}" (${s.club}). It cannot be undone.`, 'Delete', async () => { await state.deleteSave(s.slot); paint(root); }, true) }, 'Delete')))) : h('div', { class: 'empty' }, 'No saves yet'));
  root.appendChild(h('button', { class: 'btn block', onclick: goBack }, 'Back'));
}
