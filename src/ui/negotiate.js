// Two-stage transfer negotiation (club fee -> player contract), incoming bids, renewals and DoF delegation.
import { h, rslider, seg, chips, sheet, toast, empty, pill, posBadge, rt, confirmSheet } from './dom.js';
import { dY, back, S, go, club, clubName, userClub, ovrOf, ageOf, rerender, nationName } from './ctx.js';
import { transfers, safe } from './api.js';
import { fmtMoney, clamp } from '../core/util.js';
import { fmtShort } from '../core/date.js';
import { updateChrome } from './actions.js';
import * as C from './compat.js';

const REASON = { window_closed: 'The transfer window is closed.', budget: 'The fee is over your transfer budget.', wage_budget: 'This signing would break your wage budget.', offer_exists: 'You already have an active offer for this player.', squad_full: 'Your squad is full (40 players).', own_player: 'He already plays for you.', on_loan: 'He is on loan and cannot be signed.', unemployed: 'You need a club first.', unavailable: 'Transfers are not available.', error: 'Something went wrong.', not_listed: 'The club will not sell him.' };
export const reasonText = r => REASON[r] || String(r || 'Refused').replace(/_/g, ' ');
const money = v => fmtMoney(Math.round(v || 0));
const niceStep = max => (max >= 150e6 ? 1e6 : max >= 60e6 ? 500e3 : max >= 15e6 ? 250e3 : max >= 4e6 ? 100e3 : 50e3);
const ADDON = { apps: 'Appearances', goals: 'Goals', intlCaps: 'International caps', ucl: 'Champions League qualification', league: 'League title' };
const ADDON_RANGE = { apps: [5, 60, 5], goals: [1, 40, 1], intlCaps: [1, 50, 1], ucl: [1, 1, 1], league: [1, 1, 1] };
const addRange = (t, type) => { const l = t.addOnTypes?.[type]; if (Array.isArray(l) && l.length) { const lo = Math.min(...l), hi = Math.max(...l); return [lo, hi, Math.max(1, Math.round((hi - lo) / 20))]; } return ADDON_RANGE[type] || [1, 50, 1]; };
const ROLES = [['key', 'Key player'], ['first', 'First team'], ['rotation', 'Rotation'], ['backup', 'Backup'], ['prospect', 'Prospect']];

/** Human lines describing a bid. */
export function bidLines(b) {
  if (!b) return [];
  const o = [['Up-front', money(b.fee)]];
  if (b.instalments?.amount > 0) o.push(['Instalments', `${money(b.instalments.amount)} over ${b.instalments.months} mo`]);
  (b.addOns || []).forEach(a => o.push(['Add-on', `${money(a.amount)} ${addonText(a)}`]));
  if (b.sellOn > 0) o.push(['Sell-on', b.sellOn + '%']);
  return o;
}
export const addonText = a => ({ apps: `after ${a.threshold} apps`, goals: `after ${a.threshold} goals`, intlCaps: `after ${a.threshold} caps`, ucl: 'on UCL qualification', league: 'on league title' }[a.type] || a.type);
const bidBox = (title, b, extra) => h('div', null, h('h4', null, title), bidLines(b).map(([k, v]) => h('div', { class: 'ln' }, h('span', { class: 'mu' }, k), h('b', null, v))), h('div', { class: 'ln', style: { borderTop: '1px solid var(--bd)', marginTop: '3px', paddingTop: '3px' } }, h('span', { class: 'mu' }, 'Total'), h('b', null, money(C.bidTotal(b)))), extra || null);

function playerHead(p, extra) {
  const G = S.G;
  return h('div', { class: 'card' }, h('div', { class: 'ph' }, rt(ovrOf(p), true), h('div', { class: 'grow' }, h('div', { class: 'nm' }, p.name),
    h('div', { class: 'sm mu' }, posBadge(p.pos), ` ${ageOf(p)} yrs · ${nationName(p.natId)} · ${p.clubId != null ? clubName(p.clubId) : 'Free agent'}`)), extra || null));
}
const stepBar = n => h('div', { class: 'steps' }, h('div', { class: n >= 1 ? 'on' : '' }), h('div', { class: n >= 2 ? 'on' : '' }));

