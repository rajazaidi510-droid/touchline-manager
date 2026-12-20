// MARKET2 tests: two-stage negotiation, money flows, delegation, training. Usage: node tests/market2.test.mjs
import fs from 'node:fs';
import { newGame } from '../src/core/state.js';
import { advanceDay } from '../src/core/game.js';
import { R } from '../src/core/rng.js';
import { addDays, dow } from '../src/core/date.js';
import { ovr, ATTR_KEYS } from '../src/engine/ratings.js';
import * as V from '../src/world/valuation.js';
import * as C from '../src/world/contracts.js';
import * as T from '../src/world/transfers.js';
import * as F from '../src/world/finance.js';
import * as D from '../src/world/development.js';
import * as TR from '../src/world/training.js';
import { wageBill, movePlayer, ageFast } from '../src/world/market_util.js';

const data = { players: JSON.parse(fs.readFileSync('data/players.json')), world: JSON.parse(fs.readFileSync('data/world.json')) };
let fails = 0, passes = 0;
function check(name, cond, detail = '') { if (cond) passes++; else fails++; console.log(`${cond ? '  PASS' : '  FAIL'} ${name}${detail !== '' ? '  [' + detail + ']' : ''}`); }
const section = s => console.log('\n== ' + s);
const SEED_G = newGame(data, { seed: 1 });
const clubId = n => Object.values(SEED_G.clubs).find(c => c.name === n).id;
const mk = (club = 'Arsenal', seed = 21) => { const G = newGame(data, { userClubId: clubId(club), seed }); const c = G.clubs[G.userClubId]; c.transferBudget = 5e8; c.balance = 5e8; c.wageBudget = 5e7; R.setState(G.rngState); return G; };
const offer = (G, id) => G.market.offers.find(o => o.id === id);
const nextDay = G => { const r = advanceDay(G); return r; };
// a plausible non-key target at a weaker club
function findTarget(G, { minV = 3e6, maxV = 3e7, skip = 0 } = {}) {
  const uc = G.clubs[G.userClubId]; const out = [];
  for (const c of Object.values(G.clubs)) {
    if (c.id === uc.id || c.prestige >= uc.prestige - 5 || G.leagues[c.leagueId].kind === 'pool') continue;
    const ovrs = c.playerIds.map(i => ovr(G.players[i])).sort((a, b) => b - a);
    for (const id of c.playerIds) {
      const p = G.players[id]; const o = ovr(p), a = ageFast(p.born, G.date); const rank = ovrs.filter(x => x > o).length;
      if (rank < 12 || rank > 20 || a < 22 || a > 28 || p.loan || (p.value || 0) < minV || (p.value || 0) > maxV || c.playerIds.length < 24) continue;
      const g = uc.playerIds.map(i => G.players[i]).filter(q => q.pos === p.pos).map(q => ovr(q)).sort((x, y) => y - x);
      if (o < (g[1] ?? 0) - 1) continue; // would sit on the bench: player may refuse
      out.push(p);
    }
  }
  return out[skip] || out[0];
}

