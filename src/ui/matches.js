// Matches (user fixtures/results) and Competitions (tables, rounds, brackets, scorers).
import { h, card, pill, crest, empty, pageTitle, seg, chips } from './dom.js';
import { S, go, club, clubName, userClub, clubFixtures, compName, rerender, ovrOf } from './ctx.js';
import { tableRows, zoneOf, gd, resultText, compsOf } from './helpers.js';
import { fmtShort } from '../core/date.js';
import { competitions, safe } from './api.js';

const ms = { tab: 'up', more: 0 };

export function matchesScreen() {
  const G = S.G, c = userClub();
  if (!c) return empty('You have no club.');
  const all = clubFixtures(c.id);
  const up = all.filter(f => !f.result), past = all.filter(f => f.result).reverse();
  const root = h('div', null, pageTitle('Matches'), h('div', { class: 'pad' }, seg([['up', `Upcoming (${up.length})`], ['past', `Results (${past.length})`]], ms.tab, v => { ms.tab = v; ms.more = 0; rerender(); })));
  const list = ms.tab === 'up' ? up.slice(0, 20) : past.slice(0, 25 + ms.more);
  root.appendChild(h('div', { class: 'card flush list', id: 'fixture-list' }, list.length ? list.map(f => fixtureRow(f, c.id)) : (ms.tab === 'up' ? empty('No upcoming fixtures', 'The next season is drawn in the summer.', null, null, 'calendar') : empty('No results yet', 'Play your first match and the result will show up here.', null, null, 'ball'))));
  if (ms.tab === 'past' && past.length > 25 + ms.more) root.appendChild(h('button', { class: 'btn block', onclick: () => { ms.more += 25; rerender(); } }, 'Show more'));
  return root;
}

export function fixtureRow(f, clubId) {
  const G = S.G, home = f.home === clubId, opp = club(home ? f.away : f.home);
  const r = f.result && resultText(f, clubId);
  const rep = G.reports[f.id];
  return h('div', { class: 'item' + (f.result ? ' chev' : ''), 'data-fid': f.id, onclick: () => { if (f.result) go('/report/' + f.id); else if (f.date === G.date && clubId === G.userClubId) go('/matchday/' + f.id); } },
    h('div', { style: { width: '48px' }, class: 'xs mu' }, fmtShort(f.date)),
    crest(opp),
    h('div', { class: 'grow' }, h('div', { class: 't ell' }, `${home ? '' : '@ '}${opp.name}`), h('div', { class: 's' }, `${compName(f)}${f.round ? ' · ' + f.round : ''}`)),
    r ? h('div', { class: 'r' }, h('span', { class: 'pill ' + ({ W: 'g', D: 'y', L: 'r' }[r.wdl]) }, r.wdl), h('div', { class: 'xs', style: { marginTop: '2px' } }, r.text)) : h('span', { class: 'pill' }, home ? 'H' : 'A'));
}

// ---------- competitions list ----------
export function compsScreen() {
  const G = S.G, c = userClub();
  const comps = Object.values(G.comps);
  const mine = c ? compsOf(c.id) : [];
  const groups = [['Your competitions', mine]];
  const leagues = comps.filter(x => x.type === 'league' && G.leagues[x.leagueId]?.kind === 'playable' && !mine.includes(x));
  groups.push(['Leagues', leagues]);
  groups.push(['Cups & Europe', comps.filter(x => x.type !== 'league' && !mine.includes(x) && (x.clubIds || []).length)]);
  const root = h('div', null, pageTitle('Competitions'));
  groups.forEach(([t, list]) => { if (!list.length) return; root.appendChild(h('div', { class: 'card flush' }, h('div', { style: { padding: '12px 12px 4px' } }, h('h3', null, t)),
    h('div', { class: 'list' }, list.map(x => h('div', { class: 'item chev', 'data-comp': x.id, onclick: () => go('/comp/' + x.id) }, h('div', { class: 'grow' }, h('div', { class: 't' }, x.name), h('div', { class: 's' }, `${x.type}${x.winner != null ? ' · winner: ' + clubName(x.winner) : ''}`)))))));
  });
  if (!comps.length) root.appendChild(empty('No competitions yet (calendar not built).'));
  return root;
}

// ---------- single competition ----------
const cs = {};
function compFixtures(comp) { if (Array.isArray(comp.fixtureIds) && comp.fixtureIds.length) return comp.fixtureIds.map(id => S.G.fixtures[id]).filter(Boolean); return Object.values(S.G.fixtures).filter(f => f.compId === comp.id); }
const baseRound = r => String(r || '').replace(/\s*L[12]$/, '');

