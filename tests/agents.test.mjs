// Bots and agents: own key per agent, permissions, action log, REST and MCP doors,
// and the site login lock letting agents in only with a key.
import test from 'node:test';
import assert from 'node:assert/strict';
import { setup, freeSlot, D } from './helpers.mjs';
import { start } from '../server/dev.mjs';

const bearer = k => ({ authorization: `Bearer ${k}` });
async function withKey(t, scopes = ['read', 'book', 'edit', 'cancel'], name = 'בוט בדיקה') {
  const r = await t.call('POST', '/api/agent-keys', { name, scopes });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.match(r.data.secret, /^shv_[0-9a-f]{40}$/);
  return r.data;
}

test('keys: made once, only a fingerprint kept, revoked keys stop working', async () => {
  const t = await setup();
  try {
    const { secret, key } = await withKey(t, ['read']);
    const row = await t.DB.prepare('SELECT * FROM agent_keys WHERE id = ?').bind(key.id).first();
    assert.notEqual(row.hash, secret);
    assert.ok(!JSON.stringify(row).includes(secret.slice(4)), 'key itself is not stored');
    const list = await t.call('GET', '/api/agent-keys');
    assert.ok(!JSON.stringify(list.data).includes(secret.slice(4)), 'list never shows the key');
    assert.equal((await t.call('GET', '/api/agent/v1', null, bearer(secret))).status, 200);
    assert.equal((await t.call('GET', '/api/agent/v1')).status, 401);
    assert.equal((await t.call('GET', '/api/agent/v1', null, bearer('shv_' + '0'.repeat(40)))).status, 401);
    assert.equal((await t.call('POST', `/api/agent-keys/${key.id}/revoke`, {})).status, 200);
    assert.equal((await t.call('GET', '/api/agent/v1', null, bearer(secret))).status, 401);
    assert.equal((await t.call('POST', '/api/agent-keys', { name: '', scopes: ['read'] })).status, 400);
    assert.equal((await t.call('POST', '/api/agent-keys', { name: 'x', scopes: ['admin'] })).status, 400);
  } finally { t.close(); }
});

test('read: info, availability, calendar, bookings, guest', async () => {
  const t = await setup();
  try {
    const { secret } = await withKey(t, ['read']);
    const h = bearer(secret);
    const info = await t.call('GET', '/api/agent/v1', null, h);
    assert.equal(info.data.units.length, 7);
    assert.deepEqual(info.data.actions.map(a => a.name).sort(), ['check_availability', 'find_guest', 'get_booking', 'get_calendar', 'get_info', 'list_bookings']);
    const st = await t.state();
    const f = freeSlot(st, 6, 2);
    const av = await t.call('GET', `/api/agent/v1/availability?from=${f}&to=${D.add(f, 2)}&adults=2`, null, h);
    const u6 = av.data.units.find(u => u.unit === 6);
    assert.equal(u6.available, true);
    assert.ok(u6.totalPrice > 0);
    const big = await t.call('GET', `/api/agent/v1/availability?from=${f}&to=${D.add(f, 2)}&adults=5`, null, h);
    assert.equal(big.data.units.find(u => u.unit === 6).available, false, 'unit 6 fits only 2');
    const cal = await t.call('GET', '/api/agent/v1/calendar', null, h);
    assert.equal(cal.data.days.length, 14);
    assert.equal(cal.data.days[0].units.length, 7);
    const list = await t.call('GET', '/api/agent/v1/bookings', null, h);
    assert.ok(list.data.count > 0);
    const one = list.data.bookings[0];
    assert.ok(one.number && one.money && 'payLink' in one);
    assert.ok(!('card' in one) && !('payments' in one), 'no card or payment details');
    const byNum = await t.call('GET', `/api/agent/v1/bookings/${one.number}`, null, h);
    assert.equal(byNum.data.id, one.id);
    const g = await t.call('GET', `/api/agent/v1/guests?phone=${encodeURIComponent(one.guest.phone)}`, null, h);
    assert.ok(g.data.guests.length >= 1);
    // Read-only key cannot book.
    const no = await t.call('POST', '/api/agent/v1/bookings', { unit: 6, from: f, to: D.add(f, 2), guest: { name: 'א ב', phone: '0501231234' } }, h);
    assert.equal(no.status, 403);
    const api = await t.call('GET', '/api/agent/v1/openapi.json', null, h);
    assert.equal(api.data.openapi, '3.1.0');
    assert.ok(api.data.paths['/api/agent/v1/bookings'].post);
  } finally { t.close(); }
});

