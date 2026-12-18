/* End-to-end check in a real browser (Playwright + Chromium):
   1) with the server (D1 on SQLite): create a booking, change a price, a Booking.com booking comes in, the guest pays by link;
   2) without a server (the static preview): screens work and save in the browser.
   Run: npm run test:e2e   (needs Playwright with Chromium installed) */
import { createRequire } from 'node:module';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import assert from 'node:assert/strict';
import { start } from '../../server/dev.mjs';
import '../../public/js/core.js';

const require = createRequire(import.meta.url);
let chromium;
try { ({ chromium } = require('playwright')); } catch (e) { console.log('Playwright is not installed; skipping e2e.'); process.exit(0); }
const D = globalThis.ShavitCore.dates;

const dir = mkdtempSync(join(tmpdir(), 'shavit-e2e-'));
const srv = await start({ port: 0, file: join(dir, 'e2e.sqlite') });
const browser = await chromium.launch();
const api = async (path, opt = {}) => (await fetch(srv.url + path, Object.assign({ headers: { 'content-type': 'application/json' } }, opt))).json();
let failed = 0;
async function step(name, fn) {
  try { await fn(); console.log('ok  -', name); } catch (e) { failed++; console.log('FAIL-', name, '\n     ', e.message.split('\n')[0]); }
}

const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
const errors = [];
page.on('pageerror', e => errors.push(e.message));
page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });

await step('server mode: the app connects and loads the sample data into the database', async () => {
  await page.goto(srv.url + '/#board');
  await page.waitForSelector('#mode.on', { state: 'attached', timeout: 10000 });
  await page.waitForSelector('.sdot[data-s=ok]', { timeout: 10000 }); // the computer look shows the status as a dot in the side menu
  const st = (await api('/api/state')).state;
  assert.ok(st.bookings.length > 50);
});

let newId;
await step('server mode: a booking made on the booking page is saved in the database', async () => {
  const st = (await api('/api/state')).state;
  const C = globalThis.ShavitCore.make(() => st);
  let from = D.add(D.todayIL(), 10);
  while (C.conflicts(6, from, D.add(from, 2)).length) from = D.add(from, 1);
  await page.evaluate(() => { location.hash = 'booking-new'; });
  await page.waitForSelector('[data-k="guest.name"]');
  await page.selectOption('[data-k="unit"]', '6');
  await page.fill('[data-k="from"]', from);
  await page.dispatchEvent('[data-k="from"]', 'input');
  await page.fill('[data-k="to"]', D.add(from, 2));
  await page.dispatchEvent('[data-k="to"]', 'input');
  await page.fill('[data-k="guest.name"]', 'בדיקת מערכת');
  await page.dispatchEvent('[data-k="guest.name"]', 'input');
  await page.fill('[data-k="guest.phone"]', '050-9090909');
  await page.dispatchEvent('[data-k="guest.phone"]', 'input');
  await page.click('#sum-box [data-a="save"]');
  await page.waitForFunction(() => location.hash === '#board');
  for (let i = 0; i < 20 && !newId; i++) {
    await page.waitForTimeout(250);
    const b = (await api('/api/state')).state.bookings.find(x => x.guest.name === 'בדיקת מערכת');
    if (b) { newId = b.id; assert.equal(b.unit, 6); assert.equal(b.from, from); }
  }
  assert.ok(newId, 'booking reached the server');
});

await step('server mode: a price changed in the grid is saved and sent to Booking.com (mock)', async () => {
  await page.evaluate(() => { location.hash = 'prices'; });
  await page.waitForSelector('input.pr');
  const cell = page.locator('td.pc[data-u="3"] input.pr').nth(2);
  const date = await page.locator('td.pc[data-u="3"]').nth(2).getAttribute('data-d');
  const st0 = (await api('/api/state')).state;
  const hit = st0.bookings.filter(b => b.kind === 'stay' && b.status === 'confirmed' && b.from <= date && date < b.to && b.source !== 'booking');
  const totalsOf = st => Object.fromEntries(hit.map(b => [b.id, globalThis.ShavitCore.make(() => st).totals(st.bookings.find(x => x.id === b.id)).total]));
  const before = totalsOf(st0);
  await cell.fill('1234');
  await cell.press('Enter');
  await cell.blur();
  await page.click('[data-act="save"]');
  let ok = false;
  for (let i = 0; i < 20 && !ok; i++) { await page.waitForTimeout(250); const st = (await api('/api/state')).state; ok = (st.ov.direct[`3|${date}`] || {}).price === 1234; }
  assert.ok(ok, 'price stored');
  assert.deepEqual(totalsOf((await api('/api/state')).state), before, 'existing bookings keep their price (QA #1)');
});

