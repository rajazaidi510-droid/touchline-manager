// Tiny DOM helpers + shared UI components (no framework).
export function h(tag, props, ...kids) {
  const el = document.createElement(tag);
  if (props) for (const [k, v] of Object.entries(props)) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
    else if (k === 'html') el.innerHTML = v;
    else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
    else if (k === 'value') el.value = v;
    else if (k === 'checked' || k === 'disabled' || k === 'selected') el[k] = !!v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  add(el, kids);
  return el;
}
export function add(el, kids) {
  for (const k of kids) {
    if (k == null || k === false) continue;
    if (Array.isArray(k)) add(el, k);
    else el.appendChild(k instanceof Node ? k : document.createTextNode(String(k)));
  }
  return el;
}
export const clear = el => { while (el.firstChild) el.removeChild(el.firstChild); return el; };
export const $ = (s, r = document) => r.querySelector(s);

export function toast(msg, ms = 2200) {
  const t = h('div', { class: 'toast' }, msg);
  document.body.appendChild(t);
  setTimeout(() => t.remove(), ms);
}

/** Bottom sheet. build(body, close) paints content; returns {body, close, repaint}. */
export function sheet(title, build, opts = {}) {
  const body = h('div', { class: 'sb' });
  const ov = h('div', { class: 'ov', onclick: e => { if (e.target === ov) close(); } });
  const close = () => { ov.remove(); opts.onClose && opts.onClose(); };
  const sh = h('div', { class: 'sheet' }, h('div', { class: 'sh' }, h('span', null, title), h('button', { onclick: close, 'aria-label': 'Close' }, '×')), body);
  ov.appendChild(sh);
  document.body.appendChild(ov);
  const repaint = () => { const top = body.scrollTop; clear(body); build(body, close, repaint); body.scrollTop = top; };
  repaint();
  return { body, close, repaint };
}

/** Confirm dialog in a sheet. */
export function confirmSheet(title, text, okLabel, onOk, danger = false) {
  sheet(title, (b, close) => {
    b.appendChild(h('p', { style: { marginTop: 0 } }, text));
    b.appendChild(h('div', { class: 'row' },
      h('button', { class: 'btn grow', onclick: close }, 'Cancel'),
      h('button', { class: 'btn grow ' + (danger ? 'dn' : 'pri'), onclick: () => { close(); onOk(); } }, okLabel)));
  });
}

export function busy(text) {
  const o = h('div', { class: 'busy' }, h('div', { class: 'spin' }), h('div', { class: 'msg' }, text));
  document.body.appendChild(o);
  return { set: t => { o.querySelector('.msg').textContent = t; }, done: () => o.remove() };
}
export const tick = (ms = 0) => new Promise(r => setTimeout(r, ms));
export const frame = () => new Promise(r => requestAnimationFrame(() => r()));

// ---------- shared components ----------
export const ratingClass = v => (v >= 85 ? 'e' : v >= 75 ? 'h' : v >= 65 ? 'g' : v >= 55 ? 'm' : v > 0 ? 'l' : 'z');
export const rt = (v, big) => h('span', { class: 'rt ' + ratingClass(v) + (big ? ' big' : '') }, v == null ? '-' : Math.round(v));
export const matchRt = v => h('span', { class: 'rt ' + (v >= 8 ? 'e' : v >= 7 ? 'h' : v >= 6.3 ? 'g' : v >= 5.6 ? 'm' : 'l') }, v == null ? '-' : Number(v).toFixed(1));
const GRP = { GK: 'GK', CB: 'DEF', LB: 'DEF', RB: 'DEF', LWB: 'DEF', RWB: 'DEF', LCB: 'DEF', RCB: 'DEF', CDM: 'MID', DM: 'MID', LDM: 'MID', RDM: 'MID', CM: 'MID', LCM: 'MID', RCM: 'MID', LM: 'MID', RM: 'MID', CAM: 'MID', AM: 'MID', LAM: 'MID', RAM: 'MID', LW: 'ATT', RW: 'ATT', ST: 'ATT', LST: 'ATT', RST: 'ATT' };
export const posGroup = p => GRP[p] || 'na';
/** Small coloured position badge (GK amber, DEF blue, MID green, ATT red). */
export const posBadge = p => h('span', { class: 'pos ' + posGroup(p) }, p || '-');
export const pill = (t, c = '') => h('span', { class: 'pill ' + c }, t);
export const card = (title, ...kids) => h('div', { class: 'card' }, title ? h('h3', null, title) : null, ...kids);
export const bar = (v, max = 100, cls = '') => h('div', { class: 'bar ' + cls }, h('i', { style: { width: Math.max(0, Math.min(100, (v / max) * 100)) + '%' } }));
export const empty = t => h('div', { class: 'empty' }, t);
export const pageTitle = (t, ...right) => h('div', { class: 'pg-title' }, h('span', null, t), right.length ? h('span', { class: 'row' }, right) : null);

