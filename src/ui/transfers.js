// Transfers: search, shortlist, offers, window status.
import { h, card, pill, rt, empty, pageTitle, seg, chips, sheet, toast, bar } from './dom.js';
import { S, go, club, clubName, userClub, ovrOf, ageOf, rerender, POS_ORDER } from './ctx.js';
import { transfers, safe, searchLocal } from './api.js';
import * as calendar from '../world/calendar.js';
import { fmtMoney } from '../core/util.js';
import { fmt, fmtShort, diffDays, addDays } from '../core/date.js';
import { updateChrome } from './actions.js';

const ts = { tab: 'search', page: 0, results: null, sort: 'ovr',
  f: { text: '', group: '', pos: '', minAge: 0, maxAge: 0, minOvr: 0, maxOvr: 0, maxValueM: 0, leagueId: '', natId: 0, expiring: false, freeAgents: false, listed: false } };

export function windowStatus(date = S.G.date) {
  const G = S.G;
  const open = typeof transfers.windowOpen === 'function' ? !!safe(transfers.windowOpen, [G], G.windowOpen) : !!G.windowOpen;
  let d = date, n = 0;
  const isOpen = x => (typeof calendar.isTransferWindow === 'function' ? calendar.isTransferWindow(x) : open);
  while (n < 400 && isOpen(d) === open) { d = addDays(d, 1); n++; }
  return open ? { open, left: n, closes: d } : { open, left: n, opens: d };
}
const wageUsed = c => c.playerIds.reduce((s, id) => s + (S.G.players[id]?.contract?.wage || 0), 0);

export function transfersScreen(tab) {
  const G = S.G, c = userClub();
  if (tab) ts.tab = tab;
  const w = windowStatus();
  const root = h('div', null, pageTitle('Transfers'));
  root.appendChild(h('div', { class: 'card' }, h('div', { class: 'row sp' }, h('span', { class: 'pill ' + (w.open ? 'g' : 'r') }, w.open ? `Window open · ${w.left} days left` : `Window closed · opens in ${w.left} days`),
    c ? h('span', { class: 'sm mu' }, `Budget ${fmtMoney(c.transferBudget)}`) : null),
    c ? h('div', { class: 'row sp sm', style: { marginTop: '6px' } }, h('span', { class: 'mu' }, 'Wages'), h('span', null, `${fmtMoney(wageUsed(c))} / ${fmtMoney(c.wageBudget)} per week`)) : null,
    c ? bar(wageUsed(c), c.wageBudget, wageUsed(c) > c.wageBudget ? 'd' : '') : null));
  if (!c) { root.appendChild(h('div', { class: 'warn' }, 'You need a club to make transfers. You can still browse players.')); }
  const pend = (G.market.offers || []).filter(o => o && o.status === 'pending').length;
  root.appendChild(seg([['search', 'Search'], ['shortlist', 'Shortlist'], ['offers', 'Offers' + (pend ? ` (${pend})` : '')]], ts.tab, v => { ts.tab = v; go('/transfers/' + v); }));
  const body = h('div', { style: { marginTop: '12px' } });
  if (ts.tab === 'search') body.appendChild(searchView());
  else if (ts.tab === 'shortlist') body.appendChild(shortlistView());
  else body.appendChild(offersView());
  root.appendChild(body);
  return root;
}