await step('server mode: day restrictions set right in the grid are saved and enforced on the booking page', async () => {
  await page.evaluate(() => { location.hash = 'prices'; });
  // The rule controls in the cells are folded away by default; show them.
  await page.waitForSelector('[data-act="rules"]');
  if (!(await page.locator('td.pc [data-rf="cta"]').count())) await page.click('[data-act="rules"]');
  await page.waitForSelector('td.pc[data-u="2"] [data-rf="cta"]');
  const td = page.locator('td.pc[data-u="2"]').nth(4);
  const date = await td.getAttribute('data-d');
  await td.locator('[data-rf="cta"]').check();
  await page.locator('td.pc[data-u="2"]').nth(4).locator('[data-rf="ctd"]').check();
  const mx = page.locator('td.pc[data-u="2"]').nth(4).locator('[data-rf="maxNights"]');
  await mx.fill('5'); await mx.press('Tab');
  const mn = page.locator('td.pc[data-u="2"]').nth(4).locator('[data-rf="minNights"]');
  await mn.fill('3'); await mn.press('Tab');
  await page.click('[data-act="save"]');
  let r;
  for (let i = 0; i < 20; i++) { await page.waitForTimeout(250); r = (await api('/api/state')).state.rules[`2|${date}`]; if (r && r.maxNights) break; }
  assert.deepEqual(r, { cta: true, ctd: true, maxNights: 5, minNights: 3 }, JSON.stringify(r));
  const push = (await api('/api/state')).state.apiLog.find(x => x.url.endsWith('/inventory/rooms/calendar') && x.request.some(q => q.roomId === 772087 && q.calendar.some(c => c.from === date && /noCheckIn/.test(c.override))));
  assert.ok(push, 'sent to Booking.com (mock)');
  // A booking arriving that day must ask for confirmation.
  const st = (await api('/api/state')).state;
  const free = globalThis.ShavitCore.make(() => st).conflicts(2, date, D.add(date, 1)).length === 0;
  if (free) {
    await page.evaluate(() => { location.hash = 'booking-new'; });
    await page.waitForSelector('[data-k="guest.name"]');
    await page.selectOption('[data-k="unit"]', '2');
    await page.fill('[data-k="from"]', date); await page.dispatchEvent('[data-k="from"]', 'input');
    await page.fill('[data-k="to"]', D.add(date, 1)); await page.dispatchEvent('[data-k="to"]', 'input');
    await page.fill('[data-k="guest.name"]', 'בדיקת הגבלות'); await page.dispatchEvent('[data-k="guest.name"]', 'input');
    await page.click('#sum-box [data-a="save"]');
    await page.waitForSelector('dialog[open] >> text=עוברת על הגבלות');
    await page.click('dialog[open] button.ghost:has-text("סגירה")');
    await page.click('#sum-box [data-a="back"]'); // leave the unsaved form on purpose (no unsaved-changes prompt)
  }
});

await step('server mode: a Booking.com booking comes in (simulation) and appears', async () => {
  await page.evaluate(() => { location.hash = 'mocks'; });
  await page.waitForSelector('[data-ch="new"]');
  const before = (await api('/api/state')).state.bookings.length;
  await page.click('[data-ch="new"]');
  await page.waitForSelector('#ch-out a');
  const after = (await api('/api/state')).state.bookings.length;
  assert.equal(after, before + 1);
});

await step('server mode: the guest pays through the permanent link; the booking page shows it', async () => {
  const b = (await api('/api/state')).state.bookings.find(x => x.id === newId);
  const guest = await browser.newPage({ viewport: { width: 390, height: 800 } });
  await guest.goto(`${srv.url}/pay/${b.payToken}?k=deposit`);
  await guest.click('button.ok');
  await guest.waitForSelector('text=התשלום התקבל');
  await guest.close();
  await page.evaluate(id => { location.hash = 'booking-' + id; }, newId);
  await page.waitForSelector('#sum-box');
  await page.waitForTimeout(800);
  const got = (await api(`/api/bookings/${newId}`)).booking;
  assert.equal(got.payments.length, 1);
  assert.equal(got.invoices.length, 1);
});

await step('server mode: a payment recorded on the payments screen is saved, also after fresh data arrived', async () => {
  await page.evaluate(() => { location.hash = 'board'; });
  await page.waitForTimeout(300);
  await page.evaluate(id => { location.hash = 'pay-' + id; }, newId);
  await page.waitForSelector('[data-x="manual"]');
  await page.waitForTimeout(1500); // the background pull replaces the state meanwhile
  const before = (await api(`/api/bookings/${newId}`)).booking.payments.length;
  await page.click('[data-x="manual"]');
  await page.fill('#mp-amt', '100');
  await page.click('dialog[open] [data-i="0"]');
  // Above the balance (the guest may already have paid it all), the app asks for a second press on purpose.
  await page.waitForTimeout(300);
  if (await page.locator('dialog[open] #mp-amt').count()) await page.click('dialog[open] [data-i="0"]');
  let got;
  for (let i = 0; i < 20; i++) { await page.waitForTimeout(250); got = (await api(`/api/bookings/${newId}`)).booking; if (got.payments.length > before) break; }
  assert.equal(got.payments.length, before + 1, 'payment reached the server');
  assert.equal(got.payments.at(-1).amount, 100);
});

await step('server mode: no errors in the browser console', async () => { assert.deepEqual(errors, []); });

// ---- browser-only (static preview) ----
const p2 = await browser.newPage({ viewport: { width: 390, height: 844 } });
const errs2 = [];
p2.on('pageerror', e => errs2.push(e.message));
await p2.route('**/api/**', r => r.fulfill({ status: 404, body: 'not found' }));
await step('preview mode (no server): every screen opens on a phone without errors', async () => {
  await p2.goto(srv.url + '/#board');
  await p2.waitForSelector('.board, table', { timeout: 10000 });
  for (const h of ['prices', 'booking-new', 'guests', 'reports', 'mocks', 'board']) { await p2.evaluate(h => { location.hash = h; }, h); await p2.waitForTimeout(300); }
  assert.match(await p2.textContent('#mode'), /בדפדפן/);
  await p2.evaluate(() => { location.hash = 'mocks'; });
  await p2.click('[data-ch="new"]');
  await p2.waitForSelector('#ch-out a');
  assert.deepEqual(errs2, []);
});

await browser.close();
await srv.close();
rmSync(dir, { recursive: true, force: true });
console.log(failed ? `\n${failed} e2e step(s) failed` : '\nall e2e steps passed');
process.exit(failed ? 1 : 0);
