// QA round 2 fixes on the shared logic: running numbers, whole compound, period inheritance, parking price, input checks.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Core, D } from './helpers.mjs';

const prices = { direct: [1000, 1200, 1400], booking: [1150, 1400, 1600] };
function state(extra = {}) {
  const p = { id: 'p1', name: 'בסיס', from: '2027-01-01', to: '2027-12-31', prices: {}, extra: { direct: 150, booking: 180 }, minNights: [2, 2, 2], los: [{ nights: 3, pct: 10 }] };
  for (const u of Core.UNITS) p.prices[u.id] = JSON.parse(JSON.stringify(prices));
  const special = { id: 'p2', name: 'מבצע', from: '2027-03-01', to: '2027-03-31', prices: {}, extra: { direct: 150, booking: 180 } }; // prices only
  for (const u of Core.UNITS) special.prices[u.id] = { direct: [800, 800, 800], booking: [900, 900, 900] };
  return Object.assign({ bookings: [], guests: [], periods: [p, special], rules: {}, ov: { direct: {}, booking: {} }, notes: {}, settings: {} }, extra);
}
const stay = o => Object.assign({ id: 'x', kind: 'stay', source: 'phone', status: 'confirmed', unit: 1, adults: 2, children: 0, addons: [], payments: [], depositPct: 30, guest: { name: 'א' } }, o);

test('booking numbers run, oldest first, and are never reused', () => {
  const st = state({ bookings: [stay({ id: 'b', createdAt: '2027-01-02' }), stay({ id: 'a', createdAt: '2027-01-01' })] });
  assert.equal(Core.numberBookings(st), 2);
  assert.deepEqual(st.bookings.map(b => [b.id, b.num]), [['b', 1002], ['a', 1001]]);
  st.bookings.pop(); // even if the highest one disappears
  st.bookings.push(stay({ id: 'c' }));
  Core.numberBookings(st);
  assert.equal(st.bookings.at(-1).num, 1003);
  assert.equal(Core.numberBookings(st), 0);
});

test('closing the whole compound for a day closes every unit that day', () => {
  const st = state({ rules: { '0|2027-05-10': { closed: true } } });
  const C = Core.make(() => st);
  assert.equal(C.avail(3, '2027-05-10').state, 'closed');
  assert.equal(C.channelDay(3, '2027-05-10').numAvail, 0);
  assert.equal(C.avail(3, '2027-05-11').state, 'free');
  assert.ok(C.checkStay(stay({ from: '2027-05-10', to: '2027-05-12' })).some(i => i[1] === 'closed'));
});

test('the whole compound can have its own price; a typed price for a date still wins', () => {
  const st = state();
  const C = Core.make(() => st);
  assert.equal(C.price('direct', 0, '2027-05-10'), 7000); // sum of the units
  st.settings.wholePrice = [5000, 6000, 6500];
  assert.equal(C.price('direct', 0, '2027-05-10'), 5000);
  assert.equal(C.price('direct', 0, '2027-05-13'), 6000); // Thursday
  st.ov.direct['0|2027-05-10'] = { price: 4200 };
  assert.equal(C.price('direct', 0, '2027-05-10'), 4200);
});

test('a special period with prices only keeps the regular minimum nights and long-stay discount', () => {
  const C = Core.make(() => state());
  assert.equal(C.price('direct', 1, '2027-03-08'), 800);
  assert.equal(C.rule(1, '2027-03-08').minNights, 2);
  const t = C.totals(stay({ from: '2027-03-08', to: '2027-03-11' }));
  assert.deepEqual([t.lodgingRaw, t.los && t.los.pct, t.lodging], [2400, 10, 2160]);
});

test('a booking moved to the parking keeps its price', () => {
  const C = Core.make(() => state());
  const b = C.freeze(stay({ from: '2027-05-10', to: '2027-05-12', adults: 4 }));
  const total = C.totals(b).total;
  assert.equal(total, 2 * (1000 + 2 * 150));
  b.unit = null;
  assert.equal(C.totals(b).total, total);
});

test('input checks: deposit 0 to 100, no negative guests, no check-in before the arrival day', () => {
  const C = Core.make(() => state());
  const codes = b => C.checkStay(stay(Object.assign({ from: '2027-05-10', to: '2027-05-12' }, b))).filter(i => i[0] === 'err').map(i => i[1]);
  assert.deepEqual(codes({ depositPct: 150 }), ['deposit']);
  assert.deepEqual(codes({ adults: -2 }), ['people']);
  assert.deepEqual(codes({ status: 'checkedin', from: D.add(D.todayIL(), 30), to: D.add(D.todayIL(), 32) }), ['early']);
  assert.deepEqual(codes({ status: 'checkedin', from: D.todayIL(), to: D.add(D.todayIL(), 2) }).filter(c => c === 'early'), []);
  assert.deepEqual(codes({}), []);
});
