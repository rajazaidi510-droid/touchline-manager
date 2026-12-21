// Squad list: sortable table, column sets, status icons and player compare.
import { h, rt, chips, empty, pageTitle, posBadge, matchRt, sheet } from './dom.js';
import { icon } from './icons.js';
import { S, go, userClub, ovrOf, ageOf, groupOf, POS_ORDER, isInjured, rerender } from './ctx.js';
import { ratings, safe } from './api.js';
import { fmtMoney } from '../core/util.js';
import { dY } from './ctx.js';

/** Average of the last 5 match ratings, or null. */
export const recentAvg = p => { const r = (p.ratings || []).slice(-5).filter(x => Number.isFinite(x)); return r.length ? r.reduce((a, b) => a + b, 0) / r.length : null; };
const seasonAvg = p => { const s = p.season || {}; return s.apps ? s.ratingSum / s.apps : null; };
const st = { sort: 'pos', dir: 1, group: 'ALL', set: 'gen', cmp: false, picked: [] };
const expiring = (p, G) => !!(p.contract && p.contract.until <= (G.season + 1) + '-06-30');
const banned = p => !!(p.bans && Object.values(p.bans).some(v => v > 0));

const CELL = {
  pos: p => h('td', null, posBadge(p.pos)),
  name: (p, G) => h('td', { class: 'nm' }, h('span', { class: 'ell', style: { display: 'inline-block', maxWidth: '116px', verticalAlign: 'middle' } }, p.name), statusIcons(p, G), p.training?.attrs?.length ? h('span', { class: 'pur', title: 'Training focus' }, ' ◆') : null),
  age: p => h('td', { class: 'n' }, ageOf(p)),
  ovr: p => h('td', { class: 'n' }, rt(ovrOf(p))),
  form: p => { const ra = recentAvg(p); return h('td', { class: 'n' }, ra == null ? h('span', { class: 'mu' }, '-') : matchRt(ra), ' ', arrow(p.form || 0)); },
  fit: p => h('td', { class: 'n ' + fitCls(p.fitness) }, Math.round(p.fitness)),
  shp: p => h('td', { class: 'n' }, Math.round(p.sharpness)),
  apps: p => h('td', { class: 'n' }, (p.season?.apps || 0) + (p.season?.starts != null ? '' : '')),
  gls: p => h('td', { class: 'n' }, p.season?.goals || 0),
  ast: p => h('td', { class: 'n' }, p.season?.assists || 0),
  avg: p => { const a = seasonAvg(p); return h('td', { class: 'n' }, a == null ? h('span', { class: 'mu' }, '-') : matchRt(a)); },
  mins: p => h('td', { class: 'n' }, p.season?.mins || 0),
  val: p => h('td', { class: 'n' }, fmtMoney(p.value || 0)),
  wage: p => h('td', { class: 'n' }, fmtMoney(p.contract?.wage || 0)),
  con: (p, G) => h('td', { class: 'n ' + (expiring(p, G) ? 'org' : '') }, p.contract ? p.contract.until.slice(0, 4) : '-'),
};
const SORT = {
  pos: p => POS_ORDER.indexOf(p.pos), name: p => p.name.toLowerCase(), age: p => ageOf(p), ovr: p => ovrOf(p), form: p => (recentAvg(p) ?? 0) + (p.form || 0) / 100, fit: p => p.fitness, shp: p => p.sharpness,
  apps: p => p.season?.apps || 0, gls: p => p.season?.goals || 0, ast: p => p.season?.assists || 0, avg: p => seasonAvg(p) ?? 0, mins: p => p.season?.mins || 0,
  val: p => p.value || 0, wage: p => p.contract?.wage || 0, con: p => p.contract?.until || '',
};
const SETS = {
  gen: [['pos', 'Pos'], ['name', 'Name'], ['age', 'Age'], ['ovr', 'OVR'], ['form', 'Form'], ['fit', 'Fit'], ['shp', 'Shp']],
  stats: [['pos', 'Pos'], ['name', 'Name'], ['apps', 'Apps'], ['gls', 'Gls'], ['ast', 'Ast'], ['avg', 'Avg'], ['mins', 'Min']],
  con: [['pos', 'Pos'], ['name', 'Name'], ['age', 'Age'], ['val', 'Value'], ['wage', 'Wage'], ['con', 'Ends']],
};
export const arrow = f => (f >= 1 ? h('span', { class: 'grn' }, '▲') : f <= -1 ? h('span', { class: 'red' }, '▼') : h('span', { class: 'mu' }, '▬'));
export const fitCls = v => (v < 60 ? 'red' : v < 80 ? 'org' : 'grn');
/** Small status icons: injured / banned / expiring / loan / listed. */
export function statusIcons(p, G = S.G) {
  const out = [];
  if (isInjured(p)) out.push(h('span', { class: 'inj', title: 'Injured' }, icon('cross', 13)));
  if (banned(p)) out.push(h('span', { class: 'ban', title: 'Suspended' }, icon('card', 13)));
  if (expiring(p, G) && !p.loan) out.push(h('span', { class: 'exp', title: 'Contract expiring' }, icon('clock', 13)));
  if (p.listed || G.market.listed.includes(p.id)) out.push(h('span', { class: 'lst', title: 'Transfer listed' }, icon('swap', 13)));
  if (p.loan) out.push(h('span', { class: 'xs mu' }, 'L'));
  return out.length ? h('span', { class: 'st', style: { marginLeft: '5px' } }, out) : null;
}

