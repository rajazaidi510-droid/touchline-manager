// First-run coach marks: 4 short dismissible cards, remembered in localStorage.
import { h } from './dom.js';
const KEY = 'tl_tour_v1';
const STEPS = [
  ['Press Continue to play', 'The green button at the top moves time forward. It stops for your matches and for messages that need a decision. Hold it for the time menu: skip to a date or go on holiday.'],
  ['Pick your team in Tactics', 'Drag players on the pitch to build your own shape, tap one for role and duty, and use the bench strip below. Your lineup is checked before every match.'],
  ['Buy and sell in Transfers', 'Search the whole world, star players for your shortlist and negotiate in two steps: the fee with the club, then the contract with the player. Watch the window dates.'],
  ['Stay on top of your inbox', 'The bell in the header shows unread mail from the board, players and clubs. Urgent items open automatically. Good luck, gaffer.'],
];
const seen = () => { try { return !!localStorage.getItem(KEY); } catch { return true; } };
const mark = () => { try { localStorage.setItem(KEY, '1'); } catch {} };
/** Show the tour once (or force it from Settings). */
export function maybeTour(force = false) {
  if (!force && seen()) return;
  if (document.querySelector('.coach')) return;
  let i = 0;
  const ov = h('div', { class: 'coach', id: 'coach' });
  const paint = () => {
    ov.textContent = '';
    const [t, p] = STEPS[i], last = i === STEPS.length - 1;
    ov.appendChild(h('div', { class: 'cc' },
      h('div', { class: 'pg' }, STEPS.map((_, k) => h('i', { class: k <= i ? 'on' : '' }))),
      h('h3', null, t), h('p', null, p),
      h('div', { class: 'row' }, h('button', { class: 'btn grow', id: 'tour-skip', onclick: close }, 'Skip tour'), h('button', { class: 'btn pri grow', id: 'tour-next', onclick: () => (last ? close() : (i++, paint())) }, last ? 'Got it' : 'Next'))));
  };
  const close = () => { mark(); ov.remove(); };
  paint(); document.body.appendChild(ov);
}
