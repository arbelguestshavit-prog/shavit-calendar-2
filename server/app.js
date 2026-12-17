/* The server: one handler for /api/* and /pay/*, run by Cloudflare Pages
   Functions (functions/) or by the local node runner (server/dev.mjs).
   All outside services go through providers.js, which is MOCK ONLY until the
   manager approves real connections. */
import { exportAll, restoreAll, noteDownload, fileName as backupFileName } from './backup.js';
import '../public/js/core.js';
import '../public/js/providers.js';
import { loadState, isEmpty, importStatements, W, withRev, readRev } from './db.js';
import { payPage, simplePage, introPage } from './pay-page.js';
import { beds24Live, Beds24Error } from './beds24-live.js';
import { zcreditLive, icountLive, zcMode, icMode, sessions as paySessions, PayError } from './pay-live.js';
import * as Push from './push.js';
import { runTaskAlerts, taskNext, pushOpts } from './alerts.js';
import { planBonPull, HASH_COLS } from './bon-pull.js';
import { agentRest, agentMcp, listKeys, createKey, revokeKey, readLog, SCOPES, AgentError } from './agents.js';

const Core = globalThis.ShavitCore;
const D = Core.dates;
const clone = o => JSON.parse(JSON.stringify(o));
const newId = p => p + Math.random().toString(36).slice(2, 8).padEnd(6, '0');
const newToken = () => Array.from({ length: 3 }, () => Math.random().toString(36).slice(2, 9)).join('');
const nowIso = () => new Date().toISOString();
function nowText(d = new Date()) {
  try {
    const f = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Jerusalem', day: 'numeric', month: 'numeric', year: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(d);
    const g = t => f.find(x => x.type === t).value;
    return `${+g('day')}.${+g('month')}.${g('year')} ${g('hour')}:${g('minute')}`;
  } catch (e) { return d.toISOString().slice(0, 16).replace('T', ' '); }
}

