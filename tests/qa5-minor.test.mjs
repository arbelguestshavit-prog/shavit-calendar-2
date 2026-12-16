/* QA round 4, the medium and small findings: the open Beds24 notification address is limited,
   the timer Worker can run the Beds24 upkeep with no screen open (and cheaply), a reminder that
   reached no phone says so, and agents may use every sales channel. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { setup, freeSlot, newBooking, D } from './helpers.mjs';
import { upkeep } from '../server/app.js';

function fakeBeds24(bookings = []) {
  const calls = [];
  const fetch = async (url, init) => {
    const u = new URL(url);
    const res = (status, data) => new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json' } });
    if (u.pathname === '/v2/authentication/setup') return res(200, { token: 'T1', expiresIn: 86400, refreshToken: 'R1' });
    if (u.pathname === '/v2/authentication/token') return res(200, { token: 'T1', expiresIn: 86400 });
    calls.push({ method: init.method, path: u.pathname + u.search });
    if (u.pathname === '/v2/bookings' && init.method === 'GET') { const id = u.searchParams.get('id'); return res(200, { success: true, data: id ? bookings.filter(b => String(b.id) === id) : bookings }); }
    return res(200, [{ success: true }]);
  };
  return { fetch, calls, bookings };
}
const live = f => ({ BEDS24_MODE: 'live', BEDS24_INVITE_CODE: 'X', BEDS24_FETCH: f.fetch });
const agePull = async DB => {
  const r = await DB.prepare("SELECT value FROM settings WHERE key = 'beds24Outbox'").first();
  const box = JSON.parse(r.value); box.pullAt = new Date(Date.now() - 30 * 60000).toISOString(); box.rolled = D.todayIL();
  await DB.prepare("UPDATE settings SET value = ? WHERE key = 'beds24Outbox'").bind(JSON.stringify(box)).run();
};
// Counts how many times the whole calendar was read (the guests table is read only by loadState).
function countLoads(DB) {
  const c = { n: 0 }, prepare = DB.prepare.bind(DB);
  return { c, db: { prepare: sql => { if (/FROM guests/.test(sql)) c.n++; return prepare(sql); }, batch: l => DB.batch(l) } };
}

test('Beds24 notification address: at most 20 calls a minute, the rest get 429 and cost nothing', async () => {
  const f = fakeBeds24();
  const t = await setup(live(f));
  for (let i = 0; i < 20; i++) assert.equal((await t.call('POST', '/api/channel/beds24/webhook', { id: 1000 + i })).status, 200);
  const calls = f.calls.length;
  for (let i = 0; i < 5; i++) assert.equal((await t.call('POST', '/api/channel/beds24/webhook', { id: 2000 + i })).status, 429);
  assert.equal(f.calls.length, calls, 'no Beds24 call for a refused notification');
  // A new minute opens the door again.
  await t.DB.prepare("UPDATE settings SET value = ? WHERE key = 'hookRate'").bind(JSON.stringify({ m: 1, n: 99 })).run();
  assert.equal((await t.call('POST', '/api/channel/beds24/webhook', { id: 3000 })).status, 200);
  t.close();
});

test('timer: upkeep with no screen open brings a missed booking, using the stored Beds24 key', async () => {
  const t0 = await setup(); const from = freeSlot(await t0.state(), 5, 2, 30); t0.close();
  const f = fakeBeds24([]);
  const t = await setup(live(f));
  assert.equal((await t.call('POST', '/api/channel/pull', {})).status, 200); // the site connects once: the key is now stored
  assert.equal((await t.call('GET', '/api/health')).data.channel.timer, false);
  f.bookings.push({ id: 880022, propertyId: 375079, roomId: 772090, arrival: from, departure: D.add(from, 2), numAdult: 2, numChild: 0, status: 'confirmed', firstName: 'Night', lastName: 'Guest', price: 2000 });
  const timerEnv = { DB: t.DB, INTEGRATIONS: 'mock', BEDS24_MODE: 'live', BEDS24_STORED_KEY: '1', BEDS24_FETCH: f.fetch }; // no invite code
  const rev0 = +(await t.DB.prepare("SELECT value FROM settings WHERE key = 'rev'").first()).value;
  await agePull(t.DB); // (not through /api/state: that would start the same upkeep in the background)
  await upkeep(t.DB, timerEnv, 'https://shavit.test', { timer: true });
  const got = (await t.call('GET', '/api/state')).data;
  assert.equal(got.state.bookings.filter(x => x.beds24Id === '880022').length, 1);
  assert.ok(got.rev > rev0, 'open screens are told about the new booking');
  assert.equal(got.channel.timer, true);
  assert.equal(got.channel.pullError, '');

  // The next pulls get the same answer from Beds24: the calendar is not read at all.
  await agePull(t.DB);
  const k = countLoads(t.DB), before = f.calls.length;
  await upkeep(k.db, timerEnv, 'https://shavit.test', { timer: true });
  assert.equal(f.calls.length, before + 1, 'Beds24 was asked once');
  assert.equal(k.c.n, 0, 'the whole calendar was not read');
  // Beds24 changes the booking: now it is read and updated.
  f.bookings[0].departure = D.add(from, 3);
  await agePull(t.DB);
  await upkeep(k.db, timerEnv, 'https://shavit.test', { timer: true });
  assert.ok(k.c.n >= 1);
  assert.equal((await t.state()).bookings.find(x => x.beds24Id === '880022').to, D.add(from, 3));
  t.close();
});

test('timer without a stored key: nothing breaks, the problem is shown', async () => {
  const f = fakeBeds24([]);
  const t = await setup({ BEDS24_MODE: 'live', BEDS24_FETCH: f.fetch }); // the site never connected
  await upkeep(t.DB, { DB: t.DB, INTEGRATIONS: 'mock', BEDS24_MODE: 'live', BEDS24_STORED_KEY: '1', BEDS24_FETCH: f.fetch }, 'https://shavit.test', { timer: true });
  assert.equal(f.calls.length, 0);
  const box = JSON.parse((await t.DB.prepare("SELECT value FROM settings WHERE key = 'beds24Outbox'").first()).value);
  assert.match(box.pullError, /מפתח חיבור/);
  t.close();
});

test('a reminder that reached no phone is marked "not sent to a phone", not "sent"', async () => {
  const t = await setup({ CRON_SECRET: 'cron-1' });
  const from = freeSlot(await t.state(), 6, 2, 20);
  const b = newBooking({ from, to: D.add(from, 2), tasks: [{ id: 'tk1', text: 'בלונים', date: from, time: '12:00', done: false }] });
  await t.call('POST', '/api/sync', { bookings: { [b.id]: b } });
  const r = await t.call('POST', `/api/tasks/notify?now=${from} 12:00`, {}, { 'x-shavit-secret': 'cron-1' });
  assert.equal(r.data.due, 1); assert.equal(r.data.sent, 0);
  let task = (await t.state()).bookings.find(x => x.id === b.id).tasks[0];
  assert.ok(task.notifiedAt); assert.equal(task.missed, true);
  // The screen saves the booking without the server's marks: they are kept. A new time clears them.
  await t.call('POST', '/api/sync', { bookings: { [b.id]: Object.assign({}, b, { notes: 'x' }) } });
  task = (await t.state()).bookings.find(x => x.id === b.id).tasks[0];
  assert.equal(task.missed, true);
  await t.call('POST', '/api/sync', { bookings: { [b.id]: Object.assign({}, b, { tasks: [Object.assign({}, b.tasks[0], { time: '13:00', notifiedAt: task.notifiedAt, missed: true })] }) } });
  task = (await t.state()).bookings.find(x => x.id === b.id).tasks[0];
  assert.equal(task.notifiedAt, undefined); assert.equal(task.missed, undefined);
  t.close();
});

test('agents may use every sales channel the screens know', async () => {
  const t = await setup();
  const key = (await t.call('POST', '/api/agent-keys', { name: 'בוט', scopes: ['read', 'book', 'edit'] })).data.secret;
  const h = { authorization: `Bearer ${key}` };
  const info = (await t.call('GET', '/api/agent/v1', null, h)).data;
  assert.deepEqual(Object.keys(info.salesChannels).sort(), ['booking', 'bot', 'facebook', 'friend', 'phone', 'returning']);
  const f = freeSlot(await t.state(), 6, 2, 40);
  const made = await t.call('POST', '/api/agent/v1/bookings', { unit: 6, from: f, to: D.add(f, 2), adults: 2, salesChannel: 'returning', guest: { name: 'חוזר בדיקה', phone: '0501231234' } }, h);
  assert.equal(made.status, 201, JSON.stringify(made.data));
  assert.equal((await t.state()).bookings.find(x => x.guest.name === 'חוזר בדיקה').source, 'returning');
  const bad = await t.call('POST', '/api/agent/v1/bookings', { unit: 6, from: D.add(f, 5), to: D.add(f, 6), adults: 2, salesChannel: 'tiktok', guest: { name: 'א ב', phone: '0501231235' } }, h);
  assert.equal(bad.status, 400);
  t.close();
});
