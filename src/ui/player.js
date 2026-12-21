// Player profile + actions (renew, retrain, list, release, make offer).
import { h, card, rt, pill, bar, empty, sheet, confirmSheet, toast, chips, seg, stars, matchRt } from './dom.js';
import { dY, back, S, go, club, clubName, ovrOf, dynOf, ageOf, nationName, isInjured, userClub, rerender, nextFixtureOf, unavailable } from './ctx.js';
import { ratings, roles, contracts, retraining, transfers, valuation, safe, rolesForSlot, roleRate, roleName } from './api.js';
import { fmtMoney, clamp } from '../core/util.js';
import { fmt, fmtShort, diffDays, addDays } from '../core/date.js';
import { arrow, fitCls } from './squad.js';
import { openBid, delegateSheet } from './negotiate.js';
import { trainingPanel } from './training.js';
import { posBadge, clubColors, crest } from './dom.js';
import { icon } from './icons.js';

const FMAP = { GK: [50, 90], CB: [50, 74], LB: [12, 72], RB: [88, 72], LWB: [12, 57], RWB: [88, 57], CDM: [50, 60], CM: [50, 46], LM: [12, 42], RM: [88, 42], CAM: [50, 31], LW: [14, 20], RW: [86, 20], ST: [50, 9] };
const POS_SLOT = { GK: 'GK', CB: 'CB', LB: 'LB', RB: 'RB', LWB: 'LWB', RWB: 'RWB', CDM: 'DM', CM: 'CM', LM: 'LM', RM: 'RM', CAM: 'AM', LW: 'LW', RW: 'RW', ST: 'ST' };
export const famCls = f => 'fam' + (f == null ? 0 : f <= 5 ? 1 : f <= 10 ? 2 : f <= 14 ? 3 : f <= 17 ? 4 : 5);

/** Scouted potential: [lo, hi, exact?] */
export function scoutedPot(p) {
  const G = S.G, own = p.clubId === G.userClubId;
  const long = own && p.contract && diffDays(p.contract.signed || G.date, G.date) >= 365;
  const cur = ovrOf(p);
  const pr = safe(transfers.potRange, [G, p], null);
  if (Array.isArray(pr)) return { lo: pr[0], hi: pr[1], exact: pr[0] === pr[1] };
  if (long || ageOf(p) >= 30) return { lo: Math.max(p.pot, cur), hi: Math.max(p.pot, cur), exact: true };
  const w = own ? 3 : 5, off = ((p.id * 7919) % (2 * w - 1)) - (w - 1);
  const mid = clamp(p.pot + off, cur, 99);
  return { lo: Math.max(cur, mid - w), hi: Math.min(99, mid + w), exact: false };
}
const potStars = pot => (pot >= 85 ? 5 : pot >= 78 ? 4.5 : pot >= 72 ? 4 : pot >= 66 ? 3.5 : pot >= 60 ? 3 : pot >= 54 ? 2.5 : 2);