// ---------------- DoF delegation sheet ----------------
export function delegateSheet(p, after) {
  const G = S.G, c = userClub(); if (!c) return;
  const t = C.bidTerms(G, p);
  const dem = C.contractDemand(G, p, c.id);
  let maxFee = Math.round(t.asking * 1.1 / 1e5) * 1e5, maxWage = Math.round(dem.terms.wage * 1.15 / 500) * 500;
  sheet('Delegate to Director of Football', (b, close) => {
    b.appendChild(h('p', { class: 'sm mu', style: { marginTop: 0 } }, `The DoF negotiates both stages for ${p.name} over the coming days and reports back in your inbox. He will not go above these limits. You can still step in any time.`));
    const f = rslider({ label: 'Max transfer fee', min: 0, max: t.maxFee, step: niceStep(t.maxFee), value: clamp(maxFee, 0, t.maxFee), fmt: money, onInput: v => { maxFee = v; } });
    const w = rslider({ label: 'Max weekly wage', min: 0, max: Math.max(5000, Math.round(dem.terms.wage * 3)), step: 500, value: clamp(maxWage, 0, Math.round(dem.terms.wage * 3)), fmt: v => money(v) + '/wk', onInput: v => { maxWage = v; } });
    b.append(f.el, w.el);
    b.appendChild(h('div', { class: 'row', style: { marginTop: '10px' } }, h('button', { class: 'btn grow', onclick: close }, 'Cancel'),
      h('button', { class: 'btn pri grow', id: 'btn-delegate-go', onclick: () => {
        const r = C.delegateTransfer(G, p, { maxFee, maxWage });
        if (r && r.ok !== false) { toast(`${p.name}: Director of Football is on it`); close(); after ? after() : rerender(); } else toast(reasonText(r?.reason), 3000);
      } }, 'Delegate')));
  });
}

// ---------------- Stage 1: club fee ----------------
const neg = { pid: null, bid: null, reviseOf: null, counterFor: null };
/** Start (or resume) a stage-1 negotiation UI. opts: {reviseOf, counterFor (incoming offer id), bid} */
export function openBid(pid, opts = {}) { neg.pid = +pid; neg.reviseOf = opts.reviseOf ?? null; neg.counterFor = opts.counterFor ?? null; neg.bid = opts.bid ? C.cloneBid(opts.bid) : null; go('/bid/' + pid); }

