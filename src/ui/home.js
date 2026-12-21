// Home: next match, inbox, mini-table, board. Inbox screen and message detail (FM-style, with action buttons).
import { h, card, pill, bar, crest, empty, pageTitle, toast } from './dom.js';
import { icon } from './icons.js';
import { niceText, back, S, go, club, userClub, nextFixtureOf, userFixtureToday, compName, formOf, rerender, clubName, clubFixtures, ovrOf } from './ctx.js';
import { posInLeague, tableRows, EXPECT, ordinal, userLeagueComp, resultText } from './helpers.js';
import { managers, safe } from './api.js';
import { fmtMoney } from '../core/util.js';
import { fmt, fmtShort, diffDays } from '../core/date.js';
import { updateChrome } from './actions.js';
import { jobReason } from './more.js';
import { getOffer } from './compat.js';

export function formPills(f) { if (!f || !f.length) return h('span', { class: 'mu' }, '-'); return h('span', { class: 'chips', style: { gap: '3px', display: 'inline-flex' } }, (f || []).map(x => h('span', { class: 'pill ' + ({ W: 'g', D: 'y', L: 'r' }[x]) }, x))); }

const topXI = c => { const v = c.playerIds.map(id => S.G.players[id]).filter(p => p && !(p.injury && p.injury.until > S.G.date)).map(ovrOf).sort((a, b) => b - a).slice(0, 11); return v.length ? v.reduce((a, b) => a + b, 0) / v.length : 0; };
const wdlCls = x => ({ W: 'w', D: 'd', L: 'l' }[x] || '');
const dotsOf = f => h('span', { class: 'dots' }, f.length ? f.map(x => h('i', { class: wdlCls(x), title: x })) : h('span', { class: 'xs mu' }, 'no games yet'));

export function nextMatchCard() {
  const G = S.G, c = userClub();
  if (!c) return null;
  const f = nextFixtureOf(c.id);
  if (!f) return card('Next match', empty('No fixtures scheduled', 'The calendar for the next season is built at the end of this one.', null, null, 'calendar'));
  const opp = club(f.home === c.id ? f.away : f.home), home = f.home === c.id;
  const days = diffDays(G.date, f.date);
  const today = userFixtureToday();
  const isToday = today && today.id === f.id;
  const my = topXI(c), their = topXI(opp);
  return h('div', { class: 'mhero', id: 'next-match' },
    h('div', { class: 'row sp' }, h('span', { class: 'pill b' }, compName(f)), h('span', { class: 'xs mu' }, `${f.round || ''} · ${fmt(f.date)}`)),
    h('div', { class: 'teams' },
      h('div', { class: 'tm' }, crest(c, 38), h('div', { class: 'ell', style: { maxWidth: '110px' } }, c.name), dotsOf(formOf(c.id))),
      h('div', { class: 'c' }, h('div', { class: 'vs' }, isToday ? 'TODAY' : days === 1 ? 'TOMORROW' : `IN ${days} DAYS`), h('div', { class: 'xs mu', style: { marginTop: '2px' } }, f.neutral ? 'Neutral' : home ? 'Home' : 'Away')),
      h('div', { class: 'tm' }, crest(opp, 38), h('div', { class: 'ell', style: { maxWidth: '110px' } }, opp.name), dotsOf(formOf(opp.id)))),
    h('div', { class: 'row sp xs mu' }, h('span', null, 'Best XI'), h('span', null, h('b', { class: 'tx2' }, my.toFixed(1)), ' vs ', h('b', { class: 'tx2' }, their.toFixed(1)))),
    h('button', { class: 'btn ' + (isToday ? 'blue' : 'pri') + ' block', id: 'btn-prepare', style: { marginTop: '10px' }, onclick: () => go('/matchday/' + f.id) }, isToday ? 'Go to match day' : 'Prepare for match'));
}

function lastResults() {
  const c = userClub(); if (!c) return null;
  const fx = clubFixtures(c.id).filter(f => f.result).slice(-5).reverse();
  if (!fx.length) return null;
  return h('div', { class: 'card flush' }, h('h3', null, 'Last results', h('a', { href: '#/matches' }, 'All')),
    h('div', { style: { padding: '8px 10px' } }, h('div', { class: 'res5', id: 'last-results' }, fx.map(f => { const r = resultText(f, c.id), o = club(f.home === c.id ? f.away : f.home);
      return h('div', { onclick: () => go('/report/' + f.id), style: { cursor: 'pointer' } }, h('span', { class: 'pill ' + ({ W: 'g', D: 'y', L: 'r' }[r.wdl]) }, r.wdl), h('span', { class: 'rs' }, r.text), h('span', { class: 'mu ell', style: { display: 'block' } }, o?.short || o?.name || '')); }))));
}

