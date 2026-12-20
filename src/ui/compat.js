// Adapters for the round-2 engine APIs (two-stage transfers, contracts, training, calendar skipping).
// Each wrapper calls the real engine function when present and degrades to a legacy/local fallback otherwise.
import { S } from './ctx.js';
import { transfers, contracts, valuation, safe, game, tactics, training, aiTactics } from './api.js';
import { ageOf } from './ctx.js';
import { fmt as fmtDate, addDays } from '../core/date.js';
import { R } from '../core/rng.js';

export const fn = (mod, name) => (mod && typeof mod[name] === 'function' ? mod[name] : null);
export const caps = () => ({
  bid: !!fn(transfers, 'startTransferBid'), terms: !!fn(transfers, 'bidTerms'), contract: !!fn(transfers, 'proposeContract'), delegate: !!fn(transfers, 'delegateTransfer'),
  training: !!(training && fn(training, 'setTraining')), skip: !!fn(game, 'skipTo'), holiday: !!fn(game, 'holiday'), slotFromXY: !!fn(tactics, 'slotFromXY'), custom: !!fn(tactics, 'customFromFormation'),
});

export const blankBid = fee => ({ fee: Math.round(fee || 0), instalments: { amount: 0, months: 12 }, addOns: [], sellOn: 0 });
export const bidTotal = b => (b ? Math.round((b.fee || 0) + (b.instalments?.amount || 0) + (b.addOns || []).reduce((s, a) => s + (a.amount || 0), 0)) : 0);
export const cloneBid = b => JSON.parse(JSON.stringify(b));

/** Stage-1 limits and a suggested bid. */
export function bidTerms(G, p) {
  const r = fn(transfers, 'bidTerms') ? safe(transfers.bidTerms, [G, p.id], null) : null;
  const ask = r?.asking ?? safe(valuation.askingPrice, [G, p], null) ?? Math.round((p.value || 1e6) * 1.15);
  return { value: r?.value ?? p.value ?? ask, asking: ask, maxFee: r?.maxFee ?? Math.max(1e6, Math.round(ask * 3)), suggested: r?.suggested ? cloneBid(r.suggested) : blankBid(ask), real: !!r };
}
/** Submit a stage-1 bid. */
export function startBid(G, p, bid) {
  if (fn(transfers, 'startTransferBid')) { const r = safe(transfers.startTransferBid, [G, p.id, bid], null); return r || { ok: false, reason: 'error' }; }
  const r = safe(transfers.makeOffer, [G, { playerId: p.id, toClubId: G.userClubId, fee: bidTotal(bid), type: bid.loan ? 'loan' : 'transfer', wage: null, years: null }], null);
  return r || { ok: false, reason: 'unavailable' };
}
export function reviseBid(G, offerId, bid) {
  if (fn(transfers, 'reviseBid')) return safe(transfers.reviseBid, [G, offerId, bid], null) || { ok: false, reason: 'error' };
  return safe(transfers.respondToOffer, [G, offerId, 'counter', bidTotal(bid)], null) || { ok: false, reason: 'unavailable' };
}
export function acceptCounter(G, offerId) {
  if (fn(transfers, 'acceptCounter')) return safe(transfers.acceptCounter, [G, offerId], null) || { ok: false, reason: 'error' };
  return safe(transfers.respondToOffer, [G, offerId, 'accept'], null) || { ok: false, reason: 'unavailable' };
}
export function walkAway(G, offerId) { return safe(transfers.respondToOffer, [G, offerId, 'reject'], null); }

/** Normalised view of an offer (new engine or legacy shape). */
export function normOffer(o) {
  const G = S.G; const n = { ...o };
  n.bid = o.bid || { fee: o.fee || 0, instalments: { amount: 0, months: 0 }, addOns: [], sellOn: 0 };
  n.counterBid = o.counterBid || (o.counterFee ? { fee: o.counterFee, instalments: { amount: 0, months: 0 }, addOns: [], sellOn: 0 } : null);
  let st = o.status;
  if (st === 'pending_player' || st === 'player_counter') st = st === 'player_counter' && o.playerCounter === undefined && !o.counterTerms ? 'player_counter' : st;
  n.st = st;
  n.stage2 = ['club_accepted', 'pending_player', 'player_counter'].includes(st);
  n.mine = o.direction !== 'in' && o.direction !== 'sell' ? true : false;
  return n;
}
export const offerList = G => {
  const raw = safe(transfers.listOffers, [G], null) || (G.market.offers || []).map(o => ({ ...o, active: !['completed', 'rejected_club', 'rejected_player', 'withdrawn', 'expired', 'failed'].includes(o.status) }));
  return raw.map(normOffer);
};
export const getOffer = (G, id) => offerList(G).find(o => String(o.id) === String(id)) || null;

