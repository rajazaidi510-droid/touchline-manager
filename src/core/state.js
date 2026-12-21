// Game creation and persistence.
import { R, hash01 } from './rng.js';
import { age } from './date.js';
import { clamp } from './util.js';
import { formulaOvr, defaultFamiliarity, ovr, ATTR_KEYS, POSITIONS } from '../engine/ratings.js';
import * as tactics from '../engine/tactics.js';
import * as calendar from '../world/calendar.js';
import * as board from '../world/board.js';
import * as valuation from '../world/valuation.js';
import * as managers from '../world/managers.js';
import * as contracts from '../world/contracts.js';

export const START_DATE = '2026-07-01';
export const SAVE_VERSION = 1;

/** Hidden potential for an imported player: young + strong => higher ceiling. Deterministic per player id. */
export function initialPotential(id, cur, ageY) {
  const h = hash01('pot', id), h2 = hash01('pot2', id);
  const room = ageY <= 17 ? [10, 26] : ageY <= 18 ? [9, 23] : ageY <= 19 ? [7, 19] : ageY <= 20 ? [5, 16] : ageY <= 21 ? [4, 13]
    : ageY <= 22 ? [3, 10] : ageY <= 23 ? [2, 7] : ageY <= 24 ? [1, 5] : ageY <= 25 ? [0, 3] : ageY <= 27 ? [0, 1] : [0, 0];
  // skewed: most players land in the lower half of their range, a few are wonderkids
  let g = room[0] + (room[1] - room[0]) * Math.pow(h, 1.6);
  // strong youngsters at big clubs are already outliers: small extra lift
  if (ageY <= 21 && cur >= 75) g += 2 + h2 * 3;
  return clamp(Math.round(cur + g), cur, 97);
}

/** Basic contract when no market module is available. */
function fallbackContract(p, club, league, date) {
  const o = ovr(p), a = age(p.born, date);
  const wage = Math.round(Math.max(800, Math.pow(Math.max(0, o - 45) / 45, 3.2) * 420000 * (league?.wageFactor ?? 0.3)) / 100) * 100;
  const yrs = a >= 33 ? 1 : a >= 30 ? R.int(1, 2) : R.int(1, 5);
  return { wage, until: `${2026 + yrs}-06-30`, releaseClause: null, signed: date };
}