export function compScreen(id) {
  const G = S.G, comp = G.comps[id];
  if (!comp) return empty('Competition not found');
  const st = cs[id] ||= { tab: comp.table ? 'table' : 'rounds', round: null };
  const tabs = [];
  if (comp.table || comp.type === 'league') tabs.push(['table', comp.type === 'europe' ? 'League phase' : 'Table']);
  tabs.push(['rounds', comp.type === 'league' ? 'Results' : 'Rounds'], ['scorers', 'Scorers']);
  if (!tabs.find(t => t[0] === st.tab)) st.tab = tabs[0][0];
  const root = h('div', null, pageTitle(comp.name, comp.winner != null ? pill('Winner: ' + clubName(comp.winner), 'g') : null), h('div', { class: 'pad' }, seg(tabs, st.tab, v => { st.tab = v; rerender(); })));
  const body = h('div', { style: { marginTop: '8px' } });
  if (st.tab === 'table') body.appendChild(tableView(comp));
  else if (st.tab === 'rounds') body.appendChild(roundsView(comp, st));
  else body.appendChild(scorersView(comp));
  root.appendChild(body);
  return root;
}

export function tableView(comp, compact) {
  const G = S.G; const rows = tableRows(comp.id);
  if (!rows.length) return empty('No table yet', 'Standings appear once the first round has been played.', null, null, 'trophy');
  const n = rows.length, played = rows.some(r => (r.p || 0) > 0);
  const used = new Set();
  const tbl = h('table', { class: 't', id: 'league-table' },
    h('thead', null, h('tr', null, ['Club', 'P', 'W', 'D', 'L', 'GD', 'Pts', 'Form'].map(x => h('th', { style: { cursor: 'default' } }, x)))),
    h('tbody', null, rows.map((r, i) => { const z = played ? zoneOf(comp, i + 1, n) : null; if (z) used.add(z[0] + '|' + z[1]);
      return h('tr', { class: r.clubId === G.userClubId ? 'me' : '', onclick: () => go('/club/' + r.clubId) },
        h('td', { class: z ? z[0] : '' }, h('span', { class: 'row', style: { gap: '6px', minHeight: 0 } }, crest(club(r.clubId), 16), `${i + 1}. ${clubName(r.clubId)}`)), h('td', null, r.p), h('td', null, r.w), h('td', null, r.d), h('td', null, r.l), h('td', null, gd(r) > 0 ? '+' + gd(r) : gd(r)), h('td', { class: 'b' }, r.pts),
        h('td', null, h('span', { class: 'chips', style: { gap: '2px', flexWrap: 'nowrap' } }, (r.form || []).slice(-5).map(x => h('span', { class: 'pill ' + ({ W: 'g', D: 'y', L: 'r' }[x] || ''), style: { padding: '1px 5px' } }, x)))));
    })));
  const legend = h('div', { class: 'chips', style: { padding: '10px 12px' } }, !played ? h('span', { class: 'xs mu' }, 'Qualification and relegation zones are shown once matches have been played.') : null, [...used].map(u => { const [c, l] = u.split('|'); return h('span', { class: 'xs' }, h('span', { class: c, style: { display: 'inline-block', width: '4px', height: '12px', marginRight: '5px', verticalAlign: 'middle', boxShadow: 'none', background: { z1: '#4da3ff', z2: '#f5a623', z3: '#2ecc71', z4: '#ff5c5c', z5: '#8be34a' }[c] } }), l); }));
  return h('div', { class: 'card flush' }, h('div', { class: 'tw' }, tbl), legend);
}

