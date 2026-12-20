// Tactics: formation, pitch with slots, role/duty/player pickers, team instructions, set pieces, presets.
import { h, card, rt, pill, chips, seg, toggle, slider, opt, sheet, toast, empty, pageTitle, confirmSheet } from './dom.js';
import { S, go, userClub, ovrOf, dynOf, rerender, nextFixtureOf, unavailable, isInjured, ageOf } from './ctx.js';
import { tactics, safe, formationList, formationByName, rolesForSlot, roleRate, roleName, posRate, describe, PRESETS, MENT, DUTY_NAMES, ratings } from './api.js';
import { famCls } from './player.js';
import { fitCls } from './squad.js';

const ts = { tab: 'bench' };

export function getTactic() {
  const G = S.G, c = userClub(); if (!c) return null;
  if (!c.tactic) c.tactic = safe(tactics.defaultTactic, [G, c.id], null);
  const t = c.tactic;
  if (t) { t.ip ||= {}; t.oop ||= {}; t.takers ||= {}; t.bench ||= []; t.lineup ||= []; }
  return t;
}
const squad = () => userClub().playerIds.map(id => S.G.players[id]).filter(Boolean);
const slotRating = (p, slot) => (p ? (slot.role ? roleRate(p, slot.role, slot.duty) : null) ?? posRate(p, slot.pos) : null);
const short = p => { const n = p.name.split(' '); return n.length > 1 ? n[n.length - 1] : n[0]; };
const roleShort = r => { const n = roleName(r); if (!n) return ''; const w = n.replace(/-/g, ' ').split(' ').filter(Boolean); return w.length > 1 ? w.map(x => x[0].toUpperCase()).join('') : n.slice(0, 5); };
const dutyLabel = d => ({ De: 'DEF', Su: 'SUP', At: 'ATT' }[d] || d || '');

function errs(t) {
  const e = safe(tactics.validateTactic, [S.G, S.G.userClubId, t], []);
  return (Array.isArray(e) ? e : []).map(x => (typeof x === 'string' ? x : x.text || x.message || x.msg || JSON.stringify(x)));
}

export function tacticsScreen() {
  const G = S.G, c = userClub();
  if (!c) return empty('You have no club.');
  const t = getTactic();
  const forms = formationList();
  if (!t || !forms.length) return h('div', null, pageTitle('Tactics'), h('div', { class: 'warn' }, 'The tactics engine is not available yet (no formations returned). Once it is wired, formation, roles and instructions will appear here.'));
  const f = formationByName(t.formation) || forms[0];
  const root = h('div', { id: 'tactics' });
  root.appendChild(pageTitle('Tactics',
    h('button', { class: 'btn sm', id: 'btn-formation', onclick: () => formationSheet(t, forms) }, t.formation + ' ▾'),
    h('button', { class: 'btn sm', id: 'btn-preset', onclick: () => presetSheet(t) }, 'Presets')));
  root.appendChild(h('div', { class: 'row sp', style: { margin: '-4px 2px 10px' } }, h('span', { class: 'sm mu' }, 'Style: ', h('b', { style: { color: 'var(--tx)' } }, describe(t))),
    h('button', { class: 'btn sm', id: 'btn-auto', onclick: () => { const r = safe(tactics.autoPickLineup, [G, c.id, t, { rotate: false, date: G.date }], null); if (r && r.lineup && r !== t) c.tactic = Object.assign(t, r); toast('Best XI picked'); rerender(); } }, 'Auto-pick XI')));
  const ee = errs(t);
  ee.forEach(e => root.appendChild(h('div', { class: 'warn err' }, e)));
  const nf = nextFixtureOf(c.id);
  // pitch
  const ys = f.slots.map(s => s.y), ymin = Math.min(...ys), yspan = Math.max(1, Math.max(...ys) - ymin), y0 = 12, y1 = 84;
  const pitch = h('div', { class: 'pitch', id: 'pitch' }, h('div', { class: 'box t' }), h('div', { class: 'box bt' }));
  f.slots.forEach((fs, i) => {
    const slot = t.slots?.[i] || { pos: fs.pos }; const p = G.players[t.lineup[i]];
    const bad = !p || !!unavailable(p, nf);
    const r = slotRating(p, slot);
    pitch.appendChild(h('div', { class: 'pslot' + (bad ? ' bad' : ''), 'data-slot': i, style: { left: Math.max(9, Math.min(91, fs.x)) + '%', top: (y0 + (fs.y - ymin) / yspan * (y1 - y0)) + '%' }, onclick: () => slotSheet(t, i) },
      h('div', { class: 'dot rt ' + (r == null ? 'z' : r >= 85 ? 'e' : r >= 75 ? 'h' : r >= 65 ? 'g' : r >= 55 ? 'm' : 'l') }, r ?? '?'),
      h('div', { class: 'nm' }, p ? short(p) : 'Empty'),
      h('div', { class: 'rl' }, `${slot.pos} ${roleShort(slot.role)}${slot.duty ? '·' + slot.duty : ''}`)));
  });
  root.appendChild(pitch);
  root.appendChild(h('div', { class: 'xs mu', style: { margin: '6px 2px 12px' } }, 'Tap a player to change player, role and duty. Number = rating in that slot and role.'));
  root.appendChild(seg([['bench', 'Bench'], ['ip', 'In possession'], ['oop', 'Out of poss.'], ['sp', 'Set pieces']], ts.tab, v => { ts.tab = v; rerender(); }));
  const body = h('div', { style: { marginTop: '12px' } });
  if (ts.tab === 'bench') body.appendChild(benchCard(t));
  else if (ts.tab === 'ip') body.appendChild(ipCard(t));
  else if (ts.tab === 'oop') body.appendChild(oopCard(t));
  else body.appendChild(setPieceCard(t));
  root.appendChild(body);
  return root;
}

