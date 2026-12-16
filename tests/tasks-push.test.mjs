// The manager's own reminders on a booking and the phone alerts (Web Push) at the set time.
import test from 'node:test';
import assert from 'node:assert/strict';
import { setup, newBooking, freeSlot, Core, D } from './helpers.mjs';
import { encrypt, unb64u, b64u } from '../server/push.js';

// A pretend phone: its own keys, like a browser makes them.
async function phone(endpoint) {
  const pair = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const auth = crypto.getRandomValues(new Uint8Array(16));
  const pub = new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey));
  return { pair, sub: { endpoint, keys: { p256dh: b64u(pub), auth: b64u(auth) } } };
}
// What the phone does on arrival: RFC 8291 decryption.
async function decrypt(ph, body) {
  body = new Uint8Array(body);
  const salt = body.slice(0, 16), idlen = body[20], asPublic = body.slice(21, 21 + idlen), data = body.slice(21 + idlen);
  const uaPublic = unb64u(ph.sub.keys.p256dh), auth = unb64u(ph.sub.keys.auth);
  const asKey = await crypto.subtle.importKey('raw', asPublic, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: asKey }, ph.pair.privateKey, 256));
  const e = new TextEncoder();
  const hk = async (s, ikm, info, n) => new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt: s, info }, await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']), n * 8));
  const ikm = await hk(auth, shared, new Uint8Array([...e.encode('WebPush: info\0'), ...uaPublic, ...asPublic]), 32);
  const cek = await hk(salt, ikm, e.encode('Content-Encoding: aes128gcm\0'), 16), nonce = await hk(salt, ikm, e.encode('Content-Encoding: nonce\0'), 12);
  const plain = new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: nonce }, await crypto.subtle.importKey('raw', cek, 'AES-GCM', false, ['decrypt']), data));
  assert.equal(plain.at(-1), 2, 'last-record marker');
  return JSON.parse(new TextDecoder().decode(plain.slice(0, -1)));
}

test('encryption: the phone can open the message (RFC 8291)', async () => {
  const ph = await phone('https://push.example/abc');
  const body = await encrypt(ph.sub, JSON.stringify({ title: 'בלונים' }));
  assert.equal(new DataView(body.buffer).getUint32(16), 4096);
  assert.deepEqual(await decrypt(ph, body), { title: 'בלונים' });
});

test('core: open reminders, alert times, keeping "already sent" across saves', () => {
  const b = { status: 'confirmed', tasks: [
    { id: 'a', text: 'בלונים', date: '2026-12-20', time: '12:00' },
    { id: 'b', text: 'אשראי', date: '2026-12-18', time: '' },
    { id: 'c', text: 'בוצע', date: '2026-12-17', time: '', done: true },
  ] };
  assert.deepEqual(Core.tasks.open([b]).map(x => x.at), ['2026-12-18 08:00', '2026-12-20 12:00']);
  assert.equal(Core.tasks.next([b]), '2026-12-18 08:00');
  assert.deepEqual(Core.tasks.toNotify([b], '2026-12-18 08:00').map(x => x.t.id), ['b']);
  assert.deepEqual(Core.tasks.open([Object.assign({}, b, { status: 'cancelled' })]), [], 'a cancelled booking has no reminders');
  const server = [{ id: 'a', text: 'בלונים', date: '2026-12-20', time: '12:00', notifiedAt: 'X' }];
  assert.equal(Core.tasks.merge(server, [{ id: 'a', text: 'בלונים!', date: '2026-12-20', time: '12:00' }])[0].notifiedAt, 'X', 'old screen copy does not resend');
  assert.equal(Core.tasks.merge(server, [{ id: 'a', text: 'בלונים', date: '2026-12-21', time: '12:00' }])[0].notifiedAt, undefined, 'new time: alert again');
  assert.match(D.nowIL(), /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/);
});

test('server: reminders are saved, phones subscribe, alerts go out once at the right time', async () => {
  const sent = [];
  const t = await setup({ CRON_SECRET: 'cron-1', PUSH_FETCH: async (url, opt) => { sent.push({ url, opt }); return new Response('', { status: url.includes('gone') ? 410 : 201 }); } });
  try {
    const ph = await phone('https://fcm.googleapis.com/fcm/send/xyz'), old = await phone('https://web.push.apple.com/gone');
    const key = await t.call('GET', '/api/push/key');
    assert.equal(unb64u(key.data.publicKey).length, 65);
    assert.equal((await t.call('GET', '/api/push/key')).data.publicKey, key.data.publicKey, 'same key every time');
    assert.equal((await t.call('POST', '/api/push/subscribe', { subscription: ph.sub, device: 'אייפון' })).status, 200);
    await t.call('POST', '/api/push/subscribe', { subscription: old.sub, device: 'ישן' });
    assert.equal((await t.call('POST', '/api/push/subscribe', { subscription: { endpoint: 'http://x' } })).status, 400);
    const st0 = await t.state();
    assert.ok(!('pushKeys' in st0.settings) && !JSON.stringify(st0).includes('privateJwk'), 'keys never go to the screens');

    const from = freeSlot(st0, 6, 2, 20);
    const b = newBooking({ from, to: D.add(from, 2), tasks: [{ id: 'tk1', text: 'בלונים', date: from, time: '12:00', done: false }] });
    assert.equal((await t.call('POST', '/api/sync', { bookings: { [b.id]: b } })).status, 200);
    const nextRow = await t.DB.prepare("SELECT value FROM settings WHERE key = 'taskNext'").first();
    assert.ok(JSON.parse(nextRow.value) <= `${from} 12:00`);

    const H = { 'x-shavit-secret': 'cron-1' };
    // Before the time: nothing for this booking.
    let r = await t.call('POST', `/api/tasks/notify?force=1&now=${from} 11:59`, {}, H);
    const before = sent.filter(x => x.url.includes('fcm')).length;
    assert.equal((await t.state()).bookings.find(x => x.id === b.id).tasks[0].notifiedAt, undefined);
    // At the time: one alert to each phone; the removed phone is dropped.
    r = await t.call('POST', `/api/tasks/notify?now=${from} 12:00`, {}, H);
    assert.equal(r.status, 200);
    const mine = sent.filter(x => x.url.includes('fcm')).slice(before);
    assert.ok(mine.length >= 1);
    const msg = await decrypt(ph, mine.at(-1).opt.body);
    assert.ok(msg.title.includes('בלונים') || msg.body.includes('בלונים'));
    assert.match(mine.at(-1).opt.headers.authorization, /^vapid t=[\w-]+\.[\w-]+\.[\w-]+, k=[\w-]+$/);
    assert.equal(mine.at(-1).opt.headers['content-encoding'], 'aes128gcm');
    const after = (await t.state()).bookings.find(x => x.id === b.id);
    assert.ok(after.tasks[0].notifiedAt, 'marked as sent');
    assert.equal((await t.call('GET', '/api/push/key')).data.phones.length, 1, 'the phone that is gone was removed');
    // Again: not sent twice, even when the screen saves its older copy.
    const n = sent.length;
    await t.call('POST', '/api/sync', { bookings: { [b.id]: Object.assign({}, b, { notes: 'שינוי' }) } });
    r = await t.call('POST', `/api/tasks/notify?force=1&now=${from} 12:30`, {}, H);
    assert.equal(sent.length, n);
    // Without the timer secret (and not from the site itself): refused.
    assert.equal((await t.call('POST', '/api/tasks/notify', {})).status, 403);
    // A test alert from the screen.
    assert.equal((await t.call('POST', '/api/push/test', {})).data.sent, 1);
  } finally { t.close(); }
});
