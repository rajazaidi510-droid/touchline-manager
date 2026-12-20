// Manager pool, AI sackings/hirings, job offers for the user, manager reputation.
import { R } from '../core/rng.js';
import { diffDays, addDays } from '../core/date.js';
import { clamp } from '../core/util.js';
import { pushMsg, pushNews, namePools, clubNat, randomName } from './market_util.js';

const FORMS = {
  possession: ['4-3-3', '4-2-3-1', '4-1-4-1'], gegenpress: ['4-2-3-1', '4-3-3', '4-4-2'], counter: ['4-4-2', '4-2-3-1', '4-3-3'],
  direct: ['4-4-2', '4-4-1-1', '3-5-2'], pragmatic: ['4-2-3-1', '4-4-2', '4-3-3'], wing_play: ['4-4-2', '4-2-3-1', '3-4-3'], park_bus: ['5-3-2', '4-5-1', '4-4-2'],
};
const STYLE_W = {
  elite: { possession: .32, gegenpress: .26, pragmatic: .22, counter: .08, wing_play: .08, direct: .04 },
  mid: { pragmatic: .22, counter: .2, direct: .14, possession: .12, gegenpress: .14, wing_play: .1, park_bus: .08 },
  small: { counter: .25, direct: .2, park_bus: .15, pragmatic: .25, gegenpress: .05, possession: .03, wing_play: .07 },
};
const tier = prestige => (prestige >= 80 ? 'elite' : prestige >= 50 ? 'mid' : 'small');

/** Generate a manager object (not yet registered). */
function makeManager(G, natId, rep, clubId = null) {
  const id = 'm' + G.nextIds.manager++;
  const nm = randomName(G, natId); const t = tier(rep);
  const style = R.weighted(Object.keys(STYLE_W[t]), k => STYLE_W[t][k]);
  const base = 6 + rep / 12;
  const at = () => clamp(Math.round(base + R.normal(0, 2.5)), 1, 20);
  return { id, name: `${nm.first} ${nm.last}`, natId, age: R.int(38, 66), clubId, reputation: Math.round(clamp(rep, 8, 99)), style, flex: Math.round(clamp(R.normal(0.62 + (t === 'elite' ? 0.06 : 0), 0.17), 0.3, 0.95) * 100) / 100,
    attack: at(), defence: at(), youth: at(), manMgmt: at(), preferredFormations: [...FORMS[style]].sort(() => R.next() - 0.5).slice(0, 2 + (R.chance(0.4) ? 1 : 0)), history: clubId != null ? [{ season: G.season, clubId, pos: null, trophies: [] }] : [], isUser: false, since: G.date };
}

/** One AI manager per club plus ~60 unemployed managers. */
export function initPool(G) {
  for (const c of Object.values(G.clubs)) {
    const rep = c.prestige + R.normal(0, 7);
    const m = makeManager(G, clubNat(G, c.id), rep, c.id);
    G.managers[m.id] = m; c.managerId = m.id;
  }
  const nats = Object.keys(namePools(G).first).filter(k => namePools(G).first[k].length > 40);
  for (let i = 0; i < 60; i++) {
    const m = makeManager(G, +R.pick(nats), clamp(R.normal(42, 15), 18, 82));
    G.managers[m.id] = m;
  }
  G.market.vacant = {};
  return true;
}

const pool = G => Object.values(G.managers).filter(m => !m.isUser && m.clubId == null);

/** Best affordable unemployed manager takes the club; returns the manager. */
export function hire(G, clubId) {
  const c = G.clubs[clubId]; if (!c) return null;
  if (c.managerId && G.managers[c.managerId]) return G.managers[c.managerId];
  let cands = pool(G).filter(m => m.reputation <= c.prestige + 10 && m.age < 66 && !(m.lastClubId === clubId && diffDays(m.since, G.date) < 365)).sort((a, b) => b.reputation - a.reputation);
  let m;
  if (cands.length) { const top = cands.slice(0, 5); m = R.weighted(top, x => Math.max(1, x.reputation - top[top.length - 1].reputation + 3)); }
  else { m = makeManager(G, clubNat(G, clubId), Math.max(15, c.prestige - 12)); G.managers[m.id] = m; }
  m.clubId = clubId; m.since = G.date; c.managerId = m.id; m.history.push({ season: G.season, clubId, pos: null, trophies: [] });
  delete G.market.vacant?.[clubId];
  if (G.userClubId != null && (G.clubs[G.userClubId].leagueId === c.leagueId) && G.leagues[c.leagueId].kind === 'playable') pushNews(G, 'manager', `${m.name} appointed as ${c.name} manager`);
  return m;
}

