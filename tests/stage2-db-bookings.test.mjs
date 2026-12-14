// Stage 2: database + bookings through the server API (D1 schema on SQLite).
import test from 'node:test';
import assert from 'node:assert/strict';
import { setup, newBooking, freeSlot, D, Core } from './helpers.mjs';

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

test('the server refuses a double booking alone; the other changes in the same save still go in', async () => {
  const t = await setup();
  const st = await t.state();
  const taken = st.bookings.find(x => x.kind === 'stay' && x.unit && x.status === 'confirmed' && x.from > D.todayIL());
  const b = newBooking({ unit: taken.unit, from: taken.from, to: D.add(taken.from, 1) });
  const ok = newBooking({ unit: 6, from: freeSlot(st, 6, 1) }); ok.to = D.add(ok.from, 1);
  const r = await t.call('POST', '/api/sync', { bookings: { [b.id]: b, [ok.id]: ok }, notes: { [taken.from]: 'הערה שנשמרת' } });
  assert.equal(r.status, 200);
  assert.equal(r.data.rejected.length, 1); assert.equal(r.data.rejected[0].id, b.id);
  assert.match(r.data.rejected[0].error, /תפוסה/);
  const after = await t.state();
  assert.ok(!after.bookings.some(x => x.id === b.id), 'the double booking is not saved');
  assert.ok(after.bookings.some(x => x.id === ok.id), 'the good booking in the same save is saved');
  assert.equal(after.notes[taken.from], 'הערה שנשמרת', 'unrelated changes are saved');
  assert.ok(after.bookings.find(x => x.id === taken.id).unit === taken.unit);
  t.close();
});

test('too many people and bad dates are refused; rule breaks only warn', async () => {
  const t = await setup();
  const st = await t.state();
  const from = freeSlot(st, 6, 1);
  let r = await t.call('POST', '/api/sync', { bookings: { x1: newBooking({ id: 'x1', from, to: D.add(from, 1), adults: 4 }) } });
  assert.match(r.data.rejected[0].error, /עד 2 אנשים/);
  r = await t.call('POST', '/api/sync', { bookings: { x2: newBooking({ id: 'x2', from, to: from }) } });
  assert.equal(r.data.rejected.length, 1);
  r = await t.call('POST', '/api/sync', { bookings: { x3: newBooking({ id: 'x3', from: '2027-02-30', to: '2027-03-02' }) } });
  assert.match(r.data.rejected[0].error, /תאריך/);
  assert.ok(!(await t.state()).bookings.some(x => ['x1', 'x2', 'x3'].includes(x.id)));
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
  assert.equal((await t.call('POST', '/api/sync', { bookings: { [b.id]: b } })).data.rejected.length, 1);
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

test('a channel booking is never refused: too many people is a warning, a taken unit sends it to parking', async () => {
  const t = await setup();
  const st = await t.state();
  const from = freeSlot(st, 6, 2);
  const big = newBooking({ unit: 6, from, to: D.add(from, 2), adults: 2, children: 2, source: 'booking', extRef: 'BDC-777', wubook: { rcode: 1 } });
  let r = await t.call('POST', '/api/sync', { bookings: { [big.id]: big } });
  assert.equal(r.data.rejected.length, 0); assert.ok(r.data.warnings.some(w => /עד 2 אנשים/.test(w)));
  const taken = st.bookings.find(x => x.kind === 'stay' && x.unit === 3 && x.status === 'confirmed' && x.from > D.todayIL());
  const clash = newBooking({ unit: 3, from: taken.from, to: taken.to, source: 'booking', extRef: 'BDC-778', wubook: { rcode: 2 } });
  r = await t.call('POST', '/api/sync', { bookings: { [clash.id]: clash } });
  assert.deepEqual(r.data.adjusted, [clash.id]);
  const after = await t.state();
  const saved = after.bookings.find(x => x.id === clash.id);
  assert.equal(saved.unit, null); assert.equal(saved.overbooked.wanted, 3);
  assert.equal(after.bookings.find(x => x.id === taken.id).unit, 3);
  t.close();
});

test('editing prices after a booking is made does not change its total (server)', async () => {
  const t = await setup();
  const st = await t.state();
  const from = freeSlot(st, 5, 2);
  const b = newBooking({ unit: 5, from, to: D.add(from, 2), adults: 4 });
  await t.call('POST', '/api/sync', { bookings: { [b.id]: b } });
  const C1 = Core.make(() => st);
  let after = await t.state();
  const saved = after.bookings.find(x => x.id === b.id);
  assert.ok(saved.rates && Object.keys(saved.rates.nights).length === 2, 'prices frozen on save');
  const before = Core.make(() => after).totals(saved).total;
  await t.call('POST', '/api/sync', { ov: { direct: { [`5|${from}`]: { price: 9999 } }, booking: {} } });
  after = await t.state();
  assert.equal(Core.make(() => after).totals(after.bookings.find(x => x.id === b.id)).total, before);
  assert.ok(C1);
  t.close();
});

test('old bookings without frozen prices get them once, on the first read', async () => {
  const t = await setup();
  const st = await t.state();
  assert.ok(st.bookings.filter(b => b.kind === 'stay' && b.unit).every(b => b.rates), 'sample data is frozen on import');
  const one = st.bookings.find(b => b.kind === 'stay' && b.unit);
  const raw = JSON.parse((await t.DB.prepare('SELECT data FROM bookings WHERE id = ?').bind(one.id).first()).data);
  delete raw.rates;
  await t.DB.prepare('UPDATE bookings SET data = ? WHERE id = ?').bind(JSON.stringify(raw), one.id).run();
  const again = await t.state();
  assert.ok(again.bookings.find(b => b.id === one.id).rates);
  t.close();
});
