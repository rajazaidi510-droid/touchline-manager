// Tactics: formation, pitch with slots, role/duty/player pickers, team instructions, set pieces, presets.
import { h, card, rt, pill, chips, seg, toggle, slider, opt, sheet, toast, empty, pageTitle, confirmSheet, posBadge, posGroup } from './dom.js';
import * as C from './compat.js';
import { S, go, userClub, ovrOf, dynOf, rerender, nextFixtureOf, unavailable, isInjured, ageOf } from './ctx.js';
import { tactics, safe, formationList, formationByName, rolesForSlot, roleRate, roleName, posRate, describe, PRESETS, MENT, DUTY_NAMES, ratings } from './api.js';
import { famCls } from './player.js';
import { fitCls } from './squad.js';

const ts = { tab: 'ip', sel: null };
const SNAP = 2.5, SWAP_R = 5, FREE_R = 10;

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
const snap = v => Math.round(v / SNAP) * SNAP;
const clampN = (v, a, b) => Math.max(a, Math.min(b, v));

/** [x, y] of a slot in engine coordinates (y 0 = own goal). */
function xyOf(t, i) {
  if (typeof tactics.slotXY === 'function') { try { return tactics.slotXY(t, i); } catch {} }
  const s = t.slots[i];
  if (Number.isFinite(s.x) && Number.isFinite(s.y)) return [s.x, s.y];
  const f = formationByName(t.formation); const fs = f?.slots?.[i];
  return fs ? [fs.x, 100 - fs.y] : [50, 50];
}
function localSlotFromXY(x, y) {
  if (y < 10) return 'GK'; const l = x < 50;
  if (x < 24 || x > 76) return y < 31 ? (l ? 'LB' : 'RB') : y < 48 ? (l ? 'LWB' : 'RWB') : y < 62 ? (l ? 'LM' : 'RM') : (l ? 'LW' : 'RW');
  if (y < 31) return x < 42 ? 'LCB' : x > 58 ? 'RCB' : 'CB'; if (y < 43) return x < 42 ? 'LDM' : x > 58 ? 'RDM' : 'DM'; if (y < 58) return x < 40 ? 'LCM' : x > 60 ? 'RCM' : 'CM'; if (y < 74) return x < 35 ? 'LAM' : x > 65 ? 'RAM' : 'AM';
  return x < 44 ? 'LST' : x > 56 ? 'RST' : 'ST';
}
const codeFor = (x, y) => (typeof tactics.slotFromXY === 'function' ? tactics.slotFromXY(x, y) : localSlotFromXY(x, y));
/** Make the tactic a free 'Custom' one and move slot i. */
function moveSlot(t, i, x, y) {
  if (typeof tactics.setSlotXY === 'function') { tactics.setSlotXY(t, i, x, y); return; }
  if (t.formation !== 'Custom') { t.slots.forEach((s, k) => { const [px, py] = xyOf(t, k); s.x = px; s.y = py; }); t.formation = 'Custom'; }
  const s = t.slots[i]; s.x = x; s.y = y; const pos = codeFor(x, y);
  if (pos !== s.pos) { s.pos = pos; const rs = rolesForSlot(pos); if (rs.length && !rs.some(r => r.id === s.role)) { s.role = rs[0].id; s.duty = rs[0].duties?.includes('Su') ? 'Su' : rs[0].duties?.[0]; } }
}
const grpOf = pos => posGroup(pos);

function errs(t) {
  const e = safe(tactics.validateTactic, [S.G, S.G.userClubId, t], []);
  return (Array.isArray(e) ? e : []).map(x => (typeof x === 'string' ? x : x.text || x.message || x.msg || JSON.stringify(x)));
}

