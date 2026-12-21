// Match day (pre-match) and match report (with timed reveal).
import { h, card, pill, crest, empty, toast, busy, tick, matchRt, bar, pageTitle, posBadge } from './dom.js';
import { S, go, club, clubName, userClub, compName, formOf, ovrOf, unavailable, rerender, compGroupOf } from './ctx.js';
import { game, aiTactics, tactics, safe, preview, describe, MENT } from './api.js';
import { posInLeague, ordinal, resultText } from './helpers.js';
import { formPills } from './home.js';
import { autosave, updateChrome } from './actions.js';
import { R } from '../core/rng.js';
import { fmt } from '../core/date.js';
import * as C from './compat.js';
const takeover = new Set();
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

const topAvg = (c, n = 11) => { const v = c.playerIds.map(id => S.G.players[id]).filter(p => p && !(p.injury && p.injury.until > S.G.date)).map(ovrOf).sort((a, b) => b - a).slice(0, n); return v.length ? v.reduce((a, b) => a + b, 0) / v.length : 0; };

export function matchDayScreen(fid) {
  const G = S.G, c = userClub(), f = G.fixtures[fid];
  if (!f || !c) return empty('Fixture not found');
  if (f.result) return reportScreen(fid);
  if (f.home !== c.id && f.away !== c.id) return fixturePreview(f);
  const home = f.home === c.id, opp = club(home ? f.away : f.home);
  const today = f.date === G.date;
  const root = h('div', { id: 'matchday' });
  const mine = posInLeague(c.id), theirs = posInLeague(opp.id);
  const exp = preview(() => aiTactics.chooseMatchTactic(G, opp.id, f));
  const expText = exp ? describe(exp) : null;
  const my = topAvg(c), their = topAvg(opp);
  root.appendChild(h('div', { class: 'card' },
    h('div', { class: 'row sp' }, h('span', { class: 'pill b' }, compName(f)), h('span', { class: 'sm mu' }, `${f.round || ''} · ${fmt(f.date)}`)),
    h('div', { class: 'score', style: { margin: '14px 0' } },
      h('div', { class: 'tm' }, crest(club(f.home)), h('div', { style: { marginTop: '6px' } }, clubName(f.home))),
      h('div', { class: 'mu b' }, 'vs'),
      h('div', { class: 'tm' }, crest(club(f.away)), h('div', { style: { marginTop: '6px' } }, clubName(f.away)))),
    h('div', { class: 'sm mu c' }, `${f.neutral ? 'Neutral venue' : home ? 'Home' : 'Away'} · ${club(f.home).name} stadium${club(f.home).capacity ? ' · ' + club(f.home).capacity.toLocaleString('en-GB') : ''}`),
    f.leg ? h('div', { class: 'sm c', style: { marginTop: '4px' } }, `Leg ${f.leg}`) : null));
  root.appendChild(h('div', { class: 'card' }, h('h3', null, 'Opposition: ' + opp.name),
    h('div', { class: 'kv' },
      h('div', null, h('span', null, 'Recent form'), formPills(formOf(opp.id))),
      h('div', null, h('span', null, 'League position'), h('b', null, theirs ? `${ordinal(theirs.pos)} (${theirs.row.pts} pts)` : '-')),
      h('div', null, h('span', null, 'Best XI avg'), h('b', null, `${their.toFixed(1)} vs your ${my.toFixed(1)}`)),
      h('div', null, h('span', null, 'Manager'), h('b', null, G.managers[opp.managerId]?.name || '-'))),
    expText ? h('div', { class: 'insight', style: { marginTop: '10px' } }, h('b', null, 'Expect: '), expText) : h('div', { class: 'xs mu', style: { marginTop: '8px' } }, 'Opponent setup unavailable'),
    h('div', { class: 'xs mu' }, G.managers[opp.managerId]?.style ? `Manager style: ${String(G.managers[opp.managerId].style).replace('_', ' ')}. Their setup adapts to how you line up.` : '')));
  // lineup
  const t = c.tactic;
  const nf = f;
  const warn = [];
  const errs = t ? safe(tactics.validateTactic, [G, c.id, t], []) : [];
  (Array.isArray(errs) ? errs : []).forEach(e => warn.push(['err', typeof e === 'string' ? e : e.text || e.message || String(e)]));
  const names = [];
  if (t) (t.lineup || []).forEach((id, i) => { const p = G.players[id]; if (!p) return; names.push([t.slots?.[i]?.pos || p.pos, p]); const un = unavailable(p, nf); if (un) warn.push(['err', `${p.name}: ${un}`]); else if (p.fitness < 70) warn.push(['', `${p.name} is tired (${Math.round(p.fitness)}% fit)`]); else if (p.sharpness < 40) warn.push(['', `${p.name} lacks match sharpness (${Math.round(p.sharpness)}%)`]); });
  const hasErr = warn.some(w => w[0] === 'err');
  const dl = C.delegation();
  if (dl.matches && !takeover.has(f.id)) {
    root.appendChild(h('div', { class: 'card', id: 'assistant-card' }, h('h3', null, 'Team selection', h('span', { class: 'pill b' }, 'Delegated')),
      h('div', { class: 'sm' }, 'Your assistant will pick the team and tactic for this match.'),
      h('div', { class: 'row', style: { marginTop: '6px' } }, h('button', { class: 'btn sm', id: 'btn-takeover', onclick: () => { takeover.add(f.id); rerender(); } }, 'Take over this match'), h('button', { class: 'btn sm', onclick: () => go('/staff') }, 'Staff settings'))));
    root.appendChild(h('div', { class: 'actbar' }, h('button', { class: 'btn pri', id: 'btn-play', disabled: !today, onclick: () => playIt(f) }, today ? 'Play Match' : 'Not today')));
    return root;
  }
  root.appendChild(h('div', { class: 'card' }, h('h3', null, 'Your lineup', h('span', { class: 'pill' }, t ? t.formation : '-')),
    t ? miniPitch(t, nf) : empty('No tactic set', 'Open Tactics to pick a formation and your eleven.', 'Edit Tactics', () => go('/tactics'), 'clipboard'),
    t ? h('div', { class: 'xs mu', style: { marginTop: '6px' } }, names.map(([sp, p]) => `${sp} ${p.name.split(' ').pop()}`).join(' · ')) : null,
    t ? h('div', { class: 'sm mu', style: { marginTop: '8px' } }, 'Style: ', describe(t)) : null,
    warn.length ? h('div', { style: { marginTop: '10px' } }, warn.map(([k, w]) => h('div', { class: 'warn ' + k }, w))) : h('div', { class: 'sm grn', style: { marginTop: '8px' } }, 'No fitness or availability concerns.')));
  root.appendChild(h('div', { class: 'actbar' },
    h('button', { class: 'btn', id: 'btn-edit-tactics', onclick: () => go('/tactics') }, 'Edit Tactics'),
    warn.some(w => w[0] === 'err') ? h('button', { class: 'btn', onclick: () => { safe(tactics.autoPickLineup, [G, c.id, t, { date: G.date, fillOnly: true, compGroup: compGroupOf(f) }]); rerender(); } }, 'Fix lineup') : null,
    h('button', { class: 'btn pri', id: 'btn-play', disabled: !today || hasErr, onclick: () => playIt(f) }, !today ? 'Not today' : hasErr ? 'Fix lineup first' : 'Play Match')));
  return root;
}

