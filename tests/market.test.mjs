// MARKET module realism + behaviour tests. Usage: node tests/market.test.mjs [years=5]
import fs from 'node:fs';
import { newGame } from '../src/core/state.js';
import { advanceDay } from '../src/core/game.js';
import { R } from '../src/core/rng.js';
import { addDays, dow, age as ageStr } from '../src/core/date.js';
import { fmtMoney } from '../src/core/util.js';
import { ovr, age as ageOf, posSimilarity } from '../src/engine/ratings.js';
import * as V from '../src/world/valuation.js';
import * as C from '../src/world/contracts.js';
import * as T from '../src/world/transfers.js';
import * as D from '../src/world/development.js';
import * as RT from '../src/world/retraining.js';
import * as M from '../src/world/managers.js';
import * as Y from '../src/world/youth.js';
import { wageBill } from '../src/world/market_util.js';

const YEARS = +(process.argv[2] || 5);
const data = { players: JSON.parse(fs.readFileSync('data/players.json')), world: JSON.parse(fs.readFileSync('data/world.json')) };
let fails = 0, passes = 0;
function check(name, cond, detail = '') { if (cond) passes++; else fails++; console.log(`${cond ? '  PASS' : '  FAIL'} ${name}${detail ? '  [' + detail + ']' : ''}`); }
const section = s => console.log('\n== ' + s);
const med = a => { const s = [...a].sort((x, y) => x - y); return s[s.length >> 1]; };
const mean = a => a.reduce((x, y) => x + y, 0) / Math.max(1, a.length);
const clubByName = (G, n) => Object.values(G.clubs).find(c => c.name === n);
const players = G => Object.values(G.players);
function integrity(G) {
  const seen = new Set(); let bad = 0, tiny = 0, huge = 0;
  for (const c of Object.values(G.clubs)) {
    if (c.playerIds.length < 16) tiny++; if (c.playerIds.length > 36) huge++;
    for (const id of c.playerIds) { if (seen.has(id)) bad++; seen.add(id); const p = G.players[id]; if (!p || p.clubId !== c.id) bad++; }
  }
  for (const p of players(G)) if (p.clubId != null && !seen.has(p.id)) bad++;
  return { bad, tiny, huge };
}

