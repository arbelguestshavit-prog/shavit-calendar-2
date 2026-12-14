/* WuBook test screen (#wubook): sample-reservation generator, room mapping, outgoing updates and the raw WuBook log.
   Everything is MOCK ("דמה"): reservations are made by our own mock WuBook server, nothing goes out. */
const WubookUI = (() => {
  const W = ShavitWubook;
  const LOGKEY = 'shavit-wubook-log', SRVKEY = 'shavit-wubook-mock-server';
  const load = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) || d; } catch (e) { return d; } };
  let logList = load(LOGKEY, []);
  let srv = load(SRVKEY, { reservations: [], unfetched: [] });
  const persist = () => { try { localStorage.setItem(LOGKEY, JSON.stringify(logList.slice(0, 300))); localStorage.setItem(SRVKEY, JSON.stringify(srv)); } catch (e) { /* storage full */ } };
  function log(e) { logList.unshift(Object.assign({ id: U.uid('w') }, e)); persist(); }
  const server = W.makeServer(() => srv);
  const T = W.makeTransport({ server, log, now: U.now });
  let root, last = [], bookingVat = 'excluded';

  /* ---- sample data helpers ---- */
  function freeUnits(n, nights = 2, prefer = []) {
    for (let i = 7; i < 150; i++) {
      const f = U.add(U.today(), i), t = U.add(f, nights);
      const free = [...prefer, ...Store.UNITS.map(u => u.id).filter(u => !prefer.includes(u))].filter(u => !Store.conflicts(u, f, t).length && !U.range(f, nights).some(d => Store.rule(u, d).closed));
      if (free.length >= n) return { from: f, to: t, units: free.slice(0, n) };
    }
    return null;
  }
  const nightly = (plan, unit, from, to, net) => U.range(from, U.diff(from, to)).map(d => { const p = Store.price(plan, unit, d); return net ? Math.round(p / (1 + W.VAT) * 100) / 100 : p; });
  const ISR = [['נועה', 'לוי', '052-3141592'], ['איתי', 'כרמי', '054-2718281'], ['שירה', 'אדלר', '050-1618033'], ['עומר', 'דגן', '053-1414213']];
  const FOR = [['Emily', 'Carter', '+1 212 555 0147', 'US', 'en'], ['Lukas', 'Brandt', '+49 30 5550 1234', 'DE', 'en'], ['Anna', 'Petrova', '+7 495 555 0199', 'RU', 'ru']];
  const pick = a => a[Math.floor(Math.random() * a.length)];
  const cust = (foreign) => { if (foreign) { const [name, surname, phone, country, lang] = pick(FOR); return { name, surname, phone, country, lang, mail: `${name.toLowerCase()}@example.com` }; } const [name, surname, phone] = pick(ISR); return { name, surname, phone, country: 'IL', lang: 'he', mail: '' }; };
  const wbBookings = () => Store.state.bookings.filter(b => b.wubook && b.status !== 'cancelled' && b.from >= U.today());

  /* ---- delivery: polling (fetch_new_bookings) or push + fetch_booking ---- */
  function importAll(list) {
    const res = [];
    for (const r of list) {
      log({ at: U.now(), dir: 'in', kind: 'reservation', method: `הזמנה ${r.reservation_code} (סטטוס ${r.status}: ${W.STATUS[r.status]})`, request: null, response: r });
      const x = W.importReservation(Store.state, r, { Core: ShavitCore, newId: U.uid, nowText: U.now(), nowIso: new Date().toISOString() });
      log({ at: U.now(), dir: 'sys', kind: 'result', method: 'מה עשתה המערכת', request: null, response: { action: x.action, text: x.text, alerts: x.alerts || [], parsed: x.parsed ? { from: x.parsed.from, to: x.parsed.to, units: x.parsed.rooms.map(y => y.unit), money: x.parsed.money, vatExempt: x.parsed.vatExempt, vatIncluded: x.parsed.vatIncluded, flags: x.parsed.flags } : undefined } });
      res.push(x);
    }
    Store.save();
    // Tell WuBook the new availability for the dates involved (mock, logged only).
    const days = new Set();
    for (const x of res) for (const b of x.bookings || []) for (const d of U.range(b.from, U.diff(b.from, b.to))) days.add(d);
    for (const x of res) if (x.parsed && x.parsed.modifiedFrom) for (const d of U.range(U.add(x.parsed.from, -3), U.diff(x.parsed.from, x.parsed.to) + 6)) days.add(d);
    if (days.size) pushOut([...days].sort());
    return res;
  }
  function poll() { const [code, list] = T.call('fetch_new_bookings', W.LCODE, 0, 1); return code === 0 ? importAll(list) : []; }
  function push(rcode) {
    log({ at: U.now(), dir: 'in', kind: 'push', method: 'POST ל-push URL שלנו (דמה)', request: { lcode: W.LCODE, rcode }, response: 'HTTP 200 (ענינו מיד, ואז שולפים)' });
    const [code, list] = T.call('fetch_booking', W.LCODE, rcode, 0);
    T.call('mark_bookings', W.LCODE, [rcode]);
    return code === 0 ? importAll(list) : [];
  }
  function pushOut(dates) {
    const days = [...dates].filter(d => d >= U.today());
    if (!days.length) return;
    const span = U.range(days[0], U.diff(days[0], days.at(-1)) + 1);
    const o = W.outbound(Store.state, span, ShavitCore);
    for (const c of o.calls) T.call(c[0], ...c.slice(1));
    log({ at: U.now(), dir: 'sys', kind: 'explain', method: 'מה נשלח לוובוק, בשפה פשוטה', request: null, response: o.explain.filter(e => e.unit === 0 || e.avail === 0 || e.closed) });
  }

  /* ---- the generator buttons ---- */
  function gen(kind) {
    if (kind === 'il' || kind === 'tourist' || kind === 'booking' || kind === 'push') {
      const s = freeUnits(1); if (!s) return U.toast('אין יחידה פנויה בטווח', 'err');
      const isB = kind === 'booking', u = s.units[0];
      const net = isB && bookingVat === 'excluded';
      const r = server.add(W.sampleReservation({ from: s.from, to: s.to, rooms: [{ unit: u, prices: nightly(isB ? 'booking' : 'direct', u, s.from, s.to, net), men: 2, children: kind === 'il' ? 1 : 0 }],
        customer: cust(kind === 'tourist'), channel: isB ? W.BOOKING_CHANNEL : 0, vatIncluded: !net }));
      return kind === 'push' ? push(r.reservation_code) : poll();
    }
    if (kind === 'multi' || kind === 'whole') {
      const n = kind === 'whole' ? 7 : 2;
      const s = freeUnits(n, 2, kind === 'multi' ? [3, 4] : []); if (!s) return U.toast('אין מספיק יחידות פנויות', 'err');
      const rooms = kind === 'whole' ? [{ unit: 0, prices: U.range(s.from, 2).map(d => Store.price('direct', 0, d)), men: 24, children: 0 }] : s.units.map(u => ({ unit: u, prices: nightly('direct', u, s.from, s.to), men: 2, children: 2 }));
      server.add(W.sampleReservation({ from: s.from, to: s.to, rooms, customer: cust(false) }));
      return poll();
    }
    if (kind === 'cancel' || kind === 'modify') {
      const b = wbBookings().at(-1); if (!b) return U.toast('אין עדיין הזמנה מוובוק. צרו אחת קודם', 'err');
      const old = server.get(b.wubook.rcode);
      if (kind === 'cancel') {
        Object.assign(old, { status: 5, status_reason: 'Cancelled by guest', deleted_at_time: U.now(), deleted_advance: U.diff(U.today(), b.from), deleted_from: 3 });
        srv.unfetched.push(old.reservation_code);
        return push(old.reservation_code);
      }
      // Modification: one day later, another free unit, one more guest. WuBook: a new code + the old one cancelled (was_modified=1).
      const from = U.add(b.from, 1), to = U.add(b.to, 1);
      const units = old.booked_rooms.map(x => W.unitOf(x.room_id));
      const freeAlt = Store.UNITS.map(u => u.id).find(u => !units.includes(u) && !Store.conflicts(u, from, to).length);
      const newUnits = units.length === 1 && freeAlt ? [freeAlt] : units;
      const nr = W.sampleReservation({ from, to, rooms: newUnits.map((u, i) => ({ unit: u, prices: nightly(+old.id_channel === W.BOOKING_CHANNEL ? 'booking' : 'direct', u === 0 ? 1 : u, from, to, old.channel_data && old.channel_data.vat_included === false), men: (old.rooms_occupancies[i] ? old.rooms_occupancies[i].occupancy : 2) + 1, children: 0 })),
        customer: { name: old.customer_name, surname: old.customer_surname, phone: old.customer_phone, mail: old.customer_mail, country: old.customer_country, lang: old.customer_language_iso },
        channel: +old.id_channel, vatIncluded: !(old.channel_data && old.channel_data.vat_included === false), modifiedFrom: old.reservation_code });
      Object.assign(old, { status: 5, was_modified: 1, deleted_at_time: U.now(), deleted_from: 8 });
      server.add(nr); srv.unfetched.push(old.reservation_code);
      return poll();
    }
    if (kind === 'dup') {
      const last = srv.reservations.filter(r => +r.status === 1).at(-1); if (!last) return U.toast('אין עדיין הזמנה מוובוק', 'err');
      return push(last.reservation_code); // the same rcode arrives again
    }
    if (kind === 'clash') {
      const b = Store.state.bookings.find(x => x.kind === 'stay' && x.unit && Store.active(x) && x.from > U.today() && !x.wubook);
      if (!b) return U.toast('אין הזמנה עתידית לבדיקה', 'err');
      server.add(W.sampleReservation({ from: b.from, to: b.to, rooms: [{ unit: b.unit, prices: nightly('booking', b.unit, b.from, b.to, true), men: 2, children: 0 }], customer: cust(true), channel: W.BOOKING_CHANNEL, vatIncluded: false }));
      return poll();
    }
  }

  /* ---- screen ---- */
  function render() {
    const parked = Store.state.bookings.filter(b => b.overbooked && !b.unit && Store.active(b));
    root.innerHTML = `
      <div class="ph"><h1>וובוק · חיבור דמה</h1><p>מחולל הזמנות דמה במבנה של WuBook (API "Wired", XML-RPC), הכיוון ההפוך, והלוג. שום דבר לא נשלח לוובוק.</p></div>
      <p class="msg warn">מצב MOCK בלבד. lcode ${W.LCODE} ומזהי החדרים פיקטיביים. אין טוקן.</p>
      ${parked.length ? `<p class="msg err big">⚠ ${parked.length} הזמנות מוובוק נכנסו על יחידה תפוסה ומחכות בחניה: ${parked.map(b => `<a href="#booking-${b.id}">${U.esc(b.guest.name)} ${U.dm(b.from)} (רצו יחידה ${b.overbooked.wanted})</a>`).join(', ')}</p>` : ''}
      <div class="wbgrid">
        <section class="card"><h2>מחולל הזמנות דמה</h2>
          <div class="wbbtns">
            <button data-g="il">1. הזמנה חדשה, כולל מע״מ (אורח ישראלי)</button>
            <button data-g="tourist">2. הזמנה חדשה, בלי מע״מ (תייר)</button>
            <div class="wbrow"><button data-g="booking">3. הזמנה חדשה מבוקינג</button>
              <label>הסכום מוובוק<select id="wb-bvat"><option value="excluded" ${bookingVat === 'excluded' ? 'selected' : ''}>בלי מע״מ (vat_included=false)</option><option value="included" ${bookingVat === 'included' ? 'selected' : ''}>כולל מע״מ (vat_included=true)</option></select></label></div>
            <button data-g="cancel">4. ביטול הזמנה קיימת (האחרונה מוובוק)</button>
            <button data-g="modify">5. שינוי הזמנה: יום אחד אחר כך, יחידה אחרת, אורח נוסף</button>
            <div class="wbrow"><button data-g="multi">6. הזמנה על כמה יחידות</button><button data-g="whole">הזמנה על כל המתחם</button></div>
            <button data-g="push">7. push: ״הזמנה חדשה״ ואז fetch_booking</button>
            <div class="wbrow"><button class="ghost" data-g="dup">אותה הזמנה מגיעה שוב (כפילות)</button><button class="ghost" data-g="clash">הזמנה על יחידה תפוסה (התנגשות)</button></div>
          </div>
          <div id="wb-out">${last.length ? `<ul class="wbres">${last.map(x => `<li class="${x.alerts && x.alerts.length ? 'bad' : ''}"><b>${U.esc({ created: 'נוצרה', modified: 'עודכנה', cancelled: 'בוטלה', duplicate: 'כפילות, לא נכנסה', ignored: 'דולגה' }[x.action] || x.action)}</b> · ${U.esc(x.text)}${(x.bookings || []).map(b => ` <a href="#booking-${b.id}">לפתיחה</a>`).slice(0, 1).join('')}</li>`).join('')}</ul>` : ''}</div>
        </section>
        <section class="card"><h2>מיפוי חדרים (דמה)</h2>
          <table class="ptab"><thead><tr><th>אצלנו</th><th>סוג</th><th>room_id בוובוק</th></tr></thead><tbody>
            ${[1, 2, 3, 4, 5, 6, 7, 0].map(u => `<tr><td>${u ? 'יחידה ' + u : 'כל המתחם'}</td><td>${U.esc(W.ROOM_NAMES[u])}</td><td dir="ltr">${W.ROOMS[u]}</td></tr>`).join('')}</tbody></table>
          <p class="muted">כלל המתחם: כשיחידה אחת לפחות תפוסה, ״כל המתחם״ נסגר. הזמנה על ״כל המתחם״ תופסת את כל 7 היחידות.</p>
          <h3>שליחה לוובוק</h3>
          <p class="muted">תפוס ע״י אורח נשלח כ-avail=0. סגור למכירה נשלח כ-closed=1, וה-avail נשאר 1. המחיר נשלח בלי מע״מ.</p>
          <button data-g="out">שליחת זמינות ומחירים ל-14 הימים הבאים (דמה)</button>
          <div id="wb-prices">${priceTable()}</div>
        </section>
      </div>
      <section class="card"><h2>לוג וובוק <small class="muted">${logList.length} רשומות</small></h2>
        <div class="toolbar"><button class="ghost" data-g="clearlog">ניקוי הלוג</button></div>
        ${logList.length ? `<ul class="apilog">${logList.slice(0, 120).map(e => `<li><details><summary><span class="svc wb-${e.dir}">${{ in: 'התקבל מוובוק', out: 'נשלח לוובוק', sys: 'המערכת' }[e.dir]}</span><b dir="ltr">${U.esc(e.method)}</b><small>${U.esc(e.at)} · דמה</small></summary>
          <div class="io">${e.request != null ? `<div><h3>נשלח</h3><pre dir="ltr">${U.esc(JSON.stringify(e.request, null, 2))}</pre></div>` : ''}<div><h3>${e.dir === 'out' ? 'תשובת השרת המדומה' : 'תוכן גולמי'}</h3><pre dir="ltr">${U.esc(JSON.stringify(e.response, null, 2))}</pre></div></div></details></li>`).join('')}</ul>` : '<p class="empty">הלוג ריק. לחצו על אחד הכפתורים.</p>'}
      </section>`;
  }
  function priceTable() {
    const d = U.add(U.today(), 1);
    return `<table class="ptab"><thead><tr><th>${U.dayLabel(d)}</th><th>לאורח (כולל מע״מ)</th><th>נשלח לוובוק (בלי מע״מ)</th></tr></thead><tbody>
      ${Store.UNITS.map(u => { const p = Store.price('booking', u.id, d); return `<tr><td>יחידה ${u.id}</td><td>${U.money(p)}</td><td>₪${(Math.round(p / (1 + (Store.state.settings.vatPct != null ? +Store.state.settings.vatPct : 18) / 100) * 100) / 100).toFixed(2)}</td></tr>`; }).join('')}</tbody></table>`;
  }

  function mount(el) {
    root = el;
    root.addEventListener('change', e => { if (e.target.id === 'wb-bvat') bookingVat = e.target.value; });
    root.addEventListener('click', e => {
      const b = e.target.closest('[data-g]'); if (!b) return;
      const k = b.dataset.g;
      if (k === 'clearlog') { logList = []; persist(); render(); return; }
      if (k === 'out') { pushOut(U.range(U.today(), 14)); U.toast('זמינות, סגירות ומחירים ״נשלחו״ לוובוק (דמה, רק נרשם בלוג)', 'ok'); render(); return; }
      const r = gen(k);
      if (Array.isArray(r)) {
        last = r;
        const al = r.flatMap(x => x.alerts || []);
        U.toast(al.length ? al[0] : r.map(x => x.text).join(' · ') || 'אין הזמנות חדשות', al.length ? 'err' : r.some(x => x.action === 'duplicate') ? '' : 'ok');
      }
      render();
    });
  }
  return { mount, render: () => root && render(), pushOut, get log() { return logList; } };
})();
