// Stage 2: database + bookings through the server API (D1 schema on SQLite).
import test from 'node:test';
import assert from 'node:assert/strict';
import { setup, newBooking, freeSlot, D } from './helpers.mjs';

test('health says empty, then the sample data loads once', async () => {
  const t = await setup({}, { seed: false });
  let h = (await t.call('GET', '/api/health')).data;
  assert.equal(h.app, 'shavit-calendar'); assert.equal(h.empty, true); assert.equal(h.integrations, 'mock');
  const { sampleState } = await import('./helpers.mjs');
  const s = sampleState();
  assert.equal((await t.call('POST', '/api/import', { state: s })).status, 200);
  h = (await t.call('GET', '/api/health')).data;
  assert.equal(h.empty, false);
  assert.equal((await t.call('POST', '/api/import', { state: s })).status, 403, 'a second import needs force');
  const st = await t.state();
  assert.equal(st.bookings.length, s.bookings.length);
  assert.equal(st.guests.length, s.guests.length);
  assert.deepEqual(st.periods, s.periods);
  assert.deepEqual(st.notes, s.notes);
  assert.deepEqual(st.rules, s.rules);
  assert.deepEqual(st.addonCatalog, s.addonCatalog);
  assert.ok(st.bookings.every(b => b.payToken && b.payToken.length >= 12), 'every booking has a payment-link token');
  t.close();
});

test('reset is refused when demo mode is off', async () => {
  const t = await setup({ DEMO_MODE: '0' });
  assert.equal((await t.call('POST', '/api/import', { state: t.sample, force: true })).status, 403);
  t.close();
});

test('a new booking is saved, read back and found by dates', async () => {
  const t = await setup();
  const from = freeSlot(await t.state(), 6, 2);
  const b = newBooking({ from, to: D.add(from, 2) });
  const r = await t.call('POST', '/api/sync', { bookings: { [b.id]: b } });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const got = (await t.call('GET', `/api/bookings/${b.id}`)).data.booking;
  assert.equal(got.guest.name, 'אורח בדיקה'); assert.equal(got.unit, 6);
  assert.ok(got.payToken, 'server gave it a payment token'); assert.ok(got.createdAt);
  const list = (await t.call('GET', `/api/bookings?from=${from}&to=${D.add(from, 1)}`)).data.bookings;
  assert.ok(list.some(x => x.id === b.id));
  t.close();
});

test('the server refuses a double booking and keeps the old data', async () => {
  const t = await setup();
  const st = await t.state();
  const taken = st.bookings.find(x => x.kind === 'stay' && x.unit && x.status === 'confirmed' && x.from > D.todayIL());
  const b = newBooking({ unit: taken.unit, from: taken.from, to: D.add(taken.from, 1) });
  const r = await t.call('POST', '/api/sync', { bookings: { [b.id]: b }, notes: { [taken.from]: 'לא אמור להישמר' } });
  assert.equal(r.status, 409);
  assert.match(r.data.error, /תפוסה/);
  const after = await t.state();
  assert.ok(!after.bookings.some(x => x.id === b.id));
  assert.notEqual(after.notes[taken.from], 'לא אמור להישמר', 'nothing from a refused save is written');
  t.close();
});

test('too many people and bad dates are refused; rule breaks only warn', async () => {
  const t = await setup();
  const st = await t.state();
  const from = freeSlot(st, 6, 1);
  let r = await t.call('POST', '/api/sync', { bookings: { x1: newBooking({ id: 'x1', from, to: D.add(from, 1), adults: 4 }) } });
  assert.equal(r.status, 409); assert.match(r.data.error, /עד 2 אנשים/);
  r = await t.call('POST', '/api/sync', { bookings: { x2: newBooking({ id: 'x2', from, to: from }) } });
  assert.equal(r.status, 409);
  r = await t.call('POST', '/api/sync', { bookings: { x3: newBooking({ id: 'x3', from: '2027-02-30', to: '2027-03-02' }) } });
  assert.equal(r.status, 400);
  r = await t.call('POST', '/api/sync', { rules: { [`6|${from}`]: { cta: true } } });
  assert.equal(r.status, 200);
  r = await t.call('POST', '/api/sync', { bookings: { x4: newBooking({ id: 'x4', from, to: D.add(from, 1) }) } });
  assert.equal(r.status, 200); assert.ok(r.data.warnings.some(w => /אין כניסה/.test(w)));
  t.close();
});