// ---- formation / preset ----
function formationSheet(t, forms) {
  sheet('Formation', (b, close) => {
    b.appendChild(h('div', { class: 'chips' }, forms.map(f => h('button', { class: 'chip' + (f.name === t.formation ? ' on' : ''), style: { minHeight: '44px', minWidth: '84px', justifyContent: 'center' }, onclick: () => {
      const G = S.G, c = userClub();
      const nt = safe(tactics.defaultTactic, [G, c.id, f.name], null);
      if (!nt) { toast('Could not build that formation'); return; }
      nt.ip = { ...nt.ip, ...t.ip }; nt.oop = { ...nt.oop, ...t.oop }; nt.takers = { ...nt.takers, ...t.takers };
      c.tactic = nt; close(); rerender();
    } }, f.name))));
  });
}
function presetSheet(t) {
  sheet('Tactic presets', (b, close) => {
    b.appendChild(h('p', { class: 'mu sm', style: { marginTop: 0 } }, 'Presets change team instructions only. Your players and roles stay as they are.'));
    Object.entries(PRESETS).forEach(([name, p]) => b.appendChild(h('button', { class: 'btn block', style: { marginBottom: '8px', justifyContent: 'space-between' }, 'data-preset': name, onclick: () => { Object.assign(t.ip, p.ip); Object.assign(t.oop, p.oop); toast(name + ' applied'); close(); rerender(); } },
      h('span', null, name), h('span', { class: 'xs mu' }, `${MENT[p.ip.mentality - 1]} · ${p.oop.block} block · press ${p.oop.press}`))));
  });
}

