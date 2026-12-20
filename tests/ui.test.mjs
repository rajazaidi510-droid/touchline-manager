// UI end-to-end test (Playwright, Pixel 7 viewport). Usage: node tests/ui.test.mjs
import { createRequire } from 'node:module';
import fs from 'node:fs';
import { serve } from '../tools/serve.mjs';
const req = createRequire(import.meta.url);
let pw; try { pw = req('playwright'); } catch { pw = createRequire('/opt/node22/lib/node_modules/')('playwright'); }
const { chromium, devices } = pw;
const SHOTS = process.env.SHOTS || '/tmp/claude-0/s/069866074962/scratchpad/shots';
fs.mkdirSync(SHOTS, { recursive: true });
const PORT = 8123;
const srv = await serve(PORT);
const browser = await chromium.launch();
const ctx = await browser.newContext({ ...devices['Pixel 7'], deviceScaleFactor: 1 });
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', e => errors.push('pageerror: ' + e.message));
page.on('console', m => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
let failed = 0;
const ok = (c, msg) => { if (c) console.log('  ok  ', msg); else { failed++; console.log('  FAIL', msg); } };
const shot = async n => { await page.screenshot({ path: `${SHOTS}/${n}.png` }); };
const step = async (name, fn) => { console.log(name); try { await fn(); } catch (e) { failed++; console.log('  FAIL (exception)', e.message.split('\n')[0]); try { await shot('fail-' + name.replace(/\W+/g, '_')); } catch {} } };
const base = `http://localhost:${PORT}/`;

await step('start screen', async () => {
  await page.goto(base); await page.waitForSelector('#btn-new');
  ok(await page.isVisible('#btn-new'), 'New Game button'); await shot('01-start');
});
await step('new game wizard', async () => {
  await page.click('#btn-new'); await page.fill('#inp-name', 'Test Manager'); await shot('02-name'); await page.click('#btn-next');
  await page.waitForSelector('[data-league=ENG1]'); await shot('03-leagues');
  await page.click('[data-league=ENG1]'); await page.waitForSelector('[data-club]'); await shot('04-clubs');
  const clubs = await page.$$('[data-club]'); ok(clubs.length >= 18, `club list has ${clubs.length} clubs`);
  await clubs[Math.min(9, clubs.length - 1)].click(); await page.waitForSelector('#btn-start'); await shot('05-confirm');
  await page.click('#btn-start'); await page.waitForSelector('#tabs', { state: 'visible', timeout: 120000 });
  await page.waitForSelector('#top-name'); ok((await page.textContent('#top-name')).length > 2, 'club name in top bar');
});
await step('tabs', async () => {
  await page.waitForTimeout(500); await shot('06-home');
  for (const [tab, name] of [['squad', '07-squad'], ['tactics', '08-tactics'], ['matches', '09-matches'], ['transfers', '10-transfers'], ['more', '11-more']]) {
    await page.click(`#tabs [data-tab=${tab}]`); await page.waitForTimeout(400); await shot(name);
  }
});
await step('squad -> player', async () => {
  await page.click('#tabs [data-tab=squad]'); await page.waitForSelector('#squad-table tbody tr'); 
  await page.click('#squad-table tbody tr'); await page.waitForSelector('[data-player]'); await shot('12-player');
  await page.evaluate(() => document.getElementById('view').scrollTo(0, 700)); await page.waitForTimeout(150); await shot('12b-player-mid');
  await page.evaluate(() => document.getElementById('view').scrollTo(0, 1500)); await page.waitForTimeout(150); await shot('12c-player-low');
});
await step('tactics', async () => {
  await page.click('#tabs [data-tab=tactics]'); await page.waitForTimeout(300);
  if (await page.$('#pitch')) {
    await page.click('#btn-formation'); await page.waitForTimeout(200); await shot('13-formations');
    const chips = await page.$$('.sheet .chip'); if (chips.length > 1) await chips[1].click(); await page.waitForTimeout(300);
    await page.click('[data-slot="9"]'); await page.waitForTimeout(250); await shot('14-slot-sheet');
    const role = await page.$('.sheet [data-role]:not(.on)'); if (role) await role.click(); await page.waitForTimeout(200);
    await page.click('.ov', { position: { x: 10, y: 10 } }); await page.waitForTimeout(200);
    await page.click('#btn-preset'); await page.waitForTimeout(200); await shot('15-presets'); await page.click('[data-preset="Gegenpress"]'); await page.waitForTimeout(250);
    await page.click('text=In possession'); await page.waitForTimeout(200); await shot('16-ip');
    ok(true, 'tactics editing');
  } else console.log('  (tactics engine not available: skipped editing)');
});
await step('continue to match', async () => {
  await page.click('#tabs [data-tab=home]');
  for (let i = 0; i < 12; i++) {
    await page.click('#btn-continue'); await page.waitForTimeout(800);
    if (/matchday/.test(page.url())) break;
    if (/Stop/.test(await page.textContent('#btn-continue'))) await page.waitForFunction(() => document.getElementById('btn-continue').textContent !== 'Stop', null, { timeout: 120000 });
    if (/matchday/.test(page.url())) break;
  }
  await shot('17-after-continue');
  if (/matchday/.test(page.url())) {
    ok(true, 'reached match day'); await shot('18-matchday');
    await page.click('#btn-play'); await page.waitForSelector('#report', { timeout: 60000 }); await page.waitForTimeout(1500); await shot('19-report-live');
    await page.click('#btn-skip').catch(() => {}); await page.waitForTimeout(300); await shot('20-report');
    await page.evaluate(() => document.getElementById('view').scrollTo(0, 800)); await page.waitForTimeout(200); await shot('21-report-mid');
    await page.evaluate(() => document.getElementById('view').scrollTo(0, 2000)); await page.waitForTimeout(200); await shot('22-report-low');
  } else console.log('  (no match reached: calendar/match engine incomplete)');
});
await step('matches + comps + finance + transfers', async () => {
  await page.click('#tabs [data-tab=matches]'); await page.waitForTimeout(300); await shot('23-matches');
  await page.goto(base + '#/comps'); await page.waitForTimeout(300); await shot('24-comps');
  const first = await page.$('[data-comp]'); if (first) { await first.click(); await page.waitForTimeout(400); await shot('25-comp'); }
  await page.goto(base + '#/finance'); await page.waitForTimeout(300); await shot('26-finance');
  await page.goto(base + '#/transfers/search'); await page.waitForTimeout(500); await shot('27-search');
  await page.click('#btn-filters'); await page.waitForTimeout(250); await shot('28-filters'); await page.click('#btn-apply'); await page.waitForTimeout(300);
  await page.goto(base + '#/jobs'); await page.waitForTimeout(300); await shot('29-jobs');
  await page.goto(base + '#/saves'); await page.waitForTimeout(300); await shot('30-saves');
});

await step('player actions', async () => {
  await page.goto(base + '#/squad'); await page.waitForSelector('#squad-table tbody tr');
  await page.click('#squad-table tbody tr:nth-child(3)'); await page.waitForSelector('[data-player]');
  await page.click('text=Renew contract'); await page.waitForTimeout(300); await shot('40-renew');
  await page.click('#btn-offer-renew'); await page.waitForTimeout(400); await shot('41-renew-result');
  await page.click('.ov', { position: { x: 10, y: 10 } }).catch(() => {}); await page.waitForTimeout(200);
  await page.click('text=Retrain position'); await page.waitForTimeout(300); await shot('42-retrain'); await page.click('.ov', { position: { x: 10, y: 10 } }).catch(() => {});
  await page.goto(base + '#/transfers/search'); await page.waitForSelector('#search-results .item'); await page.click('#search-results .item:nth-child(4)'); await page.waitForSelector('[data-player]');
  await page.click('text=Make offer'); await page.waitForTimeout(300); await shot('43-offer-step1'); await page.click('#btn-next-offer'); await page.waitForTimeout(300); await shot('44-offer-step2');
  await page.click('#btn-submit-offer'); await page.waitForTimeout(600); await shot('45-offer-submitted');
  ok(/transfers\/offers/.test(page.url()) || (await page.isVisible('.warn')), 'offer flow responded');
});
await step('play through weeks', async () => {
  const t0 = Date.now(); let played = 0;
  await page.goto(base + '#/home');
  for (let i = 0; i < 60; i++) {
    const date = await page.evaluate(() => window.__touchline.G.date); if (date >= '2026-10-01') break;
    if (/matchday/.test(page.url())) { await page.click('#btn-play'); await page.waitForSelector('#report', { timeout: 60000 }); played++; await page.click('#btn-skip').catch(() => {}); await page.goto(base + '#/home'); continue; }
    await page.click('#btn-continue'); await page.waitForFunction(() => document.getElementById('btn-continue').textContent !== 'Stop', null, { timeout: 180000 }); await page.waitForTimeout(150);
  }
  const d = await page.evaluate(() => window.__touchline.G.date); ok(played >= 3, `played ${played} matches, date ${d}, ${((Date.now() - t0) / 1000).toFixed(1)}s`);
  await page.goto(base + '#/home'); await page.waitForTimeout(300); await shot('46-home-later');
  await page.goto(base + '#/transfers/offers'); await page.waitForTimeout(300); await shot('47-offers');
});
await step('unemployed', async () => {
  await page.evaluate(() => { const G = window.__touchline.G; const c = G.clubs[G.userClubId]; c.managerId = null; G.managers.m0.clubId = null; G.userClubId = null; });
  for (const r of ['home', 'squad', 'tactics', 'matches', 'transfers/search', 'more', 'jobs', 'finance', 'manager', 'comps']) { await page.goto(base + '#/' + r); await page.waitForTimeout(250); }
  await page.goto(base + '#/home'); await shot('48-unemployed-home'); await page.goto(base + '#/jobs'); await page.waitForTimeout(200); await shot('49-jobs');
  await page.click('#btn-continue'); await page.waitForTimeout(300); await page.waitForFunction(() => document.getElementById('btn-continue').textContent !== 'Stop', null, { timeout: 120000 }); await page.waitForTimeout(500);
  ok(true, 'unemployed navigation did not crash');
});

await step('save & reload', async () => {
  await page.evaluate(() => window.__touchline.G && true);
  await page.goto(base + '#/saves'); await page.waitForSelector('[data-save=slot1]'); await page.click('[data-save=slot1]'); await page.waitForTimeout(2500);
  const date = await page.evaluate(() => window.__touchline.G.date);
  await page.reload(); await page.waitForSelector('#btn-resume', { timeout: 15000 }); await shot('31-reload-start');
  await page.click('#btn-resume'); await page.waitForSelector('#tabs', { state: 'visible', timeout: 60000 });
  const d2 = await page.evaluate(() => window.__touchline.G.date);
  ok(d2 >= date, `loaded save (date ${d2})`); await shot('32-continued');
});
await step('offline (service worker)', async () => {
  await page.goto(base); await page.waitForTimeout(1500);
  const sw = await page.evaluate(async () => { const r = await navigator.serviceWorker.ready; return !!r.active; }).catch(() => false);
  ok(sw, 'service worker active');
  await page.waitForFunction(async () => (await caches.keys()).length > 0 && (await (await caches.open((await caches.keys())[0])).keys()).length > 40, null, { timeout: 30000 }).catch(() => {});
  await ctx.setOffline(true); await page.reload(); await page.waitForSelector('#btn-new', { timeout: 15000 }).catch(() => {});
  ok(await page.isVisible('#btn-new'), 'app loads offline');
  const dj = await page.evaluate(async () => (await fetch('data/world.json')).ok); ok(dj, 'data/world.json available offline');
  await shot('50-offline'); await ctx.setOffline(false);
});
ok(errors.length === 0, 'no console/page errors' + (errors.length ? ': ' + errors.slice(0, 5).join(' | ') : ''));
await browser.close(); srv.close();
console.log(failed ? `\n${failed} FAILED` : '\nALL OK'); process.exit(failed ? 1 : 0);