// ============================================================ A. valuation
section('A. Valuation and wages');
let G = newGame(data, { userClubId: clubByName(newGame(data, { seed: 1 }), 'Arsenal').id, seed: 11 });
const P = players(G);
let t0 = Date.now(); V.weekly(G); const wk = Date.now() - t0;
check('valuation.weekly < 150 ms for all players', wk < 150, wk + ' ms');
console.log('  Top 20 values:');
for (const p of [...P].sort((a, b) => b.value - a.value).slice(0, 20)) console.log(`    ${p.name.padEnd(22)} ${ovr(p)}/${p.pot} age ${ageOf(p, G.date)} ${p.pos.padEnd(3)} ${fmtMoney(p.value).padStart(7)}  wage ${fmtMoney(p.contract.wage)}/w  ${G.clubs[p.clubId].name}`);
const top = [...P].sort((a, b) => b.value - a.value).slice(0, 12).map(p => p.name).join(' ');
check('elite names at the top (Mbappe/Haaland/Yamal/Bellingham)', ['Mbapp', 'Haaland', 'Yamal', 'Bellingham'].every(n => top.includes(n)));
const prime = P.filter(p => { const a = ageOf(p, G.date); return a >= 24 && a <= 29 && p.pos !== 'GK' && G.leagues[G.clubs[p.clubId].leagueId].reputation >= 80; });
const bandMed = o => med(prime.filter(p => Math.abs(ovr(p) - o) <= 1 && V.marketValue(G, { ...p, contract: { ...p.contract, until: '2030-06-30' } }) > 0).map(p => V.marketValue(G, { ...p, contract: { ...p.contract, until: '2030-06-30' } })));
console.log('  Median value of prime outfield players in top-5-ish leagues (long contract), by OVR:');
const tgt = { 88: [90e6, 140e6], 85: [50e6, 80e6], 80: [22e6, 40e6], 75: [7e6, 14e6], 70: [1.8e6, 4.5e6], 65: [0.5e6, 1.3e6] };
for (const [o, [lo, hi]] of Object.entries(tgt)) { const m = bandMed(+o); console.log(`    ${o}: ${fmtMoney(m || 0)}`); check(`value at OVR ${o} within ${fmtMoney(lo)}-${fmtMoney(hi)}`, m >= lo && m <= hi, fmtMoney(m || 0)); }
const probe = { ...P.find(p => p.pos === 'CM' && ovr(p) >= 70 && ovr(p) <= 74), id: -1 };
const mk = (ov, over) => V.marketValue(G, { ...probe, ...over });
const young = { ...probe, born: '2007-03-01', pot: ovr(probe) + 10 }; const old = { ...probe, born: '1990-03-01' };
check('young high-potential > same player aged 27', V.marketValue(G, young) > V.marketValue(G, { ...probe, born: '1999-03-01', pot: ovr(probe) }) * 1.15);
check('33+ heavily discounted', V.marketValue(G, { ...probe, born: '1992-03-01', pot: ovr(probe) }) < V.marketValue(G, { ...probe, born: '1999-03-01', pot: ovr(probe) }) * 0.55);
check('contract < 1y left discounts value', V.marketValue(G, { ...probe, contract: { ...probe.contract, until: '2027-03-01' } }) < V.marketValue(G, { ...probe, contract: { ...probe.contract, until: '2030-06-30' } }) * 0.85);
check('GK discounted vs outfield at same OVR', mean(P.filter(p => p.pos === 'GK' && ovr(p) >= 78).map(p => p.value / Math.pow(1.2, ovr(p)))) < mean(P.filter(p => p.pos === 'CM' && ovr(p) >= 78).map(p => p.value / Math.pow(1.2, ovr(p)))));
const rv = pos => mean(P.filter(p => p.pos === pos && ovr(p) >= 76 && ovr(p) <= 82 && ageOf(p, G.date) >= 24 && ageOf(p, G.date) <= 29).map(p => Math.log(p.value) - 0.19 * ovr(p)));
check('ST/winger premium vs fullback at same OVR', rv('ST') > rv('LB') && rv('LW') > rv('RB'), rv('ST').toFixed(2) + ' vs ' + rv('LB').toFixed(2));
// the 19yo 78/88 example
const prospect = { ...probe, born: '2007-06-01', pot: 88, pos: 'CM' };
const best78 = P.find(p => ovr(p) === 78 && p.pos === 'CM'); if (best78) { const pv = V.marketValue(G, { ...best78, born: '2007-06-01', pot: 88, contract: { ...best78.contract, until: '2030-06-30' } }); check('19yo 78/88 CM about 35-65M', pv >= 35e6 && pv <= 65e6, fmtMoney(pv)); }
console.log('  ENG1 wages (weekly) by OVR band:');
for (const [lo, hi, a, b] of [[90, 99, 330e3, 520e3], [80, 84, 85e3, 160e3], [70, 74, 22e3, 55e3]]) {
  const w = P.filter(p => { const o = ovr(p); return o >= lo && o <= hi && G.clubs[p.clubId].leagueId === 'ENG1'; }).map(p => p.contract.wage);
  if (w.length) { console.log(`    ${lo}-${hi}: median ${fmtMoney(med(w))} (n=${w.length})`); check(`ENG1 median wage ${lo}-${hi} within ${fmtMoney(a)}-${fmtMoney(b)}`, med(w) >= a && med(w) <= b, fmtMoney(med(w))); }
}
const bills = Object.values(G.clubs).map(c => wageBill(G, c) / c.wageBudget);
check('wage bill within wageBudget for >= 95% of clubs at start (budgets re-based on real bills, ~83% used)', bills.filter(x => x <= 1).length / bills.length >= 0.95 && med(bills) > 0.7, `${bills.filter(x => x <= 1).length}/${bills.length}; median ratio ${med(bills).toFixed(2)}`);
const lw = lid => med(P.filter(p => G.clubs[p.clubId].leagueId === lid && ovr(p) >= 62 && ovr(p) <= 68).map(p => p.contract.wage));
check('wages scale down by league (ENG1 > ESP1 > NED1 > ENG3)', lw('ENG1') > lw('ESP1') && lw('ESP1') > lw('NED1') && lw('NED1') > lw('ENG3'), [lw('ENG1'), lw('ESP1'), lw('NED1'), lw('ENG3')].map(fmtMoney).join(' > '));
const star = P.find(p => p.name === 'Erling Haaland'); const ask = V.askingPrice(G, star), ask2 = (star.listed = true, V.askingPrice(G, star)); star.listed = false;
check('asking price > value for key player; listed discount', ask > star.value && ask2 < ask, `${fmtMoney(star.value)} ask ${fmtMoney(ask)} listed ${fmtMoney(ask2)}`);