// ---------- stage 2 ----------
const FIELDS = ['wage', 'years', 'signingFee', 'loyaltyBonus', 'appearanceFee', 'goalBonus', 'cleanSheetBonus', 'releaseClause', 'agentFee', 'role'];
export const blankTerms = (wage = 20000) => ({ wage, years: 3, signingFee: 0, loyaltyBonus: 0, appearanceFee: 0, goalBonus: 0, cleanSheetBonus: 0, releaseClause: null, agentFee: 0, role: 'rotation' });
/** Player's demand + slider limits for a stage-2 contract (or renewal when clubId is the user's club and he is ours). */
export function contractDemand(G, p, clubId) {
  const r = fn(transfers, 'contractDemand') ? safe(transfers.contractDemand, [G, p.id, clubId], null) : null;
  if (r && r.terms) return { terms: { ...blankTerms(), ...r.terms }, limits: r.limits || r.sliders || r.ranges || r.max || {}, real: true, raw: r };
  const c = G.clubs[clubId];
  const wage = safe(valuation.wageDemand, [G, p, c], null) ?? Math.round((p.contract?.wage || 10000) * 1.2);
  return { terms: { ...blankTerms(wage), years: ageOf(p) >= 31 ? 2 : 3 }, limits: {}, real: false };
}
export function limitOf(lim, key, dflt) {
  const v = lim && (lim[key] ?? null); if (v == null) return dflt;
  if (typeof v === 'number') return { min: dflt.min, max: v };
  return { min: v.min ?? dflt.min, max: v.max ?? dflt.max, step: v.step ?? dflt.step };
}
export function proposeContract(G, offer, terms) {
  if (fn(transfers, 'proposeContract')) return safe(transfers.proposeContract, [G, offer.id, terms], null) || { status: 'error', reason: 'error' };
  // legacy: only wage/years are understood
  const o = G.market.offers.find(x => x.id === offer.id);
  if (o && o.status === 'player_counter') {
    const r = safe(transfers.respondToOffer, [G, o.id, 'counter', null, { wage: terms.wage, years: terms.years }], null);
    const o2 = G.market.offers.find(x => x.id === offer.id);
    if (o2?.status === 'completed') return { status: 'completed' };
    if (o2?.status === 'player_counter') return { status: 'player_counter', counter: { ...terms, wage: o2.counterWage, years: o2.counterYears }, reason: 'counter' };
    return { status: o2?.status === 'rejected_player' ? 'rejected_player' : 'pending', reason: r?.reason };
  }
  return { status: 'pending', reason: 'waiting' };
}
export function renewalDemand(G, p) {
  const r = safe(contracts.renewalDemand, [G, p.id], null);
  if (!r) return null;
  const t = r.terms ? { ...blankTerms(), ...r.terms } : { ...blankTerms(r.wage), years: r.years ?? 3, releaseClause: r.releaseClause ?? null, role: r.role && ['key', 'first', 'rotation', 'backup', 'prospect'].includes(r.role) ? r.role : 'first' };
  return { terms: t, limits: r.limits || r.sliders || r.ranges || {}, willing: r.willing !== false, reason: r.reason || null, raw: r, real: !!r.terms };
}
export function offerRenewal(G, p, terms) {
  const r = safe(contracts.offerRenewal, [G, p.id, terms], null);
  if (!r) return { status: 'error', reason: 'unavailable' };
  if (r.status) return r;
  if (r.accepted) return { status: 'completed' };
  return { status: r.counter ? 'player_counter' : 'rejected_player', counter: r.counter ? { ...terms, ...r.counter } : null, reason: r.reason };
}
export function delegateTransfer(G, p, lim) {
  if (fn(transfers, 'delegateTransfer')) return safe(transfers.delegateTransfer, [G, p.id, lim], null) || { ok: false, reason: 'error' };
  return { ok: false, reason: 'unavailable' };
}

// ---------- delegation ----------
export function delegation() { const G = S.G; if (!G.delegation) G.delegation = { transfers: false, renewals: false, training: false, matches: false }; for (const k of ['transfers', 'renewals', 'training', 'matches']) if (typeof G.delegation[k] !== 'boolean') G.delegation[k] = !!G.delegation[k]; return G.delegation; }