export function tacticsScreen() {
  const G = S.G, c = userClub();
  if (!c) return empty('You have no club.');
  const t = getTactic();
  const forms = formationList();
  if (!t || !t.slots) return h('div', null, pageTitle('Tactics'), h('div', { class: 'warn' }, 'The tactics engine is not available yet (no formations returned).'));
  const root = h('div', { id: 'tactics' });
  const dl = C.delegation();
  if (dl.matches) root.appendChild(h('div', { class: 'warn', id: 'deleg-note' }, 'Your assistant manager picks the team and tactic for matches (delegated). Edits here only apply if you take over a match. Change in Staff.'));
  root.appendChild(h('div', { class: 'row sp pad', style: { marginTop: '8px' } },
    h('span', { class: 'row', style: { gap: '6px' } }, h('button', { class: 'btn sm', id: 'btn-formation', onclick: () => formationSheet(t, forms) }, t.formation + ' ▾'), h('button', { class: 'btn sm', id: 'btn-preset', onclick: () => presetSheet(t) }, 'Style presets')),
    h('button', { class: 'btn sm', id: 'btn-auto', onclick: () => { const r = safe(tactics.autoPickLineup, [G, c.id, t, { rotate: false, date: G.date }], null); if (r && r.lineup && r !== t) c.tactic = Object.assign(t, r); toast('Best XI picked'); rerender(); } }, 'Auto-pick XI')));
  const shape = typeof tactics.shapeLabel === 'function' ? safe(tactics.shapeLabel, [t], '') : '';
  root.appendChild(h('div', { class: 'xs mu pad', style: { margin: '4px 0 0' } }, 'Style: ', h('b', { class: 'tx2' }, describe(t)), shape ? h('span', null, ' · shape ', h('b', { class: 'tx2', id: 'shape-label' }, shape)) : null));
  errs(t).forEach(e => root.appendChild(h('div', { class: 'warn err' }, e)));
  const nf = nextFixtureOf(c.id);
  // ---- free pitch ----
  const pitch = h('div', { class: 'pitch', id: 'pitch' }, h('div', { class: 'grid' }), ['half', 'circ', 'boxa', 'boxb', 'sixa', 'sixb'].map(k => h('div', { class: 'ln ' + k })));
  const pw = h('div', { class: 'pitchwrap' }, pitch);
  const tokens = [];
  t.slots.forEach((slot, i) => {
    const [x, y] = xyOf(t, i); const p = G.players[t.lineup[i]];
    const bad = !p || !!unavailable(p, nf);
    const r = slotRating(p, slot);
    const tok = h('div', { class: 'pslot' + (bad ? ' bad' : '') + (ts.sel === i ? ' sel' : ''), 'data-slot': i, 'data-pos': slot.pos, 'data-pid': p ? p.id : '', style: { left: clampN(x, 4, 96) + '%', top: clampN(100 - y, 5, 90) + '%' } },
      h('div', { class: 'dot ' + grpOf(slot.pos), style: { color: r == null ? '#8b95a7' : r >= 85 ? '#4ade80' : r >= 75 ? '#a3e635' : r >= 65 ? '#facc15' : r >= 55 ? '#fb923c' : '#f87171' } }, r ?? '?'),
      h('div', { class: 'nm' }, p ? short(p) : 'Empty'),
      h('div', { class: 'rl' }, `${slot.pos} ${roleShort(slot.role)}${slot.duty ? '·' + slot.duty : ''}`));
    tokens.push(tok); pitch.appendChild(tok);
  });
  root.appendChild(pw);
  root.appendChild(h('div', { class: 'xs mu pad', style: { margin: '2px 0 4px' } }, 'Drag players anywhere to build your own shape. Tap for role and player. Drop on another player or a bench chip to swap.'));
  // ---- bench strip ----
  const bench = h('div', { class: 'bench', id: 'bench' });
  t.bench.forEach((id, k) => { const p = G.players[id]; if (!p) return; const un = unavailable(p, nf);
    bench.appendChild(h('div', { class: 'bchip' + (un ? ' un' : ''), 'data-bench': id }, posBadge(p.pos), h('div', { class: 'nm' }, short(p)), rt(ovrOf(p)))); });
  if (t.bench.length < 9) bench.appendChild(h('button', { class: 'bchip', id: 'btn-add-bench', style: { justifyContent: 'center', color: 'var(--ac)', fontSize: '18px' }, onclick: () => addBench(t) }, '+'));
  root.appendChild(h('div', { class: 'sec', style: { marginTop: '4px', marginBottom: '0' } }, h('span', null, `Bench (${t.bench.length}/9)`)));
  root.appendChild(bench);
  bindDrags(t, pitch, tokens, bench);
  // ---- tabs ----
  root.appendChild(h('div', { class: 'pad', style: { marginTop: '6px' } }, seg([['ip', 'In possession'], ['oop', 'Out of poss.'], ['sp', 'Set pieces']], ts.tab === 'bench' ? 'ip' : ts.tab, v => { ts.tab = v; rerender(); })));
  const body = h('div', { style: { marginTop: '4px' } });
  if (ts.tab === 'oop') body.appendChild(oopCard(t)); else if (ts.tab === 'sp') body.appendChild(setPieceCard(t)); else body.appendChild(ipCard(t));
  root.appendChild(body);
  return root;
}

