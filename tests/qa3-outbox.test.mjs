/* QA round 3: a Beds24 failure never loses an update (outbox + retry), missed
   notifications are pulled, and the screens are told the truth about the connection. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { setup, freeSlot, newBooking, D } from './helpers.mjs';

function fakeBeds24(o = {}) {
  const calls = [];
  const state = { failCalendar: !!o.failCalendar, status: o.status || 500, bookings: o.bookings || [] };
  const fetch = async (url, init) => {
    const u = new URL(url);
    const res = (status, data) => new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json' } });
    if (u.pathname === '/v2/authentication/setup') return res(200, { token: 'T1', expiresIn: 86400, refreshToken: 'R1' });
    if (u.pathname === '/v2/authentication/token') return res(200, { token: 'T1', expiresIn: 86400 });
    calls.push({ method: init.method, path: u.pathname + u.search, body: init.body ? JSON.parse(init.body) : null });
    if (u.pathname === '/v2/inventory/rooms/calendar' && init.method === 'POST' && state.failCalendar) return res(state.status, { success: false, code: state.status, error: state.status === 429 ? 'Credit limit exceeded' : 'down' });
    if (u.pathname === '/v2/bookings' && init.method === 'GET') { const id = u.searchParams.get('id'); return res(200, { success: true, data: id ? state.bookings.filter(b => String(b.id) === id) : state.bookings }); }
    return res(200, [{ success: true }]);
  };
  const calendarDays = () => calls.filter(c => c.method === 'POST' && c.path.startsWith('/v2/inventory/rooms/calendar')).flatMap(c => c.body.flatMap(r => r.calendar.map(x => `${r.roomId}|${x.from}`)));
  return { fetch, calls, state, calendarDays };
}
const live = f => ({ BEDS24_MODE: 'live', BEDS24_INVITE_CODE: 'X', BEDS24_FETCH: f.fetch });
const ageOutbox = async t => { // make the failed attempt look older than the one-minute wait
  const r = await t.DB.prepare("SELECT value FROM settings WHERE key = 'beds24Outbox'").first();
  const box = JSON.parse(r.value); box.failedAt = new Date(Date.now() - 5 * 60000).toISOString();
  await t.DB.prepare("UPDATE settings SET value = ? WHERE key = 'beds24Outbox'").bind(JSON.stringify(box)).run();
};

test('Beds24 down: the booking is saved, the save succeeds, and the unsent days wait', async () => {
  const f = fakeBeds24({ failCalendar: true });
  const t = await setup(live(f));
  const from = freeSlot(await t.state(), 6, 2);
  const b = newBooking({ unit: 6, from, to: D.add(from, 2) });
  const r = await t.call('POST', '/api/sync', { bookings: { [b.id]: b } });
  assert.equal(r.status, 200);
  assert.equal(r.data.channel.pending, 2);
  assert.match(r.data.channel.error, /Beds24/);
  assert.ok((await t.state()).bookings.some(x => x.id === b.id));
  const h = (await t.call('GET', '/api/health')).data;
  assert.equal(h.channel.pending, 2);
  t.close();
});

test('Beds24 back: the waiting days go out with the next save, and the outbox empties', async () => {
  const f = fakeBeds24({ failCalendar: true });
  const t = await setup(live(f));
  const from = freeSlot(await t.state(), 6, 2);
  const b = newBooking({ unit: 6, from, to: D.add(from, 2) });
  await t.call('POST', '/api/sync', { bookings: { [b.id]: b } });
  f.state.failCalendar = false; f.calls.length = 0;
  const r = await t.call('POST', '/api/sync', { notes: { [from]: 'הערה' } });
  assert.equal(r.data.channel.pending, 0);
  const days = f.calendarDays();
  assert.ok(days.includes(`772091|${from}`) && days.includes(`772091|${D.add(from, 1)}`));
  assert.equal((await t.call('GET', '/api/health')).data.channel.pending, 0);
  t.close();
});

test('the retry endpoint and the background upkeep both send what is waiting', async () => {
  const f = fakeBeds24({ failCalendar: true });
  const t = await setup(live(f));
  const from = freeSlot(await t.state(), 7, 1);
  const b = newBooking({ unit: 7, from, to: D.add(from, 1) });
  await t.call('POST', '/api/sync', { bookings: { [b.id]: b } });
  f.state.failCalendar = false;
  const r = await t.call('POST', '/api/channel/retry', {});
  assert.equal(r.data.pending, 0); assert.equal(r.data.sent, 2); // unit 7 and the whole compound
  // again, this time through GET /api/state (what every open screen does once a minute)
  f.state.failCalendar = true;
  const b2 = newBooking({ unit: 7, from: D.add(from, 1), to: D.add(from, 2) });
  await t.call('POST', '/api/sync', { bookings: { [b2.id]: b2 } });
  f.state.failCalendar = false; await ageOutbox(t);
  let work; const st = await (async () => { const { handle } = await import('../server/app.js'); const res = await handle(new Request('https://shavit.test/api/state'), t.env, { waitUntil(p) { work = p; } }); return res.json(); })();
  assert.ok(st.channel); await work;
  assert.equal((await t.call('GET', '/api/health')).data.channel.pending, 0);
  t.close();
});

test('credit limit (429): no hammering within a minute, the days still wait', async () => {
  const f = fakeBeds24({ failCalendar: true, status: 429 });
  const t = await setup(live(f));
  const from = freeSlot(await t.state(), 6, 1);
  const b = newBooking({ unit: 6, from, to: D.add(from, 1) });
  await t.call('POST', '/api/sync', { bookings: { [b.id]: b } });
  const before = f.calls.length;
  const r = await t.call('POST', '/api/sync', { notes: { [from]: 'x' } });
  assert.equal(f.calls.length, before, 'no new call to Beds24 inside the wait');
  assert.equal(r.data.channel.pending, 1);
  t.close();
});

test('a missed notification: the pull brings the booking in once, and a second pull changes nothing', async () => {
  const t0 = await setup(); const from = freeSlot(await t0.state(), 5, 2, 30); t0.close();
  const f = fakeBeds24({ bookings: [{ id: 880011, propertyId: 375079, roomId: 772090, arrival: from, departure: D.add(from, 2), numAdult: 2, numChild: 0, status: 'confirmed', firstName: 'Missed', lastName: 'Ping', price: 2000 }] });
  const t = await setup(live(f));
  const r = await t.call('POST', '/api/channel/pull', {});
  assert.equal(r.data.changed, 1);
  const got = (await t.state()).bookings.filter(x => x.beds24Id === '880011');
  assert.equal(got.length, 1); assert.equal(got[0].unit, 5);
  const r2 = await t.call('POST', '/api/channel/pull', {});
  assert.equal(r2.data.changed, 0);
  assert.equal((await t.state()).bookings.filter(x => x.beds24Id === '880011').length, 1);
  t.close();
});

test('with a real Beds24 the simulation buttons are refused', async () => {
  const f = fakeBeds24();
  const t = await setup(live(f));
  const r = await t.call('POST', '/api/channel/simulate', { kind: 'new' });
  assert.equal(r.status, 403);
  assert.equal(f.calls.length, 0);
  t.close();
});

test('real data (DEMO_MODE 0): a save that deletes bookings or guests is refused whole, nothing changes', async () => {
  const t = await setup();
  t.env.DEMO_MODE = '0';
  const before = await t.state();
  const wipe = { bookings: Object.fromEntries(before.bookings.map(b => [b.id, null])), guests: Object.fromEntries(before.guests.map(g => [g.id, null])), settings: { payProvider: 'icount', depositPct: 99 } };
  const r = await t.call('POST', '/api/sync', wipe);
  assert.equal(r.status, 409);
  const one = await t.call('POST', '/api/sync', { bookings: { [before.bookings[0].id]: null } });
  assert.equal(one.status, 409);
  const after = await t.state();
  assert.equal(after.bookings.length, before.bookings.length);
  assert.equal(after.guests.length, before.guests.length);
  assert.deepEqual(after.settings, before.settings);
  assert.equal((await t.call('POST', '/api/import', { state: t.sample, force: true })).status, 403);
  assert.equal((await t.call('GET', '/api/state')).data.demo, false);
  t.close();
});