const natCode = p => { const n = nationName(p.natId) || ''; return n ? n.replace(/[^A-Za-z ]/g, '').slice(0, 3).toUpperCase() : '---'; };
function avatarOf(p) {
  const k = p.clubId != null ? S.G.clubs[p.clubId] : null; const [c1] = clubColors(k || { name: 'free' });
  const ini = p.name.split(' ').filter(Boolean).map(x => x[0]).slice(0, 2).join('').toUpperCase();
  return h('div', { class: 'avatar', style: { background: `linear-gradient(160deg,${c1},#1b1f27)` } }, icon('user', 44), h('span', null, ini));
}
export function playerScreen(id) {
  const G = S.G, p = G.players[id];
  if (!p) return empty('Player not found');
  const own = p.clubId === G.userClubId && G.userClubId != null;
  const root = h('div', { 'data-player': p.id });
  const o = ovrOf(p), d = dynOf(p), sp = scoutedPot(p);
  const inj = isInjured(p);
  // header
  root.appendChild(h('div', { class: 'card' },
    h('div', { class: 'ph' }, avatarOf(p),
      h('div', { class: 'grow' }, h('div', { class: 'nm' }, p.name),
        h('div', { class: 'sm mu row', style: { gap: '6px', flexWrap: 'wrap', minHeight: 0, marginTop: '3px' } }, posBadge(p.pos), (p.alt || []).length ? p.alt.join(', ') : null, `${ageOf(p)} yrs`, h('span', { class: 'natchip' }, natCode(p))),
        h('div', { class: 'sm', onclick: () => p.clubId != null && go('/club/' + p.clubId), style: { color: 'var(--ac)', marginTop: '3px' } }, p.clubId != null ? clubName(p.clubId) : 'Free agent', p.loan ? ` (loan from ${clubName(p.loan.fromClubId)})` : '')),
      h('div', { class: 'c' }, h('div', { class: 'xs mu' }, 'OVR'), rt(o, true), h('div', null, arrow(p.form || 0)))),
    h('div', { class: 'chips', style: { margin: '8px 0' } },
      inj ? pill(`Injured: ${p.injury.type || ''} until ${dY(p.injury.until)}`, 'r') : null,
      p.retrain ? pill(`Retraining → ${p.retrain.pos}`, 'o') : null,
      p.listed || G.market.listed.includes(p.id) ? pill('Transfer listed', 'y') : null,
      G.market.shortlist.includes(p.id) ? pill('Shortlisted', 'b') : null,
      (p.traits || []).slice(0, 4).map(t => pill(t))),
    h('div', { class: 'kv', style: { marginTop: '6px' } },
      kv('Value', fmtMoney(p.value || 0)), kv('Wage', p.contract ? fmtMoney(p.contract.wage) + '/wk' : '-'),
      kv('Contract', p.contract ? 'until ' + dY(p.contract.until) : 'None'), kv('Foot', (p.foot === 'L' ? 'Left' : 'Right') + ` · WF ${'★'.repeat(p.wf || 1)}`),
      kv('Skill moves', '★'.repeat(p.sm || 1)), kv('Fitness', h('span', { class: fitCls(p.fitness) }, Math.round(p.fitness) + '%')), kv('Sharpness', Math.round(p.sharpness) + '%'),
      kv('Potential', h('span', { class: 'nowrap' }, h('span', { class: 'stars' }, '★'.repeat(Math.floor(potStars(sp.hi))) + (potStars(sp.hi) % 1 ? '½' : '')), sp.exact ? ` ${sp.hi}` : ` ${sp.lo}-${sp.hi}`)),
      kv('Form (last 6)', (p.ratings || []).length ? h('span', { class: 'chips', style: { gap: '3px' } }, p.ratings.slice(-6).map(r => matchRt(r))) : '-'))));
  // actions
  { const ac = actionsCard(p, own); if (ac) root.appendChild(ac); }
  // face stats
  let face = {}; try { face = ratings.faceStats(p); } catch {}
  root.appendChild(card('Key stats', h('div', { class: 'face' }, Object.entries(face).map(([k, v]) => h('div', null, h('b', { class: 'rt-' + (v >= 80 ? 'e' : '') }, v), h('span', null, k))))));
  // position map
  root.appendChild(card('Position familiarity', h('div', { class: 'fmap' }, Object.entries(FMAP).map(([pos, [x, y]]) => {
    const f = p.fam?.[pos]; return h('div', { class: 'fp ' + famCls(f), style: { left: x + '%', top: y + '%', outline: pos === p.pos ? '2px solid #fff' : '' }, onclick: () => own && pos !== p.pos && retrainSheet(p, pos) }, h('span', null, pos), h('b', null, Math.round(f ?? 0)));
  })), h('div', { class: 'xs mu', style: { marginTop: '6px' } }, own ? 'Tap a position to retrain or switch. 20 = natural, 18-19 = accomplished, below 12 = poor.' : '20 = natural, 18-19 = accomplished.')));
  // roles
  const rl = roleSuitability(p);
  if (rl.length) root.appendChild(card(`Best roles as ${p.pos}`, rl.slice(0, 6).map(r => h('div', { class: 'attr' }, h('span', { class: 'n', style: { width: '150px' } }, `${r.name} (${r.duty})`), h('span', { class: 'v' }, r.v), bar(r.v, 100, r.v < 55 ? 'd' : r.v < 70 ? 'w' : '')))));
  // attributes
  const grp = ratings.ATTR_GROUPS, lab = ratings.ATTR_LABELS;
  const gks = p.pos === 'GK';
  root.appendChild(h('div', { class: 'card' }, h('h3', null, 'Attributes'), h('div', { class: 'atts' }, Object.entries(grp).filter(([g]) => g !== 'Goalkeeping' || gks).map(([g, keys]) => h('div', { class: 'ag' }, h('h4', null, g),
    keys.map(k => { const v = p.attrs[k] || 0; return h('div', { class: 'ar' }, h('span', null, lab[k] || k, p.training?.attrs?.includes(k) ? h('span', { class: 'pur' }, ' ◆') : null), h('b', { style: { color: attrColor(v) } }, v)); }))))));
  if (own) root.appendChild(trainingPanel(p));
  // stats
  const s = p.season || {};
  root.appendChild(card('Season stats', h('div', { class: 'kv' },
    kv('Apps (starts)', `${s.apps || 0} (${s.starts || 0})`), kv('Minutes', s.mins || 0), kv('Goals / Assists', `${s.goals || 0} / ${s.assists || 0}`),
    kv('Avg rating', s.apps ? (s.ratingSum / s.apps).toFixed(2) : '-'), kv('Clean sheets', s.cs || 0), kv('Cards (Y/R)', `${s.yc || 0} / ${s.rc || 0}`), kv('MOTM', s.motm || 0), kv('Intl caps/goals', `${p.intl?.caps || 0} / ${p.intl?.goals || 0}`))));
  if ((p.career || []).length) root.appendChild(card('Career', h('div', { class: 'tw' }, h('table', { class: 't' },
    h('thead', null, h('tr', null, ['Season', 'Club', 'Apps', 'G', 'A', 'Avg'].map(x => h('th', null, x)))),
    h('tbody', null, [...p.career].reverse().map(c => h('tr', null, h('td', null, `${c.season}/${String(c.season + 1).slice(2)}`), h('td', { class: 'l' }, clubName(c.clubId)), h('td', null, c.apps), h('td', null, c.goals), h('td', null, c.assists), h('td', null, c.avgRating ? c.avgRating.toFixed?.(2) ?? c.avgRating : '-'))))))));
  return root;
}
const kv = (k, v) => h('div', null, h('span', null, k), h('b', null, v));
const attrColor = v => (v >= 85 ? '#4ade80' : v >= 70 ? '#a3e635' : v >= 55 ? '#facc15' : v >= 40 ? '#fb923c' : '#f87171');