// ============================================================ 1. negotiation
section('1. Two-stage negotiation');
{
  const G = mk(); const p = findTarget(G); const seller = G.clubs[p.clubId]; const bt = T.bidTerms(G, p.id);
  check('bidTerms shape', bt.asking > 0 && bt.maxFee >= bt.asking * 2.5 && bt.suggested.fee === bt.asking && bt.minAcceptable === null, `ask ${bt.asking}`);
  const r = T.startTransferBid(G, p.id, T.mkBid(Math.round(bt.asking * 1.25)));
  check('startTransferBid ok', r.ok && r.offerId > 0);
  check('club answers next day, not same day', offer(G, r.offerId).status === 'pending_club');
  nextDay(G);
  const o = offer(G, r.offerId);
  check('stage 1 accepted', o.status === 'club_accepted' && o.stage === 2, o.status + ' ' + (o.reason || ''));
  const bal0 = [G.clubs[G.userClubId].balance, seller.balance];
  const dem = T.contractDemand(G, p.id);
  check('contractDemand has terms + ranges', dem.terms.wage > 0 && dem.ranges.wage.max > dem.terms.wage && dem.ranges.signingFee.max > 0 && dem.terms.role, JSON.stringify(dem.terms));
  const res = T.proposeContract(G, o.id, { ...dem.terms, wage: Math.round(dem.terms.wage * 1.1), signingFee: 100000, appearanceFee: 2000 });
  check('stage 2 completes with generous package', res.status === 'completed', res.status + ' ' + res.reason);
  check('player moved', p.clubId === G.userClubId && !seller.playerIds.includes(p.id) && G.clubs[G.userClubId].playerIds.includes(p.id));
  check('contract has bonuses', p.contract.appearanceFee === 2000 && p.contract.wage >= dem.terms.wage);
  const uc = G.clubs[G.userClubId];
  const dUser = uc.balance - bal0[0], dSell = seller.balance - bal0[1];
  const paid = o.bid.fee;
  check('upfront fee paid user -> seller, plus signing + agent fee to outsiders', Math.abs(dSell - paid) < 1 && Math.abs(dUser + paid + 100000 + dem.terms.agentFee) < 1, `dUser ${dUser} dSell ${dSell}`);
  check('history recorded', G.market.history.some(h => h.playerId === p.id && h.to === uc.id && h.fee === paid));
}
{ // counter path
  const G = mk(); let got = null;
  for (let k = 0; k < 8 && !got; k++) {
    const p = findTarget(G, { skip: k }); if (!p) break; const bt = T.bidTerms(G, p.id);
    const r = T.startTransferBid(G, p.id, T.mkBid(Math.round(bt.asking * 0.88))); if (!r.ok) continue;
    nextDay(G); const o = offer(G, r.offerId); if (o.status === 'club_counter') got = { o, p, bt };
    else { o.status = 'withdrawn'; }
  }
  check('low bid gets a counter-bid', !!got);
  if (got) {
    const { o, p, bt } = got;
    check('counterBid is a Bid above my fee', o.counterBid && o.counterBid.fee > o.bid.fee && Array.isArray(o.counterBid.addOns) && o.counterBid.instalments, JSON.stringify(o.counterBid));
    const rv = T.reviseBid(G, o.id, { ...o.bid, fee: Math.round((o.bid.fee + o.counterBid.fee) / 2) });
    check('reviseBid goes back to club', rv.ok && o.status === 'pending_club');
    nextDay(G);
    check('after revise: accepted or countered again', ['club_accepted', 'club_counter'].includes(o.status), o.status);
    if (o.status === 'club_counter') { const ac = T.acceptCounter(G, o.id); check('acceptCounter -> stage 2', ac.ok && o.status === 'club_accepted'); }
    check('stage 2 reached', o.status === 'club_accepted');
  }
}
{ // too many rounds
  const G = mk(); let done = false;
  for (let k = 0; k < 8 && !done; k++) {
    const p = findTarget(G, { skip: k }); if (!p) break; const bt = T.bidTerms(G, p.id);
    const bid = T.mkBid(Math.round(bt.asking * 0.8)); const r = T.startTransferBid(G, p.id, bid); if (!r.ok) continue;
    let o = offer(G, r.offerId); let rounds = 0;
    nextDay(G);
    while (o.status === 'club_counter' && rounds < 6) { rounds++; const rv = T.reviseBid(G, o.id, bid); if (!rv.ok) break; nextDay(G); }
    if (rounds >= 2) { done = true; check('club walks away after max ~4 rounds of lowballing', o.status === 'rejected_club' && rounds <= 4, `${o.status} ${o.reason} rounds ${rounds}`); }
    else o.status = 'withdrawn';
  }
  check('found a counter-able target for round test', done);
  const p = findTarget(G, { skip: 3 }); const r = T.startTransferBid(G, p.id, T.mkBid(Math.round(T.bidTerms(G, p.id).asking * 0.3))); nextDay(G);
  check('insulting bid rejected outright', offer(G, r.offerId).status === 'rejected_club' && offer(G, r.offerId).reason === 'too_low');
}
{ // player rejects after 3 rounds
  const G = mk(); const p = findTarget(G); const bt = T.bidTerms(G, p.id);
  const r = T.startTransferBid(G, p.id, T.mkBid(Math.round(bt.asking * 1.3))); nextDay(G); const o = offer(G, r.offerId);
  const dem = T.contractDemand(G, p.id); const lowball = { ...dem.terms, wage: Math.round(dem.terms.wage * 0.8) };
  const a = T.proposeContract(G, o.id, lowball), b = T.proposeContract(G, o.id, lowball), c = T.proposeContract(G, o.id, lowball);
  check('player counters then walks away after 3 rounds', a.status === 'player_counter' && a.counter.wage > lowball.wage && b.status === 'player_counter' && c.status === 'rejected_player', [a.status, b.status, c.status].join(','));
  check('offer terminal', o.status === 'rejected_player');
  const G2 = mk(); const p2 = findTarget(G2); const r2 = T.startTransferBid(G2, p2.id, T.mkBid(Math.round(T.bidTerms(G2, p2.id).asking * 1.3))); nextDay(G2); const o2 = offer(G2, r2.offerId);
  const d2 = T.contractDemand(G2, p2.id); const x = T.proposeContract(G2, o2.id, { ...d2.terms, wage: Math.round(d2.terms.wage * 0.8) });
  const y = T.proposeContract(G2, o2.id, x.counter);
  check('accepting his counter completes', y.status === 'completed', y.status);
  const G3 = mk(); const p3 = findTarget(G3); const r3 = T.startTransferBid(G3, p3.id, T.mkBid(Math.round(T.bidTerms(G3, p3.id).asking * 1.3))); nextDay(G3); const o3 = offer(G3, r3.offerId);
  const d3 = T.contractDemand(G3, p3.id); const lo = T.proposeContract(G3, o3.id, { ...d3.terms, wage: Math.round(d3.terms.wage * 0.3) });
  check('insulting wage ends talks', lo.status === 'rejected_player');
  // bonuses are valued
  const G4 = mk(); const p4 = findTarget(G4); const r4 = T.startTransferBid(G4, p4.id, T.mkBid(Math.round(T.bidTerms(G4, p4.id).asking * 1.3))); nextDay(G4); const o4 = offer(G4, r4.offerId);
  const d4 = T.contractDemand(G4, p4.id); const ba = T.proposeContract(G4, o4.id, { ...d4.terms, wage: Math.round(d4.terms.wage * 0.88), signingFee: Math.round(d4.terms.wage * 30), loyaltyBonus: Math.round(d4.terms.wage * 10), appearanceFee: Math.round(d4.terms.wage * .3) });
  check('large bonuses compensate a lower wage', ba.status === 'completed', ba.status);
}
{ // old API still works
  const G = mk(); const p = findTarget(G); const bt = V.askingPrice(G, p);
  const r = T.makeOffer(G, { playerId: p.id, fee: Math.round(bt * 1.4) }); check('makeOffer ok', r.ok);
  for (let i = 0; i < 4; i++) nextDay(G);
  const list = T.listOffers(G, { direction: 'out' }); const lo = list.find(o => o.id === r.offerId);
  check('listOffers shows offer & legacy flow progresses', lo && ['completed', 'player_counter', 'rejected_player', 'club_counter'].includes(lo.status), lo?.status);
}

