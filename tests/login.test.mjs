// Site lock: nothing (pages, files, data) without logging in, except the guest payment link
// and the outside-service callbacks. Runs the real local server with a user name and password.
import test from 'node:test';
import assert from 'node:assert/strict';
import { start } from '../server/dev.mjs';
import { gate, makeSession, validSession, renewCookie } from '../server/auth.js';

const ENV = { APP_USER: 'gefen', APP_PASSWORD: 'Correct-Horse-7' };
const get = (u, opt = {}) => fetch(u, Object.assign({ redirect: 'manual' }, opt));
const login = (base, user, password, next = '/') => get(base + '/login', { method: 'POST', body: new URLSearchParams({ user, password, next }) });

test('locked: pages, files and data need a login; payment link stays open', async () => {
  const s = await start({ port: 0, file: ':memory:', env: ENV });
  try {
    for (const p of ['/', '/index.html', '/js/data.js', '/css/app.css']) {
      const r = await get(s.url + p);
      assert.equal(r.status, 303, p);
      assert.match(r.headers.get('location'), /^\/login\?next=/, p);
    }
    for (const [m, p] of [['GET', '/api/state'], ['GET', '/api/bookings'], ['POST', '/api/sync'], ['POST', '/api/import'], ['POST', '/api/channel/full-sync'], ['POST', '/api/reminders/run'], ['GET', '/api/health']]) {
      const r = await get(s.url + p, { method: m, headers: { 'content-type': 'application/json' }, body: m === 'POST' ? '{}' : undefined });
      assert.equal(r.status, 401, `${m} ${p}`);
      const j = await r.json();
      assert.equal(j.login, true);
      assert.ok(!('state' in j) && !('empty' in j), 'no data leaks');
    }
    const page = await get(s.url + '/login');
    assert.equal(page.status, 200);
    assert.match(await page.text(), /כניסה ליומן/);
    // The guest payment link is reachable (unknown token -> friendly 404 page, not the login).
    const pay = await get(s.url + '/pay/abc123');
    assert.equal(pay.status, 404);
    assert.match(await pay.text(), /הלינק לא נמצא/);
    // Payment provider callback is not blocked by the lock (it has its own secret).
    const cb = await get(s.url + '/api/pay/callback/zcredit', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
    assert.equal(cb.status, 403);
  } finally { await s.close(); }
});

test('wrong password refused, right one lets in, logout locks again', async () => {
  const s = await start({ port: 0, file: ':memory:', env: ENV });
  try {
    let r = await login(s.url, 'gefen', 'wrong');
    assert.equal(r.status, 401);
    assert.match(await r.text(), /לא נכונים/);
    assert.equal(r.headers.get('set-cookie'), null);
    r = await login(s.url, 'someone', ENV.APP_PASSWORD);
    assert.equal(r.status, 401, 'user name must match too');
    r = await login(s.url, 'gefen', ENV.APP_PASSWORD, '/#board');
    assert.equal(r.status, 303);
    assert.equal(r.headers.get('location'), '/#board');
    const ck = r.headers.get('set-cookie');
    assert.match(ck, /HttpOnly/); assert.match(ck, /SameSite=Lax/);
    const cookie = ck.split(';')[0];
    r = await get(s.url + '/', { headers: { cookie } });
    assert.equal(r.status, 200);
    r = await get(s.url + '/api/health', { headers: { cookie } });
    assert.equal((await r.json()).app, 'shavit-calendar');
    r = await get(s.url + '/api/state', { headers: { cookie } });
    assert.equal(r.status, 200);
    // Forged or tampered cookies do not work.
    for (const bad of ['shavit_session=9999999999999.abc', cookie.replace(/.$/, c => (c === 'A' ? 'B' : 'A'))]) {
      assert.equal((await get(s.url + '/api/state', { headers: { cookie: bad } })).status, 401);
    }
    r = await get(s.url + '/logout', { headers: { cookie } });
    assert.equal(r.status, 303);
    assert.match(r.headers.get('set-cookie'), /Max-Age=0/);
    // Never redirects to another site after login.
    r = await login(s.url, 'gefen', ENV.APP_PASSWORD, '//evil.example/');
    assert.equal(r.headers.get('location'), '/');
  } finally { await s.close(); }
});

test('too many wrong passwords from one address: waits', async () => {
  const s = await start({ port: 0, file: ':memory:', env: ENV });
  try {
    for (let i = 0; i < 8; i++) assert.equal((await login(s.url, 'gefen', 'x' + i)).status, 401);
    const r = await login(s.url, 'gefen', ENV.APP_PASSWORD);
    assert.equal(r.status, 429, 'even the right password waits after 8 misses');
    assert.match(await r.text(), /רבע שעה/);
  } finally { await s.close(); }
});

test('no user name/password set on the server: closed, never open', async () => {
  const env = {};
  for (const p of ['/', '/login']) {
    const r = await gate(new Request('https://x.test' + p), env);
    assert.ok(r && r.status === 503, p);
  }
  const r = await gate(new Request('https://x.test/api/state'), env);
  assert.equal(r.status, 401);
  assert.equal(await validSession(env, 'anything'), false);
});

test('changing the password logs every device out; expired session refused', async () => {
  const old = await makeSession(ENV);
  assert.ok(await validSession(ENV, old));
  assert.equal(await validSession({ APP_USER: 'gefen', APP_PASSWORD: 'New-Pass-9' }, old), false);
  const expired = await makeSession(ENV, Date.now() - 366 * 864e5);
  assert.equal(await validSession(ENV, expired), false);
  // A login is remembered for a year.
  assert.ok(await validSession(ENV, await makeSession(ENV, Date.now() - 300 * 864e5)));
});

test('remembered device: a page visit after the first month renews the year', async () => {
  const req = (path, cookie) => new Request('https://x.test' + path, { headers: cookie ? { cookie: `shavit_session=${cookie}` } : {} });
  const fresh = await makeSession(ENV), month = await makeSession(ENV, Date.now() - 40 * 864e5);
  assert.equal(await renewCookie(req('/', fresh), ENV), null, 'new cookie: nothing to do');
  const c = await renewCookie(req('/', month), ENV);
  assert.match(c, /^shavit_session=.+; Max-Age=31536000; Secure$/);
  assert.equal(await renewCookie(req('/api/state', month), ENV), null, 'only page loads');
  assert.equal(await renewCookie(req('/', 'bad.sig'), ENV), null, 'never for a bad cookie');
  // The home-screen icon files open without login (they hold no data).
  for (const p of ['/manifest.webmanifest', '/sw.js', '/icons/icon-192.png']) assert.equal(await gate(new Request('https://x.test' + p), ENV), null, p);
  assert.equal((await gate(new Request('https://x.test/icons/../js/data.js'), ENV)).status, 303);
  // The 5-minute alerts timer gets in with the timer secret only.
  const env = Object.assign({ CRON_SECRET: 'cron-1' }, ENV);
  assert.equal(await gate(new Request('https://x.test/api/tasks/notify', { method: 'POST', headers: { 'x-shavit-secret': 'cron-1' } }), env), null);
  assert.equal((await gate(new Request('https://x.test/api/tasks/notify', { method: 'POST' }), env)).status, 401);
});

test('hourly reminders timer gets in with its own secret only', async () => {
  const env = Object.assign({ CRON_SECRET: 'cron-1' }, ENV);
  assert.equal(await gate(new Request('https://x.test/api/reminders/run', { method: 'POST', headers: { 'x-shavit-secret': 'cron-1' } }), env), null);
  assert.equal((await gate(new Request('https://x.test/api/reminders/run', { method: 'POST', headers: { 'x-shavit-secret': 'nope' } }), env)).status, 401);
});
