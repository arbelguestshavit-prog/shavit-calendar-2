/* App shell: hash routing (#prices, #board, #booking-<id>, #mocks), dialogs, mock-call log. */
const App = (() => {
  const views = {};
  let preset = null;

  function dialog(title, body, buttons = []) {
    const dl = document.createElement('dialog');
    dl.className = 'dlg';
    dl.innerHTML = `<form method="dialog" novalidate><header><h2>${U.esc(title)}</h2><button class="x" value="x" aria-label="סגירה">×</button></header>
      <div class="dbody">${body}</div>
      <footer>${buttons.map((b, i) => `<button type="button" class="${b.cls || ''}" data-i="${i}">${U.esc(b.label)}</button>`).join('')}<button value="x" class="ghost">סגירה</button></footer></form>`;
    document.body.appendChild(dl);
    dl.addEventListener('click', async e => {
      const b = e.target.closest('[data-i]');
      if (b) { const ok = await buttons[+b.dataset.i].fn(); if (ok) dl.close(); }
    });
    dl.addEventListener('close', () => dl.remove());
    dl.showModal();
    return dl;
  }

  /* ---- operations that the server normally does (channel import, reminders), also runnable in the browser preview ---- */
  const Ops = {
    async channel(kind) {
      if (Store.remote) return Store.api('POST', '/api/channel/simulate', { kind });
      const S = Store.state, Core = ShavitCore;
      const sample = ShavitProviders.sampleChannelBooking(S, kind, U.today());
      S.apiLog.unshift({ at: U.now(), service: 'Beds24', method: 'WEBHOOK', url: 'https://shavit.example/api/channel/beds24/webhook (סימולציה)', request: sample, response: { ok: true } });
      const before = S.bookings.find(x => sample.apiReference && x.extRef === 'BDC-' + sample.apiReference);
      const oldNights = before && before.unit ? U.range(before.from, U.diff(before.from, before.to)).map(d => [before.unit, d]) : [];
      const r = Core.channelImport(S, Core.beds24.toBooking(sample, S.settings), { newId: U.uid, nowIso: new Date().toISOString(), nowText: U.now(), depositPct: 0 });
      Store.save();
      const b = r.booking;
      if (b) {
        const nn = [...oldNights, ...(b.unit ? U.range(b.from, U.diff(b.from, b.to)).map(d => [b.unit, d]) : [])].filter(([, d]) => d >= U.today());
        if (nn.length) await Mock.beds24.pushCalendar(nn.map(([u, d]) => Store.channelDay(+u, d)));
      }
      return { action: r.action, bookingId: b && b.id, overbooked: r.overbooked, reason: r.reason };
    },
    async fullSync() {
      if (Store.remote) return Store.api('POST', '/api/channel/full-sync', { days: 365 });
      const days = U.range(U.today(), 30);
      await Mock.beds24.pushCalendar(days.flatMap(d => Store.UNITS.map(u => Store.channelDay(u.id, d))));
      return { days: days.length * Store.UNITS.length, preview: true };
    },
    async reminders(send) {
      if (Store.remote) return send ? Store.api('POST', '/api/reminders/run', {}) : Store.api('GET', '/api/reminders');
      const today = U.today(), hour = new Date().getHours(), due = [];
      for (const b of Store.state.bookings) {
        const t = Store.totals(b);
        for (const k of ShavitCore.dueReminders(b, t, today, hour)) {
          const m = ShavitCore.messages(b, t, Store.payUrl(b), Store.hasAddon(b, 'breakfast')).find(x => x.k === k);
          due.push({ b, bookingId: b.id, guest: b.guest.name, k, title: m.title, text: m.text });
        }
      }
      if (!send) return { today, hour, due };
      for (const d of due) { await Mock.whatsapp.send(d.b.guest.phone, d.text, d.k); d.b.sent = Object.assign({}, d.b.sent, { [d.k]: new Date().toISOString() }); d.b.log.push({ at: U.now(), text: `נשלחה אוטומטית הודעת ״${d.title}״ בוואטסאפ (מדומה)` }); }
      Store.save();
      return { sent: due.length };
    },
  };

  // Backup box: is the nightly Google Drive copy on, and when was the last one.
  function backupHtml(bk) {
    const when = x => x ? new Date(x.at).toLocaleString('he-IL', { timeZone: 'Asia/Jerusalem', day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit' }) : '';
    if (!Store.remote) return '<p class="muted">תצוגה בלי שרת: אפשר להוריד את הנתונים שבדפדפן הזה לקובץ.</p>';
    if (!bk) return '<p class="muted">מצב הגיבוי לא זמין כרגע.</p>';
    return `<p>גיבוי לילי ל-Google Drive: ${bk.nightly ? '<b class="ok">פועל</b>' : '<b>כבוי</b> (יופעל כשיהיו נתונים אמיתיים)'}</p>
      ${bk.lastDrive ? `<p class="muted">הגיבוי האחרון ל-Drive: ${when(bk.lastDrive)}</p>` : bk.nightly ? '<p class="msg err">עוד לא נשמר אף גיבוי ל-Drive.</p>' : ''}
      ${bk.lastManual ? `<p class="muted">הורדה אחרונה למחשב: ${when(bk.lastManual)}</p>` : ''}`;
  }

  // Card clearing (Z-Credit) and invoices (iCount): how connected, and the connection checks.
  function payBox(p, when) {
    if (!p) return '';
    const word = { mock: 'לא מחובר (מדומה)', test: 'מצב ניסיון', live: 'מחובר באמת' };
    const miss = [p.zcredit !== 'mock' && !p.zcKey && 'ZCREDIT_KEY', p.zcredit !== 'mock' && !p.cbSecret && 'PAY_CALLBACK_SECRET', p.icount !== 'mock' && !p.icToken && 'ICOUNT_TOKEN'].filter(Boolean);
    const st = { open: 'נפתח, לא שולם', paid: 'שולם ואושר ע"י Z-Credit', failed: 'Z-Credit לא אישר', mismatch: 'סכום לא תואם' };
    return `<section class="ops"><h2>סליקה וחשבוניות</h2>
      <p><b>Z-Credit (אשראי):</b> ${word[p.zcredit]}${p.zcredit === 'test' ? '. לינקי התשלום לאורחים עדיין סגורים.' : p.zcredit === 'live' ? '. לינקי התשלום פותחים עמוד תשלום אמיתי.' : ''}<br>
      <b>iCount (חשבוניות):</b> ${word[p.icount]}${p.icount === 'test' ? '. לא מופקות חשבוניות.' : p.icount === 'live' ? '. על כל תשלום באשראי מופקת חשבונית מס/קבלה.' : ''}</p>
      ${miss.length ? `<p class="msg err">חסר בהגדרות Cloudflare: <span dir="ltr">${miss.join(', ')}</span></p>` : ''}
      <div class="btns">${p.zcredit !== 'mock' ? '<button data-act="zctest">בדיקת Z-Credit: עמוד תשלום של 1 ₪</button>' : ''}${p.icount !== 'mock' ? '<button data-act="ictest">בדיקת iCount (בלי להפיק מסמך)</button>' : ''}</div>
      ${p.tests && p.tests.length ? `<p class="muted">בדיקות אחרונות: ${p.tests.map(t => `${when(t.created_at)} ${st[t.status] || t.status}`).join(' · ')}</p>` : ''}
      <div id="pay-out"></div></section>`;
  }

  async function mocksView(el) {
    if (Store.remote) { try { await Store.pull(); } catch (e) { /* show what we have */ } }
    const L = Store.state.apiLog;
    let bk = null;
    if (Store.remote) { try { bk = await Store.api('GET', '/api/backup/status'); } catch (e) { /* older server */ } }
    let pay = null;
    if (Store.remote) { try { pay = await Store.api('GET', '/api/pay/status'); } catch (e) { /* older server */ } }
    const parked = Store.state.bookings.filter(b => b.overbooked && !b.unit && b.status !== 'cancelled');
    const C = Store.channel, real = Store.remote && C.mode !== 'mock', sends = real && C.mode === 'live';
    const when = iso => iso ? new Date(iso).toLocaleString('he-IL', { timeZone: 'Asia/Jerusalem', day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit' }) : '';
    const chanBox = !real ? '' : `<div class="chanbox ${C.pending || C.pullError ? 'bad' : 'good'}">
        <b>מחובר ל-Beds24, עדיין לא לבוקינג${sends ? '' : ' (קריאה בלבד)'}</b>
        ${C.pending ? `<p class="msg err">${C.pending} עדכונים מחכים לשליחה ל-Beds24. הניסיון האחרון נכשל${C.failedAt ? ' ב-' + when(C.failedAt) : ''}: <span dir="ltr">${U.esc(C.error)}</span><br>הם נשמרו ונשלחים שוב אוטומטית בכל דקה. עד אז ייתכן ש-Beds24 מציג יחידה תפוסה כפנויה.</p>` : `<p class="msg ok">כל העדכונים נשלחו ל-Beds24${C.lastOk ? ' (שליחה חוזרת אחרונה הצליחה ב-' + when(C.lastOk) + ')' : ''}.</p>`}
        ${C.pullError ? `<p class="msg err">בדיקת הזמנות שפוספסו נכשלה: <span dir="ltr">${U.esc(C.pullError)}</span></p>` : `<p class="muted">הזמנה מבוקינג נכנסת לבד תוך שניות. בנוסף, כל 10 דקות היומן בודק ב-Beds24 אם פוספסה הזמנה${C.lastPull ? ' (בדיקה אחרונה: ' + when(C.lastPull) + ')' : ''}. ${C.timer ? 'הבדיקה רצה גם כשהיומן סגור.' : 'הבדיקה רצה כשהיומן פתוח באחד המכשירים.'}</p>`}
        <div class="btns">${C.pending ? '<button class="pri" data-act="chretry">שליחה חוזרת עכשיו</button>' : ''}<button data-act="chpull">בדיקת הזמנות שפוספסו עכשיו</button></div></div>`;
    el.innerHTML = `<div class="ph"><h1>${real ? 'חיבורים' : 'חיבורים מדומים'}</h1>
      <p>${real ? `<b>מחובר ל-Beds24, עדיין לא לבוקינג</b>${sends ? ': כל שינוי של מחיר, סגירה או הזמנה נשלח ל-Beds24 האמיתי' : ', בקריאה בלבד'}. Z-Credit, iCount ו-shavit-bot עדיין מדומים. כל קריאה נרשמת כאן.` : 'כל קריאה ל-Beds24, Z-Credit, iCount ו-shavit-bot נרשמת כאן עם הבקשה והתשובה לדוגמה. שום קריאה לא יוצאת החוצה.'}</p>
      <p class="muted">${Store.remote ? 'מחובר לשרת: הנתונים נשמרים במסד הנתונים (D1).' : 'תצוגה בלי שרת: הנתונים נשמרים בדפדפן הזה בלבד.'}</p></div>
      ${chanBox}
      <div class="opsgrid">
        <section class="ops"><h2>בוקינג (דרך Beds24)</h2>
          <p class="muted">${real ? 'כל שמירה של מחיר, כלל או הזמנה מעדכנת את Beds24 אוטומטית. כפתורי הסימולציה כבויים כש-Beds24 מחובר באמת, כדי שהזמנה מזויפת לא תישלח אליו.' : 'כל שמירה של מחיר, כלל או הזמנה מעדכנת את בוקינג אוטומטית. כאן אפשר לנסות הזמנה שנכנסת מבוקינג.'}</p>
          <div class="btns">${real ? '' : '<button data-ch="new">סימולציה: הזמנה חדשה מבוקינג</button><button data-ch="modify">סימולציה: שינוי הזמנה</button><button data-ch="cancel">סימולציה: ביטול הזמנה</button><button data-ch="overbook">סימולציה: הזמנה על יחידה תפוסה</button>'}<button class="ghost" data-act="fullsync">סנכרון מלא של מחירים וזמינות</button></div>
          ${parked.length ? `<p class="msg err">${parked.length} הזמנות מבוקינג נכנסו על יחידה תפוסה ומחכות בחניה: ${parked.map(b => `<a href="#booking-${b.id}">${U.esc(b.guest.name)} ${U.dm(b.from)}</a>`).join(', ')}</p>` : ''}
          <div id="ch-out"></div></section>
        ${payBox(pay, when)}
        <section class="ops"><h2>תזכורות וואטסאפ לאורחים</h2>
          <p class="muted">${Mock.off ? 'שום תזכורת לא נשלחת לאורחים אוטומטית. כאן רואים למי כדאי לשלוח עכשיו, ואת ההודעה עצמה שולחים ידנית מעמוד ההזמנה.' : 'כאן רואים מה אמור לצאת עכשיו ואפשר לנסות שליחה מדומה.'}</p>
          <div class="btns"><button data-act="remcheck">מה אמור לצאת עכשיו?</button>${Mock.off ? '' : '<button class="ghost" data-act="remrun">שליחת התזכורות עכשיו</button>'}</div>
          <div id="rem-out"></div></section>
        <section class="ops"><h2>גיבוי</h2>
          ${backupHtml(bk)}
          <div class="btns">${Store.remote ? '<a class="btn" href="/api/backup/download" download>הורדת גיבוי למחשב</a>' : '<button data-act="backup-local">הורדת גיבוי למחשב</button>'}</div></section>
      </div>
      <h2 class="sub">יומן קריאות${L.length ? ` <span class="cnt">${L.length}</span>` : ''}</h2>
      <p class="muted">כל קריאה לשירות חיצוני (מדומה או אמיתית) נרשמת כאן. המספר ליד "חיבורים" בתפריט הוא כמה קריאות רשומות ביומן הזה, לא התראות שמחכות לטיפול.</p>
      <div class="toolbar"><button class="ghost" data-act="clear">ניקוי היומן</button>${!Store.remote || Store.demo ? '<button class="danger" data-act="reset">איפוס כל נתוני הדוגמה</button>' : ''}</div>
      ${L.length ? `<ul class="apilog">${L.slice(0, mocksView.all ? L.length : 15).map(c => `<li><details><summary><span class="svc">${U.esc(c.service)}</span><b dir="ltr">${U.esc(c.method)} ${U.esc(c.url.replace(/^https:\/\//, ''))}</b><small>${U.esc(c.at)}</small></summary>
        <div class="io"><div><h3>בקשה</h3><pre dir="ltr">${U.esc(JSON.stringify(c.request, null, 2))}</pre></div><div><h3>תשובה מדומה</h3><pre dir="ltr">${U.esc(JSON.stringify(c.response, null, 2))}</pre></div></div></details></li>`).join('')}</ul>${!mocksView.all && L.length > 15 ? `<div class="btns"><button class="ghost" data-act="logall">הצגת כל ${L.length} הקריאות</button></div>` : ''}`
        : '<p class="empty">עוד אין קריאות. נסו לשמור שינוי מחיר, לגרור הזמנה מבוקינג או לשלוח לינק תשלום.</p>'}`;
  }

  function route() {
    if (blocked) return;
    // Fresh data that arrives a moment later re-draws the screen in place: no jump to the top,
    // and an open booking form is left alone (it would lose what was typed or preset).
    if (Store.remote && !route.busy) { route.busy = true; Store.pull().then(ch => { route.busy = false; if (ch) refresh(); }).catch(() => { route.busy = false; }); }
    render(true);
  }
  function render(nav) {
    const h = (location.hash || '#board').slice(1);
    const [name, ...rest] = h.split('-');
    const id = rest.join('-');
    const key = ['prices', 'board', 'booking', 'pay', 'mocks', 'guests', 'reports', 'wubook', 'agents'].includes(name) ? name : name === 'guest' ? 'guests' : name === 'demopay' || name === 'demodoc' ? 'demo' : 'board';
    document.querySelectorAll('main > section').forEach(s => { s.hidden = s.id !== 'v-' + key; });
    document.querySelectorAll('.tabs a').forEach(a => a.classList.toggle('on', a.getAttribute('href') === '#' + key || (key === 'booking' && a.getAttribute('href') === '#booking-new' && id === 'new')));
    { const m = document.getElementById('tabmore'); if (m) m.classList.toggle('on', !!document.querySelector('.tabx a.on')); }
    const el = document.getElementById('v-' + key);
    if (key === 'prices') { if (!views.prices) { Prices.mount(el); views.prices = 1; } else Prices.render(); }
    if (key === 'board') { if (!views.board) { Board.mount(el); views.board = 1; } else Board.render(); }
    if (key === 'booking') { if (!views.booking) { Booking.mount(el); views.booking = 1; } Booking.open(id || 'new', preset); preset = null; }
    if (key === 'pay') { if (!views.pay) { Pay.mount(el); views.pay = 1; } Pay.open(id); }
    if (key === 'demo') { if (name === 'demopay') IcountUI.payPage(el, id); else IcountUI.docPage(el, id); }
    if (key === 'wubook') { if (!views.wubook) { WubookUI.mount(el); views.wubook = 1; } WubookUI.render(); }
    if (key === 'mocks') mocksView(el);
    if (key === 'agents') { if (!views.agents) { AgentsUI.mount(el); views.agents = 1; } AgentsUI.render(); }
    if (key === 'guests') { if (!views.guests) { Guests.mount(el); views.guests = 1; } name === 'guest' ? Guests.card(el, id) : Guests.list(el); }
    if (key === 'reports') { if (!views.reports) { Reports.mount(el); views.reports = 1; } Reports.render(el); }
    document.getElementById('mockcount').textContent = Store.state.apiLog.length || '';
    if (nav) window.scrollTo(0, 0);
  }

  // The yellow strip tells the truth about Beds24: real or simulated, and whether updates are waiting.
  // The server did not answer when the calendar was opened: say so and let nothing be edited.
  let blocked = false;
  function down(why) {
    document.querySelector('.tabs').hidden = true;
    document.querySelector('.demo').hidden = true;
    document.querySelector('main').innerHTML = `<section class="downbox"><h1>אין חיבור לשרת</h1>
      <p>היומן לא הצליח לקבל את הנתונים מהשרת (${U.esc(String(why))}). כדי שלא תעבדו על נתונים ישנים, המסכים סגורים עד שהחיבור יחזור.</p>
      <p>שום דבר לא נמחק. כדאי לבדוק את האינטרנט ולנסות שוב.</p>
      <p><button class="pri" onclick="location.reload()">לנסות שוב</button></p></section>`;
  }
  let wasUnsaved = false;
  function saveChip() {
    const m = document.getElementById('mode');
    if (!m || !Store.remote || Store.unsaved === wasUnsaved) return;
    wasUnsaved = Store.unsaved;
    m.textContent = wasUnsaved ? 'שינוי אחרון עוד לא נשמר בשרת, מנסה שוב…' : 'מחובר לשרת: הנתונים נשמרים במסד הנתונים';
    m.classList.toggle('bad', wasUnsaved); m.classList.toggle('on', !wasUnsaved);
  }
  function chanChip() {
    const C = Store.channel, real = Store.remote && C.mode !== 'mock';
    const chip = document.getElementById('chan'), text = document.getElementById('demo-text'), tab = document.querySelector('.tabs a[href="#mocks"]');
    if (!chip || chip.dataset.s === `${real}|${C.mode}|${C.pending}|${C.pullError}`) return;
    chip.dataset.s = `${real}|${C.mode}|${C.pending}|${C.pullError}`;
    chip.hidden = !real;
    if (!real) return;
    const bad = C.pending || C.pullError;
    chip.className = 'mode chan ' + (bad ? 'bad' : 'on');
    chip.textContent = C.pending ? `Beds24: ${C.pending} עדכונים מחכים לשליחה` : C.pullError ? 'Beds24: בדיקת ההזמנות נכשלה' : C.mode === 'live' ? 'Beds24 מחובר ומעודכן' : 'Beds24 מחובר (קריאה בלבד)';
    text.textContent = `מחובר ל-Beds24, עדיין לא לבוקינג${C.mode === 'live' ? ': מחירים, סגירות והזמנות נשלחים אליו' : ' בקריאה בלבד'}. סליקה וחשבוניות עדיין מדומות.`;
    if (tab && tab.firstChild && tab.firstChild.nodeType === 3) tab.firstChild.textContent = 'חיבורים ';
    // Real data: the practice screen of WuBook (a simulation, not connected) leaves the menu, and
    // on a phone the long sentence gives way to the two short status chips.
    const wb = document.querySelector('.tabs a[href="#wubook"]');
    if (wb) wb.hidden = Mock.off;
    document.body.classList.toggle('realdata', Mock.off);
  }

  function go(h) { if (location.hash === '#' + h) route(); else location.hash = h; }
  // Re-draw the current screen with fresh data (the booking page keeps its unsaved form).
  function refresh() {
    if (/^#(booking|pay|demopay)-/.test(location.hash)) return;
    // Keep the place: the window and any scrolled table (prices grid, board).
    const keep = [...document.querySelectorAll('main *')].filter(e => e.scrollLeft || e.scrollTop).map(e => [e.id || e.className, e.scrollLeft, e.scrollTop]);
    const y = window.scrollY, x = window.scrollX;
    render(false);
    for (const [key, l, t] of keep) { const e = key && [...document.querySelectorAll('main *')].find(n => (n.id || n.className) === key); if (e) { e.scrollLeft = l; e.scrollTop = t; } }
    window.scrollTo(x, y);
  }
  // Leaving a screen with unsaved work asks first.
  let lastHash = location.hash, skipGuard = false;
  function unsaved() {
    if (/^#booking-/.test(lastHash) && Booking.dirty) return 'יש בהזמנה שינויים שלא נשמרו.';
    if (/^#prices/.test(lastHash) && Prices.pendingCount) return `יש ${Prices.pendingCount} שינויי מחיר שלא נשמרו.`;
    return '';
  }
  function onHash() {
    const to = location.hash;
    if (skipGuard) { skipGuard = false; lastHash = to; if (onHash.silent) { onHash.silent = false; return; } route(); return; }
    const msg = to !== lastHash && unsaved();
    if (msg) {
      // Go back to where we were, without re-drawing, and ask.
      skipGuard = true; onHash.silent = true; location.hash = lastHash;
      dialog('לצאת בלי לשמור?', `<p>${msg} אם תצאו עכשיו, הם יימחקו.</p>`, [{ label: 'יציאה בלי לשמור', cls: 'danger', fn: () => { Booking.discard(); if (Prices.discard) Prices.discard(); skipGuard = true; location.hash = to; return true; } }]);
      return;
    }
    lastHash = to; route();
  }
  function newBooking(o) { preset = o; go('booking-new'); if (location.hash === '#booking-new') { /* handled by route */ } }

  {
    window.addEventListener('hashchange', onHash);
    window.addEventListener('beforeunload', e => { lastHash = location.hash; if (unsaved()) { e.preventDefault(); e.returnValue = ''; } });
    // Label table cells with their column name, for the stacked phone layout.
    new MutationObserver(() => { for (const c of document.querySelectorAll('.stack td:not([data-l])')) { let i = 0, p = c; while ((p = p.previousElementSibling)) i += p.colSpan; c.dataset.l = c.closest('table').rows[0].cells[i]?.textContent || ''; } }).observe(document.body, { childList: true, subtree: true });
    document.addEventListener('click', e => { const i = e.target.closest('.range input'); if (i && i.showPicker) try { i.showPicker(); } catch (err) { /* native picker opens anyway on touch */ } });
    document.getElementById('v-mocks').addEventListener('click', async e => {
      const ch = e.target.closest('[data-ch]');
      if (ch) {
        ch.disabled = true;
        try {
          const r = await Ops.channel(ch.dataset.ch);
          const words = { created: 'נכנסה הזמנה חדשה', updated: 'ההזמנה עודכנה', cancelled: 'ההזמנה בוטלה והיחידה התפנתה', unchanged: 'לא היה שינוי', ignored: 'התעלמנו' };
          U.toast(`${words[r.action] || r.action}${r.overbooked ? ', אבל היחידה תפוסה: ההזמנה בחניה' : ''} (מדומה)`, r.overbooked ? 'err' : 'ok');
          await mocksView(document.getElementById('v-mocks'));
          if (r.bookingId) document.getElementById('ch-out').innerHTML = `<p><a href="#booking-${r.bookingId}">לפתיחת ההזמנה</a> · <a href="#board">ללוח התפוסה</a></p>`;
        } catch (err) { U.toast(err.message, 'err'); ch.disabled = false; }
        return;
      }
      const a = e.target.closest('[data-act]'); if (!a) return;
      const realCh = Store.remote && Store.channel.mode !== 'mock';
      if (a.dataset.act === 'fullsync') {
        a.disabled = true;
        try { const r = await Ops.fullSync(); U.toast(r.pending ? `Beds24 לא קיבל את הסנכרון עכשיו. ${r.pending} עדכונים נשמרו ויישלחו שוב אוטומטית` : `נשלחו ${r.days} ימים×יחידות ל-Beds24${realCh ? '' : ' (מדומה)'}`, r.pending ? 'err' : 'ok'); } catch (err) { U.toast(err.message, 'err'); }
        mocksView(document.getElementById('v-mocks')); return;
      }
      if (a.dataset.act === 'chretry' || a.dataset.act === 'chpull') {
        a.disabled = true;
        try {
          const r = await Store.api('POST', a.dataset.act === 'chretry' ? '/api/channel/retry' : '/api/channel/pull', {});
          if (a.dataset.act === 'chretry') U.toast(r.pending ? 'Beds24 עדיין לא עונה. העדכונים נשמרו וינסו שוב אוטומטית' : 'כל העדכונים נשלחו ל-Beds24', r.pending ? 'err' : 'ok');
          else U.toast(r.changed ? `נמצאו ${r.changed} הזמנות או שינויים שפוספסו, והם נכנסו ליומן` : 'לא פוספס כלום: כל ההזמנות מ-Beds24 כבר ביומן', 'ok');
        } catch (err) { U.toast(err.message, 'err'); }
        mocksView(document.getElementById('v-mocks')); return;
      }
      if (a.dataset.act === 'zctest' || a.dataset.act === 'ictest') {
        a.disabled = true;
        const out = document.getElementById('pay-out');
        try {
          if (a.dataset.act === 'ictest') { await Store.api('POST', '/api/pay/icount/check', {}); U.toast('iCount קיבל את הטוקן. החיבור עובד', 'ok'); }
          else {
            const r = await Store.api('POST', '/api/pay/zcredit/test', {});
            out.innerHTML = `<p class="msg ok">נפתח עמוד תשלום אמיתי של 1 ₪: <a href="${U.esc(r.url)}" target="_blank" rel="noopener">לפתיחת העמוד</a>. אחרי התשלום חזרו לכאן ורעננו. את ה-1 ₪ מבטלים בממשק של Z-Credit.</p>`;
          }
        } catch (err) { U.toast(err.message, 'err'); }
        a.disabled = false; return;
      }
      if (a.dataset.act === 'remcheck' || a.dataset.act === 'remrun') {
        const box = document.getElementById('rem-out');
        try {
          if (a.dataset.act === 'remrun') { const r = await Ops.reminders(true); U.toast(r.sent ? `נשלחו ${r.sent} תזכורות (מדומה)` : 'אין תזכורות לשליחה עכשיו', 'ok'); }
          const r = await Ops.reminders(false);
          box.innerHTML = r.due.length ? `<ul class="rems">${r.due.map(d => `<li><b>${U.esc(d.title)}</b> · <a href="#booking-${d.bookingId}">${U.esc(d.guest)}</a><p class="wa">${U.esc(d.text)}</p></li>`).join('')}</ul>` : '<p class="muted">אין כרגע תזכורות שמחכות לשליחה.</p>';
        } catch (err) { U.toast(err.message, 'err'); }
        return;
      }
      if (a.dataset.act === 'backup-local') {
        const blob = new Blob([JSON.stringify({ kind: 'shavit-calendar-browser-copy', createdAt: new Date().toISOString(), state: Store.state })], { type: 'application/json' });
        const link = Object.assign(document.createElement('a'), { href: URL.createObjectURL(blob), download: `shavit-browser-copy-${U.today()}.json` });
        link.click(); setTimeout(() => URL.revokeObjectURL(link.href), 2000);
        return;
      }
      if (a.dataset.act === 'logall') { mocksView.all = true; route(); return; }
      if (a.dataset.act === 'clear') dialog('ניקוי היומן', '<p>למחוק את כל רשימת הקריאות המדומות? זה לא משנה הזמנות, מחירים או מסמכים.</p>', [{ label: 'ניקוי היומן', cls: 'danger', fn: () => { Store.state.apiLog = []; Store.save(); route(); return true; } }]);
      if (a.dataset.act === 'reset') dialog('איפוס נתוני הדוגמה', '<p>כל ההזמנות, המחירים וההערות יחזרו לנתוני הדוגמה ההתחלתיים.</p>', [{ label: 'איפוס', cls: 'danger', fn: async () => { try { await Store.reset(); } catch (err) { U.toast(err.message, 'err'); return false; } location.hash = 'board'; location.reload(); return true; } }]);
    });
    // An action whose provider is not really connected yet says so, instead of failing silently.
    window.addEventListener('unhandledrejection', e => { if (e.reason && e.reason.notConnected) { U.toast(e.reason.message, 'err'); e.preventDefault(); } });
    // Keep the mock-call counter fresh.
    setInterval(() => { const n = document.getElementById('mockcount'); if (n) n.textContent = Store.state.apiLog.length || ''; chanChip(); saveChip(); }, 1500);
    // Phone menu: "עוד" opens the rest of the screens above the bottom bar; choosing one, or tapping elsewhere, closes it.
    const nav = document.querySelector('.tabs'), more = document.getElementById('tabmore');
    const setMore = on => { nav.classList.toggle('open', on); more.setAttribute('aria-expanded', on); };
    more.addEventListener('click', () => setMore(!nav.classList.contains('open')));
    nav.addEventListener('click', e => { if (e.target.closest('.tabx a')) setMore(false); });
    document.addEventListener('pointerdown', e => { if (nav.classList.contains('open') && !e.target.closest('.tabs')) setMore(false); });
    document.addEventListener('keydown', e => { if (e.key === 'Escape' && nav.classList.contains('open')) { setMore(false); more.focus(); } });
    // On the real site (a server answered here before) nothing is shown until the server's data arrived:
    // no sample data, and no old copy. Only the preview, which has no server, starts right away.
    const known = Store.known;
    if (known) document.body.classList.add('loading'); else route();
    const lo0 = document.getElementById('logout');
    if (lo0) lo0.addEventListener('click', e => { if (Store.unsaved && !confirm('יש שינוי שעוד לא נשמר בשרת. לצאת בכל זאת?')) { e.preventDefault(); return; } Store.forget(); });
    window.addEventListener('beforeunload', e => { if (Store.unsaved) { e.preventDefault(); e.returnValue = ''; } });
    // If our server answers, switch to server mode (D1) and redraw with its data.
    Store.connect().then(on => {
      document.body.classList.remove('loading');
      if (!on && Store.down) { blocked = true; return down(Store.down); }
      if (on && known) route();
      const m = document.getElementById('mode');
      if (on) Tasks.checkPush();
      if (on) { m.textContent = 'מחובר לשרת: הנתונים נשמרים במסד הנתונים'; m.classList.add('on'); const lo = document.getElementById('logout'); if (lo) lo.hidden = false; if (known || /^#booking-new/.test(location.hash)) { /* just drawn, or keep the open new-booking form */ } else render(false); }
      // Pick up bookings that came from Booking.com or payments made through the link.
      if (on) setInterval(() => { if (!document.querySelector('dialog[open]') && document.visibilityState === 'visible') Store.pull().then(ch => { if (ch) refresh(); }).catch(() => {}); }, 60000);
    });
  }

  return { dialog, go, newBooking, refresh, Ops };
})();