/** Little pitch with the eleven and red rings for unavailable players. */
function miniPitch(t, fx) {
  const G = S.G; const wrap = h('div', { class: 'mini-pitch', id: 'mini-pitch' });
  (t.slots || []).forEach((slot, i) => {
    const p = G.players[t.lineup[i]];
    let x = slot.x, y = slot.y;
    if (!Number.isFinite(x) || !Number.isFinite(y)) { try { [x, y] = tactics.slotXY(t, i); } catch { x = 50; y = 50; } }
    // pitch drawn landscape: own goal on the left, y runs left to right
    const left = clamp(y, 6, 94), top = clamp(x, 8, 92);
    const bad = !p || !!unavailable(p, fx);
    wrap.appendChild(h('div', { class: 'mp' + (bad ? ' bad' : ''), style: { left: left + '%', top: top + '%' }, title: slot.pos }, h('i', null, p ? Math.round(ovrOf(p)) : '?'), h('span', null, p ? p.name.split(' ').pop() : 'Empty')));
  });
  return wrap;
}

/** Read-only preview of a fixture the user's club is not part of. */
function fixturePreview(f) {
  const G = S.G, hc = club(f.home), ac = club(f.away);
  if (!hc || !ac) return empty('Fixture not found');
  const root = h('div', { id: 'matchday' });
  const side = c => { const p = posInLeague(c.id); return h('div', null, h('div', { class: 'b tx2', style: { marginBottom: '4px' } }, c.name),
    h('div', { class: 'kv', style: { gridTemplateColumns: '1fr' } }, h('div', null, h('span', null, 'Form'), formPills(formOf(c.id))), h('div', null, h('span', null, 'League position'), h('b', null, p ? `${ordinal(p.pos)} (${p.row.pts} pts)` : '-')), h('div', null, h('span', null, 'Best XI avg'), h('b', null, topAvg(c).toFixed(1))), h('div', null, h('span', null, 'Manager'), h('b', null, G.managers[c.managerId]?.name || '-')))); };
  root.appendChild(h('div', { class: 'card' },
    h('div', { class: 'row sp' }, h('span', { class: 'pill b' }, compName(f)), h('span', { class: 'sm mu' }, `${f.round || ''} · ${fmt(f.date)}`)),
    h('div', { class: 'score', style: { margin: '14px 0' } },
      h('div', { class: 'tm', onclick: () => go('/club/' + hc.id) }, crest(hc), h('div', { style: { marginTop: '6px' } }, hc.name)),
      h('div', { class: 'mu b' }, 'vs'),
      h('div', { class: 'tm', onclick: () => go('/club/' + ac.id) }, crest(ac), h('div', { style: { marginTop: '6px' } }, ac.name))),
    h('div', { class: 'sm mu c' }, `${hc.name} stadium${hc.capacity ? ' · ' + hc.capacity.toLocaleString('en-GB') : ''}`)));
  root.appendChild(h('div', { class: 'card' }, h('h3', null, 'Match preview'), h('div', { style: { display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' } }, side(hc), side(ac))));
  root.appendChild(h('div', { class: 'empty' }, 'This is not your fixture, so there is no lineup to set.'));
  return root;
}

async function playIt(f) {
  const G = S.G, c = userClub();
  const b = busy('Playing match…'); await tick(40);
  let rep = null, err = null;
  try {
    R.setState(G.rngState);
    const t = safe(game.prepareUserTactic, [G], null) || c.tactic;
    const dl = C.delegation(), keep = dl.matches;
    if (takeover.has(f.id)) dl.matches = false;
    try { rep = game.playUserMatch(G, f.id, t); } finally { dl.matches = keep; }
    G.rngState = R.getState();
  } catch (e) { console.error(e); err = e; }
  b.done();
  updateChrome();
  if (!rep) { toast(err ? 'Match error: ' + err.message : 'The match engine did not return a result yet', 4000); return; }
  autosave();
  go('/report/' + f.id + '/live');
}

// ---------------- report ----------------
const KEY = new Set(['goal', 'pen_goal', 'own_goal', 'miss_pen', 'red', 'yellow', 'injury', 'tactic']);
const ICON = { goal: '⚽', pen_goal: '⚽ (pen)', own_goal: '⚽ (og)', miss_pen: '✖ pen missed', red: '🟥', yellow: '🟨', sub: '⇄', injury: '✚', chance: '◔', save: '🧤', woodwork: '▯', tactic: '✎' };
const isGoal = e => e.type === 'goal' || e.type === 'pen_goal' || e.type === 'own_goal';

export function reportScreen(fid, live) {
  const G = S.G, f = G.fixtures[fid]; if (!f) return empty('Match not found');
  const rep = G.reports[fid];
  const hc = club(f.home), ac = club(f.away);
  const root = h('div', { id: 'report' });
  if (!f.result && !rep) return empty('This match has not been played yet.');
  const hg = rep ? rep.hg : f.result.hg, ag = rep ? rep.ag : f.result.ag;
  const scoreEl = h('div', { class: 'sc', id: 'score' }, live ? '0 - 0' : `${hg} - ${ag}`);
  const clock = h('div', { class: 'xs mu', id: 'clock' }, live ? "0'" : 'Full time');
  root.appendChild(h('div', { class: 'card' },
    h('div', { class: 'row sp' }, h('span', { class: 'pill b' }, compName(f)), h('span', { class: 'sm mu' }, `${f.round || ''} · ${fmt(f.date)}`)),
    h('div', { class: 'score', style: { margin: '12px 0 4px' } }, h('div', { class: 'tm', onclick: () => go('/club/' + f.home) }, crest(hc), h('div', { style: { marginTop: '6px' } }, hc.name)), h('div', null, scoreEl, clock), h('div', { class: 'tm', onclick: () => go('/club/' + f.away) }, crest(ac), h('div', { style: { marginTop: '6px' } }, ac.name))),
    f.result && (f.result.et || f.result.pens) ? h('div', { class: 'c sm mu' }, (f.result.et ? 'After extra time' : '') + (f.result.pens ? ` · Penalties ${f.result.pens.h}-${f.result.pens.a}` : '')) : null,
    f.tieId || f.leg ? h('div', { class: 'c sm mu' }, 'Leg ' + (f.leg || '')) : null));
  if (!rep) { root.appendChild(h('div', { class: 'warn' }, 'No detailed report was stored for this match.')); return root; }

  const rest = h('div', { style: { display: live ? 'none' : 'block' } });
  // events
  const evs = (rep.events || []).filter(e => e.type !== 'chance' && e.type !== 'save' && e.type !== 'woodwork').sort((a, b) => a.min - b.min);
  const key = evs.filter(e => KEY.has(e.type));
  let showAll = false;
  const evBox = h('div', { id: 'events' });
  const evCard = h('div', { class: 'card' }, h('h3', null, 'Match events', h('button', { class: 'btn sm', onclick: () => { showAll = !showAll; paintEv(); } }, 'Toggle detail')), evBox);
  const rows = [];
  const evRow = e => h('div', { class: 'ev ' + (e.club === f.away ? 'away' : ''), style: { display: live ? 'none' : 'flex' } }, h('span', { class: 'mn' }, e.min + "'"), h('span', null, ICON[e.type] || ''),
    h('span', { class: 'tx' }, e.text || `${G.players[e.player]?.name || ''}${e.assist ? ' (assist ' + (G.players[e.assist]?.name || '') + ')' : ''}`));
  function paintEv() { evBox.textContent = ''; rows.length = 0; const src = showAll ? evs : key; if (!src.length) evBox.appendChild(h('div', { class: 'mu sm' }, 'No key events')); src.forEach(e => { const r = evRow(e); r._e = e; if (live && !done) r.style.display = 'none'; rows.push(r); evBox.appendChild(r); }); }
  let done = !live;
  paintEv();
  root.appendChild(evCard);
  // stats
  const sh = rep.stats?.home || {}, sa = rep.stats?.away || {};
  const cards = (club) => { const y = evs.filter(e => e.type === 'yellow' && e.club === club).length, r = evs.filter(e => e.type === 'red' && e.club === club).length; return [y, r]; };
  const [hy, hr] = cards(f.home), [ay, ar] = cards(f.away);
  const stat = (label, a, b, fmtv = x => x, lowerBetter) => {
    const x = +a || 0, y = +b || 0, tot = x + y || 1;
    return h('div', { class: 'sr' }, h('div', { class: 'lab' }, h('b', null, fmtv(a ?? 0)), h('span', null, label), h('b', null, fmtv(b ?? 0))),
      h('div', { class: 'sbar' }, h('div', null, h('i', { style: { width: (x / tot * 100) + '%' } })), h('div', null, h('i', { style: { width: (y / tot * 100) + '%' } }))));
  };
  rest.appendChild(h('div', { class: 'card' }, h('h3', null, 'Team stats'),
    stat('Possession %', sh.poss, sa.poss, v => Math.round(v)), stat('Shots', sh.shots, sa.shots), stat('Shots on target', sh.sot, sa.sot),
    stat('Expected goals (xG)', sh.xg, sa.xg, v => (+v).toFixed(2)), stat('Passes', sh.passes, sa.passes), stat('Pass accuracy %', sh.passPct, sa.passPct, v => Math.round(v)),
    stat('PPDA (lower = more pressing)', sh.ppda, sa.ppda, v => (+v).toFixed(1)), stat('Corners', sh.corners, sa.corners), stat('Fouls', sh.fouls, sa.fouls),
    stat('Tackles', sh.tackles, sa.tackles), stat('Offsides', sh.offsides, sa.offsides), stat('Big chances', sh.bigChances, sa.bigChances),
    stat('Yellow cards', hy, ay), stat('Red cards', hr, ar)));
  // analysis
  if ((rep.analysis || []).length) rest.appendChild(h('div', { class: 'card' }, h('h3', null, 'Analysis'), rep.analysis.map(a => h('div', { class: 'insight' }, a))));
  // tactics used
  const tu = rep.tacticsUsed;
  if (tu) rest.appendChild(h('div', { class: 'card' }, h('h3', null, 'Tactics used'), ['home', 'away'].map(side => { const x = tu[side] || {}; return h('div', { class: 'row sp', style: { alignItems: 'flex-start' } }, h('b', null, clubName(f[side])), h('span', { class: 'sm', style: { textAlign: 'right' } }, [x.formation, x.label || (x.mentality ? MENT[x.mentality - 1] : ''), x.block ? x.block + ' block' : '', x.press ? 'press ' + x.press : ''].filter(Boolean).join(' · '))); })));
  // ratings
  const sideRatings = side => {
    const l = rep.lineups?.[side] || { xi: [], subsUsed: [] };
    const ids = [...(l.xi || []), ...(l.subsUsed || []).map(s => s.on)];
    const goals = {}, asst = {};
    evs.forEach(e => { if (e.type === 'goal' || e.type === 'pen_goal') { if (e.player) goals[e.player] = (goals[e.player] || 0) + 1; if (e.assist) asst[e.assist] = (asst[e.assist] || 0) + 1; } });
    return h('div', { class: 'card flush' }, h('div', { style: { padding: '12px 12px 4px' } }, h('h3', null, clubName(f[side]) + ' ratings')),
      h('div', { class: 'list' }, ids.map(id => { const p = G.players[id]; if (!p) return null; const r = rep.ratings?.[id]; const subOn = (l.subsUsed || []).find(s => s.on === id);
        return h('div', { class: 'item', onclick: () => go('/player/' + id) }, posBadge(p.pos),
          h('div', { class: 'grow' }, h('div', { class: 't ell' }, p.name, rep.motm === id ? h('span', { class: 'gld' }, ' ★ MOTM') : null), h('div', { class: 's' }, [goals[id] ? '⚽'.repeat(goals[id]) : '', asst[id] ? 'A' + asst[id] : '', subOn ? `on ${subOn.min}'` : ''].filter(Boolean).join(' '))), matchRt(r));
      })));
  };
  rest.appendChild(sideRatings('home')); rest.appendChild(sideRatings('away'));
  root.appendChild(rest);

  if (live) {
    const skip = h('button', { class: 'btn block skipbtn', id: 'btn-skip' }, 'Skip to full time');
    root.insertBefore(skip, evCard);
    let m = 0, timer = null, sH = 0, sA = 0, idx = 0;
    const finish = () => {
      clearInterval(timer); done = true; skip.remove(); scoreEl.textContent = `${hg} - ${ag}`; clock.textContent = 'Full time'; rows.forEach(r => (r.style.display = 'flex')); rest.style.display = 'block';
    };
    const tickFn = () => {
      m++; clock.textContent = Math.min(m, 90) + "'" + (m > 90 ? ' +' + (m - 90) : '');
      rows.forEach(r => { if (r.style.display === 'none' && r._e.min <= m) { r.style.display = 'flex'; if (isGoal(r._e)) { if (r._e.club === f.home) sH++; else sA++; scoreEl.textContent = `${sH} - ${sA}`; } } });
      if (m >= 94) finish();
    };
    timer = setInterval(tickFn, 60);
    skip.addEventListener('click', finish);
    root._stop = () => clearInterval(timer);
  }
  return root;
}
