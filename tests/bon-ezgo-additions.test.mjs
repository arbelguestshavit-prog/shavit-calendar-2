// Additions from B-On / EZGO: discount, VAT breakdown, VAT-exempt tourists, more statuses, linked units.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Core } from './helpers.mjs';
import '../public/js/providers.js';

const st = (bookings = []) => {
  const p = { id: 'p1', from: '2027-01-01', to: '2027-12-31', prices: {}, extra: { direct: 0, booking: 0 } };
  for (const u of Core.UNITS) p.prices[u.id] = { direct: [1180, 1180, 1180], booking: [1180, 1180, 1180] };
  return { bookings, guests: [], periods: [p], rules: {}, ov: { direct: {}, booking: {} }, notes: {}, settings: {} };
};
const stay = o => Object.assign({ id: 'x', kind: 'stay', source: 'phone', status: 'confirmed', unit: 1, from: '2027-03-01', to: '2027-03-03', adults: 2, children: 0, addons: [], payments: [], depositPct: 0, guest: { name: 'א' } }, o);

test('VAT 18% is shown inside the price', () => {
  const t = Core.make(() => st()).totals(stay());
  assert.equal(t.total, 2360);
  assert.equal(t.beforeVat, 2000);
  assert.equal(t.vat, 360);
});
test('discount as a sum and as a percent', () => {
  const C = Core.make(() => st());
  assert.equal(C.totals(stay({ discount: 360 })).total, 2000);
  assert.equal(C.totals(stay({ discount: 10, discountType: 'pct' })).total, 2124);
  assert.equal(C.totals(stay({ discount: 99999 })).total, 0, 'never below zero');
});
test('a VAT-exempt tourist pays the price without VAT', () => {
  const t = Core.make(() => st()).totals(stay({ vatExempt: true }));
  assert.equal(t.total, 2000);
  assert.equal(t.vat, 0);
});
test('refunds are negative payments and raise the balance back', () => {
  const t = Core.make(() => st()).totals(stay({ payments: [{ amount: 2360 }, { amount: -360 }] }));
  assert.equal(t.paid, 2000);
  assert.equal(t.balance, 360);
});
test('new statuses: checked-in still holds the unit, unknown status is an error', () => {
  const a = stay({ id: 'a', status: 'checkedin' });
  const C = Core.make(() => st([a]));
  assert.ok(C.checkStay(stay({ id: 'b' })).some(i => i[1] === 'conflict'));
  assert.ok(C.checkStay(stay({ id: 'c', unit: 2, status: 'weird' })).some(i => i[1] === 'status'));
  assert.deepEqual(Object.keys(Core.STATUSES), ['pending', 'confirmed', 'checkedin', 'checkedout', 'cancelled']);
});
test('linked units share a group', () => {
  const a = stay({ id: 'a', groupId: 'g1' }), b = stay({ id: 'b', unit: 2, groupId: 'g1' }), c = stay({ id: 'c', unit: 3 });
  const C = Core.make(() => st([a, b, c]));
  assert.deepEqual(C.group(a).map(x => x.id), ['a', 'b']);
  assert.deepEqual(C.group(c).map(x => x.id), ['c']);
});
test('mock card actions and SMS/email are logged, not sent', async () => {
  const log = [];
  const P = globalThis.ShavitProviders.make({ log: e => log.push(e) });
  const card = { token: 'tok_x', last4: '4242', exp: '0828' };
  const r = await P.zcredit.chargeToken(card, 500, { kind: 'hold' });
  assert.equal(r.IsJ5, true);
  await P.zcredit.chargeToken(card, 100, { kind: 'refund', refOrig: '1' });
  await P.sms.send('050-1', 'hi'); await P.email.send('a@b.example', 's', 'hi');
  assert.deepEqual(log.map(x => x.service), ['Z-Credit', 'Z-Credit', 'SMS', 'Email']);
  assert.equal(log[1].request.TransactionType, '53');
});
