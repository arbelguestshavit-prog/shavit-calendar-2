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
  const CREDIT = { 1: 'רגיל', 8: 'תשלומים שווים', 6: 'קרדיט' };
  const KIND = { charge: 'חיוב', hold: 'תפיסת מסגרת (J5)', release: 'שחרור מסגרת', capture: 'חיוב מתוך מסגרת', refund: 'זיכוי', verify: 'אימות ושמירת כרטיס', session: 'עמוד תשלום' };
  // Sample exchange rates for the manual payment form (the real ones would come from the Bank of Israel).
  const RATES = { ILS: 1, USD: 3.65, EUR: 3.95 };
  const SYM = { ILS: '₪', USD: '$', EUR: '€' };

  const opt = (map, cur) => Object.entries(map).map(([k, v]) => `<option value="${k}" ${String(cur) === String(k) ? 'selected' : ''}>${U.esc(v)}</option>`).join('');
  const nums = (n, cur) => Array.from({ length: n }, (_, i) => `<option ${i + 1 === +cur ? 'selected' : ''}>${i + 1}</option>`).join('');
  const val = sel => { const el = root.querySelector(sel); return el ? (el.type === 'checkbox' ? el.checked : el.value) : ''; };
  const first = () => (B.guest.name || '').split(' ')[0];

  function fill() {
    for (const k of ['cards', 'requests', 'charges', 'payments', 'invoices', 'log']) if (!Array.isArray(B[k])) B[k] = [];
  }
  // An amount above what is left to pay needs a second, deliberate press.
  let overOk = null;
  function overCheck(b, amt) {
    const bal = Math.max(0, Store.totals(b).balance);
    if (amt <= bal) return true;
    const k = b.id + '|' + amt;
    if (overOk === k) { overOk = null; return true; }
    overOk = k;
    U.toast(`שימו לב: ${U.money(amt)} זה יותר מהיתרה בהזמנה (${U.money(bal)}). אם זה בכוונה, לחצו שוב על הכפתור`, 'err');
    return false;
  }
  // After a payment: how much is left, said plainly.
  function leftText(b) {
    const t = Store.totals(b);
    if (t.balance <= 0) return 'ההזמנה שולמה במלואה';
    return `נשאר לשלם ${U.money(t.balance)}${t.depositDue > 0 ? ` (מתוכם ${U.money(t.depositDue)} עוד חסרים למקדמה)` : ''}`;
  }
  function persist(text) {
    if (PR) {
      const paid = /חיוב|תשלום|שילם|נרשם/.test(text || '');
      if (text) B.log.push({ at: U.now(), text: text.replace(/\((מדומה|דמו)\)/g, '(תרגול)') });
      render();
      if (paid) setTimeout(() => U.toast(`${text.replace(/\s*\((מדומה|דמו|תרגול)\)/g, '')}. ${leftText(B)}`, 'ok'), 50);
      return;
    }
    if (text) B.log.push({ at: U.now(), text });
    Store.keep(B); Store.save();
    render();
  }
  function chargeLog(kind, amount, card, ref, extra = {}) {
    B.charges.push(Object.assign({ id: U.uid('ch'), at: U.now(), kind, amount, last4: card ? card.last4 : '', ref: ref || '', ok: true }, extra));
  }

  function open(id) {
    if (PR && B && B.id === id) { render(); return; } // a refresh of the screen keeps the practice copy
    PR = null;
    B = Store.get(id); PANEL = window.PayPanel || null; window.PayPanel = null;
    if (!B) { U.toast('ההזמנה לא נמצאה', 'err'); App.go('board'); return; }
    fill(); render();
  }

  function render() {
    const b = B, t = Store.totals(b), cs = Store.cards(b);
    const due = t.depositDue > 0 ? t.depositDue : Math.max(0, t.balance);
    const openReq = b.requests.filter(r => r.status === 'open');
    const pk = (k, label) => `<button data-panel="${k}" class="${PANEL === k ? 'on' : ''}" aria-pressed="${PANEL === k}">${label}</button>`;
    const P = {
      charge: `<section class="card"><h2>חיוב חד פעמי</h2>
          <div class="fgrid">
            <label>סכום (₪)<input type="number" id="c-amt" value="${NEXT != null && PANEL === 'charge' ? NEXT : due}" min="1" inputmode="numeric"></label>
            <label>מספר תשלומים<select id="c-n">${nums(12, 1)}</select></label>
            <label>סוג עסקה<select id="c-type">${opt(CREDIT, 1)}</select></label>
            <label>כרטיס<select id="c-card">${cs.map(c => `<option value="${c.id}">•••• ${U.esc(c.last4)} ${U.esc(c.holder || '')}</option>`).join('')}<option value="new">כרטיס חדש (הקלדת פרטי אשראי)</option></select></label>
            <label>מסמך שיופק<select id="c-doc">${opt({ invrec: DOCS.invrec, receipt: DOCS.receipt }, 'invrec')}</select></label>
          </div>
          <div class="btns quick"><span class="muted">סכום מהיר:</span>${t.depositDue > 0 ? `<button type="button" class="sm" data-amt="${t.depositDue}">המקדמה ${b.depositPct || ''}% (${U.money(t.depositDue)})</button>` : ''}${t.balance > 1 ? `<button type="button" class="sm" data-amt="${Math.round(t.balance / 2)}">חצי מהיתרה (${U.money(Math.round(t.balance / 2))})</button>` : ''}${t.balance > 0 ? `<button type="button" class="sm" data-amt="${t.balance}">כל היתרה (${U.money(t.balance)})</button>` : ''}</div>
          ${demoMode() ? '<label class="chk"><input type="checkbox" id="c-save" checked> לשמור את הכרטיס החדש, כדי לחייב בו את היתרה אחר כך</label>' : ''}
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
          <p class="muted">שולחים לאורח לינק קבוע. כל פתיחה יוצרת עמוד תשלום חדש, אז הלינק לא פג.</p>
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
            <label class="full">תיאור<input id="r-desc" value="${b.kind === 'stay' ? `לינה בצימרים שביט ${U.dm(b.from)}–${U.dm(b.to)}` : 'הזמנה בצימרים שביט'}"></label>
            <label>שליחה ב<select id="r-ch">${opt(CH, b.guest.phone ? 'whatsapp' : 'email')}</select></label>
          </div>
          <div class="btns"><button class="pri" data-x="request">שליחת בקשת התשלום</button></div>
        </section>`,
      guarantee: `<section class="card"><h2>בקשה לפרטי אשראי לביטחון</h2>
          <p class="muted">האורח מזין כרטיס בעמוד המאובטח. נשמר טוקן (J5), בלי חיוב.</p>
          <div class="fgrid">
            <label>שם<input id="g-name" value="${U.esc(b.guest.name)}"></label>
            <label>טלפון<input id="g-phone" dir="ltr" value="${U.esc(b.guest.phone)}"></label>
            <label>אימייל<input id="g-email" dir="ltr" value="${U.esc(b.guest.email || '')}"></label>
            <label>שליחה ב<select id="g-ch">${opt(CH, b.guest.phone ? 'whatsapp' : 'email')}</select></label>
          </div>
          <div class="btns"><button data-x="guarantee">שליחת הבקשה</button></div>
          ${b.card ? `<p class="msg ok">יש כרטיס ביטחון: •••• ${U.esc(b.card.last4)}</p>` : ''}
        </section>`
    };
    root.innerHTML = `
      ${PR ? `<div class="practice"><b>מצב תרגול.</b> כל מה שתעשו כאן הוא רק לניסיון: שום דבר לא נשמר בהזמנה, לא נשלח לחברת האשראי, ל-iCount או לאורח. היציאה מהמסך מוחקת את התרגול.
        <button data-x="practice-off">יציאה מהתרגול</button></div>` : ''}
      <div class="ph"><a href="#booking-${b.id}" class="back">→ לדף ההזמנה</a><h1>כרטיסי אשראי ותשלומים</h1>
        <p><b>${U.esc(b.guest.name)}</b> · ${b.unit ? 'יחידה ' + b.unit + ' · ' : ''}${U.dayLabel(b.from)} עד ${U.dayLabel(b.to)} · ${PR ? '' : `מסוף ${Store.state.settings.payProvider === 'icount' ? 'iCount' : 'Z-Credit'} · `}<span class="muted">${PR ? 'תרגול: שום דבר לא נשמר ולא נשלח' : Mock.off ? '' : 'הכל מדומה, שום חיוב לא יוצא'}</span>
        ${!PR && Mock.off ? '<button class="ghost" data-x="practice-on">מצב תרגול: לנסות תשלומים בלי לשמור ובלי לשלוח</button>' : ''}</p></div>
      <div class="kpis paykpi">
        <div><small>סה״כ להזמנה</small><b>${U.money(t.total)}</b></div>
        <div><small>שולם</small><b class="ok">${U.money(t.paid)}</b></div>
        <div><small>יתרה</small><b>${U.money(t.balance)}</b>${b.balanceOnArrival && t.balance > 0 ? '<small>תשולם בהגעה</small>' : ''}</div>
        <div><small>${t.depositDue > 0 ? 'חסרה מקדמה' : 'מקדמה'}</small><b class="${t.depositDue > 0 ? 'bad' : ''}">${U.money(t.depositDue > 0 ? t.depositDue : t.deposit)}</b></div>
        ${openReq.length ? `<div><small>בקשות פתוחות</small><b>${openReq.length}</b></div>` : ''}
      </div>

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
        ${cs.length ? `<div class="scroll"><table class="ptab stack"><thead><tr><th>כרטיס</th><th>בעל הכרטיס</th><th>תוקף</th><th>נשמר</th><th>פעולות</th></tr></thead><tbody>
          ${cs.map(c => `<tr><td>${U.esc(c.brand || '')} •••• ${U.esc(c.last4)}${c.guarantee ? ' <small>(ביטחון)</small>' : ''}</td><td>${U.esc(c.holder || b.guest.name)}${c.idNo ? ` <small>ת״ז ${U.esc(c.idNo)}</small>` : ''}</td><td dir="ltr">${U.esc(String(c.exp || '').replace(/^(\d\d)(\d\d)$/, '$1/$2'))}</td><td>${U.esc(c.at || '')}</td>
            <td class="btns"><button class="sm" data-card="charge" data-id="${c.id}">חיוב</button><button class="sm" data-card="hold" data-id="${c.id}">תפיסת מסגרת</button><button class="sm ghost" data-card="refund" data-id="${c.id}">זיכוי</button>${c.guarantee ? '' : `<button class="sm ghost" data-card="del" data-id="${c.id}">מחיקה</button>`}</td></tr>`).join('')}
        </tbody></table></div>` : '<p class="muted">אין כרטיסים שמורים. אפשר לשמור כרטיס ב״אימות ושמירת אשראי״ או לבקש מהאורח כרטיס לביטחון.</p>'}
      </section>

      <section class="card"><h2>בקשות פתוחות</h2>
        ${b.requests.length ? `<div class="scroll"><table class="ptab stack"><thead><tr><th>נשלחה</th><th>סוג</th><th>סכום</th><th>אל</th><th>ב</th><th>סטטוס</th><th></th></tr></thead><tbody>
          ${b.requests.slice().reverse().map(r => `<tr><td>${U.esc(r.at)}</td><td>${r.kind === 'guarantee' ? 'אשראי לביטחון' : `תשלום${r.maxPayments > 1 ? `, עד ${r.maxPayments} תשלומים` : ''} · ${DOCS[r.doctype] || ''}`}</td><td>${r.kind === 'guarantee' ? '' : U.money(r.amount)}</td><td dir="ltr">${U.esc(r.to)}</td><td>${CH[r.channel] || ''}</td>
            <td><span class="stp ${r.status === 'open' ? 'st-pending' : r.status === 'paid' ? 'st-checkedin' : 'st-cancelled'}">${{ open: 'פתוחה', paid: r.kind === 'guarantee' ? 'הכרטיס נשמר' : 'שולמה', cancelled: 'בוטלה' }[r.status]}</span></td>
            <td class="btns">${r.status === 'open' ? `<button class="sm pri" data-req="done" data-id="${r.id}">${demoMode() ? 'דמו: לפתוח את מה שהאורח רואה' : `סימולציה: ${r.kind === 'guarantee' ? 'האורח הזין כרטיס' : 'האורח שילם'}`}</button><button class="sm" data-req="resend" data-id="${r.id}">שליחה שוב</button><button class="sm ghost" data-req="cancel" data-id="${r.id}">ביטול</button>` : ''}</td></tr>`).join('')}
        </tbody></table></div>` : '<p class="muted">לא נשלחו בקשות.</p>'}
      </section>

      <section class="card"><h2>תשלומים ומסמכים</h2>
        ${b.payments.length ? `<div class="scroll"><table class="ptab stack"><thead><tr><th>תאריך</th><th>סכום</th><th>אמצעי</th><th>אסמכתא</th><th>מסמך</th></tr></thead><tbody>
          ${b.payments.map((p, i) => { const inv = b.invoices.find(x => x.pay === i); return `<tr><td>${U.esc(p.at)}</td><td class="${p.amount < 0 ? 'bad' : ''}">${U.money(p.amount)}${p.currency && p.currency !== 'ILS' ? ` <small>(${SYM[p.currency]}${p.orig} × ${p.rate})</small>` : ''}${p.payments > 1 ? ` <small>${p.payments} תשלומים</small>` : ''}</td><td>${U.esc(p.method)}</td><td dir="ltr">${U.esc(p.ref || '')}</td>
            <td>${inv ? (inv.practice ? `<button class="sm" data-x="pdoc" data-id="${inv.id}">${U.esc(DOCS[inv.doctype] || DOCS.invrec)} ${U.esc(inv.docnum)}</button>` : `${U.esc(DOCS[inv.doctype] || DOCS.invrec)} ${U.esc(inv.docnum)}`) : (Mock.off && !PR ? '' : `<button class="sm" data-doc="${i}">הפקת מסמך ב-iCount</button>`)}</td></tr>`; }).join('')}
        </tbody></table></div>` : '<p class="muted">עוד לא נרשמו תשלומים.</p>'}
      </section>

      ${(b.scheduled || []).some(v => v.status === 'open') ? `<section class="card"><h2>חיובים מתוזמנים</h2><div class="scroll"><table class="ptab stack"><thead><tr><th>תאריך</th><th>סכום</th><th>כרטיס</th><th></th></tr></thead><tbody>
        ${b.scheduled.filter(v => v.status === 'open').map(v => `<tr><td>${U.dayLabel(v.date)}${v.date <= U.today() ? ' <b class="bad">הגיע הזמן</b>' : ''}</td><td>${U.money(v.amount)}</td><td>•••• ${U.esc(v.last4)}</td><td class="btns"><button class="sm pri" data-x="schrun" data-id="${v.id}">לבצע עכשיו</button><button class="sm ghost" data-x="schdel" data-id="${v.id}">ביטול</button></td></tr>`).join('')}
        </tbody></table></div></section>` : ''}
      <section class="card"><h2>יומן חיובים</h2>
        ${b.charges.length ? `<div class="scroll"><table class="ptab stack"><thead><tr><th>מתי</th><th>פעולה</th><th>סכום</th><th>כרטיס</th><th>אסמכתא</th><th></th></tr></thead><tbody>
          ${b.charges.slice().reverse().map(c => `<tr><td>${U.esc(c.at)}</td><td>${KIND[c.kind] || c.kind}${c.payments > 1 ? ` · ${c.payments} תשלומים` : ''}${c.ok === false ? ` · <b class="bad">נכשל: ${U.esc(c.reason || '')}</b>` : ''}</td><td>${c.amount ? U.money(c.amount) : ''}</td><td>${c.last4 ? '•••• ' + U.esc(c.last4) : ''}</td><td dir="ltr">${U.esc(c.ref)}</td>
            <td>${c.kind === 'hold' && !c.closed ? `<button class="sm" data-hold="capture" data-id="${c.id}">חיוב מהמסגרת</button><button class="sm ghost" data-hold="release" data-id="${c.id}">שחרור</button>` : c.closed ? `<small>${U.esc(c.closed)}</small>` : ''}</td></tr>`).join('')}
        </tbody></table></div>` : '<p class="muted">עוד אין פעולות אשראי בהזמנה הזאת.</p>'}
      </section>

      ${PR ? '' : IcountUI.section(b)}`;
    NEXT = null;
  }

  /* ---- actions ---- */
  async function makeDoc(i, doctype, o = {}) {
    if (doctype === 'none' || (Mock.off && !PR)) return null; // no demo documents on real bookings
    const p = B.payments[i];
    if (PR) {
      const amount = Math.abs(p.amount), docnum = 'תרגול-' + (++PR.docs);
      const inv = { id: U.uid('i'), pay: i, doctype, docnum, url: '', practice: true, amount, method: p.method, last4: p.last4 || '', payments: p.payments || 1, at: U.now(),
        toName: o.toName || B.guest.name || '', idNo: o.idNo || B.guest.idNo || '', description: o.description || (B.kind === 'stay' ? `לינה בצימרים שביט ${U.dm(B.from)}–${U.dm(B.to)}${B.unit ? ` · יחידה ${B.unit}` : ''}` : 'הזמנה בצימרים שביט') };
      B.invoices.push(inv);
      B.log.push({ at: U.now(), text: `"נשלח" ל-iCount והתקבלה ${DOCS[doctype]} ${docnum} (תרגול)` });
      return inv;
    }
    const r = await M().icount.createDoc(B, Math.abs(p.amount), p.method, Object.assign({ doctype }, o));
    const inv = { id: U.uid('i'), pay: i, doctype, docnum: r.docnum, url: r.doc_url };
    B.invoices.push(inv);
    B.log.push({ at: U.now(), text: `הופקה ${DOCS[doctype]} ${r.docnum} ב-iCount (מדומה)` });
    return inv;
  }
  async function addPayment(p, doctype, docOpts) {
    B.payments.push(Object.assign({ id: U.uid('p'), at: U.now() }, p));
    const inv = await makeDoc(B.payments.length - 1, doctype, docOpts);
    return inv;
  }
  const card = id => Store.cards(B).find(c => c.id === id);

  async function send(channel, to, text, template, subject) {
    if (!to) { U.toast(channel === 'email' ? 'חסר אימייל' : 'חסר טלפון', 'err'); return false; }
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
    catch (e) { if (btn) btn.disabled = false; return U.toast(e.message, 'err'); }
    if (btn) btn.disabled = false;
    out.innerHTML = `<div class="session">${r.test ? `<p class="msg err"><b>Z-Credit במצב ניסיון:</b> זה עמוד בדיקה של 1 ₪ ולא קשור להזמנה הזו. כאן רואים את שדות האשראי. חיוב אמיתי של ${U.money(amt)} ייפתח רק אחרי שתאשרו מעבר למצב אמיתי.</p>` : `<p>הזינו את פרטי האשראי בעמוד המאובטח של Z-Credit: ${U.money(amt)}${n > 1 ? ` ב-${n} תשלומים` : ''}.</p>`}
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
      U.toast(`התשלום של ${U.money(amt)} התקבל ונרשם`, 'ok');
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
    tech: { label: 'אין תשובה (תקלה)', num: '4000000000000119', code: '', title: 'לא התקבלה תשובה מחברת האשראי', msg: 'החיבור נפל באמצע. לא ידוע אם החיוב עבר.', todo: 'לא לחייב שוב מיד! קודם בודקים ברשימת העסקאות של חברת הסליקה אם החיוב עבר, ורק אם לא, מנסים שוב. כך לא מחייבים פעמיים.' },
  };
  const FAILTXT = k => SCN[k] ? SCN[k].title : 'נכשל';
  function demoCard({ title, amount, payments = 1, hold = false, holder = '', onFail = null }) {
    return new Promise(resolve => {
      let done = false;
      const dl = App.dialog(title, `<p class="msg warn"><b>${PR ? 'תרגול' : 'דמו'}.</b> אל תקלידו כרטיס אמיתי. שום פרט לא יוצא מהדפדפן ושום דבר לא נשלח לחברת האשראי. כל מספר של 13 עד 19 ספרות עובר.</p>
        <p class="muted">מילוי כרטיס לניסיון לפי מה שרוצים לראות:</p>
        <div class="btns scn">${Object.entries(SCN).map(([k, v]) => `<button type="button" class="${k === 'ok' ? 'pri' : 'ghost'}" data-fill="${k}">${v.label}</button>`).join('')}</div>
        ${amount ? `<p class="amt">${U.money(amount)}${payments > 1 ? ` · ${payments} תשלומים` : ''}</p>` : `<p class="muted">${hold ? 'הכרטיס נשמר לביטחון, בלי חיוב.' : 'בדיקת הכרטיס ושמירה, בלי חיוב.'}</p>`}
        <div class="fgrid cardform">
          <label class="full">מספר כרטיס<input id="dc-num" dir="ltr" inputmode="numeric" autocomplete="off" placeholder="0000 0000 0000 0000"></label>
          <label>תוקף<input id="dc-exp" dir="ltr" inputmode="numeric" autocomplete="off" placeholder="MM/YY"></label>
          <label>CVV<input id="dc-cvv" dir="ltr" inputmode="numeric" autocomplete="off" maxlength="4" placeholder="123"></label>
          <label>ת״ז בעל הכרטיס<input id="dc-id" dir="ltr" inputmode="numeric" autocomplete="off"></label>
          <label>שם בעל הכרטיס<input id="dc-name" value="${U.esc(holder)}"></label>
        </div><div id="dc-out"></div>`, [{ label: amount ? `תשלום ${U.money(amount)}` : 'שמירת הכרטיס', cls: 'pri', fn: async () => {
          const q = s => dl.querySelector(s).value.trim(), num = q('#dc-num').replace(/\D/g, ''), exp = q('#dc-exp').replace(/\D/g, ''), out = dl.querySelector('#dc-out');
          const err = t => { out.innerHTML = `<p class="msg err">${t}</p>`; return false; };
          if (num.length < 13 || num.length > 19) return err('מספר הכרטיס צריך להיות 13 עד 19 ספרות. אפשר ללחוץ ״מילוי כרטיס לניסיון שעובר״.');
          const mm = +exp.slice(0, 2), yy = +exp.slice(2, 4);
          if (exp.length !== 4 || mm < 1 || mm > 12 || 2000 + yy < new Date().getFullYear() || (2000 + yy === new Date().getFullYear() && mm < new Date().getMonth() + 1)) return err('תוקף לא תקין או שפג');
          if (!/^\d{3,4}$/.test(q('#dc-cvv'))) return err('CVV צריך להיות 3 ספרות');
          await new Promise(r => setTimeout(r, 700));
          const sc = Object.keys(SCN).find(k => SCN[k].num === num);
          if (sc && sc !== 'ok') {
            const f = SCN[sc];
            if (onFail) onFail(sc);
            out.innerHTML = `<div class="msg err"><b>${f.title}</b>${f.code ? ` <small>(קוד ${f.code})</small>` : ''}<br>${f.msg}<br><b>מה עושים:</b> ${f.todo}</div>`;
            return false;
          }
          done = true;
          resolve({ last4: num.slice(-4), exp: exp, holder: q('#dc-name'), idNo: q('#dc-id'), brand: num[0] === '4' ? 'Visa' : num[0] === '5' ? 'Mastercard' : 'כרטיס' });
          return true;
        } }]);
      dl.addEventListener('close', () => { if (!done) resolve(null); });
      dl.addEventListener('click', e => {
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
    const b = B, t = Store.totals(b), inv = b.invoices.find(v => v.pay === b.payments.length - 1);
    const left = Math.max(0, t.balance), saved = Store.cards(b).find(c => c.last4 === last4);
    const btns = [];
    if (left > 0) {
      btns.push({ label: `לחייב עכשיו את היתרה (${U.money(left)})`, cls: 'pri', fn: () => { NEXT = left; PANEL = 'charge'; render(); return true; } });
      btns.push({ label: 'לשלוח לאורח בקשת תשלום ליתרה', fn: () => { NEXT = left; PANEL = 'request'; render(); return true; } });
      if (saved) btns.push({ label: 'לחייב את היתרה בכרטיס השמור בתאריך…', fn: () => { scheduleDialog(saved, left); return true; } });
      btns.push({ label: 'היתרה תשולם בהגעה', fn: () => { b.balanceOnArrival = true; persist(`נקבע: היתרה ${U.money(left)} תשולם בהגעה`); return true; } });
    }
    App.dialog('החיוב עבר', `<p class="msg ok big">חויבו ${U.money(amount)}${n > 1 ? ` ב-${n} תשלומים` : ''} בכרטיס •••• ${U.esc(last4)}. אסמכתא <bdi dir="ltr">${U.esc(ref)}</bdi>.</p>
      ${inv ? `<p>חזר מ-iCount: <b>${U.esc(DOCS[inv.doctype])} ${U.esc(inv.docnum)}</b>${inv.practice ? ' <button type="button" class="sm" data-pdoc="' + inv.id + '">לצפייה במסמך</button>' : ''}</p>` : '<p class="muted">לא הופק מסמך לתשלום הזה.</p>'}
      <div class="kpis paykpi"><div><small>סה״כ להזמנה</small><b>${U.money(t.total)}</b></div><div><small>שולם עד עכשיו</small><b class="ok">${U.money(t.paid)}</b></div><div><small>נשאר לשלם</small><b class="${left > 0 ? 'bad' : 'ok'}">${U.money(left)}</b></div></div>
      ${left > 0 ? `<p>${t.depositDue > 0 ? `<b>שימו לב:</b> עוד חסרים ${U.money(t.depositDue)} כדי להגיע למקדמה (${b.depositPct || 0}%).` : 'המקדמה שולמה.'} מה עושים עם היתרה?</p>` : '<p class="msg ok">ההזמנה שולמה במלואה.</p>'}`, btns)
      .addEventListener('click', e => { const d = e.target.closest('[data-pdoc]'); if (d) { const v = B.invoices.find(x => x.id === d.dataset.pdoc); if (v) docView(v); } });
  }
  // A charge of the balance on a saved card on a chosen day (practice and demo only).
  function scheduleDialog(c, amount) {
    const tomorrow = U.add(U.today(), 1);
    const dl = App.dialog('חיוב היתרה בתאריך', `<div class="fgrid"><label>סכום (₪)<input type="number" id="sc-amt" value="${amount}"></label>
      <label>תאריך החיוב<input type="date" id="sc-date" value="${tomorrow}" min="${U.today()}"></label>
      <label>כרטיס<input value="•••• ${U.esc(c.last4)}" disabled></label></div>
      <p class="muted">ביום הזה יופיע חיוב מתוזמן ברשימה, עם כפתור לביצוע.</p>`, [{ label: 'קביעת החיוב', cls: 'pri', fn: () => {
        const amt = +dl.querySelector('#sc-amt').value, at = dl.querySelector('#sc-date').value;
        if (!(amt > 0) || !at) { U.toast('צריך סכום ותאריך', 'err'); return false; }
        (B.scheduled ||= []).push({ id: U.uid('s'), date: at, amount: amt, cardId: c.id, last4: c.last4, status: 'open' });
        persist(`נקבע חיוב יתרה ${U.money(amt)} בכרטיס ${c.last4} ב-${U.dm(at)}`); return true;
      } }]);
  }

  // What came back from iCount, as the guest and the accountant would see it (practice only).
  function docView(inv) {
    const exempt = !!B.vatExempt, vat = exempt ? 0 : Math.round(inv.amount * 18 / 118 * 100) / 100, m2 = n => '₪' + n.toLocaleString('he-IL', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    App.dialog(`${DOCS[inv.doctype]} ${inv.docnum}`, `<div class="pdoc">
      <p class="msg warn">מסמך תרגול. כך ייראה המסמך שיחזור מ-iCount, אבל הוא לא הופק באמת.</p>
      <div class="pdoc-h"><div><b>צימרים שביט</b><br><small>מושב ארבל</small></div><div><b>${U.esc(DOCS[inv.doctype])}</b><br><small>מספר ${U.esc(inv.docnum)} · ${U.esc(inv.at)}</small></div></div>
      <p>לכבוד: <b>${U.esc(inv.toName)}</b>${inv.idNo ? ` · ת״ז/ח״פ ${U.esc(inv.idNo)}` : ''}</p>
      <table class="ptab"><thead><tr><th>תיאור</th><th>סכום</th></tr></thead><tbody>
        <tr><td>${U.esc(inv.description)}</td><td>${m2(inv.amount)}</td></tr>
        <tr><td class="muted">לפני מע״מ</td><td class="muted">${m2(inv.amount - vat)}</td></tr>
        <tr><td class="muted">${exempt ? 'פטור ממע״מ (תייר)' : 'מע״מ 18%'}</td><td class="muted">${m2(vat)}</td></tr>
        <tr><td><b>סה״כ</b></td><td><b>${m2(inv.amount)}</b></td></tr></tbody></table>
      ${inv.doctype === 'invoice' ? '' : `<p>התקבל: ${U.esc(inv.method)}${inv.last4 ? ` · כרטיס •••• ${U.esc(inv.last4)}` : ''}${inv.payments > 1 ? ` · ${inv.payments} תשלומים` : ''} · ${m2(inv.amount)}</p>`}</div>`);
  }

  async function act(x, btn) {
    if (x === 'practice-on') { PR = { docs: 0 }; B = JSON.parse(JSON.stringify(B)); PANEL = null; render(); U.toast('מצב תרגול: שום דבר לא נשמר ולא נשלח', 'ok'); return; }
    if (x === 'practice-off') { const id = B.id; PR = null; B = Store.get(id); PANEL = null; render(); U.toast('יצאת מהתרגול. ההזמנה חזרה למצבה האמיתי', 'ok'); return; }
    if (x === 'pdoc') { const inv = B.invoices.find(v => v.id === btn.dataset.id); if (inv) docView(inv); return; }
    const b = B;
    if (x === 'charge') {
      const amt = +val('#c-amt'), n = +val('#c-n'), type = +val('#c-type'), cid = val('#c-card'), doc = val('#c-doc');
      if (!(amt > 0)) return U.toast('סכום לא תקין', 'err');
      if (n > 1 && type === 1) return U.toast('לתשלומים בוחרים ״תשלומים שווים״ או ״קרדיט״', 'err');
      if (!overCheck(b, amt)) return;
      if (cid === 'new' && Store.remote && Mock.off && !PR) return securePage(amt, n, type, btn);
      if (cid === 'new' && demoMode()) {
        const keepCard = !!val('#c-save');
        const c = await demoCard({ title: 'חיוב חד פעמי · הזנת כרטיס', amount: amt, payments: n, holder: b.guest.name,
          onFail: k => { chargeLog('charge', amt, null, '', { ok: false, reason: FAILTXT(k), payments: n }); persist(); } });
        if (!c) return;
        const r = await M().zcredit.callback(b, amt, false);
        if (keepCard && !Store.cards(b).some(x => x.last4 === c.last4)) b.cards.push({ id: U.uid('c'), token: 'tok_demo_' + U.uid(''), last4: c.last4, exp: c.exp, holder: c.holder, idNo: c.idNo, brand: c.brand, at: U.now() });
        chargeLog('charge', amt, c, r.ReferenceNumber, { payments: n });
        await addPayment({ amount: amt, method: 'אשראי', ref: 'ZC-' + r.ReferenceNumber, payments: n, last4: c.last4 }, doc);
        persist(`חיוב ${U.money(amt)} בכרטיס ${c.last4}${n > 1 ? ` ב-${n} תשלומים` : ''} (דמו)`);
        afterCharge({ amount: amt, last4: c.last4, ref: r.ReferenceNumber, n }); return;
      }
      if (cid === 'new') {
        const r = await M().zcredit.createSession(b, amt, 'deposit');
        chargeLog('session', amt, null, r.Data.SessionId.slice(0, 10), { payments: n });
        root.querySelector('#c-out').innerHTML = `<div class="session"><p>נוצר עמוד תשלום מאובטח על ${U.money(amt)}${n > 1 ? ` ב-${n} תשלומים` : ''}:</p><code dir="ltr">${U.esc(r.Data.SessionUrl)}</code>
          <div class="btns"><button class="pri" data-x="sessok" data-amt="${amt}" data-n="${n}" data-doc="${doc}">סימולציה: התשלום הצליח</button><button class="ghost" data-x="sessfail">סימולציה: נכשל</button></div></div>`;
        Store.keep(B); Store.save(); return;
      }
      const c = card(cid);
      const r = await M().zcredit.chargeToken(c, amt, { payments: n, creditType: type, holder: c.holder });
      chargeLog('charge', amt, c, r.ReferenceNumber, { payments: n });
      await addPayment({ amount: amt, method: 'אשראי', ref: 'ZC-' + r.ReferenceNumber, payments: n, last4: c.last4 }, doc);
      persist(`חיוב ${U.money(amt)} בכרטיס ${c.last4}${n > 1 ? ` ב-${n} תשלומים` : ''} (מדומה)`);
      if (demoMode()) afterCharge({ amount: amt, last4: c.last4, ref: r.ReferenceNumber, n }); else U.toast('החיוב עבר (מדומה), המסמך הופק', 'ok');
      return;
    }
    if (x === 'schrun' || x === 'schdel') {
      const sc = (b.scheduled || []).find(v => v.id === btn.dataset.id); if (!sc) return;
      if (x === 'schdel') { sc.status = 'cancelled'; persist(`בוטל החיוב המתוזמן ${U.money(sc.amount)}`); return; }
      const c = card(sc.cardId); if (!c) return U.toast('הכרטיס השמור נמחק', 'err');
      const r = await M().zcredit.chargeToken(c, sc.amount, { holder: c.holder });
      chargeLog('charge', sc.amount, c, r.ReferenceNumber);
      await addPayment({ amount: sc.amount, method: 'אשראי', ref: 'ZC-' + r.ReferenceNumber, last4: c.last4 }, 'invrec');
      sc.status = 'done';
      persist(`בוצע החיוב המתוזמן ${U.money(sc.amount)} בכרטיס ${c.last4} (מדומה)`);
      afterCharge({ amount: sc.amount, last4: c.last4, ref: r.ReferenceNumber }); return;
    }
    if (x === 'sessok') {
      const amt = +btn.dataset.amt, n = +btn.dataset.n;
      const r = await M().zcredit.callback(b, amt, false);
      chargeLog('charge', amt, { last4: r.CardNum }, r.ReferenceNumber, { payments: n });
      await addPayment({ amount: amt, method: 'אשראי', ref: 'ZC-' + r.ReferenceNumber, payments: n, last4: r.CardNum }, btn.dataset.doc);
      persist(`התקבל תשלום ${U.money(amt)} בעמוד המאובטח (מדומה)`); U.toast('התשלום התקבל (מדומה)', 'ok'); return;
    }
    if (x === 'sessfail') { root.querySelector('#c-out').innerHTML = '<p class="msg err">התשלום נכשל (סימולציה). לא חויב כלום.</p>'; return; }
    if (x === 'verify') {
      const holder = val('#v-name').trim(); if (!holder) return U.toast('צריך שם בעל הכרטיס', 'err');
      if (demoMode()) {
        const d = await demoCard({ title: 'אימות ושמירת אשראי', holder });
        if (!d) return;
        const c = { id: U.uid('c'), token: 'tok_demo_' + U.uid(''), last4: d.last4, exp: d.exp, holder: d.holder || holder, idNo: d.idNo || val('#v-id').trim(), brand: d.brand, at: U.now() };
        b.cards.push(c); chargeLog('verify', 0, c, '');
        persist(`נבדק ונשמר כרטיס ${c.last4} (דמו)`); U.toast(`הכרטיס •••• ${c.last4} נשמר. עכשיו אפשר לחייב אותו מ״כרטיסים שמורים״`, 'ok'); return;
      }
      const r = await M().zcredit.verifyCard(holder);
      const c = { id: U.uid('c'), token: r.Token, last4: r.CardNum, exp: r.ExpDate_MMYY, holder, idNo: val('#v-id').trim(), brand: r.CardName, at: U.now() };
      b.cards.push(c); chargeLog('verify', 0, c, '');
      persist(`נבדק ונשמר כרטיס ${c.last4} (מדומה)`); U.toast(`הכרטיס •••• ${c.last4} נשמר (מדומה)`, 'ok'); return;
    }
    if (x === 'request') {
      const req = { id: U.uid('r'), kind: 'pay', at: U.now(), name: val('#r-name'), amount: +val('#r-amt'), maxPayments: +val('#r-n'), creditType: +val('#r-type'), doctype: val('#r-doc'), toName: val('#r-to'), idNo: val('#r-idno'), description: val('#r-desc'), channel: val('#r-ch'), status: 'open' };
      if (!(req.amount > 0)) return U.toast('סכום לא תקין', 'err');
      if (!overCheck(b, req.amount)) return;
      req.to = req.channel === 'email' ? val('#r-email') : val('#r-phone');
      const link = Store.payUrl(b, 'deposit') + '&r=' + req.id;
      const ok = await send(req.channel, req.to, `שלום ${first()}, בקשת תשלום מצימרים שביט: ${U.money(req.amount)}${req.maxPayments > 1 ? ` (אפשר עד ${req.maxPayments} תשלומים)` : ''}. ${req.description}. לתשלום מאובטח: ${link}`, 'payment_request', 'בקשת תשלום · צימרים שביט');
      if (!ok) return;
      b.requests.push(req);
      persist(`נשלחה בקשת תשלום ${U.money(req.amount)} ב${CH[req.channel]} (מדומה)`); U.toast(`בקשת התשלום ״נשלחה״ ב${CH[req.channel]} (מדומה)`, 'ok'); return;
    }
    if (x === 'guarantee') {
      const ch = val('#g-ch'), to = ch === 'email' ? val('#g-email') : val('#g-phone');
      const ok = await send(ch, to, `שלום ${first()}, כדי להשלים את ההזמנה בצימרים שביט (${U.dm(b.from)}–${U.dm(b.to)}) נבקש פרטי כרטיס אשראי לביטחון. לא יבוצע חיוב. להזנה מאובטחת: ${Store.payUrl(b, 'guarantee')}`, 'card_guarantee_request', 'כרטיס אשראי לביטחון · צימרים שביט');
      if (!ok) return;
      b.requests.push({ id: U.uid('r'), kind: 'guarantee', at: U.now(), name: val('#g-name'), to, channel: ch, status: 'open' });
      b.cardRequest = { at: U.now() };
      persist(`נשלחה בקשת אשראי לביטחון ב${CH[ch]} (מדומה)`); U.toast('הבקשה ״נשלחה״ (מדומה)', 'ok'); return;
    }
    if (x === 'manual') return manualDialog(b, text => persist(text));
  }

  async function reqAct(a, id) {
    const b = B, r = b.requests.find(x => x.id === id); if (!r) return;
    if (a === 'cancel') { r.status = 'cancelled'; persist('בקשה בוטלה'); return; }
    if (a === 'resend') {
      const text = r.kind === 'guarantee' ? `תזכורת: נשמח לפרטי אשראי לביטחון להזמנה בצימרים שביט: ${Store.payUrl(b, 'guarantee')}` : `תזכורת: בקשת תשלום ${U.money(r.amount)} מצימרים שביט: ${Store.payUrl(b, 'deposit')}&r=${r.id}`;
      if (await send(r.channel, r.to, text, 'request_reminder', 'תזכורת · צימרים שביט')) { r.at = U.now(); persist(`הבקשה נשלחה שוב ב${CH[r.channel]} (מדומה)`); U.toast('נשלח שוב (מדומה)', 'ok'); }
      return;
    }
    if (a === 'done') {
      // Demo: what the guest does behind the link, with the card fields.
      const d = demoMode() ? await demoCard(r.kind === 'guarantee' ? { title: 'מה שהאורח רואה: כרטיס לביטחון', hold: true, holder: r.name } : { title: 'מה שהאורח רואה: תשלום', amount: r.amount, payments: r.maxPayments > 1 ? Math.min(r.maxPayments, 3) : 1, holder: r.name }) : {};
      if (!d) return;
      if (r.kind === 'guarantee') {
        const res = await M().zcredit.callback(b, 1, true);
        if (d.last4) Object.assign(res, { CardNum: d.last4, ExpDate_MMYY: d.exp });
        b.card = { token: res.Token, last4: res.CardNum, exp: res.ExpDate_MMYY, holder: r.name, at: U.now() };
        chargeLog('hold', 0, b.card, res.ReferenceNumber, { closed: 'J5 לביטחון, בלי חיוב' });
        r.status = 'paid'; persist(`האורח הזין כרטיס ביטחון ${res.CardNum} (מדומה)`); return;
      }
      const n = r.maxPayments > 1 ? Math.min(r.maxPayments, 3) : 1;
      const res = await M().zcredit.callback(b, r.amount, false);
      if (d.last4) res.CardNum = d.last4;
      chargeLog('charge', r.amount, { last4: res.CardNum }, res.ReferenceNumber, { payments: n });
      await addPayment({ amount: r.amount, method: 'אשראי', ref: 'ZC-' + res.ReferenceNumber, payments: n, last4: res.CardNum }, r.doctype, { toName: r.toName, idNo: r.idNo, description: r.description });
      r.status = 'paid';
      persist(`האורח שילם ${U.money(r.amount)} דרך בקשת התשלום (מדומה)`); U.toast('התשלום התקבל והמסמך הופק (מדומה)', 'ok');
    }
  }

  function cardAct(a, id) {
    const b = B, c = card(id); if (!c) return;
    if (a === 'del') { b.cards = b.cards.filter(x => x.id !== id); persist(`נמחק הכרטיס ${c.last4}`); return; }
    const t = Store.totals(b);
    const charged = b.charges.filter(x => (x.kind === 'charge' || x.kind === 'capture') && x.last4 === c.last4);
    const title = { charge: `חיוב כרטיס •••• ${c.last4}`, hold: `תפיסת מסגרת בכרטיס •••• ${c.last4}`, refund: `זיכוי לכרטיס •••• ${c.last4}` }[a];
    const dl = App.dialog(title, `<div class="fgrid">
        <label>סכום (₪)<input type="number" id="d-amt" value="${a === 'refund' ? (charged.at(-1) ? charged.at(-1).amount : 0) : a === 'hold' ? 500 : Math.max(0, t.balance)}"></label>
        ${a === 'charge' ? `<label>מספר תשלומים<select id="d-n">${nums(12, 1)}</select></label><label>מסמך<select id="d-doc">${opt({ invrec: DOCS.invrec, receipt: DOCS.receipt }, 'invrec')}</select></label>` : ''}
        ${a === 'refund' ? `<label>על חיוב<select id="d-ref">${charged.map(x => `<option value="${U.esc(x.ref)}">${U.esc(x.at)} · ${U.money(x.amount)}</option>`).join('') || '<option value="">אין חיוב קודם בכרטיס הזה</option>'}</select></label><label>מסמך<select id="d-doc">${opt({ refund: DOCS.refund, none: DOCS.none }, 'refund')}</select></label>` : ''}
      </div>${a === 'hold' ? '<p class="muted">תפיסת מסגרת (J5) שומרת את הסכום בכרטיס בלי לחייב. אחר כך אפשר לחייב ממנה או לשחרר.</p>' : ''}`,
    [{ label: { charge: 'חיוב', hold: 'תפיסת מסגרת', refund: 'זיכוי' }[a], cls: a === 'refund' ? 'danger' : 'pri', fn: async () => {
      const amt = +dl.querySelector('#d-amt').value;
      if (!(amt > 0)) { U.toast('סכום לא תקין', 'err'); return false; }
      if (a === 'charge') {
        if (!overCheck(b, amt)) return false;
        const n = +dl.querySelector('#d-n').value;
        const r = await M().zcredit.chargeToken(c, amt, { payments: n, holder: c.holder });
        chargeLog('charge', amt, c, r.ReferenceNumber, { payments: n });
        await addPayment({ amount: amt, method: 'אשראי', ref: 'ZC-' + r.ReferenceNumber, payments: n, last4: c.last4 }, dl.querySelector('#d-doc').value);
        persist(`חיוב ${U.money(amt)} בכרטיס ${c.last4} (מדומה)`);
      } else if (a === 'hold') {
        const r = await M().zcredit.chargeToken(c, amt, { kind: 'hold', holder: c.holder });
        chargeLog('hold', amt, c, r.ReferenceNumber);
        persist(`תפיסת מסגרת ${U.money(amt)} בכרטיס ${c.last4} (מדומה)`);
      } else {
        const ref = dl.querySelector('#d-ref').value;
        const max = charged.reduce((s, x) => s + x.amount, 0) - b.charges.filter(x => x.kind === 'refund' && x.last4 === c.last4).reduce((s, x) => s + x.amount, 0);
        if (amt > max) { U.toast(`אפשר לזכות עד ${U.money(Math.max(0, max))} בכרטיס הזה`, 'err'); return false; }
        const r = await M().zcredit.chargeToken(c, amt, { kind: 'refund', refOrig: ref, holder: c.holder });
        chargeLog('refund', amt, c, r.ReferenceNumber);
        await addPayment({ amount: -amt, method: 'זיכוי אשראי', ref: 'ZC-' + r.ReferenceNumber, last4: c.last4 }, dl.querySelector('#d-doc').value);
        persist(`זיכוי ${U.money(amt)} לכרטיס ${c.last4} (מדומה)`);
      }
      U.toast('בוצע (מדומה)', 'ok'); return true;
    } }]);
  }

  async function holdAct(a, id) {
    const b = B, h = b.charges.find(x => x.id === id); if (!h) return;
    const c = Store.cards(b).find(x => x.last4 === h.last4) || { last4: h.last4 };
    if (a === 'release') { h.closed = 'שוחררה ' + U.now(); chargeLog('release', h.amount, c, h.ref); persist(`שוחררה מסגרת ${U.money(h.amount)} (מדומה)`); return; }
    const r = await M().zcredit.chargeToken(c, h.amount, { refOrig: h.ref, holder: c.holder });
    h.closed = 'חויבה ' + U.now();
    chargeLog('capture', h.amount, c, r.ReferenceNumber);
    await addPayment({ amount: h.amount, method: 'אשראי', ref: 'ZC-' + r.ReferenceNumber, last4: c.last4 }, 'invrec');
    persist(`חויבו ${U.money(h.amount)} מתוך המסגרת (מדומה)`);
  }

  /* Manual payment: method, currency with exchange rate, and the document to issue. Used here and on the booking page. */
  function manualDialog(b, done) {
    const t = Store.totals(b);
    const dl = App.dialog('רישום תשלום ידני', `<div class="fgrid">
      <label>סכום<input type="number" id="mp-amt" value="${t.depositDue || Math.max(0, t.balance)}"></label>
      <label>מטבע<select id="mp-cur">${opt({ ILS: '₪ שקל', USD: '$ דולר', EUR: '€ יורו' }, 'ILS')}</select></label>
      <label>שער<input type="number" step="0.01" id="mp-rate" value="1" disabled></label>
      <label>אמצעי תשלום<select id="mp-m"><option>מזומן</option><option>צ׳ק</option><option>העברה בנקאית</option><option>ביט</option><option>אשראי</option></select></label>
      <label>אסמכתא / מספר צ׳ק<input id="mp-ref"></label>
      <label>מסמך<select id="mp-doc">${opt({ invrec: DOCS.invrec, receipt: DOCS.receipt, none: DOCS.none }, 'invrec')}</select></label>
      </div><p class="muted" id="mp-ils"></p><p class="muted">השערים לדוגמה. בחיבור האמיתי יילקח השער היציג של בנק ישראל.</p>`,
    [{ label: 'רישום', cls: 'pri', fn: async () => {
      const orig = +dl.querySelector('#mp-amt').value, cur = dl.querySelector('#mp-cur').value, rate = +dl.querySelector('#mp-rate').value || 1;
      if (!(orig > 0)) { U.toast('הסכום חייב להיות גדול מאפס. החזר כספי עושים ב״זיכוי״ במסך התשלומים, ואז יוצאת חשבונית זיכוי', 'err'); return false; }
      const amount = Math.round(orig * rate);
      if (!overCheck(b, amount)) return false;
      b.payments.push({ id: U.uid('p'), amount, at: U.now(), method: dl.querySelector('#mp-m').value, ref: dl.querySelector('#mp-ref').value, currency: cur, orig, rate });
      const doc = dl.querySelector('#mp-doc').value;
      const withDoc = doc !== 'none' && (!Mock.off || !!PR);
      if (withDoc && PR && b === B) await makeDoc(b.payments.length - 1, doc);
      else if (withDoc && b.guest.name) {
        const p = b.payments.at(-1);
        const r = await M().icount.createDoc(b, amount, p.method, { doctype: doc, currency: cur });
        (b.invoices ||= []).push({ id: U.uid('i'), pay: b.payments.length - 1, doctype: doc, docnum: r.docnum, url: r.doc_url });
      }
      done(`נרשם תשלום ${U.money(amount)}${cur !== 'ILS' ? ` (${SYM[cur]}${orig} בשער ${rate})` : ''} ב${dl.querySelector('#mp-m').value}${withDoc ? ` והופקה ${DOCS[doc]} (מדומה)` : ''}`);
      return true;
    } }]);
    const upd = () => {
      const cur = dl.querySelector('#mp-cur').value, r = dl.querySelector('#mp-rate');
      if (cur === 'ILS') { r.value = 1; r.disabled = true; } else { if (r.disabled) r.value = RATES[cur]; r.disabled = false; }
      dl.querySelector('#mp-ils').textContent = cur === 'ILS' ? '' : `= ${U.money((+dl.querySelector('#mp-amt').value || 0) * (+r.value || 0))} בשקלים`;
    };
    dl.addEventListener('input', upd); dl.addEventListener('change', upd);
  }

  function mount(el) {
    root = el;
    root.addEventListener('click', async e => {
      const b = e.target.closest('button'); if (!b || b.disabled) return;
      if (B && !PR) B = Store.get(B.id) || B; // fresh data may have replaced the state since the screen opened
      b.disabled = true;
      try {
        if (b.dataset.ic) await IcountUI.action(b.dataset.ic, root, B, render);
        else if (b.dataset.amt && !b.dataset.x) { const f = root.querySelector('#c-amt'); if (f) f.value = b.dataset.amt; }
        else if (b.dataset.panel) { PANEL = PANEL === b.dataset.panel ? null : b.dataset.panel; render(); const pn = root.querySelector('#paypanel'); if (pn) pn.scrollIntoView({ behavior: 'smooth', block: 'nearest' }); }
        else if (b.dataset.x) await act(b.dataset.x, b);
        else if (b.dataset.req) await reqAct(b.dataset.req, b.dataset.id);
        else if (b.dataset.card) cardAct(b.dataset.card, b.dataset.id);
        else if (b.dataset.hold) await holdAct(b.dataset.hold, b.dataset.id);
        else if (b.dataset.doc) { await makeDoc(+b.dataset.doc, 'invrec'); persist(); }
      } catch (err) { U.toast(err.message, 'err'); }
      if (b.isConnected) b.disabled = false;
    });
  }

  return { mount, open, manualDialog };
})();
