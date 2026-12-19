/* Shared domain logic: used by the browser screens AND by the server (Pages
   Functions + D1). Pure functions only, no DOM, no storage, no network.
   Works as a classic <script> (sets globalThis.ShavitCore) and as an ES
   module side-effect import on the server and in tests.

   State shape (same on both sides):
     { bookings[], guests[], periods[], rules{"unit|date"}, ov{direct{},booking{}},
       notes{date}, addonCatalog[], settings{}, wholeClosed{} } */
(function (root) {
  'use strict';

  /* ---------- dates as "YYYY-MM-DD" strings (time-zone safe) ---------- */
  const pad = n => String(n).padStart(2, '0');
  const toIso = d => `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
  const parse = s => { const [y, m, d] = String(s).split('-').map(Number); return new Date(Date.UTC(y, m - 1, d)); };
  const add = (s, n) => { const d = parse(s); d.setUTCDate(d.getUTCDate() + n); return toIso(d); };
  const diff = (a, b) => Math.round((parse(b) - parse(a)) / 864e5);
  const range = (from, n) => Array.from({ length: Math.max(0, n) }, (_, i) => add(from, i));
  const dow = s => parse(s).getUTCDay();
  const isDate = s => /^\d{4}-\d{2}-\d{2}$/.test(String(s || '')) && toIso(parse(s)) === s;
  // Today in Israel, whatever the server's clock zone is.
  const todayIL = (now = new Date()) => {
    try { return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jerusalem', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now); }
    catch (e) { return toIso(now); }
  };
  const hourIL = (now = new Date()) => {
    try { return +new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Jerusalem', hour: '2-digit', hourCycle: 'h23' }).format(now); }
    catch (e) { return now.getUTCHours() + 2; }
  };
  // Now in Israel as 'YYYY-MM-DD HH:MM' (compares as text with a reminder's time).
  const nowIL = (now = new Date()) => {
    try {
      const f = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Jerusalem', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(now);
      return `${todayIL(now)} ${f}`;
    } catch (e) { return now.toISOString().slice(0, 16).replace('T', ' '); }
  };
  const DAYS = ['ראשון', 'שני', 'שלישי', 'רביעי', 'חמישי', 'שישי', 'שבת'];
  const dm = s => { const d = parse(s); return `${d.getUTCDate()}.${d.getUTCMonth() + 1}`; };
  const dayLabel = s => `${DAYS[dow(s)]} ${dm(s)}`;
  // Whole shekels as before; agorot only when there are any (e.g. a VAT-free price 449.15). `|| 0` turns -0 into 0, never "-₪0".
  const money = n => { const v = (Math.round((Number(n) || 0) * 100) / 100) || 0; return '₪' + v.toLocaleString('en-US', { minimumFractionDigits: Number.isInteger(v) ? 0 : 2, maximumFractionDigits: 2 }); };
  const dates = { pad, toIso, parse, add, diff, range, dow, isDate, todayIL, hourIL, nowIL, dm, dayLabel, money, DAYS };

  const UNITS = [
    { id: 1, name: 'יחידה 1', type: 'חדר שינה + סלון', base: 2, max: 6 },
    { id: 2, name: 'יחידה 2', type: 'חדר שינה + סלון', base: 2, max: 6 },
    { id: 3, name: 'יחידה 3', type: 'חדר שינה + סלון', base: 2, max: 6 },
    { id: 4, name: 'יחידה 4', type: 'חדר שינה + סלון', base: 2, max: 6 },
    { id: 5, name: 'יחידה 5', type: 'שני חדרי שינה', base: 4, max: 7 },
    { id: 6, name: 'יחידה 6', type: 'דאבל', base: 2, max: 2 },
    { id: 7, name: 'יחידה 7', type: 'חדר פשוט', base: 2, max: 2 },
  ];
  const phoneKey = p => { const d = String(p || '').replace(/\D/g, ''); return d.length < 7 ? '' : d.replace(/^0/, '972'); };
  const lineTotal = x => x.mode === 'item' ? (+x.qty || 0) * (+x.price || 0) : ((+x.adults || 0) * (+x.adult || 0) + (+x.children || 0) * (+x.child || 0)) * (+x.days || 0);
  const round10 = n => Math.round(n / 10) * 10;
  // Came from a channel manager (Beds24 / WuBook), so it was already sold to the guest.
  const isChannel = b => !!(b && (b.wubook || b.beds24Id || (b.source === 'booking' && b.extRef)));
  // Day restrictions that stop a sale (on the bot, a website or Booking.com); the manager may override them with a confirmation.
  const RULE_CODES = ['closed', 'minNights', 'maxNights', 'cta', 'ctd'];
  // Booking statuses. Only "cancelled" frees the unit.
  const STATUSES = { pending: 'חדשה, ממתינה', confirmed: 'מאושרת', checkedin: 'נכנסו', checkedout: 'יצאו', cancelled: 'בוטלה' };
  // Sales channel ("ערוץ מכירה") of a booking: for statistics and to know where the money comes from.
  // Only "booking" uses the Booking.com price list; every other channel uses the direct prices.
  // shavit-bot may send any of these codes in "source"; an unknown code is saved as "phone".
  const SOURCES = {
    booking: { label: 'בוקינג', icon: 'B' },
    bot: { label: 'בוט וואטסאפ', icon: 'W' },
    phone: { label: 'טלפון או ידני', icon: 'ט' },
    returning: { label: 'אורח חוזר', icon: 'ח' },
    friend: { label: 'המלצה מחבר', icon: 'מ' },
    facebook: { label: 'פייסבוק', icon: 'f' },
  };
  const sourceOf = b => (b && SOURCES[b.source] ? b.source : 'phone');
  // Where the guest came from (marketing origin), a free extra detail next to the sales channel.
  const ORIGINS = ['בוקינג', 'אתר הבית', 'וואטסאפ', 'טלפון', 'אורח חוזר', 'המלצה', 'פייסבוק', 'אינסטגרם', 'גוגל', 'Airbnb', 'Agoda', 'Expedia', 'צימר360', 'זימרים', 'וואלה צימרים', 'שוברים / חברה', 'סוכן', 'אחר'];
  const VAT_PCT = 18;

  /* ---------- rate plans & rules (stage 3) ----------
     A rate period ("מחירון") covers a date range; a later period wins.
       prices[unit][plan] = [weekday, Thursday night, Friday night]
       extra[plan]        = price per extra person per night
       bookingPct         = optional: Booking.com price = direct + pct% (rounded to 10)
       minNights          = optional default [weekday, Thu, Fri] for arrivals in the period
       los                = optional length-of-stay discounts on the direct plan: [{nights, pct}]
     A cell override (ov / rules for "unit|date") always beats the period. */
  function make(getS) {
    const S = () => getS();
    const dayType = date => { const w = dow(date); return w === 4 ? 1 : w === 5 ? 2 : 0; };
    function period(date) {
      let p = null;
      for (const x of S().periods || []) if (date >= x.from && date <= x.to) p = x;
      return p;
    }
    // A special period that sets only prices keeps the regular period's other settings
    // (minimum nights, long-stay discounts): take them from the nearest period that has them.
    function inherited(date, key) {
      const all = (S().periods || []).filter(x => date >= x.from && date <= x.to);
      for (let i = all.length - 1; i >= 0; i--) if (Array.isArray(all[i][key])) return all[i][key];
      return null;
    }
    // "כל המתחם" has its own nightly price when the owner set one in the settings
    // (settings.wholePrice = [weekday, Thursday, Friday]); otherwise it is the sum of the units.
    function wholeOwn(plan, date) {
      const w = S().settings && S().settings.wholePrice;
      const v = Array.isArray(w) ? +w[dayType(date)] || 0 : 0;
      if (!v) return 0;
      const p = period(date);
      return plan === 'booking' && p && p.bookingPct != null && p.bookingPct !== '' ? round10(v * (1 + +p.bookingPct / 100)) : v;
    }
    function basePrice(plan, unit, date) {
      if (unit === 0) return wholeOwn(plan, date) || UNITS.reduce((s, u) => s + price(plan, u.id, date), 0);
      const p = period(date);
      if (!p || !p.prices[unit]) return 0;
      if (plan === 'booking' && p.bookingPct != null && p.bookingPct !== '') return round10(p.prices[unit].direct[dayType(date)] * (1 + +p.bookingPct / 100));
      return +p.prices[unit][plan][dayType(date)] || 0;
    }
    function price(plan, unit, date) {
      const o = (S().ov[plan] || {})[`${unit}|${date}`];
      return o && o.price != null ? +o.price : basePrice(plan, unit, date);
    }
    function extra(plan, unit, date) {
      const o = (S().ov[plan] || {})[`${unit}|${date}`];
      if (o && o.extra != null) return +o.extra;
      const p = period(date); return p ? +p.extra[plan] || 0 : 0;
    }
    // Effective rule of a day: the period's default minimum nights, then the cell override.
    function rule(unit, date) {
      const own = S().rules[`${unit}|${date}`] || {};
      const mn = unit ? inherited(date, 'minNights') : null;
      const def = mn ? +mn[dayType(date)] || 0 : 0;
      const r = Object.assign({}, own);
      // Closing "כל המתחם" for a day closes every unit that day.
      if (unit && !r.closed && (S().rules[`0|${date}`] || {}).closed) { r.closed = true; r.closedByWhole = true; }
      if (r.minNights == null && def > 1) { r.minNights = def; r.minFromPeriod = true; }
      return r;
    }

    /* ---------- occupancy ---------- */
    const active = b => b.status !== 'cancelled';
    const covers = (b, date) => b.from <= date && date < b.to;
    const holds = b => b.kind === 'stay' || b.kind === 'block';
    function occupant(unit, date) {
      return S().bookings.find(b => active(b) && b.unit === unit && holds(b) && covers(b, date));
    }
    function conflicts(unit, from, to, exceptId) {
      return S().bookings.filter(b => active(b) && b.id !== exceptId && b.unit === unit && holds(b) && b.from < to && from < b.to);
    }
    function avail(unit, date, r) {
      if (unit === 0) {
        const anyTaken = UNITS.some(u => avail(u.id, date).n === 0);
        const closed = (r || rule(0, date)).closed;
        return { n: anyTaken || closed ? 0 : 1, state: anyTaken || closed ? 'closed' : 'free', auto: anyTaken };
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
        if (o && o.kind === 'stay') { occ++; people += (+o.adults || 0) + (+o.children || 0) + (+o.infants || 0); }
      }
      return { occ, people, pct: Math.round(occ / UNITS.length * 100) };
    }

    /* ---------- booking money ---------- */
    const plan = b => b.source === 'booking' ? 'booking' : 'direct';
    /* Frozen prices: a booking keeps the nightly prices it was made with, in
       b.rates = { plan, from, to, unit, los, nights: { date: { unit, price, extraPer } } }.
       Changing the price list later does not change it. A night the booking
       did not have (new dates, another unit) is priced from today's list,
       and freeze() then adds it to the snapshot when the booking is saved. */
    function nightRate(b, date) {
      const fr = b.rates && b.rates.plan === plan(b) && b.rates.nights && b.rates.nights[date];
      if (fr && +fr.unit === +b.unit) return { price: +fr.price || 0, extraPer: +fr.extraPer || 0, frozen: true };
      return { price: price(plan(b), +b.unit, date), extraPer: extra(plan(b), +b.unit, date), frozen: false };
    }
    function nights(b) {
      if (b.kind !== 'stay' || !(b.to > b.from)) return [];
      // In the parking (no unit) a booking keeps the price it was made with, as long as its dates did not change.
      if (!b.unit) {
        const fr = b.rates && b.rates.plan === plan(b) && b.rates.from === b.from && b.rates.to === b.to && b.rates.nights;
        const u0 = fr && UNITS.find(x => x.id === +b.rates.unit);
        if (!u0) return [];
        const ep = Math.max(0, (+b.adults || 0) + (+b.children || 0) - u0.base);
        return range(b.from, diff(b.from, b.to)).filter(d => fr[d]).map(date => { const e = (+fr[date].extraPer || 0) * ep; return { date, price: +fr[date].price || 0, extra: e, total: (+fr[date].price || 0) + e, frozen: true }; });
      }
      const u = UNITS.find(x => x.id === +b.unit);
      if (!u) return [];
      const extraPeople = Math.max(0, (+b.adults || 0) + (+b.children || 0) - u.base);
      return range(b.from, diff(b.from, b.to)).map(date => {
        const r = nightRate(b, date), e = r.extraPer * extraPeople;
        return { date, price: r.price, extra: e, total: r.price + e, frozen: r.frozen };
      });
    }
    function freeze(b) {
      if (!b || b.kind !== 'stay' || !b.unit || !(b.to > b.from)) return b;
      const same = b.rates && b.rates.plan === plan(b) && b.rates.from === b.from && b.rates.to === b.to && +b.rates.unit === +b.unit;
      const out = { plan: plan(b), from: b.from, to: b.to, unit: +b.unit, nights: {} };
      for (const d of range(b.from, diff(b.from, b.to))) { const r = nightRate(b, d); out.nights[d] = { unit: +b.unit, price: r.price, extraPer: r.extraPer }; }
      out.los = same && 'los' in b.rates ? b.rates.los : liveLos(b);
      b.rates = out;
      return b;
    }
    // Length-of-stay discount: frozen with the booking while its dates stay the same.
    function liveLos(b) {
      if (plan(b) !== 'direct' || b.kind !== 'stay') return null;
      const los = inherited(b.from, 'los'), n = diff(b.from, b.to);
      if (!los) return null;
      const best = los.filter(x => n >= +x.nights && +x.pct > 0).sort((a, c) => c.pct - a.pct)[0];
      return best ? { pct: +best.pct, nights: +best.nights } : null;
    }
    function losDiscount(b, sum) {
      if (plan(b) !== 'direct' || b.kind !== 'stay') return null;
      if (b.rates && b.rates.from === b.from && b.rates.to === b.to && +b.rates.unit === +b.unit && 'los' in b.rates) {
        const l = b.rates.los;
        return l ? { pct: l.pct, nights: l.nights, amount: Math.round(sum * l.pct / 100) } : null;
      }
      const best = liveLos(b);
      return best ? { pct: best.pct, nights: best.nights, amount: Math.round(sum * best.pct / 100) } : null;
    }
    function totals(b) {
      const ns = nights(b);
      const raw = ns.reduce((s, n) => s + n.total, 0);
      const los = losDiscount(b, raw);
      const lodgingCalc = raw - (los ? los.amount : 0);
      const override = b.priceOverride != null && b.priceOverride !== '';
      const lodging = b.kind !== 'stay' ? 0 : (override ? +b.priceOverride : lodgingCalc);
      const addons = {};
      let addonSum = 0;
      for (const x of b.addons || []) { const v = lineTotal(x); addons[x.lid] = v; addonSum += v; }
      const sub = lodging + addonSum;
      const discount = Math.min(sub, Math.max(0, b.discountType === 'pct' ? Math.round(sub * (+b.discount || 0) / 100) : Math.round(+b.discount || 0)));
      // Prices include VAT. A tourist / VAT-exempt booking pays the price without VAT.
      const vatPct = S().settings && S().settings.vatPct != null ? +S().settings.vatPct : VAT_PCT;
      const gross = sub - discount;
      const total = b.vatExempt ? Math.round(gross / (1 + vatPct / 100) * 100) / 100 : gross; // to the agora, like the invoice
      const beforeVat = b.vatExempt ? total : Math.round(gross / (1 + vatPct / 100) * 100) / 100;
      const vat = b.vatExempt ? 0 : Math.round((total - beforeVat) * 100) / 100;
      const deposit = +b.depositFixed > 0 ? Math.min(total, +b.depositFixed) : Math.round(total * (+b.depositPct || 0) / 100); // a fixed sum or a percent
      const paid = Math.round((b.payments || []).reduce((s, p) => s + (+p.amount || 0), 0) * 100) / 100;
      // repriced: some nights use today's price list because the dates or unit changed since the booking was made
      return { repriced: !override && !!b.rates && ns.some(n => !n.frozen), lodgingRaw: raw, los: override ? null : los, lodgingCalc, lodging, addons, addonSum, sub, discount, beforeVat, vat, vatPct, vatExempt: !!b.vatExempt, total, deposit, paid, balance: Math.round((total - paid) * 100) / 100, depositDue: deposit > 0 ? Math.max(0, deposit - Math.max(0, paid)) : 0 };
    }

    /* ---------- one checker for a stay, used by the booking page, the API and the channel import ----------
       Returns [[level, code, message]]: level "err" blocks saving, "warn" is shown but allowed. */
    function checkStay(b) {
      const out = [];
      if (!b) return [['err', 'missing', 'אין הזמנה']];
      if (b.kind !== 'meal' && !(b.to > b.from)) out.push(['err', 'dates', 'תאריך היציאה חייב להיות אחרי הכניסה']);
      if (b.unit && b.kind !== 'meal' && b.to > b.from) {
        const u = UNITS.find(x => x.id === +b.unit);
        if (!u) { out.push(['err', 'unit', `אין יחידה ${b.unit}`]); return out; }
        const c = conflicts(+b.unit, b.from, b.to, b.id);
        if (c.length && active(b)) out.push(['err', 'conflict', `יחידה ${b.unit} תפוסה בתאריכים האלה: ${c.map(x => `${x.guest.name} (${dm(x.from)}–${dm(x.to)})`).join(', ')}`]);
        // A booking sold by a channel is already sold: too many people is a warning to handle, not a refusal.
        if (b.kind === 'stay' && (+b.adults || 0) + (+b.children || 0) > u.max) out.push([isChannel(b) ? 'warn' : 'err', 'capacity', `ביחידה ${u.id} יש מקום לעד ${u.max} אנשים`]);
        if (b.kind === 'stay') {
          const r = rule(+b.unit, b.from), r2 = rule(+b.unit, b.to);
          const n = diff(b.from, b.to);
          if (r.minNights > n) out.push(['warn', 'minNights', `מינימום ${r.minNights} לילות בכניסה ב-${dm(b.from)}`]);
          if (r.maxNights > 0 && n > r.maxNights) out.push(['warn', 'maxNights', `מקסימום ${r.maxNights} לילות בכניסה ב-${dm(b.from)}`]);
          if (r.cta) out.push(['warn', 'cta', `${dm(b.from)} מסומן ״אין כניסה״`]);
          if (r2.ctd) out.push(['warn', 'ctd', `${dm(b.to)} מסומן ״אין יציאה״`]);
          if (range(b.from, Math.max(n, 0)).some(d => rule(+b.unit, d).closed)) out.push(['warn', 'closed', 'חלק מהלילות סגורים למכירה']);
        }
      }
      if (b.status && !STATUSES[b.status]) out.push(['err', 'status', `סטטוס לא מוכר: ${b.status}`]);
      // Plain input checks. A booking that a channel already sold is never refused for them.
      if (b.kind !== 'block' && !isChannel(b)) {
        if ([b.adults, b.children, b.infants].some(v => +v < 0)) out.push(['err', 'people', 'מספר אורחים לא יכול להיות שלילי']);
        if (+b.depositPct < 0 || +b.depositPct > 100) out.push(['err', 'deposit', 'מקדמה היא בין 0% ל-100%']);
        if (+b.discount < 0 || (b.discountType === 'pct' && +b.discount > 100)) out.push(['err', 'discount', 'הנחה לא תקינה']);
        if (b.priceOverride != null && b.priceOverride !== '' && +b.priceOverride < 0) out.push(['err', 'price', 'מחיר לינה לא יכול להיות שלילי']);
        if ((b.status === 'checkedin' || b.status === 'checkedout') && b.from > todayIL()) out.push(['err', 'early', `אי אפשר לסמן ״${STATUSES[b.status]}״ לפני יום ההגעה (${dm(b.from)})`]);
      }
      if (b.kind === 'stay' && !b.unit) out.push(['warn', 'parking', 'ההזמנה תישמר בחניה, בלי יחידה']);
      return out;
    }

    // Free units with a price for a stay (what the bot or a website would offer).
    function quote({ from, to, adults = 2, children = 0, plan: pl = 'direct' }) {
      const n = diff(from, to);
      return UNITS.map(u => {
        const b = { id: '__quote', kind: 'stay', unit: u.id, from, to, adults, children, source: pl === 'booking' ? 'booking' : 'bot', addons: [], payments: [], depositPct: 0 };
        const issues = checkStay(b);
        const t = totals(b);
        return { unit: u.id, name: u.name, type: u.type, max: u.max, nights: n, total: t.lodging, los: t.los,
          available: !issues.some(i => i[0] === 'err' || RULE_CODES.includes(i[1])), issues: issues.map(i => ({ level: i[0], code: i[1], text: i[2] })) };
      });
    }

    /* ---------- channel manager (stage 5): what Booking.com should see for a day ---------- */
    function channelDay(unit, date) {
      const r = rule(unit, date);
      return { unit, date, price: price('booking', unit, date), numAvail: avail(unit, date, r).n, minStay: r.minNights || 1, maxStay: r.maxNights || 0, closedArrival: !!r.cta, closedDeparture: !!r.ctd };
    }

    // Linked units: bookings made together (one guest, several units) share a groupId.
    const group = b => b && b.groupId ? S().bookings.filter(x => x.groupId === b.groupId && active(x)) : (b ? [b] : []);

    return { freeze, nightRate, dayType, period, basePrice, price, extra, rule, active, covers, occupant, conflicts, avail, dayStats, plan, nights, totals, checkStay, quote, channelDay, group };
  }

  /* ---------- WhatsApp messages (same wording on the booking page and in the server's reminder run) ---------- */
  function messages(b, t, payUrl, hasBreakfast) {
    // First name for the greeting. "משפחת כהן" stays whole (not "שלום משפחת").
    const full = ((b.guest && b.guest.name) || '').trim(), name = /^(משפחת|משפחות|מר|גב׳|ד״ר)\s/.test(full) ? full : full.split(' ')[0] || '';
    return [
      { k: 'confirm', title: 'אישור הזמנה', text: `שלום ${name}, ההזמנה שלכם בצימרים שביט אושרה: ${dm(b.from)}–${dm(b.to)}, ${b.unit ? 'יחידה ' + b.unit : ''}. סה״כ ${money(t.total)}.${b.custNotes && String(b.custNotes).trim() ? `\nהערות: ${String(b.custNotes).trim()}` : ''}` },
      { k: 'deposit', title: 'תזכורת מקדמה', text: `היי ${name}, כדי לשריין את ההזמנה נשאר לשלם מקדמה של ${money(t.depositDue)}. לתשלום: ${payUrl}` },
      { k: 'arrival', title: 'הוראות הגעה', text: `${name}, מחכים לכם ב-${dayLabel(b.from)}! כניסה מ-${checkinOf(b)}. מושב ארבל, ניווט: ״צימרים שביט״. יתרה לתשלום: ${money(t.balance)}.` },
      { k: 'checkin', title: 'בוקר ההגעה', text: `בוקר טוב ${name}! היחידה תהיה מוכנה מ-${checkinOf(b)}. ${hasBreakfast ? 'ארוחת הבוקר מוגשת 08:30–10:30.' : 'אפשר להזמין ארוחת בוקר כאן בוואטסאפ.'}` },
      { k: 'review', title: 'בקשת חוות דעת', text: `תודה שהתארחתם אצלנו, ${name}! נשמח לשמוע איך היה.` },
    ];
  }
  // Which automatic reminders are due now for a booking (the server's reminder run).
  function dueReminders(b, t, today, hour) {
    if (b.status === 'cancelled' || b.kind !== 'stay' || !b.guest || !b.guest.phone) return [];
    const on = b.reminders || {}, sent = b.sent || {};
    const due = [];
    if (on.deposit && t.depositDue > 0 && b.createdAt && diff(b.createdAt.slice(0, 10), today) >= 1 && b.from >= today) due.push('deposit');
    if (on.arrival && today === add(b.from, -3) && hour >= 10) due.push('arrival');
    if (on.checkin && today === b.from && hour >= 9) due.push('checkin');
    if (on.review && today === add(b.to, 1) && hour >= 12) due.push('review');
    return due.filter(k => !sent[k]);
  }

  /* ---------- Beds24 v2 mapping (stage 5) ----------
     Room ids of the Beds24 trial account (property 375079 "צימרים שביט", created 2026-12-15).
     settings.beds24Rooms can override them per unit. */
  const BEDS24_PROPERTY = 375079;
  /* Unit 0 is "כל המתחם": the eighth Beds24 room (772793, created 2026-12-17), sold on
     Booking.com/Airbnb as one listing for all seven units. */
  const BEDS24_ROOMS = { 1: 772086, 2: 772087, 3: 772088, 4: 772089, 5: 772090, 6: 772091, 7: 772092, 0: 772793 };
  const beds24 = {
    propertyId: BEDS24_PROPERTY,
    rooms: BEDS24_ROOMS,
    roomId: (unit, settings) => ((settings && settings.beds24Rooms) || {})[unit] || BEDS24_ROOMS[unit] || null,
    unitOf(roomId, settings) {
      const map = { ...BEDS24_ROOMS, ...((settings && settings.beds24Rooms) || {}) };
      for (const [u, r] of Object.entries(map)) if (+r === +roomId) return +u;
      return null;
    },
    // A booking as Beds24 sends it (webhook or GET /bookings) -> our booking fields.
    toBooking(x, settings) {
      const bk = x && x.booking ? x.booking : x;
      const status = String(bk.status || '').toLowerCase();
      const name = [bk.firstName, bk.lastName].filter(Boolean).join(' ').trim() || bk.guestName || 'אורח מבוקינג';
      return {
        beds24Id: bk.id != null ? String(bk.id) : null,
        extRef: bk.apiReference ? 'BDC-' + bk.apiReference : bk.id != null ? 'B24-' + bk.id : null,
        unit: beds24.unitOf(bk.roomId, settings),
        from: bk.arrival, to: bk.departure,
        adults: +bk.numAdult || 1, children: +bk.numChild || 0,
        status: status === 'cancelled' || status === 'black' ? 'cancelled' : 'confirmed',
        guest: { name, phone: bk.mobile || bk.phone || '', email: bk.email || '', idNo: '' },
        channelPrice: bk.price != null ? +bk.price : null,
        // Booking.com's commission on this booking, when Beds24 has it (0 or empty = not known).
        channelCommission: +bk.commission > 0 ? +bk.commission : null,
        channelNotes: bk.comments || bk.notes || '',
      };
    },
  };

  // Link a booking to a guest card by phone number, creating the card if needed.
  function linkGuest(st, b, newId) {
    if (b.kind === 'block') return null;
    const k = phoneKey(b.guest.phone);
    let g = (b.guestId && st.guests.find(x => x.id === b.guestId)) || (k && st.guests.find(x => phoneKey(x.phone) === k));
    if (!g) { g = { id: newId('g'), name: b.guest.name, phone: b.guest.phone, email: b.guest.email || '', idNo: b.guest.idNo || '', notes: '', blacklist: false, blReason: '', vip: false }; st.guests.push(g); }
    else for (const f of ['email', 'idNo', 'phone']) if (b.guest[f] && !g[f]) g[f] = b.guest[f];
    b.guestId = g.id;
    return g;
  }

  /* A booking that arrived from the channel manager (new, changed or cancelled).
     Mutates st. If the mapped unit is taken we never double-book: the booking
     goes to the "parking" strip (unit null) and is flagged for the manager. */
  /* Running booking numbers (1001, 1002, ...). The id stays the technical key; `num` is what people see.
     Every booking without a number gets the next one, oldest first. A number is never reused:
     settings.lastBookingNum only goes up. Returns how many were numbered. */
  function numberBookings(st) {
    const todo = st.bookings.filter(b => !b.num);
    if (!todo.length) return 0;
    st.settings = st.settings || {};
    let last = Math.max(1000, +st.settings.lastBookingNum || 0, ...st.bookings.map(b => +b.num || 0));
    todo.sort((a, b) => String(a.createdAt || '').localeCompare(String(b.createdAt || '')) || String(a.from).localeCompare(String(b.from)));
    for (const b of todo) b.num = ++last;
    st.settings.lastBookingNum = last;
    return todo.length;
  }

  function channelImport(st, m, opts) {
    const same = x => (m.beds24Id && x.beds24Id === m.beds24Id) || (m.extRef && x.extRef === m.extRef);
    const mine = st.bookings.filter(same);
    // "כל המתחם" (unit 0) takes all seven units; a whole-compound order that moved to a single room shrinks back.
    if (m.unit === 0 || (m.status === 'cancelled' && mine.some(x => x.whole))) return channelImportWhole(st, m, mine, opts);
    if (mine.length > 1 || (mine[0] && mine[0].whole)) {
      const keep = mine.find(x => x.unit === m.unit) || mine[0];
      for (const x of mine) {
        if (x === keep) continue;
        if (x.status !== 'cancelled') { x.status = 'cancelled'; x.log = (x.log || []).concat({ at: opts.nowText, text: 'ההזמנה בבוקינג כבר לא על כל המתחם: היחידה הזו שוחררה' }); }
      }
      for (const x of mine) { delete x.whole; delete x.wholeUnit; x.groupId = null; }
      const r = channelImportOne(st, m, keep, opts);
      return Object.assign(r, { bookings: mine, action: r.action === 'unchanged' ? 'updated' : r.action });
    }
    return channelImportOne(st, m, mine[0], opts);
  }

  /* A whole-compound order from the channel: seven linked bookings (same groupId), one per unit.
     All or nothing: if even one unit is taken, no unit is held and the whole order waits in parking. */
  function channelImportWhole(st, m, group, { newId, nowIso, nowText, depositPct = 0 }) {
    const C = make(() => st);
    const snap = () => JSON.stringify(group.map(b => [b.unit, b.from, b.to, b.status, b.adults, b.children]));
    const before = group.length ? snap() : null;
    if (!group.length && m.status === 'cancelled') return { action: 'ignored', reason: 'ביטול של הזמנה שלא קיימת אצלנו', bookings: [] };
    const groupId = (group.find(b => b.groupId) || {}).groupId || newId('grp');
    // Each booking of the order stands for one unit (wholeUnit), also while it waits in parking.
    const used = new Set();
    for (const b of group) { const w = b.wholeUnit || b.unit; if (w && !used.has(w)) { b.wholeUnit = w; used.add(w); } else delete b.wholeUnit; }
    for (const b of group) if (!b.wholeUnit) { const u = UNITS.find(x => !used.has(x.id)); if (u) { b.wholeUnit = u.id; used.add(u.id); } }
    for (const u of UNITS) if (!used.has(u.id)) {
      const b = { id: newId('b'), kind: 'stay', source: 'booking', status: 'confirmed', notes: '', priceOverride: null, depositPct, addons: [], payments: [], card: null, cardRequest: null, invoices: [], signature: null,
        reminders: { confirm: false, deposit: false, arrival: true, checkin: true, review: false }, log: [], payToken: newId('t') + newId('') + newId(''), createdAt: nowIso, wholeUnit: u.id };
      st.bookings.push(b); group.push(b); used.add(u.id);
    }
    group.sort((a, b) => a.wholeUnit - b.wholeUnit);
    // Guests spread over the units up to each unit's maximum (adults first).
    let ad = +m.adults || 0, ch = +m.children || 0;
    const heads = group.map((b, i) => {
      const max = (UNITS.find(u => u.id === b.wholeUnit) || {}).max || 2, rest = group.length - i;
      const a = Math.min(max, ad, Math.ceil(ad / rest)); ad -= a;
      const c = Math.min(max - a, ch, Math.ceil(ch / rest)); ch -= c;
      return { adults: a, children: c };
    });
    if (ad || ch) { heads[0].adults += ad; heads[0].children += ch; }
    for (const [i, b] of group.entries()) {
      Object.assign(b, { beds24Id: m.beds24Id, extRef: m.extRef, from: m.from, to: m.to, adults: heads[i].adults, children: heads[i].children, status: m.status, groupId, whole: true });
      b.guest = Object.assign({}, b.guest || {}, Object.fromEntries(Object.entries(m.guest).filter(([, v]) => v)));
      if (m.channelNotes) b.notes = m.channelNotes;
    }
    // The price the guest saw on the channel, split by each unit's own price for those nights.
    if (m.channelPrice != null) {
      const ds = dates.range(m.from, dates.diff(m.from, m.to));
      const own = group.map(b => ds.reduce((s, d) => s + C.price('booking', b.wholeUnit, d), 0)), sum = own.reduce((s, v) => s + v, 0);
      let left = +m.channelPrice;
      group.forEach((b, i) => { const v = i === group.length - 1 ? left : Math.round(sum ? m.channelPrice * own[i] / sum : m.channelPrice / group.length); b.priceOverride = v; left -= v; });
      if (m.channelCommission != null) { let lc = +m.channelCommission; group.forEach((b, i) => { const v = i === group.length - 1 ? Math.round(lc * 100) / 100 : Math.round((m.channelPrice ? m.channelCommission * b.priceOverride / m.channelPrice : m.channelCommission / group.length) * 100) / 100; b.commission = v; lc -= v; }); }
    }
    let overbooked = false, clash = null;
    if (m.status !== 'cancelled') {
      for (const b of group) {
        const want = b.unit || b.wholeUnit; // keep a unit the manager already moved it to
        const c = C.conflicts(want, m.from, m.to, b.id).filter(o => !group.includes(o))[0];
        if (c) { clash = { unit: want, with: c.guest && c.guest.name }; break; }
      }
      for (const b of group) {
        if (clash) { b.unit = null; b.overbooked = { at: nowIso, wanted: b.wholeUnit, whole: true, taken: clash.unit, with: clash.with }; overbooked = true; }
        else { b.unit = b.unit || b.wholeUnit; delete b.overbooked; }
      }
    }
    for (const b of group) { linkGuest(st, b, newId); C.freeze(b); }
    numberBookings(st);
    const action = before == null ? 'created' : m.status === 'cancelled' ? 'cancelled' : before === snap() ? 'unchanged' : 'updated';
    const words = { created: 'נכנסה מבוקינג על כל המתחם', updated: 'עודכנה מבוקינג (כל המתחם)', cancelled: 'בוטלה בבוקינג (כל המתחם)', unchanged: 'התקבל עדכון מבוקינג (כל המתחם)' };
    for (const b of group) b.log = (b.log || []).concat({ at: nowText, text: words[action] + (clash ? ` · יחידה ${clash.unit} תפוסה, ולכן כל ההזמנה בחניה` : '') });
    return { action, booking: group[0], bookings: group, overbooked, whole: true, clash };
  }

  function channelImportOne(st, m, found, { newId, nowIso, nowText, depositPct = 0 }) {
    const C = make(() => st);
    let b = found;
    const before = b ? JSON.stringify({ unit: b.unit, from: b.from, to: b.to, status: b.status }) : null;
    if (!b) {
      if (m.status === 'cancelled') return { action: 'ignored', reason: 'ביטול של הזמנה שלא קיימת אצלנו' };
      b = { id: newId('b'), kind: 'stay', source: 'booking', status: 'confirmed', notes: '', priceOverride: null, depositPct, addons: [], payments: [], card: null, cardRequest: null, invoices: [], signature: null,
        reminders: { confirm: false, deposit: false, arrival: true, checkin: true, review: false }, log: [], payToken: newId('t') + newId('') + newId(''), createdAt: nowIso };
      st.bookings.push(b);
    }
    const isNew = before == null;
    Object.assign(b, { beds24Id: m.beds24Id, extRef: m.extRef, from: m.from, to: m.to, adults: m.adults, children: m.children, status: m.status });
    b.guest = Object.assign({}, b.guest || {}, Object.fromEntries(Object.entries(m.guest).filter(([, v]) => v)));
    if (m.channelPrice != null) b.priceOverride = m.channelPrice; // the price the guest saw on Booking.com
    if (m.channelCommission != null) b.commission = m.channelCommission; // what Booking.com keeps
    if (m.channelNotes) b.notes = m.channelNotes;
    let overbooked = false;
    if (b.status !== 'cancelled') {
      const wanted = isNew || !b.unit ? m.unit : b.unit; // keep a unit the manager already moved it to
      b.unit = wanted;
      if (!wanted || C.conflicts(wanted, b.from, b.to, b.id).length) {
        const free = UNITS.find(u => m.unit && u.id !== m.unit && UNITS.find(x => x.id === m.unit).type === u.type && !C.conflicts(u.id, b.from, b.to, b.id).length);
        b.unit = null; overbooked = true;
        b.overbooked = { at: nowIso, wanted: m.unit, suggest: free ? free.id : null };
      } else delete b.overbooked;
    }
    linkGuest(st, b, newId);
    C.freeze(b);
    numberBookings(st);
    const action = isNew ? 'created' : b.status === 'cancelled' ? 'cancelled' : before === JSON.stringify({ unit: b.unit, from: b.from, to: b.to, status: b.status }) ? 'unchanged' : 'updated';
    const words = { created: 'נכנסה מבוקינג', updated: 'עודכנה מבוקינג', cancelled: 'בוטלה בבוקינג', unchanged: 'התקבל עדכון מבוקינג' };
    b.log = (b.log || []).concat({ at: nowText, text: words[action] + (overbooked ? ' · היחידה תפוסה, ההזמנה הועברה לחניה' : '') });
    return { action, booking: b, overbooked };
  }

  /* ---------- the manager's own reminders on a booking ("בלונים", "להחליף אשראי") ----------
     b.tasks = [{ id, text, date: 'YYYY-MM-DD', time: 'HH:MM' or '', done, doneAt, notifiedAt, missed (no phone got the alert) }]
     A reminder with no time pops up in the morning (TASK_MORNING). */
  const TASK_MORNING = '08:00';
  const taskAt = t => `${t.date} ${/^\d{2}:\d{2}$/.test(t.time || '') ? t.time : TASK_MORNING}`;
  const taskOpen = (b, t) => t && !t.done && isDate(t.date) && String(t.text || '').trim() && b.status !== 'cancelled';
  // Every open reminder, earliest first, with its booking.
  function openTasks(bookings) {
    const out = [];
    for (const b of bookings || []) for (const t of b.tasks || []) if (taskOpen(b, t)) out.push({ b, t, at: taskAt(t) });
    return out.sort((x, y) => x.at.localeCompare(y.at));
  }
  // Reminders whose time came and that were not sent to the phones yet.
  const tasksToNotify = (bookings, now) => openTasks(bookings).filter(x => x.at <= now && !x.t.notifiedAt);
  // The next time a phone alert is needed ('' = none), so the timer can skip quiet minutes.
  const nextTaskAlert = bookings => (openTasks(bookings).find(x => !x.t.notifiedAt) || {}).at || '';
  // A copy of the screen's tasks that keeps what the server already did (alert sent), unless the time was changed.
  function mergeTasks(oldList, newList) {
    const old = Object.fromEntries((oldList || []).map(t => [t.id, t]));
    return (newList || []).map(t => {
      const o = old[t.id];
      if (o && o.notifiedAt && !t.notifiedAt && taskAt(o) === taskAt(t)) return Object.assign({}, t, { notifiedAt: o.notifiedAt }, o.missed ? { missed: true } : {});
      if (o && t.notifiedAt && taskAt(o) !== taskAt(t)) { const c = Object.assign({}, t); delete c.notifiedAt; delete c.missed; return c; }
      return t;
    });
  }
  const tasks = { MORNING: TASK_MORNING, at: taskAt, isOpen: taskOpen, open: openTasks, toNotify: tasksToNotify, next: nextTaskAlert, merge: mergeTasks };

  // Sample terms in the guest's language. Each booking keeps its own editable copy (b.terms).
  // Also shown to the guest on the payment page.
  const TERMS = {
    he: [
      'שעת כניסה {in}–20:30, שעת יציאה עד {out}. יציאה מאוחרת בתיאום מראש ובכפוף לזמינות.',
      'מקדמה של {pct}% משריינת את ההזמנה. היתרה משולמת עד יום ההגעה.',
      'ביטול ללא חיוב עד 5 ימים לפני ההגעה. באוגוסט ובחגים: עד שבועיים לפני ההגעה. בהזמנה של 3 יחידות ומעלה: עד חודש לפני ההגעה. ביטול מאוחר יותר או אי הגעה: חיוב של 100% מסכום ההזמנה.',
      'גיל מינימום להזמנה: 20.',
      'אין לעשן בתוך היחידות. מספר האורחים לא יעלה על המספר שהוזמן.',
      'האורחים אחראים לנזק שייגרם ליחידה ולציוד במהלך השהייה.',
    ],
    en: [
      'Check-in {in}–20:30, check-out by {out}. Late check-out by prior arrangement and subject to availability.',
      'A deposit of {pct}% secures the booking. The balance is paid by the day of arrival.',
      'Free cancellation up to 5 days before arrival. In August and on holidays: up to two weeks before arrival. Bookings of 3 units or more: up to one month before arrival. Later cancellation or no-show: 100% of the booking amount is charged.',
      'Minimum age to book: 20.',
      'No smoking inside the units. The number of guests may not exceed the number booked.',
      'Guests are responsible for any damage to the unit and its equipment during the stay.',
    ],
    ru: [
      'Заезд {in}–20:30, выезд до {out}. Поздний выезд по предварительной договорённости и при наличии возможности.',
      'Предоплата {pct}% гарантирует бронирование. Остаток оплачивается до дня заезда.',
      'Бесплатная отмена не позднее чем за 5 дней до заезда. В августе и в праздники: не позднее чем за две недели. Бронирование 3 и более номеров: не позднее чем за месяц. Более поздняя отмена или неприезд: оплачивается 100% стоимости бронирования.',
      'Минимальный возраст для бронирования: 20 лет.',
      'Курение внутри номеров запрещено. Число гостей не должно превышать забронированное.',
      'Гости несут ответственность за ущерб номеру и оборудованию во время проживания.',
    ],
  };
  // Line 2 talks about the deposit; with no deposit (0%) it is replaced, so the text still makes sense.
  const TERMS_NODEP = {
    he: 'ההזמנה משוריינת עם אישור ההזמנה. התשלום משולם עד יום ההגעה.',
    en: 'The booking is secured once it is confirmed. Payment is made by the day of arrival.',
    ru: 'Бронирование действительно после подтверждения. Оплата производится до дня заезда.',
  };
  const termsLines = (b, lang) => { const L = (TERMS[lang] || TERMS.he).slice(); if (!(+b.depositPct > 0 || +b.depositFixed > 0)) L.splice(1, 1, TERMS_NODEP[lang] || TERMS_NODEP.he); return L; };
  // Check-in starts at 14:00 (owner's terms). 15:00 was the old sample default stored on bookings, so it counts as "not set".
  const checkinOf = b => b.checkinTime && b.checkinTime !== '15:00' ? b.checkinTime : '14:00';
  const terms = (b, lang) => termsLines(b, lang).map((x, i) => `${i + 1}. ${x.replace('{pct}%', +b.depositFixed > 0 ? money(+b.depositFixed) : (+b.depositPct || 0) + '%').replace('{in}', checkinOf(b)).replace('{out}', b.checkoutTime || '11:00')}`).join('\n');
  /* ---------- the business, as printed on documents and the guest's payment page ---------- */
  const BUSINESS = { name: 'צימרים שביט', nameEn: 'Shavit Zimmers', osek: '001674027', address: 'מושב ארבל, מורד הצבר 1', addressEn: 'Moshav Arbel, Morad HaTsabar 1', phone: '058-6969272' };
  const business = settings => Object.assign({}, BUSINESS, (settings && settings.business) || {});
  // The terms the guest agrees to: the booking's own edited copy when it is in that language, otherwise the template.
  const termsFor = (b, lang) => b.terms != null && (b.termsLang || b.lang || 'he') === lang ? String(b.terms) : terms(b, lang);

  /* Booking.com: the guest pays the full (gross) price and the invoice to the guest is on it; Booking.com
     bills its commission separately. Net = what is left for the business. b.commission comes from
     Beds24 or is typed by the manager; without it the commission is an estimate (settings.bookingFeePct, default 15%). */
  const BOOKING_FEE_PCT = 15;
  function commissionOf(b, settings, total) {
    if (!b || b.source !== 'booking') return null;
    const pct = settings && settings.bookingFeePct != null ? +settings.bookingFeePct : BOOKING_FEE_PCT;
    const known = b.commission != null && +b.commission > 0, gross = +total || 0;
    const fee = known ? +b.commission : Math.round(gross * pct) / 100;
    return { gross, fee, net: Math.round((gross - fee) * 100) / 100, known, pct };
  }
  root.ShavitCore = { commissionOf, BOOKING_FEE_PCT, terms, termsFor, business, tasks, SOURCES, sourceOf, isChannel, RULE_CODES, STATUSES, ORIGINS, VAT_PCT, dates, UNITS, phoneKey, lineTotal, make, messages, dueReminders, beds24, linkGuest, channelImport, numberBookings };
})(typeof globalThis !== 'undefined' ? globalThis : this);
