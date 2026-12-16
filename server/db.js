/* D1 (SQLite) access: read the whole working state, and write pieces of it.
   7 units and a few thousand bookings fit easily in one read; if this grows,
   loadState can be limited to a date window. */
import '../public/js/core.js';

const Core = globalThis.ShavitCore;
const J = v => JSON.stringify(v);
const P = s => { try { return JSON.parse(s); } catch (e) { return null; } };
const nowIso = () => new Date().toISOString();

/* A change counter (settings key "rev"). Every write that the screens can see goes through
   withRev(db).batch, which adds one to it in the same batch. A screen that asks "anything new
   since rev N?" is answered from this one line instead of reading the whole database
   (about 17,500 rows with the real data; the free D1 plan allows 5 million row reads a day). */
const revStmt = db => db.prepare("INSERT INTO settings (key, value) VALUES ('rev', ?) ON CONFLICT(key) DO UPDATE SET value = CAST(CAST(settings.value AS INTEGER) + 1 AS TEXT)").bind(String(Date.now()));
export function withRev(raw) {
  if (!raw || raw.withRev) return raw;
  const w = {
    withRev: true, raw, bumps: 0,
    prepare: sql => raw.prepare(sql),
    batch: list => { if (!list.length) return raw.batch(list); w.bumps++; return raw.batch([...list, revStmt(raw)]).then(r => r.slice(0, list.length)); },
  };
  return w;
}
export async function readRev(db) {
  const raw = db.raw || db;
  let r = await raw.prepare("SELECT value FROM settings WHERE key = 'rev'").first();
  if (!r) { await revStmt(raw).run(); r = await raw.prepare("SELECT value FROM settings WHERE key = 'rev'").first(); }
  return +r.value;
}

export async function isEmpty(db) {
  const r = await db.prepare('SELECT COUNT(*) AS n FROM bookings').first();
  const p = await db.prepare('SELECT COUNT(*) AS n FROM rate_periods').first();
  return !(r && r.n) && !(p && p.n);
}

export async function loadState(db, { logLimit = 120 } = {}) {
  const all = sql => db.prepare(sql).all().then(r => r.results || []);
  const [bookings, guests, periods, prices, rules, notes, settings, log] = await Promise.all([
    all('SELECT data, pay_token, created_at FROM bookings'),
    all('SELECT data FROM guests'),
    all('SELECT data FROM rate_periods ORDER BY pos'),
    all('SELECT plan, unit, date, price, extra FROM day_prices'),
    all('SELECT unit, date, data FROM day_rules'),
    all('SELECT date, text FROM day_notes'),
    all('SELECT key, value FROM settings'),
    db.prepare('SELECT at, service, method, url, request, response FROM api_log ORDER BY id DESC LIMIT ?').bind(logLimit).all().then(r => r.results || []),
  ]);
  const set = Object.fromEntries(settings.map(r => [r.key, P(r.value)]));
  const ov = { direct: {}, booking: {} };
  for (const r of prices) {
    const o = {};
    if (r.price != null) o.price = r.price;
    if (r.extra != null) o.extra = r.extra;
    ov[r.plan][`${r.unit}|${r.date}`] = o;
  }
  return {
    v: 5,
    bookings: bookings.map(r => Object.assign(P(r.data), { payToken: r.pay_token, createdAt: P(r.data).createdAt || r.created_at })),
    guests: guests.map(r => P(r.data)),
    periods: periods.map(r => P(r.data)),
    ov,
    rules: Object.fromEntries(rules.map(r => [`${r.unit}|${r.date}`, P(r.data)])),
    notes: Object.fromEntries(notes.map(r => [r.date, r.text])),
    settings: set.settings || { payProvider: 'zcredit', depositPct: 30 },
    addonCatalog: set.addonCatalog || [],
    wholeClosed: set.wholeClosed || {},
    apiLog: log.map(r => ({ at: r.at, service: r.service, method: r.method, url: r.url, request: P(r.request), response: P(r.response) })),
  };
}

