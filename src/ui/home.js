// Home: next match, inbox, mini-table, board. Inbox screen and message detail (FM-style, with action buttons).
import { h, card, pill, bar, crest, empty, pageTitle, toast } from './dom.js';
import { S, go, club, userClub, nextFixtureOf, userFixtureToday, compName, formOf, rerender, clubName } from './ctx.js';
import { posInLeague, tableRows, EXPECT, ordinal, userLeagueComp } from './helpers.js';
import { managers, safe } from './api.js';
import { fmtMoney } from '../core/util.js';
import { fmt, fmtShort, diffDays } from '../core/date.js';
import { updateChrome } from './actions.js';
import { getOffer } from './compat.js';

export function formPills(f) { if (!f || !f.length) return h('span', { class: 'mu' }, '-'); return h('span', { class: 'chips', style: { gap: '3px', display: 'inline-flex' } }, (f || []).map(x => h('span', { class: 'pill ' + ({ W: 'g', D: 'y', L: 'r' }[x]) }, x))); }

export function nextMatchCard() {
  const G = S.G, c = userClub();
  if (!c) return null;
  const f = nextFixtureOf(c.id);
  if (!f) return card('Next match', empty('No fixtures scheduled'));
  const opp = club(f.home === c.id ? f.away : f.home), home = f.home === c.id;
  const days = diffDays(G.date, f.date);
  const today = userFixtureToday();
  return h('div', { class: 'card', id: 'next-match' },
    h('h3', null, 'Next match', h('span', { class: 'pill' }, today && today.id === f.id ? 'TODAY' : days === 1 ? 'Tomorrow' : `in ${days} days`)),
    h('div', { class: 'row' }, crest(opp), h('div', { class: 'grow' }, h('div', { class: 'b tx2' }, `${home ? 'vs' : '@'} ${opp.name}`), h('div', { class: 'xs mu' }, `${compName(f)} · ${f.round || ''} · ${fmtShort(f.date)}${f.neutral ? ' · neutral' : home ? ' · home' : ' · away'}`)),
      h('div', { class: 'c' }, h('div', { class: 'xs mu' }, 'Opp. form'), formPills(formOf(opp.id)))),
    today && today.id === f.id ? h('button', { class: 'btn blue block', style: { marginTop: '6px' }, onclick: () => go('/matchday/' + f.id) }, 'Go to match day') : null);
}

export function miniTable() {
  const c = userClub(); if (!c) return null;
  const comp = userLeagueComp(); if (!comp) return null;
  const rows = tableRows(comp.id); if (!rows.length) return null;
  const i = Math.max(0, rows.findIndex(r => r.clubId === c.id));
  const from = Math.max(0, Math.min(i - 2, rows.length - 5));
  return h('div', { class: 'card flush' }, h('h3', null, comp.name, h('a', { href: '#/comp/' + comp.id }, 'Full table')),
    h('table', { class: 't' }, rows.slice(from, from + 5).map((r, k) => h('tr', { class: r.clubId === c.id ? 'me' : '', onclick: () => go('/club/' + r.clubId) },
      h('td', null, `${from + k + 1}. ${clubName(r.clubId)}`), h('td', { class: 'n' }, r.p), h('td', { class: 'n' }, (r.gf - r.ga > 0 ? '+' : '') + (r.gf - r.ga)), h('td', { class: 'n b' }, r.pts)))));
}

export function boardCard() {
  const c = userClub(); if (!c) return null;
  const conf = c.board?.confidence ?? 60;
  const p = posInLeague();
  return h('div', { class: 'card' }, h('h3', null, 'Board & club', h('a', { href: '#/finance' }, 'Details')),
    h('div', { class: 'kv' },
      h('div', null, h('span', null, 'Expectation'), h('b', null, EXPECT[c.board?.expectation] || c.board?.expectation || '-')),
      h('div', null, h('span', null, 'League position'), h('b', null, p ? `${ordinal(p.pos)} of ${p.n}` : '-')),
      h('div', null, h('span', null, 'Transfer budget'), h('b', null, fmtMoney(c.transferBudget))),
      h('div', null, h('span', null, 'Balance'), h('b', { class: c.balance < 0 ? 'red' : '' }, fmtMoney(c.balance)))),
    h('div', { style: { marginTop: '8px' } }, h('div', { class: 'row sp sm', style: { minHeight: '18px' } }, h('span', { class: 'mu' }, 'Board confidence'), h('b', null, Math.round(conf) + '%')), bar(conf, 100, conf < 35 ? 'd' : conf < 55 ? 'w' : '')),
    h('div', { class: 'row sp', style: { marginTop: '4px' } }, h('span', { class: 'mu sm' }, 'Your form'), formPills(formOf(c.id))));
}