// ---------- training ----------
export const ATTR_GROUPS_TRAIN = null;
export function trainingInfo(G, p, attrs) {
  const r = training && fn(training, 'trainingInfo') ? safe(training.trainingInfo, [G, p.id, attrs], null) : null;
  if (r) return r;
  // local estimate: capacity split across attrs
  const a = ageOf(p), head = Math.max(0, (p.pot || 70) - (p.attrs ? 0 : 0));
  const base = a <= 21 ? 2.5 : a <= 25 ? 4 : a <= 29 ? 8 : 16;
  const n = Math.max(1, (attrs || p.training?.attrs || []).length || 1);
  return { attrs: attrs || p.training?.attrs || [], perAttrWeeksPerPoint: Math.round(base * n * 10) / 10, headroom: head, note: '', local: true };
}
export function setTraining(G, p, attrs, by = 'user') {
  if (training && fn(training, 'setTraining')) return safe(training.setTraining, [G, p.id, attrs], null) ?? true;
  p.training = attrs.length ? { attrs: [...attrs], set: G.date, by } : null; p.trainProg ||= {}; return true;
}
export function clearTraining(G, p) {
  if (training && fn(training, 'clearTraining')) { safe(training.clearTraining, [G, p.id], null); return; }
  p.training = null;
}

// ---------- skip / holiday ----------
const tick0 = () => new Promise(r => setTimeout(r, 0));
const summaryOf = (G, startDate, startState) => {
  const c = G.clubs[G.userClubId];
  const res = [], injuries = [];
  for (const f of Object.values(G.fixtures)) if (f.result && f.date > startDate && f.date <= G.date && c && (f.home === c.id || f.away === c.id)) res.push(f);
  res.sort((a, b) => (a.date < b.date ? -1 : 1));
  const tin = [], tout = [];
  for (const t of G.market.history || []) { if (t.date > startDate && t.date <= G.date && c) { if (t.to === c.id) tin.push(t); if (t.from === c.id) tout.push(t); } }
  for (const m of G.inbox) if (m.date > startDate && /injur/i.test(m.title || '') && m.type !== 'x') injuries.push(m);
  return { from: startDate, to: G.date, results: res, transfersIn: tin, transfersOut: tout, injuries, msgs: G.inbox.filter(m => m.date > startDate).length };
};
/**
 * Run the calendar forward to `target` using the engine's skipTo/holiday when present, else a UI loop (matches auto-picked with the AI).
 * mode: 'skip' | 'holiday'. ctl = { stop:false }. onProgress(date). Returns { reason, summary }.
 */
export async function runForward(G, target, mode, ctl, onProgress) {
  const start = G.date; let reason = 'done';
  const real = fn(game, mode === 'holiday' ? 'holiday' : 'skipTo');
  if (real) {
    try {
      // engine functions may be sync or async; give them a progress hook and a stop flag
      const r = await real(G, target, { onProgress: d => { onProgress && onProgress(d); return ctl.stop ? false : undefined; }, shouldStop: () => ctl.stop, isStopped: () => ctl.stop, ctl });
      reason = (r && (r.reason || r.stopReason)) || 'done';
    } catch (e) { console.error(e); reason = 'error'; }
    return { reason, summary: summaryOf(G, start), real: true };
  }
  // fallback loop
  const prevDeleg = { ...delegation() };
  let guard = 0;
  while (!ctl.stop && G.date < target && guard++ < 500) {
    const t0 = performance.now();
    while (!ctl.stop && G.date < target && performance.now() - t0 < 25) {
      const r = game.advanceDay(G);
      if (r && r.stop) {
        if (r.reason === 'match' && r.fixtureId) {
          const f = G.fixtures[r.fixtureId], c = G.clubs[G.userClubId];
          if (!f || !c) { reason = 'error'; ctl.stop = true; break; }
          try {
            R.setState(G.rngState);
            let t = null;
            try { t = aiTactics.chooseMatchTactic(G, c.id, f); } catch {}
            if (t && !t.lineup?.length) t = null;
            if (!t) t = safe(game.prepareUserTactic, [G], null) || c.tactic;
            game.playUserMatch(G, f.id, t);
            G.rngState = R.getState();
          } catch (e) { console.error(e); reason = 'error'; ctl.stop = true; break; }
        } else if (r.reason === 'sacked' || (r.events || []).some(e => e.type === 'sacked')) { reason = 'sacked'; ctl.stop = true; break; }
        else if (mode === 'skip' && r.reason === 'inbox') { reason = 'inbox'; ctl.stop = true; break; }
        else if (mode === 'holiday') { /* urgent messages wait until we are back */ const urg = G.inbox.filter(m => !m.read && m.urgent && m.action?.kind === 'job'); if (urg.length) { reason = 'job'; ctl.stop = true; break; } }
        else { reason = r.reason; ctl.stop = true; break; }
      }
    }
    onProgress && onProgress(G.date);
    await tick0();
  }
  if (ctl.stop && reason === 'done') reason = 'stopped';
  void prevDeleg;
  return { reason, summary: summaryOf(G, start), real: false };
}
export { fmtDate, addDays };
