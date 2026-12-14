// WhatsApp reminders (mocked): what is due, sending once only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { setup, newBooking, freeSlot, D } from './helpers.mjs';

test('arrival reminder 3 days before at 10:00, sent once', async () => {
  const t = await setup();
  const from = freeSlot(await t.state(), 6, 2, 12);
  const today = D.add(from, -3);
  const b = newBooking({ from, to: D.add(from, 2), guest: { name: 'דנה לוי', phone: '052-1231234' } });
  await t.call('POST', '/api/sync', { bookings: { [b.id]: b } });
  let r = (await t.call('GET', `/api/reminders?today=${today}&hour=9`)).data;
  assert.ok(!r.due.some(x => x.bookingId === b.id && x.k === 'arrival'), 'not before 10:00');
  r = (await t.call('GET', `/api/reminders?today=${today}&hour=10`)).data;
  const mine = r.due.filter(x => x.bookingId === b.id).map(x => x.k);
  assert.deepEqual(mine.sort(), ['arrival', 'deposit']);
  assert.match(r.due.find(x => x.k === 'arrival' && x.bookingId === b.id).text, /דנה, מחכים לכם/);
  const sent = (await t.call('POST', `/api/reminders/run?today=${today}&hour=10`, {})).data.sent;
  assert.ok(sent >= 2);
  r = (await t.call('GET', `/api/reminders?today=${today}&hour=11`)).data;
  assert.ok(!r.due.some(x => x.bookingId === b.id), 'never twice');
  const got = (await t.call('GET', `/api/bookings/${b.id}`)).data.booking;
  assert.ok(got.sent.arrival && got.sent.deposit);
  t.close();
});

test('no reminders for cancelled bookings, or with reminders turned off', async () => {
  const t = await setup();
  const from = freeSlot(await t.state(), 7, 2, 12);
  const a = newBooking({ unit: 7, from, to: D.add(from, 2), status: 'cancelled' });
  const b = newBooking({ unit: 6, from: freeSlot(await t.state(), 6, 2, 12), reminders: {} });
  b.to = D.add(b.from, 2);
  await t.call('POST', '/api/sync', { bookings: { [a.id]: a, [b.id]: b } });
  for (const d of [D.add(a.from, -3), a.from, D.add(b.from, -3), b.from]) {
    const r = (await t.call('GET', `/api/reminders?today=${d}&hour=12`)).data;
    assert.ok(!r.due.some(x => x.bookingId === a.id || x.bookingId === b.id));
  }
  t.close();
});

test('the reminder run needs the secret when one is set', async () => {
  const t = await setup({ CRON_SECRET: 'c' });
  assert.equal((await t.call('POST', '/api/reminders/run', {})).status, 403);
  assert.equal((await t.call('POST', '/api/reminders/run', {}, { 'x-shavit-secret': 'c' })).status, 200);
  t.close();
});
