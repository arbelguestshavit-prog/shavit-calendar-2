/* WuBook layer (channel manager: Booking.com and later more channels). MODE is fixed to MOCK:
   nothing here opens a network connection, there is no token and no real lcode.

   API choice: WuBook "Wired" XML-RPC (tdocs.wubook.net/wired). It is fully documented and its
   reservation struct is described field by field. The newer JSON API (wired-json.wubook.net/reference)
   could not be read (the page loads by script), so we did not build on it. All transport sits in one
   object (TRANSPORT below): switching to JSON later means replacing call() and keeping the
   parse/import logic, which works on the documented reservation struct.

   Sources read: tdocs.wubook.net/wired/fetch.html (functions + reservation fields),
   /wired/rsrvs.html, /wired/avail.html, /wired/prices.html, /wired/rstrs.html.
   Anything we were not sure of is in ASSUMPTIONS and marked "הנחה" on screen. */
(function (root) {
  'use strict';
  const MODE = 'MOCK';
  const TRANSPORT = 'xmlrpc';
  const VAT = 0.18;
  const LCODE = 1000000001;           // fictitious property code (דמה)
  // Fictitious WuBook room ids <-> our units. 0 = the whole compound ("כל המתחם").
  const ROOMS = { 1: 512101, 2: 512102, 3: 512103, 4: 512104, 5: 512105, 6: 512106, 7: 512107, 0: 512100 };
  const ROOM_NAMES = { 1: 'חדר שינה + סלון עם מרפסת', 2: 'חדר שינה + סלון עם מרפסת', 3: 'חדר שינה + סלון עם מרפסת', 4: 'חדר שינה + סלון עם מרפסת', 5: 'שני חדרי שינה', 6: 'דאבל', 7: 'חדר פשוט', 0: 'כל המתחם' };
  const unitOf = rid => { for (const [u, r] of Object.entries(ROOMS)) if (+r === +rid) return +u; return null; };
  const BOOKING_CHANNEL = 2;          // הנחה: id_channel of Booking.com (the real list comes from get_channels_info())
  const STATUS = { 1: 'confirmed', 2: 'waiting for approval', 3: 'refused', 4: 'accepted', 5: 'cancelled', 6: 'cancelled with penalty' };
  const ASSUMPTIONS = [
    'בחרנו ב-API הישן (XML-RPC, "Wired") כי הוא מתועד שדה אחר שדה. את תיעוד ה-JSON החדש לא הצלחנו לקרוא. ההעברה מבודדת בפונקציה אחת, כך שאפשר להחליף.',
    'id_channel של Booking.com = 2. המספר האמיתי מגיע מ-get_channels_info().',
    'בתוך booked_rooms, הרשימה היומית נקראת roomdays, עם day, price ו-rate_id. בתיעוד מתוארים השדות, אבל שם הרשימה לא ברור.',
    'שאלה אם amount כולל מע״מ: לפי channel_data.vat_included. אם false, מוסיפים 18%. אם השדה חסר, מניחים שכולל.',
    'פטור ממע״מ (תייר): כש-customer_country אינו IL. בפועל צריך לבדוק דרכון ואשרה, ולכן ההזמנה מסומנת לבדיקה.',
    'שינוי הזמנה: וובוק יוצרת הזמנה חדשה עם modified_reservations (הקוד הישן), והישנה מגיעה בסטטוס 5 עם was_modified=1.',
    'push: וובוק שולחת POST עם lcode ו-rcode, ואז קוראים fetch_booking. לא קוראים fetch_new_bookings כשמגיע push.',
    'מטבע: ILS. הזמנה במטבע אחר מסומנת לבדיקה ולא מומרת.',
    'מחירים לוובוק נשלחים בלי מע״מ (מחיר לאורח ÷ 1.18), לפי ההנחיה של העסק. התיעוד לא אומר כלום על מע״מ במחירים.',
    'הזמנה על "כל המתחם" (חדר 512100) תופסת את כל 7 היחידות.',
  ];

  const pad = n => String(n).padStart(2, '0');
  const eu = iso => { const [y, m, d] = iso.split('-'); return `${d}/${m}/${y}`; };            // 2026-12-14 -> 14/12/2026
  const iso = e => { const [d, m, y] = String(e).split('/'); return `${y}-${pad(+m)}-${pad(+d)}`; };
  const r2 = n => Math.round(n * 100) / 100;

  /* ---------- transport: the only place that would talk to WuBook ---------- */
  function makeTransport({ server, log, now }) {
    if (MODE !== 'MOCK') throw new Error('WuBook: רק מצב MOCK קיים. חיבור אמיתי לא אושר.');
    // XML-RPC method call answered by our in-system mock server. Returns [code, result] like Wired.
    function call(method, ...args) {
      const res = server.handle(method, args);
      log({ at: now(), dir: 'out', kind: 'xmlrpc', method, request: { method, params: ['***token***', ...args] }, response: res });
      return res;
    }
    return { call };
  }

  /* ---------- the mock WuBook server (inside our system) ---------- */
  // Keeps reservations like WuBook would, with the "fetched" mark, and answers the Wired functions.
  function makeServer(store) {
    const S = () => store();
    const all = () => S().reservations;
    return {
      add(r) { all().push(r); S().unfetched.push(r.reservation_code); return r; },
      get(rcode) { return all().find(r => r.reservation_code === +rcode); },
      handle(method, args) {
        const [lcode] = args;
        if (+lcode !== LCODE) return [-1, 'lcode לא מוכר (דמה)'];
        if (method === 'fetch_booking') { const r = this.get(args[1]); return r ? [0, [r]] : [-1, 'reservation not found']; }
        if (method === 'fetch_new_bookings') {
          const codes = S().unfetched.slice(0, 120);
          const list = codes.map(c => this.get(c)).filter(Boolean);
          if (args[2] !== 0) S().unfetched = S().unfetched.filter(c => !codes.includes(c)); // mark=1 by default
          return [0, list];
        }
        if (method === 'mark_bookings') { const rs = args[1] || []; S().unfetched = rs.length ? S().unfetched.filter(c => !rs.includes(c)) : []; return [0, '']; }
        if (['update_avail', 'update_sparse_avail', 'update_plan_prices', 'rplan_update_rplan_values'].includes(method)) return [0, ''];
        return [-1, 'function not available in the mock'];
      },
    };
  }

  /* ---------- reservation structs exactly in Wired's field names (sample data) ---------- */
  let seq = 0;
  function newCode() { return 1765000000 + Math.floor(Date.now() / 1000) % 10000000 + (++seq); } // reservation_code (also a timestamp)
  // rooms: [{unit, prices:[per night incl. or excl. VAT as the channel sends], men, children}]
  function sampleReservation({ from, to, rooms, customer, channel = 0, vatIncluded = true, amount, currency = 'ILS', status = 1, modifiedFrom = null, notes = '' }) {
    const nights = [];
    for (let d = from; d < to; d = nextDay(d)) nights.push(d);
    const booked = rooms.map(r => ({ room_id: ROOMS[r.unit], roomdays: nights.map((d, i) => ({ day: eu(d), price: r.prices[i % r.prices.length], rate_id: 0 })) }));
    const total = amount != null ? amount : r2(booked.reduce((s, b) => s + b.roomdays.reduce((a, x) => a + x.price, 0), 0));
    const code = newCode();
    const now = new Date();
    return {
      reservation_code: code, status, status_reason: '',
      channel_reservation_code: channel === BOOKING_CHANNEL ? String(4000000000 + code % 1000000000) : 0,
      id_channel: channel, id_woodoo: channel === BOOKING_CHANNEL ? 77001 : 0, fount: 0,
      modified_reservations: modifiedFrom ? [modifiedFrom] : null, was_modified: 0,
      amount: total, orig_amount: total, amount_reason: '', currency,
      date_received_time: `${eu(now.toISOString().slice(0, 10))} ${pad(now.getHours())}:${pad(now.getMinutes())}:${pad(now.getSeconds())}`,
      date_arrival: eu(from), date_departure: eu(to), arrival_hour: '15:00',
      men: rooms.reduce((s, r) => s + r.men, 0), children: rooms.reduce((s, r) => s + (r.children || 0), 0),
      rooms: booked.map(b => b.room_id).join(','),
      booked_rooms: booked,
      roomnight: booked.length * nights.length,
      rooms_occupancies: rooms.map(r => ({ id: ROOMS[r.unit], occupancy: r.men + (r.children || 0) })),
      addons_list: [], boards: {}, tboard: 0, special_offer: null, discount: null, mandatory_costs: [], payment_gateway_fee: 0, forced_price: 0,
      channel_data: channel === BOOKING_CHANNEL ? { split_reservation: { n_stream: 1, tot_stream: 1 }, paymodel: 'agency', vat_included: vatIncluded, addons_embedded: false } : { vat_included: vatIncluded },
      customer_name: customer.name, customer_surname: customer.surname || '', customer_mail: customer.mail || '', customer_phone: customer.phone || '',
      customer_address: '', customer_city: customer.city || '', customer_zip: '', customer_country: customer.country || 'IL', customer_notes: notes,
      customer_language: customer.lang || 'he', customer_language_iso: customer.lang || 'he',
      deleted_at_time: null, deleted_advance: null, deleted_from: null,
      origin_company_name: '', city_tax: 0,
    };
  }
  const nextDay = d => { const x = new Date(d + 'T00:00:00Z'); x.setUTCDate(x.getUTCDate() + 1); return x.toISOString().slice(0, 10); };

  /* ---------- reservation -> what our calendar needs ---------- */
  // VAT rate from the settings (falls back to 18%).
  const vatOf = st => { const v = st && st.settings && st.settings.vatPct; return v != null && v !== '' && !isNaN(+v) ? +v / 100 : VAT; };
  function parse(r, vat = VAT) {
    const vatIncluded = !(r.channel_data && r.channel_data.vat_included === false);
    const isBooking = +r.id_channel === BOOKING_CHANNEL;
    const exempt = !!r.customer_country && String(r.customer_country).toUpperCase() !== 'IL';
    // The price incl. VAT. Net prices sent with agorot (price / 1.18) come back as e.g. 1300.01: snap to the shekel.
    const g0 = vatIncluded ? r2(r.amount) : r2(r.amount * (1 + vat));
    const gross = Math.abs(g0 - Math.round(g0)) <= 0.05 ? Math.round(g0) : g0;
    const total = exempt ? r2(gross / (1 + vat)) : gross;
    const beforeVat = exempt ? total : r2(gross / (1 + vat));
    const units = r.booked_rooms.map(b => unitOf(b.room_id));
    const occ = Object.fromEntries((r.rooms_occupancies || []).map(o => [unitOf(o.id), +o.occupancy]));
    // Share of the amount per room, by the room's own nightly prices.
    const roomSum = r.booked_rooms.map(b => (b.roomdays || []).reduce((s, x) => s + (+x.price || 0), 0));
    const all = roomSum.reduce((a, c) => a + c, 0) || 1;
    return {
      rcode: r.reservation_code, status: +r.status === 5 || +r.status === 6 || +r.status === 3 ? 'cancelled' : +r.status === 2 ? 'pending' : 'confirmed',
      wasModified: +r.was_modified === 1, modifiedFrom: r.modified_reservations && r.modified_reservations.length ? r.modified_reservations : null,
      from: iso(r.date_arrival), to: iso(r.date_departure), arrivalHour: r.arrival_hour || '',
      source: isBooking ? 'booking' : 'phone', origin: isBooking ? 'בוקינג' : 'WuBook (ישיר)',
      extRef: isBooking && r.channel_reservation_code ? 'BDC-' + r.channel_reservation_code : 'WB-' + r.reservation_code,
      guest: { name: `${r.customer_name || ''} ${r.customer_surname || ''}`.trim() || 'אורח מוובוק', phone: r.customer_phone || '', email: r.customer_mail || '', idNo: '' },
      lang: ['he', 'en', 'ru'].includes(r.customer_language_iso) ? r.customer_language_iso : 'en',
      adults: +r.men > 0 ? +r.men : 1, children: +r.children || 0, notes: r.customer_notes || '',
      currency: r.currency || 'ILS', vatIncluded, vatExempt: exempt,
      money: { amount: r.amount, gross, beforeVat, vat: r2(total - beforeVat), total },
      rooms: units.map((u, i) => ({ unit: u, roomId: r.booked_rooms[i].room_id, share: r2(gross * roomSum[i] / all), people: occ[u] })),
      flags: [...(exempt ? ['פטור ממע״מ (תייר): לבדוק דרכון'] : []), ...(r.currency && r.currency !== 'ILS' ? [`מטבע ${r.currency}: לבדוק המרה`] : []), ...(units.includes(null) ? ['חדר שלא במיפוי'] : [])],
    };
  }

  /* ---------- put a reservation into our state ----------
     Never double-books: a taken unit -> the booking waits in "parking" with a loud alert.
     Same rcode twice -> ignored. Cancel -> status "cancelled" (kept). Modification -> the same booking is updated. */
  function importReservation(st, r, { Core, newId, nowText, nowIso }) {
    const C = Core.make(() => st);
    const p = parse(r, vatOf(st));
    const seen = st.wubookSeen = st.wubookSeen || {};
    const key = `${p.rcode}:${r.status}`;
    if (seen[key]) return { action: 'duplicate', rcode: p.rcode, text: `הזמנה ${p.rcode} כבר התקבלה, לא נכנסה שוב` };
    const mine = code => st.bookings.filter(b => b.wubook && (b.wubook.rcode === +code || (b.wubook.history || []).includes(+code)));
    const log = (b, text) => { b.log = (b.log || []).concat({ at: nowText, text }); };

    // Cancellation (also the old half of a modification).
    if (p.status === 'cancelled') {
      seen[key] = nowIso;
      if (p.wasModified) return { action: 'ignored', rcode: p.rcode, text: `הזמנה ${p.rcode} בוטלה בגלל שינוי. הטיפול בהזמנה החדשה` };
      const list = mine(p.rcode);
      if (!list.length) return { action: 'ignored', rcode: p.rcode, text: `ביטול של הזמנה ${p.rcode} שלא קיימת אצלנו` };
      for (const b of list) { b.status = 'cancelled'; log(b, `בוטלה בוובוק (הזמנה ${p.rcode}). היחידה נפתחה (דמה)`); }
      return { action: 'cancelled', rcode: p.rcode, bookings: list, text: `הזמנה ${p.rcode} בוטלה, ${list.length > 1 ? list.length + ' יחידות נפתחו' : 'היחידה נפתחה'}` };
    }

    // Units wanted: "whole compound" = all 7 units.
    let rooms = [];
    for (const x of p.rooms) {
      if (x.unit === 0) for (const u of Core.UNITS) rooms.push({ unit: u.id, share: r2(x.share / Core.UNITS.length), people: null });
      else rooms.push(x);
    }
    const whole = p.rooms.some(x => x.unit === 0);
    let existing = p.modifiedFrom ? p.modifiedFrom.flatMap(c => mine(c)) : [];
    if (!existing.length) existing = mine(p.rcode);
    const groupId = rooms.length > 1 ? (existing[0] && existing[0].groupId) || newId('grp') : null;
    const alerts = [], out = [];
    // Guests per unit: one unit gets the reservation's adults/children; several units use rooms_occupancies,
    // and "whole compound" spreads the people over the units up to each unit's maximum.
    let left = p.adults + p.children;
    const heads = rooms.map((x, i) => {
      if (rooms.length === 1) return { adults: p.adults, children: p.children };
      if (!whole && x.people != null) return { adults: Math.max(1, x.people), children: 0 };
      const u = Core.UNITS.find(y => y.id === x.unit), n = Math.max(1, Math.min(u.max, Math.ceil(left / (rooms.length - i))));
      left -= n; return { adults: n, children: 0 };
    });
    // "כל המתחם" is all or nothing: if even one unit is taken, no unit is held and the whole order waits in the parking.
    const wholeClash = whole && p.status !== 'cancelled' ? rooms.map((x, i) => ({ unit: x.unit, c: C.conflicts(x.unit, p.from, p.to, existing[i] && existing[i].id).filter(o => !existing.includes(o))[0] })).find(y => y.c) : null;
    if (wholeClash) alerts.push(`התנגשות: הזמנה ${p.rcode} על כל המתחם, אבל יחידה ${wholeClash.unit} תפוסה (${wholeClash.c.guest && wholeClash.c.guest.name}). לא נתפסה אף יחידה, וכל ההזמנה מחכה בחניה`);
    rooms.forEach((x, i) => {
      let b = existing[i];
      const isNew = !b;
      if (isNew) {
        b = { id: newId('b'), kind: 'stay', status: 'confirmed', addons: [], payments: [], invoices: [], log: [], card: null, cardRequest: null, signature: null, depositPct: 0, createdAt: nowIso,
          reminders: { confirm: false, deposit: false, arrival: true, checkin: true, review: false }, payToken: newId('t') + newId('') + newId(''), cards: [], requests: [], charges: [], files: [] };
        st.bookings.push(b);
      }
      Object.assign(b, {
        source: p.source, origin: p.origin, extRef: p.extRef, from: p.from, to: p.to, status: p.status, guest: Object.assign({}, b.guest || {}, p.guest), lang: p.lang,
        adults: heads[i].adults, children: heads[i].children, notes: p.notes, checkinTime: p.arrivalHour || '15:00', checkoutTime: b.checkoutTime || '11:00',
        priceOverride: x.share, vatExempt: p.vatExempt, groupId: groupId || b.groupId || null,
        wubook: { rcode: p.rcode, lcode: LCODE, roomId: x.roomId || ROOMS[x.unit], history: [...new Set([...(b.wubook ? b.wubook.history : []), ...(b.wubook ? [b.wubook.rcode] : []), p.rcode])], id_channel: r.id_channel,
          channel_reservation_code: r.channel_reservation_code, money: p.money, vatIncluded: p.vatIncluded, currency: p.currency, flags: p.flags, whole, demo: true },
      });
      const oldUnit = b.unit;
      const want = isNew || !b.unit ? x.unit : (p.modifiedFrom ? x.unit : b.unit);
      if (wholeClash) {
        b.unit = null;
        b.overbooked = { at: nowIso, wanted: want, whole: true, with: wholeClash.c.guest && wholeClash.c.guest.name, rcode: p.rcode };
        log(b, `⚠ כל המתחם: יחידה ${wholeClash.unit} תפוסה, ולכן כל ההזמנה בחניה (דמה)`);
      } else if (want && C.conflicts(want, b.from, b.to, b.id).length && b.status !== 'cancelled') {
        const c = C.conflicts(want, b.from, b.to, b.id)[0];
        b.unit = null;
        b.overbooked = { at: nowIso, wanted: want, with: c.guest && c.guest.name, rcode: p.rcode };
        alerts.push(`התנגשות: יחידה ${want} תפוסה (${c.guest && c.guest.name}). הזמנה ${p.rcode} לא דרסה, והיא מחכה בחניה`);
        log(b, `⚠ התנגשות: יחידה ${want} תפוסה. ההזמנה בחניה (דמה)`);
      } else {
        b.unit = want; delete b.overbooked;
        log(b, isNew ? `נכנסה מוובוק, הזמנה ${p.rcode}${p.source === 'booking' ? ' (בוקינג)' : ''} (דמה)` : `עודכנה מוובוק, הזמנה ${p.rcode}${oldUnit !== want ? `, מיחידה ${oldUnit || 'חניה'} ליחידה ${want}` : ''} (דמה)`);
      }
      Core.linkGuest(st, b, newId);
      out.push(b);
    });
    // A modification with fewer rooms than before: the extra old units are cancelled (released).
    for (const b of existing.slice(rooms.length)) { b.status = 'cancelled'; log(b, `שוחררה בשינוי הזמנה ${p.rcode} (דמה)`); }
    seen[key] = nowIso;
    const action = existing.length ? 'modified' : 'created';
    return { action, rcode: p.rcode, bookings: out, alerts, parsed: p,
      text: `${action === 'created' ? 'נכנסה הזמנה' : 'עודכנה הזמנה'} ${p.rcode}: ${p.guest.name}, ${out.map(b => b.unit ? 'יחידה ' + b.unit : 'חניה').join(' + ')}${alerts.length ? ' · ' + alerts.join(' · ') : ''}` };
  }

  /* ---------- our system -> WuBook (mock: only logged) ----------
     Taken by a guest -> avail 0 (update_avail). Closed for sale -> rplan restriction closed=1, avail stays 1.
     Prices -> update_plan_prices without VAT (guest price / 1.18). */
  function outbound(st, dates, Core) {
    const C = Core.make(() => st);
    const units = [...Core.UNITS.map(u => u.id), 0];
    const availRooms = [], closedVals = {}, prices = {}, explain = [];
    for (const u of units) {
      const days = [], cl = [], pr = [];
      for (const d of dates) {
        const a = C.avail(u, d), r = C.rule(u, d);
        const booked = u === 0 ? a.auto : a.state === 'booked' || a.block;
        days.push({ avail: booked ? 0 : 1, no_ota: 0 });
        cl.push(r.closed && !booked ? { closed: 1 } : { closed: 0 });
        const guest = C.price('booking', u, d);
        pr.push(r2(guest / (1 + vatOf(st))));
        explain.push({ unit: u, date: d, state: booked ? 'תפוס ע״י אורח' : r.closed ? 'סגור למכירה' : 'פנוי', avail: booked ? 0 : 1, closed: r.closed && !booked ? 1 : 0, guestPrice: guest, netPrice: r2(guest / (1 + VAT)) });
      }
      availRooms.push({ id: ROOMS[u], days });
      closedVals[ROOMS[u]] = cl;
      prices[ROOMS[u]] = pr;
    }
    const dfrom = eu(dates[0]);
    return {
      calls: [
        ['update_avail', LCODE, dfrom, availRooms],
        ['rplan_update_rplan_values', LCODE, 1, dfrom, closedVals],
        ['update_plan_prices', LCODE, 1, dfrom, prices],
      ],
      explain,
    };
  }

  root.ShavitWubook = { MODE, TRANSPORT, LCODE, ROOMS, ROOM_NAMES, STATUS, BOOKING_CHANNEL, ASSUMPTIONS, VAT, eu, iso, unitOf, makeTransport, makeServer, sampleReservation, parse, importReservation, outbound };
})(typeof globalThis !== 'undefined' ? globalThis : this);
