// Squad list: sortable table + position filter.
import { h, rt, pill, chips, empty, pageTitle, posBadge } from './dom.js';
import { S, go, userClub, ovrOf, dynOf, ageOf, groupOf, POS_ORDER, isInjured } from './ctx.js';
import { fmtMoney } from '../core/util.js';

const st = { sort: 'pos', dir: 1, group: 'ALL' };
const COLS = [
  ['pos', 'Pos', p => POS_ORDER.indexOf(p.pos)], ['name', 'Name', p => p.name.toLowerCase()], ['age', 'Age', p => ageOf(p)],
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
    pageTitle(`Squad · first team (${ps.length} of ${all})`, h('span', { class: 'xs mu', style: { textTransform: 'none', letterSpacing: 0 } }, `Wages ${fmtMoney(wage)}/wk`)),
    h('div', { class: 'scrollx' }, chips([['ALL', 'All'], ['GK', 'GK'], ['DEF', 'DEF'], ['MID', 'MID'], ['ATT', 'ATT']], st.group, v => { st.group = v; go('/squad'); })),
    h('div', { class: 'card flush tw', style: { margin: '0 0 8px', border: 0, borderRadius: 0 } }, h('table', { class: 't', id: 'squad-table' },
      h('thead', null, h('tr', null, COLS.map(([k, l]) => h('th', { class: ['name', 'pos'].includes(k) ? '' : 'n', onclick: () => { if (st.sort === k) st.dir = -st.dir; else { st.sort = k; st.dir = ['name', 'pos', 'con'].includes(k) ? 1 : -1; } go('/squad'); } }, l + (st.sort === k ? (st.dir > 0 ? ' ▲' : ' ▼') : ''))))),
      h('tbody', null, ps.map(p => {
        const inj = isInjured(p), d = dynOf(p);
        return h('tr', { onclick: () => go('/player/' + p.id), 'data-pid': p.id },
          h('td', null, posBadge(p.pos)),
          h('td', { style: { maxWidth: '130px', overflow: 'hidden', textOverflow: 'ellipsis' } }, p.name, inj ? h('span', { class: 'red', title: 'Injured' }, ' ✚') : null, p.loan ? h('span', { class: 'xs mu' }, ' (L)') : null, p.training?.attrs?.length ? h('span', { class: 'pur', title: 'Training focus' }, ' ◆') : null),
          h('td', { class: 'n' }, ageOf(p)), h('td', { class: 'n' }, rt(ovrOf(p))), h('td', { class: 'n' }, rt(d), ' ', arrow(p.form || 0)),
          h('td', { class: 'n ' + fitCls(p.fitness) }, Math.round(p.fitness)), h('td', { class: 'n' }, Math.round(p.sharpness)),
          h('td', { class: 'n' }, fmtMoney(p.value || 0)), h('td', { class: 'n' }, fmtMoney(p.contract?.wage || 0)),
          h('td', { class: 'n ' + (p.contract && p.contract.until <= (G.season + 1) + '-06-30' ? 'org' : '') }, p.contract ? p.contract.until.slice(0, 4) : '-'));
      })))));
  return root;
}
