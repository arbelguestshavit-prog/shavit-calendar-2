// Real Z-Credit / iCount connections (server/pay-live.js), tried against a fake network.
import test from 'node:test';
import assert from 'node:assert/strict';
import { setup, newBooking, freeSlot, Core, D } from './helpers.mjs';

// A fake Z-Credit + iCount. `paid` decides what GetSessionStatus answers.
function fakeNet({ paid = true, total = null, icountOk = true } = {}) {
  const calls = [];
  let n = 0;
  const amounts = {};
  const fetch = async (url, init) => {
    const body = JSON.parse(init.body || '{}');
    calls.push({ url, body, headers: init.headers });
    const res = d => new Response(JSON.stringify(d), { status: 200, headers: { 'content-type': 'application/json' } });
    if (url.endsWith('/WebCheckout/CreateSession')) {
      const sid = 'sess' + (++n);
      amounts[sid] = +body.CartItems[0].Amount;
      return res({ HasError: false, ReturnCode: 0, ReturnMessage: '', Data: { HasError: false, ReturnCode: 0, SessionId: sid, SessionUrl: `https://pci.zcredit.co.il/webcheckout/he/${sid}` } });
    }
    if (url.endsWith('/WebCheckout/GetSessionStatus')) {
      const t = total == null ? amounts[body.SessionId] : total;
      return res({ HasError: false, Data: { HasError: false, TransactionSuccess: paid, Total: t, ReferenceNumber: 'R' + body.SessionId, ApprovalNumber: '0012345', CardNum: '4580' } });
    }
    if (url.endsWith('/doc/types')) return res({ status: true, doctypes: {} });
    if (url.endsWith('/doc/create')) return res(icountOk ? { status: true, docnum: 5001, doc_url: 'https://app.icount.co.il/doc/x' } : { status: false, reason: 'bad' });
    return new Response('{}', { status: 404 });
  };
  return { fetch, calls };
}

async function rig(env, net) {
  const t = await setup(Object.assign({ DEMO_MODE: '0', ZCREDIT_KEY: 'zc-secret-key', ICOUNT_TOKEN: 'API3E8-TEST', PAY_FETCH: net.fetch }, env));
  const st = await t.state();
  const from = freeSlot(st, 6, 2);
  const b = newBooking({ from, to: D.add(from, 2), payToken: 'tok' + Math.random().toString(36).slice(2, 14), num: 9001 });
  const r = await t.call('POST', '/api/sync', { bookings: { [b.id]: b } });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  return { t, b };
}
const cb = (t, sid, secret = 'test-secret') => t.call('POST', `/api/pay/callback/zcredit?s=${secret}`, { SessionId: sid, ReferenceNumber: 'R' + sid, Total: 1, UniqueID: 'x', ApprovalNumber: '0012345' });

test('test mode: guest links stay closed, the connection check makes a real 1 ₪ page', async () => {
  const net = fakeNet();
  const { t, b } = await rig({ ZCREDIT_MODE: 'test', ICOUNT_MODE: 'test' }, net);
  const page = await t.call('GET', `/pay/${b.payToken}?k=deposit`);
  assert.match(page.data, /עוד לא פעיל/);
  assert.equal(net.calls.length, 0, 'nothing sent for a guest link');

  const r = await t.call('POST', '/api/pay/zcredit/test', {});
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.match(r.data.url, /zcredit\.co\.il/);
  const sent = net.calls[0].body;
  assert.equal(sent.Key, 'zc-secret-key');
  assert.equal(sent.CartItems[0].Amount, '1');
  assert.match(sent.CallbackUrl, /\/api\/pay\/callback\/zcredit\?s=test-secret$/);
  const log = await t.log();
  assert.ok(!JSON.stringify(log).includes('zc-secret-key'), 'the key never reaches the call log');
  assert.ok(!JSON.stringify(log).includes('s=test-secret'), 'nor the callback secret');

  assert.equal((await cb(t, 'sess1', 'wrong')).status, 403);
  assert.equal((await cb(t, 'nope')).status, 404);
  const ok = await cb(t, 'sess1');
  assert.equal(ok.status, 200); assert.equal(ok.data.test, true);
  const status = await t.call('GET', '/api/pay/status');
  assert.equal(status.data.zcredit, 'test');
  assert.equal(status.data.tests[0].status, 'paid');
  const after = (await t.call('GET', `/api/bookings/${b.id}`)).data.booking;
  assert.equal(after.payments.length, 0, 'a test payment touches no booking');
  t.close();
});