test('book, change channel and status, cancel; rules and taken units refused; all logged', async () => {
  const t = await setup();
  try {
    const { secret } = await withKey(t, ['read', 'book', 'edit', 'cancel'], 'בוט וואטסאפ');
    const h = bearer(secret);
    const st = await t.state();
    const f = freeSlot(st, 7, 2, 20);
    const made = await t.call('POST', '/api/agent/v1/bookings', { unit: 7, from: f, to: D.add(f, 2), adults: 2, guest: { name: 'רינה בדיקה', phone: '052-7770001' }, breakfast: true, origin: 'וואטסאפ' }, h);
    assert.equal(made.status, 201, JSON.stringify(made.data));
    assert.equal(made.data.status, 'pending');
    assert.equal(made.data.salesChannel, 'bot');
    assert.deepEqual(made.data.addons, ['ארוחת בוקר']);
    assert.ok(made.data.number > 1000);
    assert.match(made.data.payLink, /\/pay\/\w+\?k=deposit$/);
    // The booking is in the calendar, with a guest card, and the channel got the nights.
    const st2 = await t.state();
    const b = st2.bookings.find(x => x.id === made.data.id);
    assert.ok(b && b.guestId && st2.guests.some(g => g.id === b.guestId));
    assert.match(b.log[0].text, /בוט וואטסאפ/);
    // Same unit, same nights: refused.
    const twice = await t.call('POST', '/api/agent/v1/bookings', { unit: 7, from: f, to: D.add(f, 1), guest: { name: 'מישהו אחר', phone: '052-7770002' } }, h);
    assert.equal(twice.status, 409);
    // A day rule (min nights) is refused for agents.
    const f2 = freeSlot(st2, 6, 3, 40);
    await t.call('POST', '/api/sync', { rules: { [`6|${f2}`]: { minNights: 3 } } });
    const ruled = await t.call('POST', '/api/agent/v1/bookings', { unit: 6, from: f2, to: D.add(f2, 1), guest: { name: 'כלל בדיקה', phone: '052-7770003' } }, h);
    assert.equal(ruled.status, 409);
    assert.match(ruled.data.error, /מינימום 3 לילות/);
    // Blacklisted guest: refused.
    const g = st2.guests.find(x => x.id === b.guestId);
    await t.call('POST', '/api/sync', { guests: { [g.id]: Object.assign({}, g, { blacklist: true }) } });
    const bl = await t.call('POST', '/api/agent/v1/bookings', { unit: 6, from: D.add(f2, 10), to: D.add(f2, 11), guest: { name: 'רינה', phone: '0527770001' } }, h);
    assert.equal(bl.status, 403);
    // Change status and sales channel (by number, with PATCH).
    const ch = await t.call('PATCH', `/api/agent/v1/bookings/${made.data.number}`, { status: 'confirmed', salesChannel: 'phone', origin: 'גוגל' }, h);
    assert.equal(ch.status, 200, JSON.stringify(ch.data));
    assert.equal(ch.data.status, 'confirmed');
    assert.equal(ch.data.salesChannel, 'phone');
    assert.deepEqual(ch.data.changed, ['סטטוס', 'ערוץ מכירה', 'מקור']);
    // Cancel.
    const c = await t.call('POST', `/api/agent/v1/bookings/${made.data.number}/cancel`, { reason: 'האורח ביקש' }, h);
    assert.equal(c.data.status, 'cancelled');
    const after = (await t.state()).bookings.find(x => x.id === made.data.id);
    assert.equal(after.status, 'cancelled', 'kept, not deleted');
    assert.match(after.log.at(-1).text, /האורח ביקש/);
    // Booking.com bookings cannot be moved or cancelled by an agent.
    const bdc = st2.bookings.find(x => x.source === 'booking' && x.extRef && x.status !== 'cancelled');
    assert.equal((await t.call('POST', `/api/agent/v1/bookings/${bdc.id}/cancel`, {}, h)).status, 403);
    assert.equal((await t.call('PATCH', `/api/agent/v1/bookings/${bdc.id}`, { unit: 3 }, h)).status, 403);
    // Action log.
    const log = (await t.call('GET', '/api/agent-keys')).data.log;
    const actions = log.map(x => `${x.action}:${x.ok ? 'ok' : 'no'}`);
    for (const a of ['create_booking:ok', 'create_booking:no', 'update_booking:ok', 'cancel_booking:ok', 'cancel_booking:no']) assert.ok(actions.includes(a), a);
    assert.ok(log.every(x => x.keyName === 'בוט וואטסאפ'));
  } finally { t.close(); }
});

