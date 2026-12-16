/* B-On (Book-Online) export -> this calendar's state, for the one-time move.
   Inputs (Excel files exported from B-On, already turned into rows by the caller):
     reservations: rows of the "דוח הזמנות" export (header row "מספר הזמנה", ...)
     clients:      rows of "ייצוא לקוחות" (header row "שם", "טלפון", ...)
     prices:       output of parseBonPrices() (tools/bon-prices.mjs)
   Output: { state, report }: state goes to /api/import, report is what the manager checks first.
   Nothing here talks to any service. */
import '../public/js/core.js';
const Core = globalThis.ShavitCore;

export const UNIT_BY_NAME = { 'חדר שינה ומרפסת 1': 1, 'חדר שינה ומרפסת2': 2, 'חדר שינה ומרפסת3': 3, 'חדר שינה ומרפסת4': 4, '2 חדרי שינה וסלון': 5, 'חדר דאבל6': 6, 'חדר פשוט': 7 };
export const WHOLE = 'כל המתחם';
const STATUS = { "בוצע צ'ק אאוט": 'checkedout', 'מאושרת': 'confirmed', 'חדשה': 'pending', "בוצע צ'ק אין": 'checkedin', 'מבוטלת': 'cancelled' };
const iso = dmy => { const m = String(dmy || '').match(/^(\d\d)-(\d\d)-(\d{4})$/); return m ? `${m[3]}-${m[2]}-${m[1]}` : null; };
const num = v => { const n = parseFloat(String(v ?? '').replace(/[^\d.-]/g, '')); return Number.isFinite(n) ? n : 0; };
const str = v => (v == null ? '' : String(v).trim());
const r2 = n => Math.round(n * 100) / 100;

function table(rows, firstHeader) {
  const h = rows.findIndex(r => str(r[0]) === firstHeader);
  if (h < 0) throw new Error(`לא נמצאה שורת כותרות שמתחילה ב-"${firstHeader}"`);
  const head = rows[h].map(str);
  return rows.slice(h + 1).filter(r => str(r[0])).map(r => Object.fromEntries(head.map((k, i) => [k, r[i]])));
}

