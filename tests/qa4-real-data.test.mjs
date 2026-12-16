/* QA round 4: with real data (DEMO_MODE 0) nothing pretends to charge or send, the payment link
   is honest, and a screen that asks "anything new?" is answered without reading the database. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { setup, freeSlot, newBooking, D } from './helpers.mjs';

const real = async () => { const t = await setup(); t.env.DEMO_MODE = '0'; return t; };

test('real data: the payment link shows an honest page and cannot mark a booking as paid', async () => {
  const t = await real();
  const b = (await t.state()).bookings.find(x => x.kind === 'stay' && x.status === 'confirmed' && !x.payments.length && x.unit && x.from > D.todayIL());
  const page = await t.call('GET', `/pay/${b.payToken}?k=deposit`);
  assert.equal(page.status, 200);
  assert.match(page.data, /עוד לא פעיל/);
  assert.doesNotMatch(page.data, /סימולציה|simulate/);
  const sim = await t.call('POST', `/pay/${b.payToken}/simulate?k=balance`, new URLSearchParams({ ok: '1' }));
  assert.equal(sim.status, 403);
  const after = (await t.state()).bookings.find(x => x.id === b.id);
  assert.equal(after.payments.length, 0);
  assert.equal((after.invoices || []).length, 0);
  t.close();
});

test('demo mode keeps the simulated payment page (the tests and the preview use it)', async () => {
  const t = await setup();
  const b = (await t.state()).bookings.find(x => x.kind === 'stay' && x.status === 'confirmed' && !x.payments.length && x.unit && x.from > D.todayIL());
  assert.match((await t.call('GET', `/pay/${b.payToken}?k=deposit`)).data, /סימולציה/);
  t.close();
});

test('real data: simulated charges, invoices, messages and the reminders run are refused', async () => {
  const t = await real();
  for (const p of ['/api/mock/zcredit/chargeToken', '/api/mock/icount/createPayPage', '/api/mock/whatsapp/send', '/api/mock/email/send']) {
    const r = await t.call('POST', p, { args: [] });
    assert.equal(r.status, 403, p);
    assert.match(r.data.error, /עוד לא מחובר באמת/);
  }
  assert.equal((await t.call('POST', '/api/reminders/run', {})).status, 403);
  assert.equal((await t.log()).length, 0);
  t.close();
});

test('"anything new since rev N?" is answered without the data, and every visible change moves rev', async () => {
  const t = await real();
  const first = (await t.call('GET', '/api/state')).data;
  assert.ok(first.rev > 0 && first.state);
  const same = (await t.call('GET', `/api/state?rev=${first.rev}`)).data;
  assert.equal(same.unchanged, true);
  assert.equal(same.state, undefined);
  assert.equal(same.demo, false);
  // a save moves it, and tells the saving screen it is up to date
  const from = freeSlot(first.state, 6, 2);
  const b = newBooking({ unit: 6, from, to: D.add(from, 2) });
  const s = (await t.call('POST', '/api/sync', { bookings: { [b.id]: b } })).data;
  assert.equal(s.prevRev, first.rev);
  assert.equal(s.rev - s.prevRev, s.bumps);
  assert.ok(s.rev > first.rev);
  const again = (await t.call('GET', `/api/state?rev=${first.rev}`)).data;
  assert.ok(again.state && again.state.bookings.some(x => x.id === b.id));
  assert.equal(again.rev, s.rev);
  assert.equal((await t.call('GET', `/api/state?rev=${s.rev}`)).data.unchanged, true);
  // an agent that only reads does not move it
  t.close();
});

test('rev never goes back after a restore, and a backup does not carry it', async () => {
  const t = await setup();
  const before = (await t.call('GET', '/api/state')).data.rev;
  const bk = (await t.call('GET', '/api/backup/download')).data;
  assert.ok(!bk.tables.settings.some(r => r.key === 'rev'));
  const r = await t.call('POST', '/api/backup/restore', { confirm: 'שחזור', backup: bk });
  assert.equal(r.status, 200);
  assert.ok((await t.call('GET', '/api/state')).data.rev > before);
  t.close();
});