test('MCP: initialize, tools by permission, call a tool', async () => {
  const t = await setup();
  try {
    const { secret } = await withKey(t, ['read', 'book']);
    const h = Object.assign(bearer(secret), { accept: 'application/json, text/event-stream' });
    const init = await t.call('POST', '/api/mcp', { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } } }, h);
    assert.equal(init.data.result.protocolVersion, '2025-06-18');
    assert.equal(init.data.result.serverInfo.name, 'shavit-calendar');
    const note = await t.call('POST', '/api/mcp', { jsonrpc: '2.0', method: 'notifications/initialized' }, h);
    assert.equal(note.status, 202);
    const tools = await t.call('POST', '/api/mcp', { jsonrpc: '2.0', id: 2, method: 'tools/list' }, h);
    const names = tools.data.result.tools.map(x => x.name);
    assert.ok(names.includes('create_booking') && names.includes('check_availability'));
    assert.ok(!names.includes('cancel_booking') && !names.includes('update_booking'), 'only what the key may do');
    const st = await t.state();
    const f = freeSlot(st, 6, 2, 30);
    const call = await t.call('POST', '/api/mcp', { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'check_availability', arguments: { from: f, to: D.add(f, 2) } } }, h);
    assert.equal(call.data.result.isError, false);
    assert.equal(call.data.result.structuredContent.units.find(u => u.unit === 6).available, true);
    const bad = await t.call('POST', '/api/mcp', { jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'cancel_booking', arguments: { booking: '1001' } } }, h);
    assert.equal(bad.data.result.isError, true);
    // Key in the address, for apps that cannot send a header.
    const viaPath = await t.call('POST', `/api/mcp/${secret}`, { jsonrpc: '2.0', id: 5, method: 'ping' });
    assert.deepEqual(viaPath.data.result, {});
    assert.equal((await t.call('POST', '/api/mcp', { jsonrpc: '2.0', id: 6, method: 'ping' })).status, 401);
    assert.equal((await t.call('GET', '/api/mcp', null, h)).status, 405);
  } finally { t.close(); }
});

test('site lock: agents get in with a key only, and never reach the manager screens', async () => {
  const s = await start({ port: 0, file: ':memory:', env: { APP_USER: 'gefen', APP_PASSWORD: 'Correct-Horse-7' } });
  try {
    // Make a key as the logged-in manager.
    const login = await fetch(s.url + '/login', { method: 'POST', body: new URLSearchParams({ user: 'gefen', password: 'Correct-Horse-7', next: '/' }), redirect: 'manual' });
    const cookie = login.headers.get('set-cookie').split(';')[0];
    const mk = await fetch(s.url + '/api/agent-keys', { method: 'POST', headers: { cookie, 'content-type': 'application/json' }, body: JSON.stringify({ name: 'Claude', scopes: ['read'] }) });
    const { secret } = await mk.json();
    assert.match(secret, /^shv_/);
    // Without a key: refused by the agent check (not a login page).
    const no = await fetch(s.url + '/api/agent/v1');
    assert.equal(no.status, 401);
    // With the key: in.
    const ok = await fetch(s.url + '/api/agent/v1', { headers: bearer(secret) });
    assert.equal(ok.status, 200);
    // The key does not open the rest of the site or the key screen.
    for (const p of ['/api/state', '/api/agent-keys', '/']) {
      const r = await fetch(s.url + p, { headers: bearer(secret), redirect: 'manual' });
      assert.ok([401, 303].includes(r.status), p);
    }
    const mkByAgent = await fetch(s.url + '/api/agent-keys', { method: 'POST', headers: Object.assign({ 'content-type': 'application/json' }, bearer(secret)), body: JSON.stringify({ name: 'x', scopes: ['cancel'] }) });
    assert.equal(mkByAgent.status, 401);
  } finally { await s.close(); }
});
