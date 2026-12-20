// Staff & delegation: four reversible toggles.
import { h, toggle } from './dom.js';
import { S, rerender } from './ctx.js';
import * as C from './compat.js';

const ITEMS = [
  ['transfers', 'Director of Football: transfers', 'Handles delegated targets, and answers incoming bids (accepts at 1.3x value for non-key players, otherwise rejects or counters).'],
  ['renewals', 'Contract renewals', 'Offers new deals to players with under 12 months left when they are worth it and affordable.'],
  ['training', 'Training', 'Coaches set individual attribute focus for every player without a manual one.'],
  ['matches', 'Matches & team selection', 'Your assistant picks the lineup and tactic. Also used on holiday. You can take over any single match.'],
];
export function staffScreen() {
  const dl = C.delegation();
  const root = h('div', { id: 'staff' });
  root.appendChild(h('div', { class: 'sec' }, h('span', null, 'Delegation to staff')));
  root.appendChild(h('div', { class: 'card flush' }, ITEMS.map(([k, t, d]) => h('div', { class: 'sw-row', 'data-deleg': k, onclick: () => { dl[k] = !dl[k]; rerender(); } },
    h('div', { class: 'grow' }, h('div', { class: 't' }, t), h('div', { class: 's' }, d)), h('div', { class: 'sw' + (dl[k] ? ' on' : '') })))));
  root.appendChild(h('div', { class: 'hint', style: { margin: '4px 12px' } }, 'Every toggle can be switched off again at any time. Nothing here is permanent.'));
  return root;
}
