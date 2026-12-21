// Season rollover (1 July): history, merit money, promotion/relegation, prestige, budgets, resets, next calendar. Owner: WORLD
import { R } from '../core/rng.js';
import { clamp, sum } from '../core/util.js';
import { ovr } from '../engine/ratings.js';
import * as competitions from './competitions.js';
import * as calendar from './calendar.js';
import * as europe from './europe.js';
import * as finance from './finance.js';
import * as board from './board.js';
import * as contracts from './contracts.js';
import * as development from './development.js';
import * as youth from './youth.js';
import * as managers from './managers.js';
import * as transfers from './transfers.js';

const isLeague = L => L && (L.kind === 'playable' || L.kind === 'hidden');
const call = (mod, names, G) => { for (const n of names) if (typeof mod?.[n] === 'function') { mod[n](G); return n; } return null; };

/** Final ranked club ids of a league competition of the finishing season. */
function finalOrder(G, L) {
  const comp = G.comps[`${L.id}-${G.season}`]; if (!comp) return null;
  return comp.final || competitions.table(G, comp.id).map(r => r.clubId);
}

/** Work out promotion/relegation moves for the finishing season. Returns [{clubId, from, to}]. */
export function computeMoves(G) {
  const moves = [];
  for (const L of Object.values(G.leagues)) {
    if (!isLeague(L) || !L.relegateTo) continue;
    const lower = G.leagues[L.relegateTo]; if (!isLeague(lower)) continue;
    const up = finalOrder(G, L), down = finalOrder(G, lower); if (!up || !down) continue;
    const n = Math.min(L.relegationSpots || 0, lower.promotionSpots || 0, down.length, up.length);
    if (n <= 0) continue;
    const rel = up.slice(-n);
    let promo = down.slice(0, lower.playoff ? n - 1 : n);
    if (lower.playoff) {
      let w = G.comps[`${lower.id}PO-${G.season}`]?.winner;
      if (w == null || promo.includes(w)) { const cands = down.slice(n - 1, n + 3); w = R.pick(cands.filter(x => !promo.includes(x)).length ? cands.filter(x => !promo.includes(x)) : down); }
      promo.push(w);
    }
    for (const id of rel) moves.push({ clubId: id, from: L.id, to: lower.id });
    for (const id of promo) moves.push({ clubId: id, from: lower.id, to: L.id });
  }
  return moves;
}

function applyMoves(G, moves) {
  for (const m of moves) {
    const A = G.leagues[m.from], B = G.leagues[m.to], c = G.clubs[m.clubId];
    if (!A || !B || !c) continue;
    A.clubIds = A.clubIds.filter(id => id !== m.clubId);
  }
  for (const m of moves) {
    const B = G.leagues[m.to], c = G.clubs[m.clubId]; if (!B || !c) continue;
    if (!B.clubIds.includes(m.clubId)) B.clubIds.push(m.clubId);
    c.leagueId = m.to; c.country = B.country ?? c.country;
    if (m.clubId === G.userClubId) {
      const up = G.leagues[m.to].tier < G.leagues[m.from].tier;
      competitions.msg(G, { type: 'season', title: up ? `Promoted to the ${B.name}!` : `Relegated to the ${B.name}`, body: up ? 'The club moves up a division next season.' : 'The club drops a division. Expect budget and revenue changes.', urgent: false });
    }
  }
}

function archive(G) {
  const champions = {}, winners = {}, runnersUp = {}, awards = {};
  for (const comp of Object.values(G.comps)) {
    if (comp.winner == null) continue;
    champions[comp.id] = comp.winner; winners[comp.key] = comp.winner;
    if (comp.runnerUp != null) runnersUp[comp.key] = comp.runnerUp;
  }
  for (const L of Object.values(G.leagues)) {
    if (!isLeague(L)) continue;
    const id = `${L.id}-${G.season}`, ts = competitions.topScorers(G, id, 3), ta = competitions.topScorers(G, id, 1, 'a');
    if (G.comps[id]?.final) runnersUp[L.id] = G.comps[id].final[1];
    awards[L.id] = { topScorers: ts, topAssist: ta[0] ?? null };
  }
  const entry = { season: G.season, champions, winners, runnersUp, awards, userClubId: G.userClubId };
  G.history.seasons.push(entry);
  return entry;
}

function prestigeDrift(G, entry) {
  for (const L of Object.values(G.leagues)) {
    if (!isLeague(L)) continue;
    const order = finalOrder(G, L); if (!order) continue;
    const n = order.length;
    const exp = [...order].sort((a, b) => G.clubs[b].prestige - G.clubs[a].prestige);
    order.forEach((id, i) => {
      const c = G.clubs[id]; let d = clamp(((exp.indexOf(id) - i) / n) * 3, -2.5, 2.5);
      if (i === 0) d += 0.8; if (L.relegationSpots && i >= n - L.relegationSpots) d -= 0.7;
      c.prestige = Math.round(clamp(c.prestige + d, 1, 100) * 10) / 10;
    });
  }
  const eu = k => entry.winners[k];
  for (const [k, g] of [['UCL', 1.5], ['UEL', 0.8], ['UECL', 0.5]]) if (eu(k) != null && G.clubs[eu(k)]) G.clubs[eu(k)].prestige = Math.min(100, G.clubs[eu(k)].prestige + g);
  for (const k of ['UCL', 'UEL', 'UECL']) { const ru = entry.runnersUp[k]; if (ru != null && G.clubs[ru]) G.clubs[ru].prestige = Math.min(100, G.clubs[ru].prestige + 0.4); }
}

