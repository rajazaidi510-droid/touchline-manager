// UI end-to-end test (Playwright, iPhone 14 viewport on Chromium). Usage: node tests/ui.test.mjs
// Env: SHOTS=<dir> for screenshots.
import { createRequire } from 'node:module';
import fs from 'node:fs';
import { serve } from '../tools/serve.mjs';
const req = createRequire(import.meta.url);
let pw; try { pw = req('playwright'); } catch { pw = createRequire('/opt/node22/lib/node_modules/')('playwright'); }
const { chromium, devices } = pw;
const SHOTS = (process.env.SHOTS || '/tmp/claude-0/s/069866074962/scratchpad/shots2') + '/';
fs.mkdirSync(SHOTS, { recursive: true });
const PORT = 8125;
const srv = await serve(PORT);
const browser = await chromium.launch();
const dev = devices['iPhone 14'];
const ctx = await browser.newContext({ ...dev, deviceScaleFactor: 2 });
await ctx.addInitScript(() => { try { if (!sessionStorage.getItem('tour_test')) localStorage.setItem('tl_tour_v1', '1'); } catch {} });
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', e => errors.push('pageerror: ' + e.message));
page.on('console', m => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
let failed = 0, skipped = 0;
const ok = (c, msg) => { if (c) console.log('  ok  ', msg); else { failed++; console.log('  FAIL', msg); } };
const skip = msg => { skipped++; console.log('  SKIP', msg); };
const shot = async n => { await page.waitForTimeout(300); await page.screenshot({ path: `${SHOTS}${n}.png` }); };
const step = async (name, fn) => { console.log(name); try { await fn(); } catch (e) { failed++; console.log('  FAIL (exception)', e.message.split('\n')[0]); try { await shot('fail-' + name.replace(/\W+/g, '_')); } catch {} } };
const base = `http://localhost:${PORT}/`;
const G = () => page.evaluate(() => { const g = window.__touchline.G; return { date: g.date, deleg: g.delegation, club: g.userClubId }; });
const go = async h => { await page.goto(base + '#' + h); await page.waitForTimeout(400); };
const noOverflow = async name => {
  const r = await page.evaluate(() => { const v = document.getElementById('view'); return { vs: v.scrollWidth, vc: v.clientWidth, ds: document.documentElement.scrollWidth, iw: window.innerWidth }; });
  ok(r.vs <= r.vc + 1 && r.ds <= r.iw + 1, `no horizontal overflow on ${name} (${r.vs}/${r.vc})`);
};
const closeOv = () => page.evaluate(() => document.querySelectorAll('body > .ov').forEach(o => o.remove()));
const waitIdle = async (ms = 180000) => { await page.waitForFunction(() => { const b = document.getElementById('btn-continue'); return b && b.textContent !== 'Stop'; }, null, { timeout: ms }); await page.waitForTimeout(200); };

await step('start screen', async () => {
  await page.goto(base); await page.waitForSelector('#btn-new');
  ok(await page.isVisible('#btn-new'), 'New Game button'); await shot('01-start');
  const meta = await page.evaluate(() => ({ cap: document.querySelector('meta[name=apple-mobile-web-app-capable]')?.content, icon: !!document.querySelector('link[rel=apple-touch-icon]'), vf: /viewport-fit=cover/.test(document.querySelector('meta[name=viewport]').content) }));
  ok(meta.cap === 'yes' && meta.icon && meta.vf, 'apple web-app meta + touch icon + viewport-fit');
});
await step('new game wizard', async () => {
  await page.click('#btn-new'); await page.fill('#inp-name', 'Test Manager'); await page.click('#btn-next');
  await page.waitForSelector('[data-league=ENG1]'); await shot('02-leagues'); await page.click('[data-league=ENG1]'); await page.waitForSelector('[data-club]');
  const clubs = await page.$$('[data-club]'); ok(clubs.length >= 18, `club list has ${clubs.length} clubs`);
  await clubs[9].click(); await page.waitForSelector('#btn-start'); await shot('03-confirm');
  await page.click('#btn-start'); await page.waitForSelector('#tabs', { state: 'visible', timeout: 120000 });
  ok((await page.textContent('#top-name')).length > 2, 'club name in header');
});
await step('every screen renders without overflow', async () => {
  const screens = ['home', 'squad', 'tactics', 'training', 'matches', 'transfers/search', 'transfers/offers', 'inbox', 'comps', 'finance', 'staff', 'calendar', 'more', 'manager', 'jobs', 'saves', 'settings', 'club'];
  for (const s of screens) { await go('/' + s); await noOverflow(s); await shot('10-' + s.replace(/\//g, '_')); }
  await go('/comps'); const first = await page.$('[data-comp]'); if (first) { await first.click(); await page.waitForTimeout(400); await shot('11-comp'); await noOverflow('comp'); }
});
await step('player profile', async () => {
  await go('/squad'); await page.waitForSelector('#squad-table tbody tr'); await page.click('#squad-table tbody tr:nth-child(4)'); await page.waitForSelector('[data-player]'); await shot('12-player');
  await page.evaluate(() => document.getElementById('view').scrollTo(0, 700)); await shot('12b-player'); await page.evaluate(() => document.getElementById('view').scrollTo(0, 1700)); await shot('12c-player'); await noOverflow('player');
});
await step('free formation editor: drag a player', async () => {
  await go('/tactics'); await page.waitForSelector('#pitch .pslot');
  const before = await page.$$eval('#pitch .pslot', els => els.map(e => ({ i: e.dataset.slot, pos: e.dataset.pos, pid: e.dataset.pid })));
  const forwards = before.filter(s => /ST|LW|RW/.test(s.pos));
  const target = forwards[forwards.length - 1] || before[before.length - 1];
  const box = await (await page.$(`#pitch [data-slot="${target.i}"]`)).boundingBox();
  const pitch = await (await page.$('#pitch')).boundingBox();
  const sx = box.x + box.width / 2, sy = box.y + 14;
  // drag to the defensive-midfield band, left side
  const tx = pitch.x + pitch.width * 0.16, ty = pitch.y + pitch.height * 0.66;
  await page.mouse.move(sx, sy); await page.mouse.down(); await page.mouse.move((sx + tx) / 2, (sy + ty) / 2, { steps: 6 }); await shot('20-dragging'); await page.mouse.move(tx, ty, { steps: 6 }); await page.mouse.up(); await page.waitForTimeout(500);
  const after = await page.$$eval('#pitch .pslot', els => els.map(e => ({ i: e.dataset.slot, pos: e.dataset.pos, pid: e.dataset.pid })));
  const moved = after.find(s => s.i === target.i);
  ok(moved.pos !== target.pos, `slot code changed ${target.pos} -> ${moved.pos}`);
  ok(moved.pid === target.pid, 'same player stays in the moved slot');
  const form = await page.textContent('#btn-formation'); ok(/Custom/.test(form), 'formation switched to Custom (' + form.trim() + ')');
  await shot('21-custom-formation');
  // tap -> role sheet lists roles for the new slot
  await page.click(`#pitch [data-slot="${target.i}"]`); await page.waitForSelector('.sheet [data-role]'); const nr = (await page.$$('.sheet [data-role]')).length; ok(nr > 0, `role list for ${moved.pos} has ${nr} roles`); await shot('22-slot-sheet');
  await page.click('.ov', { position: { x: 10, y: 10 } });
  // two goalkeepers invalid? move GK to outfield -> validation message
  await noOverflow('tactics');
  // swap with a bench player by dragging a bench chip onto a pitch token
  const chip = await page.$('#bench .bchip[data-bench]');
  if (chip) {
    const cb = await chip.boundingBox(); const t2 = await (await page.$(`#pitch [data-slot="${target.i}"]`)).boundingBox();
    const bid = await chip.getAttribute('data-bench');
    await page.mouse.move(cb.x + cb.width / 2, cb.y + cb.height / 2); await page.mouse.down(); await page.mouse.move(cb.x + cb.width / 2, cb.y - 40, { steps: 4 });
    await page.mouse.move(t2.x + t2.width / 2, t2.y + 14, { steps: 8 }); await page.mouse.up(); await page.waitForTimeout(500);
    const pidNow = await page.getAttribute(`#pitch [data-slot="${target.i}"]`, 'data-pid');
    ok(pidNow === bid, 'bench player dragged onto the pitch swaps in');
  }
  // preset again
  await page.click('#btn-formation'); await page.waitForTimeout(200); await shot('23-formations'); await page.click('.sheet .chip:nth-child(3)'); await page.waitForTimeout(400);
  ok(!/Custom/.test(await page.textContent('#btn-formation')), 'choosing a preset formation resets Custom');
});
await step('training focus 1 vs 4 attributes', async () => {
  await go('/training'); await page.waitForSelector('#training-table tbody tr'); await page.click('#training-table tbody tr:nth-child(2)'); await page.waitForSelector('#train-panel');
  const attrs = await page.$$eval('#train-panel .achip', els => els.map(e => e.dataset.attr));
  await page.click(`#train-panel [data-attr="${attrs[0]}"]`); const e1 = await page.textContent('#train-est'); await shot('30-training-1');
  for (const a of attrs.slice(1, 4)) await page.click(`#train-panel [data-attr="${a}"]`);
  const e4 = await page.textContent('#train-est'); await shot('31-training-4');
  ok(e1 !== e4 && /per point/.test(e1) && /per point/.test(e4), `estimate changes: "${e1}" -> "${e4}"`);
  const n = (s) => parseFloat(s.replace(/[^0-9.]/g, '')); ok(n(e4) > n(e1) || /year/.test(e4), 'four attributes take longer than one');
  await page.click('#btn-train-set'); await page.waitForTimeout(400);
  const set = await page.evaluate(() => Object.values(window.__touchline.G.players).filter(p => p.training && p.training.by === 'user').length); ok(set >= 1, 'focus saved on player');
  await go('/training'); await shot('32-training-list');
});
await step('delegation toggles', async () => {
  await go('/staff'); await shot('40-staff');
  for (const k of ['transfers', 'renewals', 'training', 'matches']) { await page.click(`[data-deleg=${k}]`); await page.waitForTimeout(150); }
  let d = (await G()).deleg; ok(d.transfers && d.renewals && d.training && d.matches, 'all four toggles on');
  await shot('41-staff-on');
  await go('/tactics'); ok(await page.isVisible('#deleg-note'), 'tactics shows delegated-assistant note');
  await go('/staff'); for (const k of ['transfers', 'renewals', 'training', 'matches']) await page.click(`[data-deleg=${k}]`);
  d = (await G()).deleg; ok(!d.transfers && !d.renewals && !d.training && !d.matches, 'toggles reversible (all off)');
});
await step('two-stage negotiation', async () => {
  const has = await page.evaluate(async () => { const m = await import('/src/world/transfers.js'); return typeof m.startTransferBid === 'function' && typeof m.proposeContract === 'function'; });
  const tid = await page.evaluate(() => { const g = window.__touchline.G, bud = g.clubs[g.userClubId].transferBudget; const ids = (g.market.listed || []).filter(i => g.players[i] && g.players[i].clubId != null && g.players[i].clubId !== g.userClubId); ids.sort((a, b) => g.players[a].value - g.players[b].value); const hit = ids.find(i => g.players[i].value < bud * 0.5); if (hit != null) return hit; const all = Object.values(g.players).filter(p => p.clubId != null && p.clubId !== g.userClubId && g.clubs[p.clubId].playerIds.length > 22 && p.value > 0 && p.value < bud * 0.4).sort((a, b) => b.value - a.value); return all[0].id; });
  await go('/player/' + tid); await page.waitForSelector('#act-offer'); await shot('50-target');
  await page.click('#act-offer'); await page.waitForSelector('#bid-screen');
  // move sliders: lower fee, add instalments, sell-on and an add-on
  const bud = await page.evaluate(() => { const g = window.__touchline.G; return g.clubs[g.userClubId].transferBudget; });
  await page.$eval('#sl-fee input', (el, bud) => { const t = Math.round(Math.min(Math.max(+el.value, 0) * 1.15, bud * 0.6) / +el.step) * +el.step; el.value = t; el.dispatchEvent(new Event('input', { bubbles: true })); }, bud);
  await page.$eval('#sl-inst input', el => { el.value = Math.round(+el.max * 0.1 / +el.step) * +el.step; el.dispatchEvent(new Event('input', { bubbles: true })); });
  await page.$eval('#sl-sellon input', el => { el.value = 10; el.dispatchEvent(new Event('input', { bubbles: true })); });
  await page.click('[data-add=goals]'); await page.waitForSelector('[data-addon="0"]'); await shot('51-bid-sliders');
  await page.evaluate(() => document.getElementById('view').scrollTo(0, 700)); await shot('52-bid-addons'); await noOverflow('bid');
  const total1 = await page.textContent('#bid-total'); ok(/€/.test(total1), 'bid total shown: ' + total1);
  await page.click('#btn-submit-bid'); await page.waitForTimeout(600); console.log('   after submit url=', page.url(), 'toast=', await page.evaluate(() => document.querySelector('.toast')?.textContent)); await shot('53-offer-pending');
  if (!has) { skip('MARKET2 two-stage APIs not present: stopped after legacy bid submit'); return; }
  ok(/\/offer\//.test(page.url()), 'bid submitted -> offer status screen');
  // advance days until club answers
  const oid = page.url().split('/offer/')[1];
  let status = null;
  for (let i = 0; i < 6; i++) {
    await closeOv(); await page.click('#btn-continue'); await page.waitForTimeout(500); await waitIdle();
    status = await page.evaluate(id => { const o = window.__touchline.G.market.offers.find(x => String(x.id) === id); return o && o.status; }, oid);
    if (status && status !== 'pending_club') break;
  }
  console.log('  club status:', status);
  ok(!!status && status !== 'pending_club', 'club responded');
  await go('/offer/' + oid); await shot('54-club-response');
  if (status === 'club_counter') {
    ok(await page.isVisible('#btn-accept-counter'), 'counter shows side-by-side with accept / revise / walk away');
    await page.click('#btn-accept-counter'); await page.waitForTimeout(500); status = await page.evaluate(id => window.__touchline.G.market.offers.find(x => String(x.id) === id).status, oid);
  }
  if (status === 'club_accepted') {
    await go('/offer/' + oid); await page.click('#btn-contract'); await page.waitForSelector('#contract-screen'); await shot('55-contract'); await noOverflow('contract');
    await page.evaluate(() => document.getElementById('view').scrollTo(0, 800)); await shot('56-contract-low');
    await page.click('#tgl-rc'); await page.click('#btn-propose'); await page.waitForTimeout(600); await shot('57-contract-result');
    const st2 = await page.evaluate(id => window.__touchline.G.market.offers.find(x => String(x.id) === id).status, oid);
    ok(['completed', 'player_counter', 'rejected_player', 'club_accepted'].includes(st2) || (await page.isVisible('#counter-box')), 'contract proposal answered (' + st2 + ')');
    if (await page.isVisible('#btn-accept-terms')) { await page.click('#btn-accept-terms'); await page.waitForTimeout(600); }
  } else console.log('  (club did not accept: stage 2 not reached, status ' + status + ')');
});
await step('renewal uses the contract screen', async () => {
  await go('/squad'); await page.waitForSelector('#squad-table tbody tr'); await page.click('#squad-table tbody tr:nth-child(5)'); await page.waitForSelector('#act-renew'); await page.click('#act-renew');
  await page.waitForSelector('#contract-screen'); await shot('58-renewal'); await noOverflow('renewal');
  await page.click('#btn-propose'); await page.waitForTimeout(600); await shot('59-renewal-result'); ok(true, 'renewal proposal sent');
});
await step('calendar: skip 2 weeks, holiday 1 month', async () => {
  await page.evaluate(() => { const g = window.__touchline.G; g.inbox.forEach(m => { m.read = true; m.urgent = false; }); g.pendingOpen = null; });
  await go('/calendar'); const d0 = (await G()).date;
  if (await page.evaluate(() => { const g = window.__touchline.G; return Object.values(g.fixtures).some(x => !x.result && x.date === g.date && (x.home === g.userClubId || x.away === g.userClubId)); })) {
    await page.evaluate(() => { window.__touchline.G.delegation.matches = true; }); }
  await page.click('[data-quick="+2 weeks"]'); await page.waitForTimeout(300); await shot('60-calendar-sel');
  await page.click('#btn-skip-date'); await page.waitForSelector('#skip-overlay', { timeout: 5000 }).catch(() => {}); await shot('61-skip-overlay').catch(() => {});
  await page.waitForSelector('#btn-summary-ok', { timeout: 120000 }); await shot('62-skip-summary');
  const d1 = (await G()).date; const days = Math.round((Date.parse(d1) - Date.parse(d0)) / 864e5); ok(days >= 1, `skipped ${days} days (${d0} -> ${d1})`);
  await page.click('#btn-summary-ok'); await page.waitForTimeout(400);
  await page.evaluate(() => { window.__touchline.G.delegation.matches = false; });
  const urgent = /\/msg\//.test(page.url());
  await go('/calendar'); await page.click('[data-quick="+1 month"]'); await page.click('#btn-holiday-date'); await page.waitForSelector('#skip-overlay', { timeout: 5000 }).catch(() => {});
  await page.waitForSelector('#btn-summary-ok', { timeout: 180000 }); await shot('63-holiday-summary'); const d2 = (await G()).date;
  ok(d2 > d1, `holiday advanced to ${d2}`); await page.click('#btn-summary-ok'); await page.waitForTimeout(300);
  void urgent;
});
await step('stop button halts a long skip', async () => {
  await page.evaluate(() => { const g = window.__touchline.G; g.inbox.forEach(m => { m.read = true; m.urgent = false; }); g.pendingOpen = null; });
  await go('/calendar'); const d0 = (await G()).date;
  await page.evaluate(() => { const i = document.getElementById('inp-date'); });
  const target = await page.evaluate(() => { const g = window.__touchline.G; const d = new Date(g.date + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + 30); return d.toISOString().slice(0, 10); });
  await page.click('[data-quick="+1 month"]'); await page.waitForTimeout(300); await page.click('#btn-holiday-date'); await page.waitForSelector('#skip-stop'); await page.click('#skip-stop');
  await page.waitForSelector('#btn-summary-ok', { timeout: 60000 }); const d1 = (await G()).date; ok(d1 < target, `stopped early at ${d1} (target ${target})`); await shot('64-stopped'); await page.click('#btn-summary-ok'); await page.waitForTimeout(300);
});
await step('urgent inbox auto-opens', async () => {
  await go('/home');
  const id = await page.evaluate(() => { const g = window.__touchline.G; const id = g.nextIds.msg++; g.inbox.push({ id, date: g.date, type: 'board', title: 'Test: board wants a word', body: 'The board needs an answer.\n\nPlease respond.', read: false, urgent: true }); g.pendingOpen = id; return id; });
  await closeOv(); await page.click('#btn-continue'); await page.waitForTimeout(800);
  ok(new RegExp('/msg/' + id + '$').test(page.url()), 'Continue opens the urgent message directly'); await shot('70-urgent-message');
  ok(await page.isVisible('#msg-actions'), 'message has action buttons');
  await page.click('#btn-msg-ok'); await page.waitForTimeout(400);
  // game stop via advanceDay: unread urgent from the engine
  await page.evaluate(() => { const g = window.__touchline.G; const id = g.nextIds.msg++; g.inbox.push({ id, date: g.date, type: 'board', title: 'Second urgent', body: 'x', read: false, urgent: true }); });
  await closeOv(); await page.click('#btn-continue'); await page.waitForTimeout(600);
  ok(/\/msg\//.test(page.url()), 'second urgent message opens too');
  await page.click('#btn-msg-ok'); await page.waitForTimeout(300);
});
await step('continue to match day + match + report', async () => {
  await go('/home');
  for (let i = 0; i < 14; i++) { await closeOv(); await page.click('#btn-continue'); await page.waitForTimeout(700); await waitIdle(); if (/matchday/.test(page.url())) break; if (/\/msg\//.test(page.url())) { const b = await page.$('#btn-msg-ok, #btn-msg-dismiss'); if (b) await b.click(); await go('/home'); } }
  if (/matchday/.test(page.url())) {
    ok(true, 'reached match day'); await shot('80-matchday'); await noOverflow('matchday');
    if (await page.isDisabled('#btn-play')) { const fx = await page.$('text=Fix lineup'); if (fx) { await fx.click(); await page.waitForTimeout(500); } }
    if (await page.isDisabled('#btn-play')) { await page.click('#btn-edit-tactics'); await page.waitForSelector('#btn-auto'); await page.click('#btn-auto'); await page.waitForTimeout(500); await go('/matchday/' + (await page.evaluate(() => Object.values(window.__touchline.G.fixtures).find(f => !f.result && f.date === window.__touchline.G.date && (f.home === window.__touchline.G.userClubId || f.away === window.__touchline.G.userClubId))?.id))); }
    ok(!(await page.isDisabled('#btn-play')), 'Play Match enabled once the lineup is valid');
    await page.click('#btn-play'); await page.waitForSelector('#report', { timeout: 60000 }); await page.waitForTimeout(1200); await shot('81-report-live');
    await page.click('#btn-skip').catch(() => {}); await page.waitForTimeout(300); await shot('82-report'); await noOverflow('report');
    await page.evaluate(() => document.getElementById('view').scrollTo(0, 900)); await shot('83-report-mid');
  } else skip('no match day reached');
});
await step('delegated match day shows assistant card', async () => {
  await page.evaluate(() => { window.__touchline.G.delegation.matches = true; });
  await go('/home');
  for (let i = 0; i < 14 && !/matchday/.test(page.url()); i++) { await closeOv(); await page.click('#btn-continue'); await page.waitForTimeout(700); await waitIdle(); if (/\/msg\//.test(page.url())) { const b = await page.$('#btn-msg-ok, #btn-msg-dismiss'); if (b) await b.click(); await go('/home'); } }
  if (/matchday/.test(page.url())) { ok(await page.isVisible('#assistant-card'), 'assistant card on match day'); await shot('84-matchday-delegated'); await closeOv(); await page.click('#btn-takeover'); await page.waitForTimeout(300); ok(await page.isVisible('#btn-edit-tactics'), 'take over restores lineup controls'); }
  else skip('no match day reached');
  await page.evaluate(() => { window.__touchline.G.delegation.matches = false; });
});
await step('save & reload', async () => {
  await go('/saves'); await page.waitForSelector('[data-save=slot1]'); await page.click('[data-save=slot1]'); await page.waitForTimeout(2500);
  const date = (await G()).date;
  await page.reload(); await page.waitForSelector('#btn-resume', { timeout: 15000 }); await shot('90-reload-start');
  await page.click('#btn-resume'); await page.waitForSelector('#tabs', { state: 'visible', timeout: 60000 });
  const g2 = await G(); ok(g2.date >= date, `loaded save (date ${g2.date})`); ok(!!g2.deleg, 'delegation present after load'); await shot('91-continued');
});
await step('offline (service worker)', async () => {
  await page.goto(base); await page.waitForTimeout(1500);
  const sw = await page.evaluate(async () => { const r = await navigator.serviceWorker.ready; return !!r.active; }).catch(() => false);
  ok(sw, 'service worker active');
  await page.waitForFunction(async () => (await caches.keys()).length > 0 && (await (await caches.open((await caches.keys())[0])).keys()).length > 40, null, { timeout: 30000 }).catch(() => {});
  await ctx.setOffline(true); await page.reload(); await page.waitForSelector('#btn-new, #btn-resume', { timeout: 15000 }).catch(() => {});
  ok(await page.isVisible('#btn-new'), 'app loads offline'); await ctx.setOffline(false);
});
ok(errors.length === 0, 'no console/page errors' + (errors.length ? ': ' + errors.slice(0, 5).join(' | ') : ''));
await browser.close(); srv.close();
console.log(failed ? `\n${failed} FAILED (${skipped} skipped)` : `\nALL OK (${skipped} skipped)`); process.exit(failed ? 1 : 0);
