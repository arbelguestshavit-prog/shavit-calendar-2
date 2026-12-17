/* The manager's own reminders on a booking ("בלונים", "להחליף אשראי"):
   - the list "תזכורות להיום" at the top of the occupancy board,
   - the reminders box on the booking page,
   - phone alerts (Web Push) at the time that was set, on every device that turned them on,
   - a pop-up on the open calendar when a reminder's time comes.
   Reminders are for the manager only; the guest never sees them. */
const Tasks = (() => {
  const T = ShavitCore.tasks;
  const nowIL = () => ShavitCore.dates.nowIL();
  // Ready-made reminders: text, and which day they default to.
  const PRESETS = [
    { text: 'בלונים', day: 'arrival', time: '12:00' },
    { text: 'להחליף כרטיס אשראי (פג תוקף)', day: 'today', time: '' },
    { text: 'לבקש אשראי לביטחון', day: 'today', time: '' },
    { text: 'עוגה / הפתעה ליום הולדת', day: 'arrival', time: '12:00' },
    { text: 'להתקשר לאורח', day: 'today', time: '' },
  ];
  const whereOf = b => b.kind === 'meal' ? 'בלי לינה' : b.unit ? `יחידה ${b.unit}` : 'חניה';
  const whenText = t => `${t.date === U.today() ? 'היום' : U.dayLabel(t.date)}${t.time ? ' ' + t.time : ''}`;
  const openOf = b => (b.tasks || []).filter(t => T.isOpen(b, t));

  /* ---------- board: today's list ---------- */
  function panel() {
    const today = U.today(), all = T.open(Store.state.bookings.filter(Store.active));
    const now = all.filter(x => x.t.date <= today), soon = all.filter(x => x.t.date > today && x.t.date <= U.add(today, 7));
    const row = x => `<li class="${x.t.date < today ? 'late' : ''}"><input type="checkbox" data-tdone="${x.b.id}|${x.t.id}" title="סימון שבוצע" aria-label="בוצע: ${U.esc(x.t.text)}">
      <div><b>${U.esc(x.t.text)}</b><span>${x.t.date < today ? '<em>באיחור</em> ' : ''}${U.esc(whenText(x.t))} · <a href="#booking-${x.b.id}">${U.esc(x.b.guest.name || 'ללא שם')}</a> · ${whereOf(x.b)}</span></div></li>`;
    return `<section class="card tasks-today${now.length || soon.length ? '' : ' slim'}" id="tasks-today"><h2>🔔 תזכורות להיום${now.length ? ` <span class="cnt">${now.length}</span>` : ''}</h2>
      ${now.length ? `<ul class="tlist">${now.map(row).join('')}</ul>` : '<p class="muted">אין תזכורות להיום. מוסיפים מתוך דף ההזמנה.</p>'}
      ${soon.length ? `<details><summary>בשבוע הקרוב (${soon.length})</summary><ul class="tlist">${soon.map(row).join('')}</ul></details>` : ''}
      <div id="phone-box">${phoneBox()}</div></section>`;
  }
  function markDone(bid, tid) {
    const b = Store.get(bid), t = b && (b.tasks || []).find(x => x.id === tid);
    if (!t) return;
    t.done = true; t.doneAt = new Date().toISOString();
    (b.log = b.log || []).push({ at: U.now(), text: `בוצעה תזכורת: ${t.text}` });
    Store.save();
    U.toast(`סומן כבוצע: ${t.text}`, 'ok');
  }

  /* ---------- booking page: the reminders box ---------- */
  function defaultDate(b, day) {
    const today = U.today();
    if (day === 'arrival' && b.from && b.from >= today) return b.from;
    return today;
  }
  function editor(b) {
    const list = b.tasks || [], open = list.filter(t => !t.done), done = list.filter(t => t.done);
    const row = t => { const i = list.indexOf(t); return `<li class="${t.done ? 'done' : t.date < U.today() ? 'late' : ''}">
      <input type="checkbox" data-ti="${i}" data-tf="done" ${t.done ? 'checked' : ''} aria-label="בוצע">
      <input class="tt" data-ti="${i}" data-tf="text" value="${U.esc(t.text)}" aria-label="נוסח התזכורת">
      <input type="date" data-ti="${i}" data-tf="date" value="${U.esc(t.date)}" aria-label="תאריך">
      <input type="time" data-ti="${i}" data-tf="time" value="${U.esc(t.time || '')}" aria-label="שעה (בלי שעה: ${T.MORNING} בבוקר)">
      ${t.notifiedAt && !t.done ? t.missed ? '<small class="bad" title="בזמן התזכורת לא היה טלפון עם התראות פעילות, או שהשליחה נכשלה">לא נשלח לטלפון</small>' : '<small class="muted" title="נשלחה התראה לטלפון">✓ נשלח</small>' : ''}
      ${!t.done && t.date < U.today() ? `<small class="lateb">עבר הזמן (${U.esc(U.dm(t.date))}) ועוד לא סומן כבוצע${t.notifiedAt ? '' : ' · לא נשלחה התראה לטלפון'}</small>` : ''}</li>`; };
    return `<p class="muted">רק בשבילך, האורח לא רואה. בזמן שנקבע תקפוץ התראה בטלפון (אם הפעלת התראות), והתזכורת תופיע למעלה בלוח התפוסה. בלי שעה: ההתראה ב-${T.MORNING} בבוקר.</p>
      ${open.length ? `<ul class="tedit">${open.map(row).join('')}</ul>` : ''}
      <div class="tadd">
        <div class="chips">${PRESETS.map((p, i) => `<button type="button" class="sm ghost" data-tpre="${i}">${U.esc(p.text)}</button>`).join('')}</div>
        <div class="trow">
          <input id="t-text" placeholder="תזכורת חדשה, למשל: בלונים בחדר" aria-label="תזכורת חדשה">
          <input type="date" id="t-date" value="${defaultDate(b, 'arrival')}" aria-label="תאריך">
          <input type="time" id="t-time" aria-label="שעה">
          <button type="button" class="pri" data-tadd="1">הוספה</button>
        </div>
      </div>
      ${done.length ? `<details><summary>בוצעו (${done.length})</summary><ul class="tedit">${done.map(row).join('')}</ul></details>` : ''}`;
  }
  // Wires the box inside the booking page. get() gives the booking being edited, changed(text) is called after each change.
  function bind(box, get, changed) {
    box.addEventListener('click', e => {
      const pre = e.target.closest('[data-tpre]');
      if (pre) {
        const p = PRESETS[+pre.dataset.tpre], b = get();
        box.querySelector('#t-text').value = p.text;
        box.querySelector('#t-date').value = defaultDate(b, p.day);
        box.querySelector('#t-time').value = p.time;
        box.querySelector('#t-text').focus();
        return;
      }
      if (e.target.closest('[data-tadd]')) {
        const text = box.querySelector('#t-text').value.trim(), date = box.querySelector('#t-date').value, time = box.querySelector('#t-time').value;
        if (!text) { U.toast('כתבו מה להזכיר', 'err'); box.querySelector('#t-text').focus(); return; }
        if (!date) { U.toast('בחרו תאריך', 'err'); return; }
        const b = get();
        (b.tasks = b.tasks || []).push({ id: U.uid('tk'), text, date, time, done: false, createdAt: new Date().toISOString() });
        changed(`נוספה תזכורת: ${text} (${whenText({ date, time })})`);
        U.toast(`התזכורת נשמרה: ${text}, ${whenText({ date, time })}`, 'ok');
      }
    });
    box.addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.id === 't-text') { e.preventDefault(); box.querySelector('[data-tadd]').click(); } });
    box.addEventListener('change', e => {
      const el = e.target; if (el.dataset.ti == null) return;
      const b = get(), t = (b.tasks || [])[+el.dataset.ti]; if (!t) return;
      const f = el.dataset.tf;
      if (f === 'done') { t.done = el.checked; if (t.done) t.doneAt = new Date().toISOString(); else delete t.doneAt; changed(`${t.done ? 'בוצעה' : 'נפתחה שוב'} תזכורת: ${t.text}`); return; }
      if (f === 'text' && !el.value.trim()) { el.value = t.text; return; }
      if (f === 'date' && !el.value) { el.value = t.date; return; }
      t[f] = f === 'text' ? el.value.trim() : el.value;
      if (f === 'date' || f === 'time') { delete t.notifiedAt; delete t.missed; } // a new time: alert again
      changed(null);
    });
  }

  /* ---------- the open calendar: pop-up when a reminder's time comes ---------- */
  const shown = new Set();
  function tick() {
    if (!Store.state) return;
    const now = nowIL(), start = tick.start || (tick.start = now);
    for (const x of T.open(Store.state.bookings)) {
      // Only what came due while the calendar is open (older ones are in today's list).
      if (x.at > now || x.at < start || shown.has(x.t.id)) continue;
      shown.add(x.t.id);
      U.toast(`🔔 ${x.t.text} · ${x.b.guest.name || ''} · ${whereOf(x.b)}`, 'ok');
    }
    // Keep today's list fresh (a reminder that became due, a change from another device).
    const p = document.getElementById('tasks-today');
    if (p && !p.contains(document.activeElement)) { const html = panel(); if (html !== tick.last) { const open = p.querySelector('details[open]'); p.outerHTML = html; if (open) { const d = document.querySelector('#tasks-today details'); if (d) d.open = true; } } tick.last = html; }
  }

  /* ---------- phone alerts ---------- */
  const ua = navigator.userAgent || '';
  const isIos = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
  const standalone = () => (window.matchMedia && matchMedia('(display-mode: standalone)').matches) || navigator.standalone === true;
  const supported = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
  const device = () => /iPhone/.test(ua) ? 'אייפון' : /iPad/.test(ua) || isIos ? 'אייפד' : /Android/.test(ua) ? 'אנדרואיד' : 'מחשב';
  let pushOn = null; // null = not checked yet
  const key = s => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4)), c => c.charCodeAt(0));

  function phoneBox() {
    if (!Store.remote) return '<p class="muted">התראות בטלפון עובדות רק באתר עצמו (מחובר לשרת).</p>';
    if (isIos && !standalone()) return `<p class="phone">📱 <b>התראות באייפון:</b> קודם מוסיפים את היומן למסך הבית: בספארי לוחצים על כפתור השיתוף (ריבוע עם חץ) ← ״הוספה למסך הבית״. אחר כך פותחים מהאייקון ומפעילים כאן התראות.</p>`;
    if (!supported()) return '<p class="muted">הדפדפן הזה לא תומך בהתראות. בטלפון: פותחים את היומן מהאייקון במסך הבית.</p>';
    if (Notification.permission === 'denied') return '<p class="phone">📱 ההתראות חסומות במכשיר הזה. פותחים את הגדרות הטלפון ← התראות ← יומן שביט ← מאפשרים.</p>';
    if (pushOn) return `<p class="phone">📱 <b>התראות פעילות במכשיר הזה.</b> <button class="sm ghost" data-push="test">שליחת התראת בדיקה</button> <button class="sm ghost" data-push="off">כיבוי במכשיר הזה</button></p>`;
    return `<p class="phone">📱 <button class="sm pri" data-push="on">הפעלת התראות במכשיר הזה</button> <span class="muted">כדי שתקפוץ התראה בזמן של כל תזכורת, גם כשהיומן סגור.</span></p>`;
  }
  const redrawPhone = () => { const el = document.getElementById('phone-box'); if (el) el.innerHTML = phoneBox(); };
  async function reg() { return navigator.serviceWorker.getRegistration('/') .then(r => r || navigator.serviceWorker.register('/sw.js', { scope: '/' })); }
  async function checkPush() {
    if (!Store.remote || !supported()) return;
    try {
      const r = await reg();
      const s = r && await r.pushManager.getSubscription();
      pushOn = !!s && Notification.permission === 'granted';
      // Tell the server again (it may have dropped an old phone, or the keys changed).
      if (pushOn) await Store.api('POST', '/api/push/subscribe', { subscription: s.toJSON(), device: device() });
    } catch (e) { pushOn = false; }
    redrawPhone();
  }
  async function enable() {
    // Asked first, straight from the button press (the iPhone allows the question only then).
    const perm = await Notification.requestPermission();
    if (perm !== 'granted') { U.toast('לא אישרת התראות. אפשר לאשר בהגדרות הטלפון', 'err'); redrawPhone(); return; }
    try {
      const r = await reg();
      await navigator.serviceWorker.ready;
      const { publicKey } = await Store.api('GET', '/api/push/key');
      let s = await r.pushManager.getSubscription();
      if (s && s.options && s.options.applicationServerKey && btoa(String.fromCharCode(...new Uint8Array(s.options.applicationServerKey))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '') !== publicKey) { await s.unsubscribe(); s = null; }
      if (!s) s = await r.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key(publicKey) });
      await Store.api('POST', '/api/push/subscribe', { subscription: s.toJSON(), device: device() });
      pushOn = true; U.toast('ההתראות הופעלו במכשיר הזה', 'ok');
    } catch (e) { U.toast('הפעלת ההתראות נכשלה: ' + e.message, 'err'); }
    redrawPhone();
  }
  async function disable() {
    try {
      const r = await reg(), s = r && await r.pushManager.getSubscription();
      if (s) { await Store.api('POST', '/api/push/unsubscribe', { endpoint: s.endpoint }); await s.unsubscribe(); }
      pushOn = false; U.toast('ההתראות כובו במכשיר הזה', 'ok');
    } catch (e) { U.toast(e.message, 'err'); }
    redrawPhone();
  }
  async function test() {
    try {
      const r = await Store.api('POST', '/api/push/test', {});
      U.toast(r.sent ? `נשלחה התראת בדיקה ל-${r.sent} מכשירים. היא תקפוץ בעוד כמה שניות` : 'לא נשלחה: אין מכשיר עם התראות פעילות', r.sent ? 'ok' : 'err');
    } catch (e) { U.toast(e.message, 'err'); }
  }

  {
    document.addEventListener('click', e => {
      const p = e.target.closest('[data-push]');
      if (p) { p.disabled = true; ({ on: enable, off: disable, test })[p.dataset.push]().finally(() => { p.disabled = false; }); }
    });
    document.addEventListener('change', e => {
      const d = e.target.closest('[data-tdone]');
      if (d && d.checked) { const [bid, tid] = d.dataset.tdone.split('|'); markDone(bid, tid); if (typeof Board !== 'undefined') Board.render(); }
    });
    setInterval(tick, 30000);
  }

  return { panel, editor, bind, openOf, checkPush, tick, PRESETS };
})();