export function msgRow(m) {
  return h('div', { class: 'item chev' + (m.read ? '' : ' unread'), 'data-msg': m.id, onclick: () => go('/msg/' + m.id) },
    h('span', { class: 'msgdot ' + (m.read ? 'r' : m.urgent ? 'u' : '') }),
    h('div', { class: 'grow' }, h('div', { class: 't ell', style: { fontWeight: m.read ? 500 : 700 } }, m.title), h('div', { class: 's ell' }, `${fmtShort(m.date)} · ${(m.body || '').split('\n')[0]}`)),
    m.urgent && !m.read ? pill('Action', 'r') : null);
}

export function homeScreen() {
  const G = S.G, c = userClub();
  const root = h('div', null);
  if (!c) {
    root.appendChild(h('div', { class: 'hero' }, h('div', { class: 'b', style: { fontSize: '16px', color: '#fff' } }, 'You are unemployed'), h('p', { class: 'mu' }, 'Wait for job offers or apply for a vacancy. You can keep advancing time.'),
      h('button', { class: 'btn pri', onclick: () => go('/jobs') }, 'Open job market')));
  }
  const put = n => { if (n) root.appendChild(n); };
  put(nextMatchCard());
  const unread = G.inbox.filter(m => !m.read).length;
  const msgs = [...G.inbox].reverse().slice(0, 7);
  root.appendChild(h('div', { class: 'card flush' }, h('h3', null, 'Inbox', h('span', null, unread ? pill(unread + ' new', 'b') : null, ' ', h('a', { href: '#/inbox' }, 'All'))),
    msgs.length ? h('div', { class: 'list', id: 'home-inbox' }, msgs.map(msgRow)) : empty('No messages')));
  put(miniTable());
  put(boardCard());
  return root;
}

export function inboxScreen() {
  const G = S.G; const msgs = [...G.inbox].reverse().slice(0, 150);
  return h('div', null, pageTitle('Inbox', h('button', { class: 'btn sm', onclick: () => { G.inbox.forEach(m => { if (!m.urgent) m.read = true; }); updateChrome(); rerender(); } }, 'Mark all read')),
    h('div', { class: 'card flush list', id: 'inbox-list' }, msgs.length ? msgs.map(msgRow) : empty('No messages')));
}

export function messageScreen(id) {
  const G = S.G; const m = G.inbox.find(x => String(x.id) === String(id));
  if (!m) return empty('Message not found');
  const a = m.action;
  if (!(m.urgent && a)) m.read = true;   // urgent messages with an action stay unread until resolved
  if (G.pendingOpen === m.id) G.pendingOpen = null;
  const btns = [];
  const done = () => { m.read = true; m.urgent = false; updateChrome(); };
  if (a) {
    if (a.kind === 'offer') {
      const o = getOffer(G, a.ref);
      if (o) {
        const inc = o.direction === 'in';
        btns.push(h('button', { class: 'btn pri', 'data-act': 'open-offer', onclick: () => go((inc ? '/incoming/' : '/offer/') + o.id) }, inc ? 'Review bid' : 'Open negotiation'));
      } else btns.push(h('button', { class: 'btn pri', onclick: () => go('/transfers/offers') }, 'View offers'));
    } else if (a.kind === 'renewal') btns.push(h('button', { class: 'btn pri', onclick: () => go('/renew/' + (a.ref?.playerId ?? a.ref)) }, 'Open contract talks'), h('button', { class: 'btn', onclick: () => go('/player/' + (a.ref?.playerId ?? a.ref)) }, 'Player'));
    else if (a.kind === 'job') {
      const ref = a.ref?.clubId ?? a.ref;
      btns.push(h('button', { class: 'btn pri', onclick: () => { const r = safe(managers.acceptJob, [G, ref], null); if (r === null || r?.ok === false) toast(r?.reason || 'Could not accept the job'); else { toast('You are the new manager of ' + clubName(G.userClubId)); done(); go('/home'); } } }, `Accept job at ${clubName(ref)}`));
      btns.push(h('button', { class: 'btn', onclick: () => { safe(managers.declineJob, [G, ref]); done(); history.back(); } }, 'Decline'));
    } else if (a.kind === 'player') btns.push(h('button', { class: 'btn pri', onclick: () => go('/player/' + a.ref) }, 'Open player'));
    else if (a.kind === 'match') btns.push(h('button', { class: 'btn pri', onclick: () => go('/report/' + a.ref) }, 'Match report'));
  }
  if (m.urgent && !btns.length) btns.push(h('button', { class: 'btn pri', id: 'btn-msg-ok', onclick: () => { done(); history.back(); } }, 'OK'));
  else if (m.urgent && !m.read) btns.push(h('button', { class: 'btn', id: 'btn-msg-dismiss', onclick: () => { done(); history.back(); } }, 'Dismiss'));
  updateChrome();
  return h('div', { id: 'message' }, h('div', { class: 'card' }, h('div', { class: 'xs mu' }, fmt(m.date), m.urgent ? '  ·  needs your attention' : ''), h('h2', { style: { margin: '4px 0 8px', fontSize: '15px', color: '#fff' } }, m.title), h('div', { class: 'msgview' }, m.body || '')),
    btns.length ? h('div', { class: 'actbar', id: 'msg-actions' }, btns) : null);
}
