// Stage 3: rate plans and rules, on the shared logic (core.js) with a small hand-made state.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Core, D } from './helpers.mjs';

const prices = { direct: [1000, 1200, 1400], booking: [1150, 1400, 1600] };
function state(extra = {}) {
  const p = { id: 'p1', name: 'בסיס', from: '2027-01-01', to: '2027-12-31', prices: {}, extra: { direct: 150, booking: 180 }, minNights: [1, 1, 2], los: [{ nights: 3, pct: 10 }, { nights: 5, pct: 15 }] };
  for (const u of Core.UNITS) p.prices[u.id] = JSON.parse(JSON.stringify(prices));
  const hol = { id: 'p2', name: 'חג', from: '2027-04-21', to: '2027-04-28', prices: {}, extra: { direct: 200, booking: 240 }, minNights: [3, 3, 3], bookingPct: 20 };
  for (const u of Core.UNITS) hol.prices[u.id] = { direct: [2000, 2000, 2000], booking: [1, 1, 1] };
  return Object.assign({ bookings: [], guests: [], periods: [p, hol], rules: {}, ov: { direct: {}, booking: {} }, notes: {}, settings: {} }, extra);
}
const stay = o => Object.assign({ id: 'x', kind: 'stay', source: 'phone', status: 'confirmed', unit: 1, adults: 2, children: 0, addons: [], payments: [], depositPct: 30, guest: { name: 'א' } }, o);

test('price by day type: weekday, Thursday night, Friday night', () => {
  const C = Core.make(() => state());
  assert.equal(D.dow('2027-03-01'), 1); // Monday
  assert.equal(C.price('direct', 1, '2027-03-01'), 1000);
  assert.equal(C.price('direct', 1, '2027-03-04'), 1200); // Thursday
  assert.equal(C.price('direct', 1, '2027-03-05'), 1400); // Friday
  assert.equal(C.price('booking', 1, '2027-03-05'), 1600);
  assert.equal(C.price('direct', 1, '2026-06-01'), 0, 'no period, no price');
});

test('a later period wins, and Booking.com can follow direct + %', () => {
  const C = Core.make(() => state());
  assert.equal(C.price('direct', 3, '2027-04-22'), 2000);
  assert.equal(C.price('booking', 3, '2027-04-22'), 2400); // 2000 + 20%, not the table's 1
});

test('a price set by hand on a day beats every period', () => {
  const st = state(); st.ov.direct['2|2027-03-01'] = { price: 777 };
  const C = Core.make(() => st);
  assert.equal(C.price('direct', 2, '2027-03-01'), 777);
  assert.equal(C.price('direct', 1, '2027-03-01'), 1000);
});

test('minimum nights: period default by arrival day, overridden by the cell', () => {
  const st = state();
  const C = Core.make(() => st);
  assert.equal(C.rule(1, '2027-03-05').minNights, 2, 'Friday arrival needs 2');
  assert.equal(C.rule(1, '2027-03-01').minNights, undefined, 'weekday: no minimum');
  st.rules['1|2027-03-05'] = { minNights: 1 };
  assert.equal(C.rule(1, '2027-03-05').minNights, 1, 'manager allowed 1 night on this Friday');
  assert.equal(C.rule(0, '2027-03-05').minNights, undefined, 'the whole-compound row has no period minimum');
});

test('checkStay: minimum nights, no-arrival, no-departure, stop-sell are warnings', () => {
  const st = state();
  st.rules['1|2027-03-01'] = { cta: true };
  st.rules['1|2027-03-03'] = { ctd: true };
  st.rules['1|2027-03-02'] = { closed: true };
  const C = Core.make(() => st);
  const codes = C.checkStay(stay({ from: '2027-03-01', to: '2027-03-03' })).map(x => x[0] + ':' + x[1]);
  assert.deepEqual(codes.sort(), ['warn:closed', 'warn:cta', 'warn:ctd']);
  const fri = C.checkStay(stay({ from: '2027-03-05', to: '2027-03-06' })).map(x => x[1]);
  assert.deepEqual(fri, ['minNights']);
});

test('checkStay: double booking and too many people are errors', () => {
  const st = state({ bookings: [stay({ id: 'a', from: '2027-03-01', to: '2027-03-04' })] });
  const C = Core.make(() => st);
  assert.equal(C.checkStay(stay({ id: 'b', from: '2027-03-03', to: '2027-03-05' }))[0][1], 'conflict');
  assert.equal(C.checkStay(stay({ id: 'b', from: '2027-03-04', to: '2027-03-05' })).length, 0, 'arrival on the departure day is fine');
  assert.equal(C.checkStay(stay({ id: 'b', status: 'cancelled', from: '2027-03-03', to: '2027-03-05' })).filter(x => x[0] === 'err').length, 0);
  assert.equal(C.checkStay(stay({ id: 'c', unit: 6, adults: 3, from: '2027-03-01', to: '2027-03-02' }))[0][1], 'capacity');
});