export function squadScreen() {
  const G = S.G, c = userClub();
  if (!c) return empty('You have no club', 'Look for a vacancy or wait for offers.', 'Open job market', () => go('/jobs'), 'users');
  let ps = c.playerIds.map(id => G.players[id]).filter(Boolean);
  if (st.group !== 'ALL') ps = ps.filter(p => groupOf(p.pos) === st.group);
  const cols = SETS[st.set];
  if (!cols.some(x => x[0] === st.sort)) { st.sort = 'name'; st.dir = 1; }
  const key = SORT[st.sort];
  ps.sort((a, b) => { const x = key(a), y = key(b); return (x < y ? -1 : x > y ? 1 : ovrOf(b) - ovrOf(a)) * st.dir; });
  const all = c.playerIds.length;
  const wage = c.playerIds.reduce((s, id) => s + (G.players[id]?.contract?.wage || 0), 0);
  st.picked = st.picked.filter(id => G.players[id]);
  const pressTimers = {};
  const root = h('div', null,
    pageTitle(`Squad · ${ps.length} of ${all}`, h('span', { class: 'xs mu', style: { textTransform: 'none', letterSpacing: 0 } }, `Wages ${fmtMoney(wage)}/wk`)),
    h('div', { class: 'scrollx' }, chips([['gen', 'General'], ['stats', 'Stats'], ['con', 'Contract']], st.set, v => { st.set = v; go('/squad'); }), h('span', { style: { flex: 1 } }),
      h('button', { class: 'chip' + (st.cmp ? ' on' : ''), id: 'btn-compare', onclick: () => { st.cmp = !st.cmp; st.picked = []; go('/squad'); } }, icon('compare', 15), ' Compare')),
    h('div', { class: 'scrollx', style: { paddingTop: 0 } }, chips([['ALL', 'All'], ['GK', 'GK'], ['DEF', 'DEF'], ['MID', 'MID'], ['ATT', 'ATT']], st.group, v => { st.group = v; go('/squad'); })),
    st.cmp ? h('div', { class: 'warn', id: 'cmp-bar', style: { display: 'flex', alignItems: 'center', gap: '8px' } }, h('span', { class: 'grow' }, st.picked.length < 2 ? `Tap two players to compare (${st.picked.length}/2)` : 'Ready to compare'), h('button', { class: 'btn sm pri', disabled: st.picked.length < 2, id: 'btn-cmp-go', onclick: () => compareSheet(G.players[st.picked[0]], G.players[st.picked[1]]) }, 'Compare')) : null,
    h('div', { class: 'card flush tw', style: { margin: '0 0 8px', border: 0, borderRadius: 0 } }, h('table', { class: 't', id: 'squad-table' },
      h('thead', null, h('tr', null, cols.map(([k, l]) => h('th', { class: ['name', 'pos'].includes(k) ? '' : 'n', onclick: () => { if (st.sort === k) st.dir = -st.dir; else { st.sort = k; st.dir = ['name', 'pos', 'con'].includes(k) ? 1 : -1; } go('/squad'); } }, l + (st.sort === k ? (st.dir > 0 ? ' ▲' : ' ▼') : ''))))),
      h('tbody', null, ps.map(p => {
        const tr = h('tr', { 'data-pid': p.id, class: st.picked.includes(p.id) ? 'me' : '' }, cols.map(([k]) => CELL[k](p, G)));
        let long = false;
        tr.addEventListener('pointerdown', () => { long = false; pressTimers[p.id] = setTimeout(() => { long = true; if (!st.cmp) { st.cmp = true; st.picked = [p.id]; go('/squad'); } }, 600); });
        const clr = () => clearTimeout(pressTimers[p.id]);
        tr.addEventListener('pointerup', clr); tr.addEventListener('pointerleave', clr); tr.addEventListener('pointercancel', clr); tr.addEventListener('pointermove', e => { if (Math.abs(e.movementY) > 2) clr(); });
        tr.addEventListener('click', () => {
          if (long) return;
          if (st.cmp) { st.picked = st.picked.includes(p.id) ? st.picked.filter(x => x !== p.id) : [...st.picked.slice(-1), p.id]; go('/squad'); }
          else go('/player/' + p.id);
        });
        return tr;
      })))));
  if (!ps.length) root.appendChild(empty('No players in this group', 'Pick another position filter.', 'Show all', () => { st.group = 'ALL'; go('/squad'); }, 'users'));
  return root;
}