function roleSuitability(p) {
  const slot = POS_SLOT[p.pos] || p.pos; const out = [];
  for (const r of rolesForSlot(slot)) {
    let best = null;
    for (const duty of (r.duties || ['Su'])) { const v = roleRate(p, r.id, duty); if (v != null && (!best || v > best.v)) best = { name: r.name || roleName(r.id), duty, v }; }
    if (best) out.push(best);
  }
  return out.sort((a, b) => b.v - a.v);
}

function actionsCard(p, own) {
  const G = S.G, c = userClub(); const items = [];
  const act = (label, fn, o = {}) => items.push({ label, fn, ...o });
  if (own && p.loan) {
    act('Training focus', () => go('/training/' + p.id), { id: 'act-training', primary: true });
    act('Retrain position', () => retrainSheet(p), { ico: 'swap' });
  } else if (own) {
    act('Renew contract', () => go('/renew/' + p.id), { id: 'act-renew', primary: true });
    act('Training focus', () => go('/training/' + p.id), { id: 'act-training', primary: true });
    act('Retrain position', () => retrainSheet(p), { ico: 'swap' });
    const listed = p.listed || G.market.listed.includes(p.id);
    act(listed ? 'Remove from transfer list' : 'Transfer list', () => { toggleList(p, 'listed'); }, { ico: 'euro' });
    const ll = G.market.loanList.includes(p.id);
    act(ll ? 'Remove from loan list' : 'Loan list', () => { toggleList(p, 'loan'); }, { ico: 'users' });
    act('Release player', () => releaseSheet(p), { dn: true, ico: 'cross' });
  } else if (c) {
    if (p.clubId != null && !p.loan) act('Make offer', () => openBid(p.id), { id: 'act-offer', primary: true, pri: true });
    else if (p.clubId == null) act('Sign free agent', () => offerSheet(p, 'free'), { id: 'act-offer', primary: true, pri: true });
    const sl = G.market.shortlist.includes(p.id);
    act(sl ? 'Shortlisted' : 'Shortlist', () => { if (safe(transfers.toggleShortlist, [G, p.id], undefined) === undefined) { if (sl) G.market.shortlist = G.market.shortlist.filter(x => x !== p.id); else G.market.shortlist.push(p.id); } rerender(); }, { primary: true, ico: 'star' });
    if (p.clubId != null && !p.loan) act('Delegate to Director of Football', () => delegateSheet(p), { id: 'act-delegate', ico: 'user' });
    if (p.clubId != null) act('Loan offer', () => offerSheet(p, 'loan'), { ico: 'swap' });
  }
  if (!items.length) return null;
  const prim = items.filter(i => i.primary), rest = items.filter(i => !i.primary);
  const note = own && p.loan ? h('div', { class: 'xs mu', id: 'on-loan', style: { padding: '0 10px 6px' } }, `On loan from ${clubName(p.loan.fromClubId ?? p.loan.from)}${p.loan.until ? ' until ' + dY(p.loan.until) : ''}`) : null;
  const menu = () => sheet(p.name, (b, close) => { rest.forEach(i => b.appendChild(h('div', { class: 'menu-row' + (i.dn ? ' dn' : ''), id: i.id, onclick: () => { close(); i.fn(); } }, icon(i.ico || 'chev', 20), h('span', { class: 'grow' }, i.label)))); });
  return h('div', { id: 'player-actions' }, note, h('div', { class: 'row', style: { padding: '0 10px 8px', gap: '6px' } },
    prim.map(i => h('button', { class: 'btn grow' + (i.pri ? ' pri' : ''), id: i.id, onclick: i.fn }, i.ico ? icon(i.ico, 15) : null, i.label)),
    rest.length ? h('button', { class: 'btn', id: 'act-more', 'aria-label': 'More actions', style: { width: '44px', padding: 0 }, onclick: menu }, icon('more', 20)) : null));
}