// ============================================================ B. contracts
section('B. Contracts');
const yrs = {}; for (const p of P) { const y = p.contract.until.slice(0, 4); yrs[y] = (yrs[y] || 0) + 1; }
console.log('  expiry spread:', JSON.stringify(yrs));
check('expiry spread across 2027-2031', ['2027', '2028', '2029', '2030', '2031'].every(y => yrs[y] > 1200) && !yrs['2026']);
const uc = G.clubs[G.userClubId];
const key = uc.playerIds.map(i => G.players[i]).sort((a, b) => ovr(b) - ovr(a))[3];
let dm = C.renewalDemand(G, key.id); console.log(`  ${key.name} (${ovr(key)}) wants ${fmtMoney(dm.wage)}/w x${dm.years}y (now ${fmtMoney(key.contract.wage)}), willing=${dm.willing}`);
check('renewal demand >= current wage for a key player', dm.wage >= key.contract.wage * 0.95);
let r1 = C.offerRenewal(G, key.id, { wage: Math.round(dm.wage * 0.5), years: 3 }); check('insulting renewal offer refused', !r1.accepted, r1.reason);
G.date = addDays(G.date, 20); delete G.market.neg[key.id];
let r2 = C.offerRenewal(G, key.id, { wage: Math.round(dm.wage * 0.9), years: dm.years }); check('close offer -> counter', !r2.accepted && !!r2.counter, JSON.stringify(r2));
let r3 = C.offerRenewal(G, key.id, { wage: r2.counter.wage, years: r2.counter.years }); check('accepting counter completes renewal', r3.accepted, JSON.stringify(r3.contract || r3));
check('contract extended', key.contract.until > '2028-06-30');
// unwilling star
const rebel = P.filter(p => p.clubId !== G.userClubId && ovr(p) >= 82).find(p => { const d = C.renewalDemand(G, p.id); return d && !d.willing; });
console.log('  star refusing to renew exists:', rebel ? `${rebel.name} at ${G.clubs[rebel.clubId].name} (${C.renewalDemand(G, rebel.id).reason})` : 'none');
check('some stars at smaller clubs refuse to renew', !!rebel);
// free agent signing + expiry
G = newGame(data, { userClubId: clubByName(G, 'Arsenal').id, seed: 12 });
G.date = '2027-06-30'; const exp = P.length; const before = players(G).filter(p => p.contract.until <= '2027-06-30').length;
G.date = '2027-07-01'; const released = C.expire(G);
check('expire(): expiring contracts become free agents (clubId null)', released.length > 0 && released.every(id => G.players[id].clubId == null && G.players[id].contract == null), `${released.length} released of ${before} expiring`);
let ig = integrity(G); check('no duplicates after expiry', ig.bad === 0);
const fa = players(G).filter(p => p.clubId == null).sort((a, b) => ovr(b) - ovr(a))[0];
const sc = clubByName(G, 'Arsenal'); const fd = C.freeAgentDemand(G, fa.id, sc.id);
const sr = C.signFreeAgent(G, fa.id, sc.id, { wage: Math.round(fd.wage * 0.5), years: 2 }); check('free agent refuses low wage with counter', !sr.ok && !!sr.counter, sr.reason);
const lowClub = Object.values(G.clubs).find(c => c.prestige < 55 && G.leagues[c.leagueId].kind === 'playable');
const fa2 = players(G).filter(p => p.clubId == null && ovr(p) < 70).sort((a, b) => ovr(b) - ovr(a))[0];
const fd2 = C.freeAgentDemand(G, fa2.id, lowClub.id); const sr2 = C.signFreeAgent(G, fa2.id, lowClub.id, { wage: fd2.wage, years: fd2.years });
check('free agent signs for a fitting club', sr2.ok, sr2.reason || ''); check('signed player is on club list', lowClub.playerIds.includes(fa2.id) && fa2.clubId === lowClub.id);

// ============================================================ C. retraining
section('C. Retraining');
G = newGame(data, { userClubId: clubByName(G, 'Arsenal').id, seed: 13 });
const rb = G.clubs[G.userClubId].playerIds.map(i => G.players[i]).find(p => p.pos === 'RB');
const rs = RT.startRetrain(G, rb.id, 'RWB'); const rs2 = RT.startRetrain(G, rb.id, 'CB'); const rs3 = RT.startRetrain(G, rb.id, 'ST');
console.log(`  ${rb.name} RB: ->RWB ${JSON.stringify(rs)}  (CB ${JSON.stringify(rs2)} ST ${JSON.stringify(rs3)} rejected: already retraining)`);
check('retrain weeks within 2-8', rs.ok ? rs.weeks >= 2 && rs.weeks <= 8 : rs.reason === 'already_familiar', JSON.stringify(rs));
const cm = G.clubs[G.userClubId].playerIds.map(i => G.players[i]).find(p => p.pos === 'CM');
const near = RT.startRetrain(G, cm.id, 'CDM'), far = RT.startRetrain(G, cm.id + 0, 'ST');
const lw2 = G.clubs[G.userClubId].playerIds.map(i => G.players[i]).find(p => p.pos === 'LW');
const nearW = RT.startRetrain(G, lw2.id, 'LM'); const farW = RT.startRetrain(G, G.clubs[G.userClubId].playerIds.map(i => G.players[i]).find(p => p.pos === 'CB').id, 'ST');
console.log(`  CM->CDM ${near.weeks ?? near.reason}w, LW->LM ${nearW.weeks ?? nearW.reason}w, CB->ST ${farW.weeks}w`);
check('similar position faster than distant one', (nearW.weeks ?? 2) < farW.weeks);
check('goalkeepers cannot retrain', !RT.startRetrain(G, G.clubs[G.userClubId].playerIds.map(i => G.players[i]).find(p => p.pos === 'GK').id, 'CB').ok);
const target = G.players[rb.id].retrain?.pos; const f0 = rb.fam[target]; let done = false;
for (let i = 0; i < 100; i++) { RT.daily(G); G.date = addDays(G.date, 1); if (i === 20) var mid = rb.fam[target]; }
check('familiarity rises gradually to 20', f0 < mid && rb.fam[target] === 20 && !rb.retrain, `${f0} -> ${mid} -> ${rb.fam[target]}`);
check('inbox message when comfortable', G.inbox.some(m => m.type === 'retrain'));
const sp = RT.setPrimaryPosition(G, rb.id, target); check('setPrimaryPosition after retrain', sp.ok && rb.pos === target && rb.alt.includes('RB'));
check('cannot set primary without familiarity', !RT.setPrimaryPosition(G, rb.id, 'ST').ok);