test('iCount check is read-only and sends the token as Bearer', async () => {
  const net = fakeNet();
  const { t } = await rig({ ICOUNT_MODE: 'test' }, net);
  const r = await t.call('POST', '/api/pay/icount/check', {});
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(net.calls.length, 1);
  assert.match(net.calls[0].url, /doc\/types$/);
  assert.equal(net.calls[0].headers.authorization, 'Bearer API3E8-TEST');
  t.close();
});

test('missing secrets: a clear message and nothing sent', async () => {
  const net = fakeNet();
  const { t } = await rig({ ZCREDIT_MODE: 'test', ZCREDIT_KEY: '' }, net);
  const r = await t.call('POST', '/api/pay/zcredit/test', {});
  assert.equal(r.status, 503); assert.match(r.data.error, /ZCREDIT_KEY/);
  assert.equal(net.calls.length, 0);
  t.close();
});

test('live: the link goes to a real page; a confirmed callback records the payment once', async () => {
  const net = fakeNet();
  const { t, b } = await rig({ ZCREDIT_MODE: 'live', ICOUNT_MODE: 'test' }, net);
  // First the guest sees the booking, the amount and the terms, and nothing is asked from Z-Credit yet.
  const intro = await t.call('GET', `/pay/${b.payToken}?k=deposit`);
  assert.equal(intro.status, 200);
  const ih = intro.data;
  assert.match(ih, /התקנון/); assert.match(ih, /001674027/); assert.match(ih, /name="go" value="1"/);
  assert.equal(net.calls.length, 0);
  const en = (await t.call('GET', `/pay/${b.payToken}?k=deposit&lang=en`)).data;
  assert.match(en, /I have read and agree to the terms/);
  const page = await t.call('GET', `/pay/${b.payToken}?k=deposit&go=1`);
  assert.equal(page.status, 302);
  assert.match(page.headers.get('location'), /zcredit\.co\.il\/webcheckout\/he\/sess1/);
  const asked = +net.calls[0].body.CartItems[0].Amount;
  assert.ok(asked > 1);
  // The callback's own Total is ignored: our amount and Z-Credit's confirmation count.
  const r = await cb(t, 'sess1');
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.ok(net.calls.some(c => c.url.endsWith('GetSessionStatus')));
  const got = (await t.call('GET', `/api/bookings/${b.id}`)).data.booking;
  assert.equal(got.payments.length, 1);
  assert.equal(got.payments[0].amount, asked);
  assert.ok(!got.log.some(l => /מדומה/.test(l.text) && /תשלום/.test(l.text)), 'a real payment is not called simulated');
  assert.ok(got.log.some(l => /iCount במצב ניסיון/.test(l.text)));
  assert.equal(got.invoices.length, 0);
  assert.ok(!net.calls.some(c => c.url.endsWith('doc/create')), 'iCount test mode makes no document');
  const again = await cb(t, 'sess1');
  assert.equal(again.data.duplicate, true);
  assert.equal((await t.call('GET', `/api/bookings/${b.id}`)).data.booking.payments.length, 1);
  t.close();
});

test('live: an unpaid or wrong-amount page records nothing', async () => {
  const net = fakeNet({ paid: false });
  const { t, b } = await rig({ ZCREDIT_MODE: 'live' }, net);
  await t.call('GET', `/pay/${b.payToken}?k=deposit&go=1`);
  const r = await cb(t, 'sess1');
  assert.equal(r.data.ok, false);
  const net2 = fakeNet({ total: 5 });
  const x = await rig({ ZCREDIT_MODE: 'live' }, net2);
  await x.t.call('GET', `/pay/${x.b.payToken}?k=deposit&go=1`);
  assert.equal((await cb(x.t, 'sess1')).status, 409);
  assert.equal((await t.call('GET', `/api/bookings/${b.id}`)).data.booking.payments.length, 0);
  assert.equal((await x.t.call('GET', `/api/bookings/${x.b.id}`)).data.booking.payments.length, 0);
  t.close(); x.t.close();
});

