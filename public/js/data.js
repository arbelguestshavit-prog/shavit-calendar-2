/* Sample data + the screens' data store. Everything here is fake.
   Prices, rules, availability and totals come from core.js (shared with the server).
   Two modes:
   - browser-only (the preview): data lives in this browser (localStorage);
   - server (wrangler pages dev / Cloudflare): data lives in D1. Every save()
     sends only what changed to /api/sync; the server checks it (double
     bookings, capacity) and refuses bad changes. */
const Store = (() => {
  const token = () => Array.from({ length: 3 }, () => Math.random().toString(36).slice(2, 9)).join('');
  const KEY = 'shavit-demo-v1';
  const Core = ShavitCore;
  const phoneKey = Core.phoneKey;
  const UNITS = Core.UNITS;
  const WHOLE = { id: 0, name: 'כל המתחם', type: 'נסגר כשיש הזמנה ביחידה' };

  const SOURCES = Core.SOURCES;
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

  // Fields added from B-On / EZGO: times, infants, discount, VAT exemption, language and terms,
  // origin, agent, car, notes for the guest vs internal, files, linked units, cards, payment requests, charges.
  const EXTRA = () => ({ checkinTime: '15:00', checkoutTime: '11:00', infants: 0, discount: 0, discountType: 'sum', vatExempt: false, lang: 'he', terms: null,
    origin: '', agent: '', car: '', custNotes: '', files: [], groupId: null, voucher: '', cards: [], requests: [], charges: [], tasks: [] });
  const ORIGIN_OF = { booking: 'בוקינג', bot: 'וואטסאפ', phone: 'טלפון' };

  function seed() {
    const t = U.today();
    const d = n => U.add(t, n);
    const g = (name, phone) => ({ name, phone, email: '', idNo: '' });
    const B = (o) => Object.assign({
      id: U.uid('b'), unit: null, kind: 'stay', source: 'phone', status: 'confirmed',
      guest: g('', ''), adults: 2, children: 0, notes: '', priceOverride: null, depositPct: 0,
      addons: { breakfast: { on: false, adults: 2, children: 0, days: 1 }, dinner: { on: false, adults: 2, children: 0, days: 1 } },
      payments: [], card: null, invoices: [], signature: null, ...EXTRA(),
      reminders: { confirm: true, deposit: true, arrival: true, checkin: true, review: false },
      log: [{ at: U.now(), text: 'נוצרה (נתוני דוגמה)' }], extRef: null, payToken: token(), createdAt: new Date(Date.now() - 3 * 864e5).toISOString(),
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
    // (make room for it: the generated sample stays could overlap this date)
    for (let i = bookings.length - 1; i >= 0; i--) { const x = bookings[i]; if (x.unit === 7 && x.status !== 'cancelled' && x.from < d(-74) && d(-75) < x.to) bookings.splice(i, 1); }
    bookings.push(B({ unit: 7, from: d(-75), to: d(-74), source: 'bot', guest: g('רועי ב.', '050-6660666'), _paidFull: true, notes: 'רעש עד מאוחר, תלונות של שכנים' }));
    const notes = { [d(0)]: 'להזמין גז לפני שבת', [d(1)]: 'אורחי יחידה 3 מגיעים מאוחר', [d(2)]: 'טכנאי מזגן ביחידה 4 בבוקר', [d(4)]: 'לקנות פירות לסלסלות', [d(5)]: 'לבדוק את הג׳קוזי ביחידה 7' };
    const periods = [
      Object.assign(makePeriod('p1', 'מחירון בסיס 2026–2027', '2026-01-01', '2027-12-31', 1, 150), { minNights: [1, 1, 2], los: [{ nights: 3, pct: 10 }] }),
      makePeriod('p2', 'חנוכה', '2026-12-05', '2026-12-12', 1.15, 180),
      Object.assign(makePeriod('p3', 'פסח 2027', '2027-04-21', '2027-04-28', 1.25, 200), { minNights: [2, 2, 2], bookingPct: 18 }),
    ];
    // A few sample rule/price overrides so the grid shows each state.
    const rules = {};
    const ov = { direct: {}, booking: {} };
    rules[`7|${d(5)}`] = { minNights: 2 };
    rules[`6|${d(4)}`] = { cta: true };
    rules[`1|${d(6)}`] = { ctd: true };
    rules[`5|${d(10)}`] = { closed: true };
    for (const b of bookings) b.addons = toLines(b.addons);
    // Statuses as on a real day: past stays checked out, today's stays checked in, some future ones waiting.
    let k = 0;
    for (const b of bookings) {
      if (b.kind === 'block') { b.origin = ''; continue; }
      k++;
      if (!b.origin) b.origin = b.source === 'phone' && k % 4 === 0 ? ['אורח חוזר', 'המלצה', 'אתר הבית', 'פייסבוק'][k % 16 / 4 | 0] : ORIGIN_OF[b.source];
      // Sample: some direct bookings came through the newer sales channels.
      if (b.source === 'phone' && !b.groupId) b.source = { 'אורח חוזר': 'returning', 'המלצה': 'friend', 'פייסבוק': 'facebook' }[b.origin] || 'phone';
      if (/^[A-Za-z]/.test(b.guest.name)) { b.lang = ['en', 'en', 'ru'][k % 3]; b.vatExempt = k % 2 === 0; }
      if (b.status === 'cancelled') continue;
      if (b.to <= t) b.status = 'checkedout';
      else if (b.from < t) b.status = 'checkedin';
      else if (b.from > d(1) && b.source !== 'booking' && k % 5 === 0) b.status = 'pending';
    }
    // Linked units: one family took two units together.
    const grp = U.uid('grp');
    for (const [unit, adults, children] of [[3, 2, 2], [4, 2, 3]]) bookings.push(B({ unit, from: d(4), to: d(6), source: 'phone', origin: 'המלצה', groupId: grp, guest: g('משפחות שגיא ובר', '052-4441188'), adults, children, depositPct: 50, addons: [], car: '12-345-67', custNotes: 'מגיעים עם כלב קטן, אושר', notes: 'משפחה מורחבת, לשים את היחידות קרובות' }));
    // A saved card and an open payment request on one booking, so the payment screen shows each part.
    const ab = bookings.find(b => b.guest.name === 'משפחת אברהם');
    if (ab) {
      ab.cards = [{ id: U.uid('c'), token: 'tok_SAMPLE' + Math.random().toString(36).slice(2, 8), last4: '4242', exp: '0828', holder: 'משה אברהם', idNo: '', brand: 'Visa', at: U.now() }];
      ab.requests = [{ id: U.uid('r'), kind: 'pay', at: U.now(), amount: 800, maxPayments: 3, doctype: 'invrec', channel: 'whatsapp', to: ab.guest.phone, name: ab.guest.name, description: 'יתרה להזמנה', status: 'open' }];
    }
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
    return { v: 5, guests, addonCatalog: U.clone(DEFAULT_ADDONS), bookings, notes, periods, rules, ov, wholeClosed: {}, settings: { payProvider: 'zcredit', depositPct: 0, vatPct: 18, checkinTime: '15:00', checkoutTime: '11:00' }, apiLog: [] };
  }

  let S;
  function load() {
    try { const raw = localStorage.getItem(KEY); if (raw) { S = JSON.parse(raw); if (S.v === 5) { for (const b of S.bookings) if (!b.rates) freeze(b); Core.numberBookings(S); return; } } } catch (e) { /* storage off */ }
    S = seed(); finishSeed(); // older demo data is replaced, it was all sample data anyway
  }
  // Past sample bookings are marked fully paid (needs prices, so runs after S exists).
  function finishSeed() {
    for (const b of S.bookings) freeze(b);
    Core.numberBookings(S);
    for (const b of S.bookings) if (b._paidFull) { delete b._paidFull; const t = totals(b); b.payments = [{ amount: t.total, at: U.dmy(b.from), method: b.source === 'booking' ? 'בוקינג' : 'אשראי', ref: '' }]; }
  }
  // With a server, nothing is kept in the browser: the data lives in the database only
  // (no stale copy to fall back on by mistake, and nothing left on the device after "יציאה").
  function saveLocal() { if (remote) return; try { localStorage.setItem(KEY, JSON.stringify(S)); } catch (e) { /* storage off */ } }
  function save() { Core.numberBookings(S); saveLocal(); if (remote) { dirty = true; schedulePush(); } }
  function reset() {
    // With a server, the data on screen is replaced only after the server agreed to the reset.
    // (Otherwise a refused reset would leave sample data here, and the next save would send it.)
    const keepS = S;
    S = seed(); finishSeed();
    if (remote) { const fresh = S; S = keepS; return api('POST', '/api/import', { state: fresh, force: true }).then(refresh); }
    saveLocal();
  }

  /* ---------- server mode ---------- */
  let channel = { mode: 'mock', pending: 0, error: '' }; // the channel manager connection, as the server reports it
  let demo = false; // the server says it is in demo mode (sample data, reset allowed)
  let remote = false, synced = null, pushTimer = null, pushing = Promise.resolve();
  // Something was saved here since the last send. Comparing the whole data (thousands of guests) is slow
  // on a phone and blocks scrolling, so it is done only when there is something to send.
  let dirty = false;
  let rev = null;          // the server's change counter that our copy matches
  let unsaved = false;     // changes made here that the server has not confirmed yet
  let down = '';           // the server exists but did not answer at start-up (the screens stay locked)
  let retryTimer = null;
  const PEND = 'shavit-pending-v1', SEEN = 'shavit-server';
  const ls = { get: k => { try { return localStorage.getItem(k); } catch (e) { return null; } }, set: (k, v) => { try { localStorage.setItem(k, v); } catch (e) { /* storage off */ } }, del: k => { try { localStorage.removeItem(k); } catch (e) { /* storage off */ } } };
  async function api(method, url, body) {
    let r;
    try { r = await fetch(url, { method, headers: body ? { 'content-type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined }); }
    catch (e) { throw Object.assign(new Error('אין חיבור לשרת'), { network: true }); }
    let data = null;
    try { data = await r.json(); } catch (e) { /* not json */ }
    // The login expired (or was never made): back to the login page instead of showing sample data.
    if (r.status === 401 && data && data.login && typeof location !== 'undefined') { location.href = '/login'; throw Object.assign(new Error('צריך להתחבר מחדש'), { login: true, status: 401 }); }
    if (!r.ok) { const err = new Error((data && data.error) || `שגיאת שרת ${r.status}`); err.status = r.status; err.data = data; throw err; }
    return data;
  }
  // A snapshot of each piece of state as JSON text, to send only what changed.
  function snap(st) {
    const m = (list, k = 'id') => Object.fromEntries((list || []).map(x => [x[k], JSON.stringify(x)]));
    const kv = o => Object.fromEntries(Object.entries(o || {}).map(([k, v]) => [k, JSON.stringify(v)]));
    return { bookings: m(st.bookings), guests: m(st.guests), notes: kv(st.notes), rules: kv(st.rules), ovd: kv(st.ov.direct), ovb: kv(st.ov.booking),
      periods: JSON.stringify(st.periods), settings: JSON.stringify(st.settings), addonCatalog: JSON.stringify(st.addonCatalog), wholeClosed: JSON.stringify(st.wholeClosed || {}), apiLog: st.apiLog.length };
  }
  function changes(a, b) {
    const d = (x, y) => { const set = {}; for (const k of new Set([...Object.keys(x), ...Object.keys(y)])) if (x[k] !== y[k]) set[k] = y[k] == null ? null : JSON.parse(y[k]); return set; };
    const c = {};
    for (const k of ['bookings', 'guests', 'notes', 'rules']) { const v = d(a[k], b[k]); if (Object.keys(v).length) c[k] = v; }
    const ovd = d(a.ovd, b.ovd), ovb = d(a.ovb, b.ovb);
    if (Object.keys(ovd).length || Object.keys(ovb).length) c.ov = { direct: ovd, booking: ovb };
    for (const k of ['periods', 'settings', 'addonCatalog', 'wholeClosed']) if (a[k] !== b[k]) c[k] = JSON.parse(b[k]);
    if (b.apiLog === 0 && a.apiLog > 0) c.clearApiLog = true;
    return c;
  }
  function schedulePush() { clearTimeout(pushTimer); pushTimer = setTimeout(() => { pushing = pushing.then(() => push()); }, 250); }
  function flush(force) { clearTimeout(pushTimer); pushing = pushing.then(() => push(force)); return pushing; }
  // Sends what changed here. Returns true when something was sent. force: compare even without a save.
  async function push(force) {
    if (!remote || !synced) return false;
    if (!force && !dirty && !unsaved) return false;
    dirty = false;
    const now = snap(S), c = changes(synced, now);
    if (!Object.keys(c).length) { if (unsaved) { unsaved = false; ls.del(PEND); } return false; }
    let resync = false;
    // Kept on this device until the server confirms, so a dropped connection, a server error or an
    // expired login never loses a booking: it is sent again (also after logging in again).
    ls.set(PEND, JSON.stringify({ at: Date.now(), changes: c }));
    try {
      const r = await api('POST', '/api/sync', c);
      synced = now;
      ls.del(PEND);
      if (unsaved) { unsaved = false; U.toast('החיבור חזר, והכול נשמר בשרת', 'ok'); }
      // Nobody else saved in between: our copy is exactly the server's, so the next check reads one line.
      if (r && r.prevRev != null && String(r.prevRev) === String(rev) && r.rev - r.prevRev === r.bumps) rev = r.rev;
      if (r && r.warnings && r.warnings.length) U.toast(r.warnings[0], '');
      // Saved here, but Beds24 did not take the update: the server keeps it and sends it again by itself.
      if (r && r.channel) { const was = channel.pending; channel = Object.assign({}, channel, r.channel); if (r.channel.pending && !was) U.toast('נשמר ביומן. העדכון ל-Beds24 לא עבר עכשיו, והוא יישלח שוב אוטומטית', 'err'); }
      // The server refused only the bad bookings and saved everything else.
      if (r && r.rejected && r.rejected.length) { U.toast(`השרת לא שמר את ${r.rejected[0].guest || 'ההזמנה'}: ${r.rejected[0].error}`, 'err'); resync = true; }
      if (r && r.adjusted && r.adjusted.length) { U.toast('הזמנה מהערוץ נכנסה על יחידה תפוסה ומחכה בחניה', 'err'); resync = true; }
    } catch (e) {
      if (e.network || e.login || !e.status || e.status >= 500) {
        // Not saved and not refused: keep what is on screen and try again by itself.
        if (!unsaved) U.toast('השינוי עוד לא נשמר בשרת (אין חיבור). הוא שמור במכשיר הזה ויישלח שוב אוטומטית. לא לסגור את הדף.', 'err');
        unsaved = true;
        clearTimeout(retryTimer);
        if (!e.login) retryTimer = setTimeout(() => { pushing = pushing.then(() => push()); }, 8000);
        return true;
      }
      ls.del(PEND);
      unsaved = false;
      U.toast('השמירה בשרת נכשלה: ' + e.message, 'err');
      resync = true;
    }
    if (!resync) return true;
    // Changes made while this save was on its way are sent before reloading, so nothing is lost.
    if (Object.keys(changes(now, snap(S))).length) await push(true);
    await refresh();
    if (window.App) App.refresh();
    return true;
  }
  async function refresh() { return take(await api('GET', '/api/state' + (rev != null && synced ? '?rev=' + encodeURIComponent(rev) : ''))); }
  function take(st) {
    if (st.channel) channel = st.channel;
    demo = !!st.demo;
    if (st.unchanged) return false; // nothing new on the server
    rev = st.rev != null ? st.rev : null;
    S = Object.assign({ v: 5, apiLog: [] }, st.state);
    synced = snap(S);
    if (Core.numberBookings(S)) save(); else saveLocal(); // bookings that arrived without a number get one
    return true;
  }
  // Called once at start-up: if our server answers, switch to server mode.
  async function connect() {
    try {
      const h = await api('GET', '/api/health');
      if (!h || h.app !== 'shavit-calendar') return false;
      remote = true;
      ls.set(SEEN, '1');
      ls.del(KEY);
      if (h.empty && h.demo !== false) await api('POST', '/api/import', { state: S }); // first run in demo mode: load the sample data into D1
      await sendPending();
      await refresh();
      return true;
    } catch (e) {
      // This address has a server (it answered before, or it answers with an error now): never carry on
      // with browser-only data as if nothing happened. Only the preview (no server at all) works offline.
      if (remote || ls.get(SEEN) === '1' || (e.status && e.status !== 404)) down = e.message || 'אין חיבור לשרת';
      remote = false;
      return false;
    }
  }
  // Changes that an earlier visit could not save (connection dropped, login expired) are sent first.
  async function sendPending() {
    let p = null;
    try { p = JSON.parse(ls.get(PEND)); } catch (e) { p = null; }
    if (!p || !p.changes) return;
    if (Date.now() - p.at > 24 * 3600 * 1000) { ls.del(PEND); U.toast('שינוי ישן שלא נשמר (מלפני יותר מיממה) לא נשלח. כדאי לבדוק את ההזמנה האחרונה שעבדת עליה.', 'err'); return; }
    try {
      const r = await api('POST', '/api/sync', p.changes);
      ls.del(PEND);
      if (r && r.rejected && r.rejected.length) U.toast(`השרת לא שמר את ${r.rejected[0].guest || 'ההזמנה'}: ${r.rejected[0].error}`, 'err');
      else U.toast('שינוי שלא נשמר קודם נשמר עכשיו בשרת', 'ok');
    } catch (e) {
      if (e.status && e.status < 500 && !e.login) { ls.del(PEND); U.toast('שינוי שלא נשמר קודם נדחה בשרת: ' + e.message, 'err'); } else throw e;
    }
  }
  // Pull fresh data from the server (e.g. a booking that came from Booking.com).
  async function pull() {
    if (!remote) return false;
    if (dirty || unsaved) { await flush(); if (unsaved) return false; } // never replace what is on screen while something here is still unsaved
    // Usually the server answers "nothing new" in one line, and the phone does no heavy work at all.
    const st = await api('GET', '/api/state' + (rev != null && synced ? '?rev=' + encodeURIComponent(rev) : ''));
    if (st.unchanged) return take(st);
    // Something new on the server. First send anything changed here (even a change made without a save),
    // so the server's copy does not overwrite it; if something was sent, read the server again.
    const sent = await flush(true);
    if (unsaved) return false;
    return sent ? refresh() : take(st);
  }

  /* ---------- prices, rules, occupancy, money: see core.js ---------- */
  const C = Core.make(() => S);
  const { freeze, price, basePrice, extra, rule, period, avail, occupant, conflicts, dayStats, nights, totals, plan, active, covers, checkStay, quote, channelDay, group } = C;
  // Every saved card of a booking: the guarantee card and cards saved on the payment screen.
  const cards = b => [...(b.card ? [Object.assign({ id: 'guar', guarantee: true }, b.card)] : []), ...(b.cards || [])];
  const lineTotal = Core.lineTotal;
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
    freeze(b); // keep the prices the booking was made with
    const i = S.bookings.findIndex(x => x.id === b.id);
    if (i >= 0) S.bookings[i] = b; else S.bookings.push(b);
    save();
  }
  const get = id => S.bookings.find(b => b.id === id);
  // A plain WhatsApp link to the guest (wa.me): opens the owner's own WhatsApp with the chat, and
  // optionally a ready text that the owner sends by hand. No API and nothing is sent by the system.
  function waLink(b, text) {
    const n = phoneKey(b && b.guest && b.guest.phone);
    return n ? `https://wa.me/${n}${text ? '?text=' + encodeURIComponent(text) : ''}` : '';
  }
  const confirmText = b => { const m = Core.messages(b, totals(b), payUrl(b), hasAddon(b, 'breakfast')).find(x => x.k === 'confirm'); return m ? m.text : ''; };
  // Ready texts for the owner's own WhatsApp buttons on a booking (click to chat, sent by hand).
  // invoice: the newest document issued for the booking; empty when none was issued yet.
  function waTexts(b) {
    const t = totals(b), full = ((b.guest && b.guest.name) || '').trim();
    const name = /^(משפחת|משפחות|מר|גב׳|ד״ר)\s/.test(full) ? full : full.split(' ')[0] || '';
    const hi = name ? `שלום ${name}, ` : 'שלום, ';
    const inv = (b.invoices || []).filter(i => i && i.url).slice(-1)[0];
    const amount = t.depositDue > 0 ? t.depositDue : t.balance;
    return {
      invoice: inv ? `${hi}החשבונית שלך מצימרים שביט מוכנה (מספר ${inv.docnum}).\nהנה החשבונית: ${inv.url}\nתודה!` : '',
      pay: `${hi}הלינק שלך לתשלום באשראי מוכן.${amount > 0 ? `\nסכום לתשלום: ${Core.dates.money(amount)}.` : ''}\nלתשלום מאובטח: ${payUrl(b, 'deposit')}\nתודה, צימרים שביט`,
      guarantee: `${hi}הלינק שלך לאשראי לביטחון מוכן.\nזה רק לביטחון, הכסף לא נלקח ולא יבוצע חיוב.\nלהזנת הכרטיס בצורה מאובטחת: ${payUrl(b, 'guarantee')}\nתודה, צימרים שביט`,
    };
  }
  // A screen may hold a booking object while fresh data replaces the whole state (server pull).
  // Before saving, put that object back in the state so its changes are not lost.
  function keep(b) { if (!b || !b.id) return b; const i = S.bookings.findIndex(x => x.id === b.id); if (i >= 0 && S.bookings[i] !== b) S.bookings[i] = b; return b; }
  function remove(id) { S.bookings = S.bookings.filter(b => b.id !== id); save(); }
  function blank(o = {}) {
    const t = U.today();
    return Object.assign({
      id: U.uid('b'), unit: 1, kind: 'stay', source: 'phone', status: 'confirmed', from: t, to: U.add(t, 1),
      guest: { name: '', phone: '', email: '', idNo: '' }, adults: 2, children: 0, notes: '', priceOverride: null,
      depositPct: 0, // no deposit by default (the owner's usual terms); can be set per booking
      addons: [],
      payments: [], card: null, cardRequest: null, invoices: [], signature: null,
      reminders: { confirm: false, deposit: false, arrival: false, checkin: false, review: false },
      log: [], extRef: null, isNew: true, payToken: token(), createdAt: new Date().toISOString(),
    }, EXTRA(), { checkinTime: S.settings.checkinTime || '15:00', checkoutTime: S.settings.checkoutTime || '11:00', origin: 'טלפון' }, o);
  }
  // The permanent payment link for a booking. In server mode it is our own
  // /pay/<token> page, which makes a fresh provider payment page on every open.
  const payUrl = (b, kind = 'deposit') => remote ? `${location.origin}/pay/${b.payToken}?k=${kind}` : `https://pay.shavit.example/pay/${b.payToken || b.id}?k=${kind}`;

  load();

  return {
    UNITS, WHOLE, SOURCES, addonLine, lineTotal, catalog, hasAddon, guest, findGuest, guestBookings, linkGuest, phoneKey, get state() { return S; }, save, saveLocal, reset,
    price, basePrice, extra, rule, period, avail, occupant, conflicts, dayStats, checkStay, quote, channelDay,
    freeze, nights, totals, plan, upsert, get, waLink, confirmText, waTexts, keep, remove, blank, active, covers, payUrl, group, cards, EXTRA, STATUSES: Core.STATUSES, ORIGINS: Core.ORIGINS,
    connect, pull, api, get remote() { return remote; }, get channel() { return channel; }, get demo() { return demo; }, get unsaved() { return unsaved; }, get down() { return down; }, get known() { return ls.get(SEEN) === '1'; }, forget() { ls.del(KEY); },
  };
})();