function toggleList(p, which) {
  const G = S.G;
  if (which === 'listed') {
    const on = safe(transfers.listPlayer, [G, p.id], undefined);
    if (on === undefined) { const is = p.listed; p.listed = !is; G.market.listed = G.market.listed.filter(x => x !== p.id); if (!is) G.market.listed.push(p.id); }
    toast(p.listed ? 'Transfer listed: AI clubs may bid' : 'Removed from transfer list');
  } else {
    const on = safe(transfers.listForLoan, [G, p.id], undefined);
    if (on === undefined) { const is = G.market.loanList.includes(p.id); G.market.loanList = is ? G.market.loanList.filter(x => x !== p.id) : [...G.market.loanList, p.id]; }
    toast(G.market.loanList.includes(p.id) ? 'Loan listed' : 'Removed from loan list');
  }
  rerender();
}

function releaseSheet(p) {
  const G = S.G, c = userClub();
  const weeks = p.contract ? Math.max(0, Math.round(diffDays(G.date, p.contract.until) / 7)) : 0;
  const cost = Math.round((p.contract?.wage || 0) * weeks * 0.5);
  confirmSheet('Release ' + p.name + '?', `This is permanent. ${p.name} leaves immediately as a free agent and you cannot undo it. You pay a compensation of about ${fmtMoney(cost)} (half of the remaining wages, ${weeks} weeks).`, 'Release player', () => {
    c.balance -= cost; c.seasonFin.wages = (c.seasonFin.wages || 0) + cost;
    if (safe(transfers.release, [G, p, c], null) === null || p.clubId === c.id) {
      c.playerIds = c.playerIds.filter(x => x !== p.id); p.clubId = null; p.contract = null; p.listed = false;
    }
    const t = c.tactic; if (t) { t.bench = (t.bench || []).filter(x => x !== p.id); t.lineup = (t.lineup || []).map(x => (x === p.id ? null : x)); }
    toast(p.name + ' released'); go('/squad');
  }, true);
}