// ============================================================ 2. money flows
section('2. Instalments, add-ons, sell-ons, bonuses');
function signV2(G, p, bid, mut = {}) {
  const r = T.startTransferBid(G, p.id, bid); if (!r.ok) return { err: r.reason };
  nextDay(G); let o = offer(G, r.offerId);
  if (o.status === 'club_counter') { T.acceptCounter(G, o.id); }
  if (o.status !== 'club_accepted') return { err: o.status, o };
  const d = T.contractDemand(G, p.id); const pr = T.proposeContract(G, o.id, { ...d.terms, wage: Math.round(d.terms.wage * 1.15), ...mut });
  return { o, pr, d };
}
{
  const G = mk(); const p = findTarget(G); const seller = G.clubs[p.clubId], uc = G.clubs[G.userClubId]; const ask = T.bidTerms(G, p.id).asking;
  const up = Math.round(ask * 0.7), inst = Math.round(ask * 0.6);
  const s0 = seller.balance, u0 = uc.balance;
  const res = signV2(G, p, T.mkBid(up, { instalments: { amount: inst, months: 12 }, sellOn: 10, addOns: [{ type: 'apps', threshold: 20, amount: Math.round(ask * 0.1) }] }), { signingFee: 0 });
  check('bid with instalments + add-on + sell-on completes', res.pr?.status === 'completed', res.err || res.pr?.status);
  if (res.pr?.status === 'completed') {
    const o = res.o;
    const pay = (G.market.payables || []).filter(x => x.ref === 'inst:' + p.id);
    check('12 monthly payables created summing to the instalment amount', pay.length === 12 && pay.reduce((s, x) => s + x.amount, 0) === o.bid.instalments.amount && pay.every(x => x.from === uc.id && x.to === seller.id));
    check('add-on clause + sell-on stored on player', p.clauses?.length === 1 && p.clauses[0].payTo === seller.id && p.sellOn?.[0]?.pct === 10 && p.sellOn[0].clubId === seller.id);
    const dem = res.d.terms;
    const upfrontDelta = (uc.balance - u0) + (seller.balance - s0);
    check('after signing only agent fee left the two clubs (conservation)', Math.abs(upfrontDelta + dem.agentFee) < 1, String(upfrontDelta));
    // pay over a year using finance directly
    G.market.payables = pay.slice(); const ub = uc.balance, sb = seller.balance; let n = 0;
    for (let m = 0; m < 14; m++) { G.date = addDays(G.date, 31); n += F.payPayables(G); }
    check('all 12 instalments paid, list cleared', n === 12 && !(G.market.payables || []).some(x => x.ref === 'inst:' + p.id));
    check('money conserved between clubs for instalments', Math.abs((uc.balance - ub) + (seller.balance - sb)) < 1 && Math.abs((seller.balance - sb) - o.bid.instalments.amount) < 1, `${seller.balance - sb} vs ${o.bid.instalments.amount}`);
    const sf = F.clubFinanceSummary(G, uc.id);
    check('finance summary breaks out instalments / bonuses', sf.expenses.instalments === o.bid.instalments.amount && 'bonuses' in sf.expenses && 'instalments' in F.clubFinanceSummary(G, seller.id).income && F.clubFinanceSummary(G, seller.id).income.instalments === o.bid.instalments.amount);
    // add-on triggered
    G.date = '2026-09-10';
    p.season.apps = 5; F.checkClauses(G); check('add-on not yet met at 5 apps', !p.clauses[0].paid);
    const ub2 = uc.balance, sb2 = seller.balance; p.season.apps = 25; F.checkClauses(G);
    check('add-on paid once when threshold reached', p.clauses[0].paid && Math.abs((ub2 - uc.balance) - p.clauses[0].amount) < 1 && Math.abs((seller.balance - sb2) - p.clauses[0].amount) < 1);
    p.season.apps = 60; const ub3 = uc.balance; F.checkClauses(G); check('add-on never paid twice', uc.balance === ub3);
    // sell-on: sell him to a rich AI club
    const buyer = Object.values(G.clubs).find(c => c.prestige >= 75 && c.id !== uc.id && c.id !== seller.id && G.leagues[c.leagueId].kind === 'playable'); buyer.transferBudget = 9e8; buyer.wageBudget = 9e7;
    G.date = '2026-08-20'; p.lastMove = null; p.unhappy = true;
    const fee = 20e6; const so = { id: G.nextIds.offer++, playerId: p.id, fromClubId: buyer.id, toClubId: uc.id, buyerId: buyer.id, sellerId: uc.id, direction: 'in', type: 'transfer', fee, bid: T.mkBid(fee), wage: 100000, years: 4, status: 'pending_user', created: G.date, expires: addDays(G.date, 5), round: 0 };
    G.market.offers.push(so); const su = uc.balance, ss = seller.balance;
    const rr = T.respondToOffer(G, so.id, 'accept');
    check('incoming bid accepted -> player sold', rr.ok && p.clubId === buyer.id, JSON.stringify(rr));
    check('sell-on 10% paid to previous club, user gets 90%', Math.abs((seller.balance - ss) - fee * 0.1) < 1 && Math.abs((uc.balance - su) - fee * 0.9) < 1, `${seller.balance - ss} ${uc.balance - su}`);
    check('sell-on consumed by the sale (none left unless re-agreed)', !p.sellOn);
  }
}
{ // bonuses
  const G = mk(); const uc = G.clubs[G.userClubId]; const ids = uc.playerIds.slice(0, 3).map(i => G.players[i]);
  const gk = uc.playerIds.map(i => G.players[i]).find(q => q.pos === 'GK'), st = uc.playerIds.map(i => G.players[i]).find(q => q.pos === 'ST');
  gk.contract.appearanceFee = 1000; gk.contract.cleanSheetBonus = 3000; st.contract.appearanceFee = 1000; st.contract.goalBonus = 5000; st.contract.cleanSheetBonus = 9999;
  const fx = { home: uc.id, away: Object.values(G.clubs).find(c => c.id !== uc.id).id };
  const b0 = uc.balance;
  F.onMatch(G, fx, { hg: 2, ag: 0, minutes: { [gk.id]: 90, [st.id]: 90 }, events: [{ type: 'goal', player: st.id }, { type: 'pen_goal', player: st.id }, { type: 'goal', player: 1 }] });
    // ST is not a clean sheet position -> 1000+3000 (gk) + 1000+10000 (st goals)
  check('exact: GK 4000, ST 11000 (no CS for strikers)', Math.abs((b0 - uc.balance) - 15000) < 1, String(b0 - uc.balance));
  check('seasonFin.bonuses tracked', uc.seasonFin.bonuses === 15000);
  const lo = ids[0]; lo.contract.loyaltyBonus = 200000; G.date = '2027-07-01'; const b1 = uc.balance; const tot = F.payLoyalty(G);
  check('loyalty bonus paid 1 July once', Math.abs((b1 - uc.balance) - 200000) < 1 && F.payLoyalty(G) === 0, String(b1 - uc.balance));
}

