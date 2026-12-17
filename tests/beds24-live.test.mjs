/* The real Beds24 connection, against a fake Beds24 (no network). */
import test from 'node:test';
import assert from 'node:assert/strict';
import { setup, D } from './helpers.mjs';

function fakeBeds24() {
  const calls = [];
  let refreshUses = 0;
  const fetch = async (url, init) => {
    const u = new URL(url), h = init.headers || {};
    calls.push({ method: init.method, path: u.pathname + u.search, body: init.body ? JSON.parse(init.body) : null, headers: h });
    const res = (status, data) => new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json' } });
    if (u.pathname === '/v2/authentication/setup') return h.code === 'GOOD-CODE' ? res(200, { token: 'T1', expiresIn: 86400, refreshToken: 'R1' }) : res(400, { error: 'bad code' });
    if (u.pathname === '/v2/authentication/token') { refreshUses++; return h.refreshToken === 'R1' ? res(200, { token: 'T2', expiresIn: 86400 }) : res(401, {}); }
    if (!['T1', 'T2'].includes(h.token)) return res(401, { error: 'token' });
    if (u.pathname === '/v2/properties') return res(200, { success: true, data: [{ id: 375079, name: 'צימרים שביט', roomTypes: [1, 2, 3, 4, 5, 6, 7].map(n => ({ id: 772085 + n, name: 'יחידה ' + n })).concat({ id: 772793, name: 'כל המתחם' }) }] });
    if (u.pathname === '/v2/bookings' && init.method === 'GET') return res(200, { success: true, count: 0, data: [] });
    return res(200, [{ success: true }]);
  };
  return { fetch, calls, get refreshUses() { return refreshUses; } };
}

test('mock mode: status says nothing is sent', async () => {
  const t = await setup();
  const r = await t.call('GET', '/api/channel/beds24/status');
  assert.equal(r.data.mode, 'mock'); assert.equal(r.data.connected, false);
  t.close();
});

test('read mode without the secret: clear error', async () => {
  const t = await setup({ BEDS24_MODE: 'read' });
  const r = await t.call('GET', '/api/channel/beds24/status');
  assert.equal(r.status, 503); assert.match(r.data.error, /BEDS24_INVITE_CODE/);
  t.close();
});

test('read mode: invite code traded once, rooms checked, key never in the log or state', async () => {
  const f = fakeBeds24();
  const t = await setup({ BEDS24_MODE: 'read', BEDS24_INVITE_CODE: 'GOOD-CODE', BEDS24_FETCH: f.fetch });
  const r = await t.call('GET', '/api/channel/beds24/status');
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.allUnitsFound, true); assert.equal(r.data.writes, false);
  await t.call('GET', '/api/channel/beds24/status');
  assert.equal(f.calls.filter(c => c.path.startsWith('/v2/authentication/setup')).length, 1);
  const st = JSON.stringify(await t.state()) + JSON.stringify(await t.log());
  for (const s of ['GOOD-CODE', 'R1', 'T1']) assert.ok(!st.includes(`"${s}"`), s + ' leaked');
  t.close();
});

test('read mode: saving a price does NOT write to Beds24; pull reads for real', async () => {
  const f = fakeBeds24();
  const t = await setup({ BEDS24_MODE: 'read', BEDS24_INVITE_CODE: 'GOOD-CODE', BEDS24_FETCH: f.fetch });
  const r = await t.call('POST', '/api/channel/full-sync', { days: 2 });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.ok(!f.calls.some(c => c.method === 'POST'), 'no real write');
  const p = await t.call('POST', '/api/channel/pull', {});
  assert.equal(p.status, 200, JSON.stringify(p.data));
  assert.ok(f.calls.some(c => c.method === 'GET' && c.path.startsWith('/v2/bookings?modifiedFrom=')));
  t.close();
});

test('live mode: calendar goes to Beds24 with the real room ids; expired token is refreshed', async () => {
  const f = fakeBeds24();
  const t = await setup({ BEDS24_MODE: 'live', BEDS24_INVITE_CODE: 'GOOD-CODE', BEDS24_FETCH: f.fetch });
  await t.call('GET', '/api/channel/beds24/status');
  await t.DB.prepare("UPDATE beds24_auth SET token_expires = '2000-01-01'").run();
  const r = await t.call('POST', '/api/channel/full-sync', { days: 1 });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const push = f.calls.find(c => c.method === 'POST' && c.path === '/v2/inventory/rooms/calendar');
  assert.ok(push); assert.deepEqual(push.body.map(x => x.roomId).sort(), [772086, 772087, 772088, 772089, 772090, 772091, 772092, 772793], 'seven units and the whole compound');
  assert.equal(push.headers.token, 'T2'); assert.equal(f.refreshUses, 1);
  t.close();
});

test('bad invite code: clear Hebrew error', async () => {
  const f = fakeBeds24();
  const t = await setup({ BEDS24_MODE: 'read', BEDS24_INVITE_CODE: 'USED', BEDS24_FETCH: f.fetch });
  const r = await t.call('GET', '/api/channel/beds24/status');
  assert.equal(r.status, 502); assert.match(r.data.error, /קוד/);
  t.close();
});