// ---- slot sheet ----
function assign(t, i, pid) {
  const cur = t.lineup.indexOf(pid);
  if (cur >= 0) { [t.lineup[cur], t.lineup[i]] = [t.lineup[i], t.lineup[cur]]; return; }
  const old = t.lineup[i]; const bi = t.bench.indexOf(pid);
  if (bi >= 0) { if (old != null) t.bench[bi] = old; else t.bench.splice(bi, 1); } else if (old != null && t.bench.length < 9) t.bench.push(old);
  t.lineup[i] = pid;
}
function slotSheet(t, i) {
  const G = S.G, nf = nextFixtureOf(G.userClubId);
  sheet('Slot', (b, close, repaint) => {
    const slot = t.slots[i]; const p = G.players[t.lineup[i]];
    const roles = rolesForSlot(slot.pos);
    const role = roles.find(r => r.id === slot.role);
    b.appendChild(h('div', { class: 'row sp', style: { marginBottom: '6px' } }, h('div', null, h('div', { class: 'b' }, p ? p.name : 'Empty slot'), h('div', { class: 'sm mu' }, `${slot.pos} · ${role?.name || roleName(slot.role)} (${DUTY_NAMES[slot.duty] || slot.duty})`)), p ? rt(slotRating(p, slot), true) : null));
    // role
    if (roles.length) {
      b.appendChild(h('h3', { class: 'mu', style: { fontSize: '12px', textTransform: 'uppercase', margin: '10px 0 6px' } }, 'Role'));
      b.appendChild(h('div', { class: 'chips' }, roles.map(r => {
        const v = p ? roleRate(p, r.id, slot.duty) : null;
        return h('button', { class: 'chip' + (r.id === slot.role ? ' on' : ''), 'data-role': r.id, onclick: () => { slot.role = r.id; if (r.duties && !r.duties.includes(slot.duty)) slot.duty = r.duties.includes('Su') ? 'Su' : r.duties[0]; repaint(); rerender(); } }, r.name, v != null ? h('b', { style: { marginLeft: '6px', opacity: .85 } }, v) : null);
      })));
      b.appendChild(h('h3', { class: 'mu', style: { fontSize: '12px', textTransform: 'uppercase', margin: '12px 0 6px' } }, 'Duty'));
      b.appendChild(h('div', { class: 'chips' }, (role?.duties || ['De', 'Su', 'At']).map(d => { const v = p ? roleRate(p, slot.role, d) : null; return h('button', { class: 'chip' + (d === slot.duty ? ' on' : ''), 'data-duty': d, onclick: () => { slot.duty = d; repaint(); rerender(); } }, DUTY_NAMES[d] || d, v != null ? h('b', { style: { marginLeft: '6px' } }, v) : null); })));
    }
    // players
    b.appendChild(h('h3', { class: 'mu', style: { fontSize: '12px', textTransform: 'uppercase', margin: '14px 0 4px' } }, 'Player (best fit first)'));
    const ps = squad().map(q => ({ q, r: slotRating(q, slot) ?? 0, un: unavailable(q, nf) })).sort((a, b) => (a.un ? 1 : 0) - (b.un ? 1 : 0) || b.r - a.r);
    ps.forEach(({ q, r, un }) => {
      const at = t.lineup.indexOf(q.id), onBench = t.bench.includes(q.id);
      const fam = q.fam?.[ratings.slotToPos(slot.pos)] ?? 0;
      b.appendChild(h('div', { class: 'row', style: { borderTop: '1px solid var(--bd)', opacity: un ? .55 : 1, background: q.id === t.lineup[i] ? 'var(--s2)' : '' }, 'data-pick': q.id, onclick: () => { assign(t, i, q.id); close(); rerender(); } },
        h('span', { class: 'fp ' + famCls(fam), style: { position: 'static', transform: 'none', minWidth: '34px', height: '30px' } }, h('b', null, Math.round(fam))),
        h('div', { class: 'grow' }, h('div', { class: 'b ell' }, q.name), h('div', { class: 'xs mu' }, `${q.pos} · ${ageOf(q)}y · ovr ${ovrOf(q)} · `, h('span', { class: fitCls(q.fitness) }, Math.round(q.fitness) + '%'), un ? h('span', { class: 'red' }, ' · ' + un) : '', at >= 0 && at !== i ? ` · XI (${t.slots[at].pos})` : onBench ? ' · bench' : '')),
        rt(r)));
    });
  });
}

// ---- bench ----
function benchCard(t) {
  const G = S.G, nf = nextFixtureOf(G.userClubId);
  const c = h('div', { class: 'card flush' });
  c.appendChild(h('div', { style: { padding: '12px 12px 4px' } }, h('h3', null, `Bench (${t.bench.length}/9)`, t.bench.length < 9 ? h('button', { class: 'btn sm', onclick: () => addBench(t) }, 'Add') : null)));
  const list = h('div', { class: 'list' });
  t.bench.forEach((id, k) => { const p = G.players[id]; if (!p) return; const un = unavailable(p, nf);
    list.appendChild(h('div', { class: 'item' }, h('div', { class: 'grow' }, h('div', { class: 't' }, p.name), h('div', { class: 's' }, `${p.pos} · ${Math.round(p.fitness)}%`, un ? h('span', { class: 'red' }, ' · ' + un) : '')), rt(ovrOf(p)),
      h('button', { class: 'btn sm', onclick: () => { t.bench.splice(k, 1); rerender(); } }, 'Remove'))); });
  c.appendChild(t.bench.length ? list : empty('Empty bench'));
  return c;
}
function addBench(t) {
  const G = S.G, nf = nextFixtureOf(G.userClubId);
  sheet('Add to bench', (b, close) => {
    squad().filter(p => !t.lineup.includes(p.id) && !t.bench.includes(p.id)).sort((a, z) => ovrOf(z) - ovrOf(a)).forEach(p => {
      const un = unavailable(p, nf);
      b.appendChild(h('div', { class: 'row sp', style: { borderTop: '1px solid var(--bd)', opacity: un ? .5 : 1 }, onclick: () => { if (t.bench.length < 9) t.bench.push(p.id); close(); rerender(); } }, h('div', { class: 'grow' }, h('div', { class: 'b' }, p.name), h('div', { class: 'xs mu' }, p.pos + (un ? ' · ' + un : ''))), rt(ovrOf(p))));
    });
  });
}