test('cancel frees the unit; a block can be deleted; guests and notes save', async () => {
  const t = await setup();
  const st = await t.state();
  const from = freeSlot(st, 7, 2);
  const a = newBooking({ unit: 7, from, to: D.add(from, 2) });
  await t.call('POST', '/api/sync', { bookings: { [a.id]: a } });
  const b = newBooking({ unit: 7, from, to: D.add(from, 1) });
  assert.equal((await t.call('POST', '/api/sync', { bookings: { [b.id]: b } })).status, 409);
  assert.equal((await t.call('POST', '/api/sync', { bookings: { [a.id]: Object.assign({}, a, { status: 'cancelled' }) } })).status, 200);
  assert.equal((await t.call('POST', '/api/sync', { bookings: { [b.id]: b } })).status, 200);
  const blk = newBooking({ kind: 'block', unit: 5, from: freeSlot(st, 5, 1), guest: { name: 'תחזוקה', phone: '' } });
  blk.to = D.add(blk.from, 1);
  await t.call('POST', '/api/sync', { bookings: { [blk.id]: blk } });
  await t.call('POST', '/api/sync', { bookings: { [blk.id]: null } });
  const g = st.guests[0];
  await t.call('POST', '/api/sync', { guests: { [g.id]: Object.assign({}, g, { vip: true, notes: 'בדיקה' }) }, notes: { [from]: 'הערת בדיקה' } });
  const after = await t.state();
  assert.ok(!after.bookings.some(x => x.id === blk.id));
  assert.equal(after.guests.find(x => x.id === g.id).notes, 'בדיקה');
  assert.equal(after.notes[from], 'הערת בדיקה');
  await t.call('POST', '/api/sync', { notes: { [from]: null } });
  assert.equal((await t.state()).notes[from], undefined);
  t.close();
});

test('settings, add-on catalog and clearing the call log', async () => {
  const t = await setup();
  await t.call('POST', '/api/sync', { settings: { payProvider: 'icount', depositPct: 40 }, addonCatalog: [{ id: 'x', name: 'פיקניק', mode: 'item', price: 90 }] });
  let st = await t.state();
  assert.equal(st.settings.payProvider, 'icount'); assert.equal(st.addonCatalog[0].name, 'פיקניק');
  await t.call('POST', '/api/mock/whatsapp/send', { args: ['050-1112233', 'שלום', 'test'] });
  assert.ok((await t.state()).apiLog.length > 0);
  await t.call('POST', '/api/sync', { clearApiLog: true });
  assert.equal((await t.state()).apiLog.length, 0);
  t.close();
});

test('real connections are blocked until approved', async () => {
  const t = await setup({ INTEGRATIONS: 'live' });
  const r = await t.call('POST', '/api/mock/whatsapp/send', { args: ['050', 'x', 'y'] });
  assert.equal(r.status, 503); assert.match(r.data.error, /לא אושרו/);
  t.close();
});

test('unknown paths and bad JSON get clear errors', async () => {
  const t = await setup({}, { seed: false });
  assert.equal((await t.call('GET', '/api/nothing')).status, 404);
  const r = await t.call('POST', '/api/sync', undefined, { 'content-type': 'application/json' });
  assert.equal(r.status, 400);
  t.close();
});

test('the sample data itself has no double bookings, on any date (checked for 30 different "todays")', async () => {
  const { sampleState, Core } = await import('./helpers.mjs');
  const RealDate = Date;
  for (let k = 0; k < 30; k++) {
    // shift the clock so the generator runs as if "today" were another day
    const shift = k * 7 * 864e5;
    globalThis.Date = class extends RealDate { constructor(...a) { super(...(a.length ? a : [RealDate.now() + shift])); } static now() { return RealDate.now() + shift; } };
    let st;
    try { st = sampleState(); } finally { globalThis.Date = RealDate; }
    const C = Core.make(() => st);
    for (const b of st.bookings) if (b.unit && b.status === 'confirmed' && b.kind !== 'meal') assert.equal(C.conflicts(b.unit, b.from, b.to, b.id).length, 0, `day shift ${k}: ${b.unit} ${b.from}`);
  }
});
