// International duty: call-ups in break windows, summer tournaments (Euro every 4y from 2028, World Cup from 2030). Owner: WORLD
import { R } from '../core/rng.js';
import { addDays, age as ageOn, month } from '../core/date.js';
import { clamp } from '../core/util.js';
import { ovr } from '../engine/ratings.js';
import { msg } from './competitions.js';

const UEFA_NATIONS = new Set(['Albania', 'Andorra', 'Armenia', 'Austria', 'Azerbaijan', 'Belarus', 'Belgium', 'Bosnia and Herzegovina', 'Bulgaria', 'Croatia', 'Cyprus',
  'Czech Republic', 'Denmark', 'England', 'Montenegro', 'Faroe Islands', 'Finland', 'France', 'North Macedonia', 'Georgia', 'Germany', 'Greece', 'Hungary', 'Iceland',
  'Republic of Ireland', 'Israel', 'Italy', 'Latvia', 'Liechtenstein', 'Lithuania', 'Luxembourg', 'Malta', 'Moldova', 'Holland', 'Northern Ireland', 'Norway', 'Poland',
  'Portugal', 'Romania', 'Russia', 'Scotland', 'Slovakia', 'Slovenia', 'Spain', 'Sweden', 'Switzerland', 'Turkey', 'Ukraine', 'Wales', 'Serbia', 'Kosovo', 'Estonia', 'Gibraltar']);
const INJ = ['Hamstring strain', 'Ankle sprain', 'Knock', 'Calf strain', 'Groin strain', 'Knee ligament sprain'];
const SQUAD = 23, MIN_QUALITY = 14, Q_OVR = 58;

/** Group players by nation: {natId: [{id,o}] sorted by rating} for nations with enough quality players. */
export function nationPools(G) {
  const by = {};
  for (const p of Object.values(G.players)) {
    if (p.natId == null || p.retiring) continue;
    (by[p.natId] ||= []).push({ id: p.id, o: ovr(p) });
  }
  const out = {};
  for (const [n, arr] of Object.entries(by)) {
    arr.sort((a, b) => b.o - a.o);
    if (arr.filter(x => x.o >= Q_OVR).length >= MIN_QUALITY) out[n] = arr;
  }
  return out;
}
const strengthOf = arr => { const t = arr.slice(0, 18); return t.reduce((s, x) => s + x.o, 0) / t.length; };
const goalRate = p => (p.pos === 'ST' ? 0.38 : ['LW', 'RW', 'CAM'].includes(p.pos) ? 0.2 : ['CM', 'LM', 'RM', 'CDM'].includes(p.pos) ? 0.07 : p.pos === 'GK' ? 0 : 0.03);

function squadFor(G, arr, size, available) {
  const sq = [];
  for (const x of arr) { if (sq.length >= size) break; const p = G.players[x.id]; if (p && (!available || !p.injury)) sq.push(x.id); }
  return sq;
}

function applyDuty(G, ids, matches, injRisk) {
  const hurt = [];
  for (const id of ids) {
    const p = G.players[id]; if (!p) continue;
    const played = R.chance(0.8) ? matches : R.chance(0.4) ? Math.max(1, matches - 1) : 0;
    p.intl ||= { caps: 0, goals: 0 };
    p.intl.caps += played;
    for (let i = 0; i < played; i++) if (R.chance(goalRate(p))) p.intl.goals++;
    p.fitness = clamp((p.fitness ?? 100) - (played ? R.int(4, 9) * Math.min(matches, 2) + (matches > 3 ? 8 : 0) : R.int(0, 3)), 20, 100);
    p.sharpness = clamp((p.sharpness ?? 60) + (played ? 4 : -2), 0, 100);
    if (played && !p.injury && R.chance(injRisk * played)) {
      const days = R.int(5, 50);
      p.injury = { type: R.pick(INJ), until: addDays(G.date, days) };
      hurt.push({ id, days });
    }
  }
  return hurt;
}

