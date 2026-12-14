// iCount connection: MOCK only. No network, fake numbers, VAT split, allocation over 5,000 ₪, charge needs confirmation.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Core } from './helpers.mjs';
import '../public/js/icount-client.js';

const I = globalThis.ShavitICount;
function setup(o = {}) {
  const p = { id: 'p1', from: '2027-01-01', to: '2027-12-31', prices: {}, extra: { direct: 0, booking: 0 } };
  for (const u of Core.UNITS) p.prices[u.id] = { direct: [1180, 1180, 1180], booking: [1180, 1180, 1180] };
  const b = Object.assign({ id: 'b1', kind: 'stay', source: 'phone', status: 'confirmed', unit: 1, from: '2027-03-01', to: '2027-03-03', adults: 2, children: 0, depositPct: 0, payments: [], invoices: [], guest: { name: 'דנה כהן', phone: '050-1' },
    addons: [{ lid: 'l1', name: 'ארוחת בוקר', mode: 'person', adult: 85, child: 45, adults: 2, children: 0, days: 2 }] }, o);
  const st = { bookings: [b], guests: [], periods: [p], rules: {}, ov: { direct: {}, booking: {} }, notes: {}, settings: {} };
  const C = Core.make(() => st), log = [];
  const ic = I.make({ state: () => st, totals: C.totals, log: e => log.push(e), now: () => 'now', baseUrl: () => 'https://app.example/' });
  return { st, b, C, ic, log };
}

test('the module is MOCK only and has no network code', () => {
  assert.equal(I.MODE, 'MOCK');
  const src = readFileSync(new URL('../public/js/icount-client.js', import.meta.url), 'utf8');
  for (const bad of ['fetch(', 'XMLHttpRequest', 'sendBeacon', 'http.request', "'LIVE'"]) assert.ok(!src.includes(bad), bad);
});
test('client, payment link, paid -> demo payment and DEMO-1001 with VAT split; meals are separate lines', () => {
  const { b, C, ic, log } = setup();
  const t = C.totals(b);
  assert.equal(t.total, 2360 + 340);
  const link = ic.createPaymentLink(b, t.total);
  assert.equal(link.status, true);
  assert.match(link.sale_url, /#demopay-DEMO-SALE-/);
  assert.ok(b.icount.clientId > 50000);
  const r = ic.onPaymentResult(b, link.sale_uniqid, true);
  assert.equal(r.doc.docnum, 'DEMO-1001');
  assert.deepEqual(r.doc.items.map(i => i.description.split(' ')[0]), ['לינה', 'ארוחת']);
  assert.equal(r.doc.total, 2700);
  assert.equal(r.doc.beforeVat, 2288.14);
  assert.equal(r.doc.vat, 411.86);
  assert.equal(r.doc.allocation, null, 'booking under 5,000');
  assert.match(r.doc.description, /b1 · דנה כהן/);
  assert.equal(C.totals(b).balance, 0);
  assert.ok(log.every(e => e.service === 'iCount (דמה)' && /לא נשלח/.test(e.url)));
  assert.equal(ic.onPaymentResult(b, link.sale_uniqid, true).status, false, 'a sale closes once');
});
test('failed payment records nothing', () => {
  const { b, ic } = setup();
  const link = ic.createPaymentLink(b, 500);
  ic.onPaymentResult(b, link.sale_uniqid, false);
  assert.equal(b.payments.length, 0);
  assert.equal(b.icount.sales[0].status, 'failed');
});
test('stored card: fake token only; charge only with confirmation; allocation number over 5,000', () => {
  const { b, ic } = setup({ to: '2027-03-07' });
  const s = ic.storeCard(b);
  assert.match(s.cc_token_id, /^DEMO-TOK-/);
  assert.equal(ic.chargeStoredCard(b, 6000, 'יתרה').status, false);
  const r = ic.chargeStoredCard(b, 6000, 'יתרה', { confirmed: true });
  assert.equal(r.status, true);
  assert.match(r.doc.allocation, /^DEMO-ALLOC-/);
  assert.equal(r.doc.docnum, 'DEMO-1001');
});
test('manual invoice receipt: ביט / מזומן / אשראי only, running numbers', () => {
  const { b, ic } = setup();
  assert.equal(ic.createInvoiceReceipt(b, 'צ׳ק').status, false);
  const a = ic.createInvoiceReceipt(b, 'ביט', [{ description: 'ארוחת בוקר', unitprice_incvat: 340, quantity: 1 }]);
  const c = ic.createInvoiceReceipt(b, 'מזומן', [{ description: 'יין', unitprice_incvat: 120, quantity: 1 }]);
  assert.deepEqual([a.doc.docnum, c.doc.docnum], ['DEMO-1001', 'DEMO-1002']);
  assert.equal(a.payment.method, 'ביט');
  assert.equal(ic.listForBooking(b).docs.length, 2);
});