export function bidScreen(pid) {
  const G = S.G, c = userClub(), p = G.players[pid];
  if (!p) return empty('Player not found');
  if (!c) return empty('You need a club to make bids.');
  if (neg.pid !== +pid) { neg.pid = +pid; neg.bid = null; neg.reviseOf = null; neg.counterFor = null; }
  const t = C.bidTerms(G, p);
  const incoming = neg.counterFor != null;
  if (!neg.bid) neg.bid = C.cloneBid(t.suggested);
  const bid = neg.bid; bid.instalments ||= { amount: 0, months: 12 }; bid.addOns ||= []; bid.sellOn ||= 0;
  const max = t.maxFee, step = niceStep(max);
  const root = h('div', { class: 'nego', id: 'bid-screen' });
  root.appendChild(stepBar(1));
  root.appendChild(h('div', { class: 'sec' }, h('span', null, (incoming ? 'Counter-bid' : neg.reviseOf ? 'Revise bid' : 'Transfer bid') + ' · step 1 of 2 (club fee)'), null));
  root.appendChild(playerHead(p, h('div', { class: 'r xs' }, h('div', { class: 'mu' }, 'Value'), h('b', null, money(t.value)), h('div', { class: 'mu', style: { marginTop: '3px' } }, 'Asking ~'), h('b', null, money(t.asking)))));
  const panel = h('div', { class: 'card' });
  const total = h('b', { id: 'bid-total' }, money(C.bidTotal(bid)));
  const budgetNote = h('div', { class: 'hint', id: 'bid-budget' });
  const upd = () => { total.textContent = money(C.bidTotal(bid)); const over = bid.fee + (bid.instalments.amount || 0) > c.transferBudget; budgetNote.textContent = `Transfer budget ${money(c.transferBudget)}${over ? ': fee plus instalments are over budget' : ''}`; budgetNote.className = 'hint' + (over ? ' red' : ''); };
  const fee = rslider({ label: 'Up-front fee', min: 0, max, step, value: clamp(Math.round(bid.fee / step) * step, 0, max), fmt: money, onInput: v => { bid.fee = v; upd(); } });
  fee.el.id = 'sl-fee';
  const inst = rslider({ label: 'Instalments (amount)', min: 0, max, step, value: clamp(Math.round(bid.instalments.amount / step) * step, 0, max), fmt: money, onInput: v => { bid.instalments.amount = v; upd(); } });
  inst.el.id = 'sl-inst';
  const months = rslider({ label: 'Paid over', min: 3, max: t.monthsMax, step: 3, value: clamp(bid.instalments.months || 12, 3, t.monthsMax), fmt: v => v + ' months', onInput: v => { bid.instalments.months = v; } });
  const sell = rslider({ label: 'Sell-on clause', min: 0, max: t.sellOnMax, step: 1, value: clamp(bid.sellOn || 0, 0, t.sellOnMax), fmt: v => v + '%', onInput: v => { bid.sellOn = v; } });
  sell.el.id = 'sl-sellon';
  panel.append(fee.el, inst.el, months.el, sell.el);
  const addBox = h('div', { id: 'addons' });
  const paintAdd = () => {
    addBox.textContent = '';
    bid.addOns.forEach((a, i) => {
      const [lo, hi, st] = addRange(t, a.type);
      const box = h('div', { class: 'add', 'data-addon': i }, h('div', { class: 'row sp' }, h('b', { class: 'tx2' }, ADDON[a.type] || a.type), h('button', { class: 'lnk dn', onclick: () => { bid.addOns.splice(i, 1); paintAdd(); upd(); } }, 'Remove')));
      if (hi > lo) box.appendChild(rslider({ label: 'Threshold', min: lo, max: hi, step: st, value: clamp(a.threshold || lo, lo, hi), fmt: v => String(v), onInput: v => { a.threshold = v; } }).el);
      box.appendChild(rslider({ label: 'Add-on payment', min: 0, max: Math.round(max / 2), step, value: clamp(Math.round((a.amount || 0) / step) * step, 0, Math.round(max / 2)), fmt: money, onInput: v => { a.amount = v; upd(); } }).el);
      addBox.appendChild(box);
    });
    addBox.appendChild(h('div', { class: 'row', style: { flexWrap: 'wrap', gap: '4px', marginTop: '4px' } }, h('span', { class: 'xs mu' }, 'Add add-on:'),
      Object.entries(ADDON).map(([k, l]) => h('button', { class: 'chip', 'data-add': k, onclick: () => { const [lo, hi, st] = addRange(t, k); bid.addOns.push({ type: k, threshold: Math.round((lo + hi) / 2 / st) * st || lo, amount: Math.round(max / 20 / step) * step }); void st; paintAdd(); upd(); } }, '+ ' + l))));
  };
  paintAdd();
  panel.appendChild(h('div', { class: 'lbl', style: { marginTop: '10px' } }, h('span', null, 'Add-ons (paid when the player hits targets)')));
  panel.appendChild(addBox);
  root.appendChild(panel);
  root.appendChild(h('div', { class: 'card' }, h('div', { class: 'row sp' }, h('span', { class: 'mu' }, 'Total package value'), total), budgetNote,
    h('div', { class: 'hint' }, 'The club values cash now at 100%, instalments at about 90%, add-ons by likelihood. Key players and long contracts raise the bar.')));
  upd();
  const submit = () => {
    if (incoming) {
      const r = safe(transfers.respondToOffer, [G, neg.counterFor, 'counter', neg.bid.fee != null && S.G.market.offers.find(o => o.id === neg.counterFor)?.bid ? neg.bid : C.bidTotal(neg.bid)], null);
      if (!r || r.ok === false) { toast(reasonText(r?.reason), 3000); return; }
      toast('Counter-offer sent'); const id = neg.counterFor; neg.bid = null; neg.counterFor = null; updateChrome(); go('/incoming/' + id); return;
    }
    const r = neg.reviseOf != null ? C.reviseBid(G, neg.reviseOf, bid) : C.startBid(G, p, bid);
    if (!r || r.ok === false) { toast(reasonText(r?.reason), 3200); return; }
    const wasRevise = neg.reviseOf != null; const id = neg.reviseOf ?? r.offerId; neg.bid = null; neg.reviseOf = null; updateChrome();
    toast(wasRevise ? 'Revised bid sent' : 'Bid submitted: the club replies tomorrow'); go('/offer/' + id);
  };
  root.appendChild(h('div', { class: 'actbar' },
    !incoming ? h('button', { class: 'btn', id: 'btn-delegate', onclick: () => delegateSheet(p) }, 'Delegate to DoF') : null,
    h('button', { class: 'btn pri', id: 'btn-submit-bid', onclick: submit }, incoming ? 'Send counter' : neg.reviseOf ? 'Send revised bid' : 'Submit bid')));
  return root;
}