function resetFinances(G) {
  for (const c of Object.values(G.clubs)) {
    const f = c.seasonFin || finance.blankFin();
    const inc = f.tv + f.gate + f.commercial + f.prize;
    (c.finHistory ||= []).push({ season: G.season, ...f, income: inc, balanceEnd: c.balance }); if (c.finHistory.length > 8) c.finHistory.shift();
    const old = finance.revEst(G, c);
    const L = G.leagues[c.leagueId];
    const base = L && L.kind === 'playable' && inc > 0 ? inc : old;
    c.revEst = Math.round(old * 0.6 + base * 0.4);
    c.wageBudget = Math.round(c.wageBudget * 0.5 + ((c.revEst * 0.58) / 52) * 0.5);
    let tb = 0.2 * c.revEst + 0.1 * Math.max(0, c.balance);
    if (c.balance < 0) tb *= 0.3; if (c.balance < -0.25 * c.revEst) tb = 0;
    c.transferBudget = Math.round(Math.min(tb, 0.45 * c.revEst));
    c.seasonFin = finance.blankFin();
    // owner sink: surplus cash beyond a reserve is paid out as dividends / spent on facilities, keeping the world economy from inflating
    const isUser = c.id === G.userClubId;
    const reserve = (isUser ? 1.5 : 0.45) * c.revEst, share = isUser ? 0.4 : 0.6;
    if (c.balance > reserve) {
      const take = Math.round((c.balance - reserve) * share);
      c.balance -= take; const h = c.finHistory[c.finHistory.length - 1]; if (h) h.dividend = take;
      if (isUser && take > 0) competitions.msg(G, { type: 'finance', title: 'Owners withdraw surplus funds', body: `The ownership group took ${Math.round(take / 1e5) / 10}M of surplus cash as dividends and facility upkeep.` });
    }
  }
}

/** Drop surplus unsigned players (retired / no relevance) so the world file does not grow without bound. History records keep names. */
function pruneFreeAgents(G) {
  const keep = new Set([...(G.market.shortlist || []), ...(G.market.offers || []).map(o => o.playerId)]);
  const fas = Object.values(G.players).filter(p => p.clubId == null && !p.loan && !keep.has(p.id));
  const score = p => ovr(p) + Math.max(0, p.pot - ovr(p)) * 0.5;
  fas.sort((x, y) => score(y) - score(x));
  const FA_KEEP = 450; let n = 0;
  fas.forEach((p, i) => { if (i >= FA_KEEP || p.retiring) { delete G.players[p.id]; n++; } });
  if (n) {
    const alive = i => !!G.players[i];
    for (const k of ['shortlist', 'listed', 'loanList', 'retrain']) if (G.market[k]) G.market[k] = G.market[k].filter(alive);
  }
  return n;
}

function resetPlayers(G) {
  for (const p of Object.values(G.players)) {
    const s = p.season;
    if (s && (s.apps > 0 || s.mins > 0) && p.clubId != null) {
      { const cr = (p.career ||= []); cr.push({ season: G.season, clubId: p.clubId, apps: s.apps, goals: s.goals, assists: s.assists, avgRating: s.apps ? Math.round((s.ratingSum / s.apps) * 100) / 100 : 0 }); if (cr.length > 15) cr.shift(); }
    }
    p.season = { apps: 0, starts: 0, mins: 0, goals: 0, assists: 0, cs: 0, yc: 0, rc: 0, ratingSum: 0, motm: 0 };
    p.bans = {}; p.yellows = {};
  }
}

/** Season rollover, called by game.js on 1 July (G.season is still the finishing season). */
export function rollover(G) {
  const finishing = G.season;
  // 1. board verdicts and merit money
  board.evaluateSeason(G);
  for (const L of Object.values(G.leagues)) {
    if (L.tvPool > 0 && isLeague(L)) { const comp = G.comps[`${L.id}-${finishing}`]; if (comp) finance.payMerit(G, L.id, competitions.table(G, comp.id)); }
  }
  // 2. history & Europe qualification for next season
  const entry = archive(G);
  europe.computeQualification(G);
  const moves = computeMoves(G);
  entry.promoted = moves.filter(m => G.leagues[m.to].tier < G.leagues[m.from].tier).map(m => m.clubId);
  entry.relegated = moves.filter(m => G.leagues[m.to].tier > G.leagues[m.from].tier).map(m => m.clubId);
  prestigeDrift(G, entry);
  europe.rollCoefficients(G);
  // 3. promotion / relegation
  applyMoves(G, moves);
  // 4. finances, players
  resetFinances(G);
  resetPlayers(G);
  // 5. other modules (defensive)
  call(development, ['seasonEnd', 'rollover', 'yearly', 'annual'], G);
  contracts.expire?.(G);
  call(transfers, ['seasonEnd', 'rollover'], G);
  call(managers, ['seasonEnd', 'rollover'], G);
  youth.intake?.(G);
  pruneFreeAgents(G);
  // 6. clear the old season, start the new one
  G.comps = {}; G.fixtures = {}; G.fixturesByDate = {}; G.reports = {};
  G.season = finishing + 1;
  if (G.market) { G.market.offers = (G.market.offers || []).filter(o => o && o.status !== 'expired'); }
  board.setExpectations(G);
  calendar.buildSeason(G);
  const uc = G.userClubId != null ? G.clubs[G.userClubId] : null;
  if (uc) competitions.msg(G, { type: 'season', title: `${G.season}/${String(G.season + 1).slice(2)} season begins`, body: `The board expects: ${uc.board.expectation.replace('_', ' ')}. Transfer budget ${Math.round(uc.transferBudget / 1e5) / 10}M. Pre-season starts now.` });
  return entry;
}
