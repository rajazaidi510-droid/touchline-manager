// Transfers: search, shortlist, offers, window status.
import { h, card, pill, rt, empty, pageTitle, seg, chips, sheet, toast, bar, posBadge, crest } from './dom.js';
import { icon } from './icons.js';
import * as C from './compat.js';
import { bidLines } from './negotiate.js';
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
const money = v => fmtMoney(Math.round(v || 0));
const wageUsed = c => c.playerIds.reduce((s, id) => s + (S.G.players[id]?.contract?.wage || 0), 0);

export function transfersScreen(tab) {
  const G = S.G, c = userClub();
  if (tab) ts.tab = tab;
  const w = windowStatus();
  const root = h('div', null);
  root.appendChild(h('div', { class: 'card' }, h('div', { class: 'row sp' }, h('span', { class: 'pill ' + (w.open ? 'g' : 'r') }, w.open ? `Window open · ${w.left} days left` : `Window closed · opens in ${w.left} days`),
    c ? h('span', { class: 'sm mu' }, `Budget ${fmtMoney(c.transferBudget)}`) : null),
    c ? h('div', { class: 'row sp sm', style: { marginTop: '6px' } }, h('span', { class: 'mu' }, 'Wages'), h('span', null, `${fmtMoney(wageUsed(c))} / ${fmtMoney(c.wageBudget)} per week`)) : null,
    c ? bar(wageUsed(c), c.wageBudget, wageUsed(c) > c.wageBudget ? 'd' : '') : null));
  if (!c) { root.appendChild(h('div', { class: 'warn' }, 'You need a club to make transfers. You can still browse players.')); }
  const pend = (G.market.offers || []).filter(o => o && !['completed', 'rejected_club', 'rejected_player', 'withdrawn', 'expired', 'failed'].includes(o.status)).length;
  root.appendChild(h('div', { class: 'pad', style: { marginTop: '8px' } }, seg([['search', 'Search'], ['shortlist', 'Shortlist'], ['offers', 'Offers' + (pend ? ` (${pend})` : '')]], ts.tab, v => { ts.tab = v; go('/transfers/' + v); })));
  const body = h('div', { style: { marginTop: '4px' } });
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
    h('div', { class: 'row pad', style: { marginTop: '4px' } }, h('div', { class: 'grow' }, inp), h('button', { class: 'btn pri', id: 'btn-search', onclick: () => { f.text = inp.value; runSearch(); rerender(); } }, 'Go'), h('button', { class: 'btn', id: 'btn-filters', onclick: () => filterSheet() }, 'Filters')),
    h('div', { class: 'scrollx' }, chips([['', 'All'], ['GK', 'GK'], ['DEF', 'DEF'], ['MID', 'MID'], ['ATT', 'ATT']], f.group, v => { f.group = v; f.pos = ''; runSearch(); rerender(); }), h('span', { style: { width: '6px', flex: 'none' } }), ...[['freeAgents', 'Free agents'], ['expiring', 'Expiring'], ['listed', 'Listed']].map(([k, l]) => h('button', { class: 'chip' + (f[k] ? ' on' : ''), 'data-quick': k, onclick: () => { f[k] = !f[k]; runSearch(); rerender(); } }, l))),
    h('div', { class: 'row sp sm pad' }, h('span', { class: 'mu' }, `${ts.results.total.toLocaleString('en-GB')} players`),
      h('span', { class: 'row' }, h('span', { class: 'mu' }, 'Sort'), chips([['ovr', 'OVR'], ['value', 'Value'], ['age', 'Age'], ['pot', 'Pot']], ts.sort, v => { ts.sort = v; runSearch(); rerender(); }))));
  const slice = ts.results.ids.map(id => G.players[id]).filter(Boolean);
  const pages = ts.results.pages;
  root.appendChild(h('div', { class: 'card flush list', id: 'search-results' }, slice.length ? slice.map(p => playerRow(p)) : empty('No players match')));
  root.appendChild(h('div', { class: 'pager' }, h('button', { class: 'btn sm', disabled: ts.page === 0, onclick: () => { runSearch(ts.page - 1); rerender(); } }, 'Prev'), h('span', { class: 'sm mu' }, `Page ${ts.page + 1} / ${pages}`), h('button', { class: 'btn sm', disabled: ts.page >= pages - 1, onclick: () => { runSearch(ts.page + 1); rerender(); } }, 'Next')));
  return root;
}
export function playerRow(p, extra) {
  return h('div', { class: 'item chev', 'data-pid': p.id, onclick: () => go('/player/' + p.id) },
    posBadge(p.pos),
    h('div', { class: 'grow' }, h('div', { class: 't ell' }, p.name), h('div', { class: 's ell' }, `${ageOf(p)}y · ${p.clubId != null ? clubName(p.clubId) : 'Free agent'} · ${fmtMoney(p.value || 0)}${p.contract ? ' · ' + p.contract.until.slice(0, 4) : ''}`)),
    rt(ovrOf(p)), extra || starBtn(p));
}
/** Shortlist star toggle for a player row. */
export function starBtn(p) {
  const G = S.G, on = G.market.shortlist.includes(p.id);
  return h('button', { class: 'star' + (on ? ' on' : ''), 'data-star': p.id, 'aria-label': on ? 'Remove from shortlist' : 'Add to shortlist', onclick: e => {
    e.stopPropagation();
    if (safe(transfers.toggleShortlist, [G, p.id], undefined) === undefined) { if (on) G.market.shortlist = G.market.shortlist.filter(x => x !== p.id); else G.market.shortlist.push(p.id); }
    const now = G.market.shortlist.includes(p.id); e.currentTarget.classList.toggle('on', now); e.currentTarget.replaceChildren(icon(now ? 'starFill' : 'star', 19)); toast(now ? 'Shortlisted' : 'Removed from shortlist', 1200);
  } }, icon(on ? 'starFill' : 'star', 19));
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
  return h('div', { class: 'card flush list' }, ps.length ? ps.map(p => playerRow(p)) : empty('Your shortlist is empty', 'Tap the star next to a player to follow him here.', null, null, 'star'));
}

