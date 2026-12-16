/* Login lock for the whole site (user name + password).
   The user name and password live only in Cloudflare as encrypted values (secrets):
     APP_USER      the user name
     APP_PASSWORD  the password
   Without both of them the site stays closed (fail closed), it never opens by itself.

   After a correct login the device is remembered for a year (signed cookie). Every visit after
   the first month renews the year, so a phone that opens the calendar now and then is never asked
   again. The signature key is made from the user name and password, so changing the password
   logs every device out at once (the way to shut out a lost phone). "יציאה" logs out one device.

   Open without login (guests and outside services need them, each has its own protection):
     /pay/<token>                    the guest's payment link (random token)
     /api/pay/callback/...           payment provider (secret)
     /api/channel/beds24/webhook     Beds24 ping (content is never trusted)
     /api/reminders/run              hourly timer (secret header x-shavit-secret)
     /api/tasks/notify               5-minute timer for phone alerts (same secret header)
     /manifest.webmanifest, /sw.js, /icons/...   the home-screen icon and alert helper (no data)
     /api/backup/download            nightly Drive copy, header x-shavit-backup (secret BACKUP_TOKEN)
     /api/health                     shows only "is the server up" when not logged in
     /api/agent/...  /api/mcp        bots and agents: each call needs its own agent key,
                                     checked in server/agents.js (no key = refused) */

export const COOKIE = 'shavit_session';
const DAYS = 365;
const RENEW_AFTER_DAYS = 30;     // a cookie older than this is renewed on the next visit
const MAX_FAILS = 8;               // wrong passwords allowed per address...
const WINDOW_MS = 15 * 60 * 1000;  // ...in 15 minutes, then that address waits

const enc = new TextEncoder();
const b64url = buf => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

async function hmac(env, text) {
  const key = await crypto.subtle.importKey('raw', enc.encode(`shavit-login|${env.APP_USER}|${env.APP_PASSWORD}`), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return b64url(await crypto.subtle.sign('HMAC', key, enc.encode(text)));
}

// Compares two strings without leaking how many first letters matched.
async function same(a, b) {
  const [x, y] = await Promise.all([a, b].map(s => crypto.subtle.digest('SHA-256', enc.encode(String(s)))));
  const u = new Uint8Array(x), v = new Uint8Array(y);
  let d = 0;
  for (let i = 0; i < u.length; i++) d |= u[i] ^ v[i];
  return d === 0;
}

export const configured = env => !!(env.APP_USER && env.APP_PASSWORD);

export async function makeSession(env, now = Date.now()) {
  const exp = now + DAYS * 864e5;
  return `${exp}.${await hmac(env, `session|${exp}`)}`;
}

export async function validSession(env, value, now = Date.now()) {
  if (!configured(env) || !value) return false;
  const [exp, sig] = String(value).split('.');
  if (!exp || !sig || !(+exp > now)) return false;
  return same(sig, await hmac(env, `session|${exp}`));
}

function cookieOf(request, name) {
  const c = request.headers.get('cookie') || '';
  for (const part of c.split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === name) return decodeURIComponent(part.slice(i + 1).trim());
  }
  return null;
}

export function isPublic(path, method) {
  if ((method === 'GET' || method === 'HEAD') && (path === '/manifest.webmanifest' || path === '/sw.js' || /^\/icons\/[\w.-]+\.png$/.test(path))) return true;
  if (/^\/pay\/[a-z0-9]+(\/simulate)?\/?$/.test(path)) return true;
  if (/^\/api\/pay\/callback\/\w+\/?$/.test(path) && method === 'POST') return true;
  if (path === '/api/channel/beds24/webhook' && method === 'POST') return true;
  return false;
}