// ---------------- offer status (club response) ----------------
const STATUS_TEXT = { pending_club: 'Awaiting the club\'s response (they reply next day).', club_accepted: 'The club accepted your fee. Now agree personal terms with the player.', club_counter: 'The club made a counter-offer.', rejected_club: 'The club rejected your bid.', pending_player: 'The player is considering the contract.', player_counter: 'The player wants better terms.', rejected_player: 'The player turned the move down.', completed: 'Deal completed.', withdrawn: 'You withdrew from the deal.', expired: 'The offer expired.', failed: 'The deal fell through.' };
export function offerScreen(id) {
  const G = S.G, o = C.getOffer(G, id); if (!o) return empty('Offer not found');
  const p = G.players[o.playerId]; if (!p) return empty('Player not found');
  const root = h('div', { class: 'nego', id: 'offer-screen', 'data-status': o.st });
  root.appendChild(h('div', { class: 'sec' }, h('span', null, 'Transfer negotiation'), pill(o.st.replace(/_/g, ' '), /rejected|failed|withdrawn|expired/.test(o.st) ? 'r' : o.st === 'completed' ? 'g' : 'o')));
  root.appendChild(playerHead(p));
  root.appendChild(h('div', { class: 'warn ' + (/rejected|failed/.test(o.st) ? 'err' : o.st === 'completed' ? 'ok' : '') }, STATUS_TEXT[o.st] || o.st, o.respondOn && o.st === 'pending_club' ? ` Reply by ${fmtShort(o.respondOn)}.` : ''));
  const acts = [];
  if (o.st === 'club_counter' && o.counterBid) {
    root.appendChild(h('div', { class: 'card' }, h('div', { class: 'cmp' }, bidBox('Your bid', o.bid), bidBox('Their counter', o.counterBid))));
    acts.push(h('button', { class: 'btn pri', id: 'btn-accept-counter', onclick: () => { const r = C.acceptCounter(G, o.id); if (r && r.ok !== false) { toast('Fee agreed'); updateChrome(); go('/offer/' + o.id); } else toast(reasonText(r?.reason), 3000); } }, 'Accept counter'));
    acts.push(h('button', { class: 'btn', id: 'btn-revise', onclick: () => openBid(p.id, { reviseOf: o.id, bid: o.counterBid }) }, 'Revise'));
    acts.push(h('button', { class: 'btn', id: 'btn-offer-delegate', onclick: () => delegateSheet(p) }, 'Delegate to DoF'));
    acts.push(h('button', { class: 'btn dn', id: 'btn-walk', onclick: () => { C.walkAway(G, o.id); toast('You walked away'); updateChrome(); go('/transfers/offers'); } }, 'Walk away'));
  } else {
    root.appendChild(h('div', { class: 'card' }, bidBox('Your bid', o.bid)));
    if (o.stage2 || o.st === 'club_accepted') acts.push(h('button', { class: 'btn pri', id: 'btn-contract', onclick: () => go('/contract/' + o.id) }, 'Negotiate contract'));
    if (['pending_club', 'club_accepted', 'pending_player', 'player_counter'].includes(o.st)) { acts.push(h('button', { class: 'btn', onclick: () => delegateSheet(p) }, 'Delegate to DoF')); acts.push(h('button', { class: 'btn dn', onclick: () => confirmSheet('Withdraw?', 'You pull out of this deal.', 'Withdraw', () => { C.walkAway(G, o.id); updateChrome(); go('/transfers/offers'); }, true) }, 'Walk away')); }
  }
  if (acts.length) root.appendChild(h('div', { class: 'actbar' }, acts));
  root.appendChild(h('div', { class: 'acts' }, h('button', { class: 'lnk', onclick: () => go('/player/' + p.id) }, 'Player profile'), h('button', { class: 'lnk', onclick: () => go('/transfers/offers') }, 'All offers')));
  return root;
}