// ============================================================ 3. delegation
section('3. Delegation');
{
  const G = mk(); G.delegation = { transfers: false, renewals: false, training: false, matches: false };
  const p = findTarget(G); const ask = T.bidTerms(G, p.id).asking;
  const r = T.delegateTransfer(G, p.id, { maxFee: ask * 2, maxWage: 5e5 }); check('delegateTransfer accepted', r.ok);
  let i = 0; for (; i < 14 && p.clubId !== G.userClubId; i++) nextDay(G);
  const msgs = G.inbox.filter(m => /Director of Football/.test(m.title));
  check('DoF completes the signing within limits (both stages)', p.clubId === G.userClubId && p.contract.wage <= 5e5, `days ${i} wage ${p.contract?.wage} msgs ${msgs.map(m => m.title).join('|')}`);
  check('inbox reports outcome', msgs.length >= 1);
  const G2 = mk(); const p2 = findTarget(G2); const ask2 = T.bidTerms(G2, p2.id).asking;
  T.delegateTransfer(G2, p2.id, { maxFee: ask2 * 0.3, maxWage: 5e5 }); for (let k = 0; k < 4; k++) nextDay(G2);
  check('too-low limit -> failure reported, no signing', p2.clubId !== G2.userClubId && G2.inbox.some(m => /Director of Football/.test(m.title)), G2.inbox.filter(m => /Director/.test(m.title)).map(m => m.title).join('|'));
  const G3 = mk(); const p3 = findTarget(G3); const ask3 = T.bidTerms(G3, p3.id).asking;
  const dd = T.delegateTransfer(G3, p3.id, { maxFee: ask3 * 3, maxWage: 20000 }); for (let k = 0; k < 14; k++) nextDay(G3);
  check('wage limit respected (never signs above maxWage)', p3.clubId !== G3.userClubId || p3.contract.wage <= 20000, `${p3.clubId === G3.userClubId} ${p3.contract?.wage}`);
}
{ // incoming bid handling
  const G = mk(); G.delegation = { transfers: true }; const uc = G.clubs[G.userClubId];
  const squad = uc.playerIds.map(i => G.players[i]).sort((a, b) => ovr(b) - ovr(a)); const fringe = squad[squad.length - 3], star = squad[0];
  const buyer = Object.values(G.clubs).find(c => c.id !== uc.id && G.leagues[c.leagueId].kind === 'playable' && c.prestige > 70); buyer.transferBudget = 9e8;
  for (const [pl, mult, label] of [[fringe, 1.5, 'non-key at 1.5x'], [star, 1.0, 'key at 1.0x'], [fringe, 1.1, 'non-key at 1.1x']]) {
    pl.unhappy = true; const val = pl.value; const bid = T.mkBid(Math.round(val * mult));
    const o = { id: G.nextIds.offer++, playerId: pl.id, fromClubId: buyer.id, toClubId: uc.id, buyerId: buyer.id, sellerId: uc.id, direction: 'in', type: 'transfer', fee: bid.fee, bid, wage: 50000, years: 4, status: 'pending_user', created: G.date, expires: addDays(G.date, 5), round: 0 };
    G.market.offers.push(o); const n0 = G.inbox.length; nextDay(G);
    const msg = G.inbox.slice(n0).find(m => /Director of Football/.test(m.title));
    console.log('   ', label, '->', o.status, '|', msg?.title);
    if (mult === 1.5) check('DoF accepts 1.5x for non-key player', o.status === 'completed' && pl.clubId === buyer.id);
    if (label.startsWith('key')) check('DoF rejects 1.0x for key player', o.status === 'rejected_club' && pl.clubId === uc.id);
    if (mult === 1.1) check('DoF counters 1.1x for non-key player', ['pending_ai', 'pending_user', 'completed', 'withdrawn'].includes(o.status) && !!msg, o.status);
    check('DoF reports in inbox, not urgent', !!msg && !msg.urgent);
  }
}
{ // renewals
  const G = mk(); G.delegation = { renewals: true }; const uc = G.clubs[G.userClubId];
  const squad = uc.playerIds.map(i => G.players[i]).sort((a, b) => ovr(b) - ovr(a)); const p = squad[2];
  p.contract.until = '2027-02-28'; p.unhappy = false; p.contract.wage = Math.round(p.contract.wage * 0.6);
  uc.wageBudget = wageBill(G, uc) + 3e6;
  const before = p.contract.until; let found = false;
  for (let i = 0; i < 10; i++) { nextDay(G); if (p.contract.until !== before) { found = true; break; } }
  check('staff auto-renew a key player with <12 months left', found && p.contract.until > '2027-06-29', `${before} -> ${p.contract.until} (${p.contract.wage})`);
  check('inbox summary posted', G.inbox.some(m => m.title === 'Staff contract report'));
  check('wage within budget', wageBill(G, uc) <= uc.wageBudget * 1.02);
}