// ============================================================ D. transfers: offers & search
section('D. Offer flow, bids, search');
G = newGame(data, { userClubId: clubByName(G, 'Aston Villa').id, seed: 14 });
const user = G.clubs[G.userClubId];
check('window open on 1 July', T.windowOpen(G));
// search
t0 = Date.now(); let sr0; for (let i = 0; i < 5; i++) sr0 = T.searchPlayers(G, { pos: 'ST', ageMax: 23, ovrMin: 70, sort: 'pot', pageSize: 20 }); const st = (Date.now() - t0) / 5;
check('search returns sorted light rows fast', sr0.rows.length > 0 && st < 60 && sr0.rows[0].potHi >= sr0.rows[sr0.rows.length - 1].potHi, `${st.toFixed(1)} ms, ${sr0.total} hits`);
const txt = T.searchPlayers(G, { text: 'mbappe' }); check('accent-insensitive text search', txt.rows.length >= 1 && txt.rows[0].name.includes('Mbapp'));
const foreign = T.searchPlayers(G, { leagueId: 'ESP1', ageMax: 20, ovrMin: 62, ovrMax: 74, sort: 'pot' }).rows[0];
check('pot range wider outside own league', (foreign.potHi - foreign.potLo) >= 14, `${foreign.name} ${foreign.potLo}-${foreign.potHi}`);
const inLeague = T.searchPlayers(G, { leagueId: 'ENG1', ageMax: 20, ovrMin: 60, ovrMax: 74, sort: 'pot' }).rows.find(r => r.clubId !== user.id);
check('pot range ±4 inside user league', inLeague.potHi - inLeague.potLo <= 8, `${inLeague.potLo}-${inLeague.potHi}`);
const trueIn = [...P].filter(p => true).slice(0, 0);
let contains = true; for (const r of T.searchPlayers(G, { ageMax: 21, ovrMin: 60, pageSize: 100 }).rows) if (G.players[r.id].pot < r.potLo || G.players[r.id].pot > r.potHi) contains = false; check('true potential always inside shown range', contains);
check('free agents filter / expiring filter work', T.searchPlayers(G, { expiring: true, pageSize: 5 }).rows.every(r => r.yearsLeft <= 1) && T.searchPlayers(G, { freeAgents: true }).total === 0);
// buy a player
let target1 = T.searchPlayers(G, { leagueId: 'ENG1', ovrMin: 74, ovrMax: 80, ageMax: 28, hideOwn: true, sort: 'ovr', pageSize: 50 }).rows.find(r => G.clubs[r.clubId].prestige < 80 && r.value < user.transferBudget * 0.3);
const tp = G.players[target1.id]; const seller = G.clubs[tp.clubId];
let mo = T.makeOffer(G, { playerId: tp.id, fee: Math.round(tp.value * 0.5), wage: V.wageDemand(G, tp, user), years: 4 });
check('makeOffer accepted for evaluation', mo.ok, JSON.stringify(mo));
check('duplicate offer refused', T.makeOffer(G, { playerId: tp.id, fee: 1e6 }).reason === 'offer_exists');
G.date = addDays(G.date, 1); T.daily(G);
let off = G.market.offers.find(o => o.id === mo.offerId);
console.log(`  low-ball bid (50% of value) -> ${off.status}`);
check('low-ball bid rejected or countered by selling club', ['rejected_club', 'club_counter'].includes(off.status), off.status);
if (off.status === 'rejected_club') { mo = T.makeOffer(G, { playerId: tp.id, fee: Math.round(V.askingPrice(G, tp) * 1.08), wage: Math.round(V.wageDemand(G, tp, user) * 1.1), years: 4 }); off = G.market.offers.find(o => o.id === mo.offerId); }
else { const r = T.respondToOffer(G, off.id, 'accept'); check('accept counter proceeds', r.ok, JSON.stringify(r)); }
if (off.status === 'pending_club') { G.date = addDays(G.date, 1); T.daily(G); off = G.market.offers.find(o => o.id === off.id); }
if (off.status === 'player_counter') { const r = T.respondToOffer(G, off.id, 'accept'); off = G.market.offers.find(o => o.id === off.id); }
const budget0 = user.transferBudget;
console.log(`  final status: ${off.status} fee ${fmtMoney(off.fee)}`);
check('transfer completes: player at user club, fee paid, contract set', off.status === 'completed' && tp.clubId === user.id && user.playerIds.includes(tp.id) && !seller.playerIds.includes(tp.id) && tp.contract.signed === G.date, off.status);
ig = integrity(G); check('squad lists consistent after user transfer', ig.bad === 0);
check('window closed -> offer refused', (G.date = '2026-10-10', T.makeOffer(G, { playerId: G.players[T.searchPlayers(G, { leagueId: 'ENG1', hideOwn: true }).rows[0].id].id, fee: 1e6 }).reason === 'window_closed'));
G.date = '2026-07-20';
// listing and incoming bids
const sellable = user.playerIds.map(i => G.players[i]).filter(p => !p.lastMove).sort((a, b) => b.value - a.value)[2]; T.listPlayer(G, sellable.id, true);
check('listPlayer flags + lowers asking price', sellable.listed && G.market.listed.includes(sellable.id));
let bidFound = null, guard = 0; const nonUser = {};
while (!bidFound && guard++ < 62) { T.daily(G); G.date = addDays(G.date, 1); if (G.date > '2026-08-31') G.date = '2026-07-01'; bidFound = G.market.offers.find(o => o.direction === 'in' && o.status === 'pending_user'); }
check('AI clubs bid for user players -> urgent inbox with offer action', !!bidFound && G.inbox.some(m => m.urgent && m.action?.kind === 'offer' && m.action.ref === bidFound.id), bidFound ? `${G.clubs[bidFound.buyerId].name} bid ${fmtMoney(bidFound.fee)} for ${G.players[bidFound.playerId].name}` : 'no bid in 62 days');
if (bidFound) {
  const bp = G.players[bidFound.playerId]; const c1 = T.respondToOffer(G, bidFound.id, 'counter', Math.round(bidFound.fee * 1.6));
  check('counter an incoming bid', c1.ok && bidFound.status === 'pending_ai');
  G.date = addDays(G.date, 1); if (G.date > '2026-09-01') G.date = '2026-08-20'; T.daily(G);
  console.log(`  AI response to 160% counter: ${bidFound.status} (fee ${fmtMoney(bidFound.fee)})`);
  check('AI replies to counter (withdraw / meet halfway / accept)', ['withdrawn', 'pending_user', 'completed'].includes(bidFound.status));
  if (bidFound.status === 'pending_user') { const a = T.respondToOffer(G, bidFound.id, 'accept'); check('accept incoming bid sells player', a.ok && bp.clubId === bidFound.buyerId, JSON.stringify(a)); }
  else if (bidFound.status === 'completed') check('sale executed', bp.clubId === bidFound.buyerId);
}
// loans
const prospect2 = user.playerIds.map(i => G.players[i]).sort((a, b) => ovr(a) - ovr(b))[0]; G.date = '2026-07-25';
const lclub = Object.values(G.clubs).find(c => c.prestige < user.prestige - 15 && c.prestige > 55 && c.playerIds.length < 28 && G.leagues[c.leagueId].kind === 'playable');
const lo = T.makeOffer(G, { playerId: prospect2.id, toClubId: lclub.id, type: 'loan', fee: 0, wageShare: 0.5 }); G.date = addDays(G.date, 1); T.daily(G);
const lof = G.market.offers.find(o => o.id === lo.offerId);
console.log(`  loan out ${prospect2.name} to ${lclub.name}: ${lof.status}`);
if (lof.status === 'completed') check('loan: player moved, parent recorded, loan.until = June 30', prospect2.clubId === lclub.id && prospect2.loan.fromClubId === user.id && prospect2.loan.until.endsWith('06-30') && user.loanedOut.includes(prospect2.id));
ig = integrity(G); check('squad lists consistent after loans/sales', ig.bad === 0);