// ---------------- Stage 2 / renewal: contract ----------------
const ct = { key: null, terms: null, rounds: 0, counter: null, msg: null };
export function contractScreen(id, mode) {
  const G = S.G, c = userClub();
  let offer = null, p, dem, clubId;
  if (mode === 'renew') { p = G.players[id]; if (!p) return empty('Player not found'); clubId = p.clubId; dem = C.renewalDemand(G, p); if (!dem) return empty('Contract talks are not available.'); }
  else { offer = C.getOffer(G, id); if (!offer) return empty('Offer not found'); p = G.players[offer.playerId]; if (!p) return empty('Player not found'); clubId = G.userClubId; dem = C.contractDemand(G, p, clubId); }
  const key = mode + ':' + id;
  if (ct.key !== key) { ct.key = key; ct.terms = { ...dem.terms }; ct.rounds = 0; ct.counter = null; ct.msg = null; }
  const T = ct.terms, D = dem.terms, L = dem.limits || {};
  const root = h('div', { class: 'nego', id: 'contract-screen' });
  if (mode === 'offer') root.appendChild(stepBar(2));
  root.appendChild(h('div', { class: 'sec' }, h('span', null, mode === 'renew' ? 'Contract renewal' : 'Contract · step 2 of 2 (player terms)'), null));
  root.appendChild(playerHead(p, h('div', { class: 'r xs' }, h('div', { class: 'mu' }, 'Now'), h('b', null, p.contract ? money(p.contract.wage) + '/wk' : '-'), h('div', { class: 'mu' }, p.contract ? 'to ' + p.contract.until.slice(0, 4) : ''))));
  if (mode === 'offer') root.appendChild(h('div', { class: 'card' }, h('div', { class: 'row sp sm' }, h('span', { class: 'mu' }, 'Agreed fee'), h('b', null, money(C.bidTotal(offer.bid)))), h('div', { class: 'row sp sm' }, h('span', { class: 'mu' }, 'Wage budget room'), h('b', null, money(c.wageBudget - c.playerIds.reduce((s, i) => s + (G.players[i]?.contract?.wage || 0), 0)) + '/wk'))));
  if (dem.willing === false) root.appendChild(h('div', { class: 'warn err' }, 'He is reluctant to negotiate: ' + String(dem.reason || 'unwilling').replace(/_/g, ' ') + '.'));
  const wmax = Math.max(5000, Math.round(D.wage * 3 / 500) * 500);
  const lim = (k, d) => C.limitOf(L, k, d);
  const wl = lim('wage', { min: 0, max: wmax, step: 500 });
  const fields = h('div', { class: 'card', id: 'contract-fields' });
  const refs = {};
  const add = (k, label, dflt, fmt, extra = {}) => { const l = lim(k, dflt); const dv = D[k] ?? 0; refs[k] = rslider({ label, min: l.min ?? 0, max: Math.max(l.max ?? dflt.max, dv), step: l.step ?? dflt.step, value: clamp(T[k] ?? 0, l.min ?? 0, Math.max(l.max ?? dflt.max, dv)), fmt, demand: dv != null && dv > 0 || k === 'years' ? dv : null, onInput: v => { T[k] = v; } }); refs[k].el.id = 'sl-' + k; fields.appendChild(refs[k].el); };
  add('wage', 'Weekly wage', wl, v => money(v) + '/wk');
  add('years', 'Contract length', { min: 1, max: 5, step: 1 }, v => v + (v === 1 ? ' year' : ' years'));
  const wk = D.wage || 10000;
  add('signingFee', 'Signing-on fee', { min: 0, max: Math.round(wk * 40 / 5000) * 5000, step: 5000 }, money);
  add('loyaltyBonus', 'Loyalty bonus (yearly)', { min: 0, max: Math.round(wk * 20 / 5000) * 5000, step: 5000 }, money);
  add('appearanceFee', 'Appearance fee', { min: 0, max: Math.round(wk * 1 / 500) * 500, step: 500 }, money);
  add('goalBonus', 'Goal bonus', { min: 0, max: Math.round(wk * 1.5 / 500) * 500, step: 500 }, money);
  if (['GK', 'CB', 'LB', 'RB', 'LWB', 'RWB'].includes(p.pos)) add('cleanSheetBonus', 'Clean sheet bonus', { min: 0, max: Math.round(wk * 1 / 500) * 500, step: 500 }, money);
  // release clause
  const rcMax = Math.max(5e6, Math.round((p.value || 1e7) * 6 / 1e6) * 1e6);
  const rcOn = T.releaseClause != null;
  const rcBox = h('div', { class: 'opt' });
  const paintRc = () => { rcBox.textContent = ''; rcBox.appendChild(h('div', { class: 'tgl', style: { minHeight: '28px', border: 0 }, id: 'tgl-rc', onclick: () => { T.releaseClause = T.releaseClause == null ? Math.round((p.value || 1e7) * 2.5 / 1e6) * 1e6 : null; paintRc(); } }, h('span', null, 'Release clause'), h('div', { class: 'sw' + (T.releaseClause != null ? ' on' : '') })));
    if (T.releaseClause != null) { const rl = lim('releaseClause', { min: 1e6, max: rcMax, step: 1e6 }); const r = rslider({ label: 'Clause amount', min: rl.min, max: Math.max(rl.max, T.releaseClause), step: rl.step || 1e6, value: Math.max(rl.min, T.releaseClause), fmt: money, onInput: v => { T.releaseClause = v; } }); r.el.id = 'sl-rc'; rcBox.appendChild(r.el); } };
  paintRc(); fields.appendChild(rcBox);
  add('agentFee', 'Agent fee (paid by you)', { min: 0, max: Math.round(wk * 30 / 5000) * 5000, step: 5000 }, money);
  fields.appendChild(h('div', { class: 'opt' }, h('div', { class: 'lb' }, h('span', null, 'Squad role promised'), h('span', { class: 'xs mu' }, 'he wants: ' + (ROLES.find(r => r[0] === D.role)?.[1] || '-'))),
    chips(ROLES, T.role, v => { T.role = v; ct.counter && 0; reRole(v); })));
  function reRole(v) { fields.querySelectorAll('.chips .chip').forEach((ch, i) => ch.classList.toggle('on', ROLES[i][0] === v)); }
  root.appendChild(fields);
  // counter / result
  if (ct.counter) {
    const cn = ct.counter;
    const rows = [['wage', 'Wage', v => money(v) + '/wk'], ['years', 'Years', v => v], ['signingFee', 'Signing fee', money], ['loyaltyBonus', 'Loyalty', money], ['appearanceFee', 'Appearance', money], ['goalBonus', 'Goal bonus', money], ['cleanSheetBonus', 'Clean sheet', money], ['releaseClause', 'Release clause', v => (v == null ? 'none' : money(v))], ['agentFee', 'Agent fee', money], ['role', 'Role', v => ROLES.find(r => r[0] === v)?.[1] || v]];
    root.appendChild(h('div', { class: 'card', id: 'counter-box' }, h('div', { class: 'cmp' }, h('div', null, h('h4', null, 'Your offer'), rows.map(([k, l, f]) => h('div', { class: 'ln' }, h('span', { class: 'mu' }, l), h('b', null, f(T[k] ?? (k === 'releaseClause' ? null : 0)))))), h('div', null, h('h4', null, 'His counter'), rows.map(([k, l, f]) => h('div', { class: 'ln' }, h('span', { class: 'mu' }, l), h('b', { class: cn[k] !== T[k] ? 'pur' : '' }, f(cn[k] ?? (k === 'releaseClause' ? null : 0)))))))));
  }
  if (ct.msg) root.appendChild(h('div', { class: 'warn ' + (ct.msg.cls || ''), id: 'contract-msg' }, ct.msg.text));
  const finish = () => { ct.key = null; updateChrome(); };
  const propose = terms => {
    const r = mode === 'renew' ? C.offerRenewal(G, p, terms) : C.proposeContract(G, offer, terms);
    ct.rounds++;
    if (r.status === 'completed') { toast(mode === 'renew' ? `${p.name} signed until ${dY(p.contract?.until)}` : `${p.name} signs!`, 3000); finish(); go(mode === 'renew' ? '/player/' + p.id : '/squad'); return; }
    if (r.status === 'player_counter' && r.counter) { ct.counter = { ...T, ...r.counter }; ct.msg = { text: `He made a counter-offer (round ${ct.rounds} of 3). ${reasonText(r.reason)}`.replace('Refused', '') }; }
    else if (r.status === 'rejected_player') { ct.counter = null; ct.msg = { cls: 'err', text: reasonText(r.reason || 'He rejected the terms') + ' Talks are over for now.' }; }
    else { ct.counter = null; ct.msg = { text: r.reason ? reasonText(r.reason) : 'Proposal sent. Awaiting his answer.' }; }
    rerender();
  };
  const acts = [];
  if (ct.counter) acts.push(h('button', { class: 'btn pri', id: 'btn-accept-terms', onclick: () => { Object.assign(T, ct.counter); propose({ ...T }); } }, 'Accept his counter'));
  acts.push(h('button', { class: ct.counter ? 'btn' : 'btn pri', id: 'btn-propose', onclick: () => { ct.counter = null; propose({ ...T }); } }, ct.counter ? 'Propose again' : 'Propose contract'));
  acts.push(h('button', { class: 'btn dn', onclick: () => { finish(); back(mode === 'renew' ? '/squad' : '/transfers'); } }, mode === 'renew' ? 'Cancel' : 'Back'));
  root.appendChild(h('div', { class: 'actbar' }, acts));
  return root;
}