export function crest(club) {
  const cols = club?.colors || ['#445', '#ccd'];
  const ab = (club?.short || club?.name || '?').replace(/[^A-Za-z0-9 ]/g, '').split(' ').filter(Boolean);
  const txt = ab.length > 1 ? (ab[0][0] + ab[1][0]) : (ab[0] || '?').slice(0, 3);
  const light = c => { const n = parseInt(c.slice(1), 16); return ((n >> 16) * 0.3 + ((n >> 8) & 255) * 0.59 + (n & 255) * 0.11) > 150; };
  return h('span', { class: 'crest', style: { background: cols[0], borderColor: cols[1], color: light(cols[0]) ? '#111' : '#fff' } }, txt.toUpperCase());
}

export function seg(options, value, onChange) {
  return h('div', { class: 'seg' }, options.map(o => {
    const [v, l] = Array.isArray(o) ? o : [o, o];
    return h('button', { class: v === value ? 'on' : '', onclick: () => onChange(v) }, l);
  }));
}
export function chips(options, value, onChange) {
  return h('div', { class: 'chips' }, options.map(o => {
    const [v, l] = Array.isArray(o) ? o : [o, o];
    return h('button', { class: 'chip' + (v === value ? ' on' : ''), onclick: () => onChange(v) }, l);
  }));
}
export function toggle(label, value, onChange, hint) {
  return h('div', { class: 'tgl', onclick: () => onChange(!value) },
    h('div', null, h('div', null, label), hint ? h('div', { class: 'xs mu' }, hint) : null),
    h('div', { class: 'sw' + (value ? ' on' : '') }));
}
export function slider({ label, min, max, step = 1, value, fmt = x => x, onChange }) {
  const val = h('b', null, fmt(value));
  const inp = h('input', { type: 'range', min, max, step, value });
  inp.addEventListener('input', () => { val.textContent = fmt(+inp.value); });
  inp.addEventListener('change', () => onChange(+inp.value));
  return h('div', { class: 'opt' }, h('div', { class: 'lb' }, h('span', null, label), val), inp);
}
/** Money-style range slider with live numeric display. Returns {el,get,set}. opts: label,min,max,step,value,fmt,onInput,demand(optional number shown as tappable hint),hint */
export function rslider(o) {
  let v = o.value;
  const val = h('b', null, (o.fmt || (x => x))(v));
  const inp = h('input', { type: 'range', min: o.min, max: o.max, step: o.step || 1, value: v });
  const upd = x => { v = x; val.textContent = (o.fmt || (y => y))(x); };
  inp.addEventListener('input', () => { upd(+inp.value); o.onInput && o.onInput(v); });
  const dem = o.demand != null ? h('span', { class: 'dem', onclick: () => { inp.value = o.demand; upd(+inp.value); o.onInput && o.onInput(v); } }, 'wants ' + (o.fmt || (x => x))(o.demand)) : null;
  const el = h('div', { class: 'slid' }, h('div', { class: 'lbl' }, h('span', null, o.label, o.sub ? h('small', null, o.sub) : null, dem), val), inp);
  return { el, input: inp, get: () => v, set: x => { inp.value = x; upd(+inp.value); }, setMax: m => { inp.max = m; } };
}
export function opt(label, node) { return h('div', { class: 'opt' }, h('div', { class: 'lb' }, h('span', null, label)), node); }

export const stars = (n, max = 5) => '★'.repeat(Math.max(0, Math.min(max, Math.round(n)))) + '☆'.repeat(Math.max(0, max - Math.round(n)));
export const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
export const fmtNum = n => Math.round(n).toLocaleString('en-GB');
