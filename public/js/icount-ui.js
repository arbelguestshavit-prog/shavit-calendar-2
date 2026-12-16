/* Screens for the MOCK iCount connection: the iCount card on the payments screen,
   the demo payment page (#demopay-<sale>) and the demo document (#demodoc-<docnum>).
   Everything is marked "דמה": no real iCount call exists anywhere. */
const IcountUI = (() => {
  const IC = ShavitICount.make({
    state: () => Store.state,
    totals: b => Store.totals(b),
    now: U.now,
    baseUrl: () => location.href.split('#')[0],
    floor: { get: () => { try { return +localStorage.getItem('shavit-doc-floor') || 0; } catch (e) { return 0; } }, set: v => { try { localStorage.setItem('shavit-doc-floor', v); } catch (e) { /* storage off */ } } },
    log: e => { const S = Store.state; S.apiLog.unshift(e); S.apiLog.length = Math.min(S.apiLog.length, 120); },
  });
  const SALE = { open: 'ממתין לתשלום', paid: 'שולם (דמה)', failed: 'נכשל (דמה)' };
  const m2 = n => '₪' + (Math.round(n * 100) / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const badge = '<span class="demo-b">דמה</span>';

  /* Lists for one booking: demo documents and demo payments, with status (shown on the booking page too). */
  function lists(b) {
    const L = IC.listForBooking(b);
    return `
      <h3>מסמכי דמה</h3>
      ${L.docs.length ? `<div class="scroll"><table class="ptab stack"><thead><tr><th>מספר</th><th>סוג</th><th>לפני מע״מ</th><th>מע״מ</th><th>סה״כ</th><th>אמצעי</th><th>מספר הקצאה</th><th>סטטוס</th><th></th></tr></thead><tbody>
        ${L.docs.map(d => `<tr><td dir="ltr">${U.esc(d.docnum)}</td><td>${U.esc(d.name)} ${badge}</td><td>${m2(d.beforeVat)}</td><td>${m2(d.vat)}</td><td><b>${m2(d.total)}</b></td><td>${U.esc(d.method)}</td><td dir="ltr">${d.allocation ? U.esc(d.allocation) : '—'}</td><td>${U.esc(d.status)}</td><td><a href="#demodoc-${U.esc(d.docnum)}">צפייה</a></td></tr>`).join('')}
      </tbody></table></div>` : '<p class="muted">עוד לא הופקו מסמכי דמה.</p>'}
      <h3>תשלומי דמה ולינקים</h3>
      ${L.sales.length || L.payments.length ? `<div class="scroll"><table class="ptab stack"><thead><tr><th>מתי</th><th>מה</th><th>סכום</th><th>סטטוס</th><th></th></tr></thead><tbody>
        ${L.sales.map(s => `<tr><td>${U.esc(s.at)}</td><td>לינק תשלום ${badge} <small dir="ltr">${U.esc(s.id)}</small></td><td>${U.money(s.amount)}</td><td><span class="stp ${s.status === 'paid' ? 'st-checkedin' : s.status === 'failed' ? 'st-cancelled' : 'st-pending'}">${SALE[s.status]}</span></td><td>${s.status === 'open' ? `<a href="#demopay-${U.esc(s.id)}">לעמוד התשלום</a>` : ''}</td></tr>`).join('')}
        ${L.payments.map(p => `<tr><td>${U.esc(p.at)}</td><td>תשלום דמה · ${U.esc(p.method)}${p.note ? ' · ' + U.esc(p.note) : ''}</td><td>${U.money(p.amount)}</td><td><span class="stp st-checkedin">התקבל (דמה)</span></td><td dir="ltr"><small>${U.esc(p.ref || '')}</small></td></tr>`).join('')}
      </tbody></table></div>` : '<p class="muted">עוד אין לינקים או תשלומי דמה.</p>'}`;
  }

  /* The iCount card on the payments screen. */
  function section(b) {
    const t = Store.totals(b), L = IC.listForBooking(b), items = IC.itemsFor(b);
    const paid = t.balance <= 0 && t.total > 0;
    return `<section class="card icount" id="icount-box">
      <h2>iCount · חיבור דמה</h2>
      <p class="msg warn">מצב MOCK בלבד: שום בקשה לא נשלחת ל-iCount. כל המספרים, הטוקנים והמסמכים כאן פיקטיביים.</p>
      <p>מצב ההזמנה: <span class="stp ${paid ? 'st-checkedin' : t.paid > 0 ? 'st-pending' : 'st-confirmed'}">${paid ? 'שולם' : t.paid > 0 ? 'שולם חלקית' : 'לא שולם'}</span>
        · לקוח ב-iCount: ${L.clientId ? `<b dir="ltr">${L.clientId}</b> (דמה)` : 'עוד לא נוצר'} <button class="sm" data-ic="client">${L.clientId ? 'עדכון לקוח (דמה)' : 'יצירת לקוח (דמה)'}</button></p>
      <div class="icgrid">
        <div class="icbox"><h3>לינק תשלום</h3>
          <div class="fgrid"><label>סכום (₪)<input type="number" id="ic-amt" value="${Math.max(0, t.balance)}" inputmode="numeric"></label></div>
          <p class="muted">סכום מלא = כל פריטי ההזמנה בנפרד. סכום חלקי = שורה אחת ״תשלום על חשבון ההזמנה״.</p>
          <button class="pri" data-ic="link">יצירת לינק תשלום דמה</button>
          <div id="ic-link"></div></div>
        <div class="icbox"><h3>כרטיס שמור</h3>
          <p class="muted">אין כאן שדה למספר כרטיס. נשמר רק טוקן פיקטיבי.</p>
          <button data-ic="store">שמור כרטיס דמה</button>
          ${L.tokens.length ? `<ul class="toks">${L.tokens.map(x => `<li dir="ltr">${U.esc(x.cc_token_id)} <small>${U.esc(x.at)}</small></li>`).join('')}</ul>` : ''}
          ${L.tokens.length ? `<div class="fgrid"><label>סכום לחיוב (₪)<input type="number" id="ic-camt" value="${Math.max(0, t.balance)}"></label><label>סיבה<input id="ic-reason" value="יתרה להזמנה"></label>
            <label>כרטיס<select id="ic-tok">${L.tokens.slice().reverse().map(x => `<option>${U.esc(x.cc_token_id)}</option>`).join('')}</select></label></div>
            <button class="danger" data-ic="charge">חיוב דמה…</button>` : ''}</div>
        <div class="icbox"><h3>חשבונית מס קבלה ידנית</h3>
          <div class="fgrid"><label>אמצעי תשלום<select id="ic-method"><option>ביט</option><option>מזומן</option><option>אשראי</option></select></label></div>
          <ul class="icitems">${items.map((it, i) => `<li><label class="sw-l"><input type="checkbox" data-it="${i}" checked> ${U.esc(it.description)} <b>${U.money(it.unitprice_incvat)}</b></label></li>`).join('') || '<li class="muted">אין פריטים</li>'}</ul>
          <button data-ic="doc">הפקת מסמך דמה</button></div>
      </div>
      ${lists(b)}
    </section>`;
  }

  async function action(a, root, b, rerender) {
    if (Mock.off) { U.toast('iCount עוד לא מחובר באמת. הפעולה לא בוצעה ושום דבר לא נרשם.', 'err'); return; }
    const v = sel => root.querySelector(sel) && root.querySelector(sel).value;
    if (a === 'client') { const r = IC.createOrUpdateClient(b); Store.keep(b); Store.save(); rerender(); U.toast(`לקוח דמה ${r.client_id} ${r.new_client ? 'נוצר' : 'עודכן'}`, 'ok'); return; }
    if (a === 'link') {
      const r = IC.createPaymentLink(b, +v('#ic-amt'));
      if (!r.status) return U.toast(r.reason, 'err');
      Store.keep(b); Store.save(); rerender();
      root.querySelector('#ic-link').innerHTML = `<div class="session"><p>נוצר לינק תשלום דמה:</p><code dir="ltr">${U.esc(r.sale_url)}</code><div class="btns"><a class="btn pri" href="#demopay-${U.esc(r.sale_uniqid)}">פתיחת עמוד התשלום הדמה</a></div></div>`;
      return;
    }
    if (a === 'store') { const r = IC.storeCard(b); Store.keep(b); Store.save(); rerender(); U.toast(`נשמר כרטיס דמה ${r.cc_token_id}`, 'ok'); return; }
    if (a === 'charge') {
      const amt = +v('#ic-camt'), reason = v('#ic-reason'), tok = v('#ic-tok');
      if (!(amt > 0)) return U.toast('סכום לא תקין', 'err');
      App.dialog('האם לחייב?', `<p>חיוב דמה של <b>${U.money(amt)}</b> בכרטיס הדמה <span dir="ltr">${U.esc(tok)}</span>.</p><p>סיבה: ${U.esc(reason)}</p><p class="muted">זה חיוב דמה. שום כרטיס לא מחויב באמת.</p>`,
        [{ label: 'כן, לחייב (דמה)', cls: 'danger', fn: () => {
          const r = IC.chargeStoredCard(b, amt, reason, { tokenId: tok, confirmed: true });
          if (!r.status) { U.toast(r.reason, 'err'); return false; }
          Store.keep(b); Store.save(); rerender(); U.toast(`חיוב דמה עבר, הופק ${r.doc.docnum}`, 'ok'); return true;
        } }]);
      return;
    }
    if (a === 'doc') {
      const all = IC.itemsFor(b), items = [...root.querySelectorAll('[data-it]')].filter(c => c.checked).map(c => all[+c.dataset.it]);
      const method = v('#ic-method'), sum = items.reduce((s, i) => s + i.unitprice_incvat * (i.quantity || 1), 0);
      const go = () => { const r = IC.createInvoiceReceipt(b, method, items); if (!r.status) { U.toast(r.reason, 'err'); return false; } Store.keep(b); Store.save(); rerender(); U.toast(`הופק מסמך דמה ${r.doc.docnum}`, 'ok'); return true; };
      const bal = Store.totals(b).balance;
      if (sum > bal) App.dialog('הסכום גבוה מהיתרה', `<p>המסמך על ${U.money(sum)}, והיתרה של ההזמנה ${U.money(Math.max(0, bal))}. אחרי המסמך יופיע תשלום יתר.</p>`, [{ label: 'להפיק בכל זאת (דמה)', cls: 'danger', fn: go }]);
      else go();
    }
  }

  /* Demo payment page: what the guest would see behind sale_url. */
  function payPage(el, saleId) {
    const f = IC.findSale(saleId);
    if (!f) { el.innerHTML = '<div class="ph"><h1>עמוד תשלום דמה</h1><p>העסקה לא נמצאה.</p></div>'; return; }
    const { b, sale } = f, v = ShavitICount.vatSplit(sale.amount, !!b.vatExempt);
    el.innerHTML = `<div class="demopage">
      <p class="msg warn big">עמוד תשלום דמה. זה לא iCount ושום כרטיס לא מחויב.</p>
      <h1>צימרים שביט · תשלום</h1>
      <p>${U.esc(sale.description)}</p>
      <table class="ptab"><tbody>${sale.items.map(i => `<tr><td>${U.esc(i.description)}</td><td>${U.money(i.unitprice_incvat * (i.quantity || 1))}</td></tr>`).join('')}
        <tr><td class="muted">לפני מע״מ</td><td class="muted">${m2(v.beforeVat)}</td></tr><tr><td class="muted">מע״מ ${v.vatPct}%</td><td class="muted">${m2(v.vat)}</td></tr>
        <tr><td><b>לתשלום</b></td><td><b>${U.money(sale.amount)}</b></td></tr></tbody></table>
      ${sale.status === 'open' ? `<div class="btns big"><button class="save" data-dp="ok">שולם</button><button class="danger" data-dp="fail">נכשל</button></div>`
        : `<p class="msg ${sale.status === 'paid' ? 'ok' : 'err'} big">${SALE[sale.status]}</p>`}
      <p><a href="#pay-${U.esc(b.id)}">→ חזרה לתשלומי ההזמנה</a></p></div>`;
    el.onclick = e => {
      const btn = e.target.closest('[data-dp]'); if (!btn) return;
      const r = IC.onPaymentResult(b, saleId, btn.dataset.dp === 'ok');
      if (!r.status) return U.toast(r.reason, 'err');
      Store.save();
      if (r.doc) { U.toast(`שולם (דמה). הופק ${r.doc.docnum}`, 'ok'); App.go('demodoc-' + r.doc.docnum); }
      else { U.toast('התשלום נכשל (דמה). הלינק סגור, אפשר ליצור לינק חדש', 'err'); payPage(el, saleId); }
    };
  }

  /* Demo document: tax invoice / receipt with before-VAT, VAT 18% and total. */
  function docPage(el, docnum) {
    const f = IC.findDoc(docnum);
    if (!f) { el.innerHTML = '<div class="ph"><h1>מסמך דמה</h1><p>המסמך לא נמצא.</p></div>'; return; }
    const { b, doc: d } = f;
    el.onclick = null;
    el.innerHTML = `<div class="demopage demodoc">
      <div class="wm" aria-hidden="true">מסמך דמה</div>
      <p class="msg warn">מסמך דמה. לא הופק ב-iCount ואין לו תוקף.</p>
      <header><div><h1>${U.esc(d.name)} <span dir="ltr">${U.esc(d.docnum)}</span></h1><p>צימרים שביט, מושב ארבל · ע.מ. 000000000 (דמה)</p></div><div><p>תאריך: ${U.esc(d.at)}</p>${d.allocation ? `<p><b>מספר הקצאה (דמה):</b> <span dir="ltr">${U.esc(d.allocation)}</span></p>` : ''}</div></header>
      <p><b>לכבוד:</b> ${U.esc(b.guest.name)}${b.guest.idNo ? ' · ' + U.esc(b.guest.idNo) : ''} · <b>תיאור:</b> ${U.esc(d.description)}</p>
      <table class="ptab"><thead><tr><th>פריט</th><th>כמות</th><th>${d.vatPct ? "מחיר כולל מע״מ" : "מחיר (פטור ממע״מ)"}</th></tr></thead><tbody>
        ${d.items.map(i => `<tr><td>${U.esc(i.description)}</td><td>${i.quantity || 1}</td><td>${m2(i.unitprice_incvat * (i.quantity || 1))}</td></tr>`).join('')}</tbody></table>
      <dl class="sum"><dt>סכום לפני מע״מ</dt><dd>${m2(d.beforeVat)}</dd><dt>${d.vatPct ? `מע״מ ${d.vatPct}%` : 'פטור ממע״מ'}</dt><dd>${m2(d.vat)}</dd><dt class="tot">סה״כ</dt><dd class="tot">${m2(d.total)}</dd></dl>
      <p><b>אמצעי תשלום:</b> ${U.esc(d.method)} · ${m2(d.total)}</p>
      <p class="btns"><a class="btn" href="#pay-${U.esc(b.id)}">→ לתשלומי ההזמנה</a><a class="btn ghost" href="#booking-${U.esc(b.id)}">לדף ההזמנה</a></p></div>`;
  }

  return { IC, section, lists, action, payPage, docPage };
})();