// ============================================================ 4. training
section('4. Training');
{
  const G = mk(); const uc = G.clubs[G.userClubId];
  const young = Object.values(G.players).filter(p => ageFast(p.born, G.date) <= 19 && p.pot - ovr(p) >= 12 && p.clubId !== uc.id).slice(0, 40);
  for (const p of young) movePlayer(G, p, uc.id, p.contract);
  const probe = young[0]; const keys = TR.keyAttrs(probe.pos).map(x => x[0]);
  const weeksFor = n => { const g = JSON.parse(JSON.stringify(G)); const pp = g.players[probe.id]; TR.setTraining(g, pp.id, keys.slice(0, n)); const v0 = keys.slice(0, n).reduce((s, k) => s + pp.attrs[k], 0); for (let w = 0; w < 52; w++) { g.date = addDays(g.date, 7); TR.weekly(g); } const v1 = keys.slice(0, n).reduce((s, k) => s + pp.attrs[k], 0); return 52 / ((v1 - v0) / n); };
  const w1 = weeksFor(1), w2 = weeksFor(2), w4 = weeksFor(4), w8 = weeksFor(8);
  console.log(`   weeks per point each (19yo, big headroom): 1 attr ${w1.toFixed(1)}, 2 ${w2.toFixed(1)}, 4 ${w4.toFixed(1)}, 8 ${w8.toFixed(1)}`);
  check('1 attr ~ +1 every 2-3 weeks (young, headroom)', w1 >= 1.8 && w1 <= 3.6, w1.toFixed(1));
  check('4 attrs ~ +1 every 8-12 weeks each', w4 >= 7 && w4 <= 13, w4.toFixed(1));
  check('more attrs -> slower each (monotone)', w1 < w2 && w2 < w4 && w4 < w8);
  const info = TR.trainingInfo(G, probe.id, keys.slice(0, 3));
  check('trainingInfo estimates', info.perAttrWeeksPerPoint > 0 && /per point each/.test(info.label) && typeof info.note === 'string' && info.headroom >= 12, info.label);
  const old = Object.values(G.players).find(p => ageFast(p.born, G.date) >= 31 && p.clubId !== uc.id && p.pot - ovr(p) <= 1); movePlayer(G, old, uc.id, old.contract);
  check('31+ with no headroom trains very slowly', TR.estimateWeeks(G, old.id, 1) > 20, String(TR.estimateWeeks(G, old.id, 1)));
  const lowHead = Object.values(G.players).find(p => ageFast(p.born, G.date) <= 21 && p.pot - ovr(p) <= 0 && p.clubId !== uc.id); if (lowHead) { movePlayer(G, lowHead, uc.id, lowHead.contract); check('beyond potential very slow', TR.estimateWeeks(G, lowHead.id, 1) > 8, String(TR.estimateWeeks(G, lowHead.id, 1))); }
  // total growth with/without focus over a year
  const run = (mode, n) => {
    const g = JSON.parse(JSON.stringify(G)); R.setState(g.rngState);
    if (mode) for (const p of young) TR.setTraining(g, p.id, TR.keyAttrs(p.pos).slice(0, n).map(x => x[0]));
    const s0 = young.map(p => ATTR_KEYS.reduce((s, k) => s + g.players[p.id].attrs[k], 0));
    for (let w = 0; w < 52; w++) { g.date = addDays(g.date, 7); TR.weekly(g); if (g.date.slice(8) <= '07') { for (const p of young) g.players[p.id].mm = 300; D.monthly(g); } }
    return young.reduce((s, p, i) => s + ATTR_KEYS.reduce((t, k) => t + g.players[p.id].attrs[k], 0) - s0[i], 0) / young.length;
  };
  const base = run(false), f1 = run(true, 1), f4 = run(true, 4);
  console.log(`   avg total attribute points gained in a year: none ${base.toFixed(1)}, 1 attr ${f1.toFixed(1)}, 4 attrs ${f4.toFixed(1)}`);
  check('focus does not double growth (within -10%..+25%)', f1 / base >= 0.9 && f1 / base <= 1.25 && f4 / base >= 0.9 && f4 / base <= 1.25, `${(f1 / base).toFixed(2)} ${(f4 / base).toFixed(2)}`);
  // delegated training
  const g2 = JSON.parse(JSON.stringify(G)); g2.delegation = { training: true }; TR.weekly(g2);
  const staffSet = Object.values(g2.players).filter(p => p.clubId === g2.userClubId && p.training?.by === 'staff');
  check('staff set 2-4 key attrs for players without a manual focus', staffSet.length >= 25 && staffSet.every(p => p.training.attrs.length >= 2 && p.training.attrs.length <= 4), String(staffSet.length));
  const gp = staffSet.find(p => p.pos === 'GK') || staffSet[0]; check('staff focus attrs are key attrs of the position', gp.training.attrs.every(k => TR.keyAttrs(gp.pos).some(x => x[0] === k)), gp.pos + ' ' + gp.training.attrs.join());
  const manual = g2.players[young[1].id]; TR.setTraining(g2, manual.id, ['finishing']); TR.weekly(g2); check('manual focus is not overridden by staff', manual.training.by === 'user' && manual.training.attrs.join() === 'finishing');
  check('setTraining validation', TR.setTraining(G, probe.id, Array(9).fill(0).map((_, i) => ATTR_KEYS[i])).ok === false && TR.clearTraining(G, probe.id).ok);
}

