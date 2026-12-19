/* Copy from B-On (Book-Online): while bookings still arrive in B-On, its reservations report is read
   (read only, nothing is ever sent to B-On) and handed to POST /api/bon/pull as table rows.
   Here the rows become bookings with the same code as the one-time move (tools/bon-import.mjs):
   - a B-On order that the calendar does not have yet is added (a cancelled one is not);
   - an order that changed in B-On since the last copy is updated here (dates, unit, people,
     status, guest details, price, paid). What the manager changed only in the calendar is kept
     as long as the order did not change in B-On. Linked orders (several units) that changed
     are not touched: they are listed for the manager to fix by hand;
   - nothing is ever deleted.
   The last copy of each order as B-On showed it is kept on the booking (bonSnap), so a change is
   recognised by comparing B-On with B-On, never B-On with the calendar. */
import '../public/js/core.js';
import { buildState } from '../tools/bon-import.mjs';

const Core = globalThis.ShavitCore;
const clone = o => JSON.parse(JSON.stringify(o));

// The B-On side of one booking: what B-On decides. Compared between copies.
function snap(b) {
  const pay = (b.payments || []).find(p => p.method === 'B-On');
  const extra = (b.addons || []).find(a => a.id === 'bon-extras');
  return JSON.stringify([b.unit, b.from, b.to, b.status, b.adults, b.children, b.infants, b.guest.name, b.guest.phone, b.guest.email,
    b.priceOverride, !!b.vatExempt, extra ? extra.price : 0, pay ? pay.amount : 0]);
}

// Put B-On's side of `src` onto the calendar's booking `b` (everything else on `b` stays).
function applyBon(b, src, at) {
  const before = `${b.from}→${b.to} יחידה ${b.unit}`;
  for (const k of ['unit', 'from', 'to', 'status', 'adults', 'children', 'infants', 'priceOverride', 'vatExempt']) b[k] = src[k];
  b.guest = Object.assign({}, b.guest, { name: src.guest.name, phone: src.guest.phone, email: src.guest.email || b.guest.email || '' });
  b.addons = (b.addons || []).filter(a => a.id !== 'bon-extras').concat(src.addons.filter(a => a.id === 'bon-extras'));
  b.payments = (b.payments || []).filter(p => p.method !== 'B-On').concat(src.payments);
  delete b.rates; // prices are frozen again for the new dates
  b.log = (b.log || []).concat({ at, text: `עודכן לפי B-On (היה ${before})` });
  return b;
}

// B-On keeps all the people of a linked order on its first unit; here they are spread so no unit is
// over its size: each unit up to its base number first, then up to its maximum. Same rows give same result.
function spread(list) {
  if (list.length < 2) return;
  const size = u => Core.UNITS.find(x => x.id === u) || { base: 2, max: 2 };
  const total = {};
  for (const kind of ['adults', 'children', 'infants']) { total[kind] = list.reduce((s, b) => s + (+b[kind] || 0), 0); for (const b of list) b[kind] = 0; }
  for (const kind of ['adults', 'children', 'infants']) {
    let left = total[kind];
    if (kind === 'infants') { list[0].infants = left; continue; }
    for (const lim of ['base', 'max']) for (const b of list) {
      const room = size(b.unit)[lim] - b.adults - b.children;
      const n = Math.max(0, Math.min(room, left)); b[kind] += n; left -= n;
    }
    list[0][kind] += left; // more people than beds: left on the first unit, the save will say so
  }
}

/* A short fingerprint of one B-On report row, so a regular check can send only the rows that changed
   (GET /api/bon/hashes gives the fingerprints the calendar has). The same function runs in the browser. */
export const HASH_COLS = ['מספר הזמנה', 'שם מלא', 'תאריך כניסה', 'תאריך יציאה', 'יחידת אירוח', 'הרכב האורחים', 'עלות האירוח', 'סה"כ תוספות', 'סה"כ כולל מע״מ', 'סה״כ שולם', 'סטטוס', 'טלפון', 'אימייל', 'מקור ההזמנה', 'לקוח תייר / ללא מע"מ'];
export function rowHash(values) {
  const t = values.map(v => String(v ?? '').replace(/\s+/g, ' ').replace(/\s*₪$/, '').trim()).join('|');
  let h = 5381;
  for (let i = 0; i < t.length; i++) h = ((h * 33) ^ t.charCodeAt(i)) >>> 0;
  return h.toString(36);
}
function hashes(rows) {
  const h = rows.findIndex(r => Array.isArray(r) && String(r[0]).trim() === 'מספר הזמנה');
  const idx = HASH_COLS.map(c => rows[h].findIndex(x => String(x).trim() === c));
  const out = {};
  for (const r of rows.slice(h + 1)) if (Array.isArray(r) && String(r[0] ?? '').trim()) out[String(r[0]).trim()] = rowHash(idx.map(i => (i < 0 ? '' : r[i])));
  return out;
}