// ---------------- incoming bid ----------------
export function incomingScreen(id) {
  const G = S.G, o = C.getOffer(G, id); if (!o) return empty('Offer not found');
  const p = G.players[o.playerId]; if (!p) return empty('Player not found');
  const root = h('div', { class: 'nego', id: 'incoming-screen' });
  root.appendChild(h('div', { class: 'sec' }, h('span', null, 'Bid for your player'), pill((o.st || '').replace(/_/g, ' '), o.st === 'pending_user' ? 'o' : /rejected|failed|expired|withdrawn/.test(o.st) ? 'r' : o.st === 'completed' ? 'g' : '')));
  root.appendChild(playerHead(p, h('div', { class: 'r xs' }, h('div', { class: 'mu' }, 'Value'), h('b', null, money(p.value || 0)))));
  root.appendChild(h('div', { class: 'card' }, h('div', { class: 'row sp sm', style: { marginBottom: '6px' } }, h('span', { class: 'mu' }, 'Bidder'), h('b', null, clubName(o.buyerId))), bidBox('Their bid', o.bid), h('div', { class: 'hint' }, `That is ${(C.bidTotal(o.bid) / Math.max(1, p.value || 1)).toFixed(2)}x his value.`)));
  if (o.st === 'pending_user') {
    const resp = (a, ok) => { const r = safe(transfers.respondToOffer, [G, o.id, a], null); updateChrome(); if (!r || r.ok === false) toast(reasonText(r?.reason), 3000); else toast(ok); go('/transfers/offers'); };
    root.appendChild(h('div', { class: 'actbar' },
      h('button', { class: 'btn pri', id: 'btn-in-accept', onclick: () => confirmSheet('Sell ' + p.name + '?', `Accept ${money(C.bidTotal(o.bid))} from ${clubName(o.buyerId)}. The deal is binding.`, 'Accept bid', () => resp('accept', 'Deal agreed')) }, 'Accept'),
      h('button', { class: 'btn', id: 'btn-in-counter', onclick: () => openBid(p.id, { counterFor: o.id, bid: C.cloneBid({ ...o.bid, fee: Math.round(Math.max(o.bid.fee, (p.value || 0) * 1.25) / 1e5) * 1e5 }) }) }, 'Counter'),
      h('button', { class: 'btn dn', id: 'btn-in-reject', onclick: () => resp('reject', 'Bid rejected') }, 'Reject')));
  }
  return root;
}
