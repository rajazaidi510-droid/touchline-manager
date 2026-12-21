// Youth intake: yearly regens with nationality-based names; also used to top up tiny squads.
import { R } from '../core/rng.js';
import { addDays } from '../core/date.js';
import { clamp } from '../core/util.js';
import { ovr, formulaOvr, defaultFamiliarity, POSITIONS } from '../engine/ratings.js';
import { ageFast as ageOf0 } from './market_util.js';
const ageOf = (p, d) => ageOf0(p.born, d);
import { marketValue, wageDemand } from './valuation.js';
import { pushMsg, untilFor, randomName, namePools, GROUPS, REQUIRED, groupOf } from './market_util.js';

const G2POS = { GK: ['GK'], CB: ['CB'], LB: ['LB', 'LB', 'LWB'], RB: ['RB', 'RB', 'RWB'], DM: ['CDM'], CM: ['CM'], AM: ['CAM'], LW: ['LW', 'LM'], RW: ['RW', 'RM'], ST: ['ST'] };
let TPL = null, TPLG = null, TPLD = null;
function templates(G) {
  if (TPLG === G && TPLD === G.date && TPL) return TPL;
  const t = {};
  for (const id in G.players) {
    const p = G.players[id]; if (p.generated) continue;
    const a = t[p.pos] || (t[p.pos] = []);
    if (a.length < 700) { const f = formulaOvr(p.attrs, p.pos); if (f >= 45 && f <= 80) a.push(p); }
  }
  TPL = t; TPLG = G; TPLD = G.date; return t;
}

let YP = null, YPG = null, YPD = null;
// [ovr, pot, clubPrestige, age] for every player aged <= 18
function youthPool(G) {
  if (YPG === G && YPD === G.date && YP) return YP;
  const out = [];
  for (const id in G.players) {
    const p = G.players[id]; if (p.clubId == null) continue;
    const a = ageOf(p, G.date); if (a > 18 || a < 15) continue;
    out.push([ovr(p), p.pot, G.clubs[p.clubId].prestige, a]);
  }
  YP = out; YPG = G; YPD = G.date; return out;
}

/** Choose a group where the club is thinnest (weighted random). */
function pickGroup(G, c) {
  const cnt = {}; for (const g of GROUPS) cnt[g] = 0;
  for (const id of c.playerIds) { const p = G.players[id]; if (p) cnt[groupOf(p.pos)]++; }
  return R.weighted(GROUPS, g => 0.5 + Math.max(0, REQUIRED[g] + 1 - cnt[g]) * 1.5 + (g === 'GK' ? 0 : 0.5));
}

/** Create one regen (age 15-17) for a club and add him to the squad. Returns the player. */
export function createRegen(G, club, { group = null, fallbackFill = false } = {}) {
  const g = group || pickGroup(G, club);
  const pos = R.pick(G2POS[g]);
  const tpl = templates(G); const list = tpl[pos] || tpl.CM;
  const age = R.int(15, 17);
  const L = G.leagues[club.leagueId]; let target, pot;
  if (R.chance(0.5)) {
    // ovr/pot copied from a real youngster at a club of similar prestige (keeps the talent distribution stable over decades)
    const yt = youthPool(G); const near = yt.filter(y => Math.abs(y[2] - club.prestige) <= 10);
    const src = R.pick(near.length >= 8 ? near : yt);
    target = clamp(Math.round(src[0] + (age - src[3]) * 2.5 + R.int(-2, 2) - (fallbackFill ? 3 : 0)), 38, 78);
    pot = clamp(src[1] + R.int(-2, 2) + (R.chance(0.3) ? 1 : 0), target + 2, 94);
  } else {
    // generic academy graduate: modest potential, wonderkids are rare
    target = clamp(Math.round(41 + 0.14 * club.prestige + 0.1 * (L?.reputation ?? 40) + R.normal(0, 3.2) + (age - 16) * 1.5 - (fallbackFill ? 3 : 0)), 38, 68);
    const q = club.prestige / 100, wk = R.next();
    if (wk < 0.004 + 0.03 * q * q) pot = R.int(82, 92);
    else if (wk < 0.05 + 0.12 * q) pot = target + R.int(12, 24);
    else pot = target + Math.round(3 + 12 * Math.pow(R.next(), 1.5));
    pot = clamp(pot, target + 2, 92);
  }
  // attributes from a template of the same position
  const t = R.pick(list);
  const ft = formulaOvr(t.attrs, pos); const attrs = {};
  const shift = target - ft;
  for (const k in t.attrs) attrs[k] = clamp(Math.round(t.attrs[k] + shift + R.normal(0, 3)), 1, 99);
  if (pos !== 'GK') for (const k of ['gkDiving', 'gkHandling', 'gkKicking', 'gkPositioning', 'gkReflexes']) attrs[k] = R.int(5, 15);
  const fix = target - formulaOvr(attrs, pos);
  if (Math.abs(fix) > 0.6) for (const k in attrs) if (!k.startsWith('gk') || pos === 'GK') attrs[k] = clamp(Math.round(attrs[k] + fix), 1, 99);
  // nationality & name
  const pools = namePools(G); const nc = pools.cnt[club.id] || {};
  let natId = null; let best = -1; for (const n in nc) if (nc[n] > best) { best = nc[n]; natId = +n; }
  if (natId == null) natId = 14;
  if (R.chance(0.28)) { const keys = Object.keys(nc); if (keys.length) natId = +R.weighted(keys, k => nc[k]); }
  const nm = randomName(G, natId);
  const alt = []; if (R.chance(0.35)) { const alts = POSITIONS.filter(x => x !== pos && x !== 'GK' && pos !== 'GK'); if (alts.length) alt.push(R.pick(alts)); }
  const id = G.nextIds.player++;
  const born = addDays(G.date, -(age * 365 + R.int(0, 364)));
  const p = {
    id, first: nm.first, last: nm.last, name: `${nm.first} ${nm.last}`, natId, born, foot: R.chance(0.75) ? 'R' : 'L', wf: R.int(2, 4), sm: R.int(1, 3),
    pos, alt, fam: defaultFamiliarity(pos, alt), attrs, traits: [], ovrOffset: 0, pot, form: 0, ratings: [], fitness: 100, sharpness: 60,
    injury: null, bans: {}, yellows: {}, clubId: club.id, contract: null, loan: null, retrain: null, value: 0,
    season: { apps: 0, starts: 0, mins: 0, goals: 0, assists: 0, cs: 0, yc: 0, rc: 0, ratingSum: 0, motm: 0 },
    career: [], intl: { caps: 0, goals: 0 }, retiring: false, listed: false, generated: true,
  };
  p.contract = { wage: Math.max(100, Math.round(wageDemand(G, p, club) * 0.6 / 50) * 50), until: untilFor(G.date, 3), releaseClause: null, signed: G.date };
  p.value = marketValue(G, p);
  G.players[id] = p; club.playerIds.push(id);
  return p;
}