// ============================================================ 5. window realism & performance
section('5. Summer window realism & performance');
{
  const G = mk(); const t0 = Date.now(); let tT = 0, nT = 0;
  const h0 = G.market.history.length;
  for (let d = 0; d < 100; d++) { const a = performance.now(); R.setState(G.rngState); T.daily(G); C.daily(G); const b = performance.now(); G.rngState = R.getState(); tT += b - a; nT++; G.date = addDays(G.date, 1); if (dow(G.date) === 1) { F.weekly(G); V.weekly(G); } }
  const rec = G.market.history.slice(h0); const paid = rec.filter(r => r.type === 'transfer');
  const big = paid.filter(r => r.fee >= 1e7).length, inst = rec.filter(r => r.instalments > 0).length, sellon = rec.filter(r => r.sellOn > 0).length, addon = rec.filter(r => r.addOns > 0).length;
  console.log(`   window: ${rec.length} moves (${paid.length} paid, ${big} >= 10M), structured: ${inst} instalment, ${sellon} sell-on, ${addon} add-on deals; daily avg ${(tT / nT).toFixed(1)} ms`);
  check('realistic number of AI transfers in the summer window', paid.length >= 250 && paid.length <= 2500, String(paid.length));
  check('some deals include instalments / sell-ons / add-ons', inst + sellon + addon >= 5, `${inst}/${sellon}/${addon}`);
  check('payables settle (money flows) after the window', (G.market.payables || []).length > 0 && (() => { const n = F.payPayables({ ...G, date: '2030-01-01' }); return n > 0; })());
  check('transfers.daily + contracts.daily < 20 ms average (63 window days + 37 off days)', tT / nT < 20, (tT / nT).toFixed(1));
  const bad = Object.values(G.clubs).some(c => c.playerIds.some(id => G.players[id]?.clubId !== c.id));
  check('squad integrity after window', !bad);
}
console.log(`\n${passes} passed, ${fails} failed`);
process.exit(fails ? 1 : 0);