function squadStatus() {
  const G = S.G, c = userClub(); if (!c) return null;
  const ps = c.playerIds.map(id => G.players[id]).filter(Boolean);
  const inj = ps.filter(p => p.injury && p.injury.until > G.date).length;
  const ban = ps.filter(p => p.bans && Object.values(p.bans).some(v => v > 0)).length;
  const exp = ps.filter(p => p.contract && p.contract.until <= (G.season + 1) + '-06-30').length;
  const tired = ps.filter(p => p.fitness < 70).length;
  const cell = (n, l, cls) => h('div', { onclick: () => go('/squad'), style: { cursor: 'pointer' } }, h('b', { class: n ? cls : 'mu' }, n), h('span', null, l));
  return h('div', { class: 'card', id: 'squad-status' }, h('h3', null, 'Squad status', h('a', { href: '#/squad' }, 'Squad')),
    h('div', { class: 'stat3', style: { gridTemplateColumns: 'repeat(4,1fr)' } }, cell(inj, 'Injured', 'red'), cell(ban, 'Banned', 'org'), cell(tired, 'Tired', 'org'), cell(exp, 'Expiring', 'gld')));
}

function newsCard() {
  const G = S.G;
  const items = (G.news || []).slice(-40).reverse().filter(n => n && n.text).slice(0, 5);
  return h('div', { class: 'card flush', id: 'news-feed' }, h('h3', null, 'Football news'),
    items.length ? items.map(n => h('div', { class: 'news' }, h('span', { class: 'nd' }, fmtShort(n.date)), h('span', null, niceText(n.text)))) : empty('No news yet', 'Transfers and results from around the world will show up here.', null, null, 'inbox'));
}

export function miniTable() {
  const c = userClub(); if (!c) return null;
  const comp = userLeagueComp(); if (!comp) return null;
  const rows = tableRows(comp.id); if (!rows.length) return null;
  if (!rows.some(r => (r.p || 0) > 0)) {
    const nf = nextFixtureOf(c.id); const d = nf ? diffDays(S.G.date, nf.date) : null;
    return h('div', { class: 'card', id: 'pre-season' }, h('h3', null, comp.name), h('div', { class: 'c' }, h('div', { class: 'b', style: { fontSize: '18px', color: '#fff', margin: '6px 0 2px' } }, d != null ? (d <= 0 ? 'The season starts today' : `Season starts in ${d} day${d === 1 ? '' : 's'}`) : 'Pre-season'), h('div', { class: 'xs mu' }, `${rows.length} clubs, table fills after the first round.`)));
  }
  const i = Math.max(0, rows.findIndex(r => r.clubId === c.id));
  const from = Math.max(0, Math.min(i - 2, rows.length - 5));
  return h('div', { class: 'card flush' }, h('h3', null, comp.name, h('a', { href: '#/comp/' + comp.id }, 'Full table')),
    h('table', { class: 't' }, h('thead', null, h('tr', null, h('th', null, 'Club'), h('th', { class: 'n' }, 'P'), h('th', { class: 'n' }, 'GD'), h('th', { class: 'n' }, 'Pts'))), h('tbody', null, rows.slice(from, from + 5).map((r, k) => h('tr', { class: r.clubId === c.id ? 'me' : '', onclick: () => go('/club/' + r.clubId) },
      h('td', null, h('span', { class: 'row', style: { gap: '6px', minHeight: 0 } }, crest(club(r.clubId), 16), `${from + k + 1}. ${clubName(r.clubId)}`)), h('td', { class: 'n' }, r.p), h('td', { class: 'n' }, (r.gf - r.ga > 0 ? '+' : '') + (r.gf - r.ga)), h('td', { class: 'n b' }, r.pts))))));
}