// ---------- contract renewal ----------
const RENEW_REASON = { counter: 'He wants a little more. See his counter-offer below.', too_low: 'Too low. He has made a counter-offer.', insulted: 'He is insulted by that offer. Talks paused for two weeks.', talks_suspended: 'Talks are suspended for now.', wants_to_leave: 'He wants to leave and will not negotiate.', unhappy: 'He is unhappy and refuses to talk.', wants_bigger_club: 'He wants a bigger club and is reluctant to commit.', talks_broken: 'Talks have broken down. Try again in a month.' };
const OFFER_REASON = { window_closed: 'The transfer window is closed.', budget: 'The fee is over your transfer budget.', wage_budget: 'This signing would break your wage budget.', offer_exists: 'You already have an active offer for this player.', squad_full: 'Your squad is full (40 players).', own_player: 'He already plays for you.', on_loan: 'He is on loan and cannot be signed.', unemployed: 'You need a club first.' };
function renewSheet(p) {
  const G = S.G;
  const dem = safe(contracts.renewalDemand, [G, p.id], null);
  const baseWage = dem?.wage ?? Math.round((p.contract?.wage || 5000) * 1.15);
  let years = clamp(dem?.years ?? 3, 1, 5), pct = 100, msg = null;
  sheet('Renew: ' + p.name, (b, close, repaint) => {
    const wage = Math.round(baseWage * pct / 100 / 100) * 100;
    b.appendChild(h('div', { class: 'kv' }, kv('Current', `${fmtMoney(p.contract?.wage || 0)}/wk to ${p.contract ? dY(p.contract.until) : '-'}`), kv('Demand', dem ? `${fmtMoney(baseWage)}/wk, ${dem.years || years} yrs` : 'Unknown'), kv('Age / OVR', `${ageOf(p)} / ${ovrOf(p)}`), kv('Morale', dem?.mood || dem?.morale || '-')));
    const val = h('b', null, fmtMoney(wage) + '/wk');
    const inp = h('input', { type: 'range', min: 60, max: 200, step: 1, value: pct });
    inp.addEventListener('input', () => { pct = +inp.value; val.textContent = fmtMoney(Math.round(baseWage * pct / 100 / 100) * 100) + '/wk'; });
    b.appendChild(h('div', { class: 'opt' }, h('div', { class: 'lb' }, h('span', null, 'Weekly wage offer'), val), inp));
    b.appendChild(h('div', { class: 'opt' }, h('div', { class: 'lb' }, h('span', null, 'Contract length')), chips([1, 2, 3, 4, 5].map(y => [y, y + (y === 1 ? ' yr' : ' yrs')]), years, v => { years = v; repaint(); })));
    if (dem && dem.willing === false) b.appendChild(h('div', { class: 'warn err' }, RENEW_REASON[dem.reason] || 'The player is reluctant to negotiate.'));
    if (msg) b.appendChild(h('div', { class: 'warn' }, msg.text));
    if (msg?.counter) b.appendChild(h('button', { class: 'btn blue block', style: { marginBottom: '8px' }, onclick: () => submit(msg.counter.wage ?? wage, msg.counter.years ?? years) }, `Accept counter: ${fmtMoney(msg.counter.wage ?? wage)}/wk, ${msg.counter.years ?? years} yrs`));
    b.appendChild(h('button', { class: 'btn pri block', id: 'btn-offer-renew', onclick: () => submit(wage, years) }, 'Offer contract'));
    function submit(w, y) {
      const r = safe(contracts.offerRenewal, [G, p.id, { wage: w, years: y, releaseClause: null }], null);
      if (!r) { msg = { text: 'The contracts module is not available yet.' }; return repaint(); }
      if (r.accepted) { toast(`${p.name} signed until ${dY(p.contract?.until)}`); close(); rerender(); return; }
      msg = { text: RENEW_REASON[r.reason] || r.reason || 'Offer rejected.', counter: r.counter }; repaint();
    }
  });
}