/** Sack the manager of a club (user included); AI replacement is hired unless the vacancy is held open for the user. */
export function sack(G, clubId, { keepVacant = false, silent = false } = {}) {
  const c = G.clubs[clubId]; if (!c || !c.managerId) return null;
  const m = G.managers[c.managerId]; c.managerId = null;
  if (m) {
    m.clubId = null; m.lastClubId = clubId; m.since = G.date; m.reputation = Math.max(5, m.reputation - (m.isUser ? 2 : 1));
    const h = m.history[m.history.length - 1]; if (h && h.clubId === clubId) h.sacked = true;
    if (!silent && !m.isUser && G.userClubId != null && G.clubs[G.userClubId].leagueId === c.leagueId) pushNews(G, 'manager', `${c.name} sack ${m.name}`);
  }
  c.lastSack = G.date;
  if (keepVacant) (G.market.vacant ||= {})[clubId] = G.date; else hire(G, clubId);
  return m;
}

/** Monthly: fill stale vacancies, AI sackings, job offers for the user. */
export function monthly(G) {
  const vac = (G.market.vacant ||= {});
  for (const cid of Object.keys(vac)) { if (diffDays(vac[cid], G.date) >= 28 || !G.clubs[cid]) hire(G, +cid); }
  const user = G.managers[G.userManagerId]; const urep = user ? user.reputation : 30;
  const uc = G.userClubId != null ? G.clubs[G.userClubId] : null;
  for (const c of Object.values(G.clubs)) {
    if (c.id === G.userClubId) continue;
    const m = c.managerId ? G.managers[c.managerId] : null;
    if (!m) { hire(G, c.id); continue; }
    if (c.board && c.board.confidence < 20 && diffDays(m.since || '2000-01-01', G.date) >= 90 && (!c.lastSack || diffDays(c.lastSack, G.date) >= 150)) {
      const interesting = c.prestige <= urep + 10 && c.prestige >= urep - 25 && (G.userClubId == null || (uc && c.prestige > uc.prestige && uc.board.confidence >= 65));
      sack(G, c.id, { keepVacant: interesting && R.chance(0.6) });
    }
  }
  // refill the unemployed pool
  const un = pool(G).length;
  const nats = Object.keys(namePools(G).first).filter(k => namePools(G).first[k].length > 40);
  for (let i = un; i < 50; i++) { const m = makeManager(G, +R.pick(nats), clamp(R.normal(40, 14), 18, 75)); G.managers[m.id] = m; }
  jobOffers(G, { notify: true });
  return true;
}

/** Job offers available to the user: [{clubId, vacant, prestige}]. With notify, offers are also sent to the inbox. */
export function jobOffers(G, { notify = false } = {}) {
  const user = G.managers[G.userManagerId]; if (!user) return [];
  const urep = user.reputation; const uc = G.userClubId != null ? G.clubs[G.userClubId] : null;
  const out = [];
  const add = (c, vacant) => out.push({ clubId: c.id, name: c.name, leagueId: c.leagueId, prestige: c.prestige, vacant });
  const vac = G.market.vacant || {};
  if (!uc) {
    for (const cid of Object.keys(vac)) { const c = G.clubs[cid]; if (c && c.prestige <= urep + 10) add(c, true); }
    if (notify) {
      const extra = Object.values(G.clubs).filter(c => c.managerId !== 'm0' && c.prestige <= urep + 6 && c.prestige >= urep - 30 && G.leagues[c.leagueId].kind !== 'pool' && !out.some(o => o.clubId === c.id));
      for (const c of R.shuffle(extra).slice(0, 3)) if (R.chance(0.5)) add(c, false);
      // clubs approached through the board are described as 'under pressure' only when confidence is low
    }
  } else if (uc.board.confidence >= 70 && urep >= 50 && notify && R.chance(0.12)) {
    const c = R.pick(Object.values(G.clubs).filter(c => c.id !== uc.id && c.prestige >= uc.prestige + 4 && c.prestige <= urep + 10 && G.leagues[c.leagueId].kind === 'playable'));
    if (c) add(c, !c.managerId);
  } else if (!notify) {
    for (const cid of Object.keys(vac)) { const c = G.clubs[cid]; if (c && c.prestige <= urep + 10) add(c, true); }
  }
  const held = (G.market.jobHolds ||= []);
  if (notify) for (const o of out) { if (!held.some(h => h.clubId === o.clubId)) held.push({ clubId: o.clubId, date: G.date }); }
  G.market.jobHolds = held.filter(h => diffDays(h.date, G.date) <= 45 && G.clubs[h.clubId] && G.clubs[h.clubId].managerId !== 'm0');
  if (!notify) for (const h of G.market.jobHolds) if (!out.some(o => o.clubId === h.clubId)) { const c = G.clubs[h.clubId]; out.push({ clubId: c.id, name: c.name, leagueId: c.leagueId, prestige: c.prestige, vacant: !c.managerId }); }
  if (notify) for (const o of out) pushMsg(G, { type: 'job', title: `Job offer: ${o.name}`, body: `${o.name} (${G.leagues[o.leagueId]?.name}) would like to talk to you about becoming their manager${o.vacant ? '' : ' (the board wants a change in the dugout)'}.`, urgent: !uc, action: { kind: 'job', ref: o.clubId } });
  return out;
}