// ---- instructions ----
const set = (o, k, v) => { o[k] = v; rerender(); };
function ipCard(t) {
  const ip = t.ip; const c = h('div', { class: 'card' });
  c.appendChild(slider({ label: 'Mentality', min: 1, max: 7, value: ip.mentality || 4, fmt: v => MENT[v - 1], onChange: v => set(ip, 'mentality', v) }));
  c.appendChild(opt('Passing', seg([['short', 'Shorter'], ['mixed', 'Mixed'], ['direct', 'Direct']], ip.passing, v => set(ip, 'passing', v))));
  c.appendChild(opt('Tempo', seg([['low', 'Lower'], ['normal', 'Normal'], ['high', 'Higher']], ip.tempo, v => set(ip, 'tempo', v))));
  c.appendChild(opt('Width', seg([['narrow', 'Narrow'], ['normal', 'Normal'], ['wide', 'Wide']], ip.width, v => set(ip, 'width', v))));
  c.appendChild(opt('Build-up', seg([['playOut', 'Play out'], ['mixed', 'Mixed'], ['longBall', 'Long ball']], ip.buildUp, v => set(ip, 'buildUp', v))));
  c.appendChild(opt('Focus play', seg([['left', 'Left'], ['mixed', 'Mixed'], ['center', 'Centre'], ['right', 'Right']], ip.focus, v => set(ip, 'focus', v))));
  c.appendChild(opt('Crosses', seg([['low', 'Low'], ['mixed', 'Mixed'], ['whipped', 'Whipped'], ['floated', 'Floated']], ip.crosses, v => set(ip, 'crosses', v))));
  [['counter', 'Counter attack'], ['dribbleMore', 'Dribble more'], ['shootOnSight', 'Shoot on sight'], ['workIntoBox', 'Work ball into box'], ['timeWasting', 'Waste time'], ['overlap', 'Overlap']].forEach(([k, l]) => c.appendChild(toggle(l, !!ip[k], v => set(ip, k, v))));
  return c;
}
function oopCard(t) {
  const o = t.oop; const c = h('div', { class: 'card' });
  c.appendChild(opt('Defensive block', seg([['low', 'Low'], ['mid', 'Mid'], ['high', 'High']], o.block, v => set(o, 'block', v))));
  c.appendChild(opt('Defensive line', seg([['deeper', 'Deeper'], ['normal', 'Standard'], ['higher', 'Higher']], o.line, v => set(o, 'line', v))));
  c.appendChild(slider({ label: 'Pressing intensity', min: 1, max: 5, value: o.press || 3, fmt: v => ['Very low', 'Low', 'Medium', 'High', 'Very high'][v - 1], onChange: v => set(o, 'press', v) }));
  c.appendChild(opt('Tackling', seg([['stayOnFeet', 'Stay on feet'], ['normal', 'Normal'], ['getStuckIn', 'Get stuck in']], o.tackling, v => set(o, 'tackling', v))));
  [['offsideTrap', 'Offside trap'], ['counterPress', 'Counter-press'], ['regroup', 'Regroup after losing ball'], ['forceOutside', 'Force opponents outside'], ['preventGKShort', 'Prevent short GK distribution']].forEach(([k, l]) => c.appendChild(toggle(l, !!o[k], v => set(o, k, v))));
  return c;
}
function setPieceCard(t) {
  const G = S.G; const c = h('div', { class: 'card flush list' });
  [['pen', 'Penalties'], ['fk', 'Free kicks'], ['corner', 'Corners'], ['captain', 'Captain']].forEach(([k, l]) => {
    const p = G.players[t.takers[k]];
    c.appendChild(h('div', { class: 'item chev', 'data-taker': k, onclick: () => pickTaker(t, k, l) }, h('div', { class: 'grow' }, h('div', { class: 't' }, l), h('div', { class: 's' }, p ? p.name : 'Automatic'))));
  });
  return c;
}
function pickTaker(t, k, label) {
  const G = S.G;
  const attr = { pen: 'penalties', fk: 'freeKickAccuracy', corner: 'crossing', captain: 'composure' }[k];
  sheet(label + ' taker', (b, close) => {
    b.appendChild(h('button', { class: 'btn block', style: { marginBottom: '8px' }, onclick: () => { delete t.takers[k]; close(); rerender(); } }, 'Automatic'));
    t.lineup.map(id => G.players[id]).filter(Boolean).sort((a, z) => (z.attrs[attr] || 0) - (a.attrs[attr] || 0)).forEach(p => b.appendChild(h('div', { class: 'row sp', style: { borderTop: '1px solid var(--bd)' }, onclick: () => { t.takers[k] = p.id; close(); rerender(); } }, h('div', { class: 'grow b' }, p.name), h('span', { class: 'mu' }, (attr === 'composure' ? 'Composure ' : '') + (p.attrs[attr] || 0)))));
  });
}
