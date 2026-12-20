// Individual attribute training: per-player focus (1-8 attributes), live estimate, squad overview.
import { h, empty, pill, bar, posBadge, rt, toast, toggle } from './dom.js';
import { S, go, userClub, ovrOf, ageOf, rerender } from './ctx.js';
import { ratings } from './api.js';
import * as C from './compat.js';

const GROUPS = [
  ['Technical', ['finishing', 'shotPower', 'longShots', 'volleys', 'penalties', 'shortPassing', 'longPassing', 'crossing', 'curve', 'freeKickAccuracy', 'dribbling', 'ballControl', 'headingAccuracy', 'standingTackle', 'slidingTackle']],
  ['Mental', ['positioning', 'vision', 'reactions', 'composure', 'interceptions', 'defensiveAwareness', 'aggression']],
  ['Physical', ['acceleration', 'sprintSpeed', 'agility', 'balance', 'jumping', 'stamina', 'strength']],
  ['Goalkeeping', ['gkDiving', 'gkHandling', 'gkKicking', 'gkPositioning', 'gkReflexes']],
];
const label = k => ratings.ATTR_LABELS?.[k] || k;
const attrColor = v => (v >= 85 ? '#4ade80' : v >= 70 ? '#a3e635' : v >= 55 ? '#facc15' : v >= 40 ? '#fb923c' : '#f87171');
export const MAX_FOCUS = 8;

/** Live estimate for a hypothetical focus set (weeks per point, each attribute). */
export function estimate(p, attrs) {
  const G = S.G;
  if (!attrs.length) return { weeks: null, note: '' };
  const r = C.trainingInfo(G, p, [...attrs]);
  return { weeks: r?.perAttrWeeksPerPoint, note: r?.note || '', headroom: r?.headroom, label: r?.label };
}
const weeksText = w => (w == null ? 'Pick up to 8 attributes' : w >= 52 ? `~${(w / 52).toFixed(1)} years per point each` : `~${w < 10 ? (Math.round(w * 10) / 10) : Math.round(w)} weeks per point each`);

/** Focus editor panel for one player. */
export function trainingPanel(p, opts = {}) {
  const G = S.G;
  let sel = [...(p.training?.attrs || [])];
  const gk = p.pos === 'GK';
  const wrap = h('div', { class: 'card', id: 'train-panel' });
  const est = h('div', { class: 'b tx2', id: 'train-est', style: { fontSize: '12.5px' } });
  const note = h('div', { class: 'hint', id: 'train-note' });
  const cnt = h('span', { class: 'xs mu', id: 'train-count' });
  const chipsEl = {};
  const upd = () => {
    const e = estimate(p, sel); est.textContent = weeksText(e.weeks); note.textContent = (sel.length > 1 ? `Training ${sel.length} attributes at once splits his weekly training capacity, so each one takes longer. ` : '') + (e.note || '') ;
    cnt.textContent = `${sel.length}/${MAX_FOCUS} selected`;
    for (const k in chipsEl) chipsEl[k].classList.toggle('on', sel.includes(k));
  };
  wrap.appendChild(h('h3', null, 'Training focus', cnt));
  wrap.appendChild(h('div', { class: 'row sp', style: { marginBottom: '2px' } }, est, p.training ? pill(p.training.by === 'staff' ? 'Set by staff' : 'Set by you', p.training.by === 'staff' ? 'b' : 'p') : pill('No manual focus', '')));
  wrap.appendChild(note);
  for (const [g, keys] of GROUPS) {
    if (g === 'Goalkeeping' && !gk) continue;
    if (gk && g === 'Technical') { /* keep, goalkeepers can still train passing */ }
    wrap.appendChild(h('div', { class: 'agrp' }, g));
    wrap.appendChild(h('div', { class: 'chips' }, keys.map(k => {
      const v = p.attrs[k] || 0; const prog = p.trainProg?.[k];
      const el = h('button', { class: 'achip', 'data-attr': k, onclick: () => { const i = sel.indexOf(k); if (i >= 0) sel.splice(i, 1); else if (sel.length < MAX_FOCUS) sel.push(k); else { toast('Maximum 8 attributes'); return; } upd(); } },
        label(k), h('b', { style: { color: attrColor(v) } }, v), prog ? h('span', { class: 'xs mu' }, Math.round(prog * 100) + '%') : null);
      chipsEl[k] = el; return el;
    })));
  }
  if (p.training?.attrs?.length) {
    wrap.appendChild(h('div', { class: 'agrp' }, 'Current progress'));
    p.training.attrs.forEach(k => { const pr = p.trainProg?.[k] || 0; wrap.appendChild(h('div', { class: 'attr' }, h('span', { class: 'n' }, label(k)), h('span', { class: 'v', style: { color: attrColor(p.attrs[k] || 0) } }, p.attrs[k] || 0), bar(pr, 1, 'g'), h('span', { class: 'xs mu', style: { width: '30px', textAlign: 'right' } }, Math.round(pr * 100) + '%'))); });
  }
  wrap.appendChild(h('div', { class: 'row', style: { marginTop: '8px' } },
    h('button', { class: 'btn pri grow', id: 'btn-train-set', onclick: () => { if (!sel.length) { C.clearTraining(G, p); toast('Focus cleared'); } else { C.setTraining(G, p, sel, 'user'); toast(`${p.name}: training ${sel.length} attribute${sel.length > 1 ? 's' : ''}`); } opts.onSave ? opts.onSave() : rerender(); } }, 'Set focus'),
    h('button', { class: 'btn grow', id: 'btn-train-clear', onclick: () => { sel = []; C.clearTraining(G, p); upd(); toast('Focus cleared'); opts.onSave ? opts.onSave() : rerender(); } }, 'Clear')));
  upd();
  return wrap;
}