// ---------- retrain ----------
function estWeeks(p, pos) {
  const sim = ratings.posSimilarity(p.pos, pos);
  return clamp(Math.round(2 + (1 - sim) * 6 + Math.max(0, ageOf(p) - 27) / 3), 2, 8);
}
function retrainSheet(p, preset) {
  const G = S.G;
  sheet('Position: ' + p.name, (b, close, repaint) => {
    if (p.retrain) b.appendChild(h('div', { class: 'warn' }, `Retraining to ${p.retrain.pos} since ${p.retrain.start}. Cancel it before starting another.`, h('div', { style: { marginTop: '8px' } }, h('button', { class: 'btn sm', onclick: () => { if (safe(retraining.cancelRetrain, [G, p.id], null) === null) p.retrain = null; toast('Retraining cancelled'); close(); rerender(); } }, 'Cancel retraining'))));
    b.appendChild(h('p', { class: 'mu sm', style: { marginTop: 0 } }, 'Retraining takes weeks; familiarity rises each day. At 18+ you can make it his main position.'));
    if (p.pos === 'GK') b.appendChild(h('div', { class: 'warn' }, 'Goalkeepers cannot be retrained to outfield positions.'));
    ratings.POSITIONS.filter(pos => p.pos !== 'GK' && pos !== 'GK' || pos === p.pos).forEach(pos => {
      const f = p.fam?.[pos] ?? 0, isP = pos === p.pos;
      b.appendChild(h('div', { class: 'row sp', style: { borderTop: '1px solid var(--bd)', background: pos === preset ? 'var(--s2)' : '' } },
        h('span', { class: 'fp ' + famCls(f), style: { position: 'static', transform: 'none', minWidth: '52px', height: '32px', flexDirection: 'row', gap: '6px' } }, pos, h('b', null, Math.round(f))),
        h('span', { class: 'grow sm mu' }, isP ? 'Main position' : `Rating there: ${ratings.posOvr(p, pos)}`),
        isP ? null : f >= 18 ? h('button', { class: 'btn sm blue', onclick: () => { setPrimary(p, pos); close(); rerender(); } }, 'Make main')
          : h('button', { class: 'btn sm', onclick: () => {
            const r = safe(retraining.startRetrain, [G, p.id, pos], null);
            if (!r) { toast('Retraining module not available yet'); return; }
            if (r.ok === false) { toast(String(r.reason || 'Cannot retrain').replace(/_/g, ' ')); return; }
            toast(`${p.name} will take about ${r.weeks ?? estWeeks(p, pos)} weeks to learn ${pos}`); close(); rerender();
          } }, `Train (~${estWeeks(p, pos)}w)`)));
    });
  });
}
function setPrimary(p, pos) {
  const r = safe(retraining.setPrimaryPosition, [S.G, p.id, pos], null);
  if (r === null || r.ok === false) {
    if (r && r.reason) { toast(r.reason.replace(/_/g, ' ')); return; }
    const old = p.pos; p.pos = pos; p.alt = [...new Set([old, ...(p.alt || []).filter(x => x !== pos)])];
    p.fam[pos] = Math.max(p.fam[pos] || 0, 20);
  }
  toast(`${p.name} is now registered as a ${pos}`);
}

