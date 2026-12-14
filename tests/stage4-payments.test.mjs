// Stage 4: the permanent payment link, the provider's callback, automatic invoice (all mocked).
import test from 'node:test';
import assert from 'node:assert/strict';
import { setup, newBooking, freeSlot, Core, D } from './helpers.mjs';

async function withBooking(o = {}) {
  const t = await setup();
  const from = freeSlot(await t.state(), 6, 2);
  const b = newBooking(Object.assign({ from, to: D.add(from, 2), payToken: 'tok' + Math.random().toString(36).slice(2, 14) }, o));
  await t.call('POST', '/api/sync', { bookings: { [b.id]: b } });
  const st = await t.state();
  const t0 = Core.make(() => st).totals(st.bookings.find(x => x.id === b.id));
  return { t, b, totals: t0 };
}

test('every open of the permanent link makes a fresh provider page for the amount due', async () => {
  const { t, b, totals } = await withBooking();
  const r1 = await t.call('GET', `/pay/${b.payToken}?k=deposit`);
  assert.equal(r1.status, 200);
  assert.match(r1.data, new RegExp(D.money(totals.deposit).replace('₪', '₪')));
  const r2 = await t.call('GET', `/pay/${b.payToken}?k=deposit`);
  const sessions = (await t.log()).filter(x => x.url.includes('WebCheckout/CreateSession'));
  assert.equal(sessions.length, 2);
  assert.notEqual(sessions[0].response.Data.SessionId, sessions[1].response.Data.SessionId, 'a new session each time');
  assert.equal(sessions[0].request.CartItems[0].Amount, totals.deposit);
  assert.match(r2.data, /סימולציה/);
  t.close();
});

test('a wrong or short token shows "not found"', async () => {
  const t = await setup();
  assert.equal((await t.call('GET', '/pay/abc')).status, 404);
  assert.equal((await t.call('GET', '/pay/doesnotexist12345')).status, 404);
  t.close();
});

test('paying through the link records the payment, makes an invoice and thanks the guest', async () => {
  const { t, b, totals } = await withBooking();
  const r = await t.call('POST', `/pay/${b.payToken}/simulate?k=deposit`, new URLSearchParams({ ok: '1' }));
  assert.equal(r.status, 200); assert.match(r.data, /התשלום התקבל/);
  const got = (await t.call('GET', `/api/bookings/${b.id}`)).data.booking;
  assert.equal(got.payments.length, 1);
  assert.equal(got.payments[0].amount, totals.deposit);
  assert.equal(got.payments[0].gw, true);
  assert.equal(got.invoices.length, 1);
  const log = await t.log();
  assert.ok(log.some(x => x.service === 'iCount' && x.request.doctype === 'invrec' && x.request.items[0].unitprice_incvat === totals.deposit));
  assert.ok(log.some(x => x.service.startsWith('shavit-bot') && x.request._template === 'payment_received'));
  // Now the link asks for the balance only.
  const again = await t.call('GET', `/pay/${b.payToken}?k=deposit`);
  assert.match(again.data, new RegExp(D.money(totals.total - totals.deposit)));
  t.close();
});

test('a failed payment records nothing and the same link still works', async () => {
  const { t, b } = await withBooking();
  const r = await t.call('POST', `/pay/${b.payToken}/simulate?k=deposit`, new URLSearchParams({ ok: '0' }));
  assert.match(r.data, /לא עבר/);
  assert.equal((await t.call('GET', `/api/bookings/${b.id}`)).data.booking.payments.length, 0);
  assert.equal((await t.call('GET', `/pay/${b.payToken}`)).status, 200);
  t.close();
});

test('card guarantee (J5) saves a token without charging', async () => {
  const { t, b } = await withBooking();
  await t.call('POST', `/pay/${b.payToken}/simulate?k=guarantee`, new URLSearchParams({ ok: '1' }));
  const got = (await t.call('GET', `/api/bookings/${b.id}`)).data.booking;
  assert.ok(got.card && got.card.token.startsWith('tok_'));
  assert.equal(got.payments.length, 0);
  assert.match((await t.call('GET', `/pay/${b.payToken}?k=guarantee`)).data, /כבר נשמר/);
  t.close();
});

test('provider callback: needs the secret, and the same payment twice is counted once', async () => {
  const { t, b } = await withBooking();
  const cb = { ReferenceNumber: 'R123456', Total: 500, CardNum: '4580', UniqueID: `${b.id}-deposit-1700000000000`, IsJ5: false };
  assert.equal((await t.call('POST', '/api/pay/callback/zcredit?s=wrong', cb)).status, 403);
  const r1 = await t.call('POST', '/api/pay/callback/zcredit?s=test-secret', cb);
  assert.equal(r1.status, 200); assert.equal(r1.data.duplicate, false);
  const r2 = await t.call('POST', '/api/pay/callback/zcredit', cb, { 'x-shavit-secret': 'test-secret' });
  assert.equal(r2.data.duplicate, true);
  const got = (await t.call('GET', `/api/bookings/${b.id}`)).data.booking;
  assert.equal(got.payments.length, 1); assert.equal(got.payments[0].amount, 500); assert.equal(got.payments[0].ref, 'ZC-R123456');
  t.close();
});

test('a screen saving an older copy of the booking does not erase a payment made through the link', async () => {
  const { t, b } = await withBooking();
  await t.call('POST', `/pay/${b.payToken}/simulate?k=deposit`, new URLSearchParams({ ok: '1' }));
  const stale = Object.assign({}, b, { notes: 'עודכן מהמסך', payments: [], invoices: [] });
  assert.equal((await t.call('POST', '/api/sync', { bookings: { [b.id]: stale } })).status, 200);
  const got = (await t.call('GET', `/api/bookings/${b.id}`)).data.booking;
  assert.equal(got.notes, 'עודכן מהמסך');
  assert.equal(got.payments.length, 1); assert.equal(got.invoices.length, 1);
  t.close();
});

test('paid in full, or cancelled: the link says so instead of charging', async () => {
  const { t, b, totals } = await withBooking();
  await t.call('POST', '/api/sync', { bookings: { [b.id]: Object.assign({}, b, { payments: [{ amount: totals.total, at: 'x', method: 'מזומן' }] }) } });
  assert.match((await t.call('GET', `/pay/${b.payToken}`)).data, /שולמה במלואה/);
  await t.call('POST', '/api/sync', { bookings: { [b.id]: Object.assign({}, b, { status: 'cancelled' }) } });
  assert.match((await t.call('GET', `/pay/${b.payToken}`)).data, /בוטלה/);
  t.close();
});

test('iCount can be the payment page instead of Z-Credit', async () => {
  const { t, b } = await withBooking();
  await t.call('POST', '/api/sync', { settings: { payProvider: 'icount', depositPct: 30 } });
  await t.call('GET', `/pay/${b.payToken}`);
  assert.ok((await t.log()).some(x => x.url.includes('paypage/generate_sale')));
  t.close();
});