/* rows: the report table, header row first ("מספר הזמנה", "שם מלא", "תאריך כניסה", ...).
   st: the calendar's current state. Returns the change for sync() and a report. */
export function planBonPull(rows, st, { today, at } = {}) {
  if (!Array.isArray(rows) || !rows.some(r => Array.isArray(r) && String(r[0]).trim() === 'מספר הזמנה')) throw new Error('לא נמצאה טבלת הזמנות של B-On');
  const hashOf = hashes(rows);
  const built = buildState({ reservations: rows, clients: [['שם']], settings: st.settings, today }).state;
  const have = new Map(st.bookings.filter(b => b.bonId).map(b => [b.id, b]));
  const byNo = new Map();
  for (const b of built.bookings) (byNo.get(b.bonId) || byNo.set(b.bonId, []).get(b.bonId)).push(b);
  for (const list of byNo.values()) spread(list);
  const guestByKey = new Map(st.guests.map(g => [Core.phoneKey(g.phone), g]).filter(([k]) => k));

  const ch = { bookings: {}, guests: {} }, marks = [];
  const report = { read: byNo.size, added: [], updated: [], manual: [], differs: [], marked: 0, skippedCancelled: 0 };
  const label = list => ({ no: list[0].bonId, guest: list[0].guest.name, from: list[0].from, to: list[0].to, units: list.map(b => b.unit) });

  for (const [no, list] of byNo) {
    const mine = list.map(b => have.get(b.id));
    if (mine.every(x => !x)) {
      // New in B-On. Also not already in the calendar under another shape (linked <-> single).
      if (st.bookings.some(b => b.bonId === no)) { report.manual.push(Object.assign(label(list), { why: 'מספר היחידות השתנה ב-B-On' })); continue; }
      if (list[0].status === 'cancelled') { report.skippedCancelled++; continue; }
      for (const b of list) {
        const k = Core.phoneKey(b.guest.phone);
        const g = k && guestByKey.get(k);
        if (g) b.guestId = g.id;
        else if (b.guestId) {
          const ng = { id: b.guestId, name: b.guest.name, phone: b.guest.phone, email: b.guest.email || '', idNo: '', notes: '', blacklist: false, blReason: '', vip: false };
          ch.guests[ng.id] = ng; guestByKey.set(k, ng);
        }
        b.notes = `הועתק מ-B-On אוטומטית, הזמנה ${no}`;
        b.log = [{ at, text: `הועתק מ-B-On (הזמנה ${no})` }];
        b.bonSnap = snap(b); b.bonHash = hashOf[no];
        ch.bookings[b.id] = b;
      }
      report.added.push(label(list));
      continue;
    }
    if (mine.some(x => !x)) { report.manual.push(Object.assign(label(list), { why: 'מספר היחידות השתנה ב-B-On' })); continue; }
    const changed = list.filter((b, i) => mine[i].bonSnap ? mine[i].bonSnap !== snap(b) : false);
    // First time this order is seen since the move: remember B-On's copy, change nothing.
    const unmarked = mine.filter(x => !x.bonSnap);
    if (!changed.length) {
      for (const [i, b] of list.entries()) if (!mine[i].bonSnap || mine[i].bonHash !== hashOf[no]) { const x = clone(mine[i]); x.bonSnap = snap(b); x.bonHash = hashOf[no]; marks.push(x); }
      report.marked += unmarked.length;
      // Seen for the first time: if the calendar already differs from B-On, say so (not changed here).
      if (unmarked.length && list.some((b, i) => !mine[i].bonSnap && snap(mine[i]) !== snap(b))) report.differs.push(label(list));
      continue;
    }
    if (list.length > 1) { report.manual.push(Object.assign(label(list), { why: 'הזמנה מקושרת (כמה יחידות) השתנתה ב-B-On' })); continue; }
    const x = applyBon(clone(mine[0]), list[0], at);
    x.bonSnap = snap(list[0]); x.bonHash = hashOf[no];
    ch.bookings[x.id] = x;
    report.updated.push(label(list));
  }
  // marks: unchanged bookings that only get B-On's copy remembered (stored as is, nothing to tell Beds24).
  return { ch, marks, report };
}
