// Sales channels ("ערוץ מכירה"): returning guest, friend's recommendation and Facebook,
// for statistics; only Booking.com uses the Booking price list.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Core, D, setup, freeSlot, newBooking } from './helpers.mjs';

test('the new sales channels exist and unknown codes fall back to phone', () => {
  for (const k of ['booking', 'bot', 'phone', 'returning', 'friend', 'facebook']) assert.ok(Core.SOURCES[k], k);
  assert.equal(Core.SOURCES.returning.label, 'אורח חוזר');
  assert.equal(Core.SOURCES.friend.label, 'המלצה מחבר');
  assert.equal(Core.SOURCES.facebook.label, 'פייסבוק');
  assert.equal(Core.sourceOf({ source: 'facebook' }), 'facebook');
  assert.equal(Core.sourceOf({ source: 'tiktok' }), 'phone');
  assert.equal(Core.sourceOf({}), 'phone');
});

test('the bot can save a booking with a new channel; it is priced on the direct list', async () => {
  const t = await setup();
  try {
    const st = await t.state();
    const from = freeSlot(st, 6, 2, 30), to = D.add(from, 2);
    const fb = newBooking({ id: 'fb1', source: 'facebook', from, to });
    let r = await t.call('POST', '/api/sync', { bookings: { fb1: fb } });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    r = await t.call('GET', '/api/bookings/fb1');
    assert.equal(r.data.booking.source, 'facebook');
    assert.equal(r.data.booking.rates.plan, 'direct');
    const from2 = freeSlot(await t.state(), 7, 2, 30);
    r = await t.call('POST', '/api/sync', { bookings: { x9: newBooking({ id: 'x9', unit: 7, source: 'tiktok', from: from2, to: D.add(from2, 2) }) } });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.equal((await t.call('GET', '/api/bookings/x9')).data.booking.source, 'phone');
  } finally { t.close(); }
});