test('live iCount: an invoice per payment; an iCount failure still keeps the payment', async () => {
  const net = fakeNet();
  const { t, b } = await rig({ ZCREDIT_MODE: 'live', ICOUNT_MODE: 'live' }, net);
  await t.call('GET', `/pay/${b.payToken}?k=deposit&go=1`);
  await cb(t, 'sess1');
  const doc = net.calls.find(c => c.url.endsWith('doc/create'));
  assert.equal(doc.body.doctype, 'invrec');
  assert.equal(doc.body.sanity_string, 'shavit-ZC-Rsess1');
  assert.equal(doc.body.cc.card_number, '4580');
  assert.equal(doc.headers.authorization, 'Bearer API3E8-TEST');
  const got = (await t.call('GET', `/api/bookings/${b.id}`)).data.booking;
  assert.equal(got.invoices[0].docnum, 5001);

  const net2 = fakeNet({ icountOk: false });
  const x = await rig({ ZCREDIT_MODE: 'live', ICOUNT_MODE: 'live' }, net2);
  await x.t.call('GET', `/pay/${x.b.payToken}?k=deposit&go=1`);
  assert.equal((await cb(x.t, 'sess1')).status, 200);
  const g2 = (await x.t.call('GET', `/api/bookings/${x.b.id}`)).data.booking;
  assert.equal(g2.payments.length, 1);
  assert.ok(g2.log.some(l => /להפיק אותה ידנית/.test(l.text)));
  t.close(); x.t.close();
});

test('guest return pages exist and are public', async () => {
  const { t } = await rig({}, fakeNet());
  assert.match((await t.call('GET', '/pay/ok')).data, /תודה/);
  assert.match((await t.call('GET', '/pay/cancel')).data, /לא הושלם/);
  t.close();
});

test('one-time charge with a new card: Z-Credit page for the manager, payment recorded on confirm', async () => {
  const net = fakeNet();
  const { t, b } = await rig({ ZCREDIT_MODE: 'live', ICOUNT_MODE: 'test' }, net);
  const r = await t.call('POST', '/api/pay/zcredit/charge', { bookingId: b.id, amount: 300, payments: 3, creditType: 8 });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const sent = net.calls[0].body;
  assert.equal(sent.CartItems[0].Amount, '300');
  assert.deepEqual(sent.Installments, { Type: 'regular', MinQuantity: 3, MaxQuantity: 3 });
  assert.equal((await t.call('GET', `/api/pay/session/${r.data.sessionId}`)).data.status, 'open');
  await cb(t, r.data.sessionId);
  assert.equal((await t.call('GET', `/api/pay/session/${r.data.sessionId}`)).data.status, 'paid');
  const got = (await t.call('GET', `/api/bookings/${b.id}`)).data.booking;
  assert.equal(got.payments.length, 1); assert.equal(got.payments[0].amount, 300);
  t.close();
});

test('one-time charge in test mode opens only the 1 ₪ check page', async () => {
  const net = fakeNet();
  const { t, b } = await rig({ ZCREDIT_MODE: 'test' }, net);
  const r = await t.call('POST', '/api/pay/zcredit/charge', { bookingId: b.id, amount: 300 });
  assert.equal(r.data.test, true);
  assert.equal(net.calls[0].body.CartItems[0].Amount, '1');
  await cb(t, r.data.sessionId);
  assert.equal((await t.call('GET', `/api/bookings/${b.id}`)).data.booking.payments.length, 0);
  t.close();
});

test('iCount: one document for several waiting payments puts each method in its own slot', async () => {
  const { icountLive } = await import('../server/pay-live.js');
  const sent = [];
  const fetchImpl = async (url, o) => { sent.push(JSON.parse(o.body)); return new Response(JSON.stringify({ status: true, docnum: 7, doc_url: 'https://x/7' }), { headers: { 'content-type': 'application/json' } }); };
  const ic = icountLive({ env: { ICOUNT_MODE: 'live', ICOUNT_TOKEN: 't' }, log: () => {}, fetchImpl });
  const b = { guest: { name: 'קבוצה' }, from: '2026-12-20', to: '2026-12-22', unit: 1 };
  const r = await ic.createDoc(b, 1000, 'מזומן + ביט + כרטיס אשראי', { doctype: 'invrec', lines: [
    { k: 'cash', method: 'מזומן', sum: 350, payers: ['אבי', 'בני'] }, { k: 'bit', method: 'ביט', sum: 220, payers: ['גילה'] },
    { k: 'cc', method: 'אשראי', sum: 430, last4: '4580', payments: 1, ref: 'ZC-99' }] });
  assert.equal(r.docnum, 7);
  const body = sent[0];
  assert.equal(body.cash.sum, 350); assert.equal(body.cc.sum, 430); assert.equal(body.cc.confirmation_code, '99');
  assert.equal(body.payments.bit.sum, 220); assert.equal(body.items[0].unitprice_incvat, 1000);
});