// ---------- search ----------
function runSearch(page = 0) {
  const f = ts.f, G = S.G;
  const q = { text: f.text || undefined, pos: f.pos || f.group || undefined, ageMin: f.minAge || undefined, ageMax: f.maxAge || undefined, ovrMin: f.minOvr || undefined, ovrMax: f.maxOvr || undefined,
    valueMax: f.maxValueM ? f.maxValueM * 1e6 : undefined, leagueId: f.leagueId || undefined, natId: f.natId || undefined, expiring: f.expiring || undefined, freeAgents: f.freeAgents || undefined, listed: f.listed || undefined,
    hideOwn: true, sort: ts.sort, page, pageSize: 25 };
  const r = safe(transfers.searchPlayers, [G, q], null);
  if (r && Array.isArray(r.rows)) { ts.results = { total: r.total, pages: Math.max(1, r.pages), ids: r.rows.map(x => x.id) }; ts.page = page; return; }
  // fallback: local filter
  const res = searchLocal({ ...f, maxValue: q.valueMax || 0, includeOwn: false, leagueId: f.leagueId || null, natId: f.natId || null });
  const k = { ovr: p => -ovrOf(p), value: p => -(p.value || 0), age: p => ageOf(p), pot: p => -p.pot }[ts.sort] || (p => -ovrOf(p));
  res.sort((a, b) => k(a) - k(b));
  ts.results = { total: res.length, pages: Math.max(1, Math.ceil(res.length / 25)), ids: res.slice(page * 25, page * 25 + 25).map(p => p.id) }; ts.page = page;
}
function searchView() {
  const G = S.G, f = ts.f;
  if (!ts.results) runSearch();
  const inp = h('input', { type: 'search', id: 'inp-search', placeholder: 'Search by name…', value: f.text });
  inp.addEventListener('keydown', e => { if (e.key === 'Enter') { f.text = inp.value; runSearch(); rerender(); } });
  const root = h('div', null,
    h('div', { class: 'row' }, h('div', { class: 'grow' }, inp), h('button', { class: 'btn pri', id: 'btn-search', onclick: () => { f.text = inp.value; runSearch(); rerender(); } }, 'Go'), h('button', { class: 'btn', id: 'btn-filters', onclick: () => filterSheet() }, 'Filters')),
    h('div', { class: 'scrollx', style: { marginTop: '8px' } }, chips([['', 'All'], ['GK', 'GK'], ['DEF', 'DEF'], ['MID', 'MID'], ['ATT', 'ATT']], f.group, v => { f.group = v; f.pos = ''; runSearch(); rerender(); })),
    h('div', { class: 'row sp sm', style: { margin: '4px 2px' } }, h('span', { class: 'mu' }, `${ts.results.total.toLocaleString('en-GB')} players`),
      h('span', { class: 'row' }, h('span', { class: 'mu' }, 'Sort'), chips([['ovr', 'OVR'], ['value', 'Value'], ['age', 'Age'], ['pot', 'Pot']], ts.sort, v => { ts.sort = v; runSearch(); rerender(); }))));
  const slice = ts.results.ids.map(id => G.players[id]).filter(Boolean);
  const pages = ts.results.pages;
  root.appendChild(h('div', { class: 'card flush list', id: 'search-results' }, slice.length ? slice.map(p => playerRow(p)) : empty('No players match')));
  root.appendChild(h('div', { class: 'pager' }, h('button', { class: 'btn sm', disabled: ts.page === 0, onclick: () => { runSearch(ts.page - 1); rerender(); } }, 'Prev'), h('span', { class: 'sm mu' }, `Page ${ts.page + 1} / ${pages}`), h('button', { class: 'btn sm', disabled: ts.page >= pages - 1, onclick: () => { runSearch(ts.page + 1); rerender(); } }, 'Next')));
  return root;
}
export function playerRow(p, extra) {
  return h('div', { class: 'item chev', 'data-pid': p.id, onclick: () => go('/player/' + p.id) },
    h('span', { class: 'pill pos' }, p.pos),
    h('div', { class: 'grow' }, h('div', { class: 't ell' }, p.name), h('div', { class: 's ell' }, `${ageOf(p)}y · ${p.clubId != null ? clubName(p.clubId) : 'Free agent'} · ${fmtMoney(p.value || 0)}${p.contract ? ' · ' + p.contract.until.slice(0, 4) : ''}`)),
    rt(ovrOf(p)), extra || null);
}
function filterSheet() {
  const G = S.G, f = ts.f;
  const numIn = (label, key, ph) => h('label', { class: 'fld' }, h('span', null, label), h('input', { type: 'number', value: f[key] || '', placeholder: ph || 'Any', oninput: e => { f[key] = +e.target.value || 0; } }));
  sheet('Filters', (b, close, repaint) => {
    b.appendChild(h('label', { class: 'fld' }, h('span', null, 'Exact position'), h('select', { onchange: e => { f.pos = e.target.value; if (f.pos) f.group = ''; } }, [h('option', { value: '' }, 'Any'), ...POS_ORDER.map(p => h('option', { value: p, selected: f.pos === p }, p))])));
    b.appendChild(h('div', { class: 'row' }, h('div', { class: 'grow' }, numIn('Min age', 'minAge')), h('div', { class: 'grow' }, numIn('Max age', 'maxAge'))));
    b.appendChild(h('div', { class: 'row' }, h('div', { class: 'grow' }, numIn('Min OVR', 'minOvr')), h('div', { class: 'grow' }, numIn('Max OVR', 'maxOvr'))));
    b.appendChild(numIn('Max value (€ millions)', 'maxValueM'));
    const leagues = Object.values(G.leagues).sort((a, z) => z.reputation - a.reputation);
    b.appendChild(h('label', { class: 'fld' }, h('span', null, 'League'), h('select', { onchange: e => { f.leagueId = e.target.value; } }, [h('option', { value: '' }, 'Any'), ...leagues.map(l => h('option', { value: l.id, selected: f.leagueId === l.id }, l.name))])));
    const nats = Object.entries(G.nations || {}).sort((a, z) => a[1].localeCompare(z[1]));
    b.appendChild(h('label', { class: 'fld' }, h('span', null, 'Nationality'), h('select', { onchange: e => { f.natId = +e.target.value || 0; } }, [h('option', { value: '' }, 'Any'), ...nats.map(([id, n]) => h('option', { value: id, selected: f.natId === +id }, n))])));
    [['expiring', 'Contract expiring this season'], ['freeAgents', 'Free agents only'], ['listed', 'Transfer listed only']].forEach(([k, l]) => b.appendChild(h('div', { class: 'tgl', onclick: () => { f[k] = !f[k]; repaint(); } }, h('span', null, l), h('div', { class: 'sw' + (f[k] ? ' on' : '') }))));
    b.appendChild(h('div', { class: 'row', style: { marginTop: '14px' } },
      h('button', { class: 'btn grow', onclick: () => { Object.assign(f, { group: '', pos: '', minAge: 0, maxAge: 0, minOvr: 0, maxOvr: 0, maxValueM: 0, leagueId: '', natId: 0, expiring: false, freeAgents: false, listed: false }); repaint(); } }, 'Reset'),
      h('button', { class: 'btn pri grow', id: 'btn-apply', onclick: () => { close(); runSearch(); rerender(); } }, 'Apply')));
  });
}

