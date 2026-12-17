// "כל המתחם" (unit 0): closed at Beds24 whenever any unit is taken, open only when all 7 are free,
// and a whole-compound booking from Beds24 takes all seven units (all or nothing).
import test from 'node:test';
import assert from 'node:assert/strict';
import { setup, Core, D } from './helpers.mjs';

const WHOLE_ROOM = Core.beds24.rooms[0];
const hook = (t, body) => t.call('POST', '/api/channel/beds24/webhook?s=test-secret', body);
const pushes = log => log.filter(x => x.url.endsWith('/inventory/rooms/calendar'));
const wholeDays = log => pushes(log).flatMap(p => p.request).filter(r => r.roomId === WHOLE_ROOM).flatMap(r => r.calendar);
const withRoom = async t => {
  const st = await t.state();
  await t.call('POST', '/api/sync', { settings: Object.assign({}, st.settings, { beds24Rooms: { 0: WHOLE_ROOM }, managerPhone: '058-0000000' }) });
};
// First day from which all seven units are free for n nights.
function allFree(st, n = 2, startIn = 10) {
  const C = Core.make(() => st);
  for (let i = startIn; i < 400; i++) {
    const f = D.add(D.todayIL(), i);
    if (Core.UNITS.every(u => !C.conflicts(u.id, f, D.add(f, n)).length)) return f;
  }
  throw new Error('no free slot');
}

test('a booking on one unit also closes "כל המתחם" at Beds24; cancelling it opens it again', async () => {
  const t = await setup();
  await withRoom(t);
  const from = allFree(await t.state());
  const r = await hook(t, { id: 72000001, apiReference: '6660001', roomId: 772088, status: 'confirmed', arrival: from, departure: D.add(from, 2), numAdult: 2, firstName: 'Anna', lastName: 'Klein' });
  assert.equal(r.data.action, 'created');
  let days = wholeDays(await t.log()).filter(d => d.from === from || d.from === D.add(from, 1));
  assert.equal(days.length, 2, 'both nights sent for the whole compound');
  assert.ok(days.every(d => d.numAvail === 0), 'whole compound closed');
  await hook(t, { id: 72000001, apiReference: '6660001', roomId: 772088, status: 'cancelled', arrival: from, departure: D.add(from, 2), numAdult: 2, firstName: 'Anna', lastName: 'Klein' });
  days = wholeDays(await t.log()).filter(d => d.from === from);
  assert.equal(days.at(-1).numAvail, 1, 'all seven free again: whole compound open');
  t.close();
});

test('without a Beds24 room for "כל המתחם" nothing is sent for it', async () => {
  const saved = Core.beds24.rooms[0]; delete Core.beds24.rooms[0];
  const t = await setup();
  const from = allFree(await t.state());
  await hook(t, { id: 72000002, apiReference: '6660002', roomId: 772086, status: 'confirmed', arrival: from, departure: D.add(from, 1), numAdult: 2, firstName: 'Bo', lastName: 'Li' });
  const rooms = pushes(await t.log()).flatMap(p => p.request).map(r => r.roomId);
  assert.ok(rooms.length && rooms.every(Boolean), 'no push without a room id');
  t.close(); Core.beds24.rooms[0] = saved;
});

test('closing "כל המתחם" by hand closes every unit at Beds24', async () => {
  const t = await setup();
  await withRoom(t);
  const d = allFree(await t.state(), 1, 30);
  await t.call('POST', '/api/sync', { rules: { [`0|${d}`]: { closed: true } } });
  const req = pushes(await t.log()).at(-1).request;
  for (const id of [...Object.values(Core.beds24.rooms), WHOLE_ROOM]) {
    const row = req.find(r => r.roomId === id);
    assert.ok(row && row.calendar.some(c => c.from === d && c.numAvail === 0), `room ${id} closed`);
  }
  t.close();
});

