/* Sample data + domain logic. Everything here is fake.
   In stage 2 this state moves to Cloudflare D1 behind a Worker API; the
   function names below are the contract the screens rely on. */
const Store = (() => {
  const KEY = 'shavit-demo-v1';
  const phoneKey = p => { const d = String(p || '').replace(/\D/g, ''); return d.length < 7 ? '' : d.replace(/^0/, '972'); };

  const UNITS = [
    { id: 1, name: 'יחידה 1', type: 'חדר שינה + סלון', base: 2, max: 6 },
    { id: 2, name: 'יחידה 2', type: 'חדר שינה + סלון', base: 2, max: 6 },
    { id: 3, name: 'יחידה 3', type: 'חדר שינה + סלון', base: 2, max: 6 },
    { id: 4, name: 'יחידה 4', type: 'חדר שינה + סלון', base: 2, max: 6 },
    { id: 5, name: 'יחידה 5', type: 'שני חדרי שינה', base: 4, max: 7 },
    { id: 6, name: 'יחידה 6', type: 'דאבל', base: 2, max: 2 },
    { id: 7, name: 'יחידה 7', type: 'חדר פשוט', base: 2, max: 2 },
  ];
  const WHOLE = { id: 0, name: 'כל המתחם', type: 'נסגר כשיש הזמנה ביחידה' };

  const SOURCES = {
    booking: { label: 'בוקינג', icon: 'B' },
    bot: { label: 'בוט וואטסאפ', icon: 'W' },
    phone: { label: 'טלפון או ידני', icon: 'ט' },
  };
  // Default add-on catalog. mode "person": price per adult / child (x days);
  // mode "item": fixed price x quantity. Editable in the add-ons manager.
  const DEFAULT_ADDONS = [
    { id: 'breakfast', name: 'ארוחת בוקר', mode: 'person', adult: 85, child: 45, dayWord: 'בקרים' },
    { id: 'dinner', name: 'ארוחת ערב', mode: 'person', adult: 140, child: 70, dayWord: 'ערבים', sample: true },
    { id: 'wine', name: 'בקבוק יין', mode: 'item', price: 120, sample: true },
    { id: 'romance', name: 'עיצוב רומנטי לחדר', mode: 'item', price: 250, sample: true },
    { id: 'late', name: 'יציאה מאוחרת', mode: 'item', price: 150, sample: true },
  ];
  // A booking's add-on line keeps its own copy of name and prices, so editing
  // the catalog later does not change bookings already made.
  function addonLine(a, b, o = {}) {
    const n = b && b.kind === 'stay' && b.to > b.from ? U.diff(b.from, b.to) : 1;
    return Object.assign({ lid: U.uid('l'), addonId: a.id, name: a.name, mode: a.mode, adult: a.adult || 0, child: a.child || 0, price: a.price || 0, dayWord: a.dayWord || 'ימים',
      adults: b ? +b.adults || 0 : 2, children: b ? +b.children || 0 : 0, days: n, qty: 1 }, o);
  }
  // Old sample format {breakfast:{on,adults,children,days}} -> list of lines.
  function toLines(obj) {
    if (Array.isArray(obj)) return obj;
    return Object.entries(obj || {}).filter(([, x]) => x && x.on).map(([k, x]) => addonLine(DEFAULT_ADDONS.find(a => a.id === k), null, { adults: +x.adults || 0, children: +x.children || 0, days: +x.days || 1 }));
  }

  // Weekday price / Thursday night / Friday night, per plan.
  const BASE = {
    1: [950, 1150, 1350], 2: [950, 1150, 1350], 3: [1100, 1300, 1550], 4: [1100, 1300, 1550],
    5: [1250, 1500, 1750], 6: [750, 900, 1050], 7: [550, 650, 750],
  };
  const bk = p => Math.round(p * 1.16 / 50) * 50;
  function makePeriod(id, name, from, to, factor, extra) {
    const prices = {};
    for (const u of UNITS) {
      const d = BASE[u.id].map(p => Math.round(p * factor / 50) * 50);
      prices[u.id] = { direct: d, booking: d.map(bk) };
    }
    return { id, name, from, to, prices, extra: { direct: extra, booking: Math.round(extra * 1.2) } };
  }

  function seed() {
    const t = U.today();
    const d = n => U.add(t, n);
    const g = (name, phone) => ({ name, phone, email: '', idNo: '' });
    const B = (o) => Object.assign({
      id: U.uid('b'), unit: null, kind: 'stay', source: 'phone', status: 'confirmed',
      guest: g('', ''), adults: 2, children: 0, notes: '', priceOverride: null, depositPct: 30,
      addons: { breakfast: { on: false, adults: 2, children: 0, days: 1 }, dinner: { on: false, adults: 2, children: 0, days: 1 } },
      payments: [], card: null, invoices: [], signature: null,
      reminders: { confirm: true, deposit: true, arrival: true, checkin: true, review: false },
      log: [{ at: U.now(), text: 'נוצרה (נתוני דוגמה)' }], extRef: null,
    }, o);
    const bookings = [
      B({ unit: 1, from: d(0), to: d(1), source: 'bot', guest: g('משפחת כהן', '050-1234567'), adults: 2, children: 3, payments: [{ amount: 400, at: U.now(), method: 'אשראי', ref: 'ZC-90211' }] }),
      B({ unit: 1, from: d(4), to: d(6), source: 'booking', guest: g('יעל ואבי', '052-7654321'), extRef: 'BDC-4410938' }),
      B({ unit: 2, from: d(-1), to: d(2), source: 'booking', guest: g('Mark Davis', '+44 7700 900123'), extRef: 'BDC-4410211' }),
      B({ unit: 2, from: d(5), to: d(7), source: 'bot', guest: g('רונית ש.', '054-2223344'), children: 1 }),
      B({ unit: 3, from: d(1), to: d(4), source: 'phone', guest: g('משפחת אברהם', '050-9988776'), children: 4, addons: { breakfast: { on: true, adults: 2, children: 4, days: 3 }, dinner: { on: false, adults: 2, children: 0, days: 1 } }, payments: [{ amount: 1500, at: U.now(), method: 'העברה', ref: '' }] }),
      B({ unit: 4, from: d(0), to: d(1), source: 'bot', guest: g('נועה ג.', '053-1112233') }),
      B({ unit: 4, from: d(2), to: d(4), kind: 'block', guest: g('חסום לתחזוקה', ''), adults: 0, reminders: {} }),
      B({ unit: 5, from: d(5), to: d(7), source: 'booking', guest: g('Daniel Roth', '+49 151 23456789'), extRef: 'BDC-4412007' }),
      B({ unit: 6, from: d(-1), to: d(2), source: 'bot', guest: g('אורי ומיכל', '058-4445566'), addons: { breakfast: { on: true, adults: 2, children: 0, days: 2 }, dinner: { on: true, adults: 2, children: 0, days: 1 } } }),
      B({ unit: 6, from: d(3), to: d(5), source: 'booking', guest: g('דנה ק.', '050-3332211'), adults: 2, children: 0, extRef: 'BDC-4411876' }),
      B({ unit: 7, from: d(2), to: d(5), source: 'phone', guest: g('משפחת פרץ', '052-8887766'), adults: 2, children: 0 }),
      B({ unit: null, from: d(2), to: d(4), source: 'bot', guest: g('משפחת לוי', '054-6665544'), children: 2, notes: 'מחכה ליחידה פנויה' }),
      B({ unit: null, kind: 'meal', from: d(1), to: d(2), source: 'phone', guest: g('ארוחת בוקר', '050-7771122'), adults: 4, children: 0, addons: { breakfast: { on: true, adults: 4, children: 0, days: 1 }, dinner: { on: false, adults: 0, children: 0, days: 1 } } }),
    ];
    // More sample bookings: ~6 months back (for reports and guest history) and ~6 weeks ahead.
    const SUR = ['מזרחי', 'חדד', 'ביטון', 'אוחיון', 'פרידמן', 'שפירא', 'דהן', 'גבאי', 'קליין', 'אזולאי', 'נחום', 'רוזן', 'סויסה', 'בן דוד', 'אלמוג', 'וקנין', 'גולן', 'שלום', 'טל', 'יוסף'];
    const FIRST = ['אבי', 'שירן', 'דור', 'מאיה', 'יוסי', 'רותם', 'עמית', 'הילה', 'אלון', 'נטע', 'משה', 'קרן', 'איתי', 'שני', 'ניר', 'ליאור', 'אורית', 'גיא', 'ענבל', 'רועי'];
    const INTL = ['Sarah Klein', 'Tom Becker', 'John Smith', 'Anna Weiss', 'Lukas Meyer', 'Emma Brown', 'Pierre Martin', 'Olga Ivanova', 'David Levy', 'Mia Fischer'];
    let seq = 0;
    const freshGuest = () => {
      const k = seq++;
      if (k % 6 === 5) return [INTL[k % INTL.length] + (k > 60 ? ' ' + String.fromCharCode(65 + k % 26) + '.' : ''), `+44 7700 9${String(10000 + k * 37).slice(-5)}`];
      const name = k % 3 ? `${FIRST[(k * 7) % FIRST.length]} ${SUR[(k * 3 + Math.floor(k / 20)) % SUR.length]}` : 'משפחת ' + SUR[(k * 11) % SUR.length] + (k > 60 ? ' ' + FIRST[k % FIRST.length].charAt(0) + '.' : '');
      return [name, `05${k % 5}-${String(3000000 + k * 104729).slice(-7)}`];
    };
    // returning guests who also appear in the current week
    const regulars = [['משפחת כהן', '050-1234567'], ['משפחת אברהם', '050-9988776'], ['אורי ומיכל', '058-4445566'], ['רונית ש.', '054-2223344']];
    let r = 7;
    const rnd = () => (r = (r * 9301 + 49297) % 233280) / 233280;
    for (const u of UNITS) {
      for (const [startDay, endDay] of [[-215, -2], [8, 45]]) {
        let day = startDay + Math.floor(rnd() * 4);
        while (day < endDay) {
          const len = 1 + Math.floor(rnd() * 3);
          if (startDay < 0 && day + len > -1) break;
          const src = ['booking', 'bot', 'phone', 'booking'][Math.floor(rnd() * 4)];
          const [name, phone] = rnd() < 0.035 ? regulars[Math.floor(rnd() * regulars.length)] : freshGuest();
          const past = day < 0;
          bookings.push(B({ unit: u.id, from: d(day), to: d(day + len), source: src, guest: g(name, phone), children: u.max > 2 ? Math.floor(rnd() * 3) : 0,
            extRef: src === 'booking' ? 'BDC-44' + (20000 + bookings.length) : null, _paidFull: past,
            addons: rnd() < 0.35 ? { breakfast: { on: true, adults: 2, children: 0, days: len } } : {} }));
          // busier on weekends, quieter mid-week in the past
          day += len + (past ? Math.floor(rnd() * 5) : 1 + Math.floor(rnd() * 4));
        }
      }
    }
    // A cancelled past booking and a guest who is on the blacklist.
    bookings.push(B({ unit: 2, from: d(-40), to: d(-38), source: 'phone', status: 'cancelled', guest: g('רועי ב.', '050-6660666'), notes: 'ביטל יום לפני, לא שילם' }));
    bookings.push(B({ unit: 7, from: d(-75), to: d(-74), source: 'bot', guest: g('רועי ב.', '050-6660666'), _paidFull: true, notes: 'רעש עד מאוחר, תלונות של שכנים' }));
    const notes = { [d(0)]: 'להזמין גז לפני שבת', [d(1)]: 'אורחי יחידה 3 מגיעים מאוחר', [d(2)]: 'טכנאי מזגן ביחידה 4 בבוקר', [d(4)]: 'לקנות פירות לסלסלות', [d(5)]: 'לבדוק את הג׳קוזי ביחידה 7' };
    const periods = [
      makePeriod('p1', 'מחירון בסיס 2026–2027', '2026-01-01', '2027-12-31', 1, 150),
      makePeriod('p2', 'חנוכה', '2026-12-05', '2026-12-12', 1.15, 180),
    ];
    // A few sample rule/price overrides so the grid shows each state.
    const rules = {};
    const ov = { direct: {}, booking: {} };
    rules[`7|${d(5)}`] = { minNights: 2 };
    rules[`6|${d(4)}`] = { cta: true };
    rules[`1|${d(6)}`] = { ctd: true };
    rules[`5|${d(10)}`] = { closed: true };
    for (const b of bookings) b.addons = toLines(b.addons);
    // Guest cards, one per phone number.
    const guests = [];
    for (const b of bookings) {
      if (b.kind !== 'stay' && b.kind !== 'meal') continue;
      const key = phoneKey(b.guest.phone);
      let gst = key && guests.find(x => phoneKey(x.phone) === key);
      if (!gst) { gst = { id: U.uid('g'), name: b.guest.name, phone: b.guest.phone, email: '', idNo: '', notes: '', blacklist: false, blReason: '', vip: false }; guests.push(gst); }
      b.guestId = gst.id;
    }
    const roi = guests.find(x => x.name === 'רועי ב.');
    if (roi) Object.assign(roi, { blacklist: true, blReason: 'ביטול ברגע האחרון בלי תשלום, ורעש עד מאוחר בביקור הקודם', notes: 'לא לקבל בלי מקדמה מלאה' });
    const cohen = guests.find(x => x.name === 'משפחת כהן');
    if (cohen) Object.assign(cohen, { vip: true, notes: 'אוהבים את יחידה 1. ילד עם אלרגיה לבוטנים.' });
    return { v: 3, guests, addonCatalog: U.clone(DEFAULT_ADDONS), bookings, notes, periods, rules, ov, wholeClosed: {}, settings: { payProvider: 'zcredit', depositPct: 30 }, apiLog: [] };
  }

  let S;
  function load() {
    try { const raw = localStorage.getItem(KEY); if (raw) { S = JSON.parse(raw); if (S.v === 3) return; } } catch (e) { /* storage off */ }
    S = seed(); finishSeed(); // older demo data is replaced, it was all sample data anyway
  }
  // Past sample bookings are marked fully paid (needs prices, so runs after S exists).
  function finishSeed() {
    for (const b of S.bookings) if (b._paidFull) { delete b._paidFull; const t = totals(b); b.payments = [{ amount: t.total, at: U.dmy(b.from), method: b.source === 'booking' ? 'בוקינג' : 'אשראי', ref: '' }]; }
  }
  function save() { try { localStorage.setItem(KEY, JSON.stringify(S)); } catch (e) { /* storage off */ } }
  function reset() { S = seed(); finishSeed(); save(); }

  /* ---------- prices & rules ---------- */
  const dayType = date => { const w = U.dow(date); return w === 4 ? 1 : w === 5 ? 2 : 0; };
  function period(date) {
    let p = null;
    for (const x of S.periods) if (date >= x.from && date <= x.to) p = x; // later periods win
    return p;
  }
  function basePrice(plan, unit, date) {
    if (unit === 0) return UNITS.reduce((s, u) => s + price(plan, u.id, date), 0);
    const p = period(date);
    return p ? p.prices[unit][plan][dayType(date)] : 0;
  }
  function price(plan, unit, date) {
    const o = S.ov[plan][`${unit}|${date}`];
    return o && o.price != null ? o.price : basePrice(plan, unit, date);
  }
  function extra(plan, unit, date) {
    const o = S.ov[plan][`${unit}|${date}`];
    if (o && o.extra != null) return o.extra;
    const p = period(date); return p ? p.extra[plan] : 0;
  }
  const rule = (unit, date) => S.rules[`${unit}|${date}`] || {};

  /* ---------- occupancy ---------- */
  const active = b => b.status !== 'cancelled';
  const covers = (b, date) => b.from <= date && date < b.to;
  function occupant(unit, date) {
    return S.bookings.find(b => active(b) && b.unit === unit && (b.kind === 'stay' || b.kind === 'block') && covers(b, date));
  }
  function conflicts(unit, from, to, exceptId) {
    return S.bookings.filter(b => active(b) && b.id !== exceptId && b.unit === unit && (b.kind === 'stay' || b.kind === 'block') && b.from < to && from < b.to);
  }
  // 1 free, 0 booked, 0 closed. Returns {n, state:'free'|'booked'|'closed'}
  function avail(unit, date, r) {
    if (unit === 0) {
      const anyTaken = UNITS.some(u => avail(u.id, date).n === 0);
      return { n: anyTaken || r.closed ? 0 : 1, state: anyTaken || r.closed ? 'closed' : 'free', auto: anyTaken };
    }
    const o = occupant(unit, date);
    if (o && o.kind === 'block') return { n: 0, state: 'closed', block: true };
    if (o) return { n: 0, state: 'booked' };
    if ((r || rule(unit, date)).closed) return { n: 0, state: 'closed' };
    return { n: 1, state: 'free' };
  }
  function dayStats(date) {
    let occ = 0, people = 0;
    for (const u of UNITS) {
      const o = occupant(u.id, date);
      if (o && o.kind === 'stay') { occ++; people += (+o.adults || 0) + (+o.children || 0); }
    }
    return { occ, people, pct: Math.round(occ / UNITS.length * 100) };
  }

  /* ---------- booking money ---------- */
  const plan = b => b.source === 'booking' ? 'booking' : 'direct';
  function nights(b) {
    if (b.kind !== 'stay' || !b.unit || b.to <= b.from) return [];
    const u = UNITS.find(x => x.id === +b.unit);
    const extraPeople = Math.max(0, (+b.adults || 0) + (+b.children || 0) - u.base);
    return U.range(b.from, U.diff(b.from, b.to)).map(date => {
      const p = price(plan(b), +b.unit, date), e = extra(plan(b), +b.unit, date) * extraPeople;
      return { date, price: p, extra: e, total: p + e };
    });
  }
  function totals(b) {
    const lodgingCalc = nights(b).reduce((s, n) => s + n.total, 0);
    const lodging = b.kind !== 'stay' ? 0 : (b.priceOverride != null && b.priceOverride !== '' ? +b.priceOverride : lodgingCalc);
    const addons = {};
    let addonSum = 0;
    for (const x of b.addons) { const v = lineTotal(x); addons[x.lid] = v; addonSum += v; }
    const total = lodging + addonSum;
    const deposit = Math.round(total * (+b.depositPct || 0) / 100);
    const paid = b.payments.reduce((s, p) => s + (+p.amount || 0), 0);
    return { lodgingCalc, lodging, addons, addonSum, total, deposit, paid, balance: total - paid, depositDue: Math.max(0, deposit - paid) };
  }

  const lineTotal = x => x.mode === 'item' ? (+x.qty || 0) * (+x.price || 0) : ((+x.adults || 0) * (+x.adult || 0) + (+x.children || 0) * (+x.child || 0)) * (+x.days || 0);
  const catalog = () => S.addonCatalog;
  const hasAddon = (b, id) => b.addons.some(x => x.addonId === id);

  /* ---------- guests ---------- */
  const guest = id => S.guests.find(x => x.id === id);
  const findGuest = phone => { const k = phoneKey(phone); return k ? S.guests.find(x => phoneKey(x.phone) === k) : null; };
  const guestBookings = id => S.bookings.filter(b => b.guestId === id).sort((a, b) => b.from.localeCompare(a.from));
  // Link a booking to a guest card (by phone), creating the card if needed.
  function linkGuest(b) {
    if (b.kind === 'block') return null;
    let gst = (b.guestId && guest(b.guestId)) || findGuest(b.guest.phone);
    if (!gst) { gst = { id: U.uid('g'), name: b.guest.name, phone: b.guest.phone, email: b.guest.email, idNo: b.guest.idNo, notes: '', blacklist: false, blReason: '', vip: false }; S.guests.push(gst); }
    else { for (const k of ['email', 'idNo', 'phone']) if (b.guest[k] && !gst[k]) gst[k] = b.guest[k]; }
    b.guestId = gst.id;
    return gst;
  }

  function upsert(b) {
    const i = S.bookings.findIndex(x => x.id === b.id);
    if (i >= 0) S.bookings[i] = b; else S.bookings.push(b);
    save();
  }
  const get = id => S.bookings.find(b => b.id === id);
  function remove(id) { S.bookings = S.bookings.filter(b => b.id !== id); save(); }
  function blank(o = {}) {
    const t = U.today();
    return Object.assign({
      id: U.uid('b'), unit: 1, kind: 'stay', source: 'phone', status: 'confirmed', from: t, to: U.add(t, 1),
      guest: { name: '', phone: '', email: '', idNo: '' }, adults: 2, children: 0, notes: '', priceOverride: null,
      depositPct: S.settings.depositPct,
      addons: [],
      payments: [], card: null, cardRequest: null, invoices: [], signature: null,
      reminders: { confirm: true, deposit: true, arrival: true, checkin: true, review: false },
      log: [], extRef: null, isNew: true,
    }, o);
  }

  load();

  return {
    UNITS, WHOLE, SOURCES, addonLine, lineTotal, catalog, hasAddon, guest, findGuest, guestBookings, linkGuest, phoneKey, get state() { return S; }, save, reset,
    price, basePrice, extra, rule, period, avail, occupant, conflicts, dayStats,
    nights, totals, plan, upsert, get, remove, blank, active, covers,
  };
})();
