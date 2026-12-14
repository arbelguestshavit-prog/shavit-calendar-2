/* icountClient: the ONLY place in the system that "talks" to iCount.
   MODE is fixed to MOCK and there is no LIVE code at all. Nothing here opens a
   network connection, asks for a token or sends anything to iCount's servers:
   every "iCount" answer is made up right here, in a shape similar to iCount API v3.
   A LIVE mode will be added only after the owner approves it explicitly.

   Shapes are ASSUMPTIONS (iCount's v3 docs at apiv3.icount.co.il load dynamically
   and could not be read): each response has { status, reason } like v3, plus
   client_id / sale_uniqid + sale_url / cc_token_id / docnum + doc_url. See ASSUMPTIONS below.

   Works in the browser (window.ShavitICount) and on the server / in tests (globalThis). */
(function (root) {
  'use strict';
  const MODE = 'MOCK';
  const VAT_PCT = 18;
  const ALLOCATION_OVER = 5000; // ₪, total incl. VAT (owner's rule for the simulation)
  const METHODS = { 'ביט': 'bit', 'מזומן': 'cash', 'אשראי': 'cc' };
  const DOC_METHODS = Object.assign({ 'צ׳ק': 'cheques', 'העברה בנקאית': 'banktransfer' }, METHODS);
  const DOC_NAMES = { invrec: 'חשבונית מס קבלה', receipt: 'קבלה', invoice: 'חשבונית מס', refund: 'חשבונית זיכוי' };
  const ASSUMPTIONS = [
    'כל תשובה בנויה כמו ב-API V3: status (true/false) ו-reason, ועוד שדות לפי הפעולה.',
    'לקוח: client/create_or_update מחזיר client_id.',
    'לינק תשלום: paypage/generate_sale מחזיר sale_uniqid ו-sale_url. בפועל צריך ליצור קודם עמוד תשלום (paypage) ולקבל paypage_id.',
    'תוצאת תשלום מגיעה כ-IPN (קריאה מ-iCount לשרת שלנו) עם מזהה העסקה ומספר המסמך שהופק.',
    'שמירת כרטיס: cc_storage/store מחזיר cc_token_id. הכרטיס עצמו מוזן רק בעמוד של iCount.',
    'חיוב כרטיס שמור: cc/bill עם cc_token_id וסכום, מחזיר confirmation_code ואפשר שגם מסמך.',
    'מסמך: doc/create עם doctype=invrec, פריטים כוללי מע״מ (unitprice_incvat), ואמצעי תשלום (cash / cc / bit). מחזיר docnum ו-doc_url.',
    'מספר הקצאה של רשות המסים מתקבל מ-iCount בתוך תשובת doc/create (שם השדה לא ידוע). בדמה: הזמנה או מסמך מעל 5,000 ₪ כולל מע״מ.',
  ];

  // Prices include VAT. Before-VAT and VAT are rounded to agorot.
  function vatSplit(total, exempt) {
    const t = Math.round(total * 100) / 100;
    if (exempt) return { beforeVat: t, vat: 0, total: t, vatPct: 0 };
    const beforeVat = Math.round(t / (1 + VAT_PCT / 100) * 100) / 100;
    return { beforeVat, vat: Math.round((t - beforeVat) * 100) / 100, total: t, vatPct: VAT_PCT };
  }
  const describe = b => `הזמנה ${b.num || b.id} · ${(b.guest && b.guest.name) || 'אורח'}`;

  function make({ state, totals, log = () => {}, now = () => new Date().toISOString(), baseUrl = () => '', floor = null }) {
    if (MODE !== 'MOCK') throw new Error('iCount: רק מצב MOCK קיים. חיבור אמיתי לא אושר.');
    const S = () => state();
    // Running fake numbers, kept in the state so they keep counting after a reload.
    function next(key, start) {
      const st = S(); st.settings = st.settings || {};
      const c = st.settings.icountDemo = st.settings.icountDemo || {};
      let last = c[key] || start;
      if (key === 'doc') {
        // A document number is never given twice: not after "reset sample data" (the floor is kept outside
        // the data) and not when the counter in the data is behind documents that already exist.
        for (const b of st.bookings || []) for (const d of (b.icount && b.icount.docs) || []) last = Math.max(last, +String(d.docnum).replace(/\D/g, '') || 0);
        if (floor) last = Math.max(last, +floor.get() || 0);
      }
      c[key] = last + 1;
      if (key === 'doc' && floor) floor.set(c[key]);
      return c[key];
    }
    const rnd = n => Math.random().toString(36).slice(2, 2 + n).toUpperCase().padEnd(n, '7');
    const box = b => { b.icount = Object.assign({ clientId: null, sales: [], docs: [], tokens: [], charges: [] }, b.icount || {}); return b.icount; };
    function call(path, request, response) {
      // Logged as a mock call. The URL is only a label: nothing is sent.
      log({ at: now(), service: 'iCount (דמה)', method: 'MOCK', url: `https://api.icount.co.il/api/v3.php/${path} (לא נשלח, דמה)`, request, response });
      return response;
    }

    /* The booking as separate document lines (meals are separate lines). */
    function itemsFor(b) {
      const t = totals(b), items = [];
      const dm = d => String(d).split('-').slice(1).reverse().map(Number).join('.');
      if (b.kind === 'stay' && t.lodging) items.push({ description: `לינה ${b.unit ? 'ביחידה ' + b.unit : ''} ${dm(b.from)}–${dm(b.to)}`.replace(/\s+/g, ' ').trim(), unitprice_incvat: t.lodging, quantity: 1 });
      for (const x of b.addons || []) if (t.addons[x.lid]) items.push({ description: x.name, unitprice_incvat: t.addons[x.lid], quantity: 1 });
      if (t.discount) items.push({ description: 'הנחה', unitprice_incvat: -t.discount, quantity: 1 });
      if (b.vatExempt) for (const it of items) it.unitprice_incvat = Math.round(it.unitprice_incvat / (1 + VAT_PCT / 100));
      return items;
    }
    const sumItems = items => Math.round(items.reduce((s, i) => s + i.unitprice_incvat * (i.quantity || 1), 0) * 100) / 100;

    // 1. Client
    function createOrUpdateClient(b, name = b.guest.name, phone = b.guest.phone, email = b.guest.email) {
      const ic = box(b);
      const isNew = !ic.clientId;
      if (isNew) ic.clientId = next('client', 50000);
      return call('client/create_or_update', { client_name: name, phone, email: email || undefined, client_id: isNew ? undefined : ic.clientId },
        { status: true, reason: '', client_id: ic.clientId, new_client: isNew, _demo: true });
    }

    // 2. Payment link (like paypage/generate_sale): a fake sale_url that opens our internal demo page.
    function createPaymentLink(b, amount, items) {
      const ic = box(b);
      if (!(amount > 0)) return { status: false, reason: 'סכום לא תקין' };
      if (!ic.clientId) createOrUpdateClient(b);
      const t = totals(b);
      items = items && items.length ? items : (Math.abs(amount - t.total) < 0.01 ? itemsFor(b) : [{ description: `תשלום על חשבון ${describe(b)}`, unitprice_incvat: amount, quantity: 1 }]);
      const id = 'DEMO-SALE-' + next('sale', 7000);
      const sale = { id, at: now(), amount, items, description: describe(b), status: 'open', url: `${baseUrl()}#demopay-${id}` };
      ic.sales.push(sale);
      return call('paypage/generate_sale', { paypage_id: 'DEMO', client_id: ic.clientId, sum: amount, currency_code: 'ILS', description: sale.description, items, ipn_url: '(דמה)' },
        { status: true, reason: '', sale_uniqid: id, sale_url: sale.url, _demo: true });
    }

    // 3. The guest pressed "paid" / "failed" on the demo page (in real life: iCount's IPN).
    function onPaymentResult(b, saleId, ok) {
      const ic = box(b), sale = ic.sales.find(s => s.id === saleId);
      if (!sale) return { status: false, reason: 'עסקה לא נמצאה' };
      if (sale.status !== 'open') return { status: false, reason: 'העסקה כבר נסגרה', sale };
      call('(IPN מדומה מ-iCount)', null, { status: ok, sale_uniqid: saleId, sum: sale.amount, _demo: true });
      if (!ok) { sale.status = 'failed'; sale.closedAt = now(); return { status: true, sale }; }
      sale.status = 'paid'; sale.closedAt = now();
      const pay = addPayment(b, sale.amount, 'אשראי', saleId, 'דרך לינק תשלום');
      const doc = makeDoc(b, sale.items, 'אשראי', { saleId, payId: pay.id });
      return { status: true, sale, payment: pay, doc };
    }

    // 4. Store a card (like cc_storage/store): only a fake token, no card details at all.
    function storeCard(b) {
      const ic = box(b);
      if (!ic.clientId) createOrUpdateClient(b);
      const tok = { cc_token_id: 'DEMO-TOK-' + rnd(8), at: now(), label: 'כרטיס דמה' };
      ic.tokens.push(tok);
      return call('cc_storage/store', { client_id: ic.clientId, _note: 'בדמה אין פרטי כרטיס בכלל' }, { status: true, reason: '', cc_token_id: tok.cc_token_id, _demo: true });
    }

    // 5. Charge a stored card (like cc/bill). The screen must ask "האם לחייב?" first and pass confirmed: true.
    function chargeStoredCard(b, amount, reason, { tokenId, confirmed } = {}) {
      const ic = box(b);
      if (!confirmed) return { status: false, reason: 'חיוב דמה רק אחרי אישור ידני' };
      const tok = tokenId ? ic.tokens.find(x => x.cc_token_id === tokenId) : ic.tokens.at(-1);
      if (!tok) return { status: false, reason: 'אין כרטיס דמה שמור' };
      if (!(amount > 0)) return { status: false, reason: 'סכום לא תקין' };
      const description = `${reason || 'חיוב'} · ${describe(b)}`;
      const res = call('cc/bill', { client_id: ic.clientId, cc_token_id: tok.cc_token_id, sum: amount, currency_code: 'ILS', description },
        { status: true, reason: '', confirmation_code: 'DEMO-' + rnd(6), _demo: true });
      ic.charges.push({ at: now(), amount, reason: reason || '', token: tok.cc_token_id, confirmation: res.confirmation_code, status: 'ok' });
      const pay = addPayment(b, amount, 'אשראי', res.confirmation_code, reason || 'חיוב כרטיס שמור');
      const doc = makeDoc(b, [{ description, unitprice_incvat: amount, quantity: 1 }], 'אשראי', { payId: pay.id });
      return Object.assign({}, res, { payment: pay, doc });
    }

    // 6. Manual tax invoice / receipt (ביט / מזומן / אשראי).
    function createInvoiceReceipt(b, method, items) {
      if (!METHODS[method]) return { status: false, reason: 'אמצעי תשלום: ביט, מזומן או אשראי' };
      items = items && items.length ? items : itemsFor(b);
      const sum = sumItems(items);
      if (!(sum > 0)) return { status: false, reason: 'אין פריטים לחיוב' };
      const pay = addPayment(b, sum, method, '', 'מסמך ידני');
      const doc = makeDoc(b, items, method, { payId: pay.id });
      return { status: true, payment: pay, doc };
    }

    function addPayment(b, amount, method, ref, note) {
      b.payments = b.payments || [];
      const p = { id: 'DEMO-PAY-' + next('pay', 3000), amount, at: now(), method, ref, demo: true, note, description: describe(b) };
      b.payments.push(p);
      return p;
    }
    // A demo tax invoice / receipt with a running fake number (DEMO-1001, DEMO-1002, ...).
    function makeDoc(b, items, method, { saleId = null, payId = null, doctype = 'invrec', toName = null, link = true } = {}) {
      const ic = box(b);
      const total = sumItems(items);
      const v = vatSplit(total, !!b.vatExempt);
      const docnum = 'DEMO-' + next('doc', 1000);
      const doc = { docnum, doctype, name: DOC_NAMES[doctype] || DOC_NAMES.invrec, toName, at: now(), items, method, description: describe(b), ...v,
        // Owner's rule for the simulation: a booking over 5,000 ₪ (or a document over it) gets an allocation number.
        allocation: totals(b).total > ALLOCATION_OVER || total > ALLOCATION_OVER ? 'DEMO-ALLOC-' + String(next('alloc', 100000000)) : null,
        saleId, payId, status: 'הופק (דמה)', demo: true, doc_url: `${baseUrl()}#demodoc-${docnum}` };
      ic.docs.push(doc);
      // Also listed with the booking's other documents.
      if (link) {
        b.invoices = b.invoices || [];
        const pi = (b.payments || []).findIndex(p => p.id === payId);
        b.invoices.push({ id: docnum, pay: pi, doctype, docnum, url: doc.doc_url, demo: true });
      }
      call('doc/create', { doctype, client_id: ic.clientId, client_name: toName || b.guest.name, lang: 'he', currency_code: 'ILS', vat_type: b.vatExempt ? 'exempt' : 'included', description: doc.description, items, [DOC_METHODS[method] || 'cash']: { sum: total } },
        { status: true, reason: '', doctype, docnum, doc_url: doc.doc_url, allocation_number: doc.allocation, _demo: true });
      return doc;
    }

    // One document for a payment that was already recorded elsewhere (booking page, payments screen).
    // Same running DEMO numbers as every other document, so there is a single series.
    function issueDoc(b, amount, method, o = {}) {
      if (!(amount > 0)) return { status: false, reason: 'סכום לא תקין' };
      const doctype = DOC_NAMES[o.doctype] ? o.doctype : 'invrec';
      const doc = makeDoc(b, [{ description: o.description || describe(b), unitprice_incvat: amount, quantity: 1 }], method, { payId: o.payId || null, doctype, toName: o.toName || null, link: false });
      return { status: true, reason: '', doctype, docnum: doc.docnum, doc_url: doc.doc_url, doc };
    }

    // 7. Everything iCount-related on one booking, for the screen.
    function listForBooking(b) {
      const ic = box(b);
      return { clientId: ic.clientId, sales: ic.sales, docs: ic.docs, tokens: ic.tokens, charges: ic.charges, payments: (b.payments || []).filter(p => p.demo) };
    }
    function findSale(saleId) {
      for (const b of S().bookings) { const s = b.icount && b.icount.sales.find(x => x.id === saleId); if (s) return { b, sale: s }; }
      return null;
    }
    function findDoc(docnum) {
      for (const b of S().bookings) { const d = b.icount && b.icount.docs.find(x => x.docnum === docnum); if (d) return { b, doc: d }; }
      return null;
    }

    return { MODE, createOrUpdateClient, createPaymentLink, onPaymentResult, storeCard, chargeStoredCard, createInvoiceReceipt, issueDoc, listForBooking, itemsFor, findSale, findDoc };
  }

  root.ShavitICount = { MODE, VAT_PCT, ALLOCATION_OVER, ASSUMPTIONS, vatSplit, make };
})(typeof globalThis !== 'undefined' ? globalThis : this);