// ============================================================ E. summer window
section('E. Simulated summer window (advanceDay, no user club)');
G = newGame(data, { userClubId: null, seed: 21 });
const pop0 = Object.keys(G.players).length; t0 = Date.now();
let tTr = 0, nTr = 0; const origDaily = T.daily;
while (G.date < '2026-09-03') advanceDay(G);
console.log(`  simulated to ${G.date} in ${Date.now() - t0} ms`);
const H = G.market.history; const cnt = {}; const spend = {};
for (const h of H) { if (h.to == null || h.type === 'release') continue; const l = G.clubs[h.to].leagueId; cnt[h.to] = (cnt[h.to] || 0) + 1; spend[l] = (spend[l] || 0) + h.fee; }
console.log('  league   moves/club  perm.transfers  spend');
for (const lid of ['ENG1', 'ESP1', 'ITA1', 'GER1', 'FRA1', 'POR1', 'NED1', 'TUR1', 'BEL1', 'ENG2']) { const L = G.leagues[lid]; const v = L.clubIds.map(i => cnt[i] || 0); console.log(`  ${lid.padEnd(6)} ${(mean(v)).toFixed(1).padStart(8)}  ${String(H.filter(h => h.type === 'transfer' && G.clubs[h.to]?.leagueId === lid).length).padStart(12)}  ${fmtMoney(spend[lid] || 0)}`); }
const top5 = ['ENG1', 'ESP1', 'ITA1', 'GER1', 'FRA1'].flatMap(l => G.leagues[l].clubIds.map(i => cnt[i] || 0));
check('top-5 league clubs average 2-6 incoming moves', mean(top5) >= 2 && mean(top5) <= 6, mean(top5).toFixed(2));
console.log('  Biggest fees:'); for (const h of H.filter(h => h.type === 'transfer').sort((a, b) => b.fee - a.fee).slice(0, 8)) console.log(`    ${h.name}  ${G.clubs[h.from]?.name} -> ${G.clubs[h.to].name}  ${fmtMoney(h.fee)}`);
const maxFee = Math.max(...H.map(h => h.fee)); check('biggest fee is realistic (60M - 250M)', maxFee >= 60e6 && maxFee <= 250e6, fmtMoney(maxFee));
ig = integrity(G); const sizes = Object.values(G.clubs).map(c => c.playerIds.length);
check('no duplicate players / stale club links', ig.bad === 0, 'bad=' + ig.bad);
check('every club has 16..36 players', Math.min(...sizes) >= 16 && Math.max(...sizes) <= 36, `${Math.min(...sizes)}..${Math.max(...sizes)}`);
check('big deals reported in inbox', G.inbox.some(m => m.type === 'transfer_news'));
check('spending is plausible (ENG1 total 0.8B-4B)', spend.ENG1 >= 8e8 && spend.ENG1 <= 4e9, fmtMoney(spend.ENG1));
check('population stable', Math.abs(Object.keys(G.players).length - pop0) < pop0 * 0.02, `${pop0} -> ${Object.keys(G.players).length}`);
// per-call cost
const G2 = newGame(data, { userClubId: null, seed: 22 }); let tt = 0, nn = 0, mx = 0;
for (let i = 0; i < 70; i++) { const s = Date.now(); T.daily(G2); const d = Date.now() - s; tt += d; nn++; mx = Math.max(mx, d); C.daily(G2); D.daily(G2); G2.date = addDays(G2.date, 1); }
check('transfers.daily averages < 20 ms per call', tt / nn < 20, `avg ${(tt / nn).toFixed(1)} ms, max ${mx} ms`);

