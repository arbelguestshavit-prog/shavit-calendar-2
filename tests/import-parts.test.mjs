// Loading a big move in parts: wipe, rows, settings; refused outside demo mode or when not prepared.
import test from 'node:test';
import assert from 'node:assert/strict';
import { setup, sampleState } from './helpers.mjs';
import { makeParts } from '../tools/bon-parts.mjs';

test('parts replace the calendar with the prepared state', async () => {
  const t = await setup();
  const s = sampleState();
  s.bookings = s.bookings.map(b => Object.assign({}, b, { id: 'moved-' + b.id, rates: null, num: null, payToken: null }));
  const parts = makeParts(s, 5);
  assert.ok(parts.length > 4);
  for (const p of parts) { const r = await t.call('POST', '/api/import/part', p); assert.equal(r.status, 200, JSON.stringify(r.data)); }
  const st = await t.state();
  assert.equal(st.bookings.length, s.bookings.length);
  assert.ok(st.bookings.every(b => b.id.startsWith('moved-') && b.num && b.payToken));
  assert.equal(st.guests.length, s.guests.length);
  assert.deepEqual(st.ov.direct, s.ov.direct);
  t.close();
});

test('refused outside demo mode, and for bookings that are not ready', async () => {
  const t = await setup({ DEMO_MODE: '0' });
  assert.equal((await t.call('POST', '/api/import/part', { step: 'start' })).status, 403);
  t.close();
  const u = await setup();
  const b = Object.assign({}, u.sample.bookings.find(x => x.kind === 'stay'), { id: 'x1', rates: null });
  assert.equal((await u.call('POST', '/api/import/part', { step: 'rows', bookings: [b] })).status, 400);
  u.close();
});