/** Build a brand new game state from data files. */
export function newGame(data, { userClubId = null, managerName = 'You', seed = Date.now(), noSack = false } = {}) {
  R.seed(seed);
  const { players: pdata, world } = data;
  const G = {
    version: SAVE_VERSION, rngState: 0, date: START_DATE, season: 2026,
    userClubId, userManagerId: 'm0',
    nations: world.nations,
    leagues: {}, clubs: {}, players: {}, managers: {}, comps: {}, fixtures: {}, fixturesByDate: {}, reports: {},
    inbox: [], market: { offers: [], history: [], shortlist: [], listed: [], loanList: [] },
    nextIds: { player: 9000000, fixture: 1, offer: 1, msg: 1, manager: 1 },
    history: { seasons: [] }, news: [],
    settings: { autoContinueToMatch: true },
  };
  for (const L of world.leagues) G.leagues[L.id] = { ...L, clubIds: [...L.clubIds] };
  for (const c of world.clubs) {
    G.clubs[c.id] = {
      id: c.id, name: c.name, short: c.short, leagueId: c.leagueId, country: c.country, prestige: c.prestige,
      capacity: c.capacity, ticketPrice: c.ticketPrice, balance: c.balance, transferBudget: c.transferBudget,
      wageBudget: c.wageBudget, managerId: null, playerIds: [], tactic: null, colors: clubColors(c.id), rivals: [],
      board: { expectation: 'mid', confidence: 60 }, seasonFin: { tv: 0, gate: 0, commercial: 0, prize: 0, sales: 0, wages: 0, purchases: 0 },
      euroCoef: 0, strength0: c.strength,
    };
  }
  const K = pdata.attrKeys;
  for (const row of pdata.players) {
    const [id, first, last, common, natId, born, foot, wf, sm, pos, alt, clubId, eaOvr, av, traits, gen] = row;
    if (!G.clubs[clubId]) continue;
    const attrs = {}; K.forEach((k, i) => { attrs[k] = av[i]; });
    const p = {
      id, first, last, name: common || (first && last ? `${first} ${last}` : (last || first)), natId, born, foot, wf, sm, pos, alt,
      fam: defaultFamiliarity(pos, alt), attrs, traits, ovrOffset: 0, pot: 0, form: 0, ratings: [], fitness: 100, sharpness: 70,
      injury: null, bans: {}, yellows: {}, clubId, contract: null, loan: null, retrain: null, value: 0,
      season: { apps: 0, starts: 0, mins: 0, goals: 0, assists: 0, cs: 0, yc: 0, rc: 0, ratingSum: 0, motm: 0 },
      career: [], intl: { caps: 0, goals: 0 }, retiring: false, listed: false, generated: !!gen,
    };
    p.ovrOffset = Math.round((eaOvr - formulaOvr(attrs, pos)) * 10) / 10;
    p.pot = initialPotential(id, eaOvr, age(born, START_DATE));
    G.players[id] = p;
    G.clubs[clubId].playerIds.push(id);
  }
  // contracts & wages
  if (contracts.initContracts(G) == null) {
    for (const p of Object.values(G.players)) {
      const c = G.clubs[p.clubId]; p.contract = fallbackContract(p, c, G.leagues[c.leagueId], G.date);
    }
  }
  if (managers.initPool(G) == null) {
    for (const c of Object.values(G.clubs)) {
      const id = 'm' + G.nextIds.manager++;
      G.managers[id] = { id, name: `Manager ${id}`, natId: 14, age: 50, clubId: c.id, reputation: c.prestige, style: 'pragmatic', flex: 0.6,
        attack: 12, defence: 12, youth: 10, manMgmt: 12, preferredFormations: ['4-2-3-1'], history: [], isUser: false };
      c.managerId = id;
    }
  }
  // real head-coach names where the data has them
  for (const wc of world.clubs) {
    const c = G.clubs[wc.id]; const m = c && G.managers[c.managerId];
    if (wc.manager && m && !m.isUser) m.name = wc.manager;
  }
  // user manager
  G.managers.m0 = { id: 'm0', name: managerName, natId: null, age: 40, clubId: userClubId, reputation: userClubId ? Math.max(30, G.clubs[userClubId].prestige - 15) : 30,
    style: 'pragmatic', flex: 1, attack: 15, defence: 15, youth: 15, manMgmt: 15, preferredFormations: ['4-3-3'], history: [], isUser: true };
  if (userClubId) {
    const c = G.clubs[userClubId];
    if (c.managerId && G.managers[c.managerId]) G.managers[c.managerId].clubId = null; // displaced manager becomes available
    c.managerId = 'm0';
  }
  for (const c of Object.values(G.clubs)) {
    const k = G.leagues[c.leagueId].kind;
    if (k !== 'pool' || true) c.tactic = tactics.defaultTactic(G, c.id) || null;
  }
  G.delegation = { transfers: false, renewals: false, training: false, matches: false };
  G.settings = { noSack: !!noSack };
  G.pendingOpen = null;
  valuation.weekly(G);
  board.setExpectations(G);
  calendar.buildSeason(G);
  G.inbox.push({ id: G.nextIds.msg++, date: G.date, type: 'welcome', title: userClubId ? `Welcome to ${G.clubs[userClubId].name}` : 'Welcome',
    body: userClubId ? `The board expects you to ${({ title: 'win the league', ucl: 'qualify for the Champions League', europe: 'qualify for Europe', top_half: 'finish in the top half', mid: 'finish mid-table', survive: 'avoid relegation', promotion: 'win promotion' })[G.clubs[userClubId].board.expectation] || 'do well'}. Preseason starts now and the summer window is open until 1 September.` : '', read: false });
  G.rngState = R.getState();
  return G;
}

// Stable two-colour palette per club (no real kit data is used).
function clubColors(id) {
  const pal = ['#c8102e', '#034694', '#6cabdd', '#fdb913', '#132257', '#7a263a', '#000000', '#ffffff', '#00a650', '#ef0107', '#004d98', '#a50044', '#ffcd00', '#e30613', '#1b458f', '#670e36'];
  const a = pal[Math.floor(hash01('c1', id) * pal.length)];
  let b = pal[Math.floor(hash01('c2', id) * pal.length)]; if (b === a) b = a === '#ffffff' ? '#000000' : '#ffffff';
  return [a, b];
}