test('totals: extra people, length-of-stay discount, add-ons, deposit and balance', () => {
  const C = Core.make(() => state());
  // Mon-Thu, 3 nights (Mon, Tue, Wed) = 3000; 3 people in a base-2 unit: +150 x 3 = 450; 10% off 3450 = 345
  const b = stay({ from: '2027-03-01', to: '2027-03-04', adults: 3, addons: [{ lid: 'l1', mode: 'person', adult: 85, child: 45, adults: 3, children: 0, days: 3 }], payments: [{ amount: 500 }] });
  const t = C.totals(b);
  assert.equal(t.lodgingRaw, 3450);
  assert.deepEqual(t.los, { pct: 10, nights: 3, amount: 345 });
  assert.equal(t.lodging, 3105);
  assert.equal(t.addonSum, 85 * 3 * 3);
  assert.equal(t.total, 3105 + 765);
  assert.equal(t.deposit, Math.round(3870 * 0.3));
  assert.equal(t.paid, 500);
  assert.equal(t.depositDue, 1161 - 500);
  assert.equal(t.balance, 3870 - 500);
  const five = C.totals(stay({ from: '2027-03-07', to: '2027-03-12' }));
  assert.equal(five.los.pct, 15, 'the best discount applies');
  const bk = C.totals(stay({ source: 'booking', from: '2027-03-01', to: '2027-03-04' }));
  assert.equal(bk.los, null, 'no discount on the Booking.com plan');
  const fixed = C.totals(stay({ from: '2027-03-01', to: '2027-03-04', priceOverride: 2500 }));
  assert.equal(fixed.lodging, 2500); assert.equal(fixed.los, null);
});

test('quote: what the bot may offer for a stay', () => {
  const st = state({ bookings: [stay({ id: 'a', unit: 2, from: '2027-03-01', to: '2027-03-04' })] });
  st.rules['3|2027-03-01'] = { closed: true };
  const q = Core.make(() => st).quote({ from: '2027-03-01', to: '2027-03-03', adults: 2 });
  const by = Object.fromEntries(q.map(x => [x.unit, x]));
  assert.equal(by[1].available, true); assert.equal(by[1].total, 2000);
  assert.equal(by[2].available, false, 'taken');
  assert.equal(by[3].available, false, 'closed for sale');
  const fri = Core.make(() => st).quote({ from: '2027-03-05', to: '2027-03-06' });
  assert.ok(fri.every(x => !x.available), 'Friday single night is below the minimum');
  const big = Core.make(() => st).quote({ from: '2027-03-01', to: '2027-03-02', adults: 3 });
  assert.equal(big.find(x => x.unit === 6).available, false, 'unit 6 holds 2');
});

test('channelDay: what Booking.com gets for a day', () => {
  const st = state({ bookings: [stay({ id: 'a', unit: 1, from: '2027-03-05', to: '2027-03-07' })] });
  st.rules['2|2027-03-04'] = { cta: true };
  const C = Core.make(() => st);
  assert.deepEqual(C.channelDay(1, '2027-03-05'), { unit: 1, date: '2027-03-05', price: 1600, numAvail: 0, minStay: 2, maxStay: 0, closedArrival: false, closedDeparture: false });
  assert.equal(C.channelDay(2, '2027-03-04').closedArrival, true);
  assert.equal(C.channelDay(2, '2027-03-04').numAvail, 1);
});

test('dates are safe across time zones and month ends', () => {
  assert.equal(D.add('2027-02-28', 1), '2027-03-01');
  assert.equal(D.add('2028-02-28', 1), '2028-02-29');
  assert.equal(D.diff('2026-12-30', '2027-01-02'), 3);
  assert.equal(D.isDate('2027-02-30'), false);
  assert.equal(D.isDate('2027-02-28'), true);
});

test('maximum nights: a warning for the manager, not sellable on the bot, sent to Booking.com', () => {
  const st = state();
  st.rules['1|2027-03-01'] = { maxNights: 2 };
  const C = Core.make(() => st);
  assert.deepEqual(C.checkStay(stay({ from: '2027-03-01', to: '2027-03-04' })).map(x => x[0] + ':' + x[1]), ['warn:maxNights']);
  assert.equal(C.checkStay(stay({ from: '2027-03-01', to: '2027-03-03' })).length, 0);
  const q = C.quote({ from: '2027-03-01', to: '2027-03-04' });
  assert.equal(q.find(x => x.unit === 1).available, false);
  assert.equal(q.find(x => x.unit === 2).available, true);
  assert.equal(C.channelDay(1, '2027-03-01').maxStay, 2);
  assert.ok(Core.RULE_CODES.includes('maxNights'));
});

test('a booking keeps the prices it was made with when the price list changes later', () => {
  const st = state();
  const C = Core.make(() => st);
  const b = C.freeze(stay({ from: '2027-03-01', to: '2027-03-03' })); // Mon + Tue = 2000
  st.bookings.push(b);
  assert.equal(C.totals(b).total, 2000);
  st.ov.direct['1|2027-03-01'] = { price: 3000 };
  st.periods[0].prices[1].direct = [5000, 5000, 5000];
  assert.equal(C.totals(b).total, 2000, 'unchanged after editing the grid and the period');
  assert.equal(C.totals(b).repriced, false);
  // One more night: the new night is priced from today's list, the old ones stay.
  b.to = '2027-03-04';
  assert.equal(C.totals(b).lodgingRaw, 2000 + 5000);
  assert.equal(C.totals(b).repriced, true);
  C.freeze(b);
  assert.equal(C.totals(b).repriced, false);
  // Moved to another unit: priced as that unit, from today's list.
  b.unit = 2;
  assert.equal(C.totals(b).lodgingRaw, 3000);
  // A booking that was never frozen follows the list (old data).
  const live = stay({ id: 'y', from: '2027-03-01', to: '2027-03-02' });
  assert.equal(C.totals(live).total, 3000);
});

test('frozen length-of-stay discount stays while the dates stay', () => {
  const st = state();
  const C = Core.make(() => st);
  const b = C.freeze(stay({ from: '2027-03-01', to: '2027-03-04' }));
  assert.equal(C.totals(b).los.pct, 10);
  st.periods[0].los = [];
  assert.equal(C.totals(b).los.pct, 10, 'discount kept');
  b.to = '2027-03-03'; // shorter stay: discount is worked out again
  assert.equal(C.totals(b).los, null);
});
