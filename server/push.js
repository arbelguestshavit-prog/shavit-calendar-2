/* Phone alerts (Web Push) for the manager's own reminders.
   Works with the calendar saved as an icon on the home screen (iPhone 16.4+ and Android),
   and with Chrome/Edge/Firefox on a computer. No app store and no outside account:
   the browser makers' push services (Apple, Google, Mozilla) deliver the alert.

   Keys: one key pair (VAPID) is made the first time and kept in the settings table
   (key "pushKeys"). The phones that turned alerts on are kept under "pushSubs".
   Neither is ever sent to the screens with the rest of the data (loadState skips them).

   Encryption follows RFC 8291 (aes128gcm) and RFC 8292 (VAPID), with WebCrypto only,
   so the same code runs in Cloudflare and in Node (tests). */

const enc = new TextEncoder();
export const b64u = buf => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
export const unb64u = s => Uint8Array.from(atob(String(s).replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((String(s).length + 3) % 4)), c => c.charCodeAt(0));
const cat = (...parts) => { const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0)); let i = 0; for (const p of parts) { out.set(p, i); i += p.length; } return out; };

async function getSetting(db, key) {
  const r = await db.prepare('SELECT value FROM settings WHERE key = ?').bind(key).first();
  try { return r ? JSON.parse(r.value) : null; } catch (e) { return null; }
}
const putSetting = (db, key, value) => db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').bind(key, JSON.stringify(value)).run();

/* ---- keys ---- */
export async function vapidKeys(db) {
  let k = await getSetting(db, 'pushKeys');
  if (!k || !k.privateJwk || !k.publicKey) {
    const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
    k = { privateJwk: await crypto.subtle.exportKey('jwk', pair.privateKey), publicKey: b64u(await crypto.subtle.exportKey('raw', pair.publicKey)), made: new Date().toISOString() };
    await putSetting(db, 'pushKeys', k);
  }
  return k;
}

/* ---- the phones that asked for alerts ---- */
export async function subscriptions(db) { return (await getSetting(db, 'pushSubs')) || []; }
export async function addSubscription(db, sub, device) {
  if (!sub || typeof sub.endpoint !== 'string' || !/^https:\/\//.test(sub.endpoint) || !sub.keys || !sub.keys.p256dh || !sub.keys.auth) throw new Error('פרטי ההתראות מהמכשיר לא תקינים');
  if (unb64u(sub.keys.p256dh).length !== 65 || unb64u(sub.keys.auth).length < 16) throw new Error('מפתח ההתראות מהמכשיר לא תקין');
  const list = (await subscriptions(db)).filter(s => s.endpoint !== sub.endpoint);
  list.push({ endpoint: sub.endpoint, keys: { p256dh: sub.keys.p256dh, auth: sub.keys.auth }, device: String(device || '').slice(0, 60), at: new Date().toISOString() });
  await putSetting(db, 'pushSubs', list.slice(-20));
  return list.length;
}
export async function removeSubscription(db, endpoint) {
  const list = await subscriptions(db);
  const left = list.filter(s => s.endpoint !== endpoint);
  if (left.length !== list.length) await putSetting(db, 'pushSubs', left);
  return left.length;
}

/* ---- RFC 8291: encrypt one message for one phone ---- */
export async function encrypt(sub, text, { salt = crypto.getRandomValues(new Uint8Array(16)), local } = {}) {
  const uaPublic = unb64u(sub.keys.p256dh), auth = unb64u(sub.keys.auth);
  local = local || await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const asPublic = new Uint8Array(await crypto.subtle.exportKey('raw', local.publicKey));
  const uaKey = await crypto.subtle.importKey('raw', uaPublic, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: uaKey }, local.privateKey, 256));
  const hkdf = async (salt, ikm, info, bytes) => new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info },
    await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']), bytes * 8));
  const ikm = await hkdf(auth, shared, cat(enc.encode('WebPush: info\0'), uaPublic, asPublic), 32);
  const cek = await hkdf(salt, ikm, enc.encode('Content-Encoding: aes128gcm\0'), 16);
  const nonce = await hkdf(salt, ikm, enc.encode('Content-Encoding: nonce\0'), 12);
  const key = await crypto.subtle.importKey('raw', cek, 'AES-GCM', false, ['encrypt']);
  const data = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce }, key, cat(enc.encode(text), new Uint8Array([2]))));
  const rs = new Uint8Array([0, 0, 16, 0]); // record size 4096
  return cat(salt, rs, new Uint8Array([asPublic.length]), asPublic, data);
}

/* ---- RFC 8292: prove to the push service who is sending ---- */
async function vapidHeader(keys, endpoint, contact) {
  const aud = new URL(endpoint).origin;
  const head = b64u(enc.encode(JSON.stringify({ typ: 'JWT', alg: 'ES256' })));
  const body = b64u(enc.encode(JSON.stringify({ aud, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: contact })));
  const pk = await crypto.subtle.importKey('jwk', keys.privateJwk, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  const sig = b64u(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, pk, enc.encode(`${head}.${body}`)));
  return `vapid t=${head}.${body}.${sig}, k=${keys.publicKey}`;
}

/* Send one message to every phone that turned alerts on. Phones that were removed
   (the push service answers 404/410) are dropped from the list. */
export async function sendAll(db, message, { contact, fetchImpl = fetch } = {}) {
  const subs = await subscriptions(db);
  if (!subs.length) return { sent: 0, failed: 0, phones: 0 };
  const keys = await vapidKeys(db);
  const text = JSON.stringify(message);
  let sent = 0, failed = 0;
  const gone = [], errors = [];
  for (const s of subs) {
    try {
      const r = await fetchImpl(s.endpoint, {
        method: 'POST',
        headers: { authorization: await vapidHeader(keys, s.endpoint, contact), 'content-encoding': 'aes128gcm', 'content-type': 'application/octet-stream', ttl: '86400', urgency: 'high' },
        body: await encrypt(s, text),
      });
      if (r.status === 404 || r.status === 410) gone.push(s.endpoint);
      else if (r.ok) sent++;
      else { failed++; errors.push(`${r.status} ${(await r.text().catch(() => '')).slice(0, 120)}`); }
    } catch (e) { failed++; errors.push(String(e && e.message || e)); }
  }
  if (gone.length) await putSetting(db, 'pushSubs', subs.filter(s => !gone.includes(s.endpoint)));
  return { sent, failed, removed: gone.length, phones: subs.length - gone.length, errors };
}
