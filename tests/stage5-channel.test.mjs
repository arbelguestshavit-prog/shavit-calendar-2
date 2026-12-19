// Stage 5: channel manager (Beds24 -> Booking.com), all mocked.
import test from 'node:test';
import assert from 'node:assert/strict';
import { setup, newBooking, freeSlot, Core, D } from './helpers.mjs';

const hook = (t, body) => t.call('POST', '/api/channel/beds24/webhook?s=test-secret', body);
const calendarPushes = log => log.filter(x => x.url.endsWith('/inventory/rooms/calendar'));

test('the webhook needs the secret', async () => {
  const t = await setup();
  assert.equal((await t.call('POST', '/api/channel/beds24/webhook', { id: 1 })).status, 403);
  t.close();
});

test('a new Booking.com booking lands on its unit, links a guest card and closes the dates', async () => {
  const t = await setup();
  const from = freeSlot(await t.state(), 3, 2);
  const r = await hook(t, { booking: { id: 71234567, apiReference: '5550001', roomId: 772088, status: 'confirmed', arrival: from, departure: D.add(from, 2), numAdult: 2, numChild: 1, firstName: 'Lena', lastName: 'Hoffmann', mobile: '+49 151 1234567', price: 2600 } });
  assert.equal(r.status, 200); assert.equal(r.data.action, 'created'); assert.equal(r.data.overbooked, false);
  const st = await t.state();
  const b = st.bookings.find(x => x.id === r.data.bookingId);
  assert.equal(b.unit, 3); assert.equal(b.source, 'booking'); assert.equal(b.extRef, 'BDC-5550001'); assert.equal(b.priceOverride, 2600);
  assert.equal(b.guest.name, 'Lena Hoffmann');
  assert.ok(st.guests.some(g => g.id === b.guestId));
  const push = calendarPushes(await t.log()).at(-1);
  const days = push.request.filter(r => r.roomId === 772088).flatMap(r => r.calendar);
  assert.ok(days.every(d => d.numAvail === 0) && days.length === 2, 'both nights now closed on Booking.com');
  assert.ok(push.request.find(r => r.roomId === 772793).calendar.every(d => d.numAvail === 0), 'whole compound closed too');
  t.close();
});

test('the same webhook twice changes nothing; a change moves the dates; a cancel frees the unit', async () => {
  const t = await setup();
  const from = freeSlot(await t.state(), 4, 3);
  const body = { id: 71000001, apiReference: '5550002', roomId: 772089, status: 'confirmed', arrival: from, departure: D.add(from, 2), numAdult: 2, firstName: 'James', lastName: 'Carter' };
  const r1 = await hook(t, body);
  assert.equal((await hook(t, body)).data.action, 'unchanged');
  const r3 = await hook(t, Object.assign({}, body, { departure: D.add(from, 3) }));
  assert.equal(r3.data.action, 'updated');
  let st = await t.state();
  assert.equal(st.bookings.filter(x => x.beds24Id === '71000001').length, 1, 'never duplicated');
  assert.equal(st.bookings.find(x => x.id === r1.data.bookingId).to, D.add(from, 3));
  const r4 = await hook(t, Object.assign({}, body, { status: 'cancelled' }));
  assert.equal(r4.data.action, 'cancelled');
  st = await t.state();
  assert.equal(Core.make(() => st).avail(4, from).n, 1);
  const last = calendarPushes(await t.log()).at(-1).request.find(r => r.roomId === 772089).calendar;
  assert.ok(last.every(d => d.numAvail === 1));
  t.close();
});

test('overbooking: the booking waits in parking, nothing is double-booked, the manager is told', async () => {
  const t = await setup();
  await t.call('POST', '/api/sync', { settings: { payProvider: 'zcredit', depositPct: 30, managerPhone: '058-0000000' } });
  const st = await t.state();
  const taken = st.bookings.find(x => x.kind === 'stay' && x.unit === 2 && x.status === 'confirmed' && x.from > D.todayIL());
  const r = await hook(t, { id: 71000002, apiReference: '5550003', roomId: 772087, status: 'confirmed', arrival: taken.from, departure: taken.to, numAdult: 2, firstName: 'Marco', lastName: 'Rossi' });
  assert.equal(r.data.overbooked, true);
  const after = await t.state();
  const b = after.bookings.find(x => x.id === r.data.bookingId);
  assert.equal(b.unit, null); assert.equal(b.overbooked.wanted, 2);
  assert.ok(after.bookings.find(x => x.id === taken.id).unit === 2, 'the existing booking stays');
  assert.ok((await t.log()).some(x => x.request && x.request._template === 'overbooking_alert'));
  t.close();
});

