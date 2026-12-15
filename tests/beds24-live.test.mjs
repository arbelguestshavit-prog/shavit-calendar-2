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
    if (u.pathname === '/v2/properties') return res(200, { success: true, data: [{ id: 375079, name: 'צימרים שביט', roomTypes: [1, 2, 3, 4, 5, 6, 7].map(n => ({ id: 772085 + n, name: 'יחידה ' + n })) }] });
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
  assert.ok(push); assert.deepEqual(push.body.map(x => x.roomId).sort(), [772086, 772087, 772088, 772089, 772090, 772091, 772092]);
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
