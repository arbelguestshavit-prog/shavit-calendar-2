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
    // The timer Worker has no secrets of its own: with env.BEDS24_STORED_KEY it uses the connection
    // key that the site already keeps in the database, and never trades an invite code itself.
    if (!code && !env.BEDS24_STORED_KEY) throw new Beds24Error(503, 'חסר הסוד BEDS24_INVITE_CODE בהגדרות Cloudflare.');
    await ensure();
    let a = await db.prepare('SELECT * FROM beds24_auth WHERE id = 1').first();
    if (!code && !(a && a.refresh_token)) throw new Beds24Error(503, 'עוד אין מפתח חיבור שמור ל-Beds24. הוא נוצר בפעם הראשונה שהאתר מתחבר.');
    const codeHash = code ? await sha256(code) : a.code_hash;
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
      return call('POST', '/inventory/rooms/calendar', mock.buildCalendar(changes)).then(r => {
        // Beds24 answers 200 even when single rooms fail: surface those.
        const bad = (Array.isArray(r) ? r : []).filter(x => x && (x.success === false || (x.errors && x.errors.length)));
        if (bad.length) throw new Beds24Error(502, 'Beds24 לא קיבל חלק מהעדכונים: ' + JSON.stringify(bad).slice(0, 300));
        return r;
      });
    },
    updateBooking(b) {
      if (!writes) return mock.updateBooking(b);
      return call('POST', '/bookings', mock.buildBooking(b));
    },
    async getBooking(id) {
      const r = await call('GET', `/bookings?id=${+id}`);
      return (r && r.data && r.data[0]) || null;
    },
    getBookings(modifiedFrom) {
      const q = new URLSearchParams({ modifiedFrom, includeInvoiceItems: 'false' });
      if (env.BEDS24_PROPERTY_ID) q.set('propertyId', env.BEDS24_PROPERTY_ID);
      return call('GET', '/bookings?' + q);
    },
    /* Full round trip on one far-away test day of one unit, cleaned up afterwards:
       price + availability written and read back, then restored; a test booking
       created, found, mapped to our unit, and deleted. Only in "live" mode. */
    async selfTest({ unit, roomId, date, cleanup = [], onCreated = null }) {
      if (!writes) throw new Beds24Error(403, 'בדיקה מלאה אפשרית רק במצב live.');
      const next = new Date(Date.parse(date + 'T00:00:00Z') + 864e5).toISOString().slice(0, 10);
      const steps = [];
      const step = (name, ok, info) => { steps.push({ name, ok: !!ok, info }); return ok; };
      const readDay = async () => {
        const r = await call('GET', `/inventory/rooms/calendar?roomId=${roomId}&startDate=${date}&endDate=${date}&includePrices=true&includeNumAvail=true`);
        const cal = ((r && r.data && r.data[0]) || {}).calendar || [];
        return cal.find(c => c.from <= date && (c.to || c.from) >= date) || {};
      };
      const cancelAndDelete = async id => {
        await call('POST', '/bookings', [{ id: +id, status: 'cancelled' }]).catch(() => null);
        return call('DELETE', `/bookings?id=${id}`).catch(e => ({ error: e.message }));
      };
      // Leftovers of an earlier interrupted test run.
      const old = await call('GET', `/bookings?roomId=${roomId}&arrivalFrom=${date}&arrivalTo=${date}`).catch(() => null);
      for (const x of (old && old.data) || []) if (/selftest|למחיקה/i.test(`${x.firstName || ''} ${x.lastName || ''} ${x.comments || ''}`) || cleanup.map(Number).includes(+x.id)) step('נוקתה הזמנת בדיקה ישנה ' + x.id, true, { id: x.id, result: await cancelAndDelete(x.id) });
      const seen = new Set(((old && old.data) || []).map(x => +x.id));
      for (const id of cleanup.map(Number).filter(id => id && !seen.has(id))) step('נוקתה הזמנת בדיקה ישנה ' + id, true, { id, result: await cancelAndDelete(id) });
      const before = await readDay();
      step('קריאת היום לפני הבדיקה', true, before);
      const avail = await call('GET', `/inventory/rooms/availability?roomId=${roomId}&startDate=${date}&endDate=${date}`).catch(e => ({ error: e.message }));
      step('מידע: זמינות לפי Beds24', true, avail && (avail.data || avail));
      let bookingId = null;
      try {
        await call('POST', '/inventory/rooms/calendar', [{ roomId, calendar: [{ from: date, to: date, price1: 999, numAvail: 1 }] }]);
        const after = await readDay();
        step('מחיר נשלח ונקרא בחזרה (999)', +after.price1 === 999, after);
        step('זמינות נשלחה ונקראה בחזרה (1)', +after.numAvail === 1, after);

        const created = await call('POST', '/bookings', [{ roomId, arrival: date, departure: next, numAdult: 2, numChild: 0, status: 'confirmed', firstName: 'TEST', lastName: 'shavit-selftest-delete', comments: 'בדיקה אוטומטית של יומן שביט - למחיקה' }]);
        const c0 = Array.isArray(created) ? created[0] : created;
        bookingId = c0 && ((c0.new && c0.new.id) || (c0.modified && c0.modified.id) || c0.id);
        step('הזמנת בדיקה נוצרה ב-Beds24', c0 && c0.success && bookingId, { id: bookingId });

        const got = await call('GET', `/bookings?id=${bookingId}`);
        const bk = got && got.data && got.data[0];
        step('ההזמנה נמשכה בחזרה מ-Beds24', bk && +bk.id === +bookingId, bk && { arrival: bk.arrival, departure: bk.departure, roomId: bk.roomId, firstName: bk.firstName, lastName: bk.lastName, keys: Object.keys(bk).join(',') });
        if (onCreated && bookingId) { const w = await onCreated(bookingId); step('ההזמנה הגיעה ליומן לבד (הודעה אוטומטית מ-Beds24)', w.ok, w); }
        const mapped = bk && globalThis.ShavitCore.beds24.toBooking(bk, {});
        step(`ההזמנה מתורגמת ליחידה ${unit} ביומן`, mapped && mapped.unit === unit && mapped.from === date, mapped && { unit: mapped.unit, from: mapped.from, to: mapped.to, guest: mapped.guest && mapped.guest.name });
      } finally {
        if (bookingId) {
          const del = await cancelAndDelete(bookingId);
          const gone = await call('GET', `/bookings?id=${bookingId}`).catch(() => null);
          step('הזמנת הבדיקה נמחקה', !(gone && gone.data && gone.data.length), del);
        }
        const restore = { from: date, to: date, numAvail: before.numAvail != null ? +before.numAvail : 1 };
        if (before.price1 != null) restore.price1 = +before.price1;
        await call('POST', '/inventory/rooms/calendar', [{ roomId, calendar: [restore] }]).catch(() => null);
        const back = await readDay().catch(() => ({}));
        step('היום הוחזר למצב הקודם', +back.numAvail === restore.numAvail && (restore.price1 == null || +back.price1 === restore.price1), back);
      }
      return { ok: steps.every(x => x.ok), unit, roomId, date, steps };
    },
    // Read-only: what Beds24 holds for one room over some days (to compare with the calendar).
    async readCalendar(roomId, from, to) {
      const q = new URLSearchParams({ roomId, startDate: from, endDate: to, includeNumAvail: 'true', includeMinStay: 'true', includeMaxStay: 'true', includePrices: 'true', includeMultiplier: 'false', includeOverride: 'true' });
      // (override = noCheckIn / noCheckOut / noCheckInOrCheckOut / blackout / none)
      const r = await call('GET', '/inventory/rooms/calendar?' + q);
      const cal = ((r && r.data && r.data[0]) || {}).calendar || [];
      // Whether Beds24 would actually sell each day (its own availability answer).
      const a = await call('GET', `/inventory/rooms/availability?roomId=${roomId}&startDate=${from}&endDate=${to}`).catch(() => null);
      const sell = ((a && a.data && a.data[0]) || {}).availability || {};
      return { calendar: cal, sellable: sell };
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
      const d = await call('GET', '/authentication/details').catch(() => null);
      const scopes = (d && ((d.token && d.token.scopes) || d.scopes)) || [];
      const personal = scopes.some(x => /bookings-personal/.test(x));
      return { connected: true, mode, writes, scopes, guestDetails: personal, properties: props.map(p => ({ id: p.id, name: p.name })), units, allUnitsFound: units.every(u => u.found) };
    },
  };
}