test('a whole-compound booking from Beds24 takes all seven units as one linked order', async () => {
  const t = await setup();
  await withRoom(t);
  const from = allFree(await t.state(), 2, 20);
  const body = { id: 72000003, apiReference: '6660003', roomId: WHOLE_ROOM, status: 'confirmed', arrival: from, departure: D.add(from, 2), numAdult: 20, numChild: 4, firstName: 'משפחת', lastName: 'לוי', price: 7000 };
  const r = await hook(t, body);
  assert.equal(r.data.action, 'created'); assert.equal(r.data.overbooked, false);
  let st = await t.state();
  const mine = st.bookings.filter(x => x.beds24Id === '72000003');
  assert.equal(mine.length, 7);
  assert.deepEqual(mine.map(b => b.unit).sort(), [1, 2, 3, 4, 5, 6, 7]);
  assert.equal(new Set(mine.map(b => b.groupId)).size, 1);
  assert.equal(mine.reduce((s, b) => s + b.adults, 0), 20);
  assert.equal(mine.reduce((s, b) => s + b.children, 0), 4);
  assert.equal(mine.reduce((s, b) => s + b.priceOverride, 0), 7000);
  const C = Core.make(() => st);
  assert.ok(Core.UNITS.every(u => C.avail(u.id, from).n === 0));
  // the same notice again: nothing changes, still seven
  assert.equal((await hook(t, body)).data.action, 'unchanged');
  // dates change at Beds24: all seven move
  assert.equal((await hook(t, Object.assign({}, body, { departure: D.add(from, 3) }))).data.action, 'updated');
  st = await t.state();
  assert.equal(st.bookings.filter(x => x.beds24Id === '72000003').length, 7);
  assert.ok(st.bookings.filter(x => x.beds24Id === '72000003').every(b => b.to === D.add(from, 3)));
  // cancelled at Beds24: all seven cancelled, units free
  assert.equal((await hook(t, Object.assign({}, body, { status: 'cancelled' }))).data.action, 'cancelled');
  st = await t.state();
  assert.ok(st.bookings.filter(x => x.beds24Id === '72000003').every(b => b.status === 'cancelled'));
  assert.ok(Core.UNITS.every(u => Core.make(() => st).avail(u.id, from).n === 1));
  t.close();
});

test('a whole-compound booking when one unit is taken: no unit is held, all wait in parking, manager told', async () => {
  const t = await setup();
  await withRoom(t);
  const from = allFree(await t.state(), 2, 40);
  await hook(t, { id: 72000004, apiReference: '6660004', roomId: 772090, status: 'confirmed', arrival: from, departure: D.add(from, 1), numAdult: 2, firstName: 'Tom', lastName: 'Gray' });
  const r = await hook(t, { id: 72000005, apiReference: '6660005', roomId: WHOLE_ROOM, status: 'confirmed', arrival: from, departure: D.add(from, 2), numAdult: 14, firstName: 'Big', lastName: 'Group' });
  assert.equal(r.data.overbooked, true);
  const st = await t.state();
  const mine = st.bookings.filter(x => x.beds24Id === '72000005');
  assert.equal(mine.length, 7);
  assert.ok(mine.every(b => b.unit === null && b.overbooked && b.overbooked.whole && b.overbooked.taken === 5));
  const C = Core.make(() => st);
  assert.ok([1, 2, 3, 4, 6, 7].every(u => C.avail(u, from).n === 1), 'other units not held');
  const wa = (await t.log()).filter(x => x.request && x.request._template === 'overbooking_alert').at(-1);
  assert.ok(wa); assert.match(JSON.stringify(wa.request), /כל המתחם/);
  t.close();
});

test('the manager moving one unit of a whole-compound order does not move the booking at Beds24', async () => {
  const t = await setup();
  await withRoom(t);
  const from = allFree(await t.state(), 2, 60);
  await hook(t, { id: 72000006, apiReference: '6660006', roomId: WHOLE_ROOM, status: 'confirmed', arrival: from, departure: D.add(from, 2), numAdult: 10, firstName: 'Dan', lastName: 'Cohen' });
  const st = await t.state();
  const one = st.bookings.find(x => x.beds24Id === '72000006');
  const before = (await t.log()).filter(x => x.url.endsWith('/bookings') && x.method === 'POST').length;
  await t.call('POST', '/api/sync', { bookings: { [one.id]: Object.assign({}, one, { notes: 'שינוי קטן' }) } });
  const after = (await t.log()).filter(x => x.url.endsWith('/bookings') && x.method === 'POST');
  assert.equal(after.length, before, 'nothing sent for a note');
  // dates changed by the manager: one booking update, on the whole-compound room
  await t.call('POST', '/api/sync', { bookings: { [one.id]: Object.assign({}, one, { to: D.add(from, 3) }) } });
  const sent = (await t.log()).filter(x => x.url.endsWith('/bookings') && x.method === 'POST').slice(before);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].request[0].roomId, WHOLE_ROOM);
  t.close();
});

test('the "כל המתחם" room is 772793 and Beds24 bookings on it map to unit 0', () => {
  assert.equal(Core.beds24.roomId(0, {}), 772793);
  assert.equal(Core.beds24.unitOf(772793, {}), 0);
});
