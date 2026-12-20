// Finances & Board.
import { h, card, bar, pill, empty, pageTitle } from './dom.js';
import { S, userClub, go } from './ctx.js';
import { finance, safe } from './api.js';
import { posInLeague, EXPECT, ordinal } from './helpers.js';
import { fmtMoney } from '../core/util.js';
import { fmtShort } from '../core/date.js';

const LABEL = { instalments: 'Instalments', addOns: 'Add-on payments', bonuses: 'Player bonuses', signingFees: 'Signing and agent fees', fees: 'Signing and agent fees', tv: 'TV & prize pool', gate: 'Matchday', commercial: 'Commercial', prize: 'Prize money', sales: 'Player sales', wages: 'Wages', purchases: 'Transfer fees paid', other: 'Other' };

function flows(sum, fin) {
  // prefer module summary if it has income/expense maps, else club.seasonFin
  const inc = {}, exp = {};
  const ex = sum && (sum.expenses || sum.expense);
  if (sum && typeof sum.income === 'object' && ex && typeof ex === 'object') {
    Object.entries(sum.income).forEach(([k, v]) => k !== 'total' && typeof v === 'number' && (inc[k] = v));
    Object.entries(ex).forEach(([k, v]) => k !== 'total' && typeof v === 'number' && (exp[k] = Math.abs(v)));
  } else {
    ['tv', 'gate', 'commercial', 'prize', 'sales'].forEach(k => (inc[k] = fin[k] || 0));
    ['wages', 'purchases'].forEach(k => (exp[k] = fin[k] || 0));
    Object.keys(fin).forEach(k => { if (!(k in inc) && !(k in exp) && typeof fin[k] === 'number') (fin[k] >= 0 ? exp : inc)[k] = Math.abs(fin[k]); });
  }
  return { inc, exp };
}
const flowCard = (title, o, cls) => { const max = Math.max(1, ...Object.values(o)); const tot = Object.values(o).reduce((a, b) => a + b, 0);
  return h('div', { class: 'card' }, h('h3', null, title, h('b', { style: { color: 'var(--tx)' } }, fmtMoney(tot))), Object.entries(o).map(([k, v]) => h('div', { style: { margin: '8px 0' } }, h('div', { class: 'row sp sm' }, h('span', null, LABEL[k] || k), h('b', null, fmtMoney(v))), bar(v, max, cls)))); };

export function financeScreen() {
  const G = S.G, c = userClub();
  if (!c) return empty('You have no club.');
  const sum = safe(finance.clubFinanceSummary, [G, c.id], null);
  const { inc, exp } = flows(sum, c.seasonFin || {});
  const wage = c.playerIds.reduce((s, id) => s + (G.players[id]?.contract?.wage || 0), 0);
  const p = posInLeague();
  const conf = c.board?.confidence ?? 60;
  const root = h('div', null, pageTitle('Finances & Board'));
  root.appendChild(h('div', { class: 'card' }, h('div', { class: 'kv' },
    h('div', null, h('span', null, 'Bank balance'), h('b', { class: c.balance < 0 ? 'red' : '' }, fmtMoney(c.balance))),
    h('div', null, h('span', null, 'Transfer budget'), h('b', null, fmtMoney(c.transferBudget))),
    h('div', null, h('span', null, 'Wage bill'), h('b', null, fmtMoney(wage) + '/wk')),
    h('div', null, h('span', null, 'Wage budget'), h('b', null, fmtMoney(c.wageBudget) + '/wk'))),
    h('div', { style: { marginTop: '10px' } }, bar(wage, c.wageBudget, wage > c.wageBudget ? 'd' : wage > c.wageBudget * 0.9 ? 'w' : ''), h('div', { class: 'xs mu', style: { marginTop: '4px' } }, `${Math.round(wage / Math.max(1, c.wageBudget) * 100)}% of wage budget used`))));
  if (sum && typeof sum === 'object') {
    const rows = [['Est. yearly revenue', sum.estRevenue != null ? fmtMoney(sum.estRevenue) : null], ['Net this season', sum.net != null ? fmtMoney(sum.net) : null], ['Wage headroom', sum.wageHeadroom != null ? fmtMoney(sum.wageHeadroom) + '/wk' : null], ['Financial status', sum.status ? String(sum.status) : null]].filter(r => r[1]);
    if (rows.length) root.appendChild(card('Summary', h('div', { class: 'kv' }, rows.map(([k, v]) => h('div', null, h('span', null, k), h('b', { class: k === 'Net this season' && sum.net < 0 ? 'red' : sum.status === 'crisis' && k === 'Financial status' ? 'red' : '' }, v))))));
  }
  root.appendChild(flowCard('Income this season', inc, ''));
  root.appendChild(flowCard('Spending this season', exp, 'd'));
  const pay = sum && sum.payables;
  if (pay && (pay.totalOwes || pay.totalOwed)) root.appendChild(h('div', { class: 'card' }, h('h3', null, 'Instalments and add-ons'), h('div', { class: 'kv' }, h('div', null, h('span', null, 'You owe clubs'), h('b', { class: 'red' }, fmtMoney(pay.totalOwes || 0))), h('div', null, h('span', null, 'Clubs owe you'), h('b', { class: 'grn' }, fmtMoney(pay.totalOwed || 0))))));
  root.appendChild(h('div', { class: 'card' }, h('h3', null, 'Board'),
    h('div', { class: 'kv' }, h('div', null, h('span', null, 'Expectation'), h('b', null, EXPECT[c.board?.expectation] || c.board?.expectation || '-')), h('div', null, h('span', null, 'Current position'), h('b', null, p ? `${ordinal(p.pos)} of ${p.n}` : '-'))),
    h('div', { style: { marginTop: '12px' } }, h('div', { class: 'row sp sm' }, h('span', { class: 'mu' }, 'Confidence in you'), h('b', null, Math.round(conf) + '%')), bar(conf, 100, conf < 35 ? 'd' : conf < 55 ? 'w' : ''),
      h('div', { class: 'xs mu', style: { marginTop: '4px' } }, conf < 30 ? 'Your job is at serious risk.' : conf < 50 ? 'The board is getting impatient.' : conf < 75 ? 'The board is reasonably happy.' : 'The board is delighted.'))));
  const bm = G.inbox.filter(m => m.type === 'board' || m.type === 'finance').slice(-6).reverse();
  root.appendChild(h('div', { class: 'card flush' }, h('div', { style: { padding: '12px 12px 4px' } }, h('h3', null, 'Board messages')),
    bm.length ? h('div', { class: 'list' }, bm.map(m => h('div', { class: 'item chev', onclick: () => go('/msg/' + m.id) }, h('div', { class: 'grow' }, h('div', { class: 't' }, m.title), h('div', { class: 's' }, fmtShort(m.date)))))) : empty('No board messages yet')));
  return root;
}