// ============================================================ F. managers
section('F. Managers');
G = newGame(data, { userClubId: clubByName(G, 'Aston Villa').id, seed: 31 });
const ms = Object.values(G.managers).filter(m => !m.isUser);
const unemployed = ms.filter(m => m.clubId == null);
check('one manager per club + ~60 unemployed', Object.values(G.clubs).every(c => c.managerId && G.managers[c.managerId]) && unemployed.length >= 55 && unemployed.length <= 70, `${ms.length - unemployed.length} employed, ${unemployed.length} free`);
const sty = (lo, hi) => { const o = {}; for (const c of Object.values(G.clubs)) { if (c.prestige < lo || c.prestige > hi || c.id === G.userClubId) continue; const m = G.managers[c.managerId]; o[m.style] = (o[m.style] || 0) + 1; } return o; };
const eliteSt = sty(80, 100), smallSt = sty(0, 49); console.log('  elite styles', JSON.stringify(eliteSt), '\n  small styles', JSON.stringify(smallSt));
const share = (o, ks) => ks.reduce((a, k) => a + (o[k] || 0), 0) / Math.max(1, Object.values(o).reduce((a, b) => a + b, 0));
check('elite managers mostly possession/gegenpress/pragmatic', share(eliteSt, ['possession', 'gegenpress', 'pragmatic']) >= 0.5);
check('small-club managers mostly counter/direct/park_bus/pragmatic', share(smallSt, ['counter', 'direct', 'park_bus', 'pragmatic']) >= 0.75);
check('manager reputation tracks prestige', mean(Object.values(G.clubs).filter(c => c.id !== G.userClubId).map(c => Math.abs(G.managers[c.managerId].reputation - c.prestige))) < 9);
const nm = G.managers[Object.values(G.clubs).find(c => c.country === 'Germany').managerId]; console.log('  sample German manager name:', nm.name);
const vic = Object.values(G.clubs).find(c => c.id !== G.userClubId && G.leagues[c.leagueId].kind === 'playable'); vic.board.confidence = 10; const oldM = vic.managerId; G.managers[oldM].since = '2025-01-01';
G.date = '2026-08-01'; M.monthly(G); check('AI sacks manager when board confidence < 20 and hires another', vic.managerId !== oldM && !!vic.managerId && G.managers[oldM].clubId == null, `${G.managers[oldM].name} -> ${G.managers[vic.managerId]?.name}`);
// user sacked / unemployed job offers
const ucid = G.userClubId; M.sack(G, ucid); check('sacking the user frees the club (game.js sees managerId != m0)', G.clubs[ucid].managerId !== 'm0'); G.userClubId = null; G.managers.m0.clubId = null;
let offers = 0; for (let i = 0; i < 6; i++) { G.date = addDays(G.date, 31); M.monthly(G); } offers = G.inbox.filter(m => m.type === 'job').length;
check('unemployed user receives job offers', offers > 0, offers + ' offers in 6 months');
const jm = G.inbox.filter(m => m.type === 'job').at(-1); /* newest offer: offers expire after 14 days */ const jc = jm.action.ref; const ap = M.applyForJob(G, jc); const low = Object.values(G.clubs).find(c => c.prestige > 90); const ap2 = M.applyForJob(G, low.id);
console.log(`  apply to offering club ${G.clubs[jc].name}: ${JSON.stringify(ap)}; to ${low.name}: ${JSON.stringify(ap2)}`);
check('top clubs reject low-reputation applicants', !ap2.accepted);
const aj = M.acceptJob(G, jc); check('acceptJob switches user club', aj.ok && G.userClubId === jc && G.clubs[jc].managerId === 'm0' && G.managers.m0.clubId === jc);

