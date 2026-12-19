/* Credit cards and payments screen of one booking (#pay-<id>), modelled on B-On's card page:
   one-time charge, verify & save a card, payment request (instalments, document type, channel),
   guarantee request, saved cards (charge / refund / hold), charges log, open requests, manual payment.
   Everything here is MOCKED: Z-Credit, iCount, WhatsApp, SMS and email only return sample answers. */
const Pay = (() => {
  let root, B = null, PANEL = null;
  /* Practice mode: on a real booking, try every payment action on a copy that lives only on this
     screen. Nothing is saved, nothing goes to Z-Credit, iCount or the guest, and leaving the screen
     (or the exit button) throws the copy away. Documents get practice numbers and can be opened. */
  let PR = null;
  const PX = ShavitProviders.make({ now: U.now, settings: () => Store.state.settings, log: () => {} });
  const M = () => PR ? PX : Mock;
  const DOCS = { invrec: 'חשבונית מס/קבלה', receipt: 'קבלה', invoice: 'חשבונית מס', refund: 'חשבונית זיכוי', none: 'בלי מסמך' };
  const CH = { whatsapp: 'וואטסאפ', sms: 'SMS', email: 'מייל' };
  // How long a payment request link works, and when the guest gets a reminder if they did not pay.
  const EXPIRY = { 1: 'יום אחד', 3: '3 ימים', 7: 'שבוע', arrival: 'עד יום ההגעה', none: 'בלי הגבלה' };
  const REMIND = { 0: 'בלי תזכורת', 1: 'אחרי יום', 2: 'אחרי יומיים', 3: 'אחרי 3 ימים' };
  const stamp = () => new Date().toISOString();
  const expired = r => r.status === 'open' && r.expires && r.expires < stamp();
  const remindDue = r => r.status === 'open' && !expired(r) && r.remindAt && !r.reminded && r.remindAt <= stamp();
  const whenIL = iso => new Date(iso).toLocaleString('he-IL', { timeZone: 'Asia/Jerusalem', day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit' });
  const CREDIT = { 1: 'רגיל', 8: 'תשלומים שווים', 6: 'קרדיט' };
  const KIND = { charge: 'חיוב', hold: 'תפיסת מסגרת (J5)', release: 'שחרור מסגרת', capture: 'חיוב מתוך מסגרת', refund: 'זיכוי', verify: 'אימות ושמירת כרטיס', session: 'עמוד תשלום' };
  // Sample exchange rates for the manual payment form (the real ones would come from the Bank of Israel).
  const RATES = { ILS: 1, USD: 3.65, EUR: 3.95 };
  const SYM = { ILS: '₪', USD: '$', EUR: '€' };

  // Practice says "תרגול", never "מדומה".
  const toast = (m, k) => U.toast(PR ? String(m).replace(/\((מדומה|דמו)\)/g, '(תרגול)') : m, k);
  const opt = (map, cur) => Object.entries(map).map(([k, v]) => `<option value="${k}" ${String(cur) === String(k) ? 'selected' : ''}>${U.esc(v)}</option>`).join('');
  const nums = (n, cur) => Array.from({ length: n }, (_, i) => `<option ${i + 1 === +cur ? 'selected' : ''}>${i + 1}</option>`).join('');
  const val = sel => { const el = root.querySelector(sel); return el ? (el.type === 'checkbox' ? el.checked : el.value) : ''; };
  const first = () => (B.guest.name || '').split(' ')[0];

  function fill() {
    for (const k of ['cards', 'requests', 'charges', 'payments', 'invoices', 'log']) if (!Array.isArray(B[k])) B[k] = [];
  }
  // An amount above what is left to pay needs a second, deliberate press.
  let overOk = null;
  function overCheck(b, amt, box) {
    const bal = Math.max(0, Store.totals(b).balance);
    if (amt <= bal) { if (box) box.innerHTML = ''; return true; }
    const k = b.id + '|' + amt;
    if (overOk === k) { overOk = null; if (box) box.innerHTML = ''; return true; }
    overOk = k;
    const t = `<b>שימו לב:</b> ${U.money(amt)} זה יותר מהיתרה בהזמנה (${U.money(bal)}). לא נרשם כלום. אם זה בכוונה, לחצו שוב על הכפתור.`;
    if (box) { box.innerHTML = `<p class="msg err">${t}</p>`; box.scrollIntoView({ block: 'nearest' }); } else toast(t.replace(/<[^>]+>/g, ''), 'err');
    return false;
  }
  // A saved card is charged only after a second press that names the amount and the card
  // (above the balance, the over-balance warning is that second press).
  let sureOk = null;
  function sureCharge(b, amt, last4, box) {
    if (amt > Math.max(0, Store.totals(b).balance)) return overCheck(b, amt, box);
    const k = b.id + '|' + amt + '|' + last4;
    if (sureOk === k) { sureOk = null; if (box) box.innerHTML = ''; return true; }
    sureOk = k;
    const t = `לחייב <b>${U.money(amt)}</b> בכרטיס •••• ${U.esc(last4)}? לאישור לחצו שוב על הכפתור.`;
    if (box) { box.innerHTML = `<p class="msg warn">${t}</p>`; box.scrollIntoView({ block: 'nearest' }); } else toast(t.replace(/<[^>]+>/g, ''), 'err');
    return false;
  }
  // A charge with no answer may have gone through: no new charge until it is checked.
  const unknownCharge = b => (b.charges || []).find(c => c.unknown);
  function blockUnknown(b, box) {
    const u = unknownCharge(b); if (!u) return false;
    const t = `יש חיוב של ${U.money(u.amount)} מ-${U.esc(u.at)} שלא ידוע אם עבר. קודם לוחצים ״בדיקה מול חברת הסליקה״ ביומן החיובים, כדי לא לחייב פעמיים.`;
    if (box) box.innerHTML = `<p class="msg err">${t}</p>`; else toast(t, 'err');
    return true;
  }
  // Every dialog of this screen says plainly when it is practice.
  const dialog = (title, body, btns) => App.dialog(PR ? `${title} · תרגול` : title, (PR ? '<p class="practice-tag">מצב תרגול: שום דבר לא נשמר ולא נשלח</p>' : '') + body, btns);
  const confirmDlg = (title, text, label, fn) => dialog(title, `<p>${text}</p>`, [{ label, cls: 'danger', fn: async () => { await fn(); return true; } }]);
  // Quick amounts: the deposit (greyed when the booking has none or it is paid), half and all of the balance.
  function quick(b, target) {
    const t = Store.totals(b), bal = Math.max(0, t.balance), out = [];
    const pct = +b.depositPct || 0, dep = Math.min(t.depositDue, bal), name = +b.depositFixed > 0 ? `מקדמה ${U.money(+b.depositFixed)}` : `מקדמה ${pct}%`;
    out.push(t.deposit <= 0 ? [0, 'מקדמה · לא הוגדרה מקדמה', true] : dep > 0 ? [dep, `${name} (${U.money(dep)})`] : [0, `${name} · כבר שולמה`, true]);
    if (bal > 1) out.push([Math.round(bal / 2), `חצי מהיתרה (${U.money(Math.round(bal / 2))})`]);
    if (bal > 0) out.push([bal, `כל היתרה (${U.money(bal)})`]);
    return out.length ? `<div class="btns quick"><span class="muted">סכום מהיר:</span><button type="button" class="sm ghost" data-x="depset" title="הגדרת מקדמה להזמנה">⚙ מקדמה</button>${out.map(([v, l, off]) => off ? `<button type="button" class="sm" disabled title="${l}">${l}</button>` : `<button type="button" class="sm" data-amt="${v}" data-to="${target}">${l}</button>`).join('')}</div>` : '';
  }
  // The request form's top line, matching the expiry chosen below it.
  const expText = k => `שולחים לאורח לינק. כל פתיחה יוצרת עמוד תשלום חדש${k === 'none' ? ', והלינק לא פג.' : `, והלינק עובד ${k === 'arrival' ? 'עד יום ההגעה' : `${EXPIRY[k]} מהשליחה`}. אחר כך הוא נסגר.`}`;
  // After a payment: how much is left, said plainly.
  function leftText(b) {
    const t = Store.totals(b);
    if (t.balance < 0) return `שימו לב: שולם ${U.money(-t.balance)} יותר מסכום ההזמנה. צריך להחזיר לאורח או לתקן`;
    if (t.balance === 0) return 'ההזמנה שולמה במלואה';
    return `נשאר לשלם ${U.money(t.balance)}${t.depositDue > 0 ? ` (מתוכם ${U.money(t.depositDue)} עוד חסרים למקדמה)` : ''}`;
  }
  // Scheduled charges of the balance stop once the booking is paid (by link, cash or anything else).
  function closeScheduled(b) {
    if (Store.totals(b).balance > 0) return '';
    const open = (b.scheduled || []).filter(v => v.status === 'open'); if (!open.length) return '';
    for (const v of open) { v.status = 'cancelled'; v.closedNote = 'בוטל אוטומטית: ההזמנה שולמה'; }
    return ` · ${open.length === 1 ? 'החיוב המתוזמן בוטל' : open.length + ' חיובים מתוזמנים בוטלו'} אוטומטית, כי ההזמנה שולמה`;
  }
  function persist(text) {
    const auto = closeScheduled(B); if (auto) text = (text || 'עדכון') + auto;
    if (PR) {
      const paid = /^(חיוב|נרשם תשלום|האורח שילם|התקבל תשלום|חויבו|בוצע החיוב|זיכוי|הוחזרו|בוטל רישום)/.test(text || '');
      if (text) B.log.push({ at: U.now(), text: text.replace(/\((מדומה|דמו)\)/g, '(תרגול)') });
      render();
      if (paid) setTimeout(() => toast(`${text.replace(/\s*\((מדומה|דמו|תרגול)\)/g, '')}. ${leftText(B)}`, 'ok'), 50);
      return;
    }
    if (text) B.log.push({ at: U.now(), text });
    Store.keep(B); Store.save();
    render();
  }
  // Card money that went through the terminal (ref ZC-), and the same figure counted from the charges log.
  const r2 = n => Math.round(n * 100) / 100;
  const ccPaid = b => r2((b.payments || []).filter(p => /^ZC-/.test(p.ref || '')).reduce((t, p) => t + p.amount, 0));
  const logNet = b => r2((b.charges || []).filter(c => c.ok !== false).reduce((t, c) => t + (c.kind === 'charge' || c.kind === 'capture' ? +c.amount || 0 : c.kind === 'refund' ? -(+c.amount || 0) : 0), 0));
  function chargeLog(kind, amount, card, ref, extra = {}) {
    B.charges.push(Object.assign({ id: U.uid('ch'), at: U.now(), kind, amount, last4: card ? card.last4 : '', ref: ref || '', ok: true }, extra));
  }

  function open(id) {
    if (PR && B && B.id === id) { render(); return; } // a refresh of the screen keeps the practice copy
    PR = null;
    B = Store.get(id); PANEL = window.PayPanel || null; window.PayPanel = null;
    if (!B) { toast('ההזמנה לא נמצאה', 'err'); App.go('board'); return; }
    fill();
    if (PANEL === 'practice') { PANEL = null; if (Mock.off) return act('practice-on'); }
    render();
  }

  // How much of a payment can still be returned or cancelled.
  const refundable = (b, p) => p.amount > 0 && p.id ? p.amount + b.payments.filter(x => x.of === p.id).reduce((t, x) => t + x.amount, 0) : p.amount > 0 ? p.amount : 0;
  function reqTable(list, isOpen) {
    const st = r => expired(r) ? ['st-cancelled', 'פג תוקף'] : r.status === 'open' ? ['st-pending', 'פתוחה'] : r.status === 'paid' ? ['st-checkedin', r.kind === 'guarantee' ? 'הכרטיס נשמר' : 'שולמה'] : ['st-cancelled', 'בוטלה'];
    return `<div class="scroll"><table class="ptab stack"><thead><tr><th>נשלחה</th><th>סוג</th><th>סכום</th><th>אל</th><th>סטטוס</th><th></th></tr></thead><tbody>
      ${list.map(r => { const [c, t] = st(r); return `<tr><td>${U.esc(r.at)}</td><td>${r.kind === 'guarantee' ? 'אשראי לביטחון' : `תשלום${r.maxPayments > 1 ? `, עד ${r.maxPayments} תשלומים` : ''} · ${DOCS[r.doctype] || ''}`}</td><td>${r.kind === 'guarantee' ? '' : U.money(r.amount)}</td><td><bdi dir="ltr">${U.esc(r.to)}</bdi> · ${CH[r.channel] || ''}</td>
        <td><span class="stp ${c}">${t}</span>${isOpen && r.expires ? `<small class="muted">בתוקף עד ${whenIL(r.expires)}</small>` : ''}${isOpen && r.remindAt ? `<small class="muted">${r.reminded ? 'נשלחה תזכורת' : remindDue(r) ? '<b class="bad">הגיע זמן תזכורת</b>' : `תזכורת ב-${whenIL(r.remindAt)}`}</small>` : ''}${r.termsAt ? '<small class="muted">אישר את התקנון</small>' : ''}</td>
        <td class="btns">${isOpen ? `<button class="sm pri" data-req="done" data-id="${r.id}">${demoMode() ? (PR ? 'תרגול' : 'דמו') + ': לפתוח את מה שהאורח רואה' : `סימולציה: ${r.kind === 'guarantee' ? 'האורח הזין כרטיס' : 'האורח שילם'}`}</button><button class="sm" data-req="resend" data-id="${r.id}">${remindDue(r) ? 'שליחת תזכורת' : 'שליחה שוב'}</button><button class="sm ghost" data-req="cancel" data-id="${r.id}">ביטול</button>` : ''}</td></tr>`; }).join('')}
    </tbody></table></div>`;
  }
  // Reminders that came due: sent by themselves in practice and demo (nothing really goes out).
  // With real data nothing is sent automatically yet: the table says "הגיע זמן תזכורת" with a button.
  let remTimer = null;
  function autoRemind() {
    clearTimeout(remTimer);
    if (!B || !demoMode()) return;
    const due = B.requests.filter(remindDue);
    if (due.length) {
      (async () => { for (const r of due) { r.reminded = 1; await reqAct('resend', r.id, true); } })();
      return;
    }
    const next = B.requests.filter(r => r.status === 'open' && r.remindAt && !r.reminded).map(r => Date.parse(r.remindAt) - Date.now()).filter(x => x > 0).sort((x, y) => x - y)[0];
    if (next && next < 36e5) remTimer = setTimeout(() => { if (root.isConnected && location.hash === '#pay-' + B.id) render(); }, next + 500);
  }

  function render() {
    const b = B, t = Store.totals(b), cs = Store.cards(b);
    const due = t.depositDue > 0 ? t.depositDue : Math.max(0, t.balance);
    const openReq = b.requests.filter(r => r.status === 'open' && !expired(r)).reverse();
    const closedReq = b.requests.filter(r => r.status !== 'open' || expired(r)).reverse();
    const pk = (k, label) => `<button data-panel="${k}" class="${PANEL === k ? 'on' : ''}" aria-pressed="${PANEL === k}">${label}</button>`;
    const P = {
      charge: `<section class="card"><h2>חיוב חד פעמי</h2>
          <div class="fgrid">
            <label>סכום (₪)<input type="number" id="c-amt" value="${NEXT != null && PANEL === 'charge' ? NEXT : due}" min="1" inputmode="numeric"></label>
            <label>מספר תשלומים<select id="c-n">${nums(12, 1)}</select></label>
            <label>סוג עסקה<select id="c-type">${opt(CREDIT, 1)}</select></label>
            <label class="wide">כרטיס<select id="c-card">${cs.map(c => `<option value="${c.id}">•••• ${U.esc(c.last4)} ${U.esc(c.holder || '')}</option>`).join('')}<option value="new">כרטיס חדש</option></select></label>
          </div>
          ${quick(b, 'c-amt')}
          ${demoMode() ? `<label class="chk" id="c-savel" ${cs.length ? 'hidden' : ''}><input type="checkbox" id="c-save" checked><span>לשמור את הכרטיס החדש, כדי לחייב בו את היתרה אחר כך</span></label>` : ''}
          <div class="btns"><button class="pri" data-x="charge">חיוב</button></div>
          <div id="c-out"></div>
        </section>`,
      verify: `<section class="card"><h2>אימות ושמירת אשראי</h2>
          <p class="muted">בודק שהכרטיס תקין ושומר טוקן לחיוב מאוחר יותר, בלי לחייב.</p>
          <div class="fgrid">
            <label>שם בעל הכרטיס<input id="v-name" value="${U.esc(b.guest.name)}"></label>
            <label>ת״ז בעל הכרטיס<input id="v-id" value="${U.esc(b.guest.idNo || '')}" inputmode="numeric"></label>
          </div>
          <div class="btns"><button data-x="verify">פתיחת עמוד מאובטח להזנת הכרטיס</button></div>
          <div id="v-out"></div>
        </section>`,
      request: `<section class="card"><h2>בקשה לביצוע תשלום</h2>
          <p class="muted" id="r-exptext">${expText(b.kind === 'stay' && b.from > U.today() ? 'arrival' : '3')}</p>
          <div class="fgrid">
            <label>שם<input id="r-name" value="${U.esc(b.guest.name)}"></label>
            <label>טלפון<input id="r-phone" dir="ltr" value="${U.esc(b.guest.phone)}"></label>
            <label>אימייל<input id="r-email" dir="ltr" value="${U.esc(b.guest.email || '')}"></label>
            <label>סכום (₪)<input type="number" id="r-amt" value="${NEXT != null && PANEL === 'request' ? NEXT : due}" inputmode="numeric"></label>
            <label>עד כמה תשלומים<select id="r-n">${nums(12, 1)}</select></label>
            <label>סוג התשלומים<select id="r-type">${opt({ 8: 'תשלומים שווים', 6: 'קרדיט' }, 8)}</select></label>
            <label>מסמך שיופק אוטומטית<select id="r-doc">${opt({ invrec: DOCS.invrec, receipt: DOCS.receipt }, 'invrec')}</select></label>
            <label>המסמך על שם<input id="r-to" value="${U.esc(b.guest.name)}"></label>
            <label>ת״ז / ח״פ למסמך<input id="r-idno" value="${U.esc(b.guest.idNo || '')}"></label>
            <label class="full">תיאור<input id="r-desc" value="${b.kind === 'stay' ? `לינה בצימרים שביט ${U.dm(b.from)} עד ${U.dm(b.to)}` : 'הזמנה בצימרים שביט'}"></label>
            <label>שליחה ב<select id="r-ch">${opt(CH, b.guest.phone ? 'whatsapp' : 'email')}</select></label>
            <label>הלינק בתוקף<select id="r-exp">${opt(EXPIRY, b.kind === 'stay' && b.from > U.today() ? 'arrival' : '3')}</select></label>
            <label>תזכורת אם לא שילם<select id="r-rem">${opt(PR ? Object.assign({ m1: 'אחרי דקה (לתרגול)' }, REMIND) : REMIND, PR ? 'm1' : '1')}</select></label>
          </div>
          ${quick(b, 'r-amt')}
          <div id="r-out"></div>
          <div class="btns"><button class="pri" data-x="request">שליחת בקשת התשלום</button></div>
        </section>`,
      guarantee: `<section class="card"><h2>בקשה לפרטי אשראי לביטחון</h2>
          <p class="muted">האורח מזין כרטיס בעמוד המאובטח. נשמר טוקן (J5), בלי חיוב.</p>
          <div class="fgrid">
            <label>שם<input id="g-name" value="${U.esc(b.guest.name)}"></label>
            <label>טלפון<input id="g-phone" dir="ltr" value="${U.esc(b.guest.phone)}"></label>
            <label>אימייל<input id="g-email" dir="ltr" value="${U.esc(b.guest.email || '')}"></label>
            <label>שליחה ב<select id="g-ch">${opt(CH, b.guest.phone ? 'whatsapp' : 'email')}</select></label>
            <label>הלינק בתוקף<select id="g-exp">${opt(EXPIRY, b.kind === 'stay' && b.from > U.today() ? 'arrival' : '3')}</select></label>
            <label>תזכורת אם לא מילא<select id="g-rem">${opt(PR ? Object.assign({ m1: 'אחרי דקה (לתרגול)' }, REMIND) : REMIND, PR ? 'm1' : '1')}</select></label>
          </div>
          <div class="btns"><button data-x="guarantee">שליחת הבקשה</button></div>
          ${b.card ? `<p class="msg ok">יש כרטיס ביטחון: •••• ${U.esc(b.card.last4)}</p>` : ''}
        </section>`
    };
    root.innerHTML = `
      ${PR ? `<div class="practice"><b>מצב תרגול.</b> כל מה שתעשו כאן הוא רק לניסיון: שום דבר לא נשמר בהזמנה, לא נשלח לחברת האשראי, ל-iCount או לאורח. היציאה מהמסך מוחקת את התרגול.
        <span class="btns">${b.kind === 'stay' ? '<button class="ghost" data-x="pcheckout">צ׳ק אאוט (תרגול)</button>' : ''}<button data-x="practice-off">יציאה מהתרגול</button></span></div>` : ''}
      <div class="ph"><a href="#booking-${b.id}" class="back">→ לדף ההזמנה</a><h1>כרטיסי אשראי ותשלומים</h1>
        <p><b>${U.esc(b.guest.name)}</b> · ${b.unit ? 'יחידה ' + b.unit + ' · ' : ''}${U.dayLabel(b.from)} עד ${U.dayLabel(b.to)} · ${PR ? '' : `מסוף ${Store.state.settings.payProvider === 'icount' ? 'iCount' : 'Z-Credit'} · `}<span class="muted">${PR ? 'תרגול: שום דבר לא נשמר ולא נשלח' : Mock.off ? '' : 'הכל מדומה, שום חיוב לא יוצא'}</span>
        </p>${!PR && Mock.off ? '<button class="practice-btn" data-x="practice-on">🧪 מצב תרגול: לנסות תשלומים בלי לשמור ובלי לשלוח</button>' : ''}</div>
      <div class="kpis paykpi">
        <div><small>סה״כ להזמנה</small><b>${U.money(t.total)}</b></div>
        <div><small>שולם</small><b class="ok">${U.money(t.paid)}</b>${ccPaid(b) ? `<small>מתוכם באשראי ${U.money(ccPaid(b))}</small>` : ''}</div>
        <div class="kbal"><small>${t.balance < 0 ? 'תשלום יתר' : 'יתרה'}</small><b class="${t.balance !== 0 ? 'bad' : 'ok'}">${U.money(Math.abs(t.balance))}</b>${t.balance < 0 ? '<small class="bad">צריך להחזיר לאורח</small>' : ''}${b.balanceOnArrival && t.balance > 0 ? '<small>תשולם בהגעה</small>' : ''}</div>
        <div><small>${t.depositDue > 0 ? 'חסרה מקדמה' : 'מקדמה'}</small><b class="${t.depositDue > 0 ? 'bad' : ''}">${U.money(t.depositDue > 0 ? t.depositDue : t.deposit)}</b></div>
        ${openHolds(b).length ? `<div><small>מסגרת תפוסה</small><b>${U.money(openHolds(b).reduce((x, h) => x + h.amount, 0))}</b><small>לא חויבה</small></div>` : ''}
        ${openReq.length ? `<div><small>בקשות פתוחות</small><b>${openReq.length}</b></div>` : ''}
      </div>

      <div class="btns addline"><button class="sm" data-x="addline">+ הוספת חיוב להזמנה (נזק, ארוחה, יציאה מאוחרת)</button>${b.kind === 'stay' && !['cancelled', 'checkedout'].includes(b.status) ? '<button class="sm" data-x="policy">ביטול מאוחר / אי הגעה: חיוב לפי התקנון</button>' : ''}${(b.addons || []).some(a => a.addonId === 'custom') ? `<span class="muted">${b.addons.filter(a => a.addonId === 'custom').map(a => `${U.esc(a.name)} ${U.money(a.price * (a.qty || 1))}`).join(' · ')}</span>` : ''}</div>
      <section class="card paypick">
        <p class="pq">אני רוצה לבצע:</p>
        <div class="pbig">${pk('charge', 'חיוב חד פעמי')}${pk('verify', 'אימות ושמירת אשראי')}</div>
        <p class="por">או</p>
        <p class="pq">אני רוצה לשלוח בקשה:</p>
        <div class="pbig">${pk('request', 'בקשה לביצוע תשלום')}${pk('guarantee', 'בקשה לפרטי אשראי לביטחון')}</div>
        <p class="por">או</p>
        <div class="pbig one"><button data-x="manual">רישום תשלום ידני (מזומן, העברה, ביט)</button></div>
      </section>
      ${PANEL ? `<div class="paypanel" id="paypanel">${P[PANEL]}</div>` : ''}

      <section class="card"><h2>כרטיסים שמורים</h2>
        ${PR ? '<div class="btns"><button class="sm" data-x="samplecard">הוספת כרטיס דוגמה שמור</button></div>' : ''}
        ${cs.length ? `<div class="scroll"><table class="ptab stack"><thead><tr><th>כרטיס</th><th>בעל הכרטיס</th><th>תוקף</th><th>נשמר</th><th>פעולות</th></tr></thead><tbody>
          ${cs.map(c => `<tr><td>${U.esc(c.brand || '')} •••• ${U.esc(c.last4)}${c.guarantee ? ' <small>(ביטחון)</small>' : ''}</td><td>${U.esc(c.holder || b.guest.name)}${c.idNo ? ` <small>ת״ז •••${U.esc(String(c.idNo).slice(-3))}</small>` : ''}</td><td dir="ltr">${U.esc(String(c.exp || '').replace(/^(\d\d)(\d\d)$/, '$1/$2'))}</td><td>${U.esc(c.at || '')}</td>
            <td class="btns"><button class="sm" data-card="charge" data-id="${c.id}">חיוב</button><button class="sm" data-card="hold" data-id="${c.id}">תפיסת מסגרת</button><button class="sm ghost" data-card="refund" data-id="${c.id}">זיכוי</button>${c.guarantee ? '' : `<button class="sm ghost" data-card="del" data-id="${c.id}">מחיקה</button>`}</td></tr>${openHolds(b).filter(h => h.last4 === c.last4).map(h => `<tr class="holdtr"><td colspan="5"><div class="holdrow"><span class="tag pend">מסגרת תפוסה ${U.money(h.amount)} בכרטיס •••• ${U.esc(c.last4)}</span> <small class="${holdStale(h) ? 'bad' : 'muted'}">נתפסה ${U.dm(holdDay(h))} · ${holdStale(h) ? 'כנראה כבר פגה' : `בתוקף בערך עד ${U.dm(holdUntil(h))}`}</small><span class="btns"><button class="sm" data-hold="capture" data-id="${h.id}">חיוב מהמסגרת</button><button class="sm ghost" data-hold="release" data-id="${h.id}">שחרור</button></span></div></td></tr>`).join('')}`).join('')}
        </tbody></table></div>` : '<p class="muted">אין כרטיסים שמורים. אפשר לשמור כרטיס ב״אימות ושמירת אשראי״ או לבקש מהאורח כרטיס לביטחון.</p>'}
      </section>

      <section class="card"><h2>בקשות פתוחות${openReq.length ? ` <span class="cnt">${openReq.length}</span>` : ''}</h2>
        ${openReq.length ? reqTable(openReq, true) : '<p class="muted">אין בקשות פתוחות.</p>'}
        ${closedReq.length ? `<details class="closedreq"><summary>בקשות שנסגרו (${closedReq.length}): שולמו, בוטלו או פגו</summary>${reqTable(closedReq, false)}</details>` : ''}
      </section>

      <section class="card"><h2>תשלומים ומסמכים</h2>
        ${(() => { const cm = ShavitCore.commissionOf(b, Store.state.settings, t.total); return cm ? `<div class="netbox"><b>הזמנה מבוקינג.</b> האורח משלם <b>${U.money(cm.gross)}</b> (ברוטו, וזה הסכום בחשבונית לאורח). עמלת בוקינג: <b>${U.money(cm.fee)}</b>${cm.known ? '' : ` <small class="muted">(משוערת, ${cm.pct}%)</small>`} <button class="sm ghost" data-x="feeset">${cm.known ? 'עריכה' : 'הקלדת העמלה האמיתית'}</button>. נשאר לך: <b>${U.money(cm.net)}</b> (נטו). <small class="muted">על העמלה בוקינג שולחת לך חשבונית משלה, היא לא נכנסת לחשבונית של האורח.</small></div>` : ''; })()}
        ${(() => { const miss = (b.invoices || []).filter(allocMissing); return miss.length ? `<div class="msg err"><b>חסר מספר הקצאה</b> ב${miss.map(v => `${U.esc(DOCS[v.doctype])} ${U.esc(v.docnum)}`).join(', ')}. ${ALLOC_WHY}</div>` : ''; })()}
        ${demoMode() ? '<div class="btns"><button class="sm" data-x="mandoc">הפקת מסמך…</button></div>' : ''}
        ${(() => { const pl = pendingIdx(b); return pl.length ? `<div class="pendbar"><span><b>${pl.length}</b> תשלומים (${U.money(pl.reduce((x, i) => x + net(b, i), 0))}) מחכים לחשבונית</span><button class="pri" data-x="docall">הפק חשבונית אחת על כל הממתינים</button></div>` : ''; })()}
        ${b.payments.length ? `<div class="scroll"><table class="ptab stack"><thead><tr><th>תאריך</th><th>סכום</th><th>אמצעי</th><th>אסמכתא</th><th>מסמך</th><th></th></tr></thead><tbody>
          ${b.payments.map((p, i) => { const inv = docOf(b, i), orig = p.of && b.payments.find(x => x.id === p.of), left = refundable(b, p); return `<tr><td>${U.esc(p.at)}</td><td class="${p.amount < 0 ? 'bad' : ''}">${U.money(p.amount)}${p.currency && p.currency !== 'ILS' ? ` <small>(${SYM[p.currency]}${p.orig} × ${p.rate})</small>` : ''}${p.payments > 1 ? ` <small>${p.payments} תשלומים</small>` : ''}${p.amount > 0 && left < p.amount ? ` <small class="bad">${left <= 0 ? 'הוחזר במלואו' : `הוחזרו ${U.money(p.amount - left)} מתוך ${U.money(p.amount)}`}</small>` : ''}</td><td>${U.esc(p.method)}${orig ? ` <small>על התשלום מ-${U.esc(orig.at)}</small>` : ''}${p.note ? `<small class="muted">${U.esc(p.note)}</small>` : ''}</td><td dir="ltr">${U.esc(p.ref || '')}</td>
            <td>${rcptOf(b, i) ? `<button class="sm ghost" data-x="pdoc" data-id="${rcptOf(b, i).id}">${DOCS.receipt} ${U.esc(rcptOf(b, i).docnum)}</button> ` : ''}${inv && swappedOf(b, inv) ? `<small>${U.esc(DOCS[swappedOf(b, inv).doctype])} ${U.esc(swappedOf(b, inv).docnum)} בוטלה, הוחלפה ב${U.esc(DOCS[inv.doctype])} ${U.esc(inv.docnum)}</small> ` : ''}${inv ? (inv.practice ? `<button class="sm" data-x="pdoc" data-id="${inv.id}">${U.esc(DOCS[inv.doctype] || DOCS.invrec)} ${U.esc(inv.docnum)}</button>` : `${U.esc(DOCS[inv.doctype] || DOCS.invrec)} ${U.esc(inv.docnum)}`) : p.docPending && p.amount > 0 ? `<span class="tag pend">ממתין לחשבונית</span> <button class="sm" data-x="docone" data-i="${i}">הפקה</button>` : ''}</td>
            <td class="btns">${p.docPending && !inv && p.amount > 0 && !isTerminal(p) ? `<button class="sm" data-x="pedit" data-i="${i}">עריכה</button><button class="sm ghost" data-x="pdel" data-i="${i}">מחיקה</button>` : p.amount > 0 && left > 0 ? `<button class="sm ghost" data-x="refund" data-i="${i}">${isTerminal(p) ? 'ביטול עסקה / זיכוי' : 'ביטול / החזר'}</button>${inv && inv.doctype !== 'refund' && demoMode() ? `<button class="sm ghost" data-x="swap" data-i="${i}">החלפת חשבונית (הכסף נשאר)</button>` : ''}` : p.amount > 0 && left <= 0 ? '<small class="muted">הוחזר / בוטל</small>' : ''}</td></tr>`; }).join('')}
        </tbody></table></div>` : '<p class="muted">עוד לא נרשמו תשלומים.</p>'}
        ${b.invoices.filter(v => v.practice || !Mock.off).length ? `<div class="docsum"><b>מסמכי ההזמנה:</b> ${b.invoices.map(v => `${v.practice ? `<button class="sm" data-x="pdoc" data-id="${v.id}">` : '<span>'}${U.esc(DOCS[v.doctype] || DOCS.invrec)} ${U.esc(v.docnum)} · ${U.money((v.doctype === 'refund' ? -1 : 1) * (v.amount || 0))}${v.cancelledBy ? ' (בוטלה)' : v.cancels ? ' (ביטול)' : ''}${v.alloc ? ` · הקצאה <bdi dir="ltr">${U.esc(v.alloc)}</bdi>` : allocMissing(v) ? ' · <b class="bad">חסר מספר הקצאה</b>' : ''}${v.practice ? '</button>' : '</span>'}`).join(' ')}
          <span class="muted">שולם עד כה ${U.money(t.paid)} · ${t.balance < 0 ? `<b class="bad">תשלום יתר ${U.money(-t.balance)}</b>` : `נותר ${U.money(t.balance)}`}</span></div>` : ''}
      </section>

      ${(b.scheduled || []).some(v => v.status === 'open') ? `<section class="card"><h2>חיובים מתוזמנים</h2><div class="scroll"><table class="ptab stack"><thead><tr><th>תאריך</th><th>סכום</th><th>כרטיס</th><th></th></tr></thead><tbody>
        ${b.scheduled.filter(v => v.status === 'open').map(v => `<tr><td>${U.dayLabel(v.date)}${v.date <= U.today() ? ' <b class="bad">הגיע הזמן</b>' : ''}</td><td>${U.money(v.amount)}</td><td>•••• ${U.esc(v.last4)}</td><td class="btns"><button class="sm pri" data-x="schrun" data-id="${v.id}">לבצע עכשיו</button><button class="sm ghost" data-x="schdel" data-id="${v.id}">ביטול</button></td></tr>`).join('')}
        </tbody></table></div></section>` : ''}
      <section class="card"><h2>יומן חיובים</h2>
        ${b.charges.length ? `<div class="scroll"><table class="ptab stack"><thead><tr><th>מתי</th><th>פעולה</th><th>סכום</th><th>כרטיס</th><th>אסמכתא</th><th></th></tr></thead><tbody>
          ${b.charges.slice().reverse().map(c => `<tr><td>${U.esc(c.at)}</td><td>${KIND[c.kind] || c.kind}${c.payments > 1 ? ` · ${c.payments} תשלומים` : ''}${c.probe ? ` · <small>הכרטיס חי: מסגרת ${U.money(c.probe)} נתפסה ושוחררה</small>` : ''}${c.unknown ? ` · <b class="warnc">לא ידוע אם עבר: לבדוק</b> <button class="sm" data-x="chkunk" data-id="${c.id}">בדיקה מול חברת הסליקה</button>` : c.ok === false ? ` · <b class="bad">נכשל: ${U.esc(c.reason || '')}</b>` : ''}</td><td>${c.amount ? U.money(c.amount) : ''}</td><td>${c.last4 ? '•••• ' + U.esc(c.last4) : ''}</td><td dir="ltr">${U.esc(c.ref)}</td>
            <td>${c.kind === 'hold' && !c.closed ? `<button class="sm" data-hold="capture" data-id="${c.id}">חיוב מהמסגרת</button><button class="sm ghost" data-hold="release" data-id="${c.id}">שחרור</button>` : c.closed ? `<small>${U.esc(c.closed)}</small>` : ''}</td></tr>`).join('')}
        </tbody></table></div>${(() => { const n = logNet(b), c = ccPaid(b); return `<p class="logsum ${n === c ? 'ok' : 'bad'}">סה״כ ביומן (חיובים פחות זיכויים): <b>${U.money(n)}</b> · שולם באשראי בהזמנה: <b>${U.money(c)}</b>${n === c ? ' ✓ תואם' : ' ✗ לא תואם'}</p>`; })()}` : '<p class="muted">עוד אין פעולות אשראי בהזמנה הזאת.</p>'}
      </section>

      ${PR ? '' : IcountUI.section(b)}`;
    NEXT = null;
    document.body.classList.toggle('practicing', !!PR);
    autoRemind();
  }

  /* ---- actions ---- */
  async function makeDoc(i, doctype, o = {}) {
    if (doctype === 'none' || (Mock.off && !PR)) return null; // no demo documents on real bookings
    const p = B.payments[i];
    if (PR) {
      const amount = Math.abs(p.amount), docnum = 'תרגול-' + (++PR.docs);
      const inv = { id: U.uid('i'), pay: i, doctype: p.amount < 0 ? 'refund' : doctype, docnum, url: '', practice: true, amount, method: p.method, last4: p.last4 || '', payments: p.payments || 1, at: U.now(), refDoc: o.refDoc || '',
        toName: o.toName || B.guest.name || '', idNo: o.idNo || B.guest.idNo || '', description: o.description || (B.kind === 'stay' ? `לינה בצימרים שביט ${U.dm(B.from)} עד ${U.dm(B.to)}${B.unit ? ` · יחידה ${B.unit}` : ''}` : 'הזמנה בצימרים שביט') };
      inv.alloc = practiceAlloc(inv);
      B.invoices.push(inv);
      B.log.push({ at: U.now(), text: `"נשלח" ל-iCount והתקבלה ${DOCS[doctype]} ${docnum} (תרגול)` });
      return inv;
    }
    const r = await M().icount.createDoc(B, Math.abs(p.amount), p.method, Object.assign({ doctype }, o));
    const inv = { id: U.uid('i'), pay: i, doctype, docnum: r.docnum, url: r.doc_url, amount: Math.abs(p.amount), idNo: o.idNo || B.guest.idNo || '', alloc: r.allocation || r.allocation_number || r.invoice_reference_number || '' };
    B.invoices.push(inv);
    B.log.push({ at: U.now(), text: `הופקה ${DOCS[doctype]} ${r.docnum} ב-iCount (מדומה)` });
    return inv;
  }
  /* Recording a payment and issuing its document are two steps. A payment recorded by the manager
     waits (docPending) until "הפק חשבונית" is pressed, alone or together with other waiting payments.
     One document can hold every payment method, but only one credit-card charge (iCount's document
     has one card slot), so a second card waits for a document of its own. Documents are made only in
     practice and demo; with real data nothing waits, as before, until iCount is really connected. */
  // A charge that went through the card terminal (Z-Credit): it can only be cancelled by a refund to the card.
  const isTerminal = p => p && p.amount > 0 && /^ZC-/.test(p.ref || '') && /אשראי/.test(p.method);
  const docOf = (b, i) => (b.invoices || []).find(x => !x.cancelledBy && !isRcpt(x) && (x.pay === i || (x.pays || []).includes(i)));
  // The cancelled document a replacement took over from (for the row label).
  const swappedOf = (b, inv) => inv && inv.replaces && (b.invoices || []).find(x => x.id === inv.replaces);
  const pendingIdx = b => (b.payments || []).map((_, i) => i).filter(i => b.payments[i].docPending && b.payments[i].amount > 0 && !docOf(b, i) && refundable(b, b.payments[i]) > 0);
  const net = (b, i) => refundable(b, b.payments[i]);
  // The day a payment was received (YYYY-MM-DD).
  const dayOf = p => p.day || (m => m ? `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}` : U.today())(String(p.at || '').match(/^(\d{1,2})\.(\d{1,2})\.(\d{4})/));
  const LINES = { cash: 'מזומן', cc: 'כרטיס אשראי', bank: 'העברה בנקאית', cheque: 'צ׳ק', bit: 'ביט', other: 'אחר' };
  const lineOf = p => /אשראי/.test(p.method) ? 'cc' : /העברה/.test(p.method) ? 'bank' : /צ.ק/.test(p.method) ? 'cheque' : /ביט/.test(p.method) ? 'bit' : /מזומן/.test(p.method) ? 'cash' : 'other';
  /* iCount's חשבונית מס/קבלה has one credit-card slot and one bank-transfer slot. SPLIT_CC 'receipts':
     when the ticked payments hold more than one of either, one חשבונית מס on the whole sum is issued,
     with a קבלה for each card charge / transfer (and one קבלה for the cash, Bit and cheques), each
     based on that invoice. 'wait' = the old rule, a second card waits for a document of its own. */
  const SPLIT_CC = 'receipts';
  const isRcpt = v => v.doctype === 'receipt' && !!v.basedOn; // a receipt under a split invoice: no amount of its own in the totals
  const needSplit = (b, idx) => ['cc', 'bank'].some(k => idx.filter(i => lineOf(b.payments[i]) === k).length > 1);
  const rcptOf = (b, i) => (b.invoices || []).find(x => isRcpt(x) && !x.cancelledBy && (x.pays || []).includes(i));
  // Payments that cannot share one document: a second card (or bank transfer) has no slot.
  function slotClash(b, idx) {
    if (SPLIT_CC === 'receipts') return '';
    const n = k => idx.filter(i => lineOf(b.payments[i]) === k).length;
    return n('cc') > 1 ? 'במסמך אחד יש מקום לחיוב אשראי אחד בלבד. הורידו את הסימון מאחד הכרטיסים: הוא יחכה לחשבונית משלו.'
      : n('bank') > 1 ? 'במסמך אחד יש מקום להעברה בנקאית אחת בלבד. הורידו את הסימון מאחת ההעברות: היא תחכה לחשבונית משלה.' : '';
  }
  // The payment lines of a document: cash and Bit add up to one line each, cheques stay one per cheque.
  function docLines(b, idx) {
    const out = [];
    for (const i of idx) {
      const p = b.payments[i], k = lineOf(p), same = (k === 'cash' || k === 'bit' || k === 'other') && out.find(l => l.k === k && l.method === p.method);
      if (same) { same.sum += p.amount; if (p.payer) same.payers.push(p.payer); continue; }
      out.push({ k, method: p.method, sum: p.amount, last4: p.last4 || '', payments: p.payments || 1, ref: p.ref || '', day: dayOf(p), payers: p.payer ? [p.payer] : [] });
    }
    return out;
  }
  // Documents before this one on the same booking (for "שולם קודם").
  const docsBefore = (b, inv) => (b.invoices || []).slice(0, b.invoices.indexOf(inv)).filter(x => x.amount > 0 && !x.cancelledBy && !x.cancels && !isRcpt(x)); // a replaced invoice and its credit note cancel out
  const signed = v => isRcpt(v) ? 0 : (v.doctype === 'refund' ? -1 : 1) * (v.amount || 0);
  /* Tax Authority allocation number (מספר הקצאה). Since June 2026 a tax invoice to a business over
     5,000 ₪ before VAT needs one, or the customer cannot deduct the VAT. iCount asks for it by itself
     when the document has the customer's ח״פ / ע״מ and returns it as invoice_reference_number.
     Here: keep it on the document, print it, and warn when one was expected and did not come back. */
  const ALLOC_OVER = 5000;
  const beforeVat = inv => { const ex = inv.vatExempt != null ? !!inv.vatExempt : !!B.vatExempt; return ex ? +inv.amount || 0 : r2((+inv.amount || 0) / 1.18); };
  const okId = v => { const d = String(v || '').replace(/\D/g, ''); if (d.length < 5 || d.length > 9) return false; const z = d.padStart(9, '0'); let t = 0; for (let i = 0; i < 9; i++) { let k = +z[i] * (i % 2 + 1); t += k > 9 ? k - 9 : k; } return t % 10 === 0; };
  const needsAlloc = inv => inv && ['invoice', 'invrec'].includes(inv.doctype) && !inv.cancelledBy && !inv.cancels && !!String(inv.idNo || '').trim() && beforeVat(inv) > ALLOC_OVER;
  const allocMissing = inv => needsAlloc(inv) && !inv.alloc;
  // Practice: the Tax Authority answers for a valid ID / company number, and refuses a wrong one.
  const practiceAlloc = inv => needsAlloc(inv) && okId(inv.idNo) ? String(Math.floor(100000000 + Math.random() * 899999999)) : '';
  const ALLOC_WHY = 'חשבונית מס מעל 5,000 ₪ לפני מע״מ ללקוח עם ת״ז / ח״פ צריכה מספר הקצאה מרשות המסים. בלי המספר לקוח עסקי לא יכול לקזז את המע״מ. אם הלקוח פרטי, אפשר להתעלם. אם הוא עסק: לבדוק שהמספר שלו נכון, ושהחשבון ב-iCount מחובר לרשות המסים, ולבקש את המספר ב-iCount.';
  // A חשבונית מס issued by hand before the money came (no payment on it yet): what is still unpaid on it.
  const rcptSum = (b, inv) => r2((inv.receipts || []).map(id => (b.invoices || []).find(x => x.id === id)).filter(x => x && !x.cancelledBy).reduce((t, x) => t + (+x.amount || 0), 0));
  const openInv = b => (b.invoices || []).find(v => v.manual && v.doctype === 'invoice' && !v.cancelledBy && r2(v.amount - rcptSum(b, v)) > 0);
  // Receipts on a tax invoice: one per card charge or bank transfer (iCount has one slot of each);
  // cash, Bit and cheques ride on the first one.
  async function receiptsOn(b, inv, idx, mk) {
    const groups = [], rest = [], out = [];
    for (const i of idx) (['cc', 'bank'].includes(lineOf(b.payments[i])) ? groups.push([i]) : rest.push(i));
    if (rest.length) { if (groups.length) groups[0] = rest.concat(groups[0]); else groups.push(rest); }
    inv.receipts ||= [];
    for (const g of groups) {
      const ls = docLines(b, g), sum = r2(g.reduce((t, i) => t + b.payments[i].amount, 0));
      const rc = await mk({ id: U.uid('i'), pay: g[0], pays: g.slice(), doctype: 'receipt', amount: sum, lines: ls, at: U.now(), toName: inv.toName, idNo: inv.idNo, basedOn: inv.id, refDoc: inv.docnum,
        description: `קבלה עבור ${DOCS.invoice} ${inv.docnum}`, method: ls.map(l => LINES[l.k]).join(' + '), last4: (ls.find(l => l.k === 'cc') || {}).last4 || '', payments: 1 }, { basedOn: { doctype: 'invoice', docnum: inv.docnum } });
      b.invoices.push(rc); inv.receipts.push(rc.id); out.push(rc);
    }
    return out;
  }
  const docMaker = b => async (o2, extra) => {
    if (PR && b === B) return Object.assign(o2, { docnum: 'תרגול-' + (++PR.docs), url: '', practice: true, alloc: practiceAlloc(o2) });
    const r = await M().icount.createDoc(b, o2.amount, o2.method, Object.assign({ doctype: o2.doctype, toName: o2.toName, idNo: o2.idNo, lines: o2.lines, description: o2.description }, extra));
    return Object.assign(o2, { docnum: r.docnum, url: r.doc_url, practice: !!PR, alloc: r.allocation || r.allocation_number || r.invoice_reference_number || '' });
  };
  // A חשבונית מס alone, before any payment (for example a company that pays by transfer after the
  // invoice). The payments that come later get a קבלה on it.
  async function invoiceOnly(b, amount, o = {}) {
    if (Mock.off && !PR) return null;
    const invoiced = (b.invoices || []).reduce((t, v) => t + signed(v), 0), total = Store.totals(b).total;
    if (!(amount > 0)) throw new Error('צריך סכום.');
    if (r2(invoiced + amount) > total) throw new Error(`החשבוניות יעברו את סכום ההזמנה (${U.money(total)}). כבר הופקו מסמכים על ${U.money(invoiced)}, אפשר עוד ${U.money(Math.max(0, r2(total - invoiced)))} לכל היותר.`);
    if (openInv(b)) throw new Error(`יש כבר ${DOCS.invoice} ${openInv(b).docnum} שעוד לא שולמה במלואה.`);
    const inv = await docMaker(b)({ id: U.uid('i'), pay: -1, pays: [], receipts: [], manual: true, doctype: 'invoice', amount: r2(amount), lines: [], at: U.now(), toName: o.toName || b.guest.name || '', idNo: o.idNo || '',
      description: o.description || `${b.kind === 'stay' ? `לינה בצימרים שביט ${U.dm(b.from)} עד ${U.dm(b.to)}${b.unit ? ` · יחידה ${b.unit}` : ''}` : 'צימרים שביט'}${b.num ? ` · הזמנה מס׳ ${b.num}` : ''}`, method: '', last4: '', payments: 1 }, {});
    (b.invoices ||= []).push(inv);
    b.log.push({ at: U.now(), text: `${PR ? '"נשלח" ל-iCount והתקבלה' : 'הופקה'} ${DOCS.invoice} ${inv.docnum} על ${U.money(inv.amount)}, בלי תשלום (${PR ? 'תרגול' : 'מדומה'})` });
    return inv;
  }
  async function issueDoc(b, idx, o = {}) {
    if (!idx.length || (Mock.off && !PR)) return null;
    // An open tax invoice issued by hand: the money that comes now gets a קבלה on it, not a second invoice.
    const oi = openInv(b);
    if (oi) {
      const sum = r2(idx.reduce((t, i) => t + b.payments[i].amount, 0)), left = r2(oi.amount - rcptSum(b, oi));
      if (sum > left) throw new Error(`על ${DOCS.invoice} ${oi.docnum} נשארו ${U.money(left)} לתשלום, והתשלומים שסומנו הם ${U.money(sum)}. מסמנים תשלומים עד ${U.money(left)}.`);
      const rs = await receiptsOn(b, oi, idx, docMaker(b));
      oi.pays.push(...idx);
      for (const i of idx) b.payments[i].docPending = false;
      b.log.push({ at: U.now(), text: `${PR ? '"נשלח" ל-iCount והתקבלה' : 'הופקה'} ${rs.map(r => `${DOCS.receipt} ${r.docnum}`).join(', ')} על ${U.money(sum)}, עבור ${DOCS.invoice} ${oi.docnum} (${PR ? 'תרגול' : 'מדומה'})` });
      return rs[0];
    }
    const clash = slotClash(b, idx); if (clash) throw new Error(clash);
    const invoiced = (b.invoices || []).reduce((t, v) => t + signed(v), 0);
    if (invoiced + idx.reduce((t, i) => t + net(b, i), 0) > Store.totals(b).total && !o.overOk) throw new Error(`החשבוניות יעברו את סכום ההזמנה (${U.money(Store.totals(b).total)}). קודם מחזירים לאורח את תשלום היתר, ורק אז מפיקים.`);
    // The document is on the full charge, as the card company / bank shows it; money already given back
    // from these payments gets a credit note on it right away, so both sides match line by line.
    const amount = r2(idx.reduce((t, i) => t + b.payments[i].amount, 0)), lines = docLines(b, idx), split = needSplit(b, idx);
    const base = { id: U.uid('i'), pay: idx[0], pays: idx.slice(), doctype: split ? 'invoice' : 'invrec', amount, lines, at: U.now(), toName: o.toName || b.guest.name || '', idNo: o.idNo || '',
      description: `תשלום על חשבון הזמנה${b.num ? ' מס׳ ' + b.num : ''}: ${b.kind === 'stay' ? `לינה בצימרים שביט ${U.dm(b.from)} עד ${U.dm(b.to)}${b.unit ? ` · יחידה ${b.unit}` : ''}` : 'צימרים שביט'} (סה״כ ההזמנה ${U.money(Store.totals(b).total)})`,
      method: lines.map(l => LINES[l.k]).join(' + '), last4: (lines.find(l => l.k === 'cc') || {}).last4 || '', payments: 1 };
    const mk = docMaker(b);
    const inv = await mk(base, {});
    (b.invoices ||= []).push(inv);
    if (split) await receiptsOn(b, inv, idx, mk);
    for (const i of idx) b.payments[i].docPending = false;
    inv.credits = [];
    for (const i of idx) {
      const p = b.payments[i];
      for (let k = 0; k < b.payments.length; k++) {
        const m = b.payments[k]; if (!(m.amount < 0 && p.id && m.of === p.id) || (b.invoices || []).some(v => v.doctype === 'refund' && v.pay === k)) continue;
        const cn = await mk({ id: U.uid('i'), pay: k, pays: [], doctype: 'refund', amount: -m.amount, at: U.now(), toName: base.toName, idNo: base.idNo, refDoc: inv.docnum, method: m.method, last4: m.last4 || '', payments: 1,
          description: `זיכוי${m.note ? ': ' + m.note : ''} (עבור ${DOCS[inv.doctype]} ${inv.docnum}, הוחזר ב-${m.at})` }, { basedOn: { doctype: inv.doctype, docnum: inv.docnum } });
        b.invoices.push(cn); inv.credits.push(cn.id);
      }
    }
    b.log.push({ at: U.now(), text: `${PR ? '"נשלח" ל-iCount והתקבלה' : 'הופקה'} ${DOCS[inv.doctype]} ${inv.docnum} על ${idx.length > 1 ? `${idx.length} תשלומים, ` : ''}${U.money(amount)}${split ? ` וקבלות ${inv.receipts.map(id => b.invoices.find(x => x.id === id).docnum).join(', ')}` : ''}${inv.credits.length ? ` וחשבונית זיכוי ${inv.credits.map(id => b.invoices.find(x => x.id === id).docnum).join(', ')} על מה שכבר הוחזר` : ''} (${PR ? 'תרגול' : 'מדומה'})` });
    return inv;
  }
  // A payment the manager recorded: waits for its document (practice and demo).
  function recordPay(p) {
    B.payments.push(Object.assign({ id: U.uid('p'), at: U.now() }, p, demoMode() ? { docPending: true } : {}));
    return B.payments.length - 1;
  }
  // Two buttons after each payment: a document now (only this payment), or wait for more payments.
  // Before the arrival day "now" is the main button, from the arrival day on "wait" is.
  function docBox(i) {
    const b = B, p = b.payments[i]; if (!p || !demoMode()) return '';
    const inv = docOf(b, i);
    if (inv) return `<div class="docbox ok">${U.esc(DOCS[inv.doctype])} <b>${U.esc(inv.docnum)}</b>${inv.practice ? ` <button type="button" class="sm" data-pdoc="${inv.id}">לצפייה</button>` : ''}</div>`;
    if (!p.docPending) return '';
    const early = b.kind !== 'stay' || U.today() < b.from, paidUp = Store.totals(b).balance <= 0, others = pendingIdx(b).filter(x => x !== i).length;
    if (paidUp && others) return `<div class="docbox" data-box="${i}"><b>ההזמנה שולמה. יש עוד ${others} תשלומים שמחכים לחשבונית.</b>
      <div class="btns"><button type="button" class="pri" data-dc="all" data-pi="${i}">הפק חשבונית אחת על כל הממתינים</button><button type="button" class="ghost" data-dc="wait" data-pi="${i}">אחר כך</button></div></div>`;
    return `<div class="docbox" data-box="${i}"><b>חשבונית על התשלום הזה</b>
      <div class="fgrid"><label>על שם<input class="db-to" value="${U.esc(b.guest.name || '')}"></label><label>ת״ז / ח״פ<input class="db-id" value="${U.esc(b.guest.idNo || '')}" inputmode="numeric"></label></div>
      <div class="btns"><button type="button" class="${early || paidUp ? 'pri' : ''}" data-dc="now" data-pi="${i}">הפק חשבונית עכשיו</button><button type="button" class="${early || paidUp ? 'ghost' : 'pri'}" data-dc="wait" data-pi="${i}">המתן, יש עוד תשלומים</button></div>
      <p class="muted">${early ? 'לפני יום ההגעה: בדרך כלל מפיקים מיד.' : 'ביום ההגעה ואחריו: אם עוד משלמים, עדיף לחכות ולהפיק חשבונית אחת.'}</p></div>`;
  }
  // Wire docBox buttons inside a dialog.
  function wireDocBox(dl) {
    dl.addEventListener('click', async e => {
      const pd = e.target.closest('[data-pdoc]'); if (pd) { const v = B.invoices.find(x => x.id === pd.dataset.pdoc); if (v) docView(v); return; }
      const d = e.target.closest('[data-dc]'); if (!d) return;
      const i = +d.dataset.pi, box = d.closest('.docbox');
      if (d.dataset.dc === 'all') { d.closest('dialog').close(); docAllDialog(); return; }
      if (d.dataset.dc === 'wait') { box.outerHTML = '<div class="docbox"><span class="tag pend">ממתין לחשבונית</span> אפשר להפיק אחר כך, גם יחד עם תשלומים נוספים.</div>'; persist(); return; }
      try {
        const inv = await issueDoc(B, [i], { toName: box.querySelector('.db-to').value.trim(), idNo: box.querySelector('.db-id').value.trim() });
        box.outerHTML = docBox(i); persist(); if (inv) toast(`הופקה ${DOCS[inv.doctype]} ${inv.docnum}`, 'ok');
      } catch (err) { toast(err.message, 'err'); }
    });
  }
  const bigLeft = b => { const t = Store.totals(b), left = t.balance;
    if (left < 0) return `<div class="bigleft bad"><small>תשלום יתר</small><b>${U.money(-left)}</b><small>שולם ${U.money(t.paid)} על הזמנה של ${U.money(t.total)}: צריך להחזיר לאורח</small></div>`;
    return `<div class="bigleft ${left > 0 ? 'bad' : 'ok'}"><small>נשאר לשלם</small><b>${U.money(left)}</b><small>שולם ${U.money(t.paid)} מתוך ${U.money(t.total)}</small></div>`; };
  async function addPayment(p, doctype, docOpts) {
    B.payments.push(Object.assign({ id: U.uid('p'), at: U.now() }, p));
    const inv = await makeDoc(B.payments.length - 1, doctype, docOpts);
    return inv;
  }
  const card = id => Store.cards(B).find(c => c.id === id);

  async function send(channel, to, text, template, subject) {
    if (!to) { toast(channel === 'email' ? 'חסר אימייל' : 'חסר טלפון', 'err'); return false; }
    if (channel === 'email') await M().email.send(to, subject || 'צימרים שביט', text, template);
    else await M()[channel === 'sms' ? 'sms' : 'whatsapp'].send(to, text, template);
    return true;
  }

  // A new card on real data: Z-Credit's own secure card fields, shown right here in the form.
  // The card number is typed into Z-Credit's page, never into ours. When Z-Credit confirms,
  // the server records the payment (and the iCount invoice), and this screen picks it up.
  let watch = null;
  async function securePage(amt, n, type, btn) {
    const out = root.querySelector('#c-out');
    if (btn) btn.disabled = true;
    let r;
    try { r = await Store.api('POST', '/api/pay/zcredit/charge', { bookingId: B.id, amount: amt, payments: n, creditType: type }); }
    catch (e) { if (btn) btn.disabled = false; return toast(e.message, 'err'); }
    if (btn) btn.disabled = false;
    out.innerHTML = `<div class="session">${r.test ? `<p class="msg err"><b>Z-Credit במצב ניסיון:</b> זה עמוד בדיקה של 1 ₪ ולא קשור להזמנה הזו. כאן רואים את שדות האשראי. חיוב אמיתי של ${U.money(amt)} ייפתח רק אחרי שתאשרו מעבר למצב אמיתי.</p>` : `<p>הזינו את פרטי האשראי בעמוד המאובטח של Z-Credit: ${U.money(amt)}${n > 1 ? ` ב-${n} תשלומים` : ''}.</p>`}<p class="muted noamex">💳 לא מקבלים אמריקן אקספרס. אם האורח מקליד כרטיס אמקס, החסימה עצמה נעשית במסוף של Z-Credit.</p>
      <iframe class="zcframe" src="${U.esc(r.url)}" title="עמוד תשלום מאובטח של Z-Credit" allow="payment"></iframe>
      <p class="muted" id="c-wait">מחכה לאישור מ-Z-Credit… <a href="${U.esc(r.url)}" target="_blank" rel="noopener">פתיחה בחלון נפרד</a></p></div>`;
    clearInterval(watch);
    const id = B.id, started = Date.now();
    watch = setInterval(async () => {
      if (Date.now() - started > 15 * 60000 || !root.querySelector('#c-wait')) { clearInterval(watch); return; }
      let s; try { s = await Store.api('GET', `/api/pay/session/${encodeURIComponent(r.sessionId)}`); } catch (e) { return; }
      if (s.status === 'open') return;
      clearInterval(watch);
      if (s.status !== 'paid') { out.innerHTML = '<p class="msg err">Z-Credit לא אישר את התשלום. לא נרשם כלום.</p>'; return; }
      if (s.test) { out.innerHTML = '<p class="msg ok">בדיקת 1 ₪ עברה ואושרה ע"י Z-Credit. את ה-1 ₪ מבטלים בממשק של Z-Credit.</p>'; return; }
      try { await Store.pull(); } catch (e) { /* the next refresh brings it */ }
      if (B && B.id === id) { B = Store.get(id); fill(); render(); }
      toast(`התשלום של ${U.money(amt)} התקבל ונרשם`, 'ok');
    }, 4000);
  }

  /* Demo only (sample data, nothing connected): card fields like the ones the secure payment page
     will have, so the whole flow can be tried. Nothing typed here leaves this browser and only the
     last 4 digits are kept. Test cards: 4580 4580 4580 4580 passes, 4000 0000 0000 0002 is declined. */
  // Answers a card company can give, to practise each one. Codes follow the usual Israeli (Shva)
  // answer codes as an example; the real ones come from Z-Credit once connected.
  const SCN = {
    ok: { label: 'עובר', num: '4580458045804580' },
    decline: { label: 'סירוב', num: '4000000000000002', code: '004', title: 'העסקה סורבה', msg: 'חברת האשראי סירבה לעסקה. לא חויב כלום.', todo: 'לבקש מהאורח כרטיס אחר, או לשלוח לו בקשת תשלום שימלא בעצמו.' },
    nocredit: { label: 'אין מסגרת', num: '4000000000000051', code: '004', title: 'אין מסגרת אשראי מספיקה', msg: 'אין בכרטיס מסגרת לסכום הזה. לא חויב כלום.', todo: 'לנסות סכום קטן יותר (למשל רק המקדמה), לחלק לתשלומים, או כרטיס אחר.' },
    stolen: { label: 'גנוב / חסום', num: '4000000000000019', code: '001/002', title: 'כרטיס חסום או מדווח כגנוב', msg: 'חברת האשראי אומרת לא לכבד את הכרטיס. לא חויב כלום.', todo: 'לא לנסות שוב את הכרטיס הזה. לבקש אמצעי תשלום אחר, ולשים לב להזמנה.' },
    call: { label: 'להתקשר לחברת האשראי', num: '4000000000000036', code: '003', title: 'נא להתקשר לחברת האשראי', msg: 'העסקה צריכה אישור טלפוני מחברת האשראי. לא חויב כלום.', todo: 'להתקשר למוקד האישורים, לקבל מספר אישור ולחייב איתו, או לבקש כרטיס אחר.' },
    expired: { label: 'פג תוקף', num: '4000000000000069', code: '036', title: 'תוקף הכרטיס פג', msg: 'הכרטיס לא בתוקף. לא חויב כלום.', todo: 'לבקש מהאורח כרטיס בתוקף.' },
    cvv: { label: 'CVV / ת״ז שגויים', num: '4000000000000127', code: '006', title: 'CVV או ת״ז לא נכונים', msg: 'הספרות בגב הכרטיס או תעודת הזהות לא תואמות. לא חויב כלום.', todo: 'לבדוק עם האורח את 3 הספרות ואת מספר הזהות ולנסות שוב.' },
    amex: { label: 'אמריקן אקספרס', num: '371449635398431', code: '', title: 'לא מקבלים אמריקן אקספרס', msg: 'הכרטיס הוא אמריקן אקספרס, ואצלנו לא סולקים אותו. לא חויב כלום.', todo: 'לבקש מהאורח כרטיס ויזה, מאסטרקארד, ישראכרט או דיינרס.' },
    tech: { label: 'אין תשובה (תקלה)', num: '4000000000000119', code: '', title: 'לא התקבלה תשובה מחברת האשראי', msg: 'החיבור נפל באמצע. לא ידוע אם החיוב עבר.', todo: 'לא לחייב שוב מיד! ביומן החיובים השורה מסומנת ״לא ידוע״: לוחצים שם ״בדיקה מול חברת הסליקה״, ורק אם החיוב לא עבר מנסים שוב. כך לא מחייבים פעמיים.' },
  };
  const FAILTXT = k => SCN[k] ? SCN[k].title : 'נכשל';
  // American Express is not accepted (owner's rule). Amex numbers start with 34 or 37.
  const isAmex = num => /^3[47]/.test(String(num).replace(/\D/g, ''));
  /* Card check when a card is saved: a hold of PROBE ₪ that is released right away, so a dead card
     (blocked, expired, no credit) shows up now and not on the day of a late-cancellation charge.
     Practice and demo only; the real one needs Z-Credit's J5 (not connected yet). */
  const PROBE = 5;
  // Texts of the guest's payment page, in the guest's language.
  const GT = {
    he: { dir: 'rtl', pay: 'תשלום להזמנה', hold: 'כרטיס אשראי לביטחון', stay: 'פרטי ההזמנה', unit: 'יחידה', nights: 'לילות', guest: 'אורח', num: 'מספר כרטיס', exp: 'תוקף', cvv: 'CVV', id: 'ת״ז בעל הכרטיס', name: 'שם בעל הכרטיס', terms: 'קראתי ואני מסכים/ה לתקנון', readTerms: 'התקנון', mustTerms: 'צריך לאשר את התקנון', payBtn: a => `תשלום ${a}`, saveBtn: 'שמירת הכרטיס', secure: 'התשלום מאובטח. פרטי הכרטיס נשמרים אצל חברת הסליקה בלבד, לא אצלנו.',
      holdWhy: 'הכרטיס <b>לא מחויב עכשיו</b>. הוא נשמר אצל חברת הסליקה כביטחון להזמנה, ויחויב רק לפי התקנון: ביטול מאוחר, אי הגעה או נזק ליחידה. לפני כל חיוב כזה נעדכן אותך. אחרי העזיבה הביטחון מתבטל.', payments: n => `${n} תשלומים`, badNum: 'מספר הכרטיס צריך להיות 13 עד 19 ספרות', badExp: 'תוקף לא תקין או שפג', badCvv: 'CVV צריך להיות 3 ספרות', noAmex: 'לא ניתן לשלם בכרטיס אמריקן אקספרס.', probe: a => `לבדיקת הכרטיס תיתפס מסגרת זמנית של ${a} ותשוחרר מיד. לא תחויבו.` },
    en: { dir: 'ltr', pay: 'Booking payment', hold: 'Credit card guarantee', stay: 'Your booking', unit: 'Unit', nights: 'nights', guest: 'Guest', num: 'Card number', exp: 'Expiry', cvv: 'CVV', id: 'Card holder ID / passport', name: 'Card holder name', terms: 'I have read and agree to the terms', readTerms: 'Terms', mustTerms: 'Please accept the terms', payBtn: a => `Pay ${a}`, saveBtn: 'Save card', secure: 'Secure payment. Card details are kept by the payment company only, not by us.',
      holdWhy: 'Your card <b>is not charged now</b>. It is kept by the payment company as a guarantee for the booking, and is charged only as the terms say: late cancellation, no-show or damage. We will tell you before any such charge. The guarantee ends after check-out.', payments: n => `${n} payments`, badNum: 'Card number must be 13 to 19 digits', badExp: 'Invalid or expired date', badCvv: 'CVV must be 3 digits', noAmex: 'American Express cards are not accepted.', probe: a => `To check the card, a temporary hold of ${a} is placed and released at once. You are not charged.` },
  };
  function guestHead(g, L, lang, amount, payments, hold) {
    const b = g.b, biz = ShavitCore.business(Store.state.settings), nn = b.kind === 'stay' ? U.diff(b.from, b.to) : 0;
    const dm = d => U.dm(d);
    return `<div class="gview" dir="${L.dir}">
      <div class="gbar"><b>${U.esc(lang === 'he' ? biz.name : biz.nameEn)}</b><span class="glang">${['he', 'en'].map(k => `<button type="button" class="sm ${k === lang ? 'on' : 'ghost'}" data-lang="${k}">${k === 'he' ? 'עברית' : 'English'}</button>`).join('')}</span></div>
      <h3>${hold ? L.hold : L.pay}</h3>
      <p class="gstay"><b>${L.stay}:</b> <bdi>${U.esc(b.guest.name)}</bdi> · <bdi dir="ltr">${dm(b.from)} – ${dm(b.to)}</bdi>${nn ? ` (${nn} ${L.nights})` : ''}${b.unit ? ` · ${L.unit} ${b.unit}` : ''}</p>
      ${hold ? `<p class="msg ok">${L.holdWhy}</p><p class="muted">${L.probe(U.money(PROBE))}</p>` : `<p class="amt">${U.money(amount)}${payments > 1 ? ` · ${L.payments(payments)}` : ''}</p>`}
      <p class="muted">🔒 ${L.secure}</p><p class="muted noamex">💳 ${L.noAmex}</p></div>`;
  }
  function demoCard({ title, amount, payments = 1, hold = false, holder = '', onFail = null, guest = null }) {
    return new Promise(resolve => {
      let done = false, lang = guest ? (guest.b.lang === 'he' || !guest.b.lang ? 'he' : 'en') : 'he';
      const L = () => GT[lang];
      const terms = () => ShavitCore.termsFor(guest.b, lang);
      const body = () => `<p class="msg warn"><b>${PR ? 'תרגול' : 'דמו'}.</b> אל תקלידו כרטיס אמיתי. שום פרט לא יוצא מהדפדפן ושום דבר לא נשלח לחברת האשראי. כל מספר של 13 עד 19 ספרות עובר.</p>
        <p class="muted">מילוי כרטיס לניסיון לפי מה שרוצים לראות:</p>
        <div class="btns scn">${Object.entries(SCN).map(([k, v]) => `<button type="button" class="${k === 'ok' ? 'pri' : 'ghost'}" data-fill="${k}">${v.label}</button>`).join('')}</div>
        ${guest ? guestHead(guest, L(), lang, amount, payments, hold) : amount ? `<p class="amt">${U.money(amount)}${payments > 1 ? ` · ${payments} תשלומים` : ''}</p>` : `<p class="muted">${hold ? 'הכרטיס נשמר לביטחון, בלי חיוב.' : 'שמירת הכרטיס, בלי חיוב.'} כדי לוודא שהכרטיס חי נתפסת מסגרת של ${U.money(PROBE)} ומשתחררת מיד.</p>`}${guest ? '' : '<p class="muted noamex">💳 לא מקבלים אמריקן אקספרס.</p>'}
        <div class="fgrid cardform" dir="${guest ? L().dir : 'rtl'}">
          <label class="full">${L().num}<input id="dc-num" dir="ltr" inputmode="numeric" autocomplete="off" placeholder="0000 0000 0000 0000"></label>
          <label>${L().exp}<input id="dc-exp" dir="ltr" inputmode="numeric" autocomplete="off" placeholder="MM/YY"></label>
          <label>${L().cvv}<input id="dc-cvv" dir="ltr" inputmode="numeric" autocomplete="off" maxlength="4" placeholder="123"></label>
          <label>${L().id}<input id="dc-id" dir="ltr" inputmode="numeric" autocomplete="off"></label>
          <label>${L().name}<input id="dc-name" value="${U.esc(holder)}"></label>
        </div>
        ${guest ? `<div dir="${L().dir}"><details class="gterms"><summary>${L().readTerms}</summary><pre>${U.esc(terms())}</pre></details>
          <label class="chk"><input type="checkbox" id="dc-terms"> ${L().terms}</label></div>` : ''}
        <div id="dc-out"></div>`;
      const btnLabel = () => amount ? (guest ? L().payBtn(U.money(amount)) : `תשלום ${U.money(amount)}`) : (guest ? L().saveBtn : 'שמירת הכרטיס');
      const dl = dialog(title, body(), [{ label: btnLabel(), cls: 'pri', fn: async () => {
          const q = s => dl.querySelector(s).value.trim(), num = q('#dc-num').replace(/\D/g, ''), exp = q('#dc-exp').replace(/\D/g, ''), out = dl.querySelector('#dc-out');
          const err = t => { out.innerHTML = `<p class="msg err">${t}</p>`; return false; };
          if (guest && !dl.querySelector('#dc-terms').checked) { err(L().mustTerms); out.scrollIntoView({ block: 'nearest' }); dl.querySelector('#dc-terms').closest('label').classList.add('need'); return false; }
          if (num.length < 13 || num.length > 19) return err(guest ? L().badNum : 'מספר הכרטיס צריך להיות 13 עד 19 ספרות. אפשר ללחוץ על אחד מכפתורי המילוי למעלה.');
          const mm = +exp.slice(0, 2), yy = +exp.slice(2, 4);
          if (exp.length !== 4 || mm < 1 || mm > 12 || 2000 + yy < new Date().getFullYear() || (2000 + yy === new Date().getFullYear() && mm < new Date().getMonth() + 1)) return err(guest ? L().badExp : 'תוקף לא תקין או שפג');
          if (!/^\d{3,4}$/.test(q('#dc-cvv'))) return err(guest ? L().badCvv : 'CVV צריך להיות 3 ספרות');
          if (guest && !dl.querySelector('#dc-terms').checked) return err(L().mustTerms);
          await new Promise(r => setTimeout(r, 700));
          const sc = isAmex(num) ? 'amex' : Object.keys(SCN).find(k => SCN[k].num === num);
          if (sc && sc !== 'ok') {
            const f = SCN[sc];
            if (onFail) onFail(sc);
            out.innerHTML = `<div class="msg err"><b>${f.title}</b>${f.code ? ` <small>(קוד ${f.code})</small>` : ''}<br>${f.msg}<br><b>מה עושים:</b> ${f.todo}</div>`;
            return false;
          }
          done = true;
          resolve({ last4: num.slice(-4), exp: exp, holder: q('#dc-name'), idNo: q('#dc-id'), brand: num[0] === '4' ? 'Visa' : num[0] === '5' ? 'Mastercard' : 'כרטיס', lang, terms: guest ? U.now() : '' });
          return true;
        } }]);
      dl.addEventListener('close', () => { if (!done) resolve(null); });
      dl.addEventListener('click', e => {
        const lg = e.target.closest('[data-lang]');
        if (lg) { // keep what was typed, redraw in the other language
          const keep = ['#dc-num', '#dc-exp', '#dc-cvv', '#dc-id', '#dc-name'].map(s => dl.querySelector(s).value), ok = dl.querySelector('#dc-terms').checked;
          lang = lg.dataset.lang; dl.querySelector('.dbody').innerHTML = (PR ? '<p class="practice-tag">מצב תרגול: שום דבר לא נשמר ולא נשלח</p>' : '') + body();
          ['#dc-num', '#dc-exp', '#dc-cvv', '#dc-id', '#dc-name'].forEach((s, i) => { dl.querySelector(s).value = keep[i]; });
          dl.querySelector('#dc-terms').checked = ok; dl.querySelector('footer [data-i="0"]').textContent = btnLabel(); return;
        }
        const f = e.target.closest('[data-fill]'); if (!f) return;
        const y = String(new Date().getFullYear() + 2).slice(2);
        dl.querySelector('#dc-num').value = SCN[f.dataset.fill].num.replace(/(\d{4})(?=\d)/g, '$1 ');
        dl.querySelector('#dc-exp').value = '12/' + y; dl.querySelector('#dc-cvv').value = '123';
        if (!dl.querySelector('#dc-id').value) dl.querySelector('#dc-id').value = '123456782';
        dl.querySelector('#dc-out').innerHTML = '';
      });
      setTimeout(() => { const f = dl.querySelector('#dc-num'); if (f) f.focus(); }, 50);
    });
  }
  const demoMode = () => !Mock.off || !!PR;
  let NEXT = null; // amount to put in a form that the "what next" dialog opens
  function afterCharge({ amount, last4, ref, n = 1 }) {
    const b = B, t = Store.totals(b), i = b.payments.length - 1, inv = docOf(b, i);
    const left = Math.max(0, t.balance), saved = Store.cards(b).find(c => c.last4 === last4);
    const btns = [];
    if (left > 0) {
      btns.push({ label: `לחייב עכשיו את היתרה (${U.money(left)})`, cls: docBox(i) ? '' : 'pri', fn: () => { NEXT = left; PANEL = 'charge'; render(); return true; } });
      btns.push({ label: 'לשלוח לאורח בקשת תשלום ליתרה', fn: () => { NEXT = left; PANEL = 'request'; render(); return true; } });
      if (saved) btns.push({ label: 'לחייב את היתרה בכרטיס השמור בתאריך…', fn: () => { scheduleDialog(saved, left); return true; } });
      btns.push({ label: 'היתרה תשולם בהגעה', fn: () => { b.balanceOnArrival = true; persist(`נקבע: היתרה ${U.money(left)} תשולם בהגעה`); return true; } });
    }
    const dl = dialog('החיוב עבר', `<p class="msg ok big">חויבו ${U.money(amount)}${n > 1 ? ` ב-${n} תשלומים` : ''} בכרטיס •••• ${U.esc(last4)}. אסמכתא <bdi dir="ltr">${U.esc(ref)}</bdi>.</p>
      ${docBox(i) || (inv ? `<p>חזר מ-iCount: <b>${U.esc(DOCS[inv.doctype])} ${U.esc(inv.docnum)}</b></p>` : '<p class="muted">לא הופק מסמך לתשלום הזה.</p>')}
      ${bigLeft(b)}
      ${left > 0 ? `<p>${t.depositDue > 0 ? `<b>שימו לב:</b> עוד חסרים ${U.money(t.depositDue)} כדי להגיע למקדמה (${b.depositPct || 0}%). ` : t.deposit > 0 ? 'המקדמה שולמה. ' : ''}מה עושים עם היתרה?</p>` : `<p class="msg ${t.balance < 0 ? 'err' : 'ok'}">${leftText(b)}.</p>`}`, btns);
    wireDocBox(dl);
  }
  // A charge of the balance on a saved card on a chosen day (practice and demo only).
  function scheduleDialog(c, amount) {
    const tomorrow = U.add(U.today(), 1);
    const dl = dialog('חיוב היתרה בתאריך', `<div class="fgrid"><label>סכום (₪)<input type="number" id="sc-amt" value="${amount}"></label>
      <label>תאריך החיוב<input type="date" id="sc-date" value="${tomorrow}" min="${U.today()}"></label>
      <label>כרטיס<input value="•••• ${U.esc(c.last4)}" disabled></label></div>
      <p class="muted">ביום הזה יופיע חיוב מתוזמן ברשימה, עם כפתור לביצוע.</p>`, [{ label: 'קביעת החיוב', cls: 'pri', fn: () => {
        const amt = +dl.querySelector('#sc-amt').value, at = dl.querySelector('#sc-date').value;
        if (!(amt > 0) || !at) { toast('צריך סכום ותאריך', 'err'); return false; }
        (B.scheduled ||= []).push({ id: U.uid('s'), date: at, amount: amt, cardId: c.id, last4: c.last4, status: 'open' });
        persist(`נקבע חיוב יתרה ${U.money(amt)} בכרטיס ${c.last4} ב-${U.dm(at)}`); return true;
      } }]);
  }

  /* Cancel a payment recorded by mistake, or give money back to the guest. Always a new minus line
     (the original stays, so the history is clear), with a credit note (חשבונית זיכוי) when the
     payment had a document. Card refunds go through Z-Credit only in practice and demo for now. */
  function refundDialog(i, amt0) {
    const b = B, p = b.payments[i]; if (!p) return;
    p.id ||= U.uid('p');
    const left = refundable(b, p), inv0 = docOf(b, i), real = Mock.off && !PR;
    // A replacement invoice made lower than the payment: refunding up to the difference needs no credit note.
    const gap = inv0 && inv0.replaces ? Math.max(0, (inv0.pays || [inv0.pay]).reduce((t, k) => t + net(b, k), 0) - inv0.amount) : 0, inv = gap > 0 ? null : inv0;
    const card = /אשראי/.test(p.method) && p.last4, term = isTerminal(p);
    const ways = term ? { card: real ? `לכרטיס •••• ${p.last4} (בוצע בממשק Z-Credit)` : `לכרטיס •••• ${p.last4}`, 'העברה בנקאית': 'העברה בנקאית (הכרטיס פג או נסגר)', 'ביט': 'ביט (הכרטיס פג או נסגר)' } : Object.assign(card ? { card: real ? `לכרטיס •••• ${p.last4} (בוצע בממשק Z-Credit)` : `לכרטיס •••• ${p.last4}` } : {}, { 'מזומן': 'מזומן', 'העברה בנקאית': 'העברה בנקאית', 'ביט': 'ביט' });
    const dl = dialog('ביטול או החזר של תשלום', `<p>התשלום: <b>${U.money(p.amount)}</b> ב${U.esc(p.method)} מ-${U.esc(p.at)}${inv ? ` · ${U.esc(DOCS[inv.doctype])} ${U.esc(inv.docnum)}` : ''}${left < p.amount ? ` · כבר הוחזרו ${U.money(p.amount - left)}` : ''}</p>
      <div class="fgrid">
        <label class="wide">מה קרה<select id="rf-kind"><option value="refund">${term ? 'ביטול עסקה / זיכוי לכרטיס' : 'מחזירים כסף לאורח (החזר / זיכוי)'}</option>${term ? '' : '<option value="void">התשלום נרשם בטעות (לא התקבל כסף)</option>'}</select></label>
        <label>סכום (₪)<input type="number" id="rf-amt" value="${amt0 > 0 ? Math.min(amt0, left) : left}" max="${left}" step="0.01"></label>
        <label id="rf-wayl">איך מחזירים<select id="rf-way">${opt(ways, card ? 'card' : p.method)}</select></label>
        <label>מסמך<select id="rf-doc">${opt(inv ? { refund: DOCS.refund } : { none: demoMode() ? 'בלי מסמך עכשיו (הזיכוי ייכנס לחשבונית כשתופק)' : DOCS.none }, inv ? 'refund' : 'none')}</select></label>
        <label class="full">סיבה (נשמרת בהזמנה)<input id="rf-why" placeholder="למשל: ביטול לילה, נרשם פעמיים"></label>
        <label id="rf-refl" hidden>אסמכתא של ההעברה / הביט<input id="rf-ref" dir="ltr"></label>
        <label class="chk full" id="rf-redl"><input type="checkbox" id="rf-red"> גם להוריד את סכום ההזמנה בסכום הזה (למשל ביטול לילה). בלי זה, היתרה לתשלום תגדל.</label>
      </div>
      ${inv ? '<p class="muted">על התשלום הזה הופק מסמך, ולכן לביטול או להחזר צריך חשבונית זיכוי. מסמך שהופק לא נמחק.</p>' : ''}
      ${real ? '<p class="muted">בנתונים האמיתיים זה רק נרשם ביומן. אם מחזירים לכרטיס, את ההחזר עצמו עושים בממשק של Z-Credit. חשבונית זיכוי מפיקים בינתיים ב-iCount.</p>' : ''}
      <div id="rf-out"></div>`, [{ label: 'ביצוע', cls: 'danger', fn: async () => {
        const q = x => dl.querySelector(x).value, kind = q('#rf-kind'), amt = +q('#rf-amt'), out = dl.querySelector('#rf-out');
        if (!(amt > 0) || amt > left) { out.innerHTML = `<p class="msg err">הסכום צריך להיות בין 1 ל-${U.money(left)}.</p>`; return false; }
        const why = q('#rf-why').trim(), way = q('#rf-way');
        if (term && kind === 'refund' && way !== 'card' && !q('#rf-ref').trim()) { out.innerHTML = '<p class="msg err">בהחזר בהעברה או בביט רושמים את האסמכתא, כדי שיהיה אפשר להתאים מול הבנק.</p>'; return false; }
        let method = kind === 'void' ? 'ביטול רישום' : way === 'card' ? 'זיכוי אשראי' : `החזר ב${way}`, ref = '';
        if (term && kind !== 'refund') return false;
        if (kind === 'refund' && way === 'card' && !real) {
          const r = await M().zcredit.chargeToken({ last4: p.last4 }, amt, { kind: 'refund', refOrig: p.ref });
          chargeLog('refund', amt, { last4: p.last4 }, r.ReferenceNumber); ref = 'ZC-' + r.ReferenceNumber;
        }
        const doc = inv ? 'refund' : 'none', red = kind === 'refund' && dl.querySelector('#rf-red').checked;
        if (red) addLine(b, `הפחתה${why ? ': ' + why : ''}`, -amt);
        if (!ref && way !== 'card') ref = q('#rf-ref').trim();
        b.payments.push({ id: U.uid('p'), at: U.now(), amount: -amt, method, ref, of: p.id, note: why, last4: way === 'card' ? p.last4 : '' });
        const ni = await makeDoc(b.payments.length - 1, doc, { refDoc: inv ? inv.docnum : '', description: `זיכוי${why ? ': ' + why : ''}${inv ? ` (עבור ${DOCS[inv.doctype]} ${inv.docnum})` : ''}` });
        persist(kind === 'void' ? `בוטל רישום תשלום ${U.money(amt)}${why ? ` (${why})` : ''}` : `הוחזרו ${U.money(amt)} לאורח ${way === 'card' ? 'לכרטיס ' + p.last4 : 'ב' + way}${ni ? ` והופקה ${DOCS.refund} ${ni.docnum}` : ''}${red ? ` וסכום ההזמנה ירד ב-${U.money(amt)}` : ''} (מדומה)`);
        if (!PR) toast(kind === 'void' ? 'הרישום בוטל' : 'ההחזר נרשם', 'ok');
        return true;
      } }]);
    const upd = () => { const v = dl.querySelector('#rf-kind').value === 'void'; dl.querySelector('#rf-wayl').style.display = v ? 'none' : ''; dl.querySelector('#rf-redl').style.display = v ? 'none' : ''; dl.querySelector('#rf-refl').hidden = v || dl.querySelector('#rf-way').value === 'card' || !/העברה|ביט/.test(dl.querySelector('#rf-way').value); };
    dl.addEventListener('change', upd);
  }
  // The booking's deposit: a percent of the total or a fixed sum (0 = no deposit, the usual case).
  /* "הפקת מסמך": the manager picks the document type. חשבונית מס/קבלה on money already received;
     חשבונית מס alone before the money comes; קבלה on money that came after such an invoice. */
  function manDocDialog() {
    const b = B, pl = pendingIdx(b), oi = openInv(b), t = Store.totals(b);
    const can = r2(t.total - (b.invoices || []).reduce((x, v) => x + signed(v), 0));
    const def = pl.length ? (oi ? 'receipt' : 'invrec') : 'invoice';
    const radio = (v, on, html) => `<label class="chk mdk"><input type="radio" name="md" value="${v}" ${v === def && on ? 'checked' : ''} ${on ? '' : 'disabled'}><span>${html}</span></label>`;
    const dl = dialog('הפקת מסמך', `<p class="muted">איזה מסמך להפיק?</p>
      ${radio('invrec', pl.length && !oi, `<b>${DOCS.invrec}</b>: על כסף שכבר התקבל. ${pl.length ? `${pl.length} תשלומים מחכים למסמך.` : 'אין עכשיו תשלומים שמחכים למסמך.'}${oi ? ` <small class="muted">(יש ${DOCS.invoice} ${U.esc(oi.docnum)} פתוחה, ולכן על כסף שהגיע מפיקים קבלה)</small>` : ''}`)}
      ${radio('invoice', !oi && can > 0, `<b>${DOCS.invoice}</b> בלבד: לפני שהכסף מגיע, למשל לחברה שמשלמת בהעברה אחרי שמקבלת חשבונית. כשהכסף יגיע, מפיקים עליו קבלה.${oi ? ` <small class="muted">(כבר יש ${DOCS.invoice} פתוחה: ${U.esc(oi.docnum)})</small>` : can <= 0 ? ' <small class="muted">(כל סכום ההזמנה כבר במסמכים)</small>' : ''}`)}
      ${radio('receipt', !!oi && pl.length, `<b>${DOCS.receipt}</b>: על תשלום שהגיע אחרי ${DOCS.invoice}${oi ? ` ${U.esc(oi.docnum)} (נשארו עליה ${U.money(r2(oi.amount - rcptSum(b, oi)))})` : ''}.${!oi ? ' <small class="muted">(אין חשבונית מס פתוחה)</small>' : !pl.length ? ' <small class="muted">(קודם רושמים את התשלום)</small>' : ''}`)}
      <div id="md-inv" ${def === 'invoice' ? '' : 'hidden'}><div class="fgrid">
        <label>על שם<input id="md-to" value="${U.esc(b.guest.name || '')}"></label><label>ת״ז / ח״פ<input id="md-id" value="${U.esc(b.guest.idNo || '')}" inputmode="numeric"></label>
        <label class="wide">תיאור<input id="md-desc" value="${U.esc(`${b.kind === 'stay' ? `לינה בצימרים שביט ${U.dm(b.from)} עד ${U.dm(b.to)}${b.unit ? ` · יחידה ${b.unit}` : ''}` : 'צימרים שביט'}${b.num ? ` · הזמנה מס׳ ${b.num}` : ''}`)}"></label>
        <label>סכום כולל מע״מ (₪)<input type="number" id="md-amt" value="${Math.max(0, can)}" min="1" step="0.01"></label></div>
        <p class="muted" id="md-alloc"></p></div>
      <div id="md-out"></div>`, [{ label: 'המשך', cls: 'pri', fn: async () => {
        const k = (dl.querySelector('input[name=md]:checked') || {}).value, out = dl.querySelector('#md-out');
        if (!k) { out.innerHTML = '<p class="msg err">אין כרגע מסמך שאפשר להפיק. קודם רושמים תשלום.</p>'; return false; }
        if (k !== 'invoice') { setTimeout(docAllDialog, 0); return true; }
        let inv;
        try { inv = await invoiceOnly(b, +dl.querySelector('#md-amt').value, { toName: dl.querySelector('#md-to').value.trim(), idNo: dl.querySelector('#md-id').value.trim(), description: dl.querySelector('#md-desc').value.trim() }); }
        catch (e) { out.innerHTML = `<p class="msg err">${U.esc(e.message)}</p>`; return false; }
        persist(); if (inv) { toast(`הופקה ${DOCS.invoice} ${inv.docnum} על ${U.money(inv.amount)}`, 'ok'); setTimeout(() => docView(inv), 0); }
        return true;
      } }]);
    const upd = () => {
      const k = (dl.querySelector('input[name=md]:checked') || {}).value;
      dl.querySelector('#md-inv').hidden = k !== 'invoice';
      const a = +dl.querySelector('#md-amt').value || 0, bv = b.vatExempt ? a : r2(a / 1.18);
      dl.querySelector('#md-alloc').textContent = bv > ALLOC_OVER ? `מעל ${U.money(ALLOC_OVER)} לפני מע״מ: אם הלקוח עסק, צריך ח״פ / ע״מ נכון, ו-iCount יבקש מספר הקצאה מרשות המסים.` : '';
    };
    dl.addEventListener('change', upd); dl.addEventListener('input', upd); upd();
  }
  // Booking.com's real commission on this booking (from Booking's monthly invoice), instead of the estimate.
  function feeDialog() {
    const b = B, t = Store.totals(b), cm = ShavitCore.commissionOf(b, Store.state.settings, t.total);
    const dl = dialog('עמלת בוקינג בהזמנה', `<p class="muted">הסכום שבוקינג לוקחת על ההזמנה הזו (מופיע בחשבונית החודשית של בוקינג או בהזמנה עצמה באקסטרנט). בלי סכום, המערכת מעריכה ${cm.pct}%.</p>
      <div class="fgrid"><label>עמלה (₪)<input type="number" id="fe-v" value="${cm.known ? cm.fee : ''}" min="0" step="0.01" placeholder="${cm.fee}"></label></div>`, [{ label: 'שמירה', cls: 'pri', fn: () => {
        const v = +dl.querySelector('#fe-v').value || 0;
        if (v > 0) b.commission = r2(v); else delete b.commission;
        persist(v > 0 ? `עמלת בוקינג עודכנה: ${U.money(v)}` : 'עמלת בוקינג: חזרה להערכה'); return true;
      } }]);
  }
  function depositDialog() {
    const b = B, fixed = +b.depositFixed > 0;
    const dl = dialog('מקדמה להזמנה', `<p class="muted">בדרך כלל אין מקדמה. כשרוצים מקדמה בהזמנה הזאת, בוחרים אחוז מהסכום או סכום קבוע.</p>
      <div class="fgrid"><label>סוג<select id="dp-k">${opt({ pct: 'אחוז מסכום ההזמנה', sum: 'סכום קבוע' }, fixed ? 'sum' : 'pct')}</select></label>
      <label>ערך<input type="number" id="dp-v" value="${fixed ? +b.depositFixed : +b.depositPct || 0}" min="0"></label></div>`, [{ label: 'שמירה', cls: 'pri', fn: () => {
        const k = dl.querySelector('#dp-k').value, v = Math.max(0, +dl.querySelector('#dp-v').value || 0);
        if (k === 'sum') { b.depositFixed = v; b.depositPct = 0; } else { b.depositPct = Math.min(100, v); b.depositFixed = 0; }
        persist(v ? `נקבעה מקדמה: ${k === 'sum' ? U.money(v) : v + '%'} (${U.money(Store.totals(b).deposit)})` : 'בוטלה המקדמה בהזמנה'); return true;
      } }]);
  }
  /* Late cancellation or no-show, by the terms: free until 5 days before arrival; in August and on
     holidays until two weeks before; 3 units or more until a month before. Later, or no-show: 100%.
     Holidays are not known to the system, so the manager ticks them (August is ticked by itself). */
  function policyDialog() {
    const b = B, cs = Store.cards(b), t0 = Store.totals(b);
    const units = b.whole ? 7 : b.groupId ? (Store.state.bookings || []).filter(x => x.groupId === b.groupId && x.status !== 'cancelled').length || 1 : 1;
    const before = U.diff(U.today(), b.from), noShow = before <= 0;
    const agreed = (b.requests || []).filter(r => r.termsAt).map(r => r.termsAt).pop();
    const dl = dialog('ביטול מאוחר / אי הגעה', `<div class="fgrid">
        <label>מה קרה<select id="po-k">${opt({ cancel: 'האורח מבטל עכשיו', noshow: 'אי הגעה' }, noShow ? 'noshow' : 'cancel')}</select></label>
        <label>כרטיס לחיוב<select id="po-c">${cs.map(c => `<option value="${c.id}">•••• ${U.esc(c.last4)} ${U.esc(c.holder || '')}</option>`).join('') || '<option value="">אין כרטיס שמור</option>'}</select></label>
        <label class="chk full"><input type="checkbox" id="po-h" ${b.from.slice(5, 7) === '08' ? 'checked' : ''}> ההגעה באוגוסט או בחג (ביטול חינם רק עד שבועיים לפני)</label>
        <label class="chk full"><input type="checkbox" id="po-g" ${units >= 3 ? 'checked' : ''}> הזמנה של 3 יחידות ומעלה (ביטול חינם רק עד חודש לפני)${units > 1 ? ` · בהזמנה הזאת ${units} יחידות` : ''}</label>
      </div><div id="po-calc"></div>
      <p class="${agreed ? 'muted' : 'msg err'}">${agreed ? `האורח אישר את התקנון ב-${U.esc(agreed)} (בעמוד התשלום). האישור נשמר עם החיוב.` : 'לא נמצא בהזמנה אישור של האורח לתקנון (מעמוד התשלום). בלי אישור כזה, קשה להתגונן בהכחשת עסקה.'}</p>
      <div id="po-out"></div>`, [{ label: 'חיוב וביטול ההזמנה', cls: 'danger', fn: async () => {
        const out = dl.querySelector('#po-out'), r = calc(); if (!r) return false;
        if (blockUnknown(b, out)) return false;
        const why = r.kind === 'noshow' ? 'אי הגעה' : `ביטול ${before} ימים לפני ההגעה`;
        if (r.charge > 0) {
          const c = card(dl.querySelector('#po-c').value); if (!c) { out.innerHTML = '<p class="msg err">אין כרטיס שמור. שולחים לאורח בקשת תשלום על הסכום.</p>'; return false; }
          const rr = await M().zcredit.chargeToken(c, r.charge, { holder: c.holder });
          chargeLog('charge', r.charge, c, rr.ReferenceNumber, { note: `${why} לפי התקנון` });
          recordPay({ amount: r.charge, method: 'אשראי', ref: 'ZC-' + rr.ReferenceNumber, last4: c.last4, note: `${why}: חיוב לפי התקנון${agreed ? ` (התקנון אושר ב-${agreed})` : ''}` });
        }
        b.status = 'cancelled'; b.cancelReason = why;
        persist(`${why}: ${r.charge > 0 ? `חויבו ${U.money(r.charge)} לפי התקנון` : 'ביטול ללא חיוב לפי התקנון'}, וההזמנה בוטלה${agreed ? ` · התקנון אושר ב-${agreed}` : ''} (מדומה)`);
        toast(r.charge > 0 ? `חויבו ${U.money(r.charge)} וההזמנה בוטלה` : 'ההזמנה בוטלה ללא חיוב', 'ok');
        return true;
      } }]);
    const calc = () => {
      const kind = dl.querySelector('#po-k').value, win = dl.querySelector('#po-g').checked ? 30 : dl.querySelector('#po-h').checked ? 14 : 5;
      const free = kind === 'cancel' && before >= win, due = free ? 0 : t0.total, charge = Math.max(0, r2(due - Math.max(0, t0.paid)));
      dl.querySelector('#po-calc').innerHTML = `<p class="${free ? 'msg ok' : 'msg warn'}">${kind === 'noshow' ? 'אי הגעה' : `ביטול ${before} ימים לפני ההגעה`} · ביטול חינם עד ${win === 30 ? 'חודש' : win === 14 ? 'שבועיים' : '5 ימים'} לפני.<br>
        ${free ? '<b>ביטול ללא חיוב.</b>' : `לפי התקנון: <b>100% = ${U.money(due)}</b>. שולם ${U.money(t0.paid)}, אז לחיוב עכשיו: <b>${U.money(charge)}</b>.`}${free && t0.paid > 0 ? ` שולמו ${U.money(t0.paid)}: מחזירים אותם מ״ביטול / החזר״ בשורות התשלום.` : ''}</p>`;
      return { kind, charge };
    };
    dl.addEventListener('change', calc); calc();
  }
  // A charge line on the booking (damage, dinner, late check-out) or a reduction (minus). Kept as an
  // add-on line of the booking, so the total, the booking page and the reports all follow.
  function addLine(b, name, amount) {
    (b.addons ||= []).push({ lid: U.uid('l'), addonId: 'custom', name, mode: 'item', price: Math.round(amount * 100) / 100, qty: 1, adults: 0, children: 0, days: 1, adult: 0, child: 0 });
  }
  function lineDialog(amount0, after) {
    const b = B;
    const dl = dialog('הוספת חיוב להזמנה', `<p class="muted">למשל נזק, ארוחת ערב או יציאה מאוחרת. סכום ההזמנה יגדל, והיתרה לתשלום תתעדכן. להפחתה כותבים סכום במינוס.</p>
      <div class="fgrid"><label>על מה<input id="ln-name" list="ln-sug" placeholder="נזק / ארוחת ערב / יציאה מאוחרת"><datalist id="ln-sug"><option>נזק</option><option>ארוחת ערב</option><option>יציאה מאוחרת</option><option>מיני בר</option></datalist></label>
      <label>סכום (₪)<input type="number" id="ln-amt" step="0.01" value="${amount0 || ''}"></label></div><div id="ln-out"></div>`, [{ label: 'הוספה להזמנה', cls: 'pri', fn: () => {
        const name = dl.querySelector('#ln-name').value.trim(), amt = +dl.querySelector('#ln-amt').value, out = dl.querySelector('#ln-out');
        if (!name) { out.innerHTML = '<p class="msg err">חסר על מה החיוב.</p>'; return false; }
        if (!amt) { out.innerHTML = '<p class="msg err">חסר סכום.</p>'; return false; }
        addLine(b, name, amt);
        persist(`נוסף להזמנה: ${name} ${U.money(amt)}. סה״כ ההזמנה עכשיו ${U.money(Store.totals(b).total)}`);
        toast(`נוסף: ${name} ${U.money(amt)}`, 'ok'); if (after) setTimeout(after, 0); return true;
      } }]);
  }

  /* Replace an invoice, the money stays (wrong name, company number, VAT or wording). The old document
     gets a full credit note and a new one is issued on the same payments, with the same reference.
     Nothing is charged or refunded and the charges log gets no row, unless the new amount is lower and
     the manager chooses to refund the difference in the same step.
     SWAP_NEW: which document replaces a חשבונית מס/קבלה. 'invrec' = the credit cancels the whole
     document (invoice and receipt) and the new one is a full חשבונית מס/קבלה (iCount doc/cancel with
     refund_cc off). 'invoice' = only the invoice part is credited, the receipt stays, the new one is a
     חשבונית מס only. Waiting for the owner's accountant; practice only until then. */
  const SWAP_NEW = 'invrec';
  function swapDialog(i) {
    const b = B, p = b.payments[i], inv = docOf(b, i); if (!p || !inv || inv.doctype === 'refund') return;
    const idx = (inv.pays && inv.pays.length ? inv.pays : [inv.pay]), money = idx.reduce((t, k) => t + net(b, k), 0);
    const NEWT = inv.doctype === 'invoice' ? 'invoice' : SWAP_NEW, exempt0 = inv.vatExempt != null ? !!inv.vatExempt : !!b.vatExempt;
    const dl = dialog('החלפת חשבונית (הכסף נשאר)', `<p>החשבונית הקיימת: <b>${U.esc(DOCS[inv.doctype])} ${U.esc(inv.docnum)}</b> מ-${U.esc(inv.at)} · ${U.money(inv.amount)} · על שם ${U.esc(inv.toName || '')}${inv.idNo ? ` · ת״ז/ח״פ ${U.esc(inv.idNo)}` : ''}${inv.practice ? ` <button type="button" class="sm" data-pdoc="${inv.id}">לצפייה</button>` : ''}</p>
      <p class="muted">יופקו חשבונית זיכוי מלאה על ${U.esc(DOCS[inv.doctype])} ${U.esc(inv.docnum)} ו${U.esc(DOCS[NEWT])} חדשה על אותו תשלום ואותה אסמכתא. משנים רק שם, ת״ז/ח״פ, מע״מ ותיאור: <b>הכרטיס לא מזוכה</b>, ״שולם״ ו״נותר״ לא משתנים.</p>
      <div class="fgrid">
        <label>על שם<input id="sw-name" value="${U.esc(inv.toName || b.guest.name || '')}"></label>
        <label>ת״ז / ח״פ<input id="sw-id" value="${U.esc(inv.idNo || '')}" inputmode="numeric"></label>
        <label>מע״מ<select id="sw-vat">${opt({ 0: 'כולל מע״מ 18%', 1: 'פטור ממע״מ (תייר)' }, exempt0 ? 1 : 0)}</select></label>
        <label>סכום החשבונית החדשה (₪)<input type="number" id="sw-amt" value="${inv.amount}" max="${inv.amount}" step="0.01" readonly></label>
        <label class="chk full"><input type="checkbox" id="sw-chg"> לשנות גם את הסכום. <b>סכום נמוך יותר = החזר כסף לאורח</b> על ההפרש.</label>
        <label class="full">תיאור<input id="sw-desc" value="${U.esc(inv.description || '')}"></label>
      </div>
      <div id="sw-vatbox"></div><div id="sw-gap"></div><div id="sw-out"></div>`, [{ label: 'החלפה', cls: 'pri', fn: async () => {
        const q = x => dl.querySelector(x), out = q('#sw-out'), amt = q('#sw-chg').checked ? +q('#sw-amt').value : inv.amount;
        if (!(amt > 0) || amt > inv.amount) { out.innerHTML = `<p class="msg err">הסכום צריך להיות בין 1 ל-${U.money(inv.amount)}. הכסף לא השתנה, אז החשבונית החדשה לא יכולה להיות גבוהה יותר.</p>`; return false; }
        const toName = q('#sw-name').value.trim(); if (!toName) { out.innerHTML = '<p class="msg err">חסר שם.</p>'; return false; }
        const markB = q('#sw-mark') && q('#sw-mark').checked;
        const idNo = q('#sw-id').value.trim(), vatExempt = q('#sw-vat').value === '1', description = q('#sw-desc').value.trim() || inv.description, back = amt < inv.amount; // a lower invoice always gives the difference back, so the money and the documents match
        const mk = async (doctype, amount, extra) => {
          if (PR && b === B) return Object.assign({ id: U.uid('i'), doctype, amount, at: U.now(), docnum: 'תרגול-' + (++PR.docs), url: '', practice: true }, extra);
          const r = await M().icount.createDoc(b, amount, extra.method || '', { doctype, toName: extra.toName, idNo: extra.idNo, lines: extra.lines }); extra.alloc = r.allocation || r.allocation_number || r.invoice_reference_number || '';
          return Object.assign({ id: U.uid('i'), doctype, amount, at: U.now(), docnum: r.docnum, url: r.doc_url, practice: !!PR }, extra);
        };
        const lines = NEWT === 'invrec' ? (inv.lines ? inv.lines.map(l => Object.assign({}, l, { sum: Math.round(l.sum * amt / inv.amount * 100) / 100 })) : null) : null;
        if (lines && lines.length) { const d = Math.round((amt - lines.reduce((t, l) => t + l.sum, 0)) * 100) / 100; lines[lines.length - 1].sum += d; }
        const cn = await mk('refund', inv.amount, { pay: -1, pays: [], refDoc: inv.docnum, toName: inv.toName, idNo: inv.idNo, vatExempt: inv.vatExempt, method: inv.method, last4: inv.last4, payments: inv.payments,
          description: NEWT === 'invrec' ? `ביטול מלא של ${DOCS[inv.doctype]} ${inv.docnum} (החלפת חשבונית, הכסף נשאר)` : `זיכוי חלק החשבונית של ${DOCS[inv.doctype]} ${inv.docnum} (החלפת חשבונית, הקבלה נשארת)` });
        const nw = await mk(NEWT, amt, { pay: inv.pay, pays: idx.slice(), lines, toName, idNo, vatExempt, description, replaces: inv.id, refDoc: NEWT === 'invoice' && !inv.receipts ? inv.docnum : '', receipts: inv.receipts, method: inv.method, last4: inv.last4, payments: inv.payments });
        inv.cancelledBy = cn.id; inv.replacedBy = nw.id; cn.cancels = inv.id;
        b.invoices.push(cn, nw);
        let msg = `${DOCS[inv.doctype]} ${inv.docnum} בוטלה בחשבונית זיכוי ${cn.docnum} והוחלפה ב${DOCS[nw.doctype]} ${nw.docnum} (הכסף נשאר${amt < inv.amount ? `, הפרש ${U.money(inv.amount - amt)}` : ''})`;
        if (amt < inv.amount && back) {
          // The difference goes back on the payment of this row (a terminal charge back to its card).
          const d = r2(Math.min(inv.amount - amt, refundable(b, p))), card = isTerminal(p) || (/אשראי/.test(p.method) && p.last4);
          let ref = '';
          if (card && !(Mock.off && !PR)) { const r = await M().zcredit.chargeToken({ last4: p.last4 }, d, { kind: 'refund', refOrig: p.ref }); chargeLog('refund', d, { last4: p.last4 }, r.ReferenceNumber); ref = 'ZC-' + r.ReferenceNumber; }
          b.payments.push({ id: U.uid('p'), at: U.now(), amount: -d, method: card ? 'זיכוי אשראי' : `החזר ב${p.method}`, ref, of: p.id, note: `הפרש מהחלפת ${DOCS[inv.doctype]} ${inv.docnum}`, last4: card ? p.last4 : '' });
          msg += ` · הוחזרו ${U.money(d)} ${card ? 'לכרטיס ' + p.last4 : 'ב' + p.method}`;
        }
        if (markB && !!b.vatExempt !== vatExempt) { b.vatExempt = vatExempt; msg += vatExempt ? ' · ההזמנה סומנה כתייר פטור ממע״מ' : ' · בוטל סימון התייר בהזמנה'; }
        persist(msg + (PR ? ' (תרגול)' : ' (מדומה)'));
        toast(`הוחלפה: ${DOCS[nw.doctype]} ${nw.docnum}${PR ? ' (תרגול)' : ''}`, 'ok');
        return true;
      } }]);
    const gap = () => { const a = +dl.querySelector('#sw-amt').value, d = r2(inv.amount - a), box = dl.querySelector('#sw-gap');
      box.innerHTML = a > 0 && r2(d) > 0 ? `<p class="msg err">שימו לב: יוחזרו לאורח <b>${U.money(d)}</b> ${isTerminal(p) || p.last4 ? `לכרטיס •••• ${U.esc(p.last4)}` : `ב${U.esc(p.method)}`}, באותה פעולה. אם רק מתקנים שם או ת״ז, מורידים את הסימון ״לשנות גם את הסכום״.</p>` : ''; };
    // VAT: a choice of amount in one press, and whether the whole booking follows.
    const vatBox = () => {
      const ex = dl.querySelector('#sw-vat').value === '1', box = dl.querySelector('#sw-vatbox'), net0 = r2(inv.amount / 1.18);
      const amtBtns = ex && !exempt0 ? `<div class="btns"><span class="muted">הסכום:</span><button type="button" class="sm" data-swamt="${inv.amount}">אותו סכום, בלי מע״מ (${U.money(inv.amount)})</button><button type="button" class="sm" data-swamt="${net0}">להוריד את המע״מ (${U.money(net0)}, מחזיר ${U.money(r2(inv.amount - net0))} לאורח)</button></div>` : '';
      const mark = ex !== !!b.vatExempt ? `<label class="chk"><input type="checkbox" id="sw-mark" ${ex ? 'checked' : ''}> ${ex ? 'לסמן את כל ההזמנה כתייר פטור ממע״מ? (סה״כ ההזמנה והיתרה יתעדכנו)' : 'לבטל את סימון התייר בהזמנה? (סה״כ ההזמנה יחזור לכלול מע״מ)'}</label>` : '';
      box.innerHTML = amtBtns + mark;
    };
    dl.addEventListener('change', e => { if (e.target.id === 'sw-vat') vatBox(); });
    const chg = on => { const a = dl.querySelector('#sw-amt'); dl.querySelector('#sw-chg').checked = on; a.readOnly = !on; if (!on) a.value = inv.amount; gap(); };
    dl.addEventListener('change', e => { if (e.target.id === 'sw-chg') chg(e.target.checked); });
    dl.addEventListener('click', e => { const x = e.target.closest('[data-swamt]'); if (x) { chg(+x.dataset.swamt !== inv.amount); dl.querySelector('#sw-amt').value = x.dataset.swamt; gap(); } });
    dl.addEventListener('input', e => { if (e.target.id === 'sw-amt') gap(); });
    const pv = dl.querySelector('[data-pdoc]'); if (pv) pv.addEventListener('click', () => docView(inv));
  }

  // The document as printed: business details on top, the customer, lines and VAT.
  function docHtml(inv) {
    const biz = ShavitCore.business(Store.state.settings), credit = inv.doctype === 'refund', sign = credit ? -1 : 1;
    const exempt = inv.vatExempt != null ? !!inv.vatExempt : !!B.vatExempt, vat = exempt ? 0 : Math.round(inv.amount * 18 / 118 * 100) / 100, m2 = n => '₪' + (sign * n).toLocaleString('he-IL', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    return `<div class="pdoc-h"><div><b>${U.esc(biz.name)}</b><br><small>עוסק מורשה ${U.esc(biz.osek)}<br>${U.esc(biz.address)}<br>טל׳ <bdi dir="ltr">${U.esc(biz.phone)}</bdi></small></div><div><b>${U.esc(DOCS[inv.doctype])}</b><br><small>מספר ${U.esc(inv.docnum)} · ${U.esc(inv.at)}${inv.refDoc ? `<br>עבור מסמך ${U.esc(inv.refDoc)}` : ''}${inv.alloc ? `<br><b>מספר הקצאה: <bdi dir="ltr">${U.esc(inv.alloc)}</bdi></b>` : ''}</small></div></div>
      ${allocMissing(inv) ? `<p class="msg err"><b>חסר מספר הקצאה.</b> ${ALLOC_WHY}</p>` : ''}
      <p>לכבוד: <b>${U.esc(inv.toName)}</b> · ${inv.idNo ? `ת״ז/ח״פ ${U.esc(inv.idNo)}` : '<span class="muted">בלי ת״ז/ח״פ</span>'}</p>
      ${inv.doctype === 'receipt' ? `<p>${U.esc(inv.description)} · <b>${m2(inv.amount)}</b></p>` : `<table class="ptab"><thead><tr><th>תיאור</th><th>סכום</th></tr></thead><tbody>
        <tr><td>${U.esc(inv.description)}</td><td>${m2(inv.amount)}</td></tr>
        <tr><td class="muted">לפני מע״מ</td><td class="muted">${m2(inv.amount - vat)}</td></tr>
        <tr><td class="muted">${exempt ? 'פטור ממע״מ (תייר)' : 'מע״מ 18%'}</td><td class="muted">${m2(vat)}</td></tr>
        <tr><td><b>סה״כ</b></td><td><b>${m2(inv.amount)}</b></td></tr></tbody></table>`}
      ${inv.manual && !(inv.receipts || []).length ? '<p class="muted">טרם התקבל תשלום על החשבונית. כשיגיע, תופק עליו קבלה.</p>' : ''}${inv.receipts && inv.receipts.length ? `<h4>התשלום התקבל בקבלות</h4><table class="ptab"><tbody>${inv.receipts.map(id => B.invoices.find(x => x.id === id)).filter(Boolean).map(r => `<tr><td>${U.esc(DOCS.receipt)} ${U.esc(r.docnum)} · ${U.esc(r.lines.map(l => (LINES[l.k] === 'אחר' ? l.method : LINES[l.k]) + (l.last4 ? ' •••• ' + l.last4 : '')).join(' + '))}</td><td>${m2(r.amount)}</td></tr>`).join('')}</tbody></table>` : inv.lines && inv.lines.length ? `<h4>אמצעי התשלום</h4><table class="ptab"><tbody>${inv.lines.map(l => `<tr><td>${U.esc(LINES[l.k] === 'אחר' ? l.method : LINES[l.k])}${l.last4 ? ` •••• ${U.esc(l.last4)}` : ''}${l.payments > 1 ? ` · ${l.payments} תשלומים` : ''}${l.ref ? ` · אסמכתא ${U.esc(l.ref)}` : ''}${l.day ? ` · ${U.esc(U.dm(l.day))}` : ''}${l.payers && l.payers.length ? ` <small class="muted">(${U.esc(l.payers.join(', '))})</small>` : ''}</td><td>${m2(l.sum)}</td></tr>`).join('')}</tbody></table>`
        : inv.doctype === 'invoice' ? '' : `<p>${credit ? 'הוחזר' : 'התקבל'}: ${U.esc(inv.method)}${inv.last4 ? ` · כרטיס •••• ${U.esc(inv.last4)}` : ''}${inv.payments > 1 ? ` · ${inv.payments} תשלומים` : ''} · ${m2(inv.amount)}</p>`}
      ${!credit && inv.doctype !== 'receipt' && B.invoices.includes(inv) && docsBefore(B, inv).length ? (() => { const pv = docsBefore(B, inv), sum = pv.reduce((x, v) => x + signed(v), 0); return `<p class="prev">${pv.map(v => v.doctype === 'refund' ? `הוחזר קודם: ${U.money(v.amount)}, ${U.esc(DOCS.refund)} מס׳ ${U.esc(v.docnum)}` : `שולם קודם: ${U.money(v.amount)}, ${U.esc(DOCS[v.doctype])} מס׳ ${U.esc(v.docnum)}`).join('<br>')}<br><b>סה״כ שולם לפני המסמך הזה: ${U.money(sum)}</b> · במסמך הזה: ${U.money(inv.amount)} · ביחד: ${U.money(sum + inv.amount)}</p>`; })() : ''}
      ${!credit && inv.doctype !== 'receipt' && B.invoices.includes(inv) ? (() => { const t = Store.totals(B); return `<p class="muted">סה״כ ההזמנה ${U.money(t.total)} · שולם עד כה ${U.money(t.paid)} · נותר ${U.money(Math.max(0, t.balance))}</p>`; })() : ''}`;
  }
  // What came back from iCount, as the guest and the accountant would see it (practice only).
  function docView(inv) {
    const b = B, ch = b.guest.phone ? 'whatsapp' : 'email', to = ch === 'email' ? b.guest.email : b.guest.phone;
    dialog(`${DOCS[inv.doctype]} ${inv.docnum}`, `<div class="pdoc">
      <p class="msg warn">מסמך תרגול. כך ייראה המסמך שיחזור מ-iCount, אבל הוא לא הופק באמת.</p>${docHtml(inv)}</div>`, [
      { label: 'הדפסה', fn: () => {
        const w = window.open('', '_blank'); if (!w) { toast('הדפדפן חסם חלון חדש', 'err'); return false; }
        w.document.write(`<!DOCTYPE html><html lang="he" dir="rtl"><head><meta charset="utf-8"><title>${U.esc(DOCS[inv.doctype])} ${U.esc(inv.docnum)}</title><style>body{font:15px/1.5 system-ui,Arial;max-width:720px;margin:24px auto;padding:0 16px}.pdoc-h{display:flex;justify-content:space-between;border-bottom:2px solid #333;padding-bottom:10px;margin-bottom:12px}table{width:100%;border-collapse:collapse}td,th{border-bottom:1px solid #ddd;padding:6px;text-align:right}.muted{color:#666}.warn{border:1px dashed #c80;padding:6px;margin-bottom:12px}</style></head><body><p class="warn">מסמך תרגול, לא הופק באמת</p>${docHtml(inv)}<script>print()<\/script></body></html>`);
        w.document.close(); return false;
      } },
      { label: `שליחה לאורח ב${CH[ch]}`, fn: async () => {
        if (!(await send(ch, to, `שלום ${first()}, מצורפת ${DOCS[inv.doctype]} ${inv.docnum} מצימרים שביט.`, 'document', `${DOCS[inv.doctype]} · צימרים שביט`))) return false;
        persist(`${DOCS[inv.doctype]} ${inv.docnum} ״נשלחה״ ל${b.guest.name} ב${CH[ch]} (מדומה)`); toast(`המסמך ״נשלח״ ב${CH[ch]}${PR ? ' (תרגול, לא יצא באמת)' : ' (מדומה)'}`, 'ok'); return true;
      } }]);
  }

  async function act(x, btn) {
    if (x === 'practice-on') { PR = { docs: 0 }; B = JSON.parse(JSON.stringify(B)); PANEL = null; render(); toast('מצב תרגול: שום דבר לא נשמר ולא נשלח', 'ok'); return; }
    if (x === 'practice-off') { const id = B.id; PR = null; B = Store.get(id); PANEL = null; render(); toast('יצאת מהתרגול. ההזמנה חזרה למצבה האמיתי', 'ok'); return; }
    if (x === 'refund') { refundDialog(+btn.dataset.i); return; }
    if (x === 'swap') { swapDialog(+btn.dataset.i); return; }
    if (x === 'addline') { lineDialog(); return; }
    if (x === 'policy') { policyDialog(); return; }
    if (x === 'depset') { depositDialog(); return; }
    if (x === 'chkunk') { // a charge with no answer: ask the clearing company (practice/demo: not found)
      const c = B.charges.find(v => v.id === btn.dataset.id); if (!c) return;
      if (Mock.off && !PR) return toast('בדיקה מול Z-Credit תעבוד כשהחיבור יופעל. בינתיים בודקים ברשימת העסקאות של Z-Credit.', 'err');
      c.ok = false; c.unknown = false; c.reason = 'נבדק מול חברת הסליקה: העסקה לא עברה';
      persist('נבדק מול חברת הסליקה: החיוב שלא ענה לא עבר, אפשר לנסות שוב (מדומה)'); toast('נבדק: החיוב לא עבר. אפשר לחייב שוב', 'ok'); return;
    }
    if (x === 'samplecard') { // practice only: a saved sample card without any form
      if (!PR) return;
      const n = (B.cards || []).length, last4 = ['4580', '1111', '2222', '3333'][n % 4];
      const c = { id: U.uid('c'), token: 'tok_practice_' + U.uid(''), last4, exp: '1229', holder: B.guest.name, idNo: B.guest.idNo || '', brand: 'Visa', at: U.now() };
      (B.cards ||= []).push(c); chargeLog('verify', 0, c, '');
      persist(`נוסף כרטיס דוגמה שמור ${last4} (תרגול)`); toast(`כרטיס דוגמה •••• ${last4} נשמר (תרגול)`, 'ok'); return;
    }
    if (x === 'pedit') { editPay(+btn.dataset.i); return; }
    if (x === 'pdel') { delPay(+btn.dataset.i); return; }
    if (x === 'docall') { docAllDialog(); return; }
    if (x === 'mandoc') { manDocDialog(); return; }
    if (x === 'feeset') { feeDialog(); return; }
    if (x === 'docone') { const i = +btn.dataset.i; const dl = dialog('חשבונית על תשלום אחד', bigLeft(B) + docBox(i)); wireDocBox(dl); return; }
    if (x === 'pcheckout') {
      const msg = await checkoutDocs(B); B.status = 'checkedout'; persist('בוצע צ׳ק אאוט (תרגול)');
      const over = -Store.totals(B).balance, pi = over > 0 ? B.payments.map((p, k) => k).filter(k => refundable(B, B.payments[k]) > 0).pop() : undefined;
      const pend = pendingIdx(B).length;
      dialog('צ׳ק אאוט', `${bigLeft(B)}<p class="${/שימו לב/.test(msg) ? 'msg err' : 'msg ok'}">${U.esc(msg || 'אין תשלומים שמחכים לחשבונית.')}</p>`,
        [].concat(pi !== undefined ? [{ label: `החזר עכשיו (${U.money(Math.min(over, refundable(B, B.payments[pi])))})`, cls: 'pri', fn: () => { setTimeout(() => refundDialog(pi, over), 0); return true; } }] : [],
          pend ? [{ label: 'הפקת חשבונית לממתינים', cls: pi === undefined ? 'pri' : '', fn: () => { setTimeout(docAllDialog, 0); return true; } }] : [],
          openHolds(B).length ? [{ label: `שחרור ${openHolds(B).length > 1 ? 'כל המסגרות' : 'המסגרת'} (${U.money(openHolds(B).reduce((x, h) => x + h.amount, 0))})`, fn: () => {
            for (const h of openHolds(B)) { h.closed = 'שוחררה בצ׳ק אאוט ' + U.now(); chargeLog('release', h.amount, { last4: h.last4 }, h.ref); }
            persist('המסגרות שוחררו בצ׳ק אאוט (מדומה)'); toast('המסגרות שוחררו', 'ok'); return true; } }] : []));
      return;
    }
    if (x === 'pdoc') { const inv = B.invoices.find(v => v.id === btn.dataset.id); if (inv) docView(inv); return; }
    const b = B;
    if (x === 'charge') {
      const amt = +val('#c-amt'), n = +val('#c-n'), type = +val('#c-type'), cid = val('#c-card');
      if (!(amt > 0)) return toast('סכום לא תקין', 'err');
      if (n > 1 && type === 1) return toast('לתשלומים בוחרים ״תשלומים שווים״ או ״קרדיט״', 'err');
      if (blockUnknown(b, root.querySelector('#c-out'))) return;
      if (cid !== 'new' ? !sureCharge(b, amt, (card(cid) || {}).last4 || '', root.querySelector('#c-out')) : !overCheck(b, amt, root.querySelector('#c-out'))) return;
      if (cid === 'new' && Store.remote && Mock.off && !PR) return securePage(amt, n, type, btn);
      if (cid === 'new' && demoMode()) {
        const keepCard = !!val('#c-save');
        const c = await demoCard({ title: 'חיוב חד פעמי · הזנת כרטיס', amount: amt, payments: n, holder: b.guest.name,
          onFail: k => { chargeLog('charge', amt, null, '', { ok: false, unknown: k === 'tech', reason: FAILTXT(k), payments: n }); persist(); } });
        if (!c) return;
        const r = await M().zcredit.callback(b, amt, false);
        if (keepCard && !Store.cards(b).some(x => x.last4 === c.last4)) b.cards.push({ id: U.uid('c'), token: 'tok_demo_' + U.uid(''), last4: c.last4, exp: c.exp, holder: c.holder, idNo: c.idNo, brand: c.brand, at: U.now() });
        chargeLog('charge', amt, c, r.ReferenceNumber, { payments: n });
        recordPay({ amount: amt, method: 'אשראי', ref: 'ZC-' + r.ReferenceNumber, payments: n, last4: c.last4 });
        persist(`חיוב ${U.money(amt)} בכרטיס ${c.last4}${n > 1 ? ` ב-${n} תשלומים` : ''} (דמו)`);
        afterCharge({ amount: amt, last4: c.last4, ref: r.ReferenceNumber, n }); return;
      }
      if (cid === 'new') {
        const r = await M().zcredit.createSession(b, amt, 'deposit');
        chargeLog('session', amt, null, r.Data.SessionId.slice(0, 10), { payments: n });
        root.querySelector('#c-out').innerHTML = `<div class="session"><p>נוצר עמוד תשלום מאובטח על ${U.money(amt)}${n > 1 ? ` ב-${n} תשלומים` : ''}:</p><code dir="ltr">${U.esc(r.Data.SessionUrl)}</code>
          <div class="btns"><button class="pri" data-x="sessok" data-amt="${amt}" data-n="${n}">סימולציה: התשלום הצליח</button><button class="ghost" data-x="sessfail">סימולציה: נכשל</button></div></div>`;
        Store.keep(B); Store.save(); return;
      }
      const c = card(cid);
      const r = await M().zcredit.chargeToken(c, amt, { payments: n, creditType: type, holder: c.holder });
      chargeLog('charge', amt, c, r.ReferenceNumber, { payments: n });
      recordPay({ amount: amt, method: 'אשראי', ref: 'ZC-' + r.ReferenceNumber, payments: n, last4: c.last4 });
      persist(`חיוב ${U.money(amt)} בכרטיס ${c.last4}${n > 1 ? ` ב-${n} תשלומים` : ''} (מדומה)`);
      if (demoMode()) afterCharge({ amount: amt, last4: c.last4, ref: r.ReferenceNumber, n }); else toast('החיוב עבר (מדומה)', 'ok');
      return;
    }
    if (x === 'schrun' || x === 'schdel') {
      const sc = (b.scheduled || []).find(v => v.id === btn.dataset.id); if (!sc) return;
      if (x === 'schdel') { sc.status = 'cancelled'; persist(`בוטל החיוב המתוזמן ${U.money(sc.amount)}`); return; }
      const c = card(sc.cardId); if (!c) return toast('הכרטיס השמור נמחק', 'err');
      const bal = Math.max(0, Store.totals(b).balance);
      if (bal <= 0) { sc.status = 'cancelled'; persist(`החיוב המתוזמן ${U.money(sc.amount)} בוטל: ההזמנה כבר שולמה`); return toast('ההזמנה כבר שולמה, אז החיוב המתוזמן בוטל ולא חויב כלום', 'err'); }
      if (blockUnknown(b, null)) return;
      if (!sureCharge(b, sc.amount, c.last4, null)) return;
      const r = await M().zcredit.chargeToken(c, sc.amount, { holder: c.holder });
      chargeLog('charge', sc.amount, c, r.ReferenceNumber);
      recordPay({ amount: sc.amount, method: 'אשראי', ref: 'ZC-' + r.ReferenceNumber, last4: c.last4 });
      sc.status = 'done';
      persist(`בוצע החיוב המתוזמן ${U.money(sc.amount)} בכרטיס ${c.last4} (מדומה)`);
      afterCharge({ amount: sc.amount, last4: c.last4, ref: r.ReferenceNumber }); return;
    }
    if (x === 'sessok') {
      const amt = +btn.dataset.amt, n = +btn.dataset.n;
      const r = await M().zcredit.callback(b, amt, false);
      chargeLog('charge', amt, { last4: r.CardNum }, r.ReferenceNumber, { payments: n });
      recordPay({ amount: amt, method: 'אשראי', ref: 'ZC-' + r.ReferenceNumber, payments: n, last4: r.CardNum });
      persist(`התקבל תשלום ${U.money(amt)} בעמוד המאובטח (מדומה)`); toast('התשלום התקבל (מדומה)', 'ok'); return;
    }
    if (x === 'sessfail') { root.querySelector('#c-out').innerHTML = '<p class="msg err">התשלום נכשל (סימולציה). לא חויב כלום.</p>'; return; }
    if (x === 'verify') {
      const holder = val('#v-name').trim(); if (!holder) return toast('צריך שם בעל הכרטיס', 'err');
      if (demoMode()) {
        const d = await demoCard({ title: 'אימות ושמירת אשראי', holder });
        if (!d) return;
        const c = { id: U.uid('c'), token: 'tok_demo_' + U.uid(''), last4: d.last4, exp: d.exp, holder: d.holder || holder, idNo: d.idNo || val('#v-id').trim(), brand: d.brand, at: U.now() };
        b.cards.push(c); chargeLog('verify', 0, c, '', { probe: PROBE });
        persist(`נבדק ונשמר כרטיס ${c.last4}: מסגרת ${U.money(PROBE)} נתפסה ושוחררה (${PR ? 'תרגול' : 'דמו'})`); toast(`הכרטיס •••• ${c.last4} נשמר. עכשיו אפשר לחייב אותו מ״כרטיסים שמורים״`, 'ok'); return;
      }
      const r = await M().zcredit.verifyCard(holder);
      const c = { id: U.uid('c'), token: r.Token, last4: r.CardNum, exp: r.ExpDate_MMYY, holder, idNo: val('#v-id').trim(), brand: r.CardName, at: U.now() };
      b.cards.push(c); chargeLog('verify', 0, c, '');
      persist(`נבדק ונשמר כרטיס ${c.last4} (מדומה)`); toast(`הכרטיס •••• ${c.last4} נשמר (מדומה)`, 'ok'); return;
    }
    if (x === 'request') {
      const req = { id: U.uid('r'), kind: 'pay', at: U.now(), name: val('#r-name'), amount: +val('#r-amt'), maxPayments: +val('#r-n'), creditType: +val('#r-type'), doctype: val('#r-doc'), toName: val('#r-to'), idNo: val('#r-idno'), description: val('#r-desc'), channel: val('#r-ch'), status: 'open' };
      if (!(req.amount > 0)) return toast('סכום לא תקין', 'err');
      if (!overCheck(b, req.amount, root.querySelector('#r-out'))) return;
      const ex = val('#r-exp'), rm = val('#r-rem');
      if (ex === 'arrival' && b.from) req.expires = new Date(b.from + 'T23:59:00+02:00').toISOString();
      else if (ex !== 'none') req.expires = new Date(Date.now() + ex * 864e5).toISOString();
      if (rm === 'm1') req.remindAt = new Date(Date.now() + 60e3).toISOString();
      else if (+rm > 0) req.remindAt = new Date(Date.now() + rm * 864e5).toISOString();
      req.sentAt = stamp();
      req.to = req.channel === 'email' ? val('#r-email') : val('#r-phone');
      const link = Store.payUrl(b, 'deposit') + '&r=' + req.id;
      const ok = await send(req.channel, req.to, `שלום ${first()}, בקשת תשלום מצימרים שביט: ${U.money(req.amount)}${req.maxPayments > 1 ? ` (אפשר עד ${req.maxPayments} תשלומים)` : ''}. ${req.description}. לתשלום מאובטח: ${link}`, 'payment_request', 'בקשת תשלום · צימרים שביט');
      if (!ok) return;
      b.requests.push(req);
      persist(`נשלחה בקשת תשלום ${U.money(req.amount)} ב${CH[req.channel]} (מדומה)`); toast(`בקשת התשלום ״נשלחה״ ב${CH[req.channel]} (מדומה)`, 'ok'); return;
    }
    if (x === 'guarantee') {
      const ch = val('#g-ch'), to = ch === 'email' ? val('#g-email') : val('#g-phone');
      const ok = await send(ch, to, `שלום ${first()}, כדי להשלים את ההזמנה בצימרים שביט (${U.dm(b.from)} עד ${U.dm(b.to)}) נבקש פרטי כרטיס אשראי לביטחון. לא יבוצע חיוב. להזנה מאובטחת: ${Store.payUrl(b, 'guarantee')}`, 'card_guarantee_request', 'כרטיס אשראי לביטחון · צימרים שביט');
      if (!ok) return;
      const greq = { id: U.uid('r'), kind: 'guarantee', at: U.now(), name: val('#g-name'), to, channel: ch, status: 'open' };
      const gx = val('#g-exp'), gr = val('#g-rem');
      if (gx === 'arrival' && b.from) greq.expires = new Date(b.from + 'T23:59:00+02:00').toISOString(); else if (gx !== 'none') greq.expires = new Date(Date.now() + gx * 864e5).toISOString();
      if (gr === 'm1') greq.remindAt = new Date(Date.now() + 60e3).toISOString(); else if (+gr > 0) greq.remindAt = new Date(Date.now() + gr * 864e5).toISOString();
      b.requests.push(greq);
      b.cardRequest = { at: U.now() };
      persist(`נשלחה בקשת אשראי לביטחון ב${CH[ch]} (מדומה)`); toast('הבקשה ״נשלחה״ (מדומה)', 'ok'); return;
    }
    if (x === 'manual') return manualDialog(b, text => persist(text));
  }

  async function reqAct(a, id, auto = false) {
    const b = B, r = b.requests.find(x => x.id === id); if (!r) return;
    if (a === 'cancel') {
      confirmDlg('לבטל את הבקשה?', `הלינק ששלחתם ל${U.esc(r.name || 'אורח')} יפסיק לעבוד${r.kind === 'guarantee' ? '' : ` והאורח לא יוכל לשלם בו ${U.money(r.amount)}`}. אפשר לשלוח בקשה חדשה אחר כך.`, 'ביטול הבקשה', () => { r.status = 'cancelled'; r.closedAt = U.now(); persist('בקשה בוטלה'); toast('הבקשה בוטלה', 'ok'); });
      return;
    }
    if (a === 'resend') {
      const text = r.kind === 'guarantee' ? `תזכורת: נשמח לפרטי אשראי לביטחון להזמנה בצימרים שביט: ${Store.payUrl(b, 'guarantee')}` : `תזכורת: בקשת תשלום ${U.money(r.amount)} מצימרים שביט: ${Store.payUrl(b, 'deposit')}&r=${r.id}`;
      if (await send(r.channel, r.to, text, 'request_reminder', 'תזכורת · צימרים שביט')) { r.at = U.now(); r.reminded = (r.reminded || 0) + 1; persist(auto ? `נשלחה תזכורת אוטומטית ל${r.name || 'אורח'} ב${CH[r.channel]} (מדומה)` : `הבקשה נשלחה שוב ב${CH[r.channel]} (מדומה)`); toast(auto ? `${r.name || 'האורח'} לא שילם עדיין, אז ״נשלחה״ לו תזכורת אוטומטית` : 'נשלח שוב (מדומה)', 'ok'); }
      return;
    }
    if (a === 'done') {
      // Demo: what the guest does behind the link, with the card fields.
      const d = demoMode() ? await demoCard(r.kind === 'guarantee' ? { title: 'מה שהאורח רואה: כרטיס לביטחון', hold: true, holder: r.name, guest: { b } } : { title: 'מה שהאורח רואה: תשלום', amount: r.amount, payments: r.maxPayments > 1 ? Math.min(r.maxPayments, 3) : 1, holder: r.name, guest: { b } }) : {};
      if (!d) return;
      if (d.terms) r.termsAt = d.terms;
      if (r.kind === 'guarantee') {
        const res = await M().zcredit.callback(b, 1, true);
        if (d.last4) Object.assign(res, { CardNum: d.last4, ExpDate_MMYY: d.exp });
        b.card = { token: res.Token, last4: res.CardNum, exp: res.ExpDate_MMYY, holder: r.name, at: U.now() };
        chargeLog('hold', 0, b.card, res.ReferenceNumber, Object.assign({ closed: 'J5 לביטחון, בלי חיוב' }, d.last4 ? { probe: PROBE } : {}));
        r.status = 'paid'; persist(`האורח הזין כרטיס ביטחון ${res.CardNum} (מדומה)`); return;
      }
      const n = r.maxPayments > 1 ? Math.min(r.maxPayments, 3) : 1;
      const res = await M().zcredit.callback(b, r.amount, false);
      if (d.last4) res.CardNum = d.last4;
      chargeLog('charge', r.amount, { last4: res.CardNum }, res.ReferenceNumber, { payments: n });
      await addPayment({ amount: r.amount, method: 'אשראי', ref: 'ZC-' + res.ReferenceNumber, payments: n, last4: res.CardNum }, r.doctype, { toName: r.toName, idNo: r.idNo, description: r.description });
      r.status = 'paid';
      persist(`האורח שילם ${U.money(r.amount)} דרך בקשת התשלום (מדומה)`); toast('התשלום התקבל והמסמך הופק (מדומה)', 'ok');
    }
  }

  function cardAct(a, id) {
    const b = B, c = card(id); if (!c) return;
    if (a === 'del') { b.cards = b.cards.filter(x => x.id !== id); persist(`נמחק הכרטיס ${c.last4}`); return; }
    if (a === 'refund') { // a refund is always against one charge, and never more than what is left of it
      const list = b.payments.map((p, i) => i).filter(i => isTerminal(b.payments[i]) && b.payments[i].last4 === c.last4 && refundable(b, b.payments[i]) > 0);
      if (!list.length) { toast(`אין בכרטיס •••• ${c.last4} חיוב שאפשר לזכות`, 'err'); return; }
      if (list.length === 1) return refundDialog(list[0]);
      const dl = dialog(`זיכוי לכרטיס •••• ${c.last4}`, `<p>על איזה חיוב?</p><div class="btns col">${list.map(i => { const p = b.payments[i]; return `<button type="button" data-rf="${i}">${U.esc(p.at)} · ${U.money(p.amount)} (אפשר לזכות עד ${U.money(refundable(b, p))})</button>`; }).join('')}</div>`);
      dl.addEventListener('click', e => { const x = e.target.closest('[data-rf]'); if (x) { dl.close(); refundDialog(+x.dataset.rf); } });
      return;
    }
    const t = Store.totals(b);
    const title = { charge: `חיוב כרטיס •••• ${c.last4}`, hold: `תפיסת מסגרת בכרטיס •••• ${c.last4}` }[a];
    const dl = dialog(title, `<div class="fgrid">
        <label>סכום (₪)<input type="number" id="d-amt" value="${a === 'hold' ? 500 : Math.max(0, t.balance)}"></label>
        ${a === 'charge' ? `<label>מספר תשלומים<select id="d-n">${nums(12, 1)}</select></label>` : ''}
      </div>${a === 'hold' ? '<p class="muted">תפיסת מסגרת (J5) שומרת את הסכום בכרטיס בלי לחייב. אחר כך אפשר לחייב ממנה או לשחרר.</p>' : ''}<div id="d-out"></div>`,
    [{ label: { charge: 'חיוב', hold: 'תפיסת מסגרת' }[a], cls: 'pri', fn: async () => {
      const amt = +dl.querySelector('#d-amt').value;
      if (!(amt > 0)) { toast('סכום לא תקין', 'err'); return false; }
      if (a === 'charge') {
        if (blockUnknown(b, dl.querySelector('#d-out'))) return false;
        if (!sureCharge(b, amt, c.last4, dl.querySelector('#d-out'))) return false;
        const n = +dl.querySelector('#d-n').value;
        const r = await M().zcredit.chargeToken(c, amt, { payments: n, holder: c.holder });
        chargeLog('charge', amt, c, r.ReferenceNumber, { payments: n });
        recordPay({ amount: amt, method: 'אשראי', ref: 'ZC-' + r.ReferenceNumber, payments: n, last4: c.last4 });
        persist(`חיוב ${U.money(amt)} בכרטיס ${c.last4} (מדומה)`);
        if (demoMode()) { setTimeout(() => afterCharge({ amount: amt, last4: c.last4, ref: r.ReferenceNumber, n }), 0); return true; }
      } else if (a === 'hold') {
        const r = await M().zcredit.chargeToken(c, amt, { kind: 'hold', holder: c.holder });
        chargeLog('hold', amt, c, r.ReferenceNumber);
        persist(`תפיסת מסגרת ${U.money(amt)} בכרטיס ${c.last4} (מדומה)`);
      }
      toast('בוצע (מדומה)', 'ok'); return true;
    } }]);
  }

  async function holdAct(a, id) {
    const b = B, h = b.charges.find(x => x.id === id); if (!h || h.closed) return;
    const c = Store.cards(b).find(x => x.last4 === h.last4) || { last4: h.last4 };
    if (a === 'release') {
      confirmDlg('לשחרר את המסגרת?', `${U.money(h.amount)} בכרטיס •••• ${U.esc(h.last4)} ישוחררו, ולא יהיה אפשר לחייב מהם.`, 'שחרור', () => { h.closed = 'שוחררה ' + U.now(); chargeLog('release', h.amount, c, h.ref); persist(`שוחררה מסגרת ${U.money(h.amount)} (מדומה)`); });
      return;
    }
    // Charge from the hold: choose how much (up to the hold, normally up to what is left to pay);
    // the rest of the hold is released.
    const bal = Math.max(0, Store.totals(b).balance), def = Math.min(h.amount, bal);
    const dl = dialog('חיוב מתוך המסגרת', `<p>מסגרת של <b>${U.money(h.amount)}</b> בכרטיס •••• ${U.esc(h.last4)}, נתפסה ${U.dm(holdDay(h))}. נשאר לשלם בהזמנה: <b>${U.money(bal)}</b>.</p>
      ${holdStale(h) ? `<p class="msg err">המסגרת נתפסה לפני יותר מ-${HOLD_DAYS} ימים וכנראה כבר פגה. החיוב ממנה עלול להיכשל, ואז מחייבים את הכרטיס השמור רגיל.</p>` : ''}
      <p class="muted">גובים יותר מהיתרה (נזק, ארוחה)? קודם מוסיפים את החיוב להזמנה: <button type="button" class="sm" data-addline="1">+ הוספת חיוב להזמנה</button></p>
      <div class="fgrid"><label>סכום לחיוב (₪)<input type="number" id="h-amt" value="${def}" max="${h.amount}"></label></div>
      <p class="muted">מה שלא יחויב ישוחרר מהמסגרת.</p><div id="h-out"></div>`, [{ label: 'חיוב', cls: 'pri', fn: async () => {
        const amt = +dl.querySelector('#h-amt').value, out = dl.querySelector('#h-out');
        if (!(amt > 0) || amt > h.amount) { out.innerHTML = `<p class="msg err">הסכום צריך להיות בין 1 ל-${U.money(h.amount)}.</p>`; return false; }
        if (blockUnknown(b, out) || !overCheck(b, amt, out)) return false;
        const r = await M().zcredit.chargeToken(c, amt, { refOrig: h.ref, holder: c.holder });
        h.closed = `חויבו ${U.money(amt)}${amt < h.amount ? `, שוחררו ${U.money(h.amount - amt)}` : ''} · ${U.now()}`;
        chargeLog('capture', amt, c, r.ReferenceNumber);
        if (amt < h.amount) chargeLog('release', h.amount - amt, c, h.ref);
        recordPay({ amount: amt, method: 'אשראי', ref: 'ZC-' + r.ReferenceNumber, last4: c.last4 });
        persist(`חויבו ${U.money(amt)} מתוך המסגרת (מדומה)`);
        if (demoMode()) setTimeout(() => afterCharge({ amount: amt, last4: c.last4, ref: r.ReferenceNumber }), 0);
        return true;
      } }]);
    dl.addEventListener('click', e => { if (e.target.closest('[data-addline]')) { dl.close(); lineDialog(0, () => holdAct('capture', id)); } });
  }
  const openHolds = b => (b.charges || []).filter(x => x.kind === 'hold' && !x.closed && x.amount > 0);
  // A J5 hold lasts only a few days at the card company (often about 5; it depends on the card).
  const HOLD_DAYS = 5;
  const holdDay = h => h.day || (m => m ? `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}` : U.today())(String(h.at || '').match(/^(\d{1,2})\.(\d{1,2})\.(\d{4})/));
  const holdUntil = h => U.add(holdDay(h), HOLD_DAYS);
  const holdStale = h => U.today() > holdUntil(h);

  /* Manual payment: method, currency with exchange rate, and the document to issue. Used here and on the booking page. */
  // Manual payment (cash, cheque, transfer, Bit…): only recorded here. The document is a second
  // step: right after, or later together with other payments. Used here and on the booking page.
  const METHODS = ['מזומן', 'אשראי', 'ביט', 'העברה בנקאית', 'צ׳ק'];
  function payForm(b, p) {
    const t = Store.totals(b), day = p ? (p.day || '') : U.today();
    return `<div class="fgrid">
      <label>סכום<input type="number" id="mp-amt" value="${p ? (p.orig || p.amount) : Math.max(0, t.balance)}"></label>
      <label>מטבע<select id="mp-cur">${opt({ ILS: '₪ שקל', USD: '$ דולר', EUR: '€ יורו' }, p ? p.currency || 'ILS' : 'ILS')}</select></label>
      <label>שער<input type="number" step="0.01" id="mp-rate" value="${p ? p.rate || 1 : 1}" ${!p || !p.currency || p.currency === 'ILS' ? 'disabled' : ''}></label>
      <label>אמצעי תשלום<select id="mp-m">${METHODS.map(m => `<option ${p && p.method === m ? 'selected' : ''}>${m}</option>`).join('')}</select></label>
      <label>אסמכתא / מספר צ׳ק<input id="mp-ref" value="${U.esc(p ? p.ref || '' : '')}"></label>
      <label>תאריך התשלום<input type="date" id="mp-date" value="${day || U.today()}" max="${U.today()}"></label>
      <label>מי שילם (לא חובה)<input id="mp-payer" value="${U.esc(p ? p.payer || '' : '')}" placeholder="למשל: דני מהקבוצה"></label>
      <label class="full">הערה<input id="mp-note" value="${U.esc(p ? p.note || '' : '')}" placeholder="למשל: על ארוחת הבוקר"></label>
      </div><p class="muted" id="mp-ils"></p><p class="muted">השערים לדוגמה. בחיבור האמיתי יילקח השער היציג של בנק ישראל.</p><div id="mp-out"></div>`;
  }
  function readPayForm(dl, b, old) {
    const q = x => dl.querySelector(x).value, out = dl.querySelector('#mp-out');
    const orig = +q('#mp-amt'), cur = q('#mp-cur'), rate = +q('#mp-rate') || 1;
    if (!(orig > 0)) { out.innerHTML = '<p class="msg err">הסכום חייב להיות גדול מאפס. החזר כספי עושים בכפתור ״ביטול / החזר״ שליד התשלום.</p>'; return null; }
    const amount = Math.round(orig * rate);
    if (!overCheck(b, amount - (old ? old.amount : 0), out)) return null;
    const day = q('#mp-date') || U.today();
    if (day > U.today()) { out.innerHTML = '<p class="msg err">תאריך התשלום לא יכול להיות בעתיד.</p>'; return null; }
    const note = q('#mp-note').trim(), payer = q('#mp-payer').trim();
    return { amount, at: day === U.today() ? (old && !old.day ? old.at : U.now()) : U.dmy(day), day: day === U.today() ? '' : day, method: q('#mp-m'), ref: q('#mp-ref'), currency: cur, orig, rate, note, payer };
  }
  function rateWire(dl) {
    const upd = () => {
      const cur = dl.querySelector('#mp-cur').value, r = dl.querySelector('#mp-rate');
      if (cur === 'ILS') { r.value = 1; r.disabled = true; } else { if (r.disabled) r.value = RATES[cur]; r.disabled = false; }
      dl.querySelector('#mp-ils').textContent = cur === 'ILS' ? '' : `= ${U.money((+dl.querySelector('#mp-amt').value || 0) * (+r.value || 0))} בשקלים`;
    };
    dl.addEventListener('input', upd); dl.addEventListener('change', upd);
  }
  function manualDialog(b, done) {
    const dl = dialog('רישום תשלום', payForm(b), [{ label: 'רישום התשלום', cls: 'pri', fn: async () => {
      const f = readPayForm(dl, b); if (!f) return false;
      const clean = Object.fromEntries(Object.entries(f).filter(([, v]) => v !== ''));
      b.payments.push(Object.assign({ id: U.uid('p') }, clean, f.day ? { recordedAt: U.now() } : {}, demoMode() ? { docPending: true } : {}));
      const i = b.payments.length - 1;
      done(`נרשם תשלום ${U.money(f.amount)}${f.currency !== 'ILS' ? ` (${SYM[f.currency]}${f.orig} בשער ${f.rate})` : ''} ב${f.method}${f.day ? ` מתאריך ${U.dm(f.day)}` : ''}${f.payer ? `, שילם ${f.payer}` : ''}${f.note ? ` (${f.note})` : ''}`);
      if (b === B && demoMode()) setTimeout(() => recordedDialog(i), 0);
      else if (demoMode()) U.toast('נרשם. את החשבונית מפיקים במסך התשלומים', 'ok');
      return true;
    } }]);
    rateWire(dl);
  }
  // Right after recording: the balance, big, and the document choice.
  function recordedDialog(i) {
    const p = B.payments[i];
    const dl = dialog('התשלום נרשם', `<p class="msg ok">נרשמו ${U.money(p.amount)} ב${U.esc(p.method)}${p.payer ? `, שילם ${U.esc(p.payer)}` : ''}.</p>${bigLeft(B)}${docBox(i)}`,
      Store.totals(B).balance > 0 ? [{ label: 'רישום תשלום נוסף', cls: '', fn: () => { setTimeout(() => manualDialog(B, t => persist(t)), 0); return true; } }] : []);
    wireDocBox(dl);
  }
  // A waiting payment can still be changed or deleted (no document yet, so no credit note).
  function editPay(i) {
    const b = B, p = b.payments[i]; if (!p || docOf(b, i) || isTerminal(p)) return;
    const dl = dialog('עריכת תשלום ממתין', payForm(b, p), [{ label: 'שמירה', cls: 'pri', fn: () => {
      const f = readPayForm(dl, b, p); if (!f) return false;
      Object.assign(p, f); for (const k of Object.keys(f)) if (f[k] === '') delete p[k];
      persist(`תוקן תשלום ממתין: ${U.money(p.amount)} ב${p.method}`); return true;
    } }]);
    rateWire(dl);
  }
  function delPay(i) {
    const b = B, p = b.payments[i]; if (!p || docOf(b, i) || isTerminal(p)) return;
    confirmDlg('למחוק את התשלום?', `${U.money(p.amount)} ב${U.esc(p.method)}${p.payer ? ` (${U.esc(p.payer)})` : ''}. עוד לא הופקה עליו חשבונית, אז אין צורך בזיכוי.`, 'מחיקה', () => {
      b.payments.splice(i, 1);
      for (const v of b.invoices) { if (v.pay > i) v.pay--; if (v.pays) v.pays = v.pays.map(x => x > i ? x - 1 : x); }
      persist(`נמחק תשלום ממתין ${U.money(p.amount)} ב${p.method}`);
    });
  }
  // One document on the waiting payments that are ticked.
  function docAllDialog() {
    const b = B, list = pendingIdx(b);
    const ccs = list.filter(i => lineOf(b.payments[i]) === 'cc');
    const lastDay = list.map(i => dayOf(b.payments[i])).sort().at(-1);
    const oi = openInv(b);
    const dl = dialog(oi ? `קבלה על ${DOCS.invoice} ${oi.docnum}` : 'חשבונית אחת על התשלומים הממתינים', `${oi ? `<p class="msg ok">יש ${DOCS.invoice} ${U.esc(oi.docnum)} על ${U.money(oi.amount)} שעוד לא שולמה במלואה (נשארו ${U.money(r2(oi.amount - rcptSum(b, oi)))}). על התשלומים שמסמנים תופק <b>קבלה</b> עליה, לא חשבונית נוספת.</p>` : ''}<p class="muted">מסמנים את התשלומים שייכנסו ${oi ? 'לקבלה' : 'לחשבונית'}. כל אמצעי תשלום יופיע בשורה משלו.</p>
      <div class="pendlist">${list.map(i => { const p = b.payments[i]; return `<label class="chk"><input type="checkbox" class="pd" value="${i}" ${(SPLIT_CC !== 'receipts' && lineOf(p) === 'cc' && ccs.indexOf(i) > 0) || dayOf(p) !== lastDay ? '' : 'checked'}><span>${U.money(net(b, i))} · ${U.esc(p.method)}${p.last4 ? ` •••• ${U.esc(p.last4)}` : ''}${p.payer ? ` · ${U.esc(p.payer)}` : ''} <small class="muted">${U.esc(p.at)}</small></span></label>`; }).join('')}</div>
      <p class="bigsum">סה״כ בחשבונית: <b id="da-sum"></b></p>
      <div class="fgrid"><label>על שם<input id="da-to" value="${U.esc(b.guest.name || '')}"></label><label>ת״ז / ח״פ<input id="da-id" value="${U.esc(b.guest.idNo || '')}" inputmode="numeric"></label></div>
      <div id="da-out"></div>`, [{ label: 'הפקת החשבונית', cls: 'pri', fn: async () => {
        const idx = [...dl.querySelectorAll('.pd:checked')].map(x => +x.value), out = dl.querySelector('#da-out');
        if (!idx.length) { out.innerHTML = '<p class="msg err">לא סומן אף תשלום.</p>'; return false; }
        const clash = slotClash(b, idx); if (clash) { out.innerHTML = `<p class="msg err">${clash}</p>`; return false; }
        let inv;
        try { inv = await issueDoc(b, idx, { toName: dl.querySelector('#da-to').value.trim(), idNo: dl.querySelector('#da-id').value.trim() }); }
        catch (e) { out.innerHTML = `<p class="msg err">${U.esc(e.message)}</p>`; out.scrollIntoView({ block: 'nearest' }); return false; }
        persist(); if (inv) { toast(`הופקה ${DOCS[inv.doctype]} ${inv.docnum} על ${U.money(inv.amount)}`, 'ok'); setTimeout(() => docView(inv), 0); }
        return true;
      } }]);
    const upd = () => {
      const idx = [...dl.querySelectorAll('.pd:checked')].map(x => +x.value);
      const gross = r2(idx.reduce((t, i) => t + b.payments[i].amount, 0)), nett = r2(idx.reduce((t, i) => t + net(b, i), 0));
      dl.querySelector('#da-sum').textContent = U.money(gross) + (gross !== nett ? ` (ועליה חשבונית זיכוי על ${U.money(r2(gross - nett))} שכבר הוחזרו; נטו ${U.money(nett)})` : '');
      const c = slotClash(b, idx), days = [...new Set(idx.map(i => dayOf(b.payments[i])))];
      dl.querySelector('#da-out').innerHTML = c ? `<p class="msg err">${c}</p>` : (days.length > 1 ? `<p class="msg err">שימו לב: סומנו תשלומים מכמה ימים (${days.map(d => U.dm(d)).join(', ')}). בדרך כלל תשלום מיום קודם מקבל חשבונית משלו, בתאריך שבו התקבל.</p>` : '') + (ccs.length > 1 && SPLIT_CC !== 'receipts' ? `<p class="muted">יש כאן ${ccs.length} חיובי אשראי${new Set(ccs.map(i => b.payments[i].last4)).size === 1 ? ' באותו כרטיס' : ''}. חיוב שלא סומן יחכה לחשבונית משלו.</p>` : '');
    };
    dl.addEventListener('change', upd); upd();
  }
  // Check-out: with nothing left to pay, the waiting payments get their document by themselves
  // (a second card still waits for its own); with money left, a warning only.
  async function checkoutDocs(b) {
    const warn = [], done = [];
    const hs = (b.charges || []).filter(x => x.kind === 'hold' && !x.closed && x.amount > 0);
    if (hs.length) warn.push(`יש מסגרת תפוסה של ${U.money(hs.reduce((x, h) => x + h.amount, 0))} שלא חויבה ולא שוחררה. לחייב ממנה או לשחרר אותה.`);
    const left = Store.totals(b).balance, list = pendingIdx(b);
    if (left < 0) warn.push(`שולם ${U.money(-left)} יותר מסכום ההזמנה. צריך להחזיר לאורח.`);
    if (left > 0) warn.push(`נשארה יתרה של ${U.money(left)} שלא שולמה${list.length ? ', ולכן לא הופקה חשבונית' : ''}.`);
    if (list.length && left <= 0) {
      // One invoice per day the money came in (a payment from an earlier day gets its own).
      const days = [...new Set(list.map(i => dayOf(b.payments[i])))].sort();
      for (const d of days) {
        const ofDay = list.filter(i => dayOf(b.payments[i]) === d);
        let idx = ofDay;
        if (SPLIT_CC !== 'receipts') { const cc = ofDay.filter(i => lineOf(b.payments[i]) === 'cc'), bank = ofDay.filter(i => lineOf(b.payments[i]) === 'bank'); idx = ofDay.filter(i => !['cc', 'bank'].includes(lineOf(b.payments[i]))).concat(cc.slice(0, 1), bank.slice(0, 1)).sort((x, y) => x - y); }
        try {
          const inv = await issueDoc(b, idx, { toName: b.guest.name, idNo: b.guest.idNo });
          if (inv) done.push(`${DOCS[inv.doctype]} ${inv.docnum} על ${U.money(inv.amount)}${inv.receipts ? ` (עם ${inv.receipts.length} קבלות)` : ''}${days.length > 1 ? ` (תשלומים מ-${U.dm(d)})` : ''}`);
        } catch (e) { warn.push(`לא הופקה חשבונית על ${U.money(idx.reduce((t, i) => t + net(b, i), 0))}: ${e.message}`); }
      }
    }
    const rest = pendingIdx(b);
    if (rest.length) warn.push(`${rest.length === 1 ? 'תשלום אחד' : rest.length + ' תשלומים'} (${U.money(rest.reduce((t, i) => t + net(b, i), 0))}) עדיין ${rest.length === 1 ? 'מחכה' : 'מחכים'} לחשבונית.`);
    return (done.length ? `בצ׳ק אאוט הופקו: ${done.join(', ')}. ` : '') + (warn.length ? 'שימו לב: ' + warn.join(' ') : '');
  }


  function mount(el) {
    root = el;
    // Leaving the screen throws the practice copy away, as the banner promises.
    window.addEventListener('hashchange', () => {
      if (B && location.hash !== '#pay-' + B.id && pendingIdx(B).length && demoMode()) U.toast(`${PR ? 'בתרגול: ' : ''}נשארו ${pendingIdx(B).length} תשלומים בלי חשבונית בהזמנה של ${B.guest.name}`, 'err');
      if (B && location.hash !== '#pay-' + B.id) { if (PR) { PR = null; B = Store.get(B.id) || B; } document.body.classList.remove('practicing'); }
    });
    root.addEventListener('change', e => { if (e.target.id === 'c-card') { const l = root.querySelector('#c-savel'); if (l) l.hidden = e.target.value !== 'new'; } });
    root.addEventListener('change', e => { if (e.target.id === 'r-exp') { const t = root.querySelector('#r-exptext'); if (t) t.textContent = expText(e.target.value); } });
    root.addEventListener('click', async e => {
      const b = e.target.closest('button'); if (!b || b.disabled) return;
      if (B && !PR) B = Store.get(B.id) || B; // fresh data may have replaced the state since the screen opened
      b.disabled = true;
      try {
        if (b.dataset.ic) await IcountUI.action(b.dataset.ic, root, B, render);
        else if (b.dataset.amt && !b.dataset.x) { const f = root.querySelector('#' + (b.dataset.to || 'c-amt')); if (f) f.value = b.dataset.amt; }
        else if (b.dataset.panel) { PANEL = PANEL === b.dataset.panel ? null : b.dataset.panel; render(); const pn = root.querySelector('#paypanel'); if (pn) pn.scrollIntoView({ behavior: 'smooth', block: 'nearest' }); }
        else if (b.dataset.x) await act(b.dataset.x, b);
        else if (b.dataset.req) await reqAct(b.dataset.req, b.dataset.id);
        else if (b.dataset.card) cardAct(b.dataset.card, b.dataset.id);
        else if (b.dataset.hold) await holdAct(b.dataset.hold, b.dataset.id);
      } catch (err) { toast(err.message, 'err'); }
      if (b.isConnected) b.disabled = false;
    });
  }

  // Once in the evening (from 20:00): which bookings still have payments without a document.
  setInterval(() => {
    try {
      if (!Store.state || new Date().getHours() < 20) return;
      const k = 'shavit-docnag-' + U.today(); if (sessionStorage.getItem(k)) return;
      const bs = Store.state.bookings.filter(b => pendingIdx(b).length);
      if (!bs.length) return;
      sessionStorage.setItem(k, '1');
      U.toast(`סוף היום: יש תשלומים בלי חשבונית ב-${bs.length} הזמנות (${bs.slice(0, 3).map(b => b.guest.name).join(', ')}${bs.length > 3 ? '…' : ''})`, 'err');
    } catch (e) { /* not ready yet */ }
  }, 10 * 60000);

  return { mount, open, manualDialog, checkoutDocs, pendingCount: b => pendingIdx(b).length };
})();