/** Apply for a job: {accepted, reason}. Club needs a vacancy (or a manager under pressure). */
export function applyForJob(G, clubId) {
  const c = G.clubs[clubId]; const user = G.managers[G.userManagerId];
  if (!c || !user) return { accepted: false, reason: 'unknown' };
  if (c.managerId === 'm0') return { accepted: false, reason: 'already_yours' };
  const vacant = !c.managerId || !!G.market.vacant?.[clubId];
  if (!vacant && c.board.confidence >= 40) return { accepted: false, reason: 'no_vacancy' };
  const score = user.reputation - (c.prestige - 12);
  const p = clamp(0.3 + score / 25 + (G.userClubId == null ? 0.1 : 0), 0.02, 0.97);
  const ok = R.chance(p);
  if (!ok) return { accepted: false, reason: score < -15 ? 'reputation_too_low' : 'preferred_other_candidate' };
  return { accepted: true, clubId };
}

/** Take a job: switches the user to the club (displaced manager is sacked). */
export function acceptJob(G, clubId) {
  const c = G.clubs[clubId]; const user = G.managers[G.userManagerId];
  if (!c || !user) return { ok: false, reason: 'unknown' };
  if (G.userClubId === clubId) return { ok: false, reason: 'already_yours' };
  if (G.userClubId != null) { const old = G.clubs[G.userClubId]; if (old.managerId === 'm0') { old.managerId = null; user.clubId = null; hire(G, old.id); } }
  if (c.managerId && c.managerId !== 'm0') { const m = G.managers[c.managerId]; if (m) { m.clubId = null; m.since = G.date; } }
  delete G.market.vacant?.[clubId];
  c.managerId = 'm0'; user.clubId = clubId; user.since = G.date; G.userClubId = clubId;
  user.history.push({ season: G.season, clubId, pos: null, trophies: [] });
  pushMsg(G, { type: 'welcome', title: `Welcome to ${c.name}`, body: `You are the new manager of ${c.name}. The board expects: ${c.board.expectation}.` });
  return { ok: true };
}

/** Season end: manager ageing, reputation from results/trophies, retirements, pool refill. */
export function seasonEnd(G) {
  const last = G.history?.seasons?.[G.history.seasons.length - 1];
  const trophy = {};
  if (last && last.champions) for (const [comp, cid] of Object.entries(last.champions)) {
    const w = /UCL/i.test(comp) ? 6 : /UEL/i.test(comp) ? 3.5 : /UECL/i.test(comp) ? 2.5 : /^[A-Z]{3}1-?/.test(comp) && !/CUP|SUPER/i.test(comp) ? 4 : 1.5;
    (trophy[cid] ||= []).push([comp, w]);
  }
  for (const m of Object.values(G.managers)) {
    m.age++;
    if (m.clubId != null && G.clubs[m.clubId]) {
      const c = G.clubs[m.clubId];
      let d = clamp((c.board.confidence - 55) / 15, -3, 3) + clamp((c.prestige - m.reputation) * 0.05, -1, 1);
      for (const [comp, w] of trophy[c.id] || []) { d += w; const h = m.history[m.history.length - 1]; if (h) h.trophies.push(comp); }
      m.reputation = Math.round(clamp(m.reputation + d, 5, 99));
    } else m.reputation = Math.max(5, m.reputation - 1);
  }
  for (const m of Object.values(G.managers)) {
    if (m.isUser || m.age < 65) continue;
    if (R.chance(Math.min(0.9, (m.age - 64) * 0.15))) {
      const cid = m.clubId; delete G.managers[m.id];
      if (cid != null) { G.clubs[cid].managerId = null; hire(G, cid); }
    }
  }
  return true;
}

/** Decline a job offer (removes an open vacancy hold so the AI fills it). */
export function declineJob(G, clubId) { if (G.market.vacant?.[clubId]) delete G.market.vacant[clubId]; return true; }