// ---------- persistence ----------
const isBrowser = typeof indexedDB !== 'undefined';
let _db = null;
function idb() {
  if (_db) return Promise.resolve(_db);
  return new Promise((res, rej) => {
    const r = indexedDB.open('touchline', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('saves');
    r.onsuccess = () => { _db = r.result; _db.onclose = () => { _db = null; }; res(_db); }; r.onerror = () => rej(r.error);
  });
}
async function gzip(str) {
  if (typeof CompressionStream === 'undefined') return str;
  const cs = new Blob([str]).stream().pipeThrough(new CompressionStream('gzip'));
  return await new Response(cs).blob();
}
async function gunzip(data) {
  if (typeof data === 'string') return data;
  const ds = data.stream().pipeThrough(new DecompressionStream('gzip'));
  return await new Response(ds).text();
}
/** Save game to a slot (gzip-compressed where supported). */
export async function saveGame(G, slot = 'auto') {
  G.rngState = R.getState();
  const meta = { slot, date: G.date, club: G.userClubId ? G.clubs[G.userClubId].name : 'Unemployed', manager: G.managers[G.userManagerId]?.name, savedAt: new Date().toISOString() };
  const json = JSON.stringify(packState(G));
  if (isBrowser) {
    const body = await gzip(json);
    const db = await idb();
    await new Promise((res, rej) => { const tx = db.transaction('saves', 'readwrite'); tx.objectStore('saves').put({ meta, json: body }, slot); tx.oncomplete = res; tx.onerror = () => rej(tx.error); });
  } else {
    const fs = await import('node:fs'); const zlib = await import('node:zlib');
    fs.mkdirSync('saves', { recursive: true }); fs.writeFileSync(`saves/${slot}.json.gz`, zlib.gzipSync(JSON.stringify({ meta, json })));
  }
  return meta;
}
/** Load game from a slot. */
export async function loadGame(slot = 'auto') {
  let rec;
  if (isBrowser) {
    const db = await idb();
    rec = await new Promise((res, rej) => { const r = db.transaction('saves').objectStore('saves').get(slot); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
    if (rec) rec = { meta: rec.meta, json: await gunzip(rec.json) };
  } else {
    const fs = await import('node:fs'); const zlib = await import('node:zlib');
    if (!fs.existsSync(`saves/${slot}.json.gz`)) return null; rec = JSON.parse(zlib.gunzipSync(fs.readFileSync(`saves/${slot}.json.gz`)).toString());
  }
  if (!rec) return null;
  let G;
  try { G = unpackState(JSON.parse(rec.json)); } catch (e) { throw new Error('This save file is damaged and cannot be loaded.'); }
  if (!G || !G.players || !G.clubs || !G.date) throw new Error('This save file is damaged and cannot be loaded.');
  R.setState(G.rngState);
  if (!G.delegation) G.delegation = { transfers: false, renewals: false, training: false, matches: false };
  if (G.pendingOpen === undefined) G.pendingOpen = null;
  if (!G.settings) G.settings = { noSack: false };
  return G;
}
/** List save metadata. */
export async function listSaves() {
  if (isBrowser) {
    const db = await idb();
    return new Promise((res, rej) => { const out = []; const r = db.transaction('saves').objectStore('saves').openCursor(); r.onsuccess = () => { const c = r.result; if (c) { out.push(c.value.meta); c.continue(); } else res(out); }; r.onerror = () => rej(r.error); });
  }
  const fs = await import('node:fs'); const zlib = await import('node:zlib'); if (!fs.existsSync('saves')) return [];
  return fs.readdirSync('saves').filter(f => f.endsWith('.json.gz')).map(f => JSON.parse(zlib.gunzipSync(fs.readFileSync('saves/' + f)).toString()).meta);
}
/** Delete a save. */
export async function deleteSave(slot) {
  if (isBrowser) { const db = await idb(); return new Promise(res => { const tx = db.transaction('saves', 'readwrite'); tx.objectStore('saves').delete(slot); tx.oncomplete = res; }); }
  const fs = await import('node:fs'); try { fs.unlinkSync(`saves/${slot}.json.gz`); } catch {}
}

// ---------- compact save encoding ----------
// Player attribute / familiarity / season-stat objects are stored as arrays in a fixed key order
// (cuts the save roughly in half and makes JSON.stringify much faster on phones).
const SEASON_KEYS = ['apps', 'starts', 'mins', 'goals', 'assists', 'cs', 'yc', 'rc', 'ratingSum', 'motm'];
const sameKeys = (o, keys) => { if (!o || typeof o !== 'object' || Array.isArray(o)) return false; let n = 0; for (const k in o) { n++; } if (n !== keys.length) return false; for (const k of keys) if (!(k in o)) return false; return true; };
function packState(G) {
  const players = {};
  for (const id in G.players) {
    const p = G.players[id]; const q = { ...p };
    if (sameKeys(p.attrs, ATTR_KEYS)) q.attrs = ATTR_KEYS.map(k => p.attrs[k]);
    if (sameKeys(p.fam, POSITIONS)) q.fam = POSITIONS.map(k => p.fam[k]);
    if (sameKeys(p.season, SEASON_KEYS)) q.season = SEASON_KEYS.map(k => p.season[k]);
    players[id] = q;
  }
  return { ...G, players, __pack: { v: 1, attrs: ATTR_KEYS, fam: POSITIONS, season: SEASON_KEYS } };
}
function unpackState(G) {
  const pk = G && G.__pack; if (!pk) return G;
  const obj = (arr, keys) => { const o = {}; keys.forEach((k, i) => { o[k] = arr[i]; }); return o; };
  for (const id in G.players) {
    const p = G.players[id];
    if (Array.isArray(p.attrs)) p.attrs = obj(p.attrs, pk.attrs);
    if (Array.isArray(p.fam)) p.fam = obj(p.fam, pk.fam);
    if (Array.isArray(p.season)) p.season = obj(p.season, pk.season);
  }
  delete G.__pack; return G;
}