/* ---- wrong-password counter (kept in the settings table, key "authFails") ---- */
async function readFails(db) {
  if (!db) return {};
  try {
    const r = await db.prepare('SELECT value FROM settings WHERE key = ?').bind('authFails').first();
    return r ? JSON.parse(r.value) : {};
  } catch (e) { return {}; }
}
async function writeFails(db, fails) {
  if (!db) return;
  try { await db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').bind('authFails', JSON.stringify(fails)).run(); } catch (e) { /* not critical */ }
}
function recent(list, now) { return (list || []).filter(t => now - t < WINDOW_MS); }

/* ---- pages ---- */
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export function loginPage({ error = '', next = '/', closed = false } = {}) {
  const body = closed
    ? `<h1>היומן נעול</h1><p>עוד לא הוגדרו שם משתמש וסיסמה בשרת. אחרי שהם יוגדרו ב-Cloudflare אפשר יהיה להיכנס.</p>`
    : `<h1>כניסה ליומן</h1>
  <form method="post" action="/login">
    <input type="hidden" name="next" value="${esc(next)}">
    <label>שם משתמש<input name="user" autocomplete="username" required autofocus></label>
    <label>סיסמה<input name="password" type="password" autocomplete="current-password" required></label>
    ${error ? `<p class="err" role="alert">${esc(error)}</p>` : ''}
    <button type="submit">כניסה</button>
    <p class="note">המכשיר הזה יזכור אותך לשנה, כך שלא צריך להקליד שוב בכל פתיחה.</p>
  </form>`;
  return `<!DOCTYPE html><html lang="he" dir="rtl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex"><title>כניסה | יומן צימרים שביט</title>
<link rel="manifest" href="/manifest.webmanifest"><link rel="apple-touch-icon" href="/icons/apple-touch-icon.png">
<meta name="apple-mobile-web-app-capable" content="yes"><meta name="mobile-web-app-capable" content="yes"><meta name="apple-mobile-web-app-title" content="יומן שביט"><meta name="theme-color" content="#1a6fe0">
<style>
  body{margin:0;min-height:100vh;display:grid;place-items:center;background:#f3f5f9;font-family:Heebo,Arial,sans-serif;color:#1d2433}
  main{background:#fff;border-radius:14px;box-shadow:0 6px 24px rgba(20,30,60,.1);padding:28px 24px;width:min(360px,92vw);box-sizing:border-box}
  h1{margin:0 0 4px;font-size:22px} .brand{color:#1a6fe0;font-weight:800;margin:0 0 18px}
  label{display:block;margin:12px 0;font-weight:500} input{display:block;width:100%;box-sizing:border-box;margin-top:6px;padding:12px;font-size:16px;border:1px solid #c9d1df;border-radius:8px}
  button{width:100%;margin-top:10px;padding:12px;font-size:17px;font-weight:700;color:#fff;background:#1a6fe0;border:0;border-radius:8px;cursor:pointer}
  .err{color:#b3261e;font-weight:500} .note{color:#5b6475;font-size:14px;margin:14px 0 0;text-align:center}
</style></head><body><main><p class="brand">צימרים שביט · יומן הזמנות</p>${body}</main></body></html>`;
}

const htmlRes = (text, status = 200, headers = {}) => new Response(text, { status, headers: Object.assign({ 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'x-frame-options': 'DENY' }, headers) });
const safeNext = n => (typeof n === 'string' && /^\/(?!\/)/.test(n) && !n.startsWith('/login') ? n : '/');

/* Sliding renewal: a logged-in page visit with a cookie older than a month gets a fresh year.
   Returns the Set-Cookie text, or null. Only for page loads (not every API call). */
export async function renewCookie(request, env, now = Date.now()) {
  const url = new URL(request.url);
  if (request.method !== 'GET' || !(url.pathname === '/' || url.pathname === '/index.html')) return null;
  const value = cookieOf(request, COOKIE);
  if (!(await validSession(env, value, now))) return null;
  const exp = +String(value).split('.')[0];
  if (exp - now > (DAYS - RENEW_AFTER_DAYS) * 864e5) return null;
  const secure = url.protocol === 'https:' ? '; Secure' : '';
  return `${COOKIE}=${await makeSession(env, now)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${DAYS * 86400}${secure}`;
}

/* The gate. Returns a Response when the request is answered here (login page, refusal,
   redirect), or null when the request may go on to the site. */
export async function gate(request, env) {
  const url = new URL(request.url);
  const path = url.pathname;
  const method = request.method;
  const secure = url.protocol === 'https:' ? '; Secure' : '';

  if (path === '/logout') {
    return new Response(null, { status: 303, headers: { location: '/login', 'set-cookie': `${COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secure}`, 'cache-control': 'no-store' } });
  }

  if (path === '/login') {
    if (!configured(env)) return htmlRes(loginPage({ closed: true }), 503);
    if (method !== 'POST') {
      if (await validSession(env, cookieOf(request, COOKIE))) return Response.redirect(new URL(safeNext(url.searchParams.get('next')), url).toString(), 303);
      return htmlRes(loginPage({ next: safeNext(url.searchParams.get('next')) }));
    }
    const form = await request.formData().catch(() => new FormData());
    const next = safeNext(form.get('next'));
    const ip = request.headers.get('cf-connecting-ip') || 'local';
    const now = Date.now();
    const fails = await readFails(env.DB);
    for (const k of Object.keys(fails)) { fails[k] = recent(fails[k], now); if (!fails[k].length) delete fails[k]; }
    if ((fails[ip] || []).length >= MAX_FAILS) {
      return htmlRes(loginPage({ next, error: 'יותר מדי ניסיונות שגויים. נסו שוב בעוד רבע שעה.' }), 429);
    }
    const okUser = await same(form.get('user') || '', env.APP_USER);
    const okPass = await same(form.get('password') || '', env.APP_PASSWORD);
    if (!(okUser && okPass)) {
      fails[ip] = [...(fails[ip] || []), now];
      await writeFails(env.DB, fails);
      await new Promise(r => setTimeout(r, 600));
      return htmlRes(loginPage({ next, error: 'שם המשתמש או הסיסמה לא נכונים.' }), 401);
    }
    if (fails[ip]) { delete fails[ip]; await writeFails(env.DB, fails); }
    return new Response(null, { status: 303, headers: { location: next, 'set-cookie': `${COOKIE}=${await makeSession(env)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${DAYS * 86400}${secure}`, 'cache-control': 'no-store' } });
  }

  if (isPublic(path, method)) return null;
  // Bots and agents do not log in with the cookie: server/agents.js checks their own key on every call.
  if (/^\/api\/(agent|mcp)(\/|$)/.test(path)) return null;
  // The hourly reminders timer proves itself with its own secret.
  if ((path === '/api/reminders/run' || path === '/api/tasks/notify') && env.CRON_SECRET && request.headers.get('x-shavit-secret') === env.CRON_SECRET) return null;
  // The nightly Google Drive copy (off until BACKUP_TOKEN is set) may only download the backup.
  if (path === '/api/backup/download' && method === 'GET' && env.BACKUP_TOKEN && String(env.BACKUP_TOKEN).length >= 24
      && request.headers.get('x-shavit-backup') === env.BACKUP_TOKEN) return null;

  if (await validSession(env, cookieOf(request, COOKIE))) return null;

  if (path.startsWith('/api/')) {
    if (path === '/api/health' && method === 'GET') return new Response(JSON.stringify({ app: 'shavit-calendar', login: true }), { status: 401, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });
    return new Response(JSON.stringify({ error: 'צריך להתחבר מחדש', login: true }), { status: 401, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });
  }
  if (!configured(env)) return htmlRes(loginPage({ closed: true }), 503);
  if (method !== 'GET' && method !== 'HEAD') return new Response('צריך להתחבר', { status: 401 });
  return new Response(null, { status: 303, headers: { location: `/login?next=${encodeURIComponent(path + url.search)}`, 'cache-control': 'no-store' } });
}
