// Calendar: month grid, skip to date, holiday, progress overlay and summary.
import { h, sheet, toast, empty, pill, bar } from './dom.js';
import { S, go, userClub, clubFixtures, club, clubName, rerender } from './ctx.js';
import { runForward, delegation, caps } from './compat.js';
import { openUrgent, firstUrgent, autosave, updateChrome } from './actions.js';
import { fmt, fmtShort, addDays, diffDays } from '../core/date.js';
import { windowStatus } from './transfers.js';

const cs = { month: null, sel: null, busy: false };
const MN = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const iso = (y, m, d) => `${y}-${String(m + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;

export function timeMenu() {
  if (!S.G) return;
  sheet('Time', (b, close) => {
    const row = (label, sub, fn, id) => b.appendChild(h('div', { class: 'row pick', id, onclick: () => { close(); fn(); } }, h('div', { class: 'grow' }, h('div', { class: 'b tx2' }, label), h('div', { class: 'xs mu' }, sub))));
    row('Skip to next match', 'Pass time until your next match or a decision', () => import('./actions.js').then(a => a.continueGame(true)), 'tm-next');
    row('Open calendar', 'Month view with your fixtures', () => go('/calendar'), 'tm-cal');
    row('Skip to date', 'Pass time, stops for your matches and urgent mail', () => { cs.sel = null; go('/calendar'); }, 'tm-skip');
    row('Go on holiday', 'Assistant handles matches and mail until the date you pick', () => { cs.sel = null; go('/calendar'); }, 'tm-hol');
  });
}

function fixMap(c) {
  const m = {}; if (!c) return m;
  for (const f of clubFixtures(c.id)) (m[f.date] ||= []).push(f);
  return m;
}

export function calendarScreen() {
  const G = S.G, c = userClub();
  if (!cs.month) { const [y, m] = G.date.split('-'); cs.month = { y: +y, m: +m - 1 }; }
  const { y, m } = cs.month;
  const fx = fixMap(c);
  const root = h('div', { id: 'calendar' });
  const move = d => { let mm = cs.month.m + d, yy = cs.month.y; if (mm < 0) { mm = 11; yy--; } if (mm > 11) { mm = 0; yy++; } cs.month = { y: yy, m: mm }; rerender(); };
  root.appendChild(h('div', { class: 'sec' }, h('span', null, `${MN[m]} ${y}`), h('span', { class: 'row' }, h('button', { class: 'btn sm', id: 'cal-prev', onclick: () => move(-1) }, '‹'), h('button', { class: 'btn sm', onclick: () => { cs.month = null; rerender(); } }, 'Today'), h('button', { class: 'btn sm', id: 'cal-next', onclick: () => move(1) }, '›'))));
  const grid = h('div', { class: 'cal', id: 'cal-grid' }, ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'].map(x => h('div', { class: 'dh' }, x)));
  const first = new Date(Date.UTC(y, m, 1)); const lead = (first.getUTCDay() + 6) % 7; const dim = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  const w = windowStatus ? null : null; void w;
  for (let i = 0; i < lead; i++) grid.appendChild(h('div', { class: 'd o' }));
  for (let d = 1; d <= dim; d++) {
    const date = iso(y, m, d); const fs = fx[date] || [];
    grid.appendChild(h('div', { class: 'd' + (date === G.date ? ' today' : '') + (date === cs.sel ? ' sel' : ''), 'data-date': date, onclick: () => { cs.sel = date; rerender(); } },
      h('span', null, d), fs.length ? h('div', { class: 'dots2' }, fs.map(f => { const cp = G.comps[f.compId]; const col = cp?.type === 'europe' ? '#a970e6' : cp?.type === 'league' ? '#60a5fa' : '#fb923c'; const home = f.home === c.id;
        let res = ''; if (f.result) { const us = home ? f.result.hg : f.result.ag, th = home ? f.result.ag : f.result.hg; res = us > th ? '#4ade80' : us < th ? '#f87171' : '#facc15'; }
        return h('i', { style: { background: home || res ? (res || col) : 'transparent', border: `1.5px solid ${res || col}`, boxSizing: 'border-box' } }); })) : null));
  }
  root.appendChild(grid);
  root.appendChild(h('div', { class: 'legend' }, h('span', null, h('i', { style: { background: '#60a5fa' } }), 'League'), h('span', null, h('i', { style: { background: '#fb923c' } }), 'Cup'), h('span', null, h('i', { style: { background: '#a970e6' } }), 'Europe'), h('span', null, 'Filled = home, ring = away; green/amber/red = result')));
  // selected day / actions
  const sel = cs.sel;
  const dl = delegation();
  const next = c ? clubFixtures(c.id).find(f => !f.result) : null;
  const panel = h('div', { class: 'card' });
  panel.appendChild(h('h3', null, 'Pass time', h('span', { class: 'mu' }, 'Today ' + fmtShort(G.date))));
  const quick = [['+1 week', addDays(G.date, 7)], ['+2 weeks', addDays(G.date, 14)], ['+1 month', addDays(G.date, 30)]];
  if (next) quick.push(['Next match', next.date]);
  panel.appendChild(h('div', { class: 'chips', style: { marginBottom: '8px' } }, quick.map(([l, d]) => h('button', { class: 'chip' + (d === sel ? ' on' : ''), 'data-quick': l, onclick: () => { cs.sel = d; const [yy, mm] = d.split('-'); cs.month = { y: +yy, m: +mm - 1 }; rerender(); } }, l))));
  panel.appendChild(h('div', { class: 'sm', style: { marginBottom: '8px' } }, sel ? h('span', null, 'Selected: ', h('b', { class: 'tx2' }, fmt(sel))) : h('span', { class: 'mu' }, 'Tap a day on the grid to choose a target date.')));
  if (sel && sel > G.date) {
    const n = diffDays(G.date, sel);
    panel.appendChild(h('div', { class: 'sm', style: { marginBottom: '6px' } }, `${fmt(sel)} (${n} day${n === 1 ? '' : 's'} ahead)`, (fx[sel] || []).map(f => h('div', { class: 'xs mu' }, `${f.home === c.id ? 'vs' : '@'} ${clubName(f.home === c.id ? f.away : f.home)}`))));
    panel.appendChild(h('div', { class: 'row' },
      h('button', { class: 'btn pri grow', id: 'btn-skip-date', onclick: () => runTime('skip', sel) }, 'Skip to date'),
      h('button', { class: 'btn grow', id: 'btn-holiday-date', onclick: () => runTime('holiday', sel) }, 'Go on holiday')));
    panel.appendChild(h('div', { class: 'hint' }, 'Skip stops for your matches' + (dl.matches ? ' (assistant plays them: delegated)' : '') + ' and urgent messages. Holiday: your assistant picks teams and plays every match, and handles mail, until the date or a sacking/job offer.'));
  } else if (sel && fx[sel]?.length) panel.appendChild(h('div', { class: 'sm' }, fx[sel].map(f => h('div', { class: 'row', style: { minHeight: '30px' } }, h('span', { class: 'pill' }, f.home === c.id ? 'H' : 'A'), clubName(f.home === c.id ? f.away : f.home), f.result ? h('b', { style: { marginLeft: 'auto' } }, `${f.result.hg}-${f.result.ag}`) : null))));
  else panel.appendChild(h('div', { class: 'hint' }, 'Pick a future date on the grid or with the chips above.'));
  root.appendChild(panel);
  const upcoming = c ? clubFixtures(c.id).filter(f => !f.result).slice(0, 5) : [];
  if (upcoming.length) root.appendChild(h('div', { class: 'card flush' }, h('h3', null, 'Next fixtures'), h('div', { class: 'list' }, upcoming.map(f => h('div', { class: 'item', onclick: () => { cs.sel = f.date; rerender(); } }, h('span', { class: 'xs mu', style: { width: '56px' } }, fmtShort(f.date)), h('div', { class: 'grow ell' }, `${f.home === c.id ? '' : '@ '}${clubName(f.home === c.id ? f.away : f.home)}`), h('span', { class: 'xs mu' }, S.G.comps[f.compId]?.name || ''))))));
  return root;
}

/** Run time forward with a progress overlay + Stop, then show the summary. */
export async function runTime(mode, target) {
  const G = S.G; if (cs.busy) return;
  if (mode !== 'holiday' && !G.delegation?.matches && G.userClubId) {
    const today = Object.values(G.fixtures).find(x => !x.result && x.date === G.date && (x.home === G.userClubId || x.away === G.userClubId));
    if (today) { toast('You have a match today. Play it first, or go on holiday to let the assistant take it.', 3500); go('/matchday/' + today.id); return; }
  }
  cs.busy = true;
  const ctl = { stop: false };
  const dateEl = h('div', { class: 'big', id: 'skip-date' }, fmt(G.date));
  const ov = h('div', { class: 'skipov', id: 'skip-overlay' }, h('div', { class: 'b', style: { fontSize: '13px' } }, mode === 'holiday' ? 'On holiday' : 'Skipping ahead'), dateEl,
    h('div', { class: 'sm mu' }, 'until ' + fmt(target)), h('div', { class: 'bar' }, h('i', { id: 'skip-bar', style: { width: '0%' } })),
    h('button', { class: 'btn', id: 'skip-stop', onclick: () => { ctl.stop = true; } }, 'Stop'));
  document.body.appendChild(ov);
  const start = G.date, total = Math.max(1, diffDays(start, target));
  const res = await runForward(G, target, mode, ctl, d => { dateEl.textContent = fmt(G.date); const b = document.getElementById('skip-bar'); if (b) b.style.width = Math.min(100, diffDays(start, G.date) / total * 100) + '%'; });
  ov.remove(); cs.busy = false; cs.sel = null;
  updateChrome(); autosave();
  showSummary(res, mode);
}

const REASON = { reached: 'Reached the date', user: 'Stopped', stopped: 'Stopped', match: 'Your match is today', inbox: 'Urgent message needs you', sacked: 'You were sacked', error: 'Stopped by an error' };
function showSummary(res, mode) {
  const G = S.G; const sm = res.summary || {};
  const after = () => {
    if (res.reason === 'sacked') { go('/jobs'); return; }
    if (res.reason === 'match') { const f = Object.values(G.fixtures).find(x => !x.result && x.date === G.date && (x.home === G.userClubId || x.away === G.userClubId)); if (f) { go('/matchday/' + f.id); return; } }
    if (firstUrgent()) { openUrgent(); return; }
    rerender();
  };
  sheet(`${mode === 'holiday' ? 'Holiday' : 'Skip'} summary`, (b, close) => {
    b.appendChild(h('div', { class: 'row sp', id: 'summary' }, h('span', { class: 'b tx2' }, fmt(G.date)), pill(REASON[res.reason] || res.reason, res.reason === 'reached' ? 'g' : 'o')));
    b.appendChild(h('div', { class: 'xs mu' }, `${sm.days ?? res.days ?? 0} days passed, ${sm.messages ?? 0} messages`));
    const sec = (t, nodes) => { if (!nodes.length) return; b.appendChild(h('div', { class: 'agrp' }, t)); nodes.forEach(n => b.appendChild(n)); };
    sec('Results', (sm.results || []).map(r => { const f = G.fixtures[r.fixtureId]; const mine = r.home === G.userClubId; const us = mine ? r.hg : r.ag, th = mine ? r.ag : r.hg;
      return h('div', { class: 'row', style: { minHeight: '24px' }, onclick: () => { close(); go('/report/' + r.fixtureId); } }, h('span', { class: 'pill ' + (us > th ? 'g' : us < th ? 'r' : 'y') }, us > th ? 'W' : us < th ? 'L' : 'D'), h('span', { class: 'grow ell' }, `${clubName(r.home)} ${r.hg}-${r.ag} ${clubName(r.away)}`), h('span', { class: 'xs mu' }, fmtShort(r.date || f?.date))); }));
    const pn = id => G.players[id]?.name || '#' + id;
    sec('Signed', (sm.transfersIn || []).map(id => h('div', { class: 'sm' }, pn(id))));
    sec('Sold / left', (sm.transfersOut || []).map(id => h('div', { class: 'sm' }, pn(id))));
    sec('Injuries', (sm.injuries || []).map(id => h('div', { class: 'sm red' }, pn(id))));
    if (!(sm.results || []).length && !(sm.transfersIn || []).length && !(sm.transfersOut || []).length && !(sm.injuries || []).length) b.appendChild(h('div', { class: 'empty' }, 'Quiet period.'));
    b.appendChild(h('button', { class: 'btn pri block', id: 'btn-summary-ok', style: { marginTop: '10px' }, onclick: () => { close(); } }, 'OK'));
  }, { onClose: after });
}
