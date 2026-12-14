// WuBook layer, MOCK only: reservation structs in Wired's field names -> our calendar, and our calendar -> WuBook calls.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Core } from './helpers.mjs';
import '../public/js/wubook.js';

const W = globalThis.ShavitWubook;
let n = 0;
const opts = { Core, newId: p => p + (++n), nowText: 'now', nowIso: '2027-01-01T00:00:00Z' };
function st(bookings = []) {
  const p = { id: 'p1', from: '2027-01-01', to: '2027-12-31', prices: {}, extra: { direct: 0, booking: 0 } };
  for (const u of Core.UNITS) p.prices[u.id] = { direct: [1180, 1180, 1180], booking: [1180, 1180, 1180] };
  return { bookings, guests: [], periods: [p], rules: {}, ov: { direct: {}, booking: {} }, notes: {}, settings: {} };
}
const cust = (country = 'IL') => ({ name: 'נועה', surname: 'לוי', phone: '052-1', country });
const res = o => W.sampleReservation(Object.assign({ from: '2027-03-01', to: '2027-03-03', rooms: [{ unit: 2, prices: [1180, 1180], men: 2, children: 1 }], customer: cust() }, o));

test('MOCK only: no network code, no LIVE mode', () => {
  const src = readFileSync(new URL('../public/js/wubook.js', import.meta.url), 'utf8');
  for (const bad of ['fetch(', 'XMLHttpRequest', 'sendBeacon', "'LIVE'"]) assert.ok(!src.includes(bad), bad);
  assert.equal(W.MODE, 'MOCK');
});
test('sample reservation uses Wired field names and European dates', () => {
  const r = res();
  for (const f of ['reservation_code', 'status', 'channel_reservation_code', 'id_channel', 'amount', 'currency', 'date_arrival', 'date_departure', 'men', 'children', 'rooms', 'booked_rooms', 'rooms_occupancies', 'customer_name', 'customer_country', 'channel_data', 'modified_reservations', 'was_modified']) assert.ok(f in r, f);
  assert.equal(r.date_arrival, '01/03/2027');
  assert.equal(r.rooms, String(W.ROOMS[2]));
});
test('VAT: Israeli incl. VAT, tourist exempt, Booking without VAT (+18%) and with VAT', () => {
  const il = W.parse(res());
  assert.deepEqual([il.money.total, il.money.beforeVat, il.money.vat, il.vatExempt], [2360, 2000, 360, false]);
  const tour = W.parse(res({ customer: cust('US') }));
  assert.deepEqual([tour.money.total, tour.money.vat, tour.vatExempt], [2000, 0, true]);
  const bNet = W.parse(res({ channel: W.BOOKING_CHANNEL, vatIncluded: false, rooms: [{ unit: 2, prices: [1000, 1000], men: 2 }] }));
  assert.deepEqual([bNet.source, bNet.money.amount, bNet.money.total, bNet.money.vat], ['booking', 2000, 2360, 360]);
  const bInc = W.parse(res({ channel: W.BOOKING_CHANNEL, vatIncluded: true }));
  assert.equal(bInc.money.total, 2360);
});
test('import: new, duplicate ignored, cancel keeps the booking and frees the unit', () => {
  const s = st(), r = res();
  const a = W.importReservation(s, r, opts);
  assert.equal(a.action, 'created');
  const b = a.bookings[0];
  assert.deepEqual([b.unit, b.from, b.to, b.adults, b.children, b.guest.name], [2, '2027-03-01', '2027-03-03', 2, 1, 'נועה לוי']);
  assert.equal(Core.make(() => s).totals(b).total, 2360);
  assert.equal(W.importReservation(s, r, opts).action, 'duplicate');
  assert.equal(s.bookings.length, 1);
  const c = W.importReservation(s, Object.assign({}, r, { status: 5 }), opts);
  assert.equal(c.action, 'cancelled');
  assert.equal(s.bookings.length, 1);
  assert.equal(b.status, 'cancelled');
  assert.equal(Core.make(() => s).avail(2, '2027-03-01').n, 1);
});
test('modification: new rcode with modified_reservations updates the same booking; the old cancellation is ignored', () => {
  const s = st(), r = res();
  const b = W.importReservation(s, r, opts).bookings[0];
  const nr = res({ from: '2027-03-02', to: '2027-03-04', rooms: [{ unit: 5, prices: [1180, 1180], men: 3 }], modifiedFrom: r.reservation_code });
  const m = W.importReservation(s, nr, opts);
  assert.equal(m.action, 'modified');
  assert.equal(s.bookings.length, 1);
  assert.deepEqual([b.unit, b.from, b.adults], [5, '2027-03-02', 3]);
  const C = Core.make(() => s);
  assert.equal(C.avail(2, '2027-03-01').n, 1, 'old unit released');
  assert.equal(C.avail(5, '2027-03-02').n, 0, 'new unit taken');
  assert.equal(W.importReservation(s, Object.assign({}, r, { status: 5, was_modified: 1 }), opts).action, 'ignored');
  assert.equal(b.status, 'confirmed');
});
test('clash: a reservation on a taken unit does not overwrite; it waits in parking with an alert', () => {
  const s = st([{ id: 'x', kind: 'stay', status: 'confirmed', unit: 2, from: '2027-03-01', to: '2027-03-02', guest: { name: 'קיים' }, addons: [], payments: [] }]);
  const r = W.importReservation(s, res(), opts);
  assert.equal(r.bookings[0].unit, null);
  assert.ok(r.bookings[0].overbooked);
  assert.match(r.alerts[0], /התנגשות/);
  assert.equal(s.bookings.find(b => b.id === 'x').unit, 2);
});
test('several units in one reservation, and the whole compound takes all 7', () => {
  const s = st();
  const m = W.importReservation(s, res({ rooms: [{ unit: 3, prices: [1180, 1180], men: 4 }, { unit: 4, prices: [1180, 1180], men: 3 }] }), opts);
  assert.deepEqual(m.bookings.map(b => [b.unit, b.adults]), [[3, 4], [4, 3]]);
  assert.equal(new Set(m.bookings.map(b => b.groupId)).size, 1);
  const C = Core.make(() => s);
  assert.equal(C.avail(0, '2027-03-01').n, 0, 'one unit taken closes the whole compound');
  const s2 = st();
  const w = W.importReservation(s2, res({ rooms: [{ unit: 0, prices: [8260, 8260], men: 20 }] }), opts);
  assert.equal(w.bookings.length, 7);
  const C2 = Core.make(() => s2);
  assert.ok(Core.UNITS.every(u => C2.avail(u.id, '2027-03-01').n === 0));
});
test('outbound: taken -> avail 0, closed for sale -> closed 1 with avail 1, prices without VAT', () => {
  const s = st([{ id: 'x', kind: 'stay', status: 'confirmed', unit: 1, from: '2027-03-01', to: '2027-03-02', guest: { name: 'א' }, addons: [], payments: [] }]);
  s.rules['2|2027-03-01'] = { closed: true };
  const o = W.outbound(s, ['2027-03-01'], Core);
  const [avail, closed, prices] = o.calls;
  assert.equal(avail[0], 'update_avail');
  assert.equal(avail[2], '01/03/2027');
  const day = (u) => avail[3].find(r => r.id === W.ROOMS[u]).days[0];
  assert.deepEqual([day(1).avail, day(2).avail, day(0).avail], [0, 1, 0]);
  assert.deepEqual(closed[4][W.ROOMS[2]][0], { closed: 1 });
  assert.equal(prices[4][W.ROOMS[3]][0], 1000);
  assert.deepEqual(o.explain.filter(e => e.unit <= 2 && e.unit > 0).map(e => e.state), ['תפוס ע״י אורח', 'סגור למכירה']);
});