// ---------- shortlist ----------
function shortlistView() {
  const G = S.G; const ps = G.market.shortlist.map(id => G.players[id]).filter(Boolean);
  return h('div', { class: 'card flush list' }, ps.length ? ps.map(p => playerRow(p)) : empty('Your shortlist is empty. Open a player and tap Shortlist.'));
}

// ---------- offers ----------
const ST = { pending_club: 'Awaiting club reply', club_counter: 'Club counter-offer', pending_player: 'Player considering', player_counter: 'Player wants more', pending_user: 'Needs your decision', pending_ai: 'Awaiting their reply', completed: 'Completed', rejected_club: 'Rejected', rejected_player: 'Player refused', withdrawn: 'Withdrawn', expired: 'Expired', failed: 'Failed' };
const stCls = st => (st === 'completed' ? 'g' : /rejected|failed|expired|withdrawn/.test(st) ? 'r' : 'o');
const RESP = { window_closed: 'Transfer window is closed', budget: 'Over your transfer budget', squad_too_small: 'Your squad would be too small', negotiation_over: 'Negotiations are over', player_gone: 'Player has left', no_fee: 'Enter a fee' };
function respond(o, action, fee, terms) {
  const G = S.G;
  const r = safe(transfers.respondToOffer, [G, o.id, action, fee, terms], null);
  if (r === null) toast('Transfer module not available'); else if (r.ok === false) toast(RESP[r.reason] || String(r.reason || 'Could not complete').replace(/_/g, ' '));
  else toast(action === 'accept' ? (r.status === 'completed' ? 'Deal done!' : 'Accepted') : action === 'reject' ? 'Done' : 'Counter sent');
  updateChrome(); rerender();
}
function offersView() {
  const G = S.G, c = userClub();
  const all = safe(transfers.listOffers, [G], null) || (G.market.offers || []).map(o => ({ ...o, active: o.status === 'pending' }));
  const act = o => o.active !== false;
  const incoming = all.filter(o => o.direction === 'in' && act(o)), outgoing = all.filter(o => o.direction !== 'in' && act(o));
  const done = all.filter(o => !act(o)).slice(-6).reverse();
  const root = h('div', null);
  root.appendChild(h('div', { class: 'card flush' }, h('div', { style: { padding: '12px 12px 4px' } }, h('h3', null, 'Bids for your players')),
    incoming.length ? h('div', { class: 'list' }, incoming.map(o => { const p = G.players[o.playerId]; if (!p) return null;
      return h('div', { class: 'item', style: { flexWrap: 'wrap' }, 'data-offer': o.id },
        h('div', { class: 'grow', onclick: () => go('/player/' + p.id) }, h('div', { class: 't' }, p.name), h('div', { class: 's' }, `${clubName(o.buyerId)} · ${o.type === 'loan' ? 'Loan' : 'Fee'} ${fmtMoney(o.fee || 0)} · Value ${fmtMoney(p.value || 0)}${o.counterFee ? ' · your counter ' + fmtMoney(o.counterFee) : ''}`)), pill(ST[o.status] || o.status, stCls(o.status)),
        o.status === 'pending_user' ? h('div', { class: 'row', style: { width: '100%' } },
          h('button', { class: 'btn sm pri grow', onclick: () => respond(o, 'accept') }, 'Accept'), h('button', { class: 'btn sm grow', onclick: () => counterSheet(o, p) }, 'Counter'), h('button', { class: 'btn sm dn grow', onclick: () => respond(o, 'reject') }, 'Reject')) : null); })) : empty('No bids right now')));
  root.appendChild(h('div', { class: 'card flush' }, h('div', { style: { padding: '12px 12px 4px' } }, h('h3', null, 'Your offers')),
    outgoing.length ? h('div', { class: 'list' }, outgoing.map(o => { const p = G.players[o.playerId]; if (!p) return null;
      return h('div', { class: 'item', style: { flexWrap: 'wrap' }, 'data-offer': o.id }, h('div', { class: 'grow', onclick: () => go('/player/' + p.id) }, h('div', { class: 't' }, p.name), h('div', { class: 's' }, `${clubName(p.clubId)} · ${fmtMoney(o.fee || 0)}${o.type === 'loan' ? ' loan' : ''} · ${o.wage ? fmtMoney(o.wage) + '/wk' : ''}${o.respondOn ? ' · reply by ' + fmtShort(o.respondOn) : ''}`)),
        pill(ST[o.status] || o.status, stCls(o.status)),
        o.status === 'club_counter' ? h('div', { style: { width: '100%' } }, h('div', { class: 'sm', style: { margin: '2px 0 6px' } }, `Club asks ${fmtMoney(o.counterFee || 0)}`), h('div', { class: 'row' },
          h('button', { class: 'btn sm pri grow', onclick: () => respond(o, 'accept') }, 'Accept price'), h('button', { class: 'btn sm grow', onclick: () => counterSheet(o, p, true) }, 'Counter'), h('button', { class: 'btn sm dn grow', onclick: () => respond(o, 'reject') }, 'Walk away')))
        : o.status === 'player_counter' ? h('div', { style: { width: '100%' } }, h('div', { class: 'sm', style: { margin: '2px 0 6px' } }, `Player wants ${fmtMoney(o.counterWage || 0)}/wk for ${o.counterYears || 3} years`), h('div', { class: 'row' },
          h('button', { class: 'btn sm pri grow', onclick: () => respond(o, 'accept') }, 'Agree terms'), h('button', { class: 'btn sm dn grow', onclick: () => respond(o, 'reject') }, 'Walk away')))
        : h('button', { class: 'btn sm dn', onclick: () => respond(o, 'reject') }, 'Withdraw')); })) : empty('You have no active offers')));
  if (done.length) root.appendChild(h('div', { class: 'card flush' }, h('div', { style: { padding: '12px 12px 4px' } }, h('h3', null, 'Closed offers')), h('div', { class: 'list' }, done.map(o => h('div', { class: 'item' }, h('div', { class: 'grow' }, h('div', { class: 't' }, G.players[o.playerId]?.name || '?'), h('div', { class: 's' }, `${clubName(o.sellerId)} to ${clubName(o.buyerId)} · ${fmtMoney(o.fee || 0)}`)), pill(ST[o.status] || o.status, stCls(o.status)))))));
  const hist = (G.market.history || []).filter(t => c && (t.from === c.id || t.to === c.id)).slice(-8).reverse();
  if (hist.length) root.appendChild(h('div', { class: 'card flush' }, h('div', { style: { padding: '12px 12px 4px' } }, h('h3', null, 'Recent deals')), h('div', { class: 'list' }, hist.map(t => h('div', { class: 'item' }, h('div', { class: 'grow' }, h('div', { class: 't' }, t.name || G.players[t.playerId]?.name || '?'), h('div', { class: 's' }, `${t.from != null ? clubName(t.from) : 'Free'} to ${t.to != null ? clubName(t.to) : 'Free'} · ${t.date || ''}`)), h('b', null, t.fee ? fmtMoney(t.fee) : 'Free'))))));
  return root;
}
function counterSheet(o, p, ours) {
  let fee = Math.round(Math.max(o.fee || 0, p.value || 0) * (ours ? 0.95 : 1.25) / 1e5) * 1e5;
  sheet('Counter offer', (b, close, repaint) => {
    b.appendChild(h('p', { class: 'sm mu', style: { marginTop: 0 } }, `${ours ? 'Their price' : 'Their bid'}: ${fmtMoney(ours ? o.counterFee || 0 : o.fee || 0)}. Value ${fmtMoney(p.value || 0)}. ${ours ? 'Push too hard and they may walk away.' : 'Asking too much may make them walk away.'}`));
    b.appendChild(h('div', { class: 'opt' }, h('div', { class: 'lb' }, h('span', null, 'Your price'), h('b', null, fmtMoney(fee)))));
    b.appendChild(chips([[0.85, '85% value'], [1, '100% value'], [1.25, '125%'], [1.5, '150%'], [2, '200%']], null, m => { fee = Math.round((p.value || 0) * m / 1e5) * 1e5; repaint(); }));
    b.appendChild(h('button', { class: 'btn pri block', style: { marginTop: '14px' }, onclick: () => { close(); respond(o, 'counter', fee); } }, 'Send counter'));
  });
}
