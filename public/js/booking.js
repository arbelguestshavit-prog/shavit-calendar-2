/* Booking page: create and edit, guest, add-ons, deposit, signature, WhatsApp reminders. */
const Booking = (() => {
  let root, F = null, orig = null;
  // Other units in the same order, edited right here on the page (drafts until saved). GRM: saved ones the user removed.
  let G = [], GRM = [], origG = '[]';
  // Unsaved-changes tracking. Fields that are saved on the spot (payments, documents, log...) do not count.
  const LIVE = ['payments', 'card', 'cardRequest', 'invoices', 'signature', 'log', 'files', 'cards', 'requests', 'charges', 'icount', 'tasks'];
  let snap = '', left = true;
  const sig = () => JSON.stringify([Object.assign({}, F, Object.fromEntries(LIVE.map(k => [k, 0]))), G, GRM.length]);
  function leave(h) { left = true; App.go(h); }
  const SRC = Store.SOURCES;
  const STATUS = Store.STATUSES;
  const KIND = { stay: 'לינה', meal: 'ללא לינה (ארוחות בלבד)', block: 'חסימת יחידה' };
  const LANGS = { he: 'עברית', en: 'English', ru: 'Русский' };
  const DOCS = { invrec: 'חשבונית מס/קבלה', receipt: 'קבלה', invoice: 'חשבונית מס', refund: 'חשבונית זיכוי' };
  // Sample terms in the guest's language. Each booking keeps its own editable copy (b.terms).
  const TERMS = {
    he: [
      'שעת כניסה מ-{in}, שעת יציאה עד {out}. יציאה מאוחרת בתיאום מראש ובכפוף לזמינות.',
      'מקדמה של {pct}% משריינת את ההזמנה. היתרה משולמת עד יום ההגעה.',
      'ביטול עד 14 יום לפני ההגעה: ללא חיוב. 7–13 יום: חיוב 50% מהמקדמה. פחות מ-7 ימים: חיוב המקדמה המלאה.',
      'אין לעשן בתוך היחידות. מספר האורחים לא יעלה על המספר שהוזמן.',
      'האורחים אחראים לנזק שייגרם ליחידה ולציוד במהלך השהייה.',
    ],
    en: [
      'Check-in from {in}, check-out by {out}. Late check-out by prior arrangement and subject to availability.',
      'A deposit of {pct}% secures the booking. The balance is paid by the day of arrival.',
      'Cancellation up to 14 days before arrival: free. 7–13 days: 50% of the deposit is charged. Less than 7 days: the full deposit is charged.',
      'No smoking inside the units. The number of guests may not exceed the number booked.',
      'Guests are responsible for any damage to the unit and its equipment during the stay.',
    ],
    ru: [
      'Заезд с {in}, выезд до {out}. Поздний выезд по предварительной договорённости и при наличии возможности.',
      'Предоплата {pct}% гарантирует бронирование. Остаток оплачивается до дня заезда.',
      'Отмена за 14 дней до заезда и ранее: бесплатно. За 7–13 дней: удерживается 50% предоплаты. Менее чем за 7 дней: удерживается вся предоплата.',
      'Курение внутри номеров запрещено. Число гостей не должно превышать забронированное.',
      'Гости несут ответственность за ущерб номеру и оборудованию во время проживания.',
    ],
  };
  // Lines 2 and 3 talk about the deposit; with no deposit (0%) they are replaced, so the text still makes sense.
  const TERMS_NODEP = {
    he: ['ההזמנה משוריינת עם אישור ההזמנה. התשלום משולם עד יום ההגעה.', 'ביטול עד 14 יום לפני ההגעה: ללא חיוב. ביטול מאוחר יותר: בתיאום עם המקום.'],
    en: ['The booking is secured once it is confirmed. Payment is made by the day of arrival.', 'Cancellation up to 14 days before arrival: free. Later cancellation: by arrangement with the property.'],
    ru: ['Бронирование действительно после подтверждения. Оплата производится до дня заезда.', 'Отмена за 14 дней до заезда и ранее: бесплатно. Более поздняя отмена: по договорённости с администрацией.'],
  };
  const termsLines = (b, lang) => { const L = (TERMS[lang] || TERMS.he).slice(); if (!(+b.depositPct > 0)) L.splice(1, 2, ...(TERMS_NODEP[lang] || TERMS_NODEP.he)); return L; };
  const termsTemplate = (b, lang) => termsLines(b, lang).map((x, i) => `${i + 1}. ${x.replace('{pct}', +b.depositPct || 0).replace('{in}', b.checkinTime || '15:00').replace('{out}', b.checkoutTime || '11:00')}`).join('\n');
  const termsText = () => F.terms != null ? F.terms : termsTemplate(F, F.lang || 'he');

  const g = (o, path) => path.split('.').reduce((a, k) => a == null ? a : a[k], o);
  function s(o, path, v) { const ks = path.split('.'); const last = ks.pop(); ks.reduce((a, k) => a[k], o)[last] = v; }

  function open(id, preset) {
    if (id === 'new') {
      F = Store.blank(preset || {}); orig = null;
      // No unit asked for: start on the first unit that is free on these dates, not on a taken one.
      if (!(preset && 'unit' in preset) && F.kind === 'stay') { const free = Store.UNITS.find(u => !Store.conflicts(u.id, F.from, F.to).length); if (free) F.unit = free.id; }
    }
    else { const b = Store.get(id); if (!b) { U.toast('ההזמנה לא נמצאה', 'err'); leave('board'); return; } F = Object.assign(Store.EXTRA(), U.clone(b)); orig = Object.assign(Store.EXTRA(), U.clone(b)); }
    G = F.groupId && !F.isNew ? Store.state.bookings.filter(x => x.groupId === F.groupId && x.id !== F.id && Store.active(x)).sort((a, z) => (a.createdAt || '').localeCompare(z.createdAt || '')).map(x => Object.assign(Store.EXTRA(), U.clone(x))) : [];
    GRM = []; origG = JSON.stringify(G);
    render();
    snap = sig(); left = false;
  }

  /* ---- reminders (texts are samples) ---- */
  function reminders() {
    const b = F, t = Store.totals(b);
    const when = {
      confirm: 'מיד בשמירת ההזמנה',
      deposit: t.depositDue > 0 ? '24 שעות אחרי ההזמנה, אם לא שולמה' : !(t.deposit > 0) ? 'אין מקדמה בהזמנה הזאת, לא תישלח' : 'המקדמה שולמה, לא תישלח',
      arrival: `${U.dayLabel(U.add(b.from, -3))} ב-10:00`,
      checkin: `${U.dayLabel(b.from)} ב-09:00`,
      review: `${U.dayLabel(U.add(b.to, 1))} ב-12:00`,
    };
    return ShavitCore.messages(b, t, payLink('deposit'), Store.hasAddon(b, 'breakfast')).map(m => Object.assign(m, { when: when[m.k] }));
  }
  const payLink = kind => Store.payUrl(F, kind);

  // The lodging price field always shows a number: the typed price, or else the price-list price.
  // Typing a number fixes the price; emptying the field goes back to the price-list price.
  const lodgingValue = x => x.priceOverride != null && x.priceOverride !== '' ? x.priceOverride : (x.kind === 'stay' && x.unit ? Store.totals(x).lodgingCalc : '');
  function syncPrices() {
    if (!root) return;
    const set = (el, x) => { if (el && el !== document.activeElement && (x.priceOverride == null || x.priceOverride === '')) el.value = lodgingValue(x); };
    set(root.querySelector('[data-k="priceOverride"]'), F);
    G.forEach((d, i) => set(root.querySelector(`[data-gk="${i}.priceOverride"]`), d));
  }

  /* ---- render ---- */
  function opt(map, cur) { return Object.entries(map).map(([k, v]) => `<option value="${k}" ${String(cur) === k ? 'selected' : ''}>${U.esc(typeof v === 'string' ? v : v.label)}</option>`).join(''); }
  const inp = (path, label, type = 'text', extra = '') => `<label>${label}<input type="${type}" data-k="${path}" value="${U.esc(g(F, path) ?? '')}" ${type === 'number' ? 'inputmode="numeric"' : ''} ${extra}></label>`;

  // The owner's own WhatsApp: each button opens WhatsApp (phone or computer) in the chat with the guest,
  // with a ready text that the owner can edit and sends by hand. Nothing is sent by the system.
  function waBar(b) {
    const wa = (label, text, hint) => `<a class="btn wa" target="_blank" rel="noopener" href="${U.esc(Store.waLink(b, text))}"${hint ? ` title="${U.esc(hint)}"` : ''}>${label}</a>`;
    if (!Store.waLink(b)) return `<div class="wabar" role="group" aria-label="וואטסאפ שלי"><b>וואטסאפ שלי:</b> <span class="muted">חסר מספר טלפון של האורח</span></div>`;
    const t = Store.waTexts(b);
    return `<div class="wabar" role="group" aria-label="וואטסאפ שלי"><b>וואטסאפ שלי:</b>
        ${wa('צ׳אט עם האורח', '', 'פותח את השיחה עם האורח, בלי טקסט מוכן')}
        ${t.invoice ? wa('החשבונית מוכנה', t.invoice, 'הודעה עם הקישור לחשבונית האחרונה שהופקה') : '<button class="btn wa" disabled title="עוד לא הופקה חשבונית להזמנה הזאת">החשבונית מוכנה</button>'}
        ${Mock.off ? '<button class="btn wa" disabled title="הלינק יופעל כשהסליקה תחובר באמת">לינק לתשלום באשראי</button>' : wa('לינק לתשלום באשראי', t.pay, 'הודעה עם הלינק לתשלום והסכום')}
        ${Mock.off ? '<button class="btn wa" disabled title="הלינק יופעל כשהסליקה תחובר באמת">אשראי לביטחון</button>' : wa('אשראי לביטחון', t.guarantee, 'הודעה עם הלינק לאשראי לביטחון, בלי חיוב')}
        ${wa('אישור הזמנה', Store.confirmText(b), 'הודעת אישור ההזמנה')}
        ${reminders().filter(r => r.k === 'arrival' || r.k === 'review').map(r => wa(r.title, r.text, 'הודעה מוכנה, נשלחת רק כשלוחצים שלח בוואטסאפ')).join('')}
      </div>`;
  }

  function render() {
    const b = F, isStay = b.kind === 'stay', isBlock = b.kind === 'block';
    const unitOpts = `${isStay ? `<option value="" ${!b.unit ? 'selected' : ''}>ללא שיבוץ (חניה)</option>` : ''}${isStay && !G.length ? '<option value="all">כל המתחם (כל 7 היחידות)</option>' : ''}${Store.UNITS.map(u => `<option value="${u.id}" ${+b.unit === u.id ? 'selected' : ''}>${U.esc(u.name)} · ${U.esc(u.type)} (עד ${u.max})</option>`).join('')}`;
    const title = b.isNew ? (isBlock ? 'חסימה חדשה' : b.kind === 'meal' ? 'הזמנה בלי לינה' : 'הזמנה חדשה') : `${isBlock ? 'חסימה' : 'הזמנה'}: ${U.esc(b.guest.name || 'ללא שם')}`;
    const n = isStay && b.to > b.from ? U.diff(b.from, b.to) : 0;
    const origins = [...new Set([...Store.ORIGINS, b.origin].filter(Boolean))];
    root.innerHTML = `
      <div class="ph"><a href="#board" class="back">→ ללוח התפוסה</a><h1>${title}</h1>
        <p>${b.extRef ? `מספר בבוקינג ${U.esc(b.extRef)} · ` : ''}${b.isNew ? `כל השדות ניתנים לעריכה.${Mock.off ? '' : ' נתונים לדוגמה.'}` : `<span class="stp st-${b.status}">${U.esc(STATUS[b.status] || b.status)}</span> · מספר הזמנה <b>${U.esc(b.num || b.id)}</b>`}</p></div>
      ${b.isNew || isBlock ? '' : `<div class="bktools" role="toolbar" aria-label="פעולות על ההזמנה">
        <button data-t="print">צפייה והדפסה</button>
        <span class="sendgrp" role="group" aria-label="שליחת ההזמנה לאישור וחתימה"><span>שליחה לאישור וחתימה:</span><button data-t="send-whatsapp">וואטסאפ</button><button data-t="send-sms">SMS</button><button data-t="send-email">מייל</button></span>
        <a class="btn" href="#pay-${U.esc(b.id)}">כרטיסי אשראי ותשלומים</a>
        <button data-t="files">קבצים${b.files && b.files.length ? ` (${b.files.length})` : ''}</button>
        ${b.guestId ? `<a class="btn ghost" href="#guest-${U.esc(b.guestId)}">כרטיס לקוח</a>` : ''}
        ${b.status !== 'cancelled' && b.kind === 'stay' ? (b.status === 'checkedin' ? '<button class="pri" data-t="checkout">צ׳ק אאוט</button>' : b.status !== 'checkedout' ? '<button class="pri" data-t="checkin">צ׳ק אין</button>' : '') : ''}
      </div>
      ${waBar(b)}`}
      <div class="bk">
        <div class="bkmain">
          <section class="card"><h2>1. סטטוס ותאריכים</h2>
            <div class="fgrid">
              <label>סוג<select data-k="kind" data-re="1">${opt(KIND, b.kind)}</select></label>
              ${isBlock ? '' : `<label>סטטוס<select data-k="status" data-re="1">${opt(STATUS, b.status)}</select></label>
              <label>ערוץ מכירה<select data-k="source" data-re="1">${opt(SRC, b.source)}</select></label>`}
              ${b.kind === 'meal' ? '' : `<label class="w2">יחידה<select data-k="unit" data-num="1" data-re="1">${unitOpts}</select></label>`}
              <span class="fbreak" aria-hidden="true"></span>
              <label>${b.kind === 'meal' ? 'תאריך' : 'כניסה'}<input type="date" data-k="from" data-re="1" value="${b.from}"></label>
              ${b.kind === 'meal' ? '' : `${isBlock ? '' : `<label>שעת כניסה<input type="time" data-k="checkinTime" value="${U.esc(b.checkinTime || '15:00')}"></label>`}
              <label>יציאה<input type="date" data-k="to" data-re="1" value="${b.to}"></label>
              ${isBlock ? '' : `<label>שעת יציאה<input type="time" data-k="checkoutTime" value="${U.esc(b.checkoutTime || '11:00')}"></label>`}`}
              <p class="nn" id="nn">${n ? `${n} ${n === 1 ? 'לילה' : 'לילות'}` : ''}</p>
            </div>
            <div id="bk-warn"></div>
          </section>

          <section class="card"><h2>${isBlock ? 'סיבת החסימה' : '2. לקוח'}</h2>
            <div class="fgrid">
              ${inp('guest.name', isBlock ? 'סיבה' : 'שם', 'text', `autocomplete="off"${isBlock || b.guestId ? '' : ' placeholder="שם או טלפון" title="מחפש גם לקוח קיים לפי שם או טלפון"'}`)}
              ${isBlock ? '' : `${inp('guest.phone', 'טלפון (וואטסאפ)', 'tel', 'dir="ltr"')}${inp('guest.email', 'אימייל', 'email', 'dir="ltr"').replace('<label>', '<label class="w2">')}${inp('guest.idNo', 'ת״ז או דרכון (לחשבונית)', 'text')}
              <label>שפת הלקוח<select data-k="lang" data-re="1">${opt(LANGS, b.lang || 'he')}</select></label>
              <label class="cl"><input type="checkbox" data-k="vatExempt" data-re="1" ${b.vatExempt ? 'checked' : ''}> תייר, פטור ממע״מ</label>`}
            </div>
            ${isBlock ? '' : '<div id="cust-res"></div>'}
            <div id="guest-hint"></div>
            ${isBlock ? `<label class="full">הערות<textarea data-k="notes" rows="2">${U.esc(b.notes)}</textarea></label>` : ''}
          </section>

          ${isBlock ? '' : `
          <section class="card"><h2>3. ${b.kind === 'meal' ? 'אורחים' : 'יחידה ואורחים'}</h2>
            <div class="fgrid">
              ${inp('adults', 'מבוגרים', 'number', 'min="0" data-re="1"')}${inp('children', 'ילדים עד 12', 'number', 'min="0" data-re="1"')}
              ${isStay ? `<label>מחיר לינה (₪)<input type="number" min="0" data-k="priceOverride" inputmode="numeric" value="${lodgingValue(b)}"></label>
              ${inp('voucher', 'מספר שובר (אם יש)', 'text')}` : ''}
            </div>
            ${isStay ? '<div id="grp-box"></div>' : ''}
          </section>

          <section class="card"><h2>4. תוספות</h2><div id="addon-box"></div></section>

          <section class="card"><h2>5. סיכום מחיר</h2>
            <div class="fgrid">
              <label>הנחה<input type="number" data-k="discount" min="0" inputmode="numeric" value="${+b.discount || ''}" placeholder="0"></label>
              <label>סוג ההנחה<select data-k="discountType">${opt({ sum: '₪ סכום', pct: '% אחוז' }, b.discountType || 'sum')}</select></label>
              ${inp('depositPct', 'מקדמה (%)', 'number', 'min="0" max="100"')}
            </div>
            <div id="price-box"></div>
          </section>

          <section class="card"><h2>6. כרטיס אשראי ותשלום</h2>
            <div id="card-box"></div>
            <div id="pay-box"></div>
            <details class="payx"><summary>מסוף סליקה ומסמכי iCount</summary>
              <div class="fgrid">
                <label>מסוף סליקה<select id="pay-prov">${opt({ zcredit: 'Z-Credit', icount: 'מסוף iCount' }, Store.state.settings.payProvider)}</select></label>
              </div>
              <div class="iclist"><h3 class="ich">iCount (חיבור דמה)</h3>${IcountUI.lists(b)}</div>
            </details>
          </section>

          <section class="card"><h2>7. הערות ללקוח</h2>
            <p class="muted">מופיעות באישור ההזמנה שהאורח מקבל.</p>
            <label class="full">הערות ללקוח<textarea data-k="custNotes" rows="2">${U.esc(b.custNotes || '')}</textarea></label>
          </section>

          <details class="card fold"><summary><h2>8. תקנון וחתימה${b.signature ? ' <small class="muted">· נחתם</small>' : ''}</h2></summary>
            <div class="fgrid"><label>נוסח התקנון<select id="terms-lang">${opt(LANGS, b.termsLang || b.lang || 'he')}</select></label></div>
            <label class="full">התקנון של ההזמנה הזאת (אפשר לערוך)<textarea id="terms-text" data-k="terms" rows="7" dir="${(b.termsLang || b.lang || 'he') === 'he' ? 'rtl' : 'ltr'}">${U.esc(termsText())}</textarea></label>
            <div class="btns"><button class="ghost" data-terms="restore">שחזור הנוסח המקורי</button></div>
            <p class="muted">נוסח התקנון לדוגמה בלבד.</p>
            <div id="sig-box"></div>
          </details>

          <details class="card fold"${b.notes ? ' open' : ''}><summary><h2>9. מידע פנימי${b.notes ? '' : (b.files || []).length ? ` <small class="muted">· ${(b.files || []).length} קבצים</small>` : ''}</h2></summary>
            <div class="fgrid">
              <label>מקור ההגעה<select data-k="origin"><option value="">לא ידוע</option>${origins.map(o => `<option ${o === b.origin ? 'selected' : ''}>${U.esc(o)}</option>`).join('')}</select></label>
              ${inp('agent', 'סוכן', 'text')}${inp('car', 'מספר רכב (לחניה)', 'text', 'dir="ltr"')}
            </div>
            <label class="full">הערות פנימיות (האורח לא רואה)<textarea data-k="notes" rows="2">${U.esc(b.notes)}</textarea></label>
            ${(b.invoices || []).length ? `<p>מסמכים שהופקו: ${b.invoices.map(i => `${U.esc(DOCS[i.doctype] || 'חשבונית מס/קבלה')} ${U.esc(i.docnum)}`).join(' · ')}</p>` : ''}
            <div id="files-box"></div>
          </details>

`}

          <section class="card tasks-card"><h2>🔔 תזכורות שלי${Tasks.openOf(b).length ? ` <span class="cnt">${Tasks.openOf(b).length}</span>` : ''}</h2><div id="task-box"></div></section>

          ${b.log && b.log.length ? `<details class="card fold"><summary><h2>יומן פעולות <small class="muted">(${b.log.length})</small></h2></summary><ul class="log">${b.log.slice().reverse().map(l => `<li><small>${U.esc(l.at)}</small> ${U.esc(l.text)}</li>`).join('')}</ul></details>` : ''}
        </div>

        <aside class="bkside"><div class="card sticky" id="sum-box"></div></aside>
      </div>
      <div class="mbar" id="mbar"></div>`;
    taskBox();
    if (!isBlock) { addonBox(); cardBox(); payBox(); sigBox(); filesBox(); if (isStay) grpBox(); }
    summary();
  }

  function warnings() {
    const out = issues(F).map(([level, , msg]) => [level, msg]);
    if (F.kind === 'stay' && !F.unit && (F.priceOverride == null || F.priceOverride === '')) out.push(['warn', 'בלי יחידה אין מחיר לינה, ולכן הסכום ולינק התשלום יוצאים ₪0. בחרו יחידה, או הקלידו מחיר לינה.']);
    return out;
  }

  /* Checks for one unit of the order. Clashes with the other units of the same order are
     checked against what is on the screen now, not against their saved copies. */
  const gIds = () => new Set([F.id, ...G.map(x => x.id), ...GRM.map(x => x.id)]);
  function clashes(b, self = b) {
    if (!b.unit || !(b.to > b.from) || !Store.active(b)) return [];
    const ids = gIds();
    return Store.conflicts(+b.unit, b.from, b.to, b.id).filter(x => !ids.has(x.id))
      .concat([F, ...G].filter(o => o !== self && Store.active(o) && +o.unit === +b.unit && o.kind === 'stay' && o.from < b.to && b.from < o.to));
  }
  function issues(b) {
    const out = Store.checkStay(b).filter(i => i[1] !== 'conflict');
    if (b.kind === 'block' || b.kind === 'stay') {
      const c = clashes(b);
      if (c.length) out.unshift(['err', 'conflict', `יחידה ${b.unit} תפוסה בתאריכים האלה: ${c.map(x => `${x === F ? 'יחידה 1 בהזמנה הזאת' : G.includes(x) ? `יחידה ${G.indexOf(x) + 2} בהזמנה הזאת` : x.guest.name} (${U.dm(x.from)}–${U.dm(x.to)})`).join(', ')}`]);
    }
    return out;
  }


  function matchGuest() {
    if (F.kind === 'block') return null;
    return (F.guestId && Store.guest(F.guestId)) || Store.findGuest(F.guest.phone);
  }
  function guestHint() {
    const box = root.querySelector('#guest-hint'); if (!box) return;
    const g = matchGuest();
    if (!g) {
      const same = F.guest.name.trim().length > 2 && Store.state.guests.find(x => x.name === F.guest.name.trim());
      box.innerHTML = same ? `<p class="msg warn">יש כבר כרטיס אורח בשם הזה עם טלפון ${U.esc(same.phone)}. <a href="#guest-${same.id}">לכרטיס</a>${same.blacklist ? ' · <b>ברשימה השחורה</b>' : ''}</p>` : '';
      return;
    }
    const s = Guests.stats(g);
    const prev = s.bs.filter(x => x.id !== F.id && x.status !== 'cancelled' && x.kind === 'stay' && x.from < U.today());
    box.innerHTML = `${g.blacklist ? `<p class="msg err big">האורח ברשימה השחורה${g.blReason ? ': ' + U.esc(g.blReason) : ''}</p>` : ''}
      <div class="ghint ${g.blacklist ? 'bl' : ''}"><b>${prev.length ? `אורח חוזר: ${prev.length === 1 ? 'שהייה קודמת אחת' : prev.length + ' שהיות קודמות'}` : 'יש כרטיס אורח'}${g.vip ? ' · VIP' : ''}</b>
      ${prev[0] ? `<span>ביקור אחרון ${U.dmy(prev[0].from)}${prev[0].unit ? ', יחידה ' + prev[0].unit : ''}</span>` : ''}
      ${g.notes ? `<span>הערות: ${U.esc(g.notes)}</span>` : ''}
      <a href="#guest-${g.id}">לכרטיס האורח</a></div>`;
  }

  function priceRows(b, t) {
    return `<dl class="sum">
        ${b.kind === 'stay' ? `<dt>${Store.nights(b).length} לילות</dt><dd>${U.money(t.lodging)}</dd>${t.los ? `<dt class="muted">כולל הנחת ${t.los.pct}% לשהות של ${t.los.nights}+ לילות</dt><dd class="muted">−${U.money(t.los.amount)}</dd>` : ''}${t.repriced ? '<dt class="muted" style="grid-column:1/-1">התאריכים או היחידה השתנו: לילות חדשים מחושבים לפי המחירון של היום. שאר הלילות נשארים במחיר שבו ההזמנה נסגרה.</dt>' : ''}` : ''}
        ${b.addons.map(x => `<dt>${U.esc(x.name)}</dt><dd>${U.money(t.addons[x.lid])}</dd>`).join('')}
        ${t.discount ? `<dt>הנחה${b.discountType === 'pct' ? ` ${+b.discount}%` : ''}</dt><dd>−${U.money(t.discount)}</dd>` : ''}
        <dt class="muted">לפני מע״מ</dt><dd class="muted">${U.money(t.beforeVat)}</dd>
        <dt class="muted">${t.vatExempt ? 'פטור ממע״מ (תייר)' : `מע״מ ${t.vatPct}%`}</dt><dd class="muted">${U.money(t.vat)}</dd>
        <dt class="tot">סה״כ${t.vatExempt ? ' בלי מע״מ' : ' כולל מע״מ'}</dt><dd class="tot">${U.money(t.total)}</dd>
        <dt>מקדמה ${+b.depositPct || 0}%</dt><dd>${U.money(t.deposit)}</dd>
        <dt>שולם</dt><dd class="ok">${U.money(t.paid)}</dd>
        <dt class="tot">יתרה</dt><dd class="tot">${U.money(t.balance)}</dd>
      </dl>`;
  }

  function summary() {
    const b = F, t = Store.totals(b), ns = Store.nights(b);
    guestHint(); syncPrices();
    root.querySelector('#bk-warn').innerHTML = warnings().map(([k, m]) => `<p class="msg ${k}">${U.esc(m)}</p>`).join('');
    for (const o of root.querySelectorAll('output[data-sum]')) o.textContent = U.money(t.addons[o.dataset.sum] || 0);
    const isBlock = b.kind === 'block';
    const nn = root.querySelector('#nn'); if (nn) { const n = b.kind !== 'meal' && b.to > b.from ? U.diff(b.from, b.to) : 0; nn.textContent = n ? `${n} ${n === 1 ? 'לילה' : 'לילות'}` : ''; }
    const pb = root.querySelector('#price-box'); if (pb) pb.innerHTML = priceRows(b, t);
    // Linked units: the whole order's total.
    const others = G.filter(x => Store.active(x));
    gInfoAll();
    const gt = others.reduce((a, x) => { const y = Store.totals(x); a.total += y.total; a.paid += y.paid; a.balance += y.balance; return a; }, { total: t.total, paid: t.paid, balance: t.balance });
    root.querySelector('#mbar').innerHTML = `<span>${isBlock ? 'חסימה' : others.length ? `כל ההזמנה (${others.length + 1} יחידות) <b>${U.money(gt.total)}</b> · יתרה ${U.money(gt.balance)}` : `סה״כ <b>${U.money(t.total)}</b> · יתרה ${U.money(t.balance)}`}</span><button class="save" data-a="save">${b.isNew ? 'יצירה' : 'שמירה'}</button>`;
    root.querySelector('#sum-box').innerHTML = isBlock ? `
      <h2>חסימה</h2><p>${b.unit ? 'יחידה ' + b.unit : ''}<br>${U.dayLabel(b.from)} עד ${U.dayLabel(b.to)}</p>
      <div class="acts"><button class="save" data-a="save">שמירה</button>${b.isNew ? '' : (b.status === 'cancelled' ? '<button class="ghost" data-a="restore">שחזור החסימה</button>' : '<button class="danger" data-a="delete">ביטול החסימה</button>')}<button class="ghost" data-a="back">חזרה בלי לשמור</button></div>` : `
      <h2>סיכום ההזמנה</h2>
      <p class="sumhead">${U.esc(b.guest.name || 'אורח חדש')}${b.unit ? ` · יחידה ${b.unit}` : ''}<br><small>${U.dayLabel(b.from)} ${U.esc(b.checkinTime || '')} עד ${U.dayLabel(b.to)} ${U.esc(b.checkoutTime || '')} · ${+b.adults || 0} מבוגרים${+b.children ? `, ${+b.children} ילדים` : ''}${+b.infants ? `, ${+b.infants} תינוקות` : ''}</small></p>
      ${priceRows(b, t)}
      ${others.length ? `<div class="grpsum"><b>כל ההזמנה (${others.length + 1} יחידות)</b><span>סה״כ ${U.money(gt.total)} · שולם ${U.money(gt.paid)} · יתרה ${U.money(gt.balance)}</span></div>` : ''}
      <p class="pill ${t.depositDue > 0 ? 'warn' : t.balance <= 0 || t.deposit > 0 ? 'ok' : 'none'}">${t.depositDue > 0 ? `חסרה מקדמה: ${U.money(t.depositDue)}` : t.balance <= 0 ? 'שולם במלואו' : t.deposit > 0 ? 'המקדמה שולמה' : t.paid > 0 ? `שולם ${U.money(t.paid)}, אין מקדמה` : 'אין מקדמה בהזמנה הזאת'}</p>
      ${b.kind === 'stay' && ns.length ? `<details><summary>פירוט לילות</summary><ul class="nights">${ns.map(n => `<li><span>${U.dayLabel(n.date)}</span><span>${U.money(n.price)}${n.extra ? ` + ${U.money(n.extra)} נוספים` : ''}</span></li>`).join('')}</ul>${b.priceOverride != null && b.priceOverride !== '' ? `<p class="muted">לפי המחירון: ${U.money(t.lodgingCalc)}</p>` : ''}</details>` : ''}
      <div class="acts">
        <button class="save" data-a="save">${b.isNew ? 'יצירת ההזמנה' : 'שמירת שינויים'}</button>
        ${b.isNew ? '' : b.status === 'cancelled' ? '<button class="ghost" data-a="restore">שחזור ההזמנה</button>' : '<button class="danger" data-a="cancel">ביטול ההזמנה</button>'}
        <button class="ghost" data-a="back">חזרה בלי לשמור</button>
      </div>`;
  }

  /* ---- linked units (several units in one order, like EZGO "מספר חדרים") ---- */
  function grpBox() {
    const box = root.querySelector('#grp-box'); if (!box) return;
    box.innerHTML = `<div class="grp">
      <div class="grphead"><b>${G.length ? 'יחידה 1 בהזמנה היא היחידה שלמעלה. יחידות נוספות:' : 'יחידות נוספות באותה הזמנה'}</b></div>
      ${G.length ? G.map((d, i) => gUnit(d, i)).join('') : '<p class="muted">אפשר להוסיף עוד יחידה לאותו לקוח. לכל יחידה תאריכים, אורחים ומחיר משלה (למשל יחידה אחת לשני לילות ועוד אחת ללילה אחד).</p>'}
      <button data-grp="add">+ הוספת יחידה נוספת להזמנה</button></div>`;
    gInfoAll();
  }
  function unitOpts(d) {
    return Store.UNITS.map(u => {
      const busy = clashes(Object.assign({}, d, { unit: u.id }), d).length > 0;
      return `<option value="${u.id}" ${+d.unit === u.id ? 'selected' : ''}>יחידה ${u.id} · ${U.esc(u.type)}${busy ? ' (תפוסה)' : ''}</option>`;
    }).join('') + `<option value="" ${d.unit ? '' : 'selected'}>בחניה, בלי יחידה</option>`;
  }
  function gUnit(d, i) {
    const n = (f, label, a = '') => `<label>${label}<input type="number" min="0" inputmode="numeric" data-gk="${i}.${f}" value="${d[f] ?? ''}" ${a}></label>`;
    return `<div class="gunit" data-gi="${i}">
      <div class="guhead"><b>יחידה ${i + 2} בהזמנה</b>${d.isNew ? '<span class="pill">חדשה, תישמר בשמירה</span>' : `<span class="stp st-${d.status}">${U.esc(STATUS[d.status] || '')}</span>`}
        <button type="button" class="ghost sm" data-grm="${i}">הסרה מההזמנה</button></div>
      <div class="fgrid">
        <label>יחידה<select data-gk="${i}.unit">${unitOpts(d)}</select></label>
        <label>כניסה<input type="date" data-gk="${i}.from" value="${d.from}"></label>
        <label>יציאה<input type="date" data-gk="${i}.to" value="${d.to}"></label>
        ${n('adults', 'מבוגרים')}${n('children', 'ילדים עד 12')}
        <label>מחיר לינה (₪)<input type="number" min="0" inputmode="numeric" data-gk="${i}.priceOverride" value="${lodgingValue(d)}"></label>
      </div>
      <p class="gunote" data-gn="${i}"></p><div data-gw="${i}"></div>
      ${d.isNew ? '' : `<a class="muted" href="#booking-${d.id}">פתיחת היחידה בדף נפרד (תוספות, תשלומים)</a>`}
    </div>`;
  }
  function gInfo(i) {
    const d = G[i]; if (!d || !root) return;
    const note = root.querySelector(`[data-gn="${i}"]`), w = root.querySelector(`[data-gw="${i}"]`); if (!note) return;
    const t = Store.totals(d), nn = d.to > d.from ? U.diff(d.from, d.to) : 0;
    note.innerHTML = `${U.dayLabel(d.from)} עד ${U.dayLabel(d.to)} · <b>${nn === 1 ? 'לילה אחד' : nn + ' לילות'}</b> · לינה ${U.money(t.lodging)}${d.addons.length ? ` · תוספות ${U.money(Object.values(t.addons).reduce((x, y) => x + y, 0))}` : ''} · סה״כ ${U.money(t.total)}`;
    w.innerHTML = issues(d).map(([k, , m]) => `<p class="msg ${k}">${U.esc(m)}</p>`).join('');
  }
  function gInfoAll() { G.forEach((_, i) => gInfo(i)); }

  /* ---- customer search (pick an existing guest card) ---- */
  function custSearch(q) {
    const box = root.querySelector('#cust-res'); if (!box) return;
    q = q.trim();
    if (q.length < 2) { box.innerHTML = ''; return; }
    const k = q.replace(/\D/g, '');
    const list = Store.state.guests.filter(g => g.name.includes(q) || (k.length >= 3 && String(g.phone).replace(/\D/g, '').includes(k))).slice(0, 6);
    box.innerHTML = list.length ? `<p class="muted">לקוחות קיימים, לחיצה ממלאת את הפרטים:</p><ul class="cres">${list.map(g => `<li><button data-cust="${g.id}">${U.esc(g.name)} <small dir="ltr">${U.esc(g.phone)}</small>${g.vip ? ' ★' : ''}${g.blacklist ? ' <b class="bad">רשימה שחורה</b>' : ''}</button></li>`).join('')}</ul>` : '';
  }

  /* ---- card details (as B-On: holder, ID, last 4 digits, expiry; never the full number) ---- */
  function cardBox() {
    const b = F, box = root.querySelector('#card-box'); if (!box) return;
    const cs = Store.cards(b);
    box.innerHTML = `<div class="cards">${cs.length ? cs.map(c => `<div class="ccard"><b>${U.esc(c.brand || 'כרטיס')} •••• ${U.esc(c.last4)}</b><span>תוקף ${U.esc(String(c.exp || '').replace(/^(\d\d)(\d\d)$/, '$1/$2'))}</span><span>${U.esc(c.holder || b.guest.name || '')}${c.idNo ? ' · ת״ז ' + U.esc(c.idNo) : ''}</span>${c.guarantee ? '<small>כרטיס ביטחון</small>' : ''}</div>`).join('') : '<p class="muted">אין כרטיס שמור. מספר כרטיס מלא אף פעם לא נשמר אצלנו: רק טוקן של חברת הסליקה, 4 ספרות אחרונות ותוקף.</p>'}</div>
      ${Pick(b)}`;
  }

  // Like B-On: four clear buttons. Each opens the payments screen on that one action.
  function Pick(b) {
    const a = (panel, label) => `<a class="btn" href="#pay-${U.esc(b.id)}" data-panel="${panel}" ${b.isNew ? 'data-needsave="1"' : ''}>${label}</a>`;
    return `<div class="paypick">
      <p class="pq">אני רוצה לבצע:</p><div class="pbig">${a('charge', 'חיוב חד פעמי')}${a('verify', 'אימות ושמירת אשראי')}</div>
      <p class="pq">אני רוצה לשלוח בקשה:</p><div class="pbig">${a('request', 'בקשה לביצוע תשלום')}${a('guarantee', 'בקשה לפרטי אשראי לביטחון')}</div>
    </div>`;
  }

  /* ---- files (names only in this stage) ---- */
  function filesBox() {
    const b = F, box = root.querySelector('#files-box'); if (!box) return;
    box.innerHTML = `<div class="files"><b>קבצים מצורפים</b>
      ${(b.files || []).length ? `<ul>${b.files.map((f, i) => `<li>${U.esc(f.name)} <small>${Math.max(1, Math.round(f.size / 1024))}KB · ${U.esc(f.at)}</small> <button class="sm ghost" data-frm="${i}">הסרה</button></li>`).join('')}</ul>` : ''}
      <label class="btn">צירוף קובץ<input type="file" id="file-in" multiple hidden></label>
      <p class="muted">בשלב הזה נשמר רק שם הקובץ. אחסון הקבצים עצמם יחובר בהמשך (Cloudflare R2), אחרי אישור.</p></div>`;
  }

  /* ---- toolbar ---- */
  async function toolAction(a) {
    const b = F, t = Store.totals(b);
    if (a === 'print') return printView();
    if (a === 'files') { const fd = root.querySelector('#files-box').closest('details'); if (fd) fd.open = true; root.querySelector('#files-box').scrollIntoView({ behavior: 'smooth', block: 'center' }); return; }
    if (a === 'checkin' || a === 'checkout') {
      b.status = a === 'checkin' ? 'checkedin' : 'checkedout';
      const stored = Store.get(b.id); if (stored) stored.status = b.status;
      log(a === 'checkin' ? 'בוצע צ׳ק אין' : 'בוצע צ׳ק אאוט'); render();
      U.toast(a === 'checkin' ? 'האורחים סומנו כ״נכנסו״' : 'האורחים סומנו כ״יצאו״', 'ok'); return;
    }
    if (a.startsWith('send-')) {
      const ch = a.slice(5);
      const link = `https://pay.shavit.example/b/${b.id}/view`;
      const text = `שלום ${(b.guest.name || '').split(' ')[0]}, פרטי ההזמנה שלכם בצימרים שביט (${U.dm(b.from)}–${U.dm(b.to)}, סה״כ ${U.money(t.total)}) והתקנון לחתימה: ${link}`;
      if (ch === 'email') { if (!b.guest.email) return U.toast('חסר אימייל של האורח', 'err'); await Mock.email.send(b.guest.email, 'אישור הזמנה וחתימה על התקנון · צימרים שביט', text, 'booking_view'); }
      else { if (!b.guest.phone) return U.toast('חסר טלפון של האורח', 'err'); await Mock[ch === 'sms' ? 'sms' : 'whatsapp'].send(b.guest.phone, text, 'booking_view'); }
      const word = { whatsapp: 'בוואטסאפ', sms: 'ב-SMS', email: 'במייל' }[ch];
      log(`נשלחו פרטי ההזמנה לאישור וחתימה ${word} (מדומה)`); render(); U.toast(`נשלח ${word} (מדומה)`, 'ok');
    }
  }
  function printView() {
    const b = F, t = Store.totals(b);
    const w = window.open('', '_blank');
    if (!w) return U.toast('הדפדפן חסם חלון חדש', 'err');
    w.document.write(`<!DOCTYPE html><html lang="${b.lang || 'he'}" dir="${(b.lang || 'he') === 'he' ? 'rtl' : 'ltr'}"><head><meta charset="utf-8"><title>הזמנה ${U.esc(b.guest.name)}</title>
      <style>body{font-family:Heebo,Arial,sans-serif;max-width:720px;margin:24px auto;padding:0 16px;color:#1b2a4a}h1{font-size:22px}table{width:100%;border-collapse:collapse}td{padding:6px;border-bottom:1px solid #ddd}td:last-child{text-align:end}pre{white-space:pre-wrap;font-family:inherit}.muted{color:#667}</style></head><body>
      <h1>צימרים שביט · אישור הזמנה${b.num ? ' ' + b.num : ''}</h1>${Mock.off ? '' : '<p class="muted">מסמך לדוגמה, נתונים מזויפים</p>'}
      <p><b>${U.esc(b.guest.name)}</b> · ${U.esc(b.guest.phone)}<br>${b.unit ? 'יחידה ' + b.unit + ' · ' : ''}${U.dmy(b.from)} ${U.esc(b.checkinTime || '')} עד ${U.dmy(b.to)} ${U.esc(b.checkoutTime || '')}<br>${+b.adults || 0} מבוגרים${+b.children ? `, ${+b.children} ילדים` : ''}${+b.infants ? `, ${+b.infants} תינוקות` : ''}</p>
      <table>${b.kind === 'stay' ? `<tr><td>לינה</td><td>${U.money(t.lodging)}</td></tr>` : ''}${b.addons.map(x => `<tr><td>${U.esc(x.name)}</td><td>${U.money(t.addons[x.lid])}</td></tr>`).join('')}${t.discount ? `<tr><td>הנחה</td><td>−${U.money(t.discount)}</td></tr>` : ''}<tr><td>לפני מע״מ</td><td>${U.money(t.beforeVat)}</td></tr><tr><td>${t.vatExempt ? 'פטור ממע״מ' : 'מע״מ ' + t.vatPct + '%'}</td><td>${U.money(t.vat)}</td></tr><tr><td><b>סה״כ</b></td><td><b>${U.money(t.total)}</b></td></tr><tr><td>שולם</td><td>${U.money(t.paid)}</td></tr><tr><td><b>יתרה</b></td><td><b>${U.money(t.balance)}</b></td></tr></table>
      ${b.custNotes ? `<h2>הערות</h2><p>${U.esc(b.custNotes)}</p>` : ''}<h2>תקנון</h2><pre>${U.esc(termsText())}</pre>
      ${b.signature ? `<p>נחתם על ידי ${U.esc(b.signature.name)} ב-${U.esc(b.signature.at)}</p><img src="${b.signature.img}" alt="" style="max-width:300px">` : ''}
      <script>print()<\/script></body></html>`);
    w.document.close();
  }

  function addonBox() {
    const b = F, cat = Store.catalog();
    // One compact row per add-on (like B-On): name | price × qty = total | remove.
    const num = (i, f, label, cls = '') => `<input class="anum ${cls}" type="number" min="0" inputmode="numeric" data-k="addons.${i}.${f}" value="${U.esc(b.addons[i][f])}" aria-label="${label}" title="${label}">`;
    const price = (i, f, label) => `<span class="aprice">${num(i, f, label)}<i>₪</i></span>`;
    root.querySelector('#addon-box').innerHTML = `
      ${b.addons.length ? `<div class="alist">${b.addons.map((x, i) => `
        <div class="arow${x.mode === 'item' ? '' : ' person'}">
          <input class="aname" data-k="addons.${i}.name" value="${U.esc(x.name)}" aria-label="שם התוספת" title="שם התוספת">
          <span class="acalc">${x.mode === 'item'
            ? `${price(i, 'price', 'מחיר ליחידה')}<b class="op">×</b>${num(i, 'qty', 'כמות', 'q')}`
            : `<span class="ap"><small>מבוגר</small>${price(i, 'adult', 'מחיר למבוגר')}<b class="op">×</b>${num(i, 'adults', 'מבוגרים', 'q')}</span>
               <span class="ap"><small>ילד</small>${price(i, 'child', 'מחיר לילד עד 12')}<b class="op">×</b>${num(i, 'children', 'ילדים', 'q')}</span>
               <span class="ap"><b class="op">×</b>${num(i, 'days', 'מספר ' + (x.dayWord || 'ימים'), 'q')}<small>${U.esc(x.dayWord || 'ימים')}</small></span>`}</span>
          <b class="op">=</b><output data-sum="${x.lid}"></output>
          <button class="sm ghost arm" data-rm="${i}" aria-label="הסרת ${U.esc(x.name)}" title="הסרה">🗑</button>
        </div>`).join('')}</div>` : '<p class="muted">אין תוספות בהזמנה הזאת.</p>'}
      <div class="addrow">
        <label>הוספת תוספת<select id="add-pick">${cat.map(a => `<option value="${U.esc(a.id)}">${U.esc(a.name)} · ${a.mode === 'item' ? U.money(a.price) : `${U.money(a.adult)} / ${U.money(a.child)} לילד`}${a.sample ? ' (לדוגמה)' : ''}</option>`).join('')}<option value="__custom">תוספת חופשית (שם ומחיר ידניים)</option></select></label>
        <button class="pri" data-add="1">הוספה</button>
        <button class="sm ghost" data-cat="1">עריכת הרשימה</button>
      </div>`;
  }

  function catalogDialog() {
    const S = Store.state;
    let rows = U.clone(S.addonCatalog);
    const row = (a, i) => `<tr data-i="${i}">
      <td><input data-f="name" value="${U.esc(a.name)}" aria-label="שם"></td>
      <td><select data-f="mode"><option value="person" ${a.mode === 'person' ? 'selected' : ''}>לאדם (מבוגר/ילד)</option><option value="item" ${a.mode === 'item' ? 'selected' : ''}>מחיר קבוע ליחידה</option></select></td>
      <td>${a.mode === 'item' ? `<input type="number" data-f="price" value="${a.price || 0}" aria-label="מחיר">` : `<input type="number" data-f="adult" value="${a.adult || 0}" aria-label="מחיר למבוגר"> <input type="number" data-f="child" value="${a.child || 0}" aria-label="מחיר לילד">`}</td>
      <td><button type="button" class="sm ghost" data-del="${i}">מחיקה</button></td></tr>`;
    const body = () => `<p class="muted">שינוי כאן משפיע על הזמנות חדשות ועל תוספות שמוסיפים מעכשיו. הזמנות קיימות שומרות את המחיר שהיה. מחירים כוללים מע״מ.</p>
      <div class="scroll"><table class="ptable cat"><thead><tr><th>שם</th><th>תמחור</th><th>מחיר (₪)</th><th></th></tr></thead><tbody>${rows.map(row).join('')}</tbody></table></div>
      <button type="button" class="out" data-newa="1">+ תוספת חדשה</button>`;
    const read = () => dl.querySelectorAll('tbody tr').forEach(tr => {
      const a = rows[+tr.dataset.i];
      tr.querySelectorAll('[data-f]').forEach(inp => { a[inp.dataset.f] = inp.type === 'number' ? +inp.value : inp.value; });
      delete a.sample;
    });
    const dl = App.dialog('רשימת התוספות', body(), [{ label: 'שמירת הרשימה', cls: 'pri', fn: () => {
      read();
      if (rows.some(a => !a.name.trim())) { U.toast('לכל תוספת צריך שם', 'err'); return false; }
      S.addonCatalog = rows; Store.save(); addonBox(); U.toast('רשימת התוספות נשמרה', 'ok'); return true;
    } }]);
    const redraw = () => { dl.querySelector('.dbody').innerHTML = body(); };
    dl.addEventListener('change', e => { if (e.target.dataset.f === 'mode') { read(); redraw(); } });
    dl.addEventListener('click', e => {
      if (e.target.dataset.newa) { read(); rows.push({ id: U.uid('a'), name: '', mode: 'item', price: 0 }); redraw(); dl.querySelector('tbody tr:last-child input').focus(); }
      if (e.target.dataset.del) { read(); rows.splice(+e.target.dataset.del, 1); redraw(); }
    });
  }

  function payBox() {
    const b = F, t = Store.totals(b), prov = Store.state.settings.payProvider;
    root.querySelector('#pay-box').innerHTML = `
      <div class="btns"><button data-p="manual">רישום תשלום ידני</button></div>
      ${Mock.off ? '<p class="msg warn">הסליקה באשראי עוד לא מחוברת באמת, ולכן לינק התשלום, בקשת האשראי לביטחון והחיוב לא פעילים כרגע. אפשר לרשום תשלום שהתקבל בדרך אחרת ב״רישום תשלום ידני״.</p>' : `
      <details class="payx"${b.cardRequest && !b.card ? ' open' : ''}><summary>לינקים קבועים לתשלום ולאשראי לביטחון</summary>
      <div class="paylink">
        <div><b>לינק תשלום קבוע להזמנה</b><small>כל פתיחה שלו יוצרת עמוד תשלום חדש ב-${prov === 'zcredit' ? 'Z-Credit' : 'מסוף iCount'}, כי הלינקים שלהם פגים אחרי כ-30 דקות.</small></div>
        <code dir="ltr">${payLink('deposit')}</code>
        <div class="btns">
          <button data-p="copy">העתקה</button>
          <button data-p="wa">שליחה בוואטסאפ</button>
          <button data-p="open">פתיחה (סימולציה)</button>
        </div>
        <div id="pay-session"></div>
      </div>
      <div class="paylink guar">
        <div><b>כרטיס אשראי לביטחון</b><small>מסגרת J5 או טוקן, בלי חיוב. האורח מזין את הכרטיס בעצמו דרך קישור קבוע, או שמזינים אותו כאן בטלפון.</small></div>
        ${b.card ? `<p class="msg ok">נשמר כרטיס שמסתיים ב-${U.esc(b.card.last4)}, תוקף ${U.esc(b.card.exp)}.</p>`
          : b.cardRequest ? `<p class="msg warn">נשלחה לאורח בקשה בוואטסאפ ב-${U.esc(b.cardRequest.at)}. ממתין שהאורח יזין כרטיס.</p>` : ''}
        <code dir="ltr">${payLink('guarantee')}</code>
        <div class="btns">
          <button class="pri" data-p="reqcard">${b.cardRequest && !b.card ? 'שליחת הבקשה שוב' : 'שליחת בקשת אשראי לביטחון בוואטסאפ'}</button>
          ${b.cardRequest && !b.card ? '<button data-p="guestcard">סימולציה: האורח הזין כרטיס</button>' : ''}
          <button data-p="j5">${b.card ? 'החלפת כרטיס' : 'הזנת כרטיס כאן (J5)'}</button>
        </div>
        <div id="j5-session"></div>
      </div></details>`}
      ${b.payments.length ? `<table class="ptab"><thead><tr><th>תאריך</th><th>סכום</th><th>אמצעי</th><th>אסמכתא</th><th>חשבונית</th></tr></thead><tbody>
        ${b.payments.map((p, i) => { const inv = (b.invoices || []).find(x => x.pay === i); return `<tr><td>${U.esc(p.at)}</td><td>${U.money(p.amount)}</td><td>${U.esc(p.method)}</td><td dir="ltr">${U.esc(p.ref || '')}</td><td>${inv ? `חשבונית מס/קבלה ${U.esc(inv.docnum)}` : `<button class="sm" data-inv="${i}">הפקה ב-iCount</button>`}</td></tr>`; }).join('')}</tbody></table>` : '<p class="muted">עוד לא נרשמו תשלומים.</p>'}
      <p class="muted">${t.balance > 0 ? `יתרה לתשלום: ${U.money(t.balance)}.` : ''} ${Mock.off ? '' : 'כל פעולות הסליקה והחשבוניות כאן מדומות.'}</p>`;
  }

  function sigBox() {
    const b = F, box = root.querySelector('#sig-box');
    if (b.signature) {
      box.innerHTML = `<div class="signed"><img src="${b.signature.img}" alt="חתימה של ${U.esc(b.signature.name)}"><p>נחתם על ידי <b>${U.esc(b.signature.name)}</b> ב-${U.esc(b.signature.at)}</p><button class="ghost" data-s="redo">חתימה מחדש</button></div>`;
      return;
    }
    box.innerHTML = `
      <div class="fgrid"><label>שם החותם<input id="sig-name" value="${U.esc(b.guest.name)}"></label></div>
      <canvas id="sig-pad" class="pad" aria-label="משטח חתימה"></canvas>
      <label class="sw-l"><input type="checkbox" id="sig-ok"> קראתי ואני מסכים/ה לתקנון</label>
      <div class="btns"><button class="pri" data-s="save">שמירת חתימה</button><button class="ghost" data-s="clear">ניקוי</button><button data-s="wa">שליחת קישור לחתימה בוואטסאפ</button></div>`;
    const c = box.querySelector('#sig-pad'), ctx = c.getContext('2d');
    const fit = () => { const r = c.getBoundingClientRect(); c.width = r.width * devicePixelRatio; c.height = r.height * devicePixelRatio; ctx.scale(devicePixelRatio, devicePixelRatio); ctx.lineWidth = 2.2; ctx.lineCap = 'round'; ctx.strokeStyle = '#1b2a4a'; };
    requestAnimationFrame(fit);
    // The terms section starts folded: size the pad again when it is opened.
    const fold = box.closest('details'); if (fold) fold.addEventListener('toggle', () => { if (fold.open && c.dataset.empty) fit(); });
    let drawing = false; c.dataset.empty = '1';
    const pt = e => { const r = c.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
    c.addEventListener('pointerdown', e => { drawing = true; c.setPointerCapture(e.pointerId); ctx.beginPath(); ctx.moveTo(...pt(e)); });
    c.addEventListener('pointermove', e => { if (!drawing) return; ctx.lineTo(...pt(e)); ctx.stroke(); c.dataset.empty = ''; });
    c.addEventListener('pointerup', () => { drawing = false; });
  }

  // The manager's own reminders. On a saved booking they are kept at once (like payments);
  // on a new booking they are saved with it.
  function taskBox() { root.querySelector('#task-box').innerHTML = Tasks.editor(F); }
  function taskChanged(text) {
    if (!F.isNew && text) log(text);
    else if (!F.isNew) { const b = Store.get(F.id); if (b) { b.tasks = U.clone(F.tasks); Store.save(); } }
    taskBox();
    const h = root.querySelector('.tasks-card h2'), n = Tasks.openOf(F).length;
    if (h) h.innerHTML = `🔔 תזכורות שלי${n ? ` <span class="cnt">${n}</span>` : ''}`;
  }

  /* ---- actions ---- */
  // Payments, signature and sent messages are kept right away, even before "save".
  function log(text) {
    F.log.push({ at: U.now(), text });
    const b = !F.isNew && Store.get(F.id);
    if (!b) return;
    for (const k of LIVE) if (k !== 'icount' || F.icount) b[k] = U.clone(F[k] ?? null);
    Store.save();
  }

  async function payAction(a) {
    const b = F, t = Store.totals(b), prov = Store.state.settings.payProvider;
    const amount = t.depositDue > 0 ? t.depositDue : t.balance;
    if (a === 'copy') { try { await navigator.clipboard.writeText(payLink('deposit')); U.toast('הלינק הועתק', 'ok'); } catch (e) { U.toast('לא הצלחתי להעתיק, אפשר לסמן ולהעתיק ידנית', 'err'); } return; }
    if (a === 'wa') { if (!b.guest.phone) return U.toast('חסר טלפון של האורח', 'err'); await Mock.whatsapp.send(b.guest.phone, `לתשלום ${U.money(amount)} להזמנה בצימרים שביט: ${payLink('deposit')}`, 'payment_link'); log('נשלח לינק תשלום בוואטסאפ (מדומה)'); U.toast('הלינק ״נשלח״ בוואטסאפ (מדומה)', 'ok'); render(); return; }
    if (a === 'open' || a === 'j5') {
      if (amount <= 0 && a === 'open') return U.toast('אין יתרה לתשלום', 'err');
      const box = root.querySelector(a === 'j5' ? '#j5-session' : '#pay-session');
      box.innerHTML = '<p class="muted">יוצר עמוד תשלום…</p>';
      const isJ5 = a === 'j5';
      let url;
      if (prov === 'zcredit' || isJ5) { const r = await Mock.zcredit.createSession(b, isJ5 ? 1 : amount, isJ5 ? 'guarantee' : 'deposit'); url = r.Data.SessionUrl; }
      else { const r = await Mock.icount.createPayPage(b, amount); url = r.sale_url; }
      const exp = new Date(Date.now() + 30 * 60000);
      box.innerHTML = `<div class="session"><p>נוצר עמוד תשלום ${isJ5 ? 'לשמירת כרטיס (J5, בלי חיוב)' : `על ${U.money(amount)}`}, בתוקף עד ${String(exp.getHours()).padStart(2, '0')}:${String(exp.getMinutes()).padStart(2, '0')}:</p><code dir="ltr">${U.esc(url)}</code>
        <div class="btns"><button class="pri" data-p="${isJ5 ? 'j5ok' : 'paid'}" data-amt="${amount}">סימולציה: ${isJ5 ? 'הכרטיס נשמר' : 'התשלום הצליח'}</button><button class="ghost" data-p="fail">סימולציה: התשלום נכשל</button></div></div>`;
      return;
    }
    if (a === 'reqcard') {
      if (!b.guest.phone) return U.toast('חסר טלפון של האורח', 'err');
      await Mock.whatsapp.send(b.guest.phone, `שלום ${(b.guest.name || '').split(' ')[0]}, כדי להשלים את ההזמנה בצימרים שביט (${U.dm(b.from)}–${U.dm(b.to)}) נבקש פרטי כרטיס אשראי לביטחון. לא יבוצע חיוב. להזנה מאובטחת: ${payLink('guarantee')}`, 'card_guarantee_request');
      b.cardRequest = { at: U.now() };
      log('נשלחה לאורח בקשת אשראי לביטחון בוואטסאפ (מדומה)'); render(); U.toast('הבקשה ״נשלחה״ לאורח (מדומה)', 'ok'); return;
    }
    if (a === 'guestcard') {
      await Mock.zcredit.createSession(b, 1, 'guarantee');
      const r = await Mock.zcredit.callback(b, 1, true);
      b.card = { token: r.Token, last4: r.CardNum, exp: r.ExpDate_MMYY };
      log(`האורח הזין כרטיס ביטחון ${r.CardNum} דרך הקישור (מדומה)`); render(); U.toast('האורח הזין כרטיס, נשמר כביטחון (מדומה)', 'ok'); return;
    }
    if (a === 'fail') { root.querySelector('#pay-session').innerHTML = '<p class="msg err">התשלום נכשל (סימולציה). הלינק הקבוע עדיין עובד וייצור עמוד חדש בפתיחה הבאה.</p>'; return; }
    if (a === 'j5ok') {
      const r = await Mock.zcredit.callback(b, 1, true);
      b.card = { token: r.Token, last4: r.CardNum, exp: r.ExpDate_MMYY };
      log(`נשמר כרטיס ביטחון ${r.CardNum} (מדומה)`); render(); U.toast('הכרטיס נשמר כביטחון (מדומה)', 'ok'); return;
    }
    if (a === 'paid') {
      const amt = +root.querySelector('[data-p=paid]').dataset.amt;
      const r = await Mock.zcredit.callback(b, amt, false);
      b.payments.push({ amount: amt, at: U.now(), method: 'אשראי', ref: 'ZC-' + r.ReferenceNumber });
      log(`התקבל תשלום ${U.money(amt)} באשראי (מדומה)`);
      await invoice(b.payments.length - 1, true);
      return;
    }
    if (a === 'manual') Pay.manualDialog(F, text => { log(text); render(); });
  }

  async function invoice(i, auto) {
    const b = F, p = b.payments[i];
    if (!b.guest.name) return U.toast('חסר שם לקוח לחשבונית', 'err');
    const r = await Mock.icount.createDoc(b, p.amount, p.method);
    (b.invoices ||= []).push({ pay: i, docnum: r.docnum, url: r.doc_url });
    log(`הופקה חשבונית מס/קבלה ${r.docnum} ב-iCount (מדומה)`);
    render();
    U.toast(`${auto ? 'התשלום נרשם, ו' : ''}הופקה חשבונית מס/קבלה ${r.docnum} (מדומה)`, 'ok');
  }

  async function sigAction(a) {
    const b = F;
    if (a === 'redo') { b.signature = null; render(); return; }
    const c = root.querySelector('#sig-pad');
    if (a === 'clear') { c.getContext('2d').clearRect(0, 0, c.width, c.height); c.dataset.empty = '1'; return; }
    if (a === 'wa') { if (!b.guest.phone) return U.toast('חסר טלפון של האורח', 'err'); await Mock.whatsapp.send(b.guest.phone, `לחתימה על תקנון צימרים שביט: https://pay.shavit.example/b/${b.id}/sign`, 'sign_terms'); log('נשלח קישור לחתימה בוואטסאפ (מדומה)'); U.toast('קישור החתימה ״נשלח״ (מדומה)', 'ok'); return; }
    if (a === 'save') {
      const name = root.querySelector('#sig-name').value.trim();
      if (!name) return U.toast('צריך שם חותם', 'err');
      if (c.dataset.empty) return U.toast('צריך לחתום במשטח', 'err');
      if (!root.querySelector('#sig-ok').checked) return U.toast('צריך לסמן הסכמה לתקנון', 'err');
      b.signature = { name, at: U.now(), img: c.toDataURL('image/png'), terms: termsText() };
      log(`נחתם התקנון על ידי ${name}`); render(); U.toast('החתימה נשמרה', 'ok');
    }
  }

  async function save(after) {
    const b = F;
    if (b.kind === 'meal') b.to = U.add(b.from, 1);
    const errs = warnings().filter(w => w[0] === 'err');
    if (errs.length && b.status !== 'cancelled') { U.toast(errs[0][1], 'err'); return; }
    for (const [i, d] of G.entries()) {
      const e2 = issues(d).find(w => w[0] === 'err');
      if (e2 && Store.active(d)) { U.toast(`יחידה ${i + 2} בהזמנה: ${e2[2]}`, 'err'); return; }
    }
    if (b.kind !== 'block' && !b.guest.name.trim()) { U.toast('צריך שם אורח', 'err'); root.querySelector('[data-k="guest.name"]').focus(); return; }
    // Day restrictions (closed, no check-in/out, min/max nights): the manager may override, after confirming.
    // A saved booking whose unit and dates were not touched is not asked about again (e.g. when only a note or a payment changed).
    const was = [orig, ...(() => { try { return JSON.parse(origG || '[]'); } catch (e) { return []; } })()];
    const untouched = x => { const o = !x.isNew && was.find(w => w && w.id === x.id); return !!o && o.status !== 'cancelled' && o.unit === x.unit && o.from === x.from && o.to === x.to; };
    const ruleOf = (x, tag) => untouched(x) ? [] : Store.checkStay(x).filter(([lv, code]) => lv === 'warn' && ShavitCore.RULE_CODES.includes(code)).map(w => [w[0], w[1], tag + w[2]]);
    const broken = b.status !== 'cancelled' && b.kind === 'stay' ? ruleOf(b, G.length ? 'יחידה 1: ' : '').concat(...G.filter(d => Store.active(d)).map((d, i) => ruleOf(d, `יחידה ${i + 2}: `))) : [];
    if (broken.length && !b._ruleOk) {
      App.dialog('ההזמנה עוברת על הגבלות של היום', `<ul>${broken.map(x => `<li class="msg warn">${U.esc(x[2])}</li>`).join('')}</ul><p>בבוט ובבוקינג אי אפשר להזמין כך. לשמור בכל זאת?</p>`,
        [{ label: 'כן, לשמור בכל זאת', cls: 'danger', fn: () => { b._ruleOk = true; save(after); return true; } }]);
      return;
    }
    delete b._ruleOk;
    // A unit saved with no guests gives a wrong head count on the board: ask once.
    const noGuests = b.kind === 'stay' && b.status !== 'cancelled' ? [b, ...G.filter(d => Store.active(d))].map((x, i) => [(+x.adults || 0) + (+x.children || 0), i === 0 ? (x.unit ? 'יחידה ' + x.unit : 'יחידה 1 בהזמנה') : (x.unit ? 'יחידה ' + x.unit : `יחידה ${i + 1} בהזמנה`)]).filter(x => !x[0]).map(x => x[1]) : [];
    if (noGuests.length && !b._gOk) {
      App.dialog('חסר מספר אורחים', `<p>${noGuests.length === 1 ? `ב${noGuests[0]} לא הוזן מספר אורחים.` : `ב-${noGuests.length} יחידות לא הוזן מספר אורחים: ${noGuests.join(', ')}.`}</p><p>מספר האנשים במתחם בלוח התפוסה יהיה חסר עד שתעדכנו. אפשר לסגור, למלא ולשמור, או לשמור כך.</p>`,
        [{ label: 'לשמור בלי מספר אורחים', cls: 'danger', fn: () => { b._gOk = true; save(after); return true; } }]);
      return;
    }
    delete b._gOk;
    const gm = matchGuest();
    if (gm && gm.blacklist && b.isNew && !b._blOk) {
      App.dialog('האורח ברשימה השחורה', `<p class="msg err big">${U.esc(gm.name)} ברשימה השחורה${gm.blReason ? ': ' + U.esc(gm.blReason) : ''}</p><p>ליצור את ההזמנה בכל זאת?</p>`,
        [{ label: 'כן, ליצור בכל זאת', cls: 'danger', fn: () => { b._blOk = true; save(after); return true; } }]);
      return;
    }
    delete b._blOk;
    // Status set to "cancelled" on an order of several units: ask whether to cancel all of them.
    const liveG = G.filter(d => Store.active(d));
    if (b.status === 'cancelled' && (!orig || orig.status !== 'cancelled') && liveG.length && !b._cxOk) {
      App.dialog('ביטול ההזמנה', `<p>בהזמנה הזאת יש עוד ${liveG.length === 1 ? 'יחידה אחת' : liveG.length + ' יחידות'}: ${liveG.map(x => `${x.unit ? 'יחידה ' + x.unit : 'בחניה'} (${U.dm(x.from)}–${U.dm(x.to)})`).join(', ')}. מה לבטל?</p>`,
        [{ label: `ביטול כל ${liveG.length + 1} היחידות`, cls: 'danger', fn: () => { liveG.forEach(d => { d.status = 'cancelled'; }); b._cxOk = true; save(after); return true; } },
         { label: `רק ${b.unit ? 'יחידה ' + b.unit : 'היחידה הזאת'}`, cls: 'ghost', fn: () => { b._cxOk = true; save(after); return true; } }]);
      return;
    }
    delete b._cxOk;
    const isNew = b.isNew; delete b.isNew;
    Store.linkGuest(b);
    if (b.kind !== 'stay') b.unit = b.kind === 'meal' ? null : b.unit;
    log(isNew ? 'ההזמנה נוצרה' : 'ההזמנה עודכנה');
    if (G.length && !b.groupId) b.groupId = U.uid('grp');
    Store.upsert(b);
    // The other units of the order: same guest and source, their own unit, dates, guests and price.
    const pushes = [];
    for (const d of G) {
      Object.assign(d, { groupId: b.groupId, guest: U.clone(b.guest), guestId: b.guestId, source: b.source, origin: b.origin, lang: b.lang, vatExempt: b.vatExempt, kind: 'stay' });
      const before = Store.get(d.id), dNew = d.isNew; delete d.isNew;
      const changed = !before || JSON.stringify(before) !== JSON.stringify(d);
      if (!changed) continue;
      (d.log = d.log || []).push({ at: U.now(), text: dNew ? `נוספה להזמנה של ${b.guest.name} מדף ההזמנה` : 'עודכנה מדף ההזמנה המקושרת' });
      if (before && before.unit && (before.unit !== d.unit || before.from !== d.from || before.to !== d.to)) pushes.push(...U.range(before.from, U.diff(before.from, before.to)).map(x => ({ unit: +before.unit, date: x, numAvail: 1 })));
      Store.upsert(d);
      if (d.unit) pushes.push(...U.range(d.from, U.diff(d.from, d.to)).map(x => ({ unit: +d.unit, date: x, numAvail: Store.active(d) ? 0 : 1 })));
    }
    for (const d of GRM) {
      const cur = Store.get(d.id); if (!cur) continue;
      cur.status = 'cancelled'; (cur.log = cur.log || []).push({ at: U.now(), text: 'הוסרה מההזמנה המקושרת ובוטלה' });
      Store.upsert(cur);
      if (cur.unit) pushes.push(...U.range(cur.from, U.diff(cur.from, cur.to)).map(x => ({ unit: +cur.unit, date: x, numAvail: 1 })));
    }
    GRM = []; G = G.map(x => Object.assign(Store.EXTRA(), U.clone(x))); origG = JSON.stringify(G);
    if (pushes.length) Mock.beds24.pushCalendar(pushes);
    U.toast(isNew ? (b.kind === 'block' ? 'החסימה נוצרה' : `ההזמנה נוצרה, מספר ${b.num}`) : 'השינויים נשמרו', 'ok');
    if (after) after(b); else leave('board');
    // Side effects, all mocked.
    if (b.kind === 'stay' && b.unit) {
      if (b.source === 'booking') Mock.beds24.updateBooking(b);
      else Mock.beds24.pushCalendar(U.range(b.from, U.diff(b.from, b.to)).map(d => ({ unit: +b.unit, date: d, numAvail: b.status === 'cancelled' ? 1 : 0 })));
    }
  }

  // Cancel / restore act on the saved booking only. Edits typed in the form and not saved are not written.
  async function setStatus(st, alsoLinked = []) {
    const b = Store.get(F.id); if (!b) return;
    // Cancelling the whole order: the other units go first, each like its own cancellation.
    for (const x of alsoLinked) {
      const o = Store.get(x.id); if (!o || !Store.active(o)) continue;
      o.status = st; (o.log = o.log || []).push({ at: U.now(), text: 'ההזמנה בוטלה (יחד עם שאר היחידות בהזמנה)' });
      Store.upsert(o);
      if (o.source === 'booking') Mock.beds24.updateBooking(o);
      else if (o.unit) Mock.beds24.pushCalendar(U.range(o.from, U.diff(o.from, o.to)).map(d => ({ unit: +o.unit, date: d, numAvail: 1 })));
    }
    if (st === 'confirmed' && b.unit && Store.conflicts(+b.unit, b.from, b.to, b.id).length) return U.toast('היחידה כבר תפוסה, אי אפשר לשחזר כך. שנו יחידה או תאריכים, בחרו סטטוס ״מאושרת״ ושמרו', 'err');
    const hadEdits = sig() !== snap;
    b.status = st; (b.log = b.log || []).push({ at: U.now(), text: (b.kind === 'block' ? 'החסימה ' : 'ההזמנה ') + (st === 'cancelled' ? 'בוטלה' : 'שוחזרה') });
    Store.upsert(b); leave('board');
    U.toast((b.kind === 'block' ? (st === 'cancelled' ? 'החסימה בוטלה והיחידה נפתחה למכירה' : 'החסימה שוחזרה') : st === 'cancelled' ? (alsoLinked.length ? `ההזמנה בוטלה, ${alsoLinked.length + 1} יחידות התפנו` : 'ההזמנה בוטלה והיחידה התפנתה') : 'ההזמנה שוחזרה') + (hadEdits ? '. שינויים אחרים בטופס לא נשמרו' : ''), 'ok');
    if (b.source === 'booking') Mock.beds24.updateBooking(b);
    else if (b.unit) Mock.beds24.pushCalendar(U.range(b.from, U.diff(b.from, b.to)).map(d => ({ unit: +b.unit, date: d, numAvail: st === 'cancelled' ? 1 : 0 })));
  }

  // A new extra unit of this order: same guest, dates and terms as the first unit.
  function draft(unit, adults) {
    if (!F.groupId) F.groupId = U.uid('grp');
    return Store.blank({ kind: 'stay', unit, from: F.from, to: F.to, adults, children: 0, groupId: F.groupId,
      guest: U.clone(F.guest), guestId: F.guestId, source: F.source, origin: F.origin, lang: F.lang, vatExempt: F.vatExempt, agent: F.agent,
      checkinTime: F.checkinTime, checkoutTime: F.checkoutTime, depositPct: F.depositPct, status: F.status === 'cancelled' ? 'confirmed' : F.status,
      reminders: { confirm: false, deposit: false, arrival: false, checkin: false, review: false } });
  }
  // "כל המתחם": the order takes all seven units for the same dates. If the compound has its own
  // price, it is split between the units (each unit gets a manual price) so the order adds up to it.
  function wholeCompound() {
    const all = Store.UNITS;
    F.unit = all[0].id; delete F.priceOverride; F.priceOverride = null;
    G = all.slice(1).map(u => draft(u.id, 0));
    const pl = Store.plan(F), ds = F.to > F.from ? U.range(F.from, U.diff(F.from, F.to)) : [];
    const whole = ds.reduce((s, d) => s + Store.price(pl, 0, d), 0);
    const items = [F, ...G], own = items.map(x => Store.totals(x).lodging), sum = own.reduce((a, c) => a + c, 0);
    if (whole && sum && whole !== sum) {
      let left = whole;
      items.forEach((x, i) => { const v = i === items.length - 1 ? left : Math.round(whole * own[i] / sum); x.priceOverride = v; left -= v; });
    }
    const busy = items.filter(x => clashes(x).length).map(x => x.unit);
    render();
    U.toast(busy.length ? `כל המתחם: ${busy.length === 1 ? `יחידה ${busy[0]} תפוסה` : `יחידות ${busy.join(', ')} תפוסות`} בתאריכים האלה, ולכן אי אפשר לשמור כך` : `נבחרו כל 7 היחידות${whole && sum && whole !== sum ? `, במחיר לכל המתחם: ${U.money(whole)}` : ''}. את מספר האורחים בכל יחידה מעדכנים בריבוע שלה`, busy.length ? 'err' : 'ok');
  }

  // A field of one of the extra units changed. Only that unit's box is touched, so the page never jumps.
  function gInput(el, committed) {
    const [i, f] = el.dataset.gk.split('.'); const d = G[+i]; if (!d) return;
    // On "change" (the field lost focus) only refresh the unit lists. Re-drawing the summary here
    // would swallow a click on its save button.
    if (committed) { if (f === 'from' || f === 'to' || f === 'unit') G.forEach((x, j) => { const sel = root.querySelector(`select[data-gk="${j}.unit"]`); if (sel && sel !== el) sel.innerHTML = unitOpts(x); }); return; }
    let v = el.value;
    if (f === 'unit') v = v ? +v : null;
    else if (f === 'adults' || f === 'children' || f === 'infants') v = +v || 0;
    else if (f === 'priceOverride') v = v === '' ? null : +v;
    if ((f === 'from' || f === 'to') && !v) return;
    d[f] = v;
    if (f === 'from' && d.to <= d.from) { d.to = U.add(d.from, 1); const t = root.querySelector(`[data-gk="${i}.to"]`); if (t) t.value = d.to; }
    if (f === 'from' || f === 'to') { const n = U.diff(d.from, d.to); for (const x of d.addons) if (x.mode === 'person') x.days = x.addonId === 'breakfast' ? n : Math.min(+x.days || n, n); }
    if (f === 'adults' || f === 'children') for (const x of d.addons) if (x.mode === 'person') x[f] = v;
    summary();
  }

  function mount(el) {
    root = el;
    Tasks.bind(root, () => F, taskChanged);
    root.addEventListener('input', e => {
      if (e.target.dataset.gk) { gInput(e.target); return; }
      const k = e.target.dataset.k; if (!k) return;
      if (k === 'unit' && e.target.value === 'all') { wholeCompound(); return; }
      let v = e.target.type === 'checkbox' ? e.target.checked : e.target.value;
      if (e.target.type === 'date' && !v) return; // half-typed date: wait for a whole one
      if (k === 'unit') v = v ? +v : null;
      if (k === 'priceOverride' && v === '') v = null;
      if (k === 'discount' || k === 'infants') v = +v || 0;
      s(F, k, v);
      if (k === 'guest.name' && F.kind !== 'block' && !F.guestId) custSearch(v);
      if (k === 'adults' || k === 'children') { // keep add-on head counts in step
        for (const x of F.addons) if (x.mode === 'person') x[k] = +v || 0;
        addonBox();
      }
      if ((k === 'from' || k === 'to') && F.kind === 'stay' && F.to > F.from) {
        const n = U.diff(F.from, F.to);
        for (const x of F.addons) if (x.mode === 'person') x.days = x.addonId === 'breakfast' ? n : Math.min(+x.days || n, n);
      }
      if (k === 'from' && F.kind !== 'stay' && F.to <= F.from) F.to = U.add(F.from, 1);
      // Dates: the browser reports a change on every typed part, so only the parts that depend on the dates
      // are re-drawn (never the field being typed in).
      if (e.target.type === 'date' && e.target.dataset.re) { if (F.kind !== 'block') addonBox(); summary(); return; }
      if (e.target.dataset.re && e.type === 'input' && e.target.tagName !== 'INPUT') render();
      else if (e.target.dataset.re && e.target.type === 'checkbox') render();
      else summary();
    });
    root.addEventListener('change', e => {
      if (e.target.dataset.gk) { gInput(e.target, true); return; }
      if (e.target.id === 'terms-lang') {
        const lang = e.target.value;
        const go = () => { F.termsLang = lang; F.terms = termsTemplate(F, lang); render(); };
        if (F.terms != null && F.terms !== termsTemplate(F, F.termsLang || F.lang || 'he')) App.dialog('להחליף את נוסח התקנון?', '<p>השינויים שעשיתם בתקנון של ההזמנה הזאת יוחלפו בנוסח המקורי בשפה שבחרתם.</p>', [{ label: 'החלפה', cls: 'pri', fn: () => { go(); return true; } }]);
        else go();
        return;
      }
      if (e.target.id === 'file-in') {
        for (const f of e.target.files) F.files.push({ name: f.name, size: f.size, type: f.type, at: U.now() });
        log(`צורפו ${e.target.files.length} קבצים (נשמר רק השם)`); filesBox(); return;
      }
      if (e.target.dataset.k === 'discountType') { summary(); return; }
      if (e.target.id === 'pay-prov') { Store.state.settings.payProvider = e.target.value; Store.save(); payBox(); return; }
      if (e.target.dataset.k === 'kind') { if (F.kind === 'block') { F.source = 'phone'; F.reminders = {}; } if (F.kind === 'meal') { F.unit = null; F.to = U.add(F.from, 1); if (!F.addons.length) { const a = Store.catalog().find(x => x.id === 'breakfast'); if (a) F.addons.push(Store.addonLine(a, F)); } } if (F.kind === 'stay' && !F.unit) F.unit = 1; render(); }
    });
    // A press on a button must not be lost when the field being typed in re-draws the page on blur.
    root.addEventListener('mousedown', e => { if (e.target.closest('button') && document.activeElement && root.contains(document.activeElement) && /^(INPUT|SELECT)$/.test(document.activeElement.tagName)) e.preventDefault(); });
    root.addEventListener('click', e => {
      const pp = e.target.closest('a[data-panel]'); if (pp) window.PayPanel = pp.dataset.panel;
      const ns = e.target.closest('a[data-needsave]');
      if (ns) { e.preventDefault(); save(saved => leave('pay-' + saved.id)); return; }
      const b = e.target.closest('button'); if (!b) return;
      if (b.dataset.a === 'save') save();
      else if (b.dataset.a === 'back') leave('board');
      else if (b.dataset.a === 'cancel') {
        // The saved booking is what gets cancelled, so the saved name and dates are shown (not unsaved typing).
        const sv = Store.get(F.id) || F;
        const linked = sv.groupId ? Store.state.bookings.filter(x => x.groupId === sv.groupId && x.id !== sv.id && Store.active(x)) : [];
        const one = { label: linked.length ? `רק ${sv.unit ? 'יחידה ' + sv.unit : 'היחידה הזאת'}` : 'ביטול ההזמנה', cls: 'danger', fn: () => { setStatus('cancelled'); return true; } };
        const all = { label: `ביטול כל ${linked.length + 1} היחידות`, cls: 'danger', fn: () => { setStatus('cancelled', linked); return true; } };
        App.dialog('ביטול ההזמנה', `<p>לבטל את ההזמנה של <b>${U.esc(sv.guest.name)}</b> (${U.dm(sv.from)}–${U.dm(sv.to)})? היחידה תתפנה למכירה. ההזמנה לא נמחקת, ואפשר לשחזר אותה.</p>
          ${linked.length ? `<p class="msg warn">בהזמנה הזאת יש עוד ${linked.length === 1 ? 'יחידה אחת' : linked.length + ' יחידות'}: ${linked.map(x => `${x.unit ? 'יחידה ' + x.unit : 'בחניה'} (${U.dm(x.from)}–${U.dm(x.to)})`).join(', ')}. מה לבטל?</p>` : ''}`, linked.length ? [all, one] : [one]);
      }
      else if (b.dataset.a === 'restore') setStatus('confirmed');
      // Nothing is ever deleted: a block is cancelled (after asking), stays in the data and can be restored.
      else if (b.dataset.a === 'delete') App.dialog('ביטול החסימה', `<p>לבטל את החסימה${F.unit ? ` של יחידה ${F.unit}` : ''} (${U.dm(F.from)}–${U.dm(F.to)})? היחידה תיפתח למכירה. החסימה לא נמחקת, ואפשר לשחזר אותה מרשימת ההזמנות בדוחות.</p>`, [{ label: 'ביטול החסימה', cls: 'danger', fn: () => { setStatus('cancelled'); return true; } }]);
      else if (b.dataset.add) {
        const id = root.querySelector('#add-pick').value;
        const a = id === '__custom' ? { id: 'custom', name: 'תוספת', mode: 'item', price: 0 } : Store.catalog().find(x => x.id === id);
        F.addons.push(Store.addonLine(a, F)); addonBox(); summary();
        [...root.querySelectorAll('#addon-box .aname')].at(-1).focus();
      }
      else if (b.dataset.rm) { F.addons.splice(+b.dataset.rm, 1); addonBox(); summary(); }
      else if (b.dataset.cat) catalogDialog();
      else if (b.dataset.p) payAction(b.dataset.p);
      else if (b.dataset.t) toolAction(b.dataset.t);
      else if (b.dataset.cust) {
        const g = Store.guest(b.dataset.cust);
        Object.assign(F.guest, { name: g.name, phone: g.phone, email: g.email || F.guest.email, idNo: g.idNo || F.guest.idNo }); F.guestId = g.id;
        render(); U.toast(`נבחר הלקוח ${g.name}`, 'ok');
      }
      else if (b.dataset.terms === 'restore') { F.terms = null; F.termsLang = null; render(); U.toast('הנוסח המקורי הוחזר', 'ok'); }
      else if (b.dataset.frm) { const f = F.files.splice(+b.dataset.frm, 1)[0]; log(`הוסר הקובץ ${f.name}`); filesBox(); }
      else if (b.dataset.grp === 'add') {
        if (!F.groupId) F.groupId = U.uid('grp');
        const probe = u => clashes({ id: '__probe', kind: 'stay', status: 'confirmed', unit: u.id, from: F.from, to: F.to }).length === 0;
        const free = Store.UNITS.find(u => +F.unit !== u.id && !G.some(x => +x.unit === u.id && x.from < F.to && F.from < x.to) && probe(u));
        G.push(draft(free ? free.id : null, 2));
        grpBox(); summary();
        U.toast(free ? `נוספה יחידה ${G.length + 1} להזמנה (יחידה ${free.id} פנויה בתאריכים האלה). אפשר לשנות תאריכים ויחידה בריבוע שלה` : 'נוספה יחידה להזמנה. אין יחידה פנויה בתאריכים האלה, אפשר לשנות תאריכים', free ? 'ok' : 'err');
      }
      else if (b.dataset.grm != null) {
        const d = G.splice(+b.dataset.grm, 1)[0];
        if (d && !d.isNew) GRM.push(d);
        grpBox(); summary();
        U.toast(d && !d.isNew ? 'היחידה תוסר מההזמנה ותבוטל בשמירה' : 'היחידה הוסרה', 'ok');
      }
      else if (b.dataset.inv) invoice(+b.dataset.inv);
      else if (b.dataset.s) sigAction(b.dataset.s);
    });
  }

  return { mount, open, discard() { left = true; }, get dirty() { return !!F && !left && sig() !== snap; } };
})();
