/* Access for bots and agents (shavit-bot on WhatsApp, Claude, any other agent).

   Two doors, one set of actions:
     /api/agent/v1/...   plain web addresses (REST + JSON), documented at GET /api/agent/v1
     /api/mcp            MCP (Model Context Protocol): Claude and other agents connect here and
                         discover by themselves what they can do.
   Both need an agent key: "Authorization: Bearer shv_..." (or, for apps that only take an
   address, /api/mcp/<key>). Keys are made and revoked by the manager in the screen
   "סוכנים ובוטים". Only a SHA-256 fingerprint of a key is stored.

   Each key has its own permissions:
     read    see availability, prices, bookings and guest cards
     book    make a new booking
     edit    change an existing booking (status, sales channel, guest details, dates, unit)
     cancel  cancel a booking
   Nothing can delete a booking, touch prices, payments, invoices or settings.
   Every call is written to the action log (table agent_log), shown in the same screen.

   Agents keep the same rules as the manager's screens, a bit stricter:
   a taken unit, too many guests, a closed day, minimum nights or no-arrival days are refused
   (only the manager may override those), as is a guest on the blacklist. Bookings that came
   from Booking.com cannot be moved or cancelled by an agent (that is done in Booking.com). */
import '../public/js/core.js';
import { loadState } from './db.js';

const Core = globalThis.ShavitCore;
const D = Core.dates;

export const SCOPES = {
  read: 'צפייה בזמינות, מחירים, הזמנות וכרטיסי אורחים',
  book: 'יצירת הזמנה חדשה',
  edit: 'שינוי הזמנה קיימת (סטטוס, ערוץ מכירה, פרטי אורח, תאריכים, יחידה)',
  cancel: 'ביטול הזמנה',
};
// Every sales channel the screens know (bot, phone, booking, returning, friend, facebook).
const SOURCE_TEXT = Object.fromEntries(Object.entries(Core.SOURCES).map(([k, v]) => [k, v.label]));
const SOURCE_LIST = Object.keys(SOURCE_TEXT).join(', ');
const ORIGIN_OF = { booking: 'בוקינג', bot: 'וואטסאפ', phone: 'טלפון' };
const MAX_KEYS = 20, MAX_FAILS = 30, WINDOW_MS = 15 * 60 * 1000, LOG_KEEP = 3000;

export class AgentError extends Error {
  constructor(status, message, data) { super(message); this.status = status; this.data = data; }
}
const fail = (status, message, data) => { throw new AgentError(status, message, data); };