/** Yearly intake of regens for every club (2-5 per top club; fewer in pool leagues), scaled so the world population stays stable. Returns count created. */
export function intake(G) {
  const clubs = Object.values(G.clubs);
  if (!G.market.popTarget) G.market.popTarget = Object.keys(G.players).length;
  const plan = [];
  let K = 0;
  for (const c of clubs) {
    const L = G.leagues[c.leagueId]; const size = c.playerIds.length;
    let k;
    if (L.kind === 'pool') k = size < 26 ? R.int(1, 2) : 0;
    else if (L.kind === 'playable') k = c.prestige >= 70 ? R.int(3, 5) : R.int(2, 4);
    else k = R.int(2, 3);
    if (size + k > 34) k = Math.max(0, 34 - size);
    plan.push([c, k]); K += k;
  }
  const need = G.market.popTarget - Object.keys(G.players).length;
  const keep = K > 0 ? Math.min(1, Math.max(0.25, need / K)) : 1;
  let n = 0;
  for (const [c, k0] of plan) {
    let k = 0; for (let i = 0; i < k0; i++) if (R.chance(keep)) k++;
    if (c.playerIds.length < 22 && k === 0) k = 1;
    for (let i = 0; i < k; i++) { createRegen(G, c); n++; }
  }
  n += ensureKeepers(G, { includeUser: true });
  if (G.userClubId != null) {
    const uc = G.clubs[G.userClubId];
    const mine = uc.playerIds.map(id => G.players[id]).filter(p => p && p.generated && p.contract.signed === G.date).sort((a, b) => b.pot - a.pot);
    if (mine.length) pushMsg(G, { type: 'youth', title: 'Youth intake', body: `${mine.length} youngsters joined from the academy. Best prospect: ${mine[0].name} (${mine[0].pos}, age ${G.date.slice(0, 4) - mine[0].born.slice(0, 4)}).` });
  }
  return n;
}

/** Every club keeps at least 2 goalkeepers (3 for league clubs with room): generate keeper regens for clubs that are short. Returns count created. */
export function ensureKeepers(G, { includeUser = false } = {}) {
  let n = 0;
  for (const c of Object.values(G.clubs)) {
    if (!includeUser && c.id === G.userClubId) continue;
    let gk = 0; for (const id of c.playerIds) if (G.players[id]?.pos === 'GK') gk++;
    const want = G.leagues[c.leagueId]?.kind === 'pool' ? 2 : (c.playerIds.length <= 28 ? 3 : 2);
    for (; gk < want; gk++) { createRegen(G, c, { group: 'GK', fallbackFill: gk === 0 }); n++; }
  }
  return n;
}