// ---------- offers ----------
function offerSheet(p, kind) {
  const G = S.G, c = userClub();
  const ask = safe(valuation.askingPrice, [G, p], null) ?? Math.round((p.value || 0) * 1.15);
  const wageDem = safe(valuation.wageDemand, [G, p, c], null) ?? Math.round((p.contract?.wage || 5000) * 1.2);
  const st = { step: 1, fee: kind === 'free' ? 0 : kind === 'loan' ? Math.round(ask * 0.05) : ask, wage: wageDem, years: kind === 'loan' ? 1 : 3, err: null };
  sheet((kind === 'loan' ? 'Loan offer: ' : kind === 'free' ? 'Sign: ' : 'Offer: ') + p.name, (b, close, repaint) => {
    const wageUsed = c.playerIds.reduce((s, id) => s + (G.players[id]?.contract?.wage || 0), 0);
    b.appendChild(h('div', { class: 'kv', style: { marginBottom: '8px' } }, kv('Value', fmtMoney(p.value || 0)), kv('Asking', fmtMoney(ask)), kv('Transfer budget', fmtMoney(c.transferBudget)), kv('Wage room', fmtMoney(c.wageBudget - wageUsed) + '/wk')));
    if (st.err) b.appendChild(h('div', { class: 'warn err' }, st.err));
    if (st.step === 1 && kind !== 'free') {
      const presets = kind === 'loan' ? [0, 0.03, 0.06, 0.1] : [0.8, 1, 1.2, 1.5];
      b.appendChild(h('div', { class: 'opt' }, h('div', { class: 'lb' }, h('span', null, kind === 'loan' ? 'Loan fee' : 'Transfer fee'), h('b', null, fmtMoney(st.fee)))));
      b.appendChild(chips(presets.map(m => [m, kind === 'loan' ? (m ? fmtMoney(Math.round(ask * m)) : 'Free') : (m * 100) + '% ' + (m === 1 ? 'ask' : '')]), null, m => { st.fee = Math.round((kind === 'loan' ? ask * m : ask * m) / 1000) * 1000; repaint(); }));
      const inp = h('input', { type: 'number', id: 'inp-fee', min: 0, step: 0.1, value: (st.fee / 1e6).toFixed(2), style: { marginTop: '10px' } });
      inp.addEventListener('change', () => { st.fee = Math.max(0, Math.round(+inp.value * 1e6)); repaint(); });
      b.appendChild(h('label', { class: 'fld', style: { marginTop: '10px' } }, h('span', null, 'Custom fee (€ millions)'), inp));
      b.appendChild(h('button', { class: 'btn pri block', id: 'btn-next-offer', onclick: () => { st.step = 2; repaint(); } }, 'Next: contract terms'));
    } else {
      b.appendChild(h('div', { class: 'row sp' }, h('span', null, 'Fee'), h('b', null, fmtMoney(st.fee))));
      const val = h('b', null, fmtMoney(st.wage) + '/wk');
      const inp = h('input', { type: 'range', min: 50, max: 220, value: Math.round(st.wage / wageDem * 100) });
      inp.addEventListener('input', () => { st.wage = Math.round(wageDem * +inp.value / 100 / 100) * 100; val.textContent = fmtMoney(st.wage) + '/wk'; });
      b.appendChild(h('div', { class: 'opt' }, h('div', { class: 'lb' }, h('span', null, `Weekly wage (demand ~${fmtMoney(wageDem)})`), val), inp));
      if (kind !== 'loan') b.appendChild(h('div', { class: 'opt' }, h('div', { class: 'lb' }, h('span', null, 'Contract length')), chips([1, 2, 3, 4, 5].map(y => [y, y + ' yr']), st.years, v => { st.years = v; repaint(); })));
      b.appendChild(h('div', { class: 'row' }, kind !== 'free' ? h('button', { class: 'btn grow', onclick: () => { st.step = 1; repaint(); } }, 'Back') : null,
        h('button', { class: 'btn pri grow', id: 'btn-submit-offer', onclick: () => {
          if (st.fee > c.transferBudget) { st.err = 'Fee exceeds your transfer budget.'; return repaint(); }
          const r = safe(transfers.makeOffer, [G, { playerId: p.id, toClubId: c.id, fee: st.fee, type: kind === 'loan' ? 'loan' : 'transfer', wage: st.wage, years: st.years }], null);
          if (r === null) { st.err = 'The transfer module is not available yet.'; return repaint(); }
          if (r.ok === false || r.accepted === false || r.error) { st.err = OFFER_REASON[r.reason] || String(r.reason || r.error || 'Offer refused').replace(/_/g, ' '); return repaint(); }
          if (kind === 'free') { toast(`${p.name} signed!`); close(); rerender(); return; }
          toast(r.respondOn ? `Offer sent. Reply expected by ${fmtShort(r.respondOn)}` : 'Offer submitted'); close(); go('/transfers/offers');
        } }, 'Submit offer')));
    }
  });
}