/* ---------- keys ---------- */
const enc = new TextEncoder();
const hex = buf => [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
export const sha256 = async s => hex(await crypto.subtle.digest('SHA-256', enc.encode(String(s))));
const randomHex = n => hex(crypto.getRandomValues(new Uint8Array(n)));
const cleanScopes = list => [...new Set((Array.isArray(list) ? list : []).filter(s => SCOPES[s]))];
const keyRow = r => ({ id: r.id, name: r.name, prefix: r.prefix, scopes: JSON.parse(r.scopes), createdAt: r.created_at, lastUsedAt: r.last_used_at, revokedAt: r.revoked_at, active: !r.revoked_at });

export async function listKeys(db) {
  const r = await db.prepare('SELECT * FROM agent_keys ORDER BY created_at DESC').all();
  return (r.results || []).map(keyRow);
}
export async function createKey(db, { name, scopes }) {
  name = String(name || '').trim().slice(0, 60);
  if (!name) fail(400, 'צריך לתת שם לסוכן (למשל "בוט וואטסאפ")');
  scopes = cleanScopes(scopes);
  if (!scopes.length) fail(400, 'צריך לבחור לפחות הרשאה אחת');
  const n = await db.prepare('SELECT COUNT(*) AS n FROM agent_keys WHERE revoked_at IS NULL').first();
  if (n && n.n >= MAX_KEYS) fail(400, `אפשר עד ${MAX_KEYS} מפתחות פעילים. בטלו מפתח שלא בשימוש.`);
  const secret = 'shv_' + randomHex(20);
  const row = { id: 'ak' + randomHex(4), name, prefix: secret.slice(0, 10), hash: await sha256(secret), scopes: JSON.stringify(scopes), created_at: new Date().toISOString() };
  await db.prepare('INSERT INTO agent_keys (id, name, prefix, hash, scopes, created_at) VALUES (?, ?, ?, ?, ?, ?)').bind(row.id, row.name, row.prefix, row.hash, row.scopes, row.created_at).run();
  return { key: keyRow(row), secret };
}
export async function revokeKey(db, id) {
  const r = await db.prepare('UPDATE agent_keys SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL').bind(new Date().toISOString(), id).run();
  if (!r.meta || !r.meta.changes) fail(404, 'המפתח לא נמצא או שכבר בוטל');
  return { ok: true };
}
export async function readLog(db, limit = 200) {
  const r = await db.prepare('SELECT * FROM agent_log ORDER BY id DESC LIMIT ?').bind(Math.min(+limit || 200, 1000)).all();
  return (r.results || []).map(x => ({ id: x.id, at: x.at, keyId: x.key_id, keyName: x.key_name, via: x.via, action: x.action, target: x.target, ok: !!x.ok, detail: x.detail }));
}

/* ---------- who is calling ---------- */
function keyFrom(request, pathKey) {
  const h = request.headers.get('authorization') || '';
  const m = h.match(/^Bearer\s+(\S+)$/i);
  return (m && m[1]) || request.headers.get('x-api-key') || pathKey || '';
}
async function readFails(db) {
  try { const r = await db.prepare('SELECT value FROM settings WHERE key = ?').bind('agentAuthFails').first(); return r ? JSON.parse(r.value) : {}; } catch (e) { return {}; }
}
async function writeFails(db, f) {
  try { await db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').bind('agentAuthFails', JSON.stringify(f)).run(); } catch (e) { /* not critical */ }
}
export async function authAgent(request, db, pathKey) {
  const ip = request.headers.get('cf-connecting-ip') || 'local';
  const now = Date.now();
  const fails = await readFails(db);
  for (const k of Object.keys(fails)) { fails[k] = (fails[k] || []).filter(t => now - t < WINDOW_MS); if (!fails[k].length) delete fails[k]; }
  if ((fails[ip] || []).length >= MAX_FAILS) fail(429, 'יותר מדי ניסיונות עם מפתח שגוי. נסו שוב בעוד רבע שעה.');
  const secret = keyFrom(request, pathKey);
  const row = /^shv_[0-9a-f]{40}$/.test(secret) ? await db.prepare('SELECT * FROM agent_keys WHERE hash = ?').bind(await sha256(secret)).first() : null;
  if (!row || row.revoked_at) {
    fails[ip] = [...(fails[ip] || []), now];
    await writeFails(db, fails);
    fail(401, secret ? 'מפתח הסוכן לא נכון או שבוטל' : 'חסר מפתח סוכן. שלחו Authorization: Bearer <key>');
  }
  await db.prepare('UPDATE agent_keys SET last_used_at = ? WHERE id = ?').bind(new Date().toISOString(), row.id).run();
  return keyRow(row);
}

/* ---------- shapes the agent sees ---------- */
const unitName = id => (Core.UNITS.find(u => u.id === +id) || {}).name || null;
function summary(b, C, origin) {
  const t = b.kind !== 'block' ? C.totals(b) : null;
  return {
    id: b.id, number: b.num || null, kind: b.kind, status: b.status, statusText: Core.STATUSES[b.status],
    unit: b.unit || null, unitName: b.unit ? unitName(b.unit) : (b.kind === 'stay' ? 'חניה (בלי יחידה)' : null),
    from: b.from, to: b.to, nights: b.kind === 'stay' ? D.diff(b.from, b.to) : 0,
    adults: +b.adults || 0, children: +b.children || 0,
    guest: { name: (b.guest && b.guest.name) || '', phone: (b.guest && b.guest.phone) || '', email: (b.guest && b.guest.email) || '' },
    salesChannel: b.source, salesChannelText: SOURCE_TEXT[b.source] || b.source, origin: b.origin || '',
    notes: b.notes || '', guestNotes: b.custNotes || '',
    addons: (b.addons || []).map(x => x.name),
    money: t ? { total: t.total, paid: t.paid, balance: t.balance, deposit: t.deposit, depositDue: t.depositDue } : null,
    payLink: b.payToken && b.kind !== 'block' && b.status !== 'cancelled' ? `${origin}/pay/${b.payToken}?k=deposit` : null,
    fromBookingCom: Core.isChannel(b), createdAt: b.createdAt || null,
  };
}
function findBooking(st, ref) {
  const s = String(ref == null ? '' : ref).trim();
  if (!s) fail(400, 'צריך מספר הזמנה או מזהה (booking)');
  const b = st.bookings.find(x => x.id === s) || (/^\d+$/.test(s) && st.bookings.find(x => +x.num === +s));
  if (!b) fail(404, `הזמנה ${s} לא נמצאה`);
  return b;
}
const int = (v, lo, hi, name, def) => {
  if (v == null || v === '') return def;
  const n = +v;
  if (!Number.isInteger(n) || n < lo || n > hi) fail(400, `${name} צריך להיות מספר שלם בין ${lo} ל-${hi}`);
  return n;
};
function dates(a, { future = true, maxNights = 30 } = {}) {
  if (!D.isDate(a.from) || !D.isDate(a.to)) fail(400, 'צריך from ו-to בצורה YYYY-MM-DD');
  if (!(a.to > a.from)) fail(400, 'תאריך היציאה (to) חייב להיות אחרי הכניסה (from)');
  if (future && a.from < D.todayIL()) fail(400, 'אי אפשר להזמין לתאריך שעבר');
  if (D.diff(a.from, a.to) > maxNights) fail(400, `עד ${maxNights} לילות בהזמנה אחת`);
}
// Problems an agent may not push through (the manager may, from the screen).
function blockers(C, b) {
  return C.checkStay(b).filter(i => i[0] === 'err' || Core.RULE_CODES.includes(i[1])).map(i => i[2]);
}

/* ---------- the actions (shared by the REST door and the MCP door) ---------- */
const S = (type, description, extra = {}) => Object.assign({ type, description }, extra);
const DATE = d => S('string', d, { pattern: '^\\d{4}-\\d{2}-\\d{2}$' });
const REF = S('string', 'Booking number (e.g. "1012") or booking id');
const GUEST = S('object', 'Guest details', { properties: { name: S('string', 'Full name'), phone: S('string', 'Phone, Israeli or international'), email: S('string', 'Email (optional)') } });

export const TOOLS = [
  {
    name: 'get_info', scope: 'read', title: 'Property info',
    description: 'Basic facts about Shavit zimmers (צימרים שביט, Moshav Arbel): the 7 units and how many guests each fits, booking statuses, sales channels, check-in/out times, breakfast prices, deposit, today\'s date in Israel, and what this key may do. Call this first.',
    input: {}, rest: ['GET', ''],
    async run(ctx) {
      const st = await ctx.state();
      const bf = (st.addonCatalog || []).find(a => a.id === 'breakfast') || { adult: 85, child: 45 };
      return {
        result: {
          property: 'צימרים שביט, מושב ארבל', today: D.todayIL(), currency: 'ILS', pricesIncludeVat: true,
          units: Core.UNITS.map(u => ({ unit: u.id, name: u.name, type: u.type, baseGuests: u.base, maxGuests: u.max })),
          checkinTime: st.settings.checkinTime || '15:00', checkoutTime: st.settings.checkoutTime || '11:00',
          breakfast: { adult: bf.adult, child: bf.child, childAgeUpTo: 12, note: 'per person per morning' },
          depositPercent: st.settings.depositPct ?? 30,
          statuses: Core.STATUSES, salesChannels: SOURCE_TEXT, origins: Core.ORIGINS,
          you: { name: ctx.key.name, permissions: ctx.key.scopes },
          actions: TOOLS.filter(t => ctx.key.scopes.includes(t.scope)).map(t => ({ name: t.name, rest: `${t.rest[0]} /api/agent/v1${t.rest[1]}`, description: t.description })),
          docs: '/api/agent/v1/openapi.json',
        },
      };
    },
  },
  {
    name: 'check_availability', scope: 'read', title: 'Check availability and price',
    description: 'Which units are free for a stay and what it costs (direct price, before add-ons). A unit is "available" only if it is free every night, fits the guests and no day rule (closed, minimum nights, no arrival/departure) blocks it; "reasons" says why not.',
    input: { from: DATE('Arrival date YYYY-MM-DD'), to: DATE('Departure date YYYY-MM-DD'), adults: S('integer', 'Adults (default 2)'), children: S('integer', 'Children up to 12 (default 0)') },
    required: ['from', 'to'], rest: ['GET', '/availability'],
    async run(ctx, a) {
      dates(a, { future: false, maxNights: 60 });
      const st = await ctx.state();
      const adults = int(a.adults, 0, 20, 'adults', 2), children = int(a.children, 0, 20, 'children', 0);
      const q = Core.make(() => st).quote({ from: a.from, to: a.to, adults, children, plan: 'direct' });
      return {
        result: {
          from: a.from, to: a.to, nights: D.diff(a.from, a.to), adults, children,
          units: q.map(u => ({ unit: u.unit, name: u.name, type: u.type, maxGuests: u.max, available: u.available, totalPrice: u.total,
            reasons: u.issues.filter(i => i.level === 'err' || Core.RULE_CODES.includes(i.code)).map(i => i.text) })),
        },
        detail: `${a.from}–${a.to}`,
      };
    },
  },
  {
    name: 'get_calendar', scope: 'read', title: 'Calendar by day',
    description: 'Day-by-day view (up to 62 days): for each unit whether the night is free, its direct price, and any day rule (closed, minNights, noArrival, noDeparture). Default: the next 14 days.',
    input: { from: DATE('First day (default today)'), to: DATE('Last day, inclusive (default from + 13 days)') },
    rest: ['GET', '/calendar'],
    async run(ctx, a) {
      const from = a.from || D.todayIL(), to = a.to || D.add(from, 13);
      if (!D.isDate(from) || !D.isDate(to) || to < from) fail(400, 'צריך from ו-to תקינים (YYYY-MM-DD)');
      if (D.diff(from, to) > 61) fail(400, 'עד 62 ימים בבקשה אחת');
      const st = await ctx.state();
      const C = Core.make(() => st);
      const days = D.range(from, D.diff(from, to) + 1).map(d => ({
        date: d, day: D.DAYS[D.dow(d)],
        units: Core.UNITS.map(u => {
          const r = C.rule(u.id, d), o = { unit: u.id, free: C.avail(u.id, d).n > 0, price: C.price('direct', u.id, d) };
          if (r.closed) o.closed = true;
          if (r.minNights > 1) o.minNights = r.minNights;
          if (r.cta) o.noArrival = true;
          if (r.ctd) o.noDeparture = true;
          return o;
        }),
      }));
      return { result: { from, to, days }, detail: `${from}–${to}` };
    },
  },
  {
    name: 'list_bookings', scope: 'read', title: 'List bookings',
    description: 'Bookings that overlap a date range (default: today to 31 days ahead), oldest arrival first. Optional filters: status, or q = part of the guest name or phone. Cancelled bookings are left out unless includeCancelled is true.',
    input: { from: DATE('From date'), to: DATE('To date'), status: S('string', 'pending | confirmed | checkedin | checkedout | cancelled'), q: S('string', 'Part of guest name or phone'), includeCancelled: S('boolean', 'Include cancelled bookings') },
    rest: ['GET', '/bookings'],
    async run(ctx, a) {
      const from = a.from || D.todayIL(), to = a.to || D.add(from, 31);
      if (!D.isDate(from) || !D.isDate(to) || to < from) fail(400, 'צריך from ו-to תקינים (YYYY-MM-DD)');
      if (a.status && !Core.STATUSES[a.status]) fail(400, `סטטוס לא מוכר: ${a.status}`);
      const st = await ctx.state();
      const C = Core.make(() => st);
      const q = String(a.q || '').trim().toLowerCase(), qd = q.replace(/\D/g, '');
      const all = a.includeCancelled === true || a.includeCancelled === 'true' || a.status === 'cancelled';
      const list = st.bookings.filter(b => b.from <= to && (b.to > from || (b.kind === 'meal' && b.from >= from)))
        .filter(b => a.status ? b.status === a.status : (all || b.status !== 'cancelled'))
        .filter(b => !q || String(b.guest && b.guest.name || '').toLowerCase().includes(q) || (qd.length >= 4 && Core.phoneKey(b.guest && b.guest.phone).includes(Core.phoneKey(qd) || qd)))
        .sort((x, y) => x.from.localeCompare(y.from) || (x.unit || 99) - (y.unit || 99)).slice(0, 300);
      return { result: { from, to, count: list.length, bookings: list.map(b => summary(b, C, ctx.origin)) }, detail: `${from}–${to}${q ? ' · ' + q : ''}` };
    },
  },
  {
    name: 'get_booking', scope: 'read', title: 'One booking',
    description: 'Full details of one booking by its number or id: guest, unit, dates, sales channel, money (total, paid, balance), payment link, add-ons and its recent history.',
    input: { booking: REF }, required: ['booking'], rest: ['GET', '/bookings/{booking}'],
    async run(ctx, a) {
      const st = await ctx.state();
      const b = findBooking(st, a.booking);
      return { result: Object.assign(summary(b, Core.make(() => st), ctx.origin), { history: (b.log || []).slice(-10) }), target: b.num || b.id };
    },
  },
  {
    name: 'find_guest', scope: 'read', title: 'Find a guest',
    description: 'Look up a guest card by phone (best) or name: returning guest, VIP, blacklist, notes, and their bookings.',
    input: { phone: S('string', 'Phone number'), name: S('string', 'Part of the name') }, rest: ['GET', '/guests'],
    async run(ctx, a) {
      const k = Core.phoneKey(a.phone), n = String(a.name || '').trim().toLowerCase();
      if (!k && n.length < 2) fail(400, 'צריך phone או name (לפחות 2 אותיות)');
      const st = await ctx.state();
      const C = Core.make(() => st);
      const found = st.guests.filter(g => k ? Core.phoneKey(g.phone) === k : String(g.name || '').toLowerCase().includes(n)).slice(0, 20);
      return {
        result: {
          guests: found.map(g => ({
            id: g.id, name: g.name, phone: g.phone, email: g.email || '', vip: !!g.vip, blacklist: !!g.blacklist, blacklistReason: g.blReason || '', notes: g.notes || '',
            bookings: st.bookings.filter(b => b.guestId === g.id || (Core.phoneKey(b.guest && b.guest.phone) && Core.phoneKey(b.guest.phone) === Core.phoneKey(g.phone)))
              .sort((x, y) => y.from.localeCompare(x.from)).slice(0, 20).map(b => summary(b, C, ctx.origin)),
          })),
        },
        detail: k ? 'טלפון' : n,
      };
    },
  },
  {
    name: 'create_booking', scope: 'book', title: 'Make a booking',
    description: 'Make a new booking for one unit. Refused when the unit is taken, too many guests, a day rule blocks it, or the guest is on the blacklist (the manager decides those). Status is "pending" unless you send "confirmed". Returns the booking with its number and payment link for the deposit.',
    input: {
      unit: S('integer', 'Unit 1-7'), from: DATE('Arrival YYYY-MM-DD'), to: DATE('Departure YYYY-MM-DD'),
      adults: S('integer', 'Adults (default 2)'), children: S('integer', 'Children up to 12 (default 0)'), guest: GUEST,
      salesChannel: S('string', `Sales channel: bot (default), ${Object.keys(SOURCE_TEXT).filter(k => k !== 'bot').join(', ')}. Only "booking" uses the Booking.com price list`),
      origin: S('string', 'Where the guest came from, e.g. וואטסאפ, אתר הבית, גוגל (see get_info origins)'),
      status: S('string', 'pending (default) or confirmed'), breakfast: S('boolean', 'Add breakfast for everyone, every morning'),
      notes: S('string', 'Internal note for the manager'), guestNotes: S('string', 'Note from/for the guest'),
    },
    required: ['unit', 'from', 'to', 'guest'], rest: ['POST', '/bookings'],
    async run(ctx, a) {
      dates(a);
      const st = await ctx.state();
      const unit = int(a.unit, 1, 7, 'unit');
      const g = a.guest || {};
      const name = String(g.name || '').trim().slice(0, 80), phone = String(g.phone || '').trim().slice(0, 30);
      if (name.length < 2) fail(400, 'צריך שם אורח (guest.name)');
      if (!Core.phoneKey(phone)) fail(400, 'צריך טלפון תקין של האורח (guest.phone)');
      const source = a.salesChannel || 'bot';
      if (!SOURCE_TEXT[source]) fail(400, `salesChannel הוא אחד מאלה: ${SOURCE_LIST}`);
      const status = a.status || 'pending';
      if (!['pending', 'confirmed'].includes(status)) fail(400, 'הזמנה חדשה היא pending או confirmed');
      const known = st.guests.find(x => Core.phoneKey(x.phone) === Core.phoneKey(phone));
      if (known && known.blacklist) fail(403, 'האורח ברשימה השחורה. רק המנהל יכול להזמין עבורו.');
      const adults = int(a.adults, 1, 20, 'adults', 2), children = int(a.children, 0, 20, 'children', 0);
      const n = D.diff(a.from, a.to);
      const b = {
        id: ctx.newId('b'), kind: 'stay', source, status, unit, from: a.from, to: a.to, adults, children, infants: 0,
        guest: { name, phone, email: String(g.email || '').trim().slice(0, 120), idNo: '' },
        notes: String(a.notes || '').slice(0, 2000), custNotes: String(a.guestNotes || '').slice(0, 2000),
        priceOverride: null, depositPct: st.settings.depositPct ?? 30, discount: 0, discountType: 'sum', vatExempt: false,
        addons: [], payments: [], card: null, cardRequest: null, invoices: [], signature: null,
        reminders: { confirm: true, deposit: true, arrival: true, checkin: true, review: false },
        checkinTime: st.settings.checkinTime || '15:00', checkoutTime: st.settings.checkoutTime || '11:00',
        lang: 'he', terms: null, origin: String(a.origin || ORIGIN_OF[source]).slice(0, 40), agent: '', car: '', files: [], groupId: null, voucher: '', cards: [], requests: [], charges: [],
        extRef: null, createdAt: ctx.nowIso(), log: [{ at: ctx.nowText(), text: `נוצרה ע״י הסוכן ״${ctx.key.name}״` }],
      };
      if (a.breakfast === true || a.breakfast === 'true') {
        const c = (st.addonCatalog || []).find(x => x.id === 'breakfast') || { id: 'breakfast', name: 'ארוחת בוקר', mode: 'person', adult: 85, child: 45, dayWord: 'בקרים' };
        b.addons.push({ lid: ctx.newId('l'), addonId: c.id, name: c.name, mode: c.mode, adult: c.adult || 0, child: c.child || 0, price: c.price || 0, dayWord: c.dayWord || 'בקרים', adults, children, days: n, qty: 1 });
      }
      const C = Core.make(() => st);
      const no = blockers(C, b);
      if (no.length) fail(409, `אי אפשר להזמין: ${no.join('; ')}`, { reasons: no });
      const guestCard = Core.linkGuest(st, b, ctx.newId);
      const r = await ctx.save({ bookings: { [b.id]: b } });
      if (r.rejected && r.rejected.length) fail(409, `אי אפשר להזמין: ${r.rejected[0].error}`);
      if (guestCard) await ctx.save({ guests: { [guestCard.id]: guestCard } });
      const fresh = await ctx.state(true);
      const saved = fresh.bookings.find(x => x.id === b.id);
      return { result: Object.assign(summary(saved, Core.make(() => fresh), ctx.origin), { warnings: r.warnings || [] }), target: saved.num || saved.id, detail: `יחידה ${unit} · ${a.from}–${a.to} · ${name}` };
    },
  },
  {
    name: 'update_booking', scope: 'edit', title: 'Change a booking',
    description: 'Change an existing booking. Send only the fields to change: status (pending, confirmed, checkedin, checkedout; to cancel use cancel_booking), salesChannel, origin, guest details, number of guests, notes, or unit and dates. New dates or unit are checked like a new booking. Bookings from Booking.com: only status, origin and notes can be changed here.',
    input: {
      booking: REF, status: S('string', 'pending | confirmed | checkedin | checkedout'),
      salesChannel: S('string', SOURCE_LIST), origin: S('string', 'Where the guest came from'), guest: GUEST,
      adults: S('integer', 'Adults'), children: S('integer', 'Children'), unit: S('integer', 'Move to unit 1-7'),
      from: DATE('New arrival'), to: DATE('New departure'), notes: S('string', 'Internal note (replaces the old one)'), guestNotes: S('string', 'Note for the guest (replaces the old one)'),
    },
    required: ['booking'], rest: ['PATCH', '/bookings/{booking}'],
    async run(ctx, a) {
      const st = await ctx.state();
      const old = findBooking(st, a.booking);
      if (old.status === 'cancelled') fail(409, 'ההזמנה מבוטלת. רק המנהל יכול להחזיר אותה.');
      if (old.kind === 'block') fail(403, 'זו חסימה של המנהל, לא הזמנה');
      const b = JSON.parse(JSON.stringify(old));
      const changed = [];
      const set = (field, value, label) => { if (value !== undefined && JSON.stringify(b[field]) !== JSON.stringify(value)) { b[field] = value; changed.push(label); } };
      const channel = Core.isChannel(old);
      const moving = ['unit', 'from', 'to', 'adults', 'children', 'salesChannel'].filter(f => a[f] != null && a[f] !== '');
      if (channel && moving.length) fail(403, 'הזמנה מבוקינג משנים בבוקינג. כאן אפשר לשנות רק סטטוס, מקור והערות.');
      if (a.status != null) {
        if (a.status === 'cancelled') fail(400, 'לביטול יש cancel_booking');
        if (!Core.STATUSES[a.status]) fail(400, `סטטוס לא מוכר: ${a.status}`);
        set('status', a.status, 'סטטוס');
      }
      if (a.salesChannel != null) { if (!SOURCE_TEXT[a.salesChannel]) fail(400, `salesChannel הוא אחד מאלה: ${SOURCE_LIST}`); set('source', a.salesChannel, 'ערוץ מכירה'); }
      if (a.origin != null) set('origin', String(a.origin).slice(0, 40), 'מקור');
      if (a.notes != null) set('notes', String(a.notes).slice(0, 2000), 'הערה פנימית');
      if (a.guestNotes != null) set('custNotes', String(a.guestNotes).slice(0, 2000), 'הערה לאורח');
      if (a.guest && typeof a.guest === 'object') {
        const g = Object.assign({}, b.guest);
        if (a.guest.name != null) { if (String(a.guest.name).trim().length < 2) fail(400, 'שם אורח קצר מדי'); g.name = String(a.guest.name).trim().slice(0, 80); }
        if (a.guest.phone != null) { if (!Core.phoneKey(a.guest.phone)) fail(400, 'טלפון לא תקין'); g.phone = String(a.guest.phone).trim().slice(0, 30); }
        if (a.guest.email != null) g.email = String(a.guest.email).trim().slice(0, 120);
        set('guest', g, 'פרטי אורח');
      }
      set('adults', int(a.adults, 1, 20, 'adults'), 'מבוגרים');
      set('children', int(a.children, 0, 20, 'children'), 'ילדים');
      const newDates = (a.from && a.from !== old.from) || (a.to && a.to !== old.to);
      if (newDates) { const f = a.from || old.from, t = a.to || old.to; dates({ from: f, to: t }); set('from', f, 'תאריכים'); set('to', t, 'תאריכים'); }
      if (a.unit != null && a.unit !== '') set('unit', int(a.unit, 1, 7, 'unit'), 'יחידה');
      if (!changed.length) return { result: Object.assign(summary(old, Core.make(() => st), ctx.origin), { changed: [] }), target: old.num || old.id, detail: 'בלי שינוי' };
      const C = Core.make(() => st);
      const no = C.checkStay(b).filter(i => i[0] === 'err' || ((b.unit !== old.unit || newDates) && Core.RULE_CODES.includes(i[1]))).map(i => i[2]);
      if (no.length) fail(409, `אי אפשר לשנות: ${no.join('; ')}`, { reasons: no });
      // The guests on each add-on line follow the booking (as on the booking page).
      for (const x of b.addons || []) if (x.mode === 'person') { if (a.adults != null) x.adults = b.adults; if (a.children != null) x.children = b.children; if (newDates && b.kind === 'stay') x.days = D.diff(b.from, b.to); }
      const what = [...new Set(changed)];
      b.log = (b.log || []).concat({ at: ctx.nowText(), text: `שונה ע״י הסוכן ״${ctx.key.name}״: ${what.join(', ')}` });
      const r = await ctx.save({ bookings: { [b.id]: b } });
      if (r.rejected && r.rejected.length) fail(409, `אי אפשר לשנות: ${r.rejected[0].error}`);
      const fresh = await ctx.state(true);
      const saved = fresh.bookings.find(x => x.id === b.id);
      return { result: Object.assign(summary(saved, Core.make(() => fresh), ctx.origin), { changed: what, warnings: r.warnings || [] }), target: saved.num || saved.id, detail: what.join(', ') };
    },
  },
  {
    name: 'cancel_booking', scope: 'cancel', title: 'Cancel a booking',
    description: 'Cancel a booking (the unit becomes free again). Nothing is deleted: the booking stays, marked cancelled, with the reason in its history. Bookings from Booking.com are cancelled in Booking.com, not here.',
    input: { booking: REF, reason: S('string', 'Why it is cancelled') }, required: ['booking'], rest: ['POST', '/bookings/{booking}/cancel'],
    async run(ctx, a) {
      const st = await ctx.state();
      const old = findBooking(st, a.booking);
      if (old.kind === 'block') fail(403, 'זו חסימה של המנהל, לא הזמנה');
      if (old.status === 'cancelled') return { result: Object.assign(summary(old, Core.make(() => st), ctx.origin), { alreadyCancelled: true }), target: old.num || old.id, detail: 'כבר מבוטלת' };
      if (Core.isChannel(old)) fail(403, 'הזמנה מבוקינג מבטלים בבוקינג, והביטול יגיע ליומן לבד.');
      const b = JSON.parse(JSON.stringify(old));
      b.status = 'cancelled';
      const reason = String(a.reason || '').trim().slice(0, 300);
      b.log = (b.log || []).concat({ at: ctx.nowText(), text: `בוטלה ע״י הסוכן ״${ctx.key.name}״${reason ? `: ${reason}` : ''}` });
      const r = await ctx.save({ bookings: { [b.id]: b } });
      if (r.rejected && r.rejected.length) fail(409, r.rejected[0].error);
      const fresh = await ctx.state(true);
      return { result: summary(fresh.bookings.find(x => x.id === b.id), Core.make(() => fresh), ctx.origin), target: b.num || b.id, detail: reason || 'בלי סיבה' };
    },
  },
];

/* ---------- running an action: permission check + action log ---------- */
async function writeLog(db, key, via, action, ok, target, detail) {
  try {
    await db.batch([
      db.prepare('INSERT INTO agent_log (at, key_id, key_name, via, action, target, ok, detail) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
        .bind(new Date().toISOString(), key ? key.id : null, key ? key.name : null, via, action, target == null ? null : String(target), ok ? 1 : 0, detail ? String(detail).slice(0, 300) : null),
      db.prepare('DELETE FROM agent_log WHERE id <= (SELECT MAX(id) FROM agent_log) - ?').bind(LOG_KEEP),
    ]);
  } catch (e) { console.error('agent log', e); }
}
function context(deps, key) {
  let st = null;
  return Object.assign({}, deps, {
    key,
    async state(fresh) { if (!st || fresh) st = await loadState(deps.db, { logLimit: 0 }); return st; },
  });
}
// Coerce query-string values to the types the action expects.
function coerce(tool, args) {
  const out = {};
  for (const [k, v] of Object.entries(args || {})) {
    const p = tool.input[k];
    if (p && p.type === 'integer' && typeof v === 'string' && v !== '') out[k] = /^-?\d+$/.test(v) ? +v : v;
    else if (p && p.type === 'boolean' && typeof v === 'string') out[k] = v === 'true' || v === '1';
    else out[k] = v;
  }
  return out;
}
async function runTool(deps, key, via, tool, args) {
  if (!key.scopes.includes(tool.scope)) {
    await writeLog(deps.db, key, via, tool.name, false, null, `אין הרשאה (${tool.scope})`);
    fail(403, `למפתח הזה אין הרשאת ${tool.scope} (${SCOPES[tool.scope]}). המנהל יכול לתת אותה במסך "סוכנים ובוטים".`);
  }
  try {
    const r = await tool.run(context(deps, key), coerce(tool, args));
    await writeLog(deps.db, key, via, tool.name, true, r.target, r.detail);
    return r.result;
  } catch (e) {
    await writeLog(deps.db, key, via, tool.name, false, args && args.booking, e.message);
    throw e;
  }
}

/* ---------- door 1: REST ---------- */
const json = (data, status = 200, headers = {}) => new Response(JSON.stringify(data), { status, headers: Object.assign({ 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }, headers) });
const errJson = e => e instanceof AgentError
  ? json(Object.assign({ error: e.message }, e.data || {}), e.status, e.status === 401 ? { 'www-authenticate': 'Bearer realm="shavit-agents"' } : {})
  : (console.error(e), json({ error: 'תקלה בשרת: ' + (e && e.message) }, 500));

function matchRest(method, sub) {
  for (const t of TOOLS) {
    const [m, pattern] = t.rest;
    const re = new RegExp('^' + pattern.replace('{booking}', '([\\w-]+)') + '$');
    const hit = sub.match(re);
    if (hit && (m === method || (m === 'PATCH' && method === 'POST' && pattern === '/bookings/{booking}'))) return { tool: t, booking: hit[1] };
  }
  return null;
}

export function openapi(origin) {
  const paths = {};
  for (const t of TOOLS) {
    const [m, p] = t.rest;
    const params = [];
    if (p.includes('{booking}')) params.push({ name: 'booking', in: 'path', required: true, schema: { type: 'string' }, description: 'Booking number or id' });
    const op = { operationId: t.name, summary: t.title, description: `${t.description}\nPermission: ${t.scope}.`, responses: { 200: { description: 'OK' }, 400: { description: 'Bad input' }, 401: { description: 'Missing or wrong key' }, 403: { description: 'Not allowed for this key' }, 409: { description: 'Refused (taken, rule, ...)' } } };
    const props = Object.fromEntries(Object.entries(t.input).filter(([k]) => k !== 'booking'));
    if (m === 'GET') for (const [k, s] of Object.entries(props)) params.push({ name: k, in: 'query', required: (t.required || []).includes(k), schema: { type: s.type }, description: s.description });
    else op.requestBody = { required: true, content: { 'application/json': { schema: { type: 'object', properties: props, required: (t.required || []).filter(k => k !== 'booking') } } } };
    if (params.length) op.parameters = params;
    (paths['/api/agent/v1' + p] = paths['/api/agent/v1' + p] || {})[m.toLowerCase()] = op;
  }
  return {
    openapi: '3.1.0',
    info: { title: 'Shavit zimmers calendar: agent API', version: '1.0.0', description: 'Read availability, prices and bookings; make, change and cancel bookings. Every call needs an agent key (Authorization: Bearer shv_...). Answers and error messages are in Hebrew. The same actions are offered over MCP at /api/mcp.' },
    servers: [{ url: origin }],
    components: { securitySchemes: { agentKey: { type: 'http', scheme: 'bearer' } } },
    security: [{ agentKey: [] }],
    paths,
  };
}

export async function agentRest(request, deps) {
  const url = new URL(request.url);
  const sub = url.pathname.replace(/\/+$/, '').replace(/^\/api\/agent\/v1/, '');
  try {
    if (!/^\/api\/agent\/v1(\/|$)/.test(url.pathname)) fail(404, 'הכתובת לסוכנים היא /api/agent/v1');
    const key = await authAgent(request, deps.db);
    if (sub === '/openapi.json' && request.method === 'GET') return json(openapi(deps.origin));
    const hit = matchRest(request.method, sub);
    if (!hit) fail(404, 'אין כתובת כזו. רשימת הפעולות: GET /api/agent/v1');
    let args = Object.fromEntries(url.searchParams);
    if (request.method !== 'GET') {
      let b = {};
      const text = await request.text();
      if (text.trim()) { try { b = JSON.parse(text); } catch (e) { fail(400, 'גוף הבקשה אינו JSON תקין'); } }
      args = Object.assign(args, b);
    }
    if (hit.booking) args.booking = hit.booking;
    return json(await runTool(deps, key, 'api', hit.tool, args), hit.tool.name === 'create_booking' ? 201 : 200);
  } catch (e) { return errJson(e); }
}

/* ---------- door 2: MCP (Streamable HTTP, stateless, JSON answers) ---------- */
const PROTOCOLS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];
const INSTRUCTIONS = 'Bookings calendar of Shavit zimmers (צימרים שביט), a guesthouse with 7 units in Moshav Arbel, Israel. Dates are YYYY-MM-DD, Israel time; prices in ILS incl. VAT. Start with get_info. Use check_availability before create_booking. A booking is referred to by its number (e.g. 1012). Answers and errors are in Hebrew. Refusals (taken unit, day rules, blacklist) are final for agents: tell the guest the manager will get back to them.';
const rpc = (id, result) => ({ jsonrpc: '2.0', id, result });
const rpcErr = (id, code, message) => ({ jsonrpc: '2.0', id, error: { code, message } });
const toolDef = t => ({
  name: t.name, title: t.title, description: `${t.description} (permission: ${t.scope})`,
  inputSchema: { type: 'object', properties: t.input, required: t.required || [], additionalProperties: false },
  annotations: { title: t.title, readOnlyHint: t.scope === 'read', destructiveHint: t.scope === 'cancel', idempotentHint: t.scope === 'read', openWorldHint: false },
});

async function mcpOne(msg, deps, key) {
  if (!msg || msg.jsonrpc !== '2.0' || typeof msg.method !== 'string') return rpcErr(msg && msg.id !== undefined ? msg.id : null, -32600, 'Invalid Request');
  const isNote = msg.id === undefined || msg.id === null;
  const p = msg.params || {};
  if (isNote) return null; // notifications/initialized, cancelled, ...: nothing to answer
  switch (msg.method) {
    case 'initialize':
      return rpc(msg.id, {
        protocolVersion: PROTOCOLS.includes(p.protocolVersion) ? p.protocolVersion : PROTOCOLS[0],
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: 'shavit-calendar', title: 'יומן צימרים שביט', version: '1.0.0' },
        instructions: INSTRUCTIONS,
      });
    case 'ping': return rpc(msg.id, {});
    case 'tools/list': return rpc(msg.id, { tools: TOOLS.filter(t => key.scopes.includes(t.scope)).map(toolDef) });
    case 'tools/call': {
      const t = TOOLS.find(x => x.name === p.name);
      if (!t) return rpcErr(msg.id, -32602, `Unknown tool: ${p.name}`);
      try {
        const result = await runTool(deps, key, 'mcp', t, p.arguments || {});
        return rpc(msg.id, { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }], structuredContent: result, isError: false });
      } catch (e) {
        if (!(e instanceof AgentError)) console.error(e);
        const text = e instanceof AgentError ? e.message : 'תקלה בשרת: ' + (e && e.message);
        return rpc(msg.id, { content: [{ type: 'text', text }], isError: true });
      }
    }
    case 'resources/list': return rpc(msg.id, { resources: [] });
    case 'prompts/list': return rpc(msg.id, { prompts: [] });
    default: return rpcErr(msg.id, -32601, `Method not found: ${msg.method}`);
  }
}

export async function agentMcp(request, deps) {
  const url = new URL(request.url);
  const pathKey = (url.pathname.match(/^\/api\/mcp\/(shv_[0-9a-f]{40})\/?$/) || [])[1];
  if (request.method !== 'POST') return json({ error: 'MCP כאן עובד ב-POST בלבד (Streamable HTTP, בלי SSE)' }, 405, { allow: 'POST' });
  let key;
  try { key = await authAgent(request, deps.db, pathKey); } catch (e) { return errJson(e); }
  let body;
  try { body = JSON.parse(await request.text()); } catch (e) { return json(rpcErr(null, -32700, 'Parse error'), 400); }
  const batch = Array.isArray(body);
  const out = [];
  for (const m of batch ? body : [body]) { const r = await mcpOne(m, deps, key); if (r) out.push(r); }
  if (!out.length) return new Response(null, { status: 202 });
  return json(batch ? out : out[0]);
}