// ============================================================ G. development & ageing
section(`G. ${YEARS} simulated years of development / ageing / retirement / regens`);
G = newGame(data, { userClubId: null, seed: 41 });
function fakeMinutes(G) {
  for (const c of Object.values(G.clubs)) {
    const sq = c.playerIds.map(i => G.players[i]).filter(Boolean).sort((a, b) => ovr(b) - ovr(a));
    sq.forEach((p, i) => { if (p.injury) return; const mins = i < 13 ? 360 : i < 18 ? 120 : 0; p.mm = (p.mm || 0) + mins; if (mins) { const r = 6.55 + (i < 13 ? 0.35 : 0.1) + R.normal(0, 0.3) + (ovr(p) - 70) * 0.01; p.rsum = (p.rsum || 0) + r * 4; p.rn = (p.rn || 0) + 4; p.season.apps += 4; p.season.mins += mins; p.season.ratingSum += r * 4; } });
  }
}
function marketDay(G) {
  D.daily(G); RT.daily(G); T.daily(G); C.daily(G);
  G.date = addDays(G.date, 1);
  if (dow(G.date) === 1) { V.weekly(G); D.weekly(G); }
  if (G.date.slice(8) === '01') { fakeMinutes(G); D.monthly(G); M.monthly(G); }
  if (G.date.slice(5) === '07-01') { D.seasonEnd(G); C.expire(G); Y.intake(G); M.seasonEnd(G); G.season++; V.weekly(G); }
}
const snap = G => { const o = players(G).map(p => ovr(p)).sort((a, b) => b - a); return { n: o.length, top20: mean(o.slice(0, 20)), top100: mean(o.slice(0, 100)), top500: mean(o.slice(0, 500)), c90: o.filter(x => x >= 90).length, c85: o.filter(x => x >= 85).length, c80: o.filter(x => x >= 80).length, c75: o.filter(x => x >= 75).length, avg: mean(o) }; };
const s0 = snap(G); const wonder = players(G).filter(p => ageOf(p, G.date) <= 21 && p.pot >= 85).map(p => p.id); const wOvr0 = mean(wonder.map(i => ovr(G.players[i])));
const vets = players(G).filter(p => ageOf(p, G.date) >= 33 && ovr(p) >= 70).map(p => p.id); const vOvr0 = mean(vets.map(i => ovr(G.players[i])));
const prime2 = players(G).filter(p => { const a = ageOf(p, G.date); return a >= 25 && a <= 28 && ovr(p) >= 75; }).map(p => p.id); const mOvr0 = mean(prime2.map(i => ovr(G.players[i])));
const bills0 = mean(Object.values(G.clubs).filter(c => G.leagues[c.leagueId].kind === 'playable').map(c => wageBill(G, c)));
let vAt = null, vAtN = 0; const transfersPerSeason = []; let hist0 = 0; const rows = [];
t0 = Date.now();
for (let y = 1; y <= YEARS; y++) {
  const target = `${2026 + y}-07-01`;
  while (G.date < target) marketDay(G);
  const s = snap(G); const wa = wonder.filter(i => G.players[i]); const va = vets.filter(i => G.players[i]);
  if (y === Math.min(3, YEARS)) { vAt = mean(va.map(i => ovr(G.players[i]))); vAtN = va.length; }
  rows.push(`  y${y}: n=${s.n} top20 ${s.top20.toFixed(1)} top100 ${s.top100.toFixed(1)} top500 ${s.top500.toFixed(1)} | >=90:${s.c90} >=85:${s.c85} >=80:${s.c80} >=75:${s.c75} | wonderkids(${wa.length}) avg ${mean(wa.map(i => ovr(G.players[i]))).toFixed(1)} | vets33+(${va.length}) avg ${mean(va.map(i => ovr(G.players[i]))).toFixed(1)}`);
}
console.log(`  (market-only sim took ${((Date.now() - t0) / 1000).toFixed(1)} s)`);
console.log(`  y0: n=${s0.n} top20 ${s0.top20.toFixed(1)} top100 ${s0.top100.toFixed(1)} top500 ${s0.top500.toFixed(1)} | >=90:${s0.c90} >=85:${s0.c85} >=80:${s0.c80} >=75:${s0.c75} | wonderkids(${wonder.length}) avg ${wOvr0.toFixed(1)} | vets33+(${vets.length}) avg ${vOvr0.toFixed(1)}`);
rows.forEach(r => console.log(r));
const sN = snap(G); const wa = wonder.filter(i => G.players[i]), va = vets.filter(i => G.players[i]), ma = prime2.filter(i => G.players[i]);
check('top-20 average OVR within +/-2 of start', Math.abs(sN.top20 - s0.top20) <= 2, `${s0.top20.toFixed(1)} -> ${sN.top20.toFixed(1)}`);
check('top-100 average OVR within +/-2 of start', Math.abs(sN.top100 - s0.top100) <= 2, `${s0.top100.toFixed(1)} -> ${sN.top100.toFixed(1)}`);
check('top-500 average OVR within +/-2 of start', Math.abs(sN.top500 - s0.top500) <= 2, `${s0.top500.toFixed(1)} -> ${sN.top500.toFixed(1)}`);
check('count of 85+ players within -35%/+45% of start (initial wonderkid wave lifts it)', sN.c85 >= s0.c85 * 0.65 && sN.c85 <= s0.c85 * 1.45, `${s0.c85} -> ${sN.c85}`);
check('overall average OVR stable (+/-1.5)', Math.abs(sN.avg - s0.avg) <= 1.5, `${s0.avg.toFixed(2)} -> ${sN.avg.toFixed(2)}`);
check('young high-potential players grow', mean(wa.map(i => ovr(G.players[i]))) >= wOvr0 + 4, `${wOvr0.toFixed(1)} -> ${mean(wa.map(i => ovr(G.players[i]))).toFixed(1)} (n=${wa.length})`);
check('33+ players decline (cohort after 3 years)', vAt <= vOvr0 - 3, `${vOvr0.toFixed(1)} -> ${vAt.toFixed(1)} (${vAtN}/${vets.length} still playing)`);
check('prime-age (25-28) stars roughly hold level then slide slowly', Math.abs(mean(ma.map(i => ovr(G.players[i]))) - mOvr0) <= 4, `${mOvr0.toFixed(1)} -> ${mean(ma.map(i => ovr(G.players[i]))).toFixed(1)}`);
check('world population stable (+/-3%)', Math.abs(sN.n - s0.n) <= s0.n * 0.03, `${s0.n} -> ${sN.n}`);
while (G.date < `${2026 + YEARS}-09-03`) marketDay(G);
ig = integrity(G); check('squad integrity after the final window (no duplicates, 16-36 per club)', ig.bad === 0 && ig.tiny === 0 && ig.huge === 0, JSON.stringify(ig));
const pot85 = players(G).filter(p => p.generated && p.pot >= 85).length; const regens = players(G).filter(p => p.generated).length;
console.log(`  generated players alive: ${regens}, with pot>=85: ${pot85}; new wonderkids per year ~ ${(pot85 / YEARS).toFixed(0)}`);
check('wonderkids rare among regens (pot>=85 < 8%)', pot85 / Math.max(1, regens) < 0.08, (100 * pot85 / regens).toFixed(2) + '%');
const bills1 = mean(Object.values(G.clubs).filter(c => G.leagues[c.leagueId].kind === 'playable').map(c => wageBill(G, c)));
check(`average wage bill growth over ${YEARS} years < 70% (no runaway wages)`, bills1 / bills0 < 1.7, `${fmtMoney(bills0)} -> ${fmtMoney(bills1)} per club per week`);
const ages = players(G).map(p => ageOf(p, G.date)); check('no one older than 41 remains', Math.max(...ages) <= 41, 'max age ' + Math.max(...ages));
const youngs = players(G).filter(p => p.generated && ageOf(p, G.date) <= 17).length; check('regens created each year', youngs > 1000, youngs + ' aged <= 17');

console.log(`\n${passes} passed, ${fails} failed`);
process.exit(fails ? 1 : 0);
