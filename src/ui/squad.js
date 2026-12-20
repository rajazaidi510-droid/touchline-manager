// Squad list: sortable table + position filter.
import { h, rt, pill, chips, empty, pageTitle } from './dom.js';
import { S, go, userClub, ovrOf, dynOf, ageOf, groupOf, POS_ORDER, isInjured } from './ctx.js';
import { fmtMoney } from '../core/util.js';

const st = { sort: 'pos', dir: 1, group: 'ALL' };
const COLS = [
  ['name', 'Name', p => p.name.toLowerCase()], ['pos', 'Pos', p => POS_ORDER.indexOf(p.pos)], ['age', 'Age', p => ageOf(p)],
  ['ovr', 'OVR', p => ovrOf(p)], ['dyn', 'Form', p => dynOf(p) + (p.form || 0) / 10], ['fit', 'Fit', p => p.fitness], ['shp', 'Shp', p => p.sharpness],
  ['val', 'Value', p => p.value || 0], ['wage', 'Wage', p => p.contract?.wage || 0], ['con', 'Ends', p => p.contract?.until || ''],
];
export const arrow = f => (f >= 1 ? h('span', { class: 'grn' }, '▲') : f <= -1 ? h('span', { class: 'red' }, '▼') : h('span', { class: 'mu' }, '▬'));
export const fitCls = v => (v < 60 ? 'red' : v < 80 ? 'org' : 'grn');

export function squadScreen() {
  const G = S.G, c = userClub();
  if (!c) return empty('You have no club. Check the job market.');
  let ps = c.playerIds.map(id => G.players[id]).filter(Boolean);
  if (st.group !== 'ALL') ps = ps.filter(p => groupOf(p.pos) === st.group);
  const col = COLS.find(x => x[0] === st.sort) || COLS[1];
  ps.sort((a, b) => { const x = col[2](a), y = col[2](b); return (x < y ? -1 : x > y ? 1 : ovrOf(b) - ovrOf(a)) * st.dir; });
  const all = c.playerIds.length;
  const wage = c.playerIds.reduce((s, id) => s + (G.players[id]?.contract?.wage || 0), 0);
  const root = h('div', null,
    pageTitle(`Squad (${all})`, h('span', { class: 'sm mu' }, `Wages ${fmtMoney(wage)}/wk`)),
    h('div', { class: 'scrollx' }, chips([['ALL', 'All'], ['GK', 'GK'], ['DEF', 'DEF'], ['MID', 'MID'], ['ATT', 'ATT']], st.group, v => { st.group = v; go('/squad'); })),
    h('div', { class: 'card flush tw' }, h('table', { class: 't', id: 'squad-table' },
      h('thead', null, h('tr', null, COLS.map(([k, l]) => h('th', { onclick: () => { if (st.sort === k) st.dir = -st.dir; else { st.sort = k; st.dir = ['name', 'pos', 'con'].includes(k) ? 1 : -1; } go('/squad'); } }, l + (st.sort === k ? (st.dir > 0 ? ' ▲' : ' ▼') : ''))))),
      h('tbody', null, ps.map(p => {
        const inj = isInjured(p), d = dynOf(p);
        return h('tr', { onclick: () => go('/player/' + p.id), 'data-pid': p.id },
          h('td', null, p.name, inj ? h('span', { class: 'red', title: 'Injured' }, ' ✚') : null, p.loan ? h('span', { class: 'xs mu' }, ' (L)') : null),
          h('td', null, p.pos), h('td', null, ageOf(p)), h('td', null, rt(ovrOf(p))), h('td', null, rt(d), ' ', arrow(p.form || 0)),
          h('td', { class: fitCls(p.fitness) }, Math.round(p.fitness)), h('td', null, Math.round(p.sharpness)),
          h('td', null, fmtMoney(p.value || 0)), h('td', null, fmtMoney(p.contract?.wage || 0)),
          h('td', { class: p.contract && p.contract.until <= (G.season + 1) + '-06-30' ? 'org' : '' }, p.contract ? p.contract.until.slice(0, 4) : '-'));
      })))));
  return root;
}