class HttpError extends Error { constructor(status, message, data) { super(message); this.status = status; this.data = data; } }
const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });
const html = (body, status = 200) => new Response(body, { status, headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' } });
async function body(req) { try { return await req.json(); } catch (e) { throw new HttpError(400, 'גוף הבקשה אינו JSON תקין'); } }

/* ---------- outside services (mock only) ---------- */
function services(env, db, origin, st) {
  const mode = env.INTEGRATIONS || 'mock';
  if (mode !== 'mock') throw new HttpError(503, 'חיבורים אמיתיים עוד לא אושרו. INTEGRATIONS חייב להיות "mock".');
  const log = e => db.batch([W.log(db, e)]);
  const svc = globalThis.ShavitProviders.make({ now: nowText, base: origin, settings: () => (st && st.settings) || {}, log });
  // Beds24 alone may be real (BEDS24_MODE "read" or "live"); everything else stays simulated.
  if ((env.BEDS24_MODE || 'mock') !== 'mock') {
    svc.beds24 = beds24Live({ env, db, mock: svc.beds24, log, now: nowText, fetchImpl: typeof env.BEDS24_FETCH === 'function' ? env.BEDS24_FETCH : undefined });
  }
  // Card clearing (Z-Credit) and invoices (iCount) may be real too, each by its own switch (server/pay-live.js).
  const payFetch = typeof env.PAY_FETCH === 'function' ? env.PAY_FETCH : undefined;
  if (zcMode(env) !== 'mock') svc.zcredit = zcreditLive({ env, db, mock: svc.zcredit, log, now: nowText, base: origin, fetchImpl: payFetch });
  if (icMode(env) !== 'mock') svc.icount = icountLive({ env, mock: svc.icount, log, now: nowText, fetchImpl: payFetch });
  return svc;
}

/* ---------- checking incoming bookings ---------- */
const KINDS = ['stay', 'block', 'meal'], STATUSES = Object.keys(Core.STATUSES);
function cleanBooking(b) {
  if (!b || typeof b !== 'object' || !b.id) throw new HttpError(400, 'הזמנה בלי מזהה');
  if (!KINDS.includes(b.kind)) throw new HttpError(400, `סוג הזמנה לא מוכר: ${b.kind}`);
  if (!STATUSES.includes(b.status)) throw new HttpError(400, `סטטוס לא מוכר: ${b.status}`);
  if (!D.isDate(b.from) || !D.isDate(b.to)) throw new HttpError(400, 'תאריך לא תקין');
  if (b.unit != null && !Core.UNITS.some(u => u.id === +b.unit)) throw new HttpError(400, `אין יחידה ${b.unit}`);
  b.unit = b.unit == null || b.unit === '' ? null : +b.unit;
  b.source = Core.sourceOf(b);
  for (const k of ['addons', 'payments', 'invoices', 'log']) if (!Array.isArray(b[k])) b[k] = [];
  b.guest = Object.assign({ name: '', phone: '', email: '', idNo: '' }, b.guest || {});
  delete b.isNew;
  return b;
}
// Payments, invoices and a card that arrived from the payment provider are
// kept even if the screen that saves the booking had an older copy.
function mergeBooking(old, b) {
  if (!old) return b;
  const k = x => x.id || JSON.stringify([x.amount, x.at, x.ref, x.docnum]);
  for (const f of ['payments', 'invoices']) {
    const have = new Set(b[f].map(k));
    for (const x of old[f] || []) if (x.gw && !have.has(k(x))) b[f].push(x);
  }
  if (!b.card && old.card && old.card.gw) b.card = old.card;
  const hv = new Set(b.log.map(x => x.at + x.text));
  for (const x of old.log || []) if (!hv.has(x.at + x.text)) b.log.push(x);
  b.sent = Object.assign({}, old.sent || {}, b.sent || {});
  b.tasks = Core.tasks.merge(old.tasks, b.tasks);
  b.payToken = b.payToken || old.payToken;
  b.createdAt = old.createdAt || b.createdAt;
  return b;
}

/* ---------- channel manager: push what changed to Booking.com (via Beds24, mocked) ---------- */
const holds = b => b && (b.kind === 'stay' || b.kind === 'block') && b.unit;
function nightsOf(b) { return holds(b) ? D.range(b.from, D.diff(b.from, b.to)).map(d => `${b.unit}|${d}`) : []; }
async function pushChannel(st, keys, svc) {
  const today = D.todayIL(), last = D.add(today, 500);
  const C = Core.make(() => st);
  /* "כל המתחם" (unit 0) is closed whenever any unit is taken: a change on any unit's day is also
     sent for the whole compound, and closing the whole compound by hand closes every unit that day.
     Unit 0 is sent only once it has a Beds24 room. */
  const hasWhole = !!Core.beds24.roomId(0, st.settings);
  const all = new Set();
  for (const k of keys) {
    const [u, d] = k.split('|');
    if (+u === 0) { for (const x of Core.UNITS) all.add(`${x.id}|${d}`); if (hasWhole) all.add(`0|${d}`); }
    else { all.add(`${+u}|${d}`); if (hasWhole) all.add(`0|${d}`); }
  }
  const changes = [...all].map(k => k.split('|')).filter(([u, d]) => (+u > 0 || hasWhole) && d >= today && d <= last)
    .sort((a, b) => a[0] - b[0] || a[1].localeCompare(b[1])).map(([u, d]) => C.channelDay(+u, d));
  for (let i = 0; i < changes.length; i += 300) await svc.beds24.pushCalendar(changes.slice(i, i + 300));
  return changes.length;
}
/* ---------- Beds24 outbox: what could not be sent is kept and sent again ----------
   The calendar is saved first. If Beds24 then fails (down, 429 credit limit, timeout), the
   days and bookings that were not sent are kept in the settings table (key beds24Outbox)
   and sent again with the next save, with a booking that comes in, or when a screen asks
   for fresh data (at most once a minute). Nothing is ever dropped silently. */
const OUTBOX = 'beds24Outbox', RETRY_MS = 60000, PULL_MS = 10 * 60000;
const emptyBox = () => ({ keys: [], bookings: [], error: '', failedAt: '', tries: 0, lastOk: '', pullAt: '', lastPull: '', pullError: '', rolled: '', pullSeen: {}, timerAt: '' });
async function readOutbox(db) {
  const r = await db.prepare('SELECT value FROM settings WHERE key = ?').bind(OUTBOX).first();
  try { return Object.assign(emptyBox(), r ? JSON.parse(r.value) : {}); } catch (e) { return emptyBox(); }
}
const writeOutbox = (db, box) => W.setting(db, OUTBOX, box).run();
const ago = iso => iso ? Date.now() - Date.parse(iso) : Infinity;
// Sends days (and changed Booking.com bookings) to the channel manager. Never throws for a
// Beds24 failure: the unsent part goes to the outbox. `force` skips the one-minute wait.
async function sendToChannel(db, st, svc, keys = [], bookingIds = [], { force = true, now = false } = {}) {
  const box = await readOutbox(db);
  const allKeys = [...new Set([...box.keys, ...keys])], ids = [...new Set([...box.bookings, ...bookingIds])];
  if (!allKeys.length && !ids.length) return { sent: 0, pending: 0, error: '' };
  const waiting = box.keys.length || box.bookings.length;
  if (waiting && !force && ago(box.failedAt) < RETRY_MS) return { sent: 0, pending: allKeys.length + ids.length, error: box.error };
  if (!now && waiting && ago(box.failedAt) < RETRY_MS && /\b429\b/.test(box.error)) { // credit limit: do not hammer Beds24
    await writeOutbox(db, Object.assign(box, { keys: allKeys, bookings: ids }));
    return { sent: 0, pending: allKeys.length + ids.length, error: box.error };
  }
  try {
    const sent = await pushChannel(st, allKeys, svc);
    // A whole-compound order is one booking at Beds24: sent once, not once per unit.
    const done = new Set();
    for (const id of ids) {
      const b = st.bookings.find(x => x.id === id);
      if (!b || b.source !== 'booking' || b.kind !== 'stay') continue;
      if (b.whole && b.beds24Id) { if (done.has(b.beds24Id)) continue; done.add(b.beds24Id); }
      await svc.beds24.updateBooking(b);
    }
    if (waiting || box.error) await writeOutbox(db, Object.assign(box, { keys: [], bookings: [], error: '', failedAt: '', tries: 0, lastOk: nowIso() }));
    return { sent, pending: 0, error: '' };
  } catch (e) {
    const error = String((e && e.message) || e).slice(0, 300);
    await writeOutbox(db, Object.assign(box, { keys: allKeys, bookings: ids, error, failedAt: nowIso(), tries: (box.tries || 0) + 1 }));
    return { sent: 0, pending: allKeys.length + ids.length, error };
  }
}
// What the screens show about the channel connection.
async function channelInfo(db, env) {
  const mode = env.BEDS24_MODE || 'mock', box = await readOutbox(db);
  return { mode, pending: box.keys.length + box.bookings.length, error: box.error, failedAt: box.failedAt, lastOk: box.lastOk, lastPull: box.lastPull, pullError: box.pullError, timer: ago(box.timerAt) < 20 * 60000 };
}
// Background upkeep, started when a screen asks for fresh data: send what is waiting, pull
// bookings whose notification was missed (every 10 minutes), and once a day send the days
// at the far end of the year so the calendar at Beds24 never runs out.
export async function upkeep(db, env, origin, { timer = false } = {}) {
  db = withRev(db);
  const real = (env.BEDS24_MODE || 'mock') !== 'mock';
  let box = await readOutbox(db);
  // The timer Worker leaves a mark, so the screens can say that upkeep runs even when they are closed.
  if (timer && ago(box.timerAt) >= 10 * 60000) await writeOutbox(db, Object.assign(box, { timerAt: nowIso() }));
  if ((box.keys.length || box.bookings.length) && ago(box.failedAt) >= RETRY_MS) {
    const st = await loadState(db, { logLimit: 0 });
    await sendToChannel(db, st, services(env, db, origin, st), [], [], { force: true });
  }
  if (!real) return;
  box = await readOutbox(db);
  if (ago(box.pullAt) >= PULL_MS) await pullMissed(db, env, origin).catch(() => null);
  const today = D.todayIL();
  if (env.BEDS24_MODE === 'live' && box.rolled !== today) {
    box = await readOutbox(db);
    await writeOutbox(db, Object.assign(box, { rolled: today }));
    if (box.rolled) { // not on the very first run: the full sync already covered the year
      const st = await loadState(db, { logLimit: 0 });
      const keys = D.range(D.add(today, 358), 8).flatMap(d => Core.UNITS.map(u => `${u.id}|${d}`));
      await sendToChannel(db, st, services(env, db, origin, st), keys, []);
    }
  }
}
// Bookings changed at Beds24 since yesterday (a safety net for a missed notification).
// A booking we already have unchanged is skipped without writing anything.
// A short fingerprint of what Beds24 sent, to notice "exactly the same as last time" cheaply.
const fingerprint = x => { const t = JSON.stringify(x); let h = 5381; for (let i = 0; i < t.length; i++) h = ((h << 5) + h + t.charCodeAt(i)) | 0; return `${t.length}.${h}`; };
async function pullMissed(db, env, origin, { record = false } = {}) {
  const started = nowIso();
  const box0 = await readOutbox(db), seen = box0.pullSeen || {};
  await writeOutbox(db, Object.assign(box0, { pullAt: started })); // marks the pull as running, so screens do not start it twice
  try {
    // Asking Beds24 needs only the settings line. The whole calendar (about 17,500 rows) is read
    // only when Beds24 sent a booking that differs from what it sent at the last pull.
    const set = await db.prepare("SELECT value FROM settings WHERE key = 'settings'").first();
    let settings = {}; try { settings = (set && JSON.parse(set.value)) || {}; } catch (e) { /* defaults */ }
    const r = await services(env, db, origin, { settings }).beds24.getBookings(D.add(D.todayIL(), -1));
    const results = [], now = {};
    let st = null;
    for (const x of (r && r.data) || []) {
      if (x.propertyId != null && +x.propertyId !== +Core.beds24.propertyId) continue;
      const fp = fingerprint(x);
      if (!record && x.id != null && seen[x.id] === fp) { now[x.id] = fp; results.push({ ok: true, action: 'unchanged', same: true }); continue; }
      st = st || await loadState(db, { logLimit: 0 });
      const res = await channelIn(db, env, origin, x, 'pull', st);
      if (res.action !== 'unchanged') st = null; // the calendar changed: read it again for the next one
      if (x.id != null) now[x.id] = fp;
      results.push(res);
    }
    const changed = results.filter(x => x.action !== 'unchanged' && x.action !== 'ignored').length;
    // The automatic pull writes an event only when it found something, so the list stays readable.
    if (record || changed) await db.prepare('INSERT INTO channel_events (received_at, source, payload, result) VALUES (?, ?, ?, ?)').bind(nowIso(), 'pull', '{}', JSON.stringify({ count: results.length, changed })).run();
    await writeOutbox(db, Object.assign(await readOutbox(db), { pullAt: started, lastPull: started, pullError: '', pullSeen: now }));
    return { ok: true, count: results.length, changed, results };
  } catch (e) {
    await writeOutbox(db, Object.assign(await readOutbox(db), { pullAt: started, pullError: String((e && e.message) || e).slice(0, 300) }));
    throw e;
  }
}

function periodKeys(oldP, newP) {
  const today = D.todayIL(), last = D.add(today, 365);
  const byId = l => Object.fromEntries((l || []).map(p => [p.id, JSON.stringify(p)]));
  const a = byId(oldP), b = byId(newP), keys = [];
  for (const id of new Set([...Object.keys(a), ...Object.keys(b)])) {
    if (a[id] === b[id]) continue;
    for (const s of [a[id], b[id]]) {
      if (!s) continue;
      const p = JSON.parse(s), from = p.from > today ? p.from : today, to = p.to < last ? p.to : last;
      for (const d of D.range(from, D.diff(from, to) + 1)) for (const u of Core.UNITS) keys.push(`${u.id}|${d}`);
    }
  }
  return keys;
}

/* ---------- POST /api/sync: the screens send only what changed ---------- */
async function sync(db, env, ch, origin) {
  db = withRev(db);
  const prevRev = await readRev(db), bumps0 = db.bumps;
  const st = await loadState(db, { logLimit: 0 });
  const next = clone(st);
  const stm = [], keys = [], toBeds24 = [];
  const C = Core.make(() => next);
  const warnings = [], rejected = [], adjusted = [];
  // Real data: nothing is ever deleted (a booking is cancelled, never removed). A save that tries to
  // delete is refused whole, so a confused screen can never wipe the calendar.
  if (env.DEMO_MODE !== '1') {
    const gone = Object.values(ch.bookings || {}).filter(v => v === null).length + Object.values(ch.guests || {}).filter(v => v === null).length;
    if (gone) throw new HttpError(409, 'ביומן האמיתי לא מוחקים הזמנות או אורחים. שום דבר לא נשמר מהשינוי הזה.');
  }
  // Each booking is checked on its own: one bad booking is refused alone and
  // every other change in the same save still goes in.
  for (const [id, raw] of Object.entries(ch.bookings || {})) {
    const i = next.bookings.findIndex(x => x.id === id), old = i >= 0 ? next.bookings[i] : null;
    if (raw === null) { if (old) { next.bookings.splice(i, 1); stm.push(W.deleteBooking(db, id)); keys.push(...nightsOf(old)); } continue; }
    let b;
    try { b = mergeBooking(old ? clone(old) : null, cleanBooking(Object.assign({}, raw, { id }))); }
    catch (e) { if (e instanceof HttpError) { rejected.push({ id, guest: raw && raw.guest && raw.guest.name, error: e.message }); continue; } throw e; }
    if (!b.payToken) b.payToken = newToken();
    if (!b.createdAt) b.createdAt = nowIso();
    C.freeze(b);
    // Booking numbers are decided here: a number another booking already has (two devices at once) is replaced.
    if (b.num && next.bookings.some(x => x.id !== b.id && +x.num === +b.num)) delete b.num;
    if (i >= 0) next.bookings[i] = b; else next.bookings.push(b);
    if (!b.num) Core.numberBookings(next);
    let issues = b.status === 'cancelled' ? [] : C.checkStay(b);
    // Already sold on a channel: never refuse it. On a taken unit it waits in parking for the manager.
    if (Core.isChannel(b) && issues.some(x => x[0] === 'err' && x[1] === 'conflict')) {
      b.overbooked = { at: nowIso(), wanted: b.unit };
      b.log.push({ at: nowText(), text: `יחידה ${b.unit} תפוסה, ההזמנה מהערוץ הועברה לחניה` });
      b.unit = null; delete b.rates; adjusted.push(id);
      issues = C.checkStay(b);
    }
    const errs = issues.filter(x => x[0] === 'err');
    if (errs.length) {
      if (i >= 0) next.bookings[i] = old; else next.bookings.pop();
      rejected.push({ id, guest: b.guest.name, error: errs[0][2] });
      continue;
    }
    for (const x of issues) if (x[0] === 'warn') warnings.push(x[2]);
    stm.push(W.booking(db, b));
    keys.push(...nightsOf(old), ...nightsOf(b));
    // A unit inside a whole-compound order changes nothing at Beds24 (the order sits on the "כל המתחם" room).
    const moved = !old || (!b.whole && old.unit !== b.unit) || old.from !== b.from || old.to !== b.to || old.status !== b.status;
    if (b.source === 'booking' && b.kind === 'stay' && old && moved) toBeds24.push(b);
  }
  for (const [id, g] of Object.entries(ch.guests || {})) stm.push(g === null ? W.deleteGuest(db, id) : W.guest(db, Object.assign({}, g, { id })));
  for (const [d, t] of Object.entries(ch.notes || {})) { if (!D.isDate(d)) throw new HttpError(400, 'תאריך הערה לא תקין'); stm.push(W.note(db, d, t)); }
  for (const [k, r] of Object.entries(ch.rules || {})) { stm.push(W.rule(db, k, r)); keys.push(k); }
  for (const pl of ['direct', 'booking']) for (const [k, o] of Object.entries((ch.ov || {})[pl] || {})) { stm.push(W.price(db, pl, k, o)); if (pl === 'booking') keys.push(k); }
  if (ch.periods) {
    if (!Array.isArray(ch.periods) || !ch.periods.length) throw new HttpError(400, 'צריך לפחות מחירון אחד');
    for (const p of ch.periods) if (!D.isDate(p.from) || !D.isDate(p.to) || p.to < p.from) throw new HttpError(400, `טווח תאריכים לא תקין במחירון ${p.name || ''}`);
    stm.push(...W.periods(db, ch.periods)); keys.push(...periodKeys(st.periods, ch.periods)); next.periods = ch.periods;
  }
  for (const k of ['settings', 'addonCatalog', 'wholeClosed']) if (ch[k] !== undefined) { stm.push(W.setting(db, k, ch[k])); next[k] = ch[k]; }
  if (ch.clearApiLog) stm.push(W.clearLog(db));
  for (const [k, r] of Object.entries(ch.rules || {})) { if (r) next.rules[k] = r; else delete next.rules[k]; }
  for (const pl of ['direct', 'booking']) for (const [k, o] of Object.entries((ch.ov || {})[pl] || {})) { if (o) next.ov[pl][k] = o; else delete next.ov[pl][k]; }
  // When the next phone alert is due, so the 5-minute timer reads one line instead of every booking.
  const nextAlert = Core.tasks.next(next.bookings);
  if (nextAlert !== await taskNext(db)) stm.push(W.setting(db, 'taskNext', nextAlert));
  if (stm.length) await db.batch(stm);
  // After the save: tell the channel manager (mock).
  const svc = services(env, db, origin, next);
  // Saved. A Beds24 failure from here on does not fail the save: the unsent part waits in the outbox.
  const ch2 = await sendToChannel(db, next, svc, keys, toBeds24.map(b => b.id));
  // rev - prevRev === bumps means nobody else wrote meanwhile, so the screen that saved is up to date.
  return { ok: true, saved: stm.length, prevRev, rev: await readRev(db), bumps: db.bumps - bumps0, channelDays: ch2.sent, channel: { pending: ch2.pending, error: ch2.error }, warnings: [...new Set(warnings)], rejected, adjusted };
}

/* ---------- stage 4: payments ---------- */
function amountFor(b, kind, C) {
  const t = C.totals(b);
  if (kind === 'guarantee') return 1;
  if (kind === 'balance') return t.balance;
  return t.depositDue > 0 ? t.depositDue : t.balance;
}
async function findByToken(db, token) {
  if (!token || token.length < 12) return null;
  const r = await db.prepare('SELECT id FROM bookings WHERE pay_token = ?').bind(token).first();
  return r ? r.id : null;
}
// One place that records a payment or a saved card coming from the payment provider.
// Safe to call twice with the same reference (the provider may retry its callback).
async function recordGatewayPayment(db, env, origin, ev) {
  const dup = await db.prepare('SELECT booking_id FROM payment_events WHERE provider = ? AND ref = ?').bind(ev.provider, ev.ref).first();
  if (dup) return { duplicate: true };
  const st = await loadState(db, { logLimit: 0 });
  const b = st.bookings.find(x => x.id === ev.bookingId);
  if (!b) throw new HttpError(404, 'ההזמנה לא נמצאה');
  const svc = services(env, db, origin, st);
  const at = nowText();
  const zcTag = zcMode(env) === 'mock' ? ' (מדומה)' : '', icTag = icMode(env) === 'live' ? '' : ' (מדומה)';
  let invoice = null;
  if (ev.kind === 'guarantee') {
    b.card = { token: ev.token, last4: ev.last4, exp: ev.exp, gw: true };
    b.log.push({ at, text: `האורח הזין כרטיס ביטחון ${ev.last4} דרך הלינק${zcTag}` });
  } else {
    const p = { id: newId('p'), amount: ev.amount, at, method: 'אשראי', ref: `${ev.provider === 'zcredit' ? 'ZC' : 'IC'}-${ev.ref}`, gw: true };
    b.payments.push(p);
    b.log.push({ at, text: `התקבל תשלום ${D.money(ev.amount)} באשראי דרך הלינק${zcTag}` });
    // A real payment is recorded even if the invoice fails: the invoice can be made by hand later.
    let r = null;
    try { r = await svc.icount.createDoc(b, ev.amount, 'אשראי', { ref: p.ref, last4: ev.last4, approval: ev.approval }); }
    catch (e) { b.log.push({ at, text: `החשבונית לא הופקה ב-iCount: ${e.message}. צריך להפיק אותה ידנית.` }); }
    if (r && r.status) {
      invoice = { id: newId('i'), pay: b.payments.length - 1, docnum: r.docnum, url: r.doc_url, gw: true };
      b.invoices.push(invoice);
      b.log.push({ at, text: `הופקה חשבונית מס/קבלה ${r.docnum} ב-iCount${icTag}` });
    } else if (r && r.reason === 'test_mode') b.log.push({ at, text: 'iCount במצב ניסיון: חשבונית לא הופקה. צריך להפיק אותה ידנית.' });
    if (b.guest.phone) await svc.whatsapp.send(b.guest.phone, `תודה ${(b.guest.name || '').split(' ')[0]}! קיבלנו תשלום של ${D.money(ev.amount)}.${invoice ? ` החשבונית: ${invoice.url}` : ''}`, 'payment_received');
  }
  await db.batch([
    db.prepare('INSERT INTO payment_events (provider, ref, booking_id, kind, amount, payload, received_at) VALUES (?, ?, ?, ?, ?, ?, ?)').bind(ev.provider, ev.ref, b.id, ev.kind, ev.amount || 0, JSON.stringify(ev.payload || {}), nowIso()),
    W.booking(db, b),
  ]);
  return { ok: true, booking: b, invoice };
}
// Z-Credit callback body -> our event.
function zcreditEvent(x) {
  const parts = String(x.UniqueID || x.UniqueId || '').split('-');
  const kind = x.IsJ5 ? 'guarantee' : parts.length >= 3 ? parts[parts.length - 2] : 'deposit';
  return { provider: 'zcredit', ref: String(x.ReferenceNumber || ''), bookingId: parts.length >= 3 ? parts.slice(0, -2).join('-') : parts[0], kind, amount: +x.Total || 0, token: x.Token, last4: x.CardNum, exp: x.ExpDate_MMYY, approval: x.ApprovalNumber, payload: x };
}

// A real Z-Credit callback. Trusted only for a payment page we opened, and only after
// Z-Credit itself confirms it. Booking, kind and amount come from our own record, not from the call.
async function realZcreditCallback(db, env, origin, x) {
  const sid = String(x.SessionId || x.SessionID || '');
  const s = await paySessions.get(db, sid);
  if (!s) throw new HttpError(404, 'עמוד תשלום לא מוכר');
  if (s.status === 'paid') return { ok: true, duplicate: true };
  const svc = services(env, db, origin, null);
  const st = await svc.zcredit.sessionStatus(sid);
  if (!st.ok) { await paySessions.done(db, sid, 'failed', st.ref); return { ok: false, error: 'Z-Credit לא אישר את התשלום' }; }
  if (Math.abs(st.total - s.amount) > 0.01) { await paySessions.done(db, sid, 'mismatch', st.ref); throw new HttpError(409, `הסכום ב-Z-Credit (${st.total}) שונה מהסכום שביקשנו (${s.amount})`); }
  if (s.test) { await paySessions.done(db, sid, 'paid', st.ref); return { ok: true, test: true }; }
  const r = await recordGatewayPayment(db, env, origin, { provider: 'zcredit', ref: st.ref || sid, bookingId: s.booking_id, kind: s.kind, amount: s.amount, token: st.token, last4: st.last4, exp: st.exp, approval: x.ApprovalNumber, payload: x });
  await paySessions.done(db, sid, 'paid', st.ref);
  return { ok: true, duplicate: !!r.duplicate, invoice: r.invoice || null };
}

/* ---------- stage 5: bookings coming in from the channel manager ---------- */
async function channelPing(db, env, origin, payload) {
  const p = payload && payload.booking ? payload.booking : payload || {};
  const id = +p.id;
  if (!id) throw new HttpError(400, 'אין מזהה הזמנה');
  const st = await loadState(db, { logLimit: 0 });
  const r = await services(env, db, origin, st).beds24.getBooking(id);
  if (r) {
    if (+r.propertyId !== +Core.beds24.propertyId) return { ok: true, action: 'ignored', reason: 'נכס אחר' };
    return channelIn(db, env, origin, r, 'webhook', st);
  }
  // Beds24 no longer has it (deleted): cancel our copy, if we have one.
  const ours = st.bookings.find(b => b.beds24Id === String(id));
  if (!ours || ours.status === 'cancelled') return { ok: true, action: 'ignored', reason: 'לא נמצאה' };
  return channelIn(db, env, origin, { id, status: 'cancelled', roomId: Core.beds24.roomId(ours.whole ? 0 : ours.unit, st.settings), arrival: ours.from, departure: ours.to, firstName: ours.guest && ours.guest.name }, 'webhook', st);
}

async function channelIn(db, env, origin, payload, source, loaded) {
  const st = loaded || await loadState(db, { logLimit: 0 });
  const before = clone(st.bookings);
  const m = Core.beds24.toBooking(payload, st.settings);
  if (!D.isDate(m.from) || !D.isDate(m.to) || !(m.to > m.from)) throw new HttpError(400, 'תאריכים לא תקינים בהזמנה מהערוץ');
  const r = Core.channelImport(st, m, { newId, nowIso: nowIso(), nowText: nowText(), depositPct: 0 });
  if (source === 'pull' && r.action === 'unchanged') return { ok: true, action: 'unchanged', bookingId: r.booking && r.booking.id, overbooked: false };
  const stm = [db.prepare('INSERT INTO channel_events (received_at, source, payload, result) VALUES (?, ?, ?, ?)').bind(nowIso(), source, JSON.stringify(payload), JSON.stringify({ action: r.action, bookingId: r.booking && r.booking.id, overbooked: !!r.overbooked, whole: !!r.whole }))];
  // A whole-compound order is seven bookings; every other channel booking is one.
  const touched = r.bookings && r.bookings.length ? r.bookings : r.booking ? [r.booking] : [];
  for (const b of touched) stm.push(W.booking(db, b));
  for (const gid of new Set(touched.map(b => b.guestId))) { const g = st.guests.find(x => x.id === gid); if (g) stm.push(W.guest(db, g)); }
  await db.batch(stm);
  const svc = services(env, db, origin, st);
  if (r.booking) {
    if (r.action !== 'unchanged') await sendToChannel(db, st, svc, touched.flatMap(b => [...nightsOf(before.find(x => x.id === b.id)), ...nightsOf(b)]), []);
    if (r.overbooked && st.settings.managerPhone) {
      const b = r.booking, o = b.overbooked || {};
      const text = r.whole
        ? `שים לב: הזמנה מבוקינג על כל המתחם (${b.guest.name}, ${D.dm(b.from)}–${D.dm(b.to)}) נכנסה כשיחידה ${o.taken} תפוסה. כל ההזמנה בחניה ביומן.`
        : `שים לב: הזמנה מבוקינג (${b.guest.name}, ${D.dm(b.from)}–${D.dm(b.to)}) נכנסה כשיחידה ${o.wanted} תפוסה. היא בחניה ביומן${o.suggest ? `, יחידה ${o.suggest} פנויה` : ''}.`;
      await svc.whatsapp.send(st.settings.managerPhone, text, 'overbooking_alert');
    }
  }
  return { ok: true, action: r.action, bookingId: r.booking && r.booking.id, overbooked: !!r.overbooked, reason: r.reason };
}
/* ---------- WhatsApp reminders (run by a schedule or the button) ---------- */
async function runReminders(db, env, origin, send, at = {}) {
  const st = await loadState(db, { logLimit: 0 });
  const C = Core.make(() => st);
  const today = D.isDate(at.today) ? at.today : D.todayIL(), hour = at.hour != null && at.hour !== '' ? +at.hour : D.hourIL();
  const due = [];
  for (const b of st.bookings) {
    const t = C.totals(b);
    for (const k of Core.dueReminders(b, t, today, hour)) {
      const m = Core.messages(b, t, `${origin}/pay/${b.payToken}?k=deposit`, b.addons.some(x => x.addonId === 'breakfast')).find(x => x.k === k);
      due.push({ booking: b, k, title: m.title, text: m.text });
    }
  }
  if (!send) return { today, hour, due: due.map(d => ({ bookingId: d.booking.id, guest: d.booking.guest.name, k: d.k, title: d.title, text: d.text })) };
  const svc = services(env, db, origin, st);
  const stm = [];
  for (const d of due) {
    await svc.whatsapp.send(d.booking.guest.phone, d.text, d.k);
    d.booking.sent = Object.assign({}, d.booking.sent, { [d.k]: nowIso() });
    d.booking.log.push({ at: nowText(), text: `נשלחה אוטומטית הודעת ״${d.title}״ בוואטסאפ (מדומה)` });
  }
  for (const b of new Set(due.map(d => d.booking))) stm.push(W.booking(db, b));
  if (stm.length) await db.batch(stm);
  return { today, hour, sent: due.length };
}

/* The Beds24 notification address is open (Beds24 cannot send a secret), and every call costs one
   Beds24 request and a read of the calendar. So at most HOOK_MAX calls a minute are served; the
   rest get 429 and are picked up by the 10-minute pull. Counted in one settings line. */
const HOOK_MAX = 20;
async function hookAllowed(db) {
  const minute = Math.floor(Date.now() / 60000);
  let c = null;
  try { const r = await db.prepare("SELECT value FROM settings WHERE key = 'hookRate'").first(); c = r && JSON.parse(r.value); } catch (e) { c = null; }
  if (!c || c.m !== minute) c = { m: minute, n: 0 };
  c.n++;
  if (c.n > HOOK_MAX + 1) return false; // already over: no more writes either
  await db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').bind('hookRate', JSON.stringify(c)).run();
  return c.n <= HOOK_MAX;
}
function secretOk(req, url, expected) {
  if (!expected) return false;
  return url.searchParams.get('s') === expected || req.headers.get('x-shavit-secret') === expected;
}

/* ---------- router ---------- */
export async function handle(request, env, ctx) {
  const url = new URL(request.url);
  const path = url.pathname.replace(/\/+$/, '') || '/';
  const method = request.method;
  const origin = env.PUBLIC_URL || url.origin;
  const db = withRev(env.DB); // every write the screens can see moves the change counter
  try {
    if (!db) throw new HttpError(500, 'אין חיבור למסד הנתונים (DB). ראו README.');
    const isMock = (env.INTEGRATIONS || 'mock') === 'mock';
    // Real data with simulated payments and messages: nothing may pretend to charge or send.
    const pretend = isMock && env.DEMO_MODE === '1';
    const notYet = what => new HttpError(403, `${what} עוד לא מחובר באמת, ולכן הפעולה לא בוצעה ושום דבר לא נרשם.`);
    let m;

    // Bots and agents: their own doors, each call checked with the agent's own key (server/agents.js).
    if (path === '/api/agent' || path.startsWith('/api/agent/') || path === '/api/mcp' || path.startsWith('/api/mcp/')) {
      const deps = { db: env.DB, env, origin, newId, nowIso, nowText, save: ch => sync(db, env, ch, origin) };
      return path.startsWith('/api/mcp') ? agentMcp(request, deps) : agentRest(request, deps);
    }
    // The manager's screen "סוכנים ובוטים": make, list and revoke agent keys, read the action log.
    // Behind the site login, never reachable with an agent key.
    if (path === '/api/agent-keys' && method === 'GET') return json({ keys: await listKeys(db), log: await readLog(db, url.searchParams.get('limit')), scopes: SCOPES });
    if (path.startsWith('/api/agent-keys') && method === 'POST' && request.headers.get('sec-fetch-site') === 'cross-site') throw new HttpError(403, 'רק מתוך האתר');
    if (path === '/api/agent-keys' && method === 'POST') return json(await createKey(db, await body(request)));
    if ((m = path.match(/^\/api\/agent-keys\/([\w-]+)\/revoke$/)) && method === 'POST') return json(await revokeKey(db, m[1]));

    if (path === '/api/health') return json({ app: 'shavit-calendar', stage: 6, integrations: env.INTEGRATIONS || 'mock', beds24: env.BEDS24_MODE || 'mock', beds24Secret: !!env.BEDS24_INVITE_CODE, channel: await channelInfo(db, env), empty: await isEmpty(db), demo: env.DEMO_MODE === '1', time: nowIso() });
    if (path === '/api/state' && method === 'GET') {
      // "Anything new since rev N?": answered from one line when nothing changed.
      let rev = await readRev(db);
      if (url.searchParams.get('rev') === String(rev)) {
        const work = upkeep(db, env, origin).catch(() => null);
        if (ctx && typeof ctx.waitUntil === 'function') ctx.waitUntil(work);
        return json({ unchanged: true, rev, channel: await channelInfo(db, env), demo: env.DEMO_MODE === '1' });
      }
      const st = await loadState(db);
      // Bookings saved before prices were frozen get their current prices frozen once.
      const C = Core.make(() => st), missing = st.bookings.filter(b => b.kind === 'stay' && b.unit && !b.rates);
      if (missing.length) { for (const b of missing) C.freeze(b); await db.batch(missing.map(b => W.booking(db, b))); rev = await readRev(db); }
      const work = upkeep(db, env, origin).catch(() => null);
      if (ctx && typeof ctx.waitUntil === 'function') ctx.waitUntil(work);
      return json({ state: st, rev, channel: await channelInfo(db, env), demo: env.DEMO_MODE === '1' });
    }
    if (path === '/api/import' && method === 'POST') {
      const b = await body(request);
      const empty = await isEmpty(db);
      if (!empty && !(b.force && env.DEMO_MODE === '1')) throw new HttpError(403, 'יש כבר נתונים. איפוס אפשרי רק במצב הדגמה.');
      if (!b.state || !Array.isArray(b.state.bookings)) throw new HttpError(400, 'חסרים נתונים');
      const C = Core.make(() => b.state);
      for (const x of b.state.bookings) { cleanBooking(x); if (!x.payToken) x.payToken = newToken(); if (!x.rates) C.freeze(x); }
      Core.numberBookings(b.state);
      await db.batch(importStatements(db, b.state));
      return json({ ok: true, bookings: b.state.bookings.length });
    }
    // One-time move from another system, in small parts so no single request runs long.
    // step "start" empties the calendar (demo mode only), "rows" adds prepared rows, "finish" writes settings.
    // Bookings arrive ready (frozen prices, numbers, pay links): this route only checks and stores them.
    if (path === '/api/import/part' && method === 'POST') {
      if (env.DEMO_MODE !== '1') throw new HttpError(403, 'טעינה בחלקים אפשרית רק במצב הדגמה.');
      const b = await body(request), stm = [];
      if (b.step === 'start') {
        stm.push(...importStatements(db, { bookings: [], guests: [], periods: b.periods || [], settings: b.settings || {}, addonCatalog: b.addonCatalog || [] }));
      } else if (b.step === 'rows') {
        const n = (b.guests || []).length + (b.bookings || []).length + Object.keys(b.rules || {}).length + Object.keys(b.prices || {}).length;
        if (n > 1000) throw new HttpError(400, 'חלק גדול מדי');
        for (const g of b.guests || []) { if (!g || !g.id) throw new HttpError(400, 'אורח בלי מזהה'); stm.push(W.guest(db, g)); }
        for (const x of b.bookings || []) {
          cleanBooking(x);
          if (!x.payToken || !x.num || (x.kind === 'stay' && x.unit && !x.rates)) throw new HttpError(400, `הזמנה ${x.id} לא מוכנה`);
          stm.push(W.booking(db, x));
        }
        for (const [k, r] of Object.entries(b.rules || {})) stm.push(W.rule(db, k, r));
        for (const [k, o] of Object.entries(b.prices || {})) stm.push(W.price(db, 'direct', k, o));
      } else if (b.step === 'finish') {
        stm.push(W.setting(db, 'settings', b.settings || {}), W.setting(db, 'addonCatalog', b.addonCatalog || []));
      } else throw new HttpError(400, 'שלב לא מוכר');
      if (stm.length) await db.batch(stm);
      return json({ ok: true, step: b.step, rows: stm.length });
    }
    if (path === '/api/sync' && method === 'POST') return json(await sync(db, env, await body(request), origin));
    if (path === '/api/bon/hashes' && method === 'GET') {
      const r = await db.prepare("SELECT json_extract(data, '$.bonId') AS no, json_extract(data, '$.bonHash') AS h FROM bookings WHERE json_extract(data, '$.bonId') IS NOT NULL").all();
      const out = {};
      for (const x of r.results || []) out[x.no] = out[x.no] === undefined || out[x.no] === x.h ? x.h || '' : '';
      return json({ cols: HASH_COLS, hashes: out });
    }
    if (path === '/api/bon/status' && method === 'GET') {
      const r = await db.prepare('SELECT value FROM settings WHERE key = ?').bind('bonPull').first();
      return json({ last: r ? JSON.parse(r.value) : null });
    }
    // Copy new and changed B-On orders (rows of B-On's reservations report, read in the manager's browser).
    // Adds and updates only, never deletes; see server/bon-pull.js.
    if (path === '/api/bon/pull' && method === 'POST') {
      if (request.headers.get('sec-fetch-site') === 'cross-site') throw new HttpError(403, 'רק מתוך האתר');
      const q = await body(request);
      const st = await loadState(db, { logLimit: 0 });
      let plan;
      try { plan = planBonPull(q.rows, st, { today: D.todayIL(), at: nowText() }); } catch (e) { throw new HttpError(400, e.message); }
      if (plan.marks.length) await db.batch(plan.marks.map(b => W.booking(db, b)));
      const res = Object.keys(plan.ch.bookings).length ? await sync(db, env, plan.ch, origin) : { rejected: [], warnings: [], adjusted: [] };
      const bad = new Set(res.rejected.map(r => r.id)), parked = new Set(res.adjusted);
      const ok = list => list.filter(o => !bad.has(`bon-${o.no}`) && !bad.has(`bon-${o.no}-${o.units[0]}`));
      const report = Object.assign({}, plan.report, { added: ok(plan.report.added), updated: ok(plan.report.updated),
        refused: res.rejected, parked: [...parked], warnings: res.warnings, at: nowIso() });
      await db.batch([W.setting(db, 'bonPull', { at: report.at, read: report.read, added: report.added.length, updated: report.updated.length, manual: report.manual.length, refused: report.refused.length })]);
      return json(report);
    }

    // Backup: the whole database as one JSON file (nightly copy to Google Drive, or by hand).
    if (path === '/api/backup/download' && method === 'GET') {
      const byDrive = !!(env.BACKUP_TOKEN && request.headers.get('x-shavit-backup') === env.BACKUP_TOKEN);
      const data = await exportAll(db);
      await noteDownload(db, byDrive ? 'drive' : 'manual');
      return new Response(JSON.stringify(data), { headers: { 'content-type': 'application/json; charset=utf-8', 'content-disposition': `attachment; filename="${backupFileName()}"`, 'cache-control': 'no-store' } });
    }
    if (path === '/api/backup/status' && method === 'GET') {
      const r = await db.prepare('SELECT value FROM settings WHERE key = ?').bind('backupLog').first();
      const log = r ? JSON.parse(r.value) : [];
      return json({ nightly: !!env.BACKUP_TOKEN, lastDrive: log.find(x => x.by === 'drive') || null, lastManual: log.find(x => x.by === 'manual') || null });
    }
    if (path === '/api/backup/restore' && method === 'POST') {
      const b = await body(request);
      if (b.confirm !== 'שחזור') throw new HttpError(400, 'צריך לאשר את השחזור');
      try { return json(await restoreAll(db, b.backup)); } catch (e) { throw new HttpError(400, e.message); }
    }

    // Bookings, read-only views (for shavit-bot and checks).
    if (path === '/api/bookings' && method === 'GET') {
      const from = url.searchParams.get('from') || D.todayIL(), to = url.searchParams.get('to') || D.add(from, 31);
      const r = await db.prepare('SELECT data FROM bookings WHERE date_from < ? AND date_to > ? ORDER BY date_from').bind(to, from).all();
      return json({ from, to, bookings: (r.results || []).map(x => JSON.parse(x.data)) });
    }
    if ((m = path.match(/^\/api\/bookings\/([\w-]+)$/)) && method === 'GET') {
      const r = await db.prepare('SELECT data FROM bookings WHERE id = ?').bind(m[1]).first();
      if (!r) throw new HttpError(404, 'ההזמנה לא נמצאה');
      return json({ booking: JSON.parse(r.data) });
    }

    // Stage 3: prices and rules for a stay (what the bot or a website would offer).
    if (path === '/api/quote' && (method === 'GET' || method === 'POST')) {
      const q = method === 'POST' ? await body(request) : Object.fromEntries(url.searchParams);
      if (!D.isDate(q.from) || !D.isDate(q.to) || !(q.to > q.from)) throw new HttpError(400, 'צריך from ו-to תקינים (YYYY-MM-DD)');
      const st = await loadState(db, { logLimit: 0 });
      return json({ from: q.from, to: q.to, units: Core.make(() => st).quote({ from: q.from, to: q.to, adults: +q.adults || 2, children: +q.children || 0, plan: q.plan === 'booking' ? 'booking' : 'direct' }) });
    }

    // The screens' integration calls (mocked here, logged in D1).
    if ((m = path.match(/^\/api\/mock\/(zcredit|icount|whatsapp|sms|email)\/(\w+)$/)) && method === 'POST') {
      if (isMock && !pretend) throw notYet({ zcredit: 'חיוב באשראי', icount: 'iCount', whatsapp: 'שליחה אוטומטית בוואטסאפ', sms: 'SMS', email: 'שליחת מייל' }[m[1]]);
      const st = await loadState(db, { logLimit: 0 });
      const svc = services(env, db, origin, st);
      if (typeof svc[m[1]][m[2]] !== 'function') throw new HttpError(404, 'אין פעולה כזו');
      const { args = [] } = await body(request);
      return json(await svc[m[1]][m[2]](...args));
    }

    // Stage 4: the payment provider tells us a payment went through.
    if ((m = path.match(/^\/api\/pay\/callback\/(zcredit)$/)) && method === 'POST') {
      if (!secretOk(request, url, env.PAY_CALLBACK_SECRET)) throw new HttpError(403, 'סוד לא נכון');
      const x = await body(request);
      if (zcMode(env) !== 'mock') return json(await realZcreditCallback(db, env, origin, x));
      const ev = zcreditEvent(x);
      return json(await recordGatewayPayment(db, env, origin, ev).then(r => ({ ok: true, duplicate: !!r.duplicate, invoice: r.invoice || null })));
    }

    // Stage 5: channel manager.
    if (path === '/api/channel/beds24/webhook' && method === 'POST') {
      // Real connection: the webhook is only a "something changed" ping. We never trust its
      // content: the booking is fetched again from Beds24 with our own key, so no secret is needed.
      if ((env.BEDS24_MODE || 'mock') !== 'mock') {
        if (!await hookAllowed(db)) return json({ error: 'יותר מדי פניות בדקה. ההזמנה תיכנס בבדיקה הבאה מול Beds24.' }, 429);
        return json(await channelPing(db, env, origin, await body(request)));
      }
      if (!secretOk(request, url, env.BEDS24_WEBHOOK_SECRET)) throw new HttpError(403, 'סוד לא נכון');
      return json(await channelIn(db, env, origin, await body(request), 'webhook'));
    }
    if (path === '/api/channel/simulate' && method === 'POST') {
      if (!isMock) throw new HttpError(403, 'סימולציה רק במצב מדומה');
      if ((env.BEDS24_MODE || 'mock') !== 'mock') throw new HttpError(403, 'Beds24 מחובר באמת, ולכן אין כאן סימולציה: הזמנה מדומה הייתה נשלחת ל-Beds24 האמיתי.');
      const { kind = 'new' } = await body(request);
      const st = await loadState(db, { logLimit: 0 });
      let sample;
      try { sample = globalThis.ShavitProviders.sampleChannelBooking(st, kind, D.todayIL()); } catch (e) { throw new HttpError(404, e.message); }
      return json(Object.assign(await channelIn(db, env, origin, sample, 'simulation'), { sample }));
    }
    if (path === '/api/channel/pull' && method === 'POST') return json(await pullMissed(db, env, origin, { record: true }));
    // Send now whatever is waiting for Beds24 (the screens also do this by themselves).
    if (path === '/api/channel/retry' && method === 'POST') {
      const st = await loadState(db, { logLimit: 0 });
      const r = await sendToChannel(db, st, services(env, db, origin, st), [], [], { force: true, now: true }); // the manager pressed the button: try right away
      return json(Object.assign({ ok: !r.pending }, r, { channel: await channelInfo(db, env) }));
    }
    if (path === '/api/channel/full-sync' && method === 'POST') {
      const { days = 365 } = await body(request).catch(() => ({}));
      const st = await loadState(db, { logLimit: 0 });
      const keys = D.range(D.todayIL(), Math.min(+days || 365, 500)).flatMap(d => Core.UNITS.map(u => `${u.id}|${d}`));
      const r = await sendToChannel(db, st, services(env, db, origin, st), keys, []);
      return json({ ok: !r.pending, days: r.sent, pending: r.pending, error: r.error });
    }
    // Read-only check of the real Beds24 connection (asks Beds24 for the property and rooms).
    if (path === '/api/channel/beds24/status' && method === 'GET') {
      const mode = env.BEDS24_MODE || 'mock';
      if (mode === 'mock') return json({ connected: false, mode, message: 'מצב מדומה: לא נשלח כלום ל-Beds24.' });
      const st = await loadState(db, { logLimit: 0 });
      const rooms = Object.fromEntries(Core.UNITS.map(u => [u.id, Core.beds24.roomId(u.id, st.settings)]));
      if (Core.beds24.roomId(0, st.settings)) rooms[0] = Core.beds24.roomId(0, st.settings);
      return json(await services(env, db, origin, st).beds24.status(rooms));
    }
    // Read-only: Beds24's own calendar for one unit next to what the calendar would send.
    if (path === '/api/channel/beds24/calendar' && method === 'GET') {
      if ((env.BEDS24_MODE || 'mock') === 'mock') throw new HttpError(403, 'מצב מדומה');
      const unit = +url.searchParams.get('unit'), from = url.searchParams.get('from'), to = url.searchParams.get('to') || from;
      if (!Core.UNITS.some(u => u.id === unit) || !D.isDate(from) || !D.isDate(to) || to < from || D.diff(from, to) > 62) throw new HttpError(400, 'יחידה או תאריכים לא תקינים');
      const st = await loadState(db, { logLimit: 0 });
      const C = Core.make(() => st);
      const beds24 = await services(env, db, origin, st).beds24.readCalendar(Core.beds24.roomId(unit, st.settings), from, to);
      const days = D.range(from, D.diff(from, to) + 1).map(d => ({ date: d, ours: C.channelDay(unit, d), beds24: beds24.calendar.find(c => c.from <= d && (c.to || c.from) >= d) || null, sellable: beds24.sellable[d] }));
      return json({ unit, days });
    }
    // Full Beds24 test (live mode only): writes one far test day + a test booking, then cleans up.
    if (path === '/api/channel/beds24/selftest' && method === 'POST') {
      if (request.headers.get('sec-fetch-site') !== 'same-origin' && !secretOk(request, url, env.CRON_SECRET)) throw new HttpError(403, 'רק מתוך האתר');
      if ((env.BEDS24_MODE || 'mock') !== 'live') throw new HttpError(403, 'בדיקה מלאה אפשרית רק במצב live.');
      const st = await loadState(db, { logLimit: 0 });
      const unit = 7, date = D.add(D.todayIL(), 330), req = await body(request).catch(() => ({}));
      // Optionally wait for Beds24's own webhook to bring the test booking into the calendar.
      const onCreated = req.webhook ? async id => {
        for (let i = 0; i < 25; i++) {
          const row = await db.prepare('SELECT id FROM bookings WHERE beds24_id = ?').bind(String(id)).first();
          if (row) return { ok: true, seconds: i, calendarId: row.id };
          await new Promise(r => setTimeout(r, 1000));
        }
        return { ok: false, seconds: 25 };
      } : null;
      const res = await services(env, db, origin, st).beds24.selfTest({ unit, roomId: Core.beds24.roomId(unit, st.settings), date, cleanup: Array.isArray(req.cleanup) ? req.cleanup : [], onCreated });
      // Remove the test booking from the calendar too (it was only a test).
      const ids = res.steps.filter(x => x.info && x.info.id).map(x => String(x.info.id));
      await db.batch([...ids.map(id => db.prepare('DELETE FROM bookings WHERE beds24_id = ?').bind(id)), db.prepare("DELETE FROM guests WHERE data LIKE '%shavit-selftest%'")]);
      return json(res);
    }
    if (path === '/api/channel/events' && method === 'GET') {
      const r = await db.prepare('SELECT id, received_at, source, payload, result FROM channel_events ORDER BY id DESC LIMIT 50').all();
      return json({ events: (r.results || []).map(x => Object.assign(x, { payload: JSON.parse(x.payload), result: JSON.parse(x.result || 'null') })) });
    }

    // WhatsApp reminders: GET shows what is due, POST sends it (a schedule calls this every hour).
    if (path === '/api/reminders' && method === 'GET') return json(await runReminders(db, env, origin, false, { today: url.searchParams.get('today'), hour: url.searchParams.get('hour') }));
    if (path === '/api/reminders/run' && method === 'POST') {
      if (env.CRON_SECRET && request.headers.get('x-shavit-secret') !== env.CRON_SECRET && request.headers.get('sec-fetch-site') !== 'same-origin') throw new HttpError(403, 'סוד לא נכון');
      if (isMock && !pretend) throw notYet('שליחה אוטומטית בוואטסאפ');
      return json(await runReminders(db, env, origin, true, { today: url.searchParams.get('today'), hour: url.searchParams.get('hour') }));
    }

    // The manager's own reminders: phone alerts (Web Push).
    if (path === '/api/push/key' && method === 'GET') {
      const k = await Push.vapidKeys(db);
      return json({ publicKey: k.publicKey, phones: (await Push.subscriptions(db)).map(s => ({ device: s.device, at: s.at })) });
    }
    if (path === '/api/push/subscribe' && method === 'POST') {
      const q = await body(request);
      try { return json({ ok: true, phones: await Push.addSubscription(db, q.subscription, q.device) }); }
      catch (e) { throw new HttpError(400, e.message); }
    }
    if (path === '/api/push/unsubscribe' && method === 'POST') { const q = await body(request); return json({ ok: true, phones: await Push.removeSubscription(db, String(q.endpoint || '')) }); }
    if (path === '/api/push/test' && method === 'POST') {
      return json(await Push.sendAll(db, { title: 'בדיקת התראה', body: 'ככה ייראו התזכורות מהיומן של צימרים שביט', url: '/#board', tag: 'test' }, pushOpts(env, origin)));
    }
    // A timer (every 5 minutes) asks to send the alerts that are due.
    if (path === '/api/tasks/notify' && method === 'POST') {
      if (request.headers.get('x-shavit-secret') !== env.CRON_SECRET || !env.CRON_SECRET) { if (request.headers.get('sec-fetch-site') !== 'same-origin') throw new HttpError(403, 'סוד לא נכון'); }
      return json(await runTaskAlerts(db, env, origin, { force: url.searchParams.get('force') === '1', now: url.searchParams.get('now') || undefined }));
    }

    // Where Z-Credit sends the guest back after paying or leaving its page.
    if (path === '/pay/ok') return html(simplePage('תודה!', 'התשלום נקלט. אישור יישלח אליך בקרוב. נתראה בצימרים שביט.'));
    if (path === '/pay/cancel') return html(simplePage('התשלום לא הושלם', 'לא בוצע חיוב. אפשר לחזור ללינק ששלחנו ולנסות שוב, או לפנות אלינו בוואטסאפ.'));

    // The connections screen: are Z-Credit and iCount connected, and checking them (behind the site login).
    if (path === '/api/pay/status' && method === 'GET') {
      return json({ zcredit: zcMode(env), icount: icMode(env), zcKey: !!env.ZCREDIT_KEY, icToken: !!env.ICOUNT_TOKEN, cbSecret: !!env.PAY_CALLBACK_SECRET, tests: zcMode(env) === 'mock' ? [] : await paySessions.lastTests(db) });
    }
    if (path.startsWith('/api/pay/') && !path.startsWith('/api/pay/callback/') && method === 'POST' && request.headers.get('sec-fetch-site') === 'cross-site') throw new HttpError(403, 'רק מתוך האתר');
    if (path === '/api/pay/zcredit/test' && method === 'POST') {
      if (zcMode(env) === 'mock') throw new HttpError(400, 'Z-Credit עוד לא מחובר (ZCREDIT_MODE הוא mock).');
      const r = await services(env, db, origin, null).zcredit.createSession(null, 1, 'test', { test: true });
      return json({ ok: true, url: r.Data.SessionUrl });
    }
    // One-time charge by the manager with a new card: the card is typed into Z-Credit's own secure
    // page, shown inside our screen. Card numbers never pass through this server.
    if (path === '/api/pay/zcredit/charge' && method === 'POST') {
      if (zcMode(env) === 'mock') throw new HttpError(400, 'Z-Credit עוד לא מחובר, ולכן אין עמוד להזנת אשראי.');
      const q = await body(request);
      if (zcMode(env) === 'test') {
        const r = await services(env, db, origin, null).zcredit.createSession(null, 1, 'test', { test: true });
        return json({ ok: true, test: true, url: r.Data.SessionUrl, sessionId: r.Data.SessionId });
      }
      const amount = Math.round(+q.amount * 100) / 100;
      if (!(amount > 0)) throw new HttpError(400, 'סכום לא תקין');
      const st = await loadState(db, { logLimit: 0 });
      const b = st.bookings.find(x => x.id === q.bookingId);
      if (!b) throw new HttpError(404, 'ההזמנה לא נמצאה');
      const r = await services(env, db, origin, st).zcredit.createSession(b, amount, 'charge', { payments: q.payments, creditType: q.creditType });
      return json({ ok: true, url: r.Data.SessionUrl, sessionId: r.Data.SessionId });
    }
    if ((m = path.match(/^\/api\/pay\/session\/([\w-]+)$/)) && method === 'GET') {
      const s = await paySessions.get(db, m[1]);
      if (!s) throw new HttpError(404, 'לא נמצא');
      return json({ status: s.status, test: !!s.test, amount: s.amount, ref: s.ref });
    }
    if (path === '/api/pay/icount/check' && method === 'POST') {
      if (icMode(env) === 'mock') throw new HttpError(400, 'iCount עוד לא מחובר (ICOUNT_MODE הוא mock).');
      return json(await services(env, db, origin, null).icount.check());
    }

    // Stage 4: the permanent payment link the guest gets: /pay/<token>?k=deposit|balance|guarantee
    if ((m = path.match(/^\/pay\/([a-z0-9]+)(\/simulate)?$/))) {
      const id = await findByToken(db, m[1]);
      if (!id) return html(simplePage('הלינק לא נמצא', 'ייתכן שהלינק שגוי. אפשר לפנות אלינו בוואטסאפ.'), 404);
      const st = await loadState(db, { logLimit: 0 });
      const C = Core.make(() => st);
      const b = st.bookings.find(x => x.id === id);
      const kind = ['deposit', 'balance', 'guarantee'].includes(url.searchParams.get('k')) ? url.searchParams.get('k') : 'deposit';
      if (b.status === 'cancelled') return html(simplePage('ההזמנה בוטלה', 'אין צורך בתשלום. לשאלות אפשר לפנות אלינו בוואטסאפ.'));
      // A link from a payment request that was cancelled or whose time ran out.
      const rq = url.searchParams.get('r') && (b.requests || []).find(x => x.id === url.searchParams.get('r'));
      if (rq && rq.status === 'cancelled') return html(simplePage('הבקשה בוטלה', 'בקשת התשלום הזו בוטלה. לשאלות אפשר לפנות אלינו בוואטסאפ.'));
      if (rq && rq.status === 'open' && rq.expires && rq.expires < new Date().toISOString()) return html(simplePage('תוקף הלינק פג', 'אפשר לבקש מאיתנו לינק חדש בוואטסאפ.'));
      if (rq && rq.status === 'paid' && kind !== 'guarantee') return html(simplePage('הבקשה כבר שולמה', 'תודה! התשלום הזה כבר התקבל.'));
      if (kind === 'guarantee' && b.card) return html(simplePage('הכרטיס כבר נשמר', `כרטיס שמסתיים ב-${b.card.last4} שמור כביטחון. תודה!`));
      const amount = amountFor(b, kind, C);
      if (amount <= 0) return html(simplePage('ההזמנה שולמה במלואה', 'תודה! אין יתרה לתשלום.'));
      // Z-Credit connected for real: a fresh real payment page, the guest goes straight there.
      if (zcMode(env) === 'live') {
        if (m[2]) throw new HttpError(403, 'אין סימולציה כש-Z-Credit מחובר באמת');
        // First the guest sees what they pay for, the terms and (for a guarantee) why; then the secure page.
        if (url.searchParams.get('go') !== '1') {
          const lang = url.searchParams.get('lang') || (b.lang && b.lang !== 'he' ? 'en' : 'he');
          return html(introPage({ b, kind, amount, lang, biz: Core.business(st.settings), terms: Core.termsFor(b, lang), money: D.money, dm: D.dm, nights: D.diff(b.from, b.to), url: url.pathname + url.search }));
        }
        const r = await services(env, db, origin, st).zcredit.createSession(b, amount, kind);
        return Response.redirect(r.Data.SessionUrl, 302);
      }
      // Real bookings while the payment company is not connected yet: an honest page, no demo, no "paid" button.
      if ((isMock && !pretend) || zcMode(env) === 'test') {
        if (m[2]) throw new HttpError(403, 'תשלום באשראי דרך הלינק עוד לא פעיל');
        return html(simplePage('תשלום באשראי דרך הלינק עוד לא פעיל', 'כדי לשלם או למסור פרטי אשראי אפשר לפנות אלינו בוואטסאפ או בטלפון. תודה, צימרים שביט.'));
      }
      const svc = services(env, db, origin, st);
      if (m[2] && method === 'POST') { // simulation of the provider's callback (mock mode only)
        if (!isMock) throw new HttpError(403, 'סימולציה רק במצב מדומה');
        const form = await request.formData();
        if (form.get('ok') !== '1') return html(simplePage('התשלום לא עבר', `אפשר לנסות שוב מאותו לינק: <a href="/pay/${m[1]}?k=${kind}">חזרה לתשלום</a>`));
        const cb = await svc.zcredit.callback(b, amount, kind === 'guarantee');
        cb.UniqueID = `${b.id}-${kind}-${Date.now()}`;
        const r = await recordGatewayPayment(db, env, origin, zcreditEvent(cb));
        return html(simplePage(kind === 'guarantee' ? 'הכרטיס נשמר כביטחון' : 'התשלום התקבל, תודה!',
          kind === 'guarantee' ? 'לא בוצע חיוב. נתראה בקרוב בצימרים שביט.' : `שולמו ${D.money(amount)}.${r.invoice ? ` <a href="${r.invoice.url}">החשבונית (לדוגמה)</a>` : ''}`));
      }
      // Each open makes a fresh payment page at the provider (theirs expire after ~30 minutes).
      const prov = kind === 'guarantee' ? 'zcredit' : (st.settings.payProvider || 'zcredit');
      const r = prov === 'icount' ? await svc.icount.createPayPage(b, amount) : await svc.zcredit.createSession(b, amount, kind);
      const sessionUrl = prov === 'icount' ? r.sale_url : r.Data.SessionUrl;
      if (!isMock) return Response.redirect(sessionUrl, 302);
      return html(payPage({ b, kind, amount, sessionUrl, provider: prov, token: m[1], money: D.money, dm: D.dm }));
    }

    throw new HttpError(404, 'לא נמצא');
  } catch (e) {
    if (e instanceof AgentError) return json({ error: e.message }, e.status);
    if (e instanceof Beds24Error) return json({ error: e.message }, e.status);
    if (e instanceof PayError) return json({ error: e.message }, e.status);
    if (e instanceof HttpError) return json(Object.assign({ error: e.message }, e.data || {}), e.status);
    console.error(e);
    return json({ error: 'תקלה בשרת: ' + (e && e.message) }, 500);
  }
}