const shortAttrs = p => (p.training?.attrs || []).map(label).join(', ');
export function trainingScreen() {
  const G = S.G, c = userClub();
  if (!c) return empty('You have no club.');
  const dl = C.delegation();
  const ps = c.playerIds.map(id => G.players[id]).filter(Boolean).sort((a, b) => ovrOf(b) - ovrOf(a));
  const root = h('div', { id: 'training' });
  root.appendChild(h('div', { class: 'card', style: { padding: '2px 10px' } }, toggle('Delegate training to coaches', dl.training, v => { dl.training = v; rerender(); }, 'Coaches set 2-4 attributes for any player without a manual focus.')));
  if (!C.caps().training) root.appendChild(h('div', { class: 'warn' }, 'The training engine is not loaded yet: focus is saved on the player and takes effect once it is available.'));
  root.appendChild(h('div', { class: 'sec' }, h('span', null, `Individual training (${ps.filter(p => p.training?.attrs?.length).length} of ${ps.length} set)`)));
  root.appendChild(h('div', { class: 'card flush tw' }, h('table', { class: 't', id: 'training-table' },
    h('thead', null, h('tr', null, ['Pos', 'Name', 'Age', 'Focus', 'By'].map(x => h('th', { style: { cursor: 'default' } }, x)))),
    h('tbody', null, ps.map(p => h('tr', { 'data-pid': p.id, onclick: () => go('/training/' + p.id) },
      h('td', null, posBadge(p.pos)), h('td', { class: 'l', style: { maxWidth: '120px', overflow: 'hidden', textOverflow: 'ellipsis' } }, p.name), h('td', null, ageOf(p)),
      h('td', { style: { maxWidth: '130px', overflow: 'hidden', textOverflow: 'ellipsis', color: p.training?.attrs?.length ? 'var(--tx)' : 'var(--mu)' } }, p.training?.attrs?.length ? shortAttrs(p) : (dl.training ? 'staff will pick' : '-')),
      h('td', null, p.training ? (p.training.by === 'staff' ? 'Staff' : 'You') : '')))))));
  return root;
}
export function trainPlayerScreen(id) {
  const G = S.G, p = G.players[id]; if (!p) return empty('Player not found');
  return h('div', { id: 'train-player' }, h('div', { class: 'sec' }, h('span', null, p.name), h('span', { class: 'row' }, posBadge(p.pos), rt(ovrOf(p)))), trainingPanel(p), h('div', { class: 'acts' }, h('button', { class: 'lnk', onclick: () => go('/player/' + p.id) }, 'Player profile')));
}
