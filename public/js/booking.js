/* Booking page: create and edit, guest, add-ons, deposit, signature, WhatsApp reminders. */
const Booking = (() => {
  let root, F = null, orig = null;
  const SRC = Store.SOURCES;
  const STATUS = { confirmed: 'מאושרת', pending: 'ממתינה למקדמה', cancelled: 'בוטלה' };
  const KIND = { stay: 'לינה', meal: 'ללא לינה (ארוחות בלבד)', block: 'חסימת יחידה' };
  const TERMS = [
    'שעת כניסה מ-15:00, שעת יציאה עד 11:00. יציאה מאוחרת בתיאום מראש ובכפוף לזמינות.',
    'מקדמה של {pct}% משריינת את ההזמנה. היתרה משולמת עד יום ההגעה.',
    'ביטול עד 14 יום לפני ההגעה: ללא חיוב. 7–13 יום: חיוב 50% מהמקדמה. פחות מ-7 ימים: חיוב המקדמה המלאה.',
    'אין לעשן בתוך היחידות. מספר האורחים לא יעלה על המספר שהוזמן.',
    'האורחים אחראים לנזק שייגרם ליחידה ולציוד במהלך השהייה.',
  ];

  const g = (o, path) => path.split('.').reduce((a, k) => a == null ? a : a[k], o);
  function s(o, path, v) { const ks = path.split('.'); const last = ks.pop(); ks.reduce((a, k) => a[k], o)[last] = v; }

  function open(id, preset) {
    if (id === 'new') { F = Store.blank(preset || {}); orig = null; }
    else { const b = Store.get(id); if (!b) { U.toast('ההזמנה לא נמצאה', 'err'); App.go('board'); return; } F = U.clone(b); orig = b; }
    render();
  }

  /* ---- reminders (texts are samples) ---- */
  function reminders() {
    const b = F, t = Store.totals(b), name = (b.guest.name || '').split(' ')[0] || '';
    return [
      { k: 'confirm', title: 'אישור הזמנה', when: 'מיד בשמירת ההזמנה', text: `שלום ${name}, ההזמנה שלכם בצימרים שביט אושרה: ${U.dm(b.from)}–${U.dm(b.to)}, ${b.unit ? 'יחידה ' + b.unit : ''}. סה״כ ${U.money(t.total)}.` },
      { k: 'deposit', title: 'תזכורת מקדמה', when: t.depositDue > 0 ? '24 שעות אחרי ההזמנה, אם לא שולמה' : 'המקדמה שולמה, לא תישלח', text: `היי ${name}, כדי לשריין את ההזמנה נשאר לשלם מקדמה של ${U.money(t.depositDue)}. לתשלום: ${payLink('deposit')}` },
      { k: 'arrival', title: 'הוראות הגעה', when: `${U.dayLabel(U.add(b.from, -3))} ב-10:00`, text: `${name}, מחכים לכם ב-${U.dayLabel(b.from)}! כניסה מ-15:00. מושב ארבל, ניווט: ״צימרים שביט״. יתרה לתשלום: ${U.money(t.balance)}.` },
      { k: 'checkin', title: 'בוקר ההגעה', when: `${U.dayLabel(b.from)} ב-09:00`, text: `בוקר טוב ${name}! היחידה תהיה מוכנה מ-15:00. ${Store.hasAddon(b, 'breakfast') ? 'ארוחת הבוקר מוגשת 08:30–10:30.' : 'אפשר להזמין ארוחת בוקר כאן בוואטסאפ.'}` },
      { k: 'review', title: 'בקשת חוות דעת', when: `${U.dayLabel(U.add(b.to, 1))} ב-12:00`, text: `תודה שהתארחתם אצלנו, ${name}! נשמח לשמוע איך היה.` },
    ];
  }
  const payLink = kind => `https://pay.shavit.example/b/${F.id}/${kind}`;

  /* ---- render ---- */
  function opt(map, cur) { return Object.entries(map).map(([k, v]) => `<option value="${k}" ${String(cur) === k ? 'selected' : ''}>${U.esc(typeof v === 'string' ? v : v.label)}</option>`).join(''); }
  const inp = (path, label, type = 'text', extra = '') => `<label>${label}<input type="${type}" data-k="${path}" value="${U.esc(g(F, path) ?? '')}" ${type === 'number' ? 'inputmode="numeric"' : ''} ${extra}></label>`;

  function render() {
    const b = F, isStay = b.kind === 'stay', isBlock = b.kind === 'block';
    const unitOpts = `${isStay ? `<option value="" ${!b.unit ? 'selected' : ''}>ללא שיבוץ (חניה)</option>` : ''}${Store.UNITS.map(u => `<option value="${u.id}" ${+b.unit === u.id ? 'selected' : ''}>${U.esc(u.name)} · ${U.esc(u.type)} (עד ${u.max})</option>`).join('')}`;
    const title = b.isNew ? (isBlock ? 'חסימה חדשה' : b.kind === 'meal' ? 'הזמנה בלי לינה' : 'הזמנה חדשה') : `${isBlock ? 'חסימה' : 'הזמנה'}: ${U.esc(b.guest.name || 'ללא שם')}`;
    root.innerHTML = `
      <div class="ph"><a href="#board" class="back">→ ללוח התפוסה</a><h1>${title}</h1>
        <p>${b.extRef ? `מספר בבוקינג ${U.esc(b.extRef)} · ` : ''}${b.isNew ? 'כל השדות ניתנים לעריכה. נתונים לדוגמה.' : `סטטוס: ${STATUS[b.status]}`}</p></div>
      <div class="bk">
        <div class="bkmain">
          <section class="card"><h2>פרטי ההזמנה</h2>
            <div class="fgrid">
              <label>סוג<select data-k="kind" data-re="1">${opt(KIND, b.kind)}</select></label>
              ${isBlock ? '' : `<label>מקור<select data-k="source" data-re="1">${opt(SRC, b.source)}</select></label>
              <label>סטטוס<select data-k="status">${opt(STATUS, b.status)}</select></label>`}
              ${b.kind === 'meal' ? '' : `<label>יחידה<select data-k="unit" data-num="1" data-re="1">${unitOpts}</select></label>`}
              <label>${b.kind === 'meal' ? 'תאריך' : 'כניסה'}<input type="date" data-k="from" data-re="1" value="${b.from}"></label>
              ${b.kind === 'meal' ? '' : `<label>יציאה<input type="date" data-k="to" data-re="1" value="${b.to}"></label>`}
              ${isBlock ? '' : `${inp('adults', 'מבוגרים', 'number', 'min="0" data-re="1"')}${inp('children', 'ילדים עד 12', 'number', 'min="0" data-re="1"')}`}
            </div>
            <div id="bk-warn"></div>
          </section>

          <section class="card"><h2>${isBlock ? 'סיבת החסימה' : 'פרטי האורח'}</h2>
            <div class="fgrid">
              ${inp('guest.name', isBlock ? 'סיבה' : 'שם', 'text', 'autocomplete="off"')}
              ${isBlock ? '' : `${inp('guest.phone', 'טלפון (וואטסאפ)', 'tel', 'dir="ltr"')}${inp('guest.email', 'אימייל', 'email', 'dir="ltr"')}${inp('guest.idNo', 'ת״ז (לחשבונית)', 'text', 'inputmode="numeric"')}`}
            </div>
            <div id="guest-hint"></div>
            <label class="full">הערות להזמנה<textarea data-k="notes" rows="2">${U.esc(b.notes)}</textarea></label>
          </section>

          ${isBlock ? '' : `
          <section class="card"><h2>תוספות</h2><div id="addon-box"></div></section>

          <section class="card"><h2>תשלום</h2>
            <div class="fgrid">
              ${isStay ? `<label>מחיר לינה ידני<input type="number" data-k="priceOverride" inputmode="numeric" value="${b.priceOverride ?? ''}" placeholder="לפי המחירון"></label>` : ''}
              ${inp('depositPct', 'מקדמה (%)', 'number', 'min="0" max="100"')}
              <label>מסוף סליקה<select id="pay-prov">${opt({ zcredit: 'Z-Credit', icount: 'מסוף iCount' }, Store.state.settings.payProvider)}</select></label>
            </div>
            <div id="pay-box"></div>
          </section>

          <section class="card"><h2>חתימה על התקנון</h2>
            <ol class="terms">${TERMS.map(x => `<li>${U.esc(x.replace('{pct}', b.depositPct))}</li>`).join('')}</ol>
            <p class="muted">נוסח התקנון לדוגמה בלבד.</p>
            <div id="sig-box"></div>
          </section>

          <section class="card"><h2>תזכורות בוואטסאפ</h2>
            <p class="muted">נשלחות דרך shavit-bot (360dialog) למספר ${U.esc(b.guest.phone || 'של האורח')}. כרגע מדומה: שום הודעה לא יוצאת.</p>
            <div id="rem-box"></div>
          </section>`}

          ${b.log && b.log.length ? `<section class="card"><h2>יומן פעולות</h2><ul class="log">${b.log.slice().reverse().map(l => `<li><small>${U.esc(l.at)}</small> ${U.esc(l.text)}</li>`).join('')}</ul></section>` : ''}
        </div>

        <aside class="bkside"><div class="card sticky" id="sum-box"></div></aside>
      </div>
      <div class="mbar" id="mbar"></div>`;
    if (!isBlock) { addonBox(); payBox(); sigBox(); remBox(); }
    summary();
  }

  function warnings() {
    const b = F, out = [];
    if (b.kind !== 'meal' && b.to <= b.from) out.push(['err', 'תאריך היציאה חייב להיות אחרי הכניסה']);
    if (b.unit && b.kind !== 'meal' && b.to > b.from) {
      const c = Store.conflicts(+b.unit, b.from, b.to, b.id);
      if (c.length && b.status !== 'cancelled') out.push(['err', `יחידה ${b.unit} תפוסה בתאריכים האלה: ${c.map(x => `${x.guest.name} (${U.dm(x.from)}–${U.dm(x.to)})`).join(', ')}`]);
      const u = Store.UNITS.find(x => x.id === +b.unit);
      if (b.kind === 'stay' && (+b.adults || 0) + (+b.children || 0) > u.max) out.push(['err', `ביחידה ${u.id} יש מקום לעד ${u.max} אנשים`]);
      if (b.kind === 'stay') {
        const r = Store.rule(+b.unit, b.from), r2 = Store.rule(+b.unit, b.to);
        const n = U.diff(b.from, b.to);
        if (r.minNights > n) out.push(['warn', `מינימום ${r.minNights} לילות בכניסה ב-${U.dm(b.from)}`]);
        if (r.cta) out.push(['warn', `${U.dm(b.from)} מסומן ״אין כניסה״`]);
        if (r2.ctd) out.push(['warn', `${U.dm(b.to)} מסומן ״אין יציאה״`]);
        if (U.range(b.from, Math.max(n, 0)).some(d => Store.rule(+b.unit, d).closed)) out.push(['warn', 'חלק מהלילות סגורים למכירה']);
      }
    }
    if (b.kind === 'stay' && !b.unit) out.push(['warn', 'ההזמנה תישמר בחניה, בלי יחידה']);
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

  function summary() {
    const b = F, t = Store.totals(b), ns = Store.nights(b);
    guestHint();
    root.querySelector('#bk-warn').innerHTML = warnings().map(([k, m]) => `<p class="msg ${k}">${U.esc(m)}</p>`).join('');
    for (const o of root.querySelectorAll('output[data-sum]')) o.textContent = U.money(t.addons[o.dataset.sum] || 0);
    const isBlock = b.kind === 'block';
    root.querySelector('#mbar').innerHTML = `<span>${isBlock ? 'חסימה' : `סה״כ <b>${U.money(t.total)}</b> · יתרה ${U.money(t.balance)}`}</span><button class="save" data-a="save">${b.isNew ? 'יצירה' : 'שמירה'}</button>`;
    root.querySelector('#sum-box').innerHTML = isBlock ? `
      <h2>חסימה</h2><p>${b.unit ? 'יחידה ' + b.unit : ''}<br>${U.dayLabel(b.from)} עד ${U.dayLabel(b.to)}</p>
      <div class="acts"><button class="save" data-a="save">שמירה</button>${b.isNew ? '' : '<button class="danger" data-a="delete">מחיקת החסימה</button>'}<button class="ghost" data-a="back">ביטול</button></div>` : `
      <h2>סיכום</h2>
      <dl class="sum">
        ${b.kind === 'stay' ? `<dt>${ns.length} לילות · מחירון ${Store.plan(b) === 'booking' ? 'בוקינג' : 'ישיר'}</dt><dd>${U.money(t.lodging)}</dd>` : ''}
        ${b.addons.map(x => `<dt>${U.esc(x.name)}</dt><dd>${U.money(t.addons[x.lid])}</dd>`).join('')}
        <dt class="tot">סה״כ כולל מע״מ</dt><dd class="tot">${U.money(t.total)}</dd>
        <dt>מקדמה ${+b.depositPct || 0}%</dt><dd>${U.money(t.deposit)}</dd>
        <dt>שולם</dt><dd class="ok">${U.money(t.paid)}</dd>
        <dt class="tot">יתרה</dt><dd class="tot">${U.money(t.balance)}</dd>
      </dl>
      <p class="pill ${t.depositDue > 0 ? 'warn' : 'ok'}">${t.depositDue > 0 ? `חסרה מקדמה: ${U.money(t.depositDue)}` : t.balance > 0 ? 'המקדמה שולמה' : 'שולם במלואו'}</p>
      ${b.kind === 'stay' && ns.length ? `<details><summary>פירוט לילות</summary><ul class="nights">${ns.map(n => `<li><span>${U.dayLabel(n.date)}</span><span>${U.money(n.price)}${n.extra ? ` + ${U.money(n.extra)} נוספים` : ''}</span></li>`).join('')}</ul>${b.priceOverride != null && b.priceOverride !== '' ? `<p class="muted">לפי המחירון: ${U.money(t.lodgingCalc)}</p>` : ''}</details>` : ''}
      <div class="acts">
        <button class="save" data-a="save">${b.isNew ? 'יצירת ההזמנה' : 'שמירת שינויים'}</button>
        ${b.isNew ? '' : b.status === 'cancelled' ? '<button class="ghost" data-a="restore">שחזור ההזמנה</button>' : '<button class="danger" data-a="cancel">ביטול ההזמנה</button>'}
        <button class="ghost" data-a="back">חזרה בלי לשמור</button>
      </div>`;
  }

  function addonBox() {
    const b = F, cat = Store.catalog();
    const num = (i, f, label) => `<label>${label}<input type="number" min="0" inputmode="numeric" data-k="addons.${i}.${f}" value="${U.esc(b.addons[i][f])}"></label>`;
    root.querySelector('#addon-box').innerHTML = `
      ${b.addons.length ? b.addons.map((x, i) => `
        <div class="addon">
          <div class="ahead"><input class="aname" data-k="addons.${i}.name" value="${U.esc(x.name)}" aria-label="שם התוספת"><output data-sum="${x.lid}"></output><button class="sm ghost" data-rm="${i}" aria-label="הסרת ${U.esc(x.name)}">הסרה</button></div>
          <div class="fgrid sm">${x.mode === 'item'
            ? `${num(i, 'price', 'מחיר ליחידה (₪)')}${num(i, 'qty', 'כמות')}`
            : `${num(i, 'adult', 'מחיר למבוגר (₪)')}${num(i, 'child', 'מחיר לילד עד 12 (₪)')}${num(i, 'adults', 'מבוגרים')}${num(i, 'children', 'ילדים')}${num(i, 'days', 'מספר ' + (x.dayWord || 'ימים'))}`}</div>
        </div>`).join('') : '<p class="muted">אין תוספות בהזמנה הזאת.</p>'}
      <div class="addrow">
        <label>הוספת תוספת<select id="add-pick">${cat.map(a => `<option value="${U.esc(a.id)}">${U.esc(a.name)} · ${a.mode === 'item' ? U.money(a.price) : `${U.money(a.adult)} / ${U.money(a.child)} לילד`}${a.sample ? ' (לדוגמה)' : ''}</option>`).join('')}<option value="__custom">תוספת חופשית (שם ומחיר ידניים)</option></select></label>
        <button class="pri" data-add="1">הוספה</button>
        <button class="ghost" data-cat="1">עריכת רשימת התוספות</button>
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
      </div>
      <div class="btns"><button data-p="manual">רישום תשלום ידני</button></div>
      ${b.payments.length ? `<table class="ptab"><thead><tr><th>תאריך</th><th>סכום</th><th>אמצעי</th><th>אסמכתא</th><th>חשבונית</th></tr></thead><tbody>
        ${b.payments.map((p, i) => { const inv = (b.invoices || []).find(x => x.pay === i); return `<tr><td>${U.esc(p.at)}</td><td>${U.money(p.amount)}</td><td>${U.esc(p.method)}</td><td dir="ltr">${U.esc(p.ref || '')}</td><td>${inv ? `חשבונית מס/קבלה ${U.esc(inv.docnum)}` : `<button class="sm" data-inv="${i}">הפקה ב-iCount</button>`}</td></tr>`; }).join('')}</tbody></table>` : '<p class="muted">עוד לא נרשמו תשלומים.</p>'}
      <p class="muted">${t.balance > 0 ? `יתרה לתשלום: ${U.money(t.balance)}.` : ''} כל פעולות הסליקה והחשבוניות כאן מדומות.</p>`;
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
    let drawing = false; c.dataset.empty = '1';
    const pt = e => { const r = c.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
    c.addEventListener('pointerdown', e => { drawing = true; c.setPointerCapture(e.pointerId); ctx.beginPath(); ctx.moveTo(...pt(e)); });
    c.addEventListener('pointermove', e => { if (!drawing) return; ctx.lineTo(...pt(e)); ctx.stroke(); c.dataset.empty = ''; });
    c.addEventListener('pointerup', () => { drawing = false; });
  }

  function remBox() {
    const b = F;
    root.querySelector('#rem-box').innerHTML = `<ul class="rems">${reminders().map(r => `
      <li><label class="sw-l"><input type="checkbox" data-k="reminders.${r.k}" ${b.reminders[r.k] ? 'checked' : ''}> <b>${r.title}</b> <small>${U.esc(r.when)}</small></label>
        <button class="sm" data-r="${r.k}">שליחה עכשיו</button>
        <details><summary>נוסח ההודעה</summary><p class="wa">${U.esc(r.text)}</p></details></li>`).join('')}</ul>`;
  }

  /* ---- actions ---- */
  // Payments, signature and sent messages are kept right away, even before "save".
  function log(text) {
    F.log.push({ at: U.now(), text });
    const b = !F.isNew && Store.get(F.id);
    if (!b) return;
    for (const k of ['payments', 'card', 'cardRequest', 'invoices', 'signature', 'log']) b[k] = U.clone(F[k] ?? null);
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
    if (a === 'manual') manualDialog();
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

  function manualDialog() {
    const t = Store.totals(F);
    const dl = App.dialog('רישום תשלום ידני', `<div class="fgrid">
      <label>סכום<input type="number" id="mp-amt" value="${t.depositDue || t.balance}"></label>
      <label>אמצעי<select id="mp-m"><option>מזומן</option><option>העברה בנקאית</option><option>ביט</option><option>אשראי</option><option>צ׳ק</option></select></label>
      <label>אסמכתא<input id="mp-ref"></label></div>`,
      [{ label: 'רישום', cls: 'pri', fn: () => {
        const amt = +dl.querySelector('#mp-amt').value;
        if (!amt) { U.toast('סכום לא תקין', 'err'); return false; }
        F.payments.push({ amount: amt, at: U.now(), method: dl.querySelector('#mp-m').value, ref: dl.querySelector('#mp-ref').value });
        log(`נרשם תשלום ${U.money(amt)}`); render(); return true;
      } }]);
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
      b.signature = { name, at: U.now(), img: c.toDataURL('image/png') };
      log(`נחתם התקנון על ידי ${name}`); render(); U.toast('החתימה נשמרה', 'ok');
    }
  }

  async function remAction(k) {
    const r = reminders().find(x => x.k === k);
    if (!F.guest.phone) return U.toast('חסר טלפון של האורח', 'err');
    await Mock.whatsapp.send(F.guest.phone, r.text, k);
    log(`נשלחה הודעת ״${r.title}״ בוואטסאפ (מדומה)`);
    render(); U.toast(`״${r.title}״ נשלחה (מדומה)`, 'ok');
  }

  async function save() {
    const b = F;
    if (b.kind === 'meal') b.to = U.add(b.from, 1);
    const errs = warnings().filter(w => w[0] === 'err');
    if (errs.length && b.status !== 'cancelled') { U.toast(errs[0][1], 'err'); return; }
    if (b.kind !== 'block' && !b.guest.name.trim()) { U.toast('צריך שם אורח', 'err'); root.querySelector('[data-k="guest.name"]').focus(); return; }
    const gm = matchGuest();
    if (gm && gm.blacklist && b.isNew && !b._blOk) {
      App.dialog('האורח ברשימה השחורה', `<p class="msg err big">${U.esc(gm.name)} ברשימה השחורה${gm.blReason ? ': ' + U.esc(gm.blReason) : ''}</p><p>ליצור את ההזמנה בכל זאת?</p>`,
        [{ label: 'כן, ליצור בכל זאת', cls: 'danger', fn: () => { b._blOk = true; save(); return true; } }]);
      return;
    }
    delete b._blOk;
    const isNew = b.isNew; delete b.isNew;
    Store.linkGuest(b);
    if (b.kind !== 'stay') b.unit = b.kind === 'meal' ? null : b.unit;
    log(isNew ? 'ההזמנה נוצרה' : 'ההזמנה עודכנה');
    Store.upsert(b);
    U.toast(isNew ? 'ההזמנה נוצרה' : 'השינויים נשמרו', 'ok');
    App.go('board');
    // Side effects, all mocked.
    if (b.kind === 'stay' && b.unit) {
      if (b.source === 'booking') Mock.beds24.updateBooking(b);
      else Mock.beds24.pushCalendar(U.range(b.from, U.diff(b.from, b.to)).map(d => ({ unit: +b.unit, date: d, numAvail: 0 })));
    }
    if (isNew && b.kind !== 'block' && b.reminders.confirm && b.guest.phone) {
      await Mock.whatsapp.send(b.guest.phone, reminders().find(r => r.k === 'confirm').text, 'confirm');
      U.toast('אישור הזמנה ״נשלח״ בוואטסאפ (מדומה)');
    }
  }

  async function setStatus(st) {
    F.status = st; log(st === 'cancelled' ? 'ההזמנה בוטלה' : 'ההזמנה שוחזרה');
    if (st === 'confirmed' && F.unit && Store.conflicts(+F.unit, F.from, F.to, F.id).length) { F.status = 'cancelled'; return U.toast('היחידה כבר תפוסה, אי אפשר לשחזר. אפשר לשנות יחידה או תאריכים', 'err'); }
    Store.upsert(F); App.go('board');
    U.toast(st === 'cancelled' ? 'ההזמנה בוטלה והיחידה התפנתה' : 'ההזמנה שוחזרה', 'ok');
    if (F.source === 'booking') Mock.beds24.updateBooking(F);
    else if (F.unit) Mock.beds24.pushCalendar(U.range(F.from, U.diff(F.from, F.to)).map(d => ({ unit: +F.unit, date: d, numAvail: st === 'cancelled' ? 1 : 0 })));
  }

  function mount(el) {
    root = el;
    root.addEventListener('input', e => {
      const k = e.target.dataset.k; if (!k) return;
      let v = e.target.type === 'checkbox' ? e.target.checked : e.target.value;
      if (k === 'unit') v = v ? +v : null;
      if (k === 'priceOverride' && v === '') v = null;
      s(F, k, v);
      if (k === 'adults' || k === 'children') { // keep add-on head counts in step
        for (const x of F.addons) if (x.mode === 'person') x[k] = +v || 0;
        addonBox();
      }
      if ((k === 'from' || k === 'to') && F.kind === 'stay' && F.to > F.from) {
        const n = U.diff(F.from, F.to);
        for (const x of F.addons) if (x.mode === 'person') x.days = x.addonId === 'breakfast' ? n : Math.min(+x.days || n, n);
      }
      if (k === 'from' && F.kind !== 'stay' && F.to <= F.from) F.to = U.add(F.from, 1);
      if (e.target.dataset.re && e.type === 'input' && e.target.tagName !== 'INPUT') render();
      else if (e.target.dataset.re && (e.target.type === 'checkbox' || e.target.type === 'date')) render();
      else summary();
    });
    root.addEventListener('change', e => {
      if (e.target.id === 'pay-prov') { Store.state.settings.payProvider = e.target.value; Store.save(); payBox(); return; }
      if (e.target.dataset.re && e.target.type === 'number') render();
      if (e.target.dataset.k === 'kind') { if (F.kind === 'block') { F.source = 'phone'; F.reminders = {}; } if (F.kind === 'meal') { F.unit = null; F.to = U.add(F.from, 1); if (!F.addons.length) { const a = Store.catalog().find(x => x.id === 'breakfast'); if (a) F.addons.push(Store.addonLine(a, F)); } } if (F.kind === 'stay' && !F.unit) F.unit = 1; render(); }
    });
    root.addEventListener('click', e => {
      const b = e.target.closest('button'); if (!b) return;
      if (b.dataset.a === 'save') save();
      else if (b.dataset.a === 'back') App.go('board');
      else if (b.dataset.a === 'cancel') setStatus('cancelled');
      else if (b.dataset.a === 'restore') setStatus('confirmed');
      else if (b.dataset.a === 'delete') { Store.remove(F.id); App.go('board'); U.toast('החסימה נמחקה', 'ok'); if (F.unit) Mock.beds24.pushCalendar(U.range(F.from, U.diff(F.from, F.to)).map(d => ({ unit: +F.unit, date: d, numAvail: 1 }))); }
      else if (b.dataset.add) {
        const id = root.querySelector('#add-pick').value;
        const a = id === '__custom' ? { id: 'custom', name: 'תוספת', mode: 'item', price: 0 } : Store.catalog().find(x => x.id === id);
        F.addons.push(Store.addonLine(a, F)); addonBox(); summary();
        [...root.querySelectorAll('#addon-box .aname')].at(-1).focus();
      }
      else if (b.dataset.rm) { F.addons.splice(+b.dataset.rm, 1); addonBox(); summary(); }
      else if (b.dataset.cat) catalogDialog();
      else if (b.dataset.p) payAction(b.dataset.p);
      else if (b.dataset.inv) invoice(+b.dataset.inv);
      else if (b.dataset.s) sigAction(b.dataset.s);
      else if (b.dataset.r) remAction(b.dataset.r);
    });
  }

  return { mount, open, get dirty() { return F && orig && JSON.stringify(F) !== JSON.stringify(orig); } };
})();