function compareSheet(a, b) {
  sheet('Compare players', body => {
    const fa = safe(ratings.faceStats, [a], {}) || {}, fb = safe(ratings.faceStats, [b], {}) || {};
    const row = (l, x, y, hi = 1) => { const nx = parseFloat(x), ny = parseFloat(y); const wa = Number.isFinite(nx) && Number.isFinite(ny) && nx !== ny && (hi > 0 ? nx > ny : nx < ny), wb = Number.isFinite(nx) && Number.isFinite(ny) && nx !== ny && !wa;
      return h('tr', null, h('td', { class: wa ? 'win' : '' }, x), h('td', { class: 'l' }, l), h('td', { class: wb ? 'win' : '' }, y)); };
    const avgA = seasonAvg(a), avgB = seasonAvg(b);
    body.appendChild(h('table', { class: 'cmp-t', id: 'cmp-table' },
      h('tr', null, h('td', { class: 'b tx2' }, a.name), h('td', { class: 'l' }), h('td', { class: 'b tx2' }, b.name)),
      row('Position', a.pos, b.pos), row('Age', ageOf(a), ageOf(b), -1), row('OVR', ovrOf(a), ovrOf(b)), row('Potential', a.pot, b.pot),
      ...Object.keys(fa).map(k => row(k, fa[k], fb[k] ?? '-')),
      row('Fitness', Math.round(a.fitness), Math.round(b.fitness)), row('Value', fmtMoney(a.value || 0), fmtMoney(b.value || 0)), row('Wage /wk', fmtMoney(a.contract?.wage || 0), fmtMoney(b.contract?.wage || 0), -1),
      row('Contract', a.contract ? dY(a.contract.until) : '-', b.contract ? dY(b.contract.until) : '-'),
      row('Apps', a.season?.apps || 0, b.season?.apps || 0), row('Goals', a.season?.goals || 0, b.season?.goals || 0), row('Assists', a.season?.assists || 0, b.season?.assists || 0), row('Avg rating', avgA == null ? '-' : avgA.toFixed(2), avgB == null ? '-' : avgB.toFixed(2))));
  });
}