function roundsView(comp, st) {
  const G = S.G; const fx = compFixtures(comp);
  if (!fx.length) return empty('No fixtures');
  const rounds = []; const first = {};
  fx.forEach(f => { const r = baseRound(f.round) || f.date; if (!(r in first) || f.date < first[r]) first[r] = f.date; });
  Object.keys(first).sort((a, b) => (first[a] < first[b] ? -1 : first[a] > first[b] ? 1 : 0)).forEach(r => rounds.push(r));
  if (!st.round || !rounds.includes(st.round)) {
    // default: the latest round that has a result, else the first
    let pick = rounds[0]; rounds.forEach(r => { if (fx.some(f => (baseRound(f.round) || f.date) === r && f.result)) pick = r; });
    // if that round is fully played and a later one exists, show the next
    const idx = rounds.indexOf(pick); if (idx < rounds.length - 1 && fx.filter(f => (baseRound(f.round) || f.date) === pick).every(f => f.result)) pick = rounds[idx + 1];
    st.round = pick;
  }
  const inRound = fx.filter(f => (baseRound(f.round) || f.date) === st.round).sort((a, b) => (a.date < b.date ? -1 : 1));
  const ties = {}; inRound.forEach(f => { const k = f.tieId != null ? 't' + f.tieId : [f.home, f.away].sort().join('-') + (f.tieId == null && comp.type === 'league' ? '-' + f.id : ''); (ties[k] ||= []).push(f); });
  const wrap = h('div', null,
    h('div', { class: 'scrollx' }, rounds.map(r => h('button', { class: 'chip' + (r === st.round ? ' on' : ''), onclick: () => { st.round = r; rerender(); } }, r))),
    h('div', { class: 'card flush list', id: 'round-list' }, Object.values(ties).map(legs => tieRow(legs))));
  return wrap;
}
function tieRow(legs) {
  const a = legs[0].home, b = legs[0].away;
  const sc = legs.map(f => f.result ? (f.home === a ? `${f.result.hg}-${f.result.ag}` : `${f.result.ag}-${f.result.hg}`) : fmtShort(f.date));
  let agg = null;
  if (legs.length > 1 && legs.every(f => f.result)) { let x = 0, y = 0; legs.forEach(f => { x += f.home === a ? f.result.hg : f.result.ag; y += f.home === a ? f.result.ag : f.result.hg; }); agg = `Agg ${x}-${y}`; }
  const last = legs[legs.length - 1]; const w = last.result?.winner;
  const pens = last.result?.pens ? ` (${last.home === a ? last.result.pens.h + '-' + last.result.pens.a : last.result.pens.a + '-' + last.result.pens.h} pens)` : '';
  return h('div', { class: 'item', onclick: () => { const pl = legs.find(f => f.result); if (pl) go('/report/' + pl.id); } },
    h('div', { class: 'grow' }, h('div', { class: ['t', 'ell'].join(' ') + (w === a ? ' grn' : '') }, clubName(a)), h('div', { class: 't ell' + (w === b ? ' grn' : '') }, clubName(b))),
    h('div', { class: 'r' }, h('div', { class: 'b' }, sc.join('  ')), h('div', { class: 'xs mu' }, [agg, last.result?.et ? 'aet' : '', pens].filter(Boolean).join(' '))));
}

function scorersView(comp) {
  const G = S.G; const ids = new Set(comp.clubIds || []);
  const tops = by => { const r = safe(competitions.topScorers, [G, comp.id, 15, by], []); return Array.isArray(r) ? r : []; };
  const g = tops('g');
  if (g.length) {
    const mk2 = (title, list, key) => h('div', { class: 'card flush' }, h('div', { style: { padding: '12px 12px 4px' } }, h('h3', null, title)), list.length ? h('div', { class: 'list' }, list.map((x, i) => h('div', { class: 'item', onclick: () => go('/player/' + x.playerId) }, h('span', { class: 'mu', style: { width: '20px' } }, i + 1), h('div', { class: 'grow' }, h('div', { class: 't' }, x.name), h('div', { class: 's' }, clubName(x.clubId))), h('b', { style: { fontSize: '18px' } }, x[key])))) : empty('Nothing yet'));
    return h('div', null, mk2('Top scorers', g, 'goals'), mk2('Top assists', tops('a').filter(x => x.assists > 0), 'assists'));
  }
  const ps = Object.values(G.players).filter(p => ids.has(p.clubId));
  const mk = (title, key) => { const top = ps.filter(p => (p.season?.[key] || 0) > 0).sort((a, b) => b.season[key] - a.season[key] || ovrOf(b) - ovrOf(a)).slice(0, 15);
    return h('div', { class: 'card flush' }, h('div', { style: { padding: '12px 12px 4px' } }, h('h3', null, title)), top.length ? h('div', { class: 'list' }, top.map((p, i) => h('div', { class: 'item', onclick: () => go('/player/' + p.id) }, h('span', { class: 'mu', style: { width: '20px' } }, i + 1), h('div', { class: 'grow' }, h('div', { class: 't' }, p.name), h('div', { class: 's' }, clubName(p.clubId))), h('b', { style: { fontSize: '18px' } }, p.season[key])))) : empty('Nothing yet')); };
  return h('div', null, h('div', { class: 'xs mu', style: { margin: '0 2px 8px' } }, 'Season totals across all competitions'), mk('Top scorers', 'goals'), mk('Top assists', 'assists'));
}