export function buildState({ reservations, clients, prices, settings, addonCatalog, periods, today }) {
  const report = { bookings: 0, future: 0, past: 0, groups: 0, guests: 0, guestsSkipped: 0, unknownUnits: [], totalMismatch: [], overlaps: [], skippedPrices: prices ? prices.skipped.length : 0 };
  today = today || Core.dates.todayIL();

  // Guests: one card per phone number. Rows without a usable phone are left out.
  const guests = [], byKey = new Map();
  const addGuest = (o) => {
    const k = Core.phoneKey(o.phone);
    if (!k) return null;
    let g = byKey.get(k);
    if (!g) { g = { id: 'g-bon-' + k, name: o.name || '', phone: o.phone, email: o.email || '', idNo: o.idNo || '', notes: '', blacklist: false, blReason: '', vip: false }; byKey.set(k, g); guests.push(g); }
    for (const f of ['name', 'email', 'idNo']) if (!g[f] && o[f]) g[f] = o[f];
    if (o.phone2 && !g.phone2) g.phone2 = o.phone2;
    if (o.address && !g.address) g.address = o.address;
    if (o.marketing) g.marketing = o.marketing;
    return g;
  };
  for (const c of table(clients, 'שם')) {
    const g = addGuest({ name: str(c['שם']).replace(/^[:\s]+|[:\s]+$/g, ''), phone: str(c['טלפון']), email: str(c['אימייל']).replace(/^[:\s]+/, ''), idNo: str(c['ת.ז']), phone2: str(c['טלפון 2']), address: str(c['כתובת']),
      marketing: { sms: str(c['מאשר דיוור ב-SMS']) === 'כן', email: str(c['מאשר דיוור באימייל']) === 'כן' } });
    if (!g) report.guestsSkipped++;
  }

  const st0 = { bookings: [], guests: [], periods: periods || [], ov: { direct: {}, booking: {} }, rules: {}, notes: {}, settings: settings || {}, addonCatalog: [] };
  const C = Core.make(() => st0);
  const vatPct = st0.settings.vatPct != null ? +st0.settings.vatPct : 18;

  // Bookings: one per unit. A B-On row with several units becomes a linked order (same groupId).
  const bookings = [];
  for (const r of table(reservations, 'מספר הזמנה')) {
    const no = str(r['מספר הזמנה']);
    const from = iso(r['תאריך כניסה']), to = iso(r['תאריך יציאה']);
    const names = str(r['יחידת אירוח']).split(',').map(s => s.trim()).filter(Boolean)
      .flatMap(n => (n === WHOLE ? Object.keys(UNIT_BY_NAME) : [n])); // whole compound = all 7 units, linked
    const units = names.map(n => UNIT_BY_NAME[n]);
    if (!from || !to || !units.length || units.some(u => !u)) { report.unknownUnits.push({ no, units: names }); continue; }
    const [adults, children, infants] = str(r['הרכב האורחים']).split('/').map(x => parseInt(x, 10) || 0);
    const tourist = str(r['לקוח תייר / ללא מע"מ']) === 'כן';
    const lodging = num(r['עלות האירוח']), extras = num(r['סה"כ תוספות']), paid = num(r['סה״כ שולם']), bonTotal = num(r['סה"כ כולל מע״מ']);
    const created = iso(r['נוצר בתאריך']);
    const phone = str(r['טלפון']);
    const g = addGuest({ name: str(r['שם מלא']), phone, email: str(r['אימייל']), address: str(r['כתובת']) });
    const groupId = units.length > 1 ? `grp-bon-${no}` : null;
    if (groupId) report.groups++;
    const mine = [];
    units.forEach((unit, i) => {
      const first = i === 0;
      const b = {
        id: `bon-${no}${units.length > 1 ? '-' + unit : ''}`, kind: 'stay', unit, from, to,
        status: STATUS[str(r['סטטוס'])] || 'confirmed',
        source: str(r['מקור ההזמנה']) === 'Booking' ? 'booking' : 'phone',
        guest: { name: str(r['שם מלא']), phone, email: str(r['אימייל']), idNo: '' },
        adults: first ? adults : 0, children: first ? children : 0, infants: first ? infants : 0,
        notes: [str(r['הערות לשימוש פנימי']), `הועבר מ-B-On, הזמנה ${no}`].filter(Boolean).join('\n'),
        // B-On shows a tourist's price without VAT; here prices include VAT and the tourist flag takes it off.
        priceOverride: first ? (tourist ? r2(lodging * (1 + vatPct / 100)) : lodging) : 0, vatExempt: tourist, depositPct: 0,
        addons: first && extras ? [{ lid: 'bon-extras', id: 'bon-extras', name: 'תוספות (מ-B-On)', mode: 'item', qty: 1, price: tourist ? r2(extras * (1 + vatPct / 100)) : extras }] : [],
        payments: first && paid ? [{ amount: paid, at: created ? `${created}T12:00:00` : '', method: 'B-On', ref: str(r['מספרי חשבוניות / קבלות']) }] : [],
        card: null, invoices: [], signature: null, log: [], bonId: no,
        reminders: { confirm: false, deposit: false, arrival: false, checkin: false, review: false },
      };
      if (g) b.guestId = g.id;
      if (created) b.createdAt = `${created}T12:00:00`;
      if (groupId) b.groupId = groupId;
      bookings.push(b); mine.push(b);
    });
    if (to > today) report.future++; else report.past++;
    report.bookings++;
    // Our total must equal B-On's total for the row.
    const ours = mine.reduce((s, b) => s + C.totals(b).total, 0);
    if (Math.abs(ours - bonTotal) > 1) report.totalMismatch.push({ no, bon: bonTotal, ours: r2(ours), tourist });
  }

  // Two stays on the same unit and night = something to fix by hand before the switch.
  const byUnit = {};
  for (const b of bookings) if (b.status !== 'cancelled') (byUnit[b.unit] = byUnit[b.unit] || []).push(b);
  for (const list of Object.values(byUnit)) {
    list.sort((a, b) => (a.from < b.from ? -1 : 1));
    for (let i = 1; i < list.length; i++) if (list[i].from < list[i - 1].to) report.overlaps.push([list[i - 1].bonId, list[i].bonId]);
  }

  report.guests = guests.length;
  const state = {
    v: 5, bookings, guests, periods: periods || [],
    ov: { direct: prices ? prices.direct : {}, booking: {} },
    rules: prices ? prices.rules : {}, notes: {},
    settings: settings || { payProvider: 'zcredit', depositPct: 30 }, addonCatalog: addonCatalog || [], wholeClosed: {}, apiLog: [],
  };
  return { state, report };
}

/* One price period for the whole span of the B-On prices, in place of the sample periods.
   Day prices from B-On set every night; the period only gives the fallback price per day type
   (most common B-On price for that unit and day type), no default minimum nights and no
   length-of-stay discount, as in B-On. Booking.com prices were not read from B-On, so they
   start equal to the direct prices. */
export function bonPeriod(prices, extra = 100) {
  const st = { periods: [], rules: {}, ov: { direct: {}, booking: {} }, bookings: [], settings: {} };
  const C = Core.make(() => st);
  const seen = {};
  let from = null, to = null;
  for (const [k, o] of Object.entries(prices.direct)) {
    const [u, d] = k.split('|');
    if (u === '0') continue;
    if (!from || d < from) from = d;
    if (!to || d > to) to = d;
    const key = `${u}|${C.dayType(d)}`;
    (seen[key] = seen[key] || {})[o.price] = ((seen[key] || {})[o.price] || 0) + 1;
  }
  const mode = key => { const c = seen[key] || {}; return +Object.keys(c).sort((a, b) => c[b] - c[a])[0] || 0; };
  const p = { id: 'bon', name: 'מחירון B-On', from, to, prices: {}, extra: { direct: extra, booking: extra }, minNights: [1, 1, 1], los: [] };
  for (const u of Core.UNITS) {
    const direct = [0, 1, 2].map(t => mode(`${u.id}|${t}`));
    p.prices[u.id] = { direct, booking: direct.slice() };
  }
  return p;
}