/* Statement builders. Callers collect them and run one db.batch (all-or-nothing). */
export const W = {
  units: db => Core.UNITS.map(u => db.prepare('INSERT INTO units (id, name, type, base_guests, max_guests) VALUES (?, ?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET name=excluded.name, type=excluded.type, base_guests=excluded.base_guests, max_guests=excluded.max_guests')
    .bind(u.id, u.name, u.type, u.base, u.max)),
  booking: (db, b) => {
    const data = Object.assign({}, b);
    delete data.isNew;
    return db.prepare(`INSERT INTO bookings (id, kind, status, source, unit, date_from, date_to, guest_id, ext_ref, beds24_id, pay_token, data, created_at, updated_at, group_id)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET kind=excluded.kind, status=excluded.status, source=excluded.source, unit=excluded.unit, date_from=excluded.date_from,
        date_to=excluded.date_to, guest_id=excluded.guest_id, ext_ref=excluded.ext_ref, beds24_id=excluded.beds24_id, pay_token=excluded.pay_token, data=excluded.data, updated_at=excluded.updated_at, group_id=excluded.group_id`)
      .bind(b.id, b.kind, b.status, b.source, b.unit || null, b.from, b.to, b.guestId || null, b.extRef || null, b.beds24Id || null, b.payToken || null, J(data), b.createdAt || nowIso(), nowIso(), b.groupId || null);
  },
  deleteBooking: (db, id) => db.prepare('DELETE FROM bookings WHERE id = ?').bind(id),
  guest: (db, g) => db.prepare(`INSERT INTO guests (id, phone_key, name, blacklist, data, updated_at) VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET phone_key=excluded.phone_key, name=excluded.name, blacklist=excluded.blacklist, data=excluded.data, updated_at=excluded.updated_at`)
    .bind(g.id, Core.phoneKey(g.phone) || null, g.name || '', g.blacklist ? 1 : 0, J(g), nowIso()),
  deleteGuest: (db, id) => db.prepare('DELETE FROM guests WHERE id = ?').bind(id),
  note: (db, date, text) => text == null || text === ''
    ? db.prepare('DELETE FROM day_notes WHERE date = ?').bind(date)
    : db.prepare('INSERT INTO day_notes (date, text) VALUES (?, ?) ON CONFLICT(date) DO UPDATE SET text=excluded.text').bind(date, String(text)),
  rule: (db, key, r) => {
    const [unit, date] = key.split('|');
    const clean = r && Object.fromEntries(Object.entries(r).filter(([k, v]) => v != null && v !== false && k !== 'minFromPeriod'));
    return !clean || !Object.keys(clean).length
      ? db.prepare('DELETE FROM day_rules WHERE unit = ? AND date = ?').bind(+unit, date)
      : db.prepare('INSERT INTO day_rules (unit, date, data) VALUES (?, ?, ?) ON CONFLICT(unit, date) DO UPDATE SET data=excluded.data').bind(+unit, date, J(clean));
  },
  price: (db, plan, key, o) => {
    const [unit, date] = key.split('|');
    return !o || (o.price == null && o.extra == null)
      ? db.prepare('DELETE FROM day_prices WHERE plan = ? AND unit = ? AND date = ?').bind(plan, +unit, date)
      : db.prepare('INSERT INTO day_prices (plan, unit, date, price, extra) VALUES (?, ?, ?, ?, ?) ON CONFLICT(plan, unit, date) DO UPDATE SET price=excluded.price, extra=excluded.extra')
        .bind(plan, +unit, date, o.price ?? null, o.extra ?? null);
  },
  periods: (db, list) => [db.prepare('DELETE FROM rate_periods'), ...list.map((p, i) => db.prepare('INSERT INTO rate_periods (id, pos, data) VALUES (?, ?, ?)').bind(p.id, i, J(p)))],
  setting: (db, key, value) => db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').bind(key, J(value)),
  log: (db, e) => db.prepare('INSERT INTO api_log (at, service, method, url, request, response) VALUES (?, ?, ?, ?, ?, ?)').bind(e.at, e.service, e.method, e.url, J(e.request ?? null), J(e.response ?? null)),
  trimLog: db => db.prepare('DELETE FROM api_log WHERE id NOT IN (SELECT id FROM api_log ORDER BY id DESC LIMIT 1000)'),
  clearLog: db => db.prepare('DELETE FROM api_log'),
};

// Replace everything with a given state (first run, or "reset sample data").
export function importStatements(db, st) {
  const out = [
    ...['bookings', 'guests', 'day_prices', 'day_rules', 'day_notes', 'payment_events', 'channel_events'].map(t => db.prepare(`DELETE FROM ${t}`)),
    // The phones' alert keys and the login counter stay (they are not sample data).
    db.prepare("DELETE FROM settings WHERE key NOT IN ('pushKeys', 'pushSubs', 'authFails')"),
    ...W.units(db),
    ...W.periods(db, st.periods || []),
    ...(st.guests || []).map(g => W.guest(db, g)),
    ...(st.bookings || []).map(b => W.booking(db, b)),
    ...Object.entries(st.notes || {}).map(([d, t]) => W.note(db, d, t)),
    ...Object.entries(st.rules || {}).map(([k, r]) => W.rule(db, k, r)),
    ...['direct', 'booking'].flatMap(pl => Object.entries((st.ov || {})[pl] || {}).map(([k, o]) => W.price(db, pl, k, o))),
    W.setting(db, 'settings', st.settings || { payProvider: 'zcredit', depositPct: 30 }),
    W.setting(db, 'addonCatalog', st.addonCatalog || []),
    W.setting(db, 'wholeClosed', st.wholeClosed || {}),
  ];
  return out;
}