// ---------- offers ----------
const ST = { pending_club: 'Awaiting club', club_counter: 'Club counter', club_accepted: 'Fee agreed: contract', pending_player: 'Player considering', player_counter: 'Player wants more', pending_user: 'Needs your decision', pending_ai: 'Awaiting their reply', completed: 'Completed', rejected_club: 'Rejected', rejected_player: 'Player refused', withdrawn: 'Withdrawn', expired: 'Expired', failed: 'Failed' };
const stCls = st => (st === 'completed' ? 'g' : /rejected|failed|expired|withdrawn/.test(st) ? 'r' : 'o');
function offersView() {
  const G = S.G, c = userClub();
  const all = C.offerList(G);
  const act = o => o.active !== false;
  const incoming = all.filter(o => (o.direction === 'in') && act(o)), outgoing = all.filter(o => o.direction !== 'in' && act(o));
  const done = all.filter(o => !act(o)).slice(-6).reverse();
  const root = h('div', null);
  const line = o => { const b = C.bidTotal(o.bid); const parts = bidLines(o.bid).slice(1).map(x => x[1]); return `${money(o.bid.fee)} up-front${parts.length ? ' + ' + parts.join(' + ') : ''}`; void b; };
  root.appendChild(h('div', { class: 'card flush' }, h('h3', null, 'Bids for your players'),
    incoming.length ? h('div', { class: 'list', id: 'incoming-list' }, incoming.map(o => { const p = G.players[o.playerId]; if (!p) return null;
      return h('div', { class: 'item', 'data-offer': o.id, style: { flexWrap: 'wrap' } },
        h('div', { class: 'grow', onclick: () => go('/incoming/' + o.id) }, h('div', { class: 't' }, p.name), h('div', { class: 's' }, `${clubName(o.buyerId)} · ${line(o)} · value ${money(p.value || 0)}`)), pill(ST[o.status] || o.status, stCls(o.status)),
        o.status === 'pending_user' ? h('div', { class: 'row', style: { width: '100%', minHeight: '24px', gap: '14px' } },
          h('button', { class: 'lnk', onclick: () => go('/incoming/' + o.id) }, 'Review: accept / counter / reject')) : null); })) : empty('No bids right now', 'Offers from other clubs for your players land here.', null, null, 'swap')));
  root.appendChild(h('div', { class: 'card flush' }, h('h3', null, 'Your offers'),
    outgoing.length ? h('div', { class: 'list', id: 'outgoing-list' }, outgoing.map(o => { const p = G.players[o.playerId]; if (!p) return null;
      const need = ['club_counter', 'club_accepted', 'player_counter'].includes(o.st);
      return h('div', { class: 'item chev', 'data-offer': o.id, onclick: () => go('/offer/' + o.id) }, h('div', { class: 'grow' }, h('div', { class: 't' }, p.name), h('div', { class: 's' }, `${clubName(p.clubId)} · ${line(o)}${o.respondOn && o.st === 'pending_club' ? ' · reply ' + fmtShort(o.respondOn) : ''}`)),
        pill(ST[o.st] || o.st, stCls(o.st))); })) : empty('You have no active offers', 'Find a target in the market and make an offer.', null, null, 'swap')));
  if (done.length) root.appendChild(h('div', { class: 'card flush' }, h('h3', null, 'Closed offers'), h('div', { class: 'list' }, done.map(o => h('div', { class: 'item' }, h('div', { class: 'grow' }, h('div', { class: 't' }, G.players[o.playerId]?.name || '?'), h('div', { class: 's' }, `${clubName(o.sellerId)} to ${clubName(o.buyerId)} · ${money(C.bidTotal(o.bid))}`)), pill(ST[o.st] || o.st, stCls(o.st)))))));
  const hist = (G.market.history || []).filter(t => c && (t.from === c.id || t.to === c.id)).slice(-8).reverse();
  if (hist.length) root.appendChild(h('div', { class: 'card flush' }, h('h3', null, 'Recent deals'), h('div', { class: 'list' }, hist.map(t => h('div', { class: 'item' }, h('div', { class: 'grow' }, h('div', { class: 't' }, t.name || G.players[t.playerId]?.name || '?'), h('div', { class: 's' }, `${t.from != null ? clubName(t.from) : 'Free'} to ${t.to != null ? clubName(t.to) : 'Free'} · ${t.date || ''}`)), h('b', null, t.fee ? fmtMoney(t.fee) : 'Free'))))));
  return root;
}