function tellUser(G, ids, title, tail = '') {
  if (G.userClubId == null) return;
  const mine = ids.filter(id => G.players[id]?.clubId === G.userClubId);
  if (!mine.length) return;
  const list = mine.map(id => `${G.players[id].name} (${G.nations?.[G.players[id].natId] ?? '?'})`).join(', ');
  msg(G, { type: 'intl', title, body: `${list}${tail}` });
}

/** Daily international tasks: break call-ups/returns and tournament simulation. */
export function dayTasks(G) {
  const events = [];
  const info = G.calendarInfo; if (!info) return events;
  const Y = G.season + 1;
  const tournYear = Y % 4 === 0 ? 'EURO' : Y % 4 === 2 ? 'WC' : null;
  for (const w of info.windows) {
    const summer = w.name.startsWith('Summer');
    if (summer && tournYear) continue;
    if (G.date === w.from) {
      const pools = nationPools(G), calls = [];
      for (const arr of Object.values(pools)) calls.push(...squadFor(G, arr, SQUAD, true));
      G.intl = { window: w.name, calls };
      tellUser(G, calls, `International call-ups: ${w.name}`, '. They report for national duty.');
      events.push({ type: 'intl', text: `${w.name} begins` });
    } else if (G.date === w.to && G.intl && G.intl.window === w.name) {
      const hurt = applyDuty(G, G.intl.calls, 2, 0.012);
      const mine = hurt.filter(h => G.players[h.id].clubId === G.userClubId);
      if (mine.length) msg(G, { type: 'injury', title: 'Injured on international duty', body: mine.map(h => `${G.players[h.id].name} (${h.days} days)`).join(', ') });
      G.intl = null; events.push({ type: 'intl', text: `${w.name} ends` });
    }
  }
  if (tournYear && G.date === `${Y}-06-11`) startTournament(G, tournYear, Y);
  if (G.tournament) stepTournament(G);
  return events;
}

// ---------------------------------------------------------------- tournaments
const STAGES = { EURO: ['Group stage', 'Round of 16', 'Quarter-finals', 'Semi-finals', 'Runners-up', 'Winners'], WC: ['Group stage', 'Round of 32', 'Round of 16', 'Quarter-finals', 'Semi-finals', 'Runners-up', 'Winners'] };
const EXIT_DAYS = { EURO: [15, 19, 23, 27, 31], WC: [16, 21, 25, 29, 33, 38] };   // days after Jun 11 on which that stage's losers go home

function simMatch(a, b, S) {
  const p = 1 / (1 + Math.exp(-(S[a] - S[b]) / 4));
  return R.chance(p) ? a : b;
}
function simTournament(nats, S, kind) {
  const size = kind === 'EURO' ? 24 : 48, teams = [...nats].sort((a, b) => S[b] - S[a]).slice(0, size);
  const stage = {}; teams.forEach(t => { stage[t] = 0; });
  const groups = []; const pots = [0, 1, 2, 3].map(i => R.shuffle(teams.slice(i * (size / 4), (i + 1) * (size / 4))));
  for (let g = 0; g < size / 4; g++) groups.push(pots.map(p => p[g]));
  const thirds = [], adv = [];
  for (const grp of groups) {
    const pts = Object.fromEntries(grp.map(t => [t, 0])), gd = Object.fromEntries(grp.map(t => [t, R.next() * 0.1]));
    for (let i = 0; i < 4; i++) for (let j = i + 1; j < 4; j++) {
      const d = S[grp[i]] - S[grp[j]], pd = 0.27, pw = (1 - pd) / (1 + Math.exp(-d / 4)), r = R.next();
      if (r < pw) { pts[grp[i]] += 3; gd[grp[i]]++; gd[grp[j]]--; } else if (r < pw + pd) { pts[grp[i]]++; pts[grp[j]]++; } else { pts[grp[j]] += 3; gd[grp[j]]++; gd[grp[i]]--; }
    }
    const o = [...grp].sort((a, b) => (pts[b] - pts[a]) || (gd[b] - gd[a]));
    adv.push(o[0], o[1]); thirds.push({ t: o[2], p: pts[o[2]], g: gd[o[2]] });
  }
  thirds.sort((a, b) => (b.p - a.p) || (b.g - a.g));
  for (const x of thirds.slice(0, kind === 'EURO' ? 4 : 8)) adv.push(x.t);
  let alive = R.shuffle(adv), s = 1;
  while (alive.length > 1) {
    for (const t of alive) stage[t] = s;
    const next = []; for (let i = 0; i + 1 < alive.length; i += 2) next.push(simMatch(alive[i], alive[i + 1], S));
    alive = next; s++;
  }
  const champ = alive[0]; stage[champ] = STAGES[kind].length - 1;
  // runner-up = last alive finalist: recompute from stage values (finalists had stage == len-2)
  return { teams, stage, champ };
}

