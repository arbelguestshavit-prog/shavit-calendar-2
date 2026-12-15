/* Real Beds24 API v2 connection, used only when BEDS24_MODE is not "mock".

   BEDS24_MODE (wrangler.toml [vars]):
     "mock" (default)  nothing is sent to Beds24 (providers.js simulates it).
     "read"            real READ calls only: connection check and pulling bookings.
                       Prices / availability / booking changes stay simulated.
     "live"            real reads AND writes (prices, availability, bookings).

   The secret: the manager makes an invite code in Beds24 (Settings > Marketplace >
   API > Generate invite code) and pastes it into Cloudflare as the encrypted
   secret BEDS24_INVITE_CODE. On first use the server trades it once for a
   long-lived refresh token, which is kept in the database table beds24_auth (never
   sent to the browser). Pasting a new invite code later replaces it. */

const API = 'https://api.beds24.com/v2';
const nowIso = () => new Date().toISOString();

async function sha256(s) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(String(s)));
  return [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
}

export class Beds24Error extends Error { constructor(status, message) { super(message); this.status = status; } }

export function beds24Live({ env, db, mock, log, now = nowIso, fetchImpl = (...a) => fetch(...a) }) {
  const mode = env.BEDS24_MODE || 'mock';
  const writes = mode === 'live';
  const ensure = () => db.prepare('CREATE TABLE IF NOT EXISTS beds24_auth (id INTEGER PRIMARY KEY CHECK (id = 1), code_hash TEXT, refresh_token TEXT, token TEXT, token_expires TEXT, updated_at TEXT)').run();
  const save = (a) => db.prepare(`INSERT INTO beds24_auth (id, code_hash, refresh_token, token, token_expires, updated_at) VALUES (1, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET code_hash=excluded.code_hash, refresh_token=excluded.refresh_token, token=excluded.token, token_expires=excluded.token_expires, updated_at=excluded.updated_at`)
    .bind(a.code_hash, a.refresh_token, a.token, a.token_expires, nowIso()).run();
  const expiry = sec => new Date(Date.now() + (Math.max(+sec || 0, 600) - 300) * 1000).toISOString();

  async function raw(method, path, headers, body) {
    const r = await fetchImpl(API + path, { method, headers: Object.assign({ accept: 'application/json' }, body ? { 'content-type': 'application/json' } : {}, headers), body: body ? JSON.stringify(body) : undefined });
    let data = null;
    try { data = await r.json(); } catch (e) { data = null; }
    return { status: r.status, data };
  }

  async function token() {
    const code = env.BEDS24_INVITE_CODE;
    if (!code) throw new Beds24Error(503, 'חסר הסוד BEDS24_INVITE_CODE בהגדרות Cloudflare.');
    await ensure();
    const codeHash = await sha256(code);
    let a = await db.prepare('SELECT * FROM beds24_auth WHERE id = 1').first();
    if (a && a.code_hash === codeHash && a.token && a.token_expires > nowIso()) return a.token;
    if (a && a.code_hash === codeHash && a.refresh_token) {
      const r = await raw('GET', '/authentication/token', { refreshToken: a.refresh_token });
      if (r.status === 200 && r.data && r.data.token) {
        await save({ ...a, token: r.data.token, token_expires: expiry(r.data.expiresIn) });
        return r.data.token;
      }
      throw new Beds24Error(502, 'Beds24 לא קיבל את מפתח החיבור השמור (אולי פג תוקף). צריך להפיק קוד הזמנה חדש ולהדביק אותו ב-BEDS24_INVITE_CODE.');
    }
    // A new invite code: trade it once for a refresh token.
    const r = await raw('GET', '/authentication/setup', { code, deviceName: 'shavit-calendar' });
    if (r.status !== 200 || !r.data || !r.data.refreshToken) {
      throw new Beds24Error(502, 'Beds24 דחה את קוד ההזמנה (קוד שכבר נוצל או שפג תוקפו). צריך להפיק קוד חדש.');
    }
    await save({ code_hash: codeHash, refresh_token: r.data.refreshToken, token: r.data.token, token_expires: expiry(r.data.expiresIn) });
    return r.data.token;
  }

  // Every real call is written to the connections log, without any key.
  async function call(method, path, body) {
    const t = await token();
    let r = await raw(method, path, { token: t }, body);
    if (r.status === 401) { // token revoked early: refresh once
      await db.prepare('UPDATE beds24_auth SET token = NULL WHERE id = 1').run();
      r = await raw(method, path, { token: await token() }, body);
    }
    await log({ at: now(), service: 'Beds24 (אמיתי)', method, url: API + path, request: body, response: r.data });
    if (r.status >= 400) throw new Beds24Error(502, `Beds24 החזיר שגיאה ${r.status}: ${JSON.stringify(r.data && (r.data.error || r.data.message || r.data)).slice(0, 300)}`);
    return r.data;
  }

  return {
    mode,
    pushCalendar(changes) {
      if (!writes) return mock.pushCalendar(changes);
      return call('POST', '/inventory/rooms/calendar', mock.buildCalendar(changes));
    },
    updateBooking(b) {
      if (!writes) return mock.updateBooking(b);
      return call('POST', '/bookings', mock.buildBooking(b));
    },
    getBookings(modifiedFrom) {
      const q = new URLSearchParams({ modifiedFrom, includeInvoiceItems: 'false' });
      if (env.BEDS24_PROPERTY_ID) q.set('propertyId', env.BEDS24_PROPERTY_ID);
      return call('GET', '/bookings?' + q);
    },
    // Read-only check: is the key accepted, and do our 7 units exist as rooms there?
    async status(expectedRooms) {
      const r = await call('GET', '/properties?includeAllRooms=true');
      const props = (r && r.data) || [];
      const rooms = props.flatMap(p => (p.roomTypes || []).map(x => ({ propertyId: p.id, id: x.id, name: x.name })));
      const units = Object.entries(expectedRooms).map(([unit, id]) => {
        const room = rooms.find(x => +x.id === +id);
        return { unit: +unit, roomId: id, found: !!room, name: room ? room.name : null };
      });
      return { connected: true, mode, writes, properties: props.map(p => ({ id: p.id, name: p.name })), units, allUnitsFound: units.every(u => u.found) };
    },
  };
}