test('a cancel for a booking we never had is ignored', async () => {
  const t = await setup();
  const r = await hook(t, { id: 79999999, roomId: 772086, status: 'cancelled', arrival: '2027-05-01', departure: '2027-05-02' });
  assert.equal(r.data.action, 'ignored');
  t.close();
});

test('saving prices and rules pushes them to Booking.com; a moved Booking.com booking is updated there', async () => {
  const t = await setup();
  const d = D.add(D.todayIL(), 20);
  await t.call('POST', '/api/sync', { ov: { booking: { [`5|${d}`]: { price: 1999 } }, direct: { [`5|${d}`]: { price: 1500 } } }, rules: { [`5|${d}`]: { minNights: 3, maxNights: 7, ctd: true } } });
  const all = calendarPushes(await t.log()).at(-1).request;
  assert.equal(all.length, 2, 'unit 5 and the whole compound');
  const push = all.filter(r => r.roomId === 772090);
  assert.deepEqual(push[0], { roomId: 772090, calendar: [{ from: d, to: d, price1: 1999, numAvail: push[0].calendar[0].numAvail, minStay: 3, maxStay: 7, override: 'noCheckOut' }] });
  const st = await t.state();
  const bk = st.bookings.find(x => x.source === 'booking' && x.kind === 'stay' && x.unit && x.from > D.todayIL());
  const free = [1, 2, 3, 4].find(u => u !== bk.unit && !Core.make(() => st).conflicts(u, bk.from, bk.to).length);
  if (free) {
    await t.call('POST', '/api/sync', { bookings: { [bk.id]: Object.assign({}, bk, { unit: free }) } });
    assert.ok((await t.log()).some(x => x.url.endsWith('/v2/bookings') && x.request[0].roomId === 772085 + free));
  }
  t.close();
});

test('changing a rate period pushes its future dates', async () => {
  const t = await setup();
  const st = await t.state();
  const p = st.periods.map(x => JSON.parse(JSON.stringify(x)));
  const from = D.add(D.todayIL(), 5), to = D.add(D.todayIL(), 9);
  p.push(Object.assign(JSON.parse(JSON.stringify(p[0])), { id: 'pt', name: 'סוף שבוע מיוחד', from, to, bookingPct: 30 }));
  const r = await t.call('POST', '/api/sync', { periods: p });
  assert.equal(r.data.channelDays, 5 * 8); // 7 units + the whole compound
  assert.equal((await t.call('POST', '/api/sync', { periods: [] })).status, 400);
  t.close();
});

test('full sync and pull work and are logged', async () => {
  const t = await setup();
  const r = await t.call('POST', '/api/channel/full-sync', { days: 30 });
  assert.equal(r.data.days, 30 * 8); // 7 units + the whole compound
  const p = await t.call('POST', '/api/channel/pull', {});
  assert.equal(p.status, 200);
  assert.ok((await t.log()).some(x => x.method === 'GET' && x.url.includes('/v2/bookings?modifiedFrom=')));
  const ev = (await t.call('GET', '/api/channel/events')).data.events;
  assert.ok(ev.some(e => e.source === 'pull'));
  t.close();
});

test('simulation buttons: new, modify, cancel, overbook', async () => {
  const t = await setup();
  for (const kind of ['new', 'modify', 'cancel', 'overbook']) {
    const r = await t.call('POST', '/api/channel/simulate', { kind });
    assert.equal(r.status, 200, kind + ' ' + JSON.stringify(r.data));
  }
  const st = await t.state();
  const C = Core.make(() => st);
  for (const b of st.bookings) if (b.unit && b.status === 'confirmed' && b.kind !== 'meal') assert.equal(C.conflicts(b.unit, b.from, b.to, b.id).length, 0, 'no double booking anywhere');
  t.close();
});

test('Booking.com commission comes in from Beds24 and gives gross / fee / net', async () => {
  const C = Core;
  const m = C.beds24.toBooking({ id: 9, roomId: 772086, arrival: '2027-01-02', departure: '2027-01-04', price: 1000, commission: 150, firstName: 'A' }, {});
  assert.equal(m.channelCommission, 150);
  assert.equal(C.beds24.toBooking({ id: 9, price: 1000, commission: 0 }, {}).channelCommission, null);
  const cm = C.commissionOf({ source: 'booking', commission: 150 }, {}, 1000);
  assert.deepEqual([cm.fee, cm.net, cm.known], [150, 850, true]);
  const est = C.commissionOf({ source: 'booking' }, {}, 1000);
  assert.deepEqual([est.fee, est.net, est.known], [150, 850, false]);
  assert.equal(C.commissionOf({ source: 'phone' }, {}, 1000), null);
});