function startTournament(G, kind, Y) {
  const pools = nationPools(G), S = {}, nats = [];
  for (const [n, arr] of Object.entries(pools)) {
    const name = G.nations?.[n]; if (kind === 'EURO' && !UEFA_NATIONS.has(name)) continue;
    S[n] = strengthOf(arr); nats.push(n);
  }
  const need = kind === 'EURO' ? 24 : 48;
  if (nats.length < need) return;
  const res = simTournament(nats, S, kind);
  const T = { kind, name: kind === 'EURO' ? `UEFA Euro ${Y}` : `FIFA World Cup ${Y}`, year: Y, start: G.date, stage: res.stage, champ: res.champ, squads: {}, done: {}, ended: false };
  const all = [];
  for (const t of res.teams) { T.squads[t] = squadFor(G, pools[t], 26, false); all.push(...T.squads[t]); }
  G.tournament = T;
  tellUser(G, all, `${T.name}: your players join their national teams`, '. They will be away until their nations are knocked out and will need rest afterwards.');
}

function stepTournament(G) {
  const T = G.tournament, since = Math.round((new Date(G.date + 'T00:00:00Z') - new Date(T.start + 'T00:00:00Z')) / 86400000);
  const days = EXIT_DAYS[T.kind], names = STAGES[T.kind];
  for (const [n, st] of Object.entries(T.stage)) {
    if (T.done[n]) continue;
    const exitDay = days[Math.min(st, days.length - 1)];
    if (since < exitDay) continue;
    T.done[n] = true;
    const ids = T.squads[n] || [], matches = 3 + Math.max(0, st - 1) + (st >= names.length - 2 ? 1 : 0);
    const hurt = applyDuty(G, ids, Math.min(matches, 7), 0.006);
    for (const id of ids) {
      const p = G.players[id]; if (!p) continue;
      const rest = R.int(14, 21);
      p.intlRest = addDays(G.date, rest);   // holiday after the tournament: not available for selection until this date
      p.fitness = clamp((p.fitness ?? 70) - R.int(8, 18), 25, 100);
      p.sharpness = clamp((p.sharpness ?? 60) - R.int(0, 15), 15, 100);
    }
    tellUser(G, ids, `${T.name}: ${G.nations?.[n] ?? 'nation'} ${st >= names.length - 1 ? 'win the tournament' : `exit (${names[st]})`}`, `. Your players are given holiday and return around ${addDays(G.date, 18)}.`);
    const mine = hurt.filter(h => G.players[h.id].clubId === G.userClubId);
    if (mine.length) msg(G, { type: 'injury', title: `${T.name}: injuries`, body: mine.map(h => `${G.players[h.id].name} (${h.days} days)`).join(', ') });
  }
  if (!T.ended && Object.keys(T.done).length >= Object.keys(T.stage).length) {
    T.ended = true;
    const runner = Object.entries(T.stage).find(([, s]) => s === names.length - 2)?.[0];
    (G.history.tournaments ||= []).push({ name: T.name, year: T.year, winner: G.nations?.[T.champ], runnerUp: runner != null ? G.nations?.[runner] : null });
    msg(G, { type: 'news', title: `${G.nations?.[T.champ] ?? 'Unknown'} win ${T.name}`, body: runner != null ? `Beat ${G.nations?.[runner]} in the final.` : '' });
    G.tournament = null;
  }
}