export function boardCard() {
  const c = userClub(); if (!c) return null;
  const conf = c.board?.confidence ?? 60;
  const p = posInLeague();
  return h('div', { class: 'card' }, h('h3', null, 'Board & club', h('a', { href: '#/finance' }, 'Details')),
    h('div', { class: 'kv' },
      h('div', null, h('span', null, 'Expectation'), h('b', null, EXPECT[c.board?.expectation] || c.board?.expectation || '-')),
      h('div', null, h('span', null, 'League position'), h('b', null, p && (p.row.p || 0) > 0 ? `${ordinal(p.pos)} of ${p.n}` : 'Not started')),
      h('div', null, h('span', null, 'Transfer budget'), h('b', null, fmtMoney(c.transferBudget))),
      h('div', null, h('span', null, 'Balance'), h('b', { class: c.balance < 0 ? 'red' : '' }, fmtMoney(c.balance)))),
    h('div', { style: { marginTop: '8px' } }, h('div', { class: 'row sp sm', style: { minHeight: '18px' } }, h('span', { class: 'mu' }, 'Board confidence'), h('b', null, Math.round(conf) + '%')), bar(conf, 100, conf < 35 ? 'd' : conf < 55 ? 'w' : '')),
    h('div', { class: 'row sp', style: { marginTop: '4px' } }, h('span', { class: 'mu sm' }, 'Your form'), formPills(formOf(c.id))));
}

export function msgRow(m) {
  return h('div', { class: 'item chev' + (m.read ? '' : ' unread'), 'data-msg': m.id, onclick: () => go('/msg/' + m.id) },
    h('span', { class: 'msgdot ' + (m.read ? 'r' : m.urgent ? 'u' : '') }),
    h('div', { class: 'grow' }, h('div', { class: 't ell', style: { fontWeight: m.read ? 500 : 700 } }, m.title), h('div', { class: 's ell' }, `${fmtShort(m.date)} · ${niceText((m.body || '').split('\n')[0])}`)),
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
  put(miniTable());
  put(lastResults());
  put(squadStatus());
  const unread = G.inbox.filter(m => !m.read).length;
  const msgs = [...G.inbox].reverse().slice(0, 4);
  root.appendChild(h('div', { class: 'card flush' }, h('h3', null, 'Inbox', h('span', null, unread ? pill(unread + ' new', 'b') : null, ' ', h('a', { href: '#/inbox' }, 'All'))),
    msgs.length ? h('div', { class: 'list', id: 'home-inbox' }, msgs.map(msgRow)) : empty('Your inbox is empty', 'Board, transfer and match messages will arrive here.', null, null, 'inbox')));
  root.appendChild(newsCard());
  put(boardCard());
  return root;
}

export function inboxScreen() {
  const G = S.G; const msgs = [...G.inbox].reverse().slice(0, 150);
  return h('div', null, pageTitle('Inbox', h('button', { class: 'btn sm', onclick: () => { G.inbox.forEach(m => { if (!m.urgent) m.read = true; }); updateChrome(); rerender(); } }, 'Mark all read')),
    h('div', { class: 'card flush list', id: 'inbox-list' }, msgs.length ? msgs.map(msgRow) : empty('Your inbox is empty', 'Board, transfer and match messages will arrive here.', null, null, 'inbox')));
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
      btns.push(h('button', { class: 'btn pri', onclick: () => { const r = safe(managers.acceptJob, [G, ref], null); if (r === null || r?.ok === false) toast(jobReason(r?.reason)); else { toast('You are the new manager of ' + clubName(G.userClubId)); done(); go('/home'); } } }, `Accept job at ${clubName(ref)}`));
      btns.push(h('button', { class: 'btn', onclick: () => { safe(managers.declineJob, [G, ref]); done(); back('/inbox'); } }, 'Decline'));
    } else if (a.kind === 'player') btns.push(h('button', { class: 'btn pri', onclick: () => go('/player/' + a.ref) }, 'Open player'));
    else if (a.kind === 'match') btns.push(h('button', { class: 'btn pri', onclick: () => go('/report/' + a.ref) }, 'Match report'));
  }
  if (m.urgent && !btns.length) btns.push(h('button', { class: 'btn pri', id: 'btn-msg-ok', onclick: () => { done(); back('/inbox'); } }, 'OK'));
  else if (m.urgent && !m.read) btns.push(h('button', { class: 'btn', id: 'btn-msg-dismiss', onclick: () => { done(); back('/inbox'); } }, 'Dismiss'));
  updateChrome();
  return h('div', { id: 'message' }, h('div', { class: 'card' }, h('div', { class: 'xs mu' }, fmt(m.date), m.urgent ? '  ·  needs your attention' : ''), h('h2', { style: { margin: '4px 0 8px', fontSize: '15px', color: '#fff' } }, m.title), h('div', { class: 'msgview' }, niceText(m.body))),
    btns.length ? h('div', { class: 'actbar', id: 'msg-actions' }, btns) : null);
}