/** Pointer-driven drag & drop for pitch tokens and bench chips. */
function bindDrags(t, pitch, tokens, bench) {
  const G = S.G;
  const pct = e => { const r = pitch.getBoundingClientRect(); return [clampN((e.clientX - r.left) / r.width * 100, 0, 100), clampN((e.clientY - r.top) / r.height * 100, 0, 100)]; };
  tokens.forEach((tok, i) => {
    let st = null;
    tok.addEventListener('pointerdown', e => { if (e.button > 0) return; try { tok.setPointerCapture(e.pointerId); } catch {} st = { x: e.clientX, y: e.clientY, moved: false, id: e.pointerId, near: -1 }; });
    tok.addEventListener('pointermove', e => {
      if (!st || e.pointerId !== st.id) return;
      if (!st.moved && Math.hypot(e.clientX - st.x, e.clientY - st.y) > 7) { st.moved = true; tok.classList.add('drag'); pitch.classList.add('dragging'); }
      if (!st.moved) return;
      const [px, py] = pct(e); const sx = clampN(snap(px), 3, 97), sy = clampN(snap(py), 3, 97);
      tok.style.left = sx + '%'; tok.style.top = sy + '%';
      // highlight a token we would swap with
      let near = -1; tokens.forEach((o, k) => { if (k === i) return; const ox = parseFloat(o.style.left), oy = parseFloat(o.style.top); if (Math.hypot(ox - sx, (oy - sy) * 1.15) < SWAP_R) near = k; });
      if (near !== st.near) { if (st.near >= 0) tokens[st.near].classList.remove('target'); if (near >= 0) tokens[near].classList.add('target'); st.near = near; }
      const over = document.elementFromPoint(e.clientX, e.clientY)?.closest?.('.bchip[data-bench]');
      bench.querySelectorAll('.bchip').forEach(b => b.classList.toggle('target', b === over));
    });
    const end = e => {
      if (!st || e.pointerId !== st.id) return;
      const s0 = st; st = null; tok.classList.remove('drag'); pitch.classList.remove('dragging');
      if (e.type === 'pointercancel') { rerender(); return; }
      if (!s0.moved) { ts.sel = i; slotSheet(t, i); return; }
      const over = document.elementFromPoint(e.clientX, e.clientY)?.closest?.('.bchip[data-bench]');
      if (over) { assign(t, i, +over.dataset.bench); rerender(); return; }
      if (s0.near >= 0) { const a = t.lineup[i]; t.lineup[i] = t.lineup[s0.near]; t.lineup[s0.near] = a; rerender(); return; }
      const [px, py] = pct(e);
      // what you see is what is stored: use the displayed range, then nudge off any occupied spot
      const gkZone = py > 90;
      let cx = clampN(snap(px), 4, 96), cy = clampN(snap(py), 5, 90);
      const others = tokens.map((o, k) => (k === i ? null : [parseFloat(o.style.left), parseFloat(o.style.top)])).filter(Boolean);
      const free = (a, b) => others.every(([ox, oy]) => Math.hypot(ox - a, (oy - b) * 1.15) >= FREE_R);
      if (!free(cx, cy)) {
        let best = null;
        for (let r = SNAP; r <= 24 && !best; r += SNAP) for (let a = 0; a < 16; a++) {
          const nx = clampN(snap(cx + Math.cos(a * Math.PI / 8) * r), 4, 96), ny = clampN(snap(cy + Math.sin(a * Math.PI / 8) * r / 1.15), 5, 90);
          if (free(nx, ny)) { const d = Math.hypot(nx - cx, ny - cy); if (!best || d < best.d) best = { x: nx, y: ny, d }; }
        }
        if (best) { cx = best.x; cy = best.y; }
      }
      moveSlot(t, i, cx, gkZone && cy >= 90 ? clampN(100 - py, 3, 9) : 100 - cy); rerender();
    };
    tok.addEventListener('pointerup', end); tok.addEventListener('pointercancel', end);
  });
  bench.querySelectorAll('.bchip[data-bench]').forEach(chip => {
    // touch-action:pan-x keeps the strip scrollable; a drag starts after a ~180ms hold or a vertical pull
    let st = null, ghost = null;
    const startDrag = e => { st.moved = true; try { chip.setPointerCapture(e.pointerId); } catch {} const p = G.players[+chip.dataset.bench]; ghost = h('div', { class: 'ghost-d' }, p ? short(p).slice(0, 5) : ''); document.body.appendChild(ghost); pitch.classList.add('dragging'); };
    chip.addEventListener('pointerdown', e => { if (e.button > 0) return; st = { x: e.clientX, y: e.clientY, moved: false, armed: false, id: e.pointerId }; st.timer = setTimeout(() => { if (st) st.armed = true; }, 180); });
    chip.addEventListener('touchmove', e => { if (st && (st.armed || st.moved) && e.cancelable) e.preventDefault(); }, { passive: false });
    const mv = e => {
      if (!st || e.pointerId !== st.id) return;
      const dx = Math.abs(e.clientX - st.x), dy = Math.abs(e.clientY - st.y);
      if (!st.moved && ((st.armed && Math.hypot(dx, dy) > 4) || (dy > 9 && dy > dx * 0.6))) startDrag(e);
      if (st.moved && ghost) { ghost.style.left = e.clientX + 'px'; ghost.style.top = e.clientY + 'px'; tokens.forEach(o => o.classList.remove('target')); const over = elUnder(e, tokens); if (over) over.classList.add('target'); }
    };
    const up = e => {
      if (!st || e.pointerId !== st.id) return;
      const s0 = st; st = null; clearTimeout(s0.timer); pitch.classList.remove('dragging'); if (ghost) { ghost.remove(); ghost = null; }
      tokens.forEach(o => o.classList.remove('target'));
      if (e.type === 'pointercancel') return;   // the browser took the gesture (strip scroll)
      if (!s0.moved) { const pid = +chip.dataset.bench; confirmSheet('Remove from bench?', (G.players[pid]?.name || '') + ' will leave the bench.', 'Remove', () => { t.bench = t.bench.filter(x => x !== pid); rerender(); }); return; }
      const tok = elUnder(e, tokens); if (tok) { assign(t, +tok.dataset.slot, +chip.dataset.bench); rerender(); }
    };
    chip.addEventListener('pointermove', mv); chip.addEventListener('pointerup', up); chip.addEventListener('pointercancel', up);
  });
}
function elUnder(e, tokens) {
  // nearest pitch token within a generous radius of the pointer (the ghost does not capture pointer events)
  let best = null, bd = 30;
  tokens.forEach(o => { const r = o.getBoundingClientRect(); const d = Math.hypot(e.clientX - (r.left + r.width / 2), e.clientY - (r.top + 14)); if (d < bd) { bd = d; best = o; } });
  return best;
}

// ---- formation / preset ----
function formationSheet(t, forms) {
  sheet('Formation', (b, close) => {
    b.appendChild(h('div', { class: 'chips' }, forms.map(f => h('button', { class: 'chip' + (f.name === t.formation ? ' on' : ''), style: { minWidth: '84px', justifyContent: 'center' }, onclick: () => {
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