test('live mode self-test: writes, reads back, creates and deletes a test booking, restores the day', async () => {
  const cal = {}, books = {};
  let nextId = 900;
  const res = (status, data) => new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json' } });
  const fetch = async (url, init) => {
    const u = new URL(url), q = u.searchParams, h = init.headers || {}, body = init.body ? JSON.parse(init.body) : null;
    if (u.pathname === '/v2/authentication/setup') return res(200, { token: 'T1', expiresIn: 86400, refreshToken: 'R1' });
    if (h.token !== 'T1') return res(401, {});
    if (u.pathname === '/v2/inventory/rooms/calendar' && init.method === 'GET') {
      const d = q.get('startDate'), c = cal[q.get('roomId') + d] || {};
      return res(200, { success: true, data: [{ roomId: +q.get('roomId'), calendar: [Object.assign({ from: d, to: d }, c)] }] });
    }
    if (u.pathname === '/v2/inventory/rooms/calendar') { for (const r of body) for (const c of r.calendar) cal[r.roomId + c.from] = Object.assign(cal[r.roomId + c.from] || {}, c); return res(201, [{ success: true }]); }
    if (u.pathname === '/v2/bookings' && init.method === 'POST' && body[0].id) { Object.assign(books[body[0].id] || {}, body[0]); return res(201, [{ success: true, modified: { id: body[0].id } }]); }
    if (u.pathname === '/v2/bookings' && init.method === 'POST') { const id = ++nextId; books[id] = Object.assign({ id }, body[0]); return res(201, [{ success: true, new: { id } }]); }
    if (u.pathname === '/v2/bookings' && init.method === 'GET') return res(200, { success: true, data: books[q.get('id')] ? [books[q.get('id')]] : [] });
    if (u.pathname === '/v2/bookings' && init.method === 'DELETE') { delete books[q.get('id')]; return res(200, [{ success: true }]); }
    return res(404, {});
  };
  const t = await setup({ BEDS24_MODE: 'live', BEDS24_INVITE_CODE: 'C', BEDS24_FETCH: fetch });
  assert.equal((await t.call('POST', '/api/channel/beds24/selftest', {})).status, 403, 'needs same-origin');
  const r = await t.call('POST', '/api/channel/beds24/selftest', {}, { 'sec-fetch-site': 'same-origin' });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.ok(r.data.ok, JSON.stringify(r.data.steps, null, 1));
  assert.equal(Object.keys(books).length, 0);
  t.close();
});

test('no maximum stay (0) goes to Beds24 as null (removed), never 0 (Beds24 turned 0 into one night)', async () => {
  const t = await setup();
  await t.call('POST', '/api/channel/full-sync', { days: 3 });
  const push = (await t.log()).filter(x => x.url.endsWith('/inventory/rooms/calendar')).flatMap(x => x.request.flatMap(r => r.calendar));
  assert.ok(push.length);
  assert.ok(push.every(c => c.maxStay === null || (c.maxStay >= 1 && c.maxStay <= 364)), JSON.stringify(push.find(c => !(c.maxStay === null || c.maxStay >= 1))));
  assert.ok(push.every(c => !('closedArrival' in c) && ['none', 'noCheckIn', 'noCheckOut', 'noCheckInOrCheckOut'].includes(c.override)));
  t.close();
});

test('real webhook: content is not trusted, the booking is fetched again from Beds24', async () => {
  const books = {};
  const res = (status, data) => new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json' } });
  const fetch = async (url, init) => {
    const u = new URL(url);
    if (u.pathname === '/v2/authentication/setup') return res(200, { token: 'T1', expiresIn: 86400, refreshToken: 'R1' });
    if (u.pathname === '/v2/bookings' && init.method === 'GET') { const b = books[u.searchParams.get('id')]; return res(200, { success: true, data: b ? [b] : [] }); }
    return res(200, [{ success: true }]);
  };
  const t = await setup({ BEDS24_MODE: 'live', BEDS24_INVITE_CODE: 'C', BEDS24_FETCH: fetch });
  const st = await t.state();
  const day = D.add(D.todayIL(), 200);
  let free = null;
  for (let i = 0; i < 60 && !free; i++) { const f = D.add(day, i * 3); if (!st.bookings.some(b => b.unit === 6 && b.status !== 'cancelled' && b.from < D.add(f, 2) && b.to > f)) free = f; }
  books[555] = { id: 555, propertyId: 375079, roomId: 772091, status: 'confirmed', arrival: free, departure: D.add(free, 2), numAdult: 2, firstName: 'Real', lastName: 'Guest' };
  books[556] = { id: 556, propertyId: 1, roomId: 772091, status: 'confirmed', arrival: free, departure: D.add(free, 2), numAdult: 2 };
  // A forged ping with fake dates: we use what Beds24 says, not the ping.
  const r = await t.call('POST', '/api/channel/beds24/webhook', { booking: { id: 555, arrival: '2030-01-01', departure: '2030-01-05', roomId: 772086 } });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  let b = (await t.state()).bookings.find(x => x.beds24Id === '555');
  assert.ok(b); assert.equal(b.unit, 6); assert.equal(b.from, free); assert.equal(b.guest.name, 'Real Guest');
  assert.equal((await t.call('POST', '/api/channel/beds24/webhook', { id: 556 })).data.action, 'ignored');
  assert.equal((await t.call('POST', '/api/channel/beds24/webhook', { id: 999 })).data.action, 'ignored');
  delete books[555];
  await t.call('POST', '/api/channel/beds24/webhook', { id: 555 });
  b = (await t.state()).bookings.find(x => x.beds24Id === '555');
  assert.equal(b.status, 'cancelled');
  t.close();
});
