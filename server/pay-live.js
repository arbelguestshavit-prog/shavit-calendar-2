/* Real Z-Credit (card clearing) and iCount (invoices) connections.
   Used only when ZCREDIT_MODE / ICOUNT_MODE (wrangler.toml [vars]) are not "mock".

   ZCREDIT_MODE
     "mock" (default)  nothing is sent to Z-Credit (providers.js simulates it).
     "test"            only the "check the connection" button on the connections screen
                       makes a real 1 ₪ payment page. The guests' payment links stay closed.
     "live"            the guests' payment links open real Z-Credit payment pages.
   Secrets (encrypted, Cloudflare > Pages > Settings > Variables and Secrets):
     ZCREDIT_KEY         the WebCheckout key (Z-Credit: business settings > clearing settings > WebCheckout).
     PAY_CALLBACK_SECRET any long random text; it is put in the address Z-Credit calls back.

   ICOUNT_MODE
     "mock" (default)  nothing is sent to iCount.
     "test"            only a read-only check that the token works. Documents are NOT made:
                       what would have been sent is written to the call log instead.
     "live"            a tax invoice/receipt is made in iCount for every card payment.
   Secret: ICOUNT_TOKEN (iCount: personal area > settings > API > new token, starts with API3E8).

   Shapes follow Z-Credit WebCheckout and iCount API v3 as found in public integrations
   (their own docs could not be opened from here). The "test" modes exist to confirm them
   before anything real happens. */

const ZC = 'https://pci.zcredit.co.il/webcheckout/api/WebCheckout';
const IC = 'https://api.icount.co.il/api/v3.php';
const nowIso = () => new Date().toISOString();

export class PayError extends Error { constructor(status, message) { super(message); this.status = status; } }

export const zcMode = env => ['test', 'live'].includes(env.ZCREDIT_MODE) ? env.ZCREDIT_MODE : 'mock';
export const icMode = env => ['test', 'live'].includes(env.ICOUNT_MODE) ? env.ICOUNT_MODE : 'mock';

const hide = (o, keys) => { const c = JSON.parse(JSON.stringify(o || {})); for (const k of keys) if (k in c) c[k] = '***'; return c; };

async function post(fetchImpl, url, body, headers = {}) {
  let r;
  try {
    r = await fetchImpl(url, { method: 'POST', headers: Object.assign({ 'content-type': 'application/json; charset=utf-8', accept: 'application/json' }, headers), body: JSON.stringify(body), signal: AbortSignal.timeout(25000) });
  } catch (e) { throw new PayError(502, `אין תשובה מ-${url.includes('zcredit') ? 'Z-Credit' : 'iCount'}: ${e && e.message}`); }
  let data = null;
  try { data = await r.json(); } catch (e) { data = null; }
  return { status: r.status, data };
}

/* The payment pages we opened at Z-Credit. A callback is trusted only for a page we opened,
   and only after Z-Credit itself confirms the payment (GetSessionStatus). */
export const sessions = {
  ensure: db => db.prepare(`CREATE TABLE IF NOT EXISTS pay_sessions (session_id TEXT PRIMARY KEY, unique_id TEXT, booking_id TEXT, kind TEXT, amount REAL,
    test INTEGER DEFAULT 0, created_at TEXT, status TEXT DEFAULT 'open', ref TEXT, done_at TEXT)`).run(),
  async add(db, s) {
    await sessions.ensure(db);
    await db.prepare('INSERT INTO pay_sessions (session_id, unique_id, booking_id, kind, amount, test, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .bind(s.sessionId, s.uniqueId, s.bookingId || null, s.kind, s.amount, s.test ? 1 : 0, nowIso()).run();
  },
  async get(db, id) { await sessions.ensure(db); return db.prepare('SELECT * FROM pay_sessions WHERE session_id = ?').bind(String(id || '')).first(); },
  async done(db, id, status, ref) { await db.prepare('UPDATE pay_sessions SET status = ?, ref = ?, done_at = ? WHERE session_id = ?').bind(status, ref || null, nowIso(), id).run(); },
  async lastTests(db, n = 5) { await sessions.ensure(db); return (await db.prepare('SELECT session_id, amount, created_at, status, ref, done_at FROM pay_sessions WHERE test = 1 ORDER BY created_at DESC LIMIT ?').bind(n).all()).results || []; },
};

export function zcreditLive({ env, db, mock, log, now = nowIso, base: siteBase = '', fetchImpl = (...a) => fetch(...a) }) {
  const mode = zcMode(env);
  const key = () => {
    if (!env.ZCREDIT_KEY) throw new PayError(503, 'חסר הסוד ZCREDIT_KEY (מפתח WebCheckout של Z-Credit) בהגדרות Cloudflare.');
    if (!env.PAY_CALLBACK_SECRET) throw new PayError(503, 'חסר הסוד PAY_CALLBACK_SECRET בהגדרות Cloudflare, ובלעדיו אי אפשר לקבל אישור תשלום.');
    return env.ZCREDIT_KEY;
  };
  const record = (method, url, request, response) => log({ at: now(), service: `Z-Credit (${mode === 'live' ? 'אמיתי' : 'ניסיון'})`, method, url, request, response });

  // Open a fresh payment page. o.test: the connection check (not tied to a booking).
  async function createSession(b, amount, kind, o = {}) {
    if (mode !== 'live' && !o.test) throw new PayError(403, 'Z-Credit במצב ניסיון: לינקי התשלום לאורחים עוד סגורים.');
    const base = o.base || siteBase;
    const uniqueId = o.test ? `test-${Date.now()}` : `${b.id}-${kind}-${Date.now()}`;
    const guarantee = kind === 'guarantee';
    const n = Math.max(1, Math.min(36, +o.payments || 1));
    const body = {
      Key: key(), Local: 'He', UniqueId: uniqueId,
      SuccessUrl: `${base}/pay/ok`, CancelUrl: `${base}/pay/cancel`,
      CallbackUrl: `${base}/api/pay/callback/zcredit?s=${encodeURIComponent(env.PAY_CALLBACK_SECRET)}`,
      PaymentType: guarantee ? 'authorize' : 'regular', CreateInvoice: 'false', ShowCart: 'false',
      AdditionalText: o.test ? 'בדיקת חיבור - צימרים שביט' : `הזמנה ${b.num || b.id}`,
      Customer: { Name: o.test ? 'בדיקת חיבור' : (b.guest.name || ''), PhoneNumber: o.test ? '' : (b.guest.phone || ''), Email: o.test ? '' : (b.guest.email || '') },
      Installments: { Type: n > 1 ? (+o.creditType === 6 ? 'credit' : 'regular') : 'none', MinQuantity: n, MaxQuantity: n },
      CartItems: [{ Amount: String(amount), Currency: 'ILS', Name: o.test ? 'בדיקת חיבור' : guarantee ? 'כרטיס לביטחון' : 'תשלום להזמנה', Quantity: 1 }],
    };
    const r = await post(fetchImpl, `${ZC}/CreateSession`, body);
    const d = (r.data && (r.data.Data || r.data)) || {};
    await record('POST', `${ZC}/CreateSession`, hide(Object.assign({}, body, { CallbackUrl: body.CallbackUrl.replace(/s=[^&]+/, 's=***') }), ['Key']), r.data);
    if (r.status >= 400 || d.HasError || (r.data && r.data.HasError) || !d.SessionUrl) {
      throw new PayError(502, `Z-Credit לא פתח עמוד תשלום: ${(d.ReturnMessage || (r.data && r.data.ReturnMessage) || 'HTTP ' + r.status)}`);
    }
    await sessions.add(db, { sessionId: String(d.SessionId), uniqueId, bookingId: o.test ? null : b.id, kind: o.test ? 'test' : kind, amount, test: o.test });
    return { Data: { SessionId: String(d.SessionId), SessionUrl: d.SessionUrl } };
  }

  // Ask Z-Credit what happened on a payment page.
  async function sessionStatus(sessionId) {
    const body = { Key: key(), SessionId: sessionId };
    const r = await post(fetchImpl, `${ZC}/GetSessionStatus`, body);
    await record('POST', `${ZC}/GetSessionStatus`, hide(body, ['Key']), r.data);
    const d = (r.data && (r.data.Data || r.data)) || {};
    // The confirmed details may sit on the top level or in a CallBackJSON text.
    let cb = d;
    if (typeof d.CallBackJSON === 'string') { try { cb = Object.assign({}, d, JSON.parse(d.CallBackJSON)); } catch (e) { cb = d; } }
    // Strict on purpose: an answer we do not understand counts as "not paid" (the test payment shows it).
    const ok = r.status < 400 && !d.HasError && (cb.TransactionSuccess === true || cb.TransactionSuccess === 'true' || /^(success|approved|completed)$/i.test(String(cb.SessionStatus || cb.Status || '')));
    return { ok, total: +(cb.Total || cb.TransactionSum || 0), ref: String(cb.ReferenceNumber || ''), last4: cb.CardNum, exp: cb.ExpDate_MMYY, token: cb.Token, j: cb.J, raw: r.data };
  }

  // Charging a saved card, J5 and refunds come in a later step (need terminal number + password).
  const later = () => { throw new PayError(403, 'חיוב כרטיס שמור, ביטחון וזיכוי דרך Z-Credit עוד לא מחוברים.'); };
  return { mode, real: true, createSession, sessionStatus, chargeToken: later, verifyCard: later, callback: mock.callback };
}

export function icountLive({ env, mock, log, now = nowIso, fetchImpl = (...a) => fetch(...a) }) {
  const mode = icMode(env);
  const token = () => { if (!env.ICOUNT_TOKEN) throw new PayError(503, 'חסר הסוד ICOUNT_TOKEN (טוקן API של iCount) בהגדרות Cloudflare.'); return env.ICOUNT_TOKEN; };
  const record = (method, url, request, response) => log({ at: now(), service: `iCount (${mode === 'live' ? 'אמיתי' : 'ניסיון'})`, method, url, request, response });
  async function send(path, body) {
    const r = await post(fetchImpl, `${IC}/${path}`, body, { authorization: `Bearer ${token()}` });
    await record('POST', `${IC}/${path}`, body, r.data);
    return r;
  }

  // Read-only: is the token good? (asks for the list of document types; makes nothing)
  async function check() {
    const r = await send('doc/types', {});
    if (r.status === 401 || r.status === 403) throw new PayError(502, 'iCount לא קיבל את הטוקן. כדאי לבדוק שהעתקת את כולו.');
    if (!r.data || r.data.status === false) throw new PayError(502, `iCount ענה בשגיאה: ${(r.data && (r.data.reason || r.data.error_description)) || 'HTTP ' + r.status}`);
    return { ok: true };
  }

  // doctype: invrec (tax invoice/receipt), receipt, invoice, refund. method: the Hebrew payment method.
  async function createDoc(b, amount, method, o = {}) {
    const doctype = o.doctype || 'invrec';
    const exempt = !!(b.vatExempt || o.vatExempt);
    const pay = method === 'אשראי' ? { cc: { sum: amount, card_number: o.last4 || undefined, confirmation_code: o.approval || undefined, num_of_payments: o.payments || 1 } }
      : method === 'העברה בנקאית' ? { banktransfer: { sum: amount, date: (o.date || now()).slice(0, 10) } }
      : method === 'צ׳ק' ? { cheques: [{ sum: amount }] } : { cash: { sum: amount } };
    // Several waiting payments in one document (o.lines from the payments screen): each method in its
    // own slot, as iCount's doc/create allows: one cash sum, cheques list, one bank transfer, one card,
    // and payment apps such as Bit under "payments".
    const fromLines = ls => {
      const out = {};
      for (const l of ls) {
        if (l.k === 'cc') out.cc = { sum: l.sum, card_number: l.last4 || undefined, num_of_payments: l.payments || 1, confirmation_code: l.ref ? String(l.ref).replace(/^ZC-/, '') : undefined };
        else if (l.k === 'bank') out.banktransfer = { sum: l.sum, date: l.day || (now()).slice(0, 10) };
        else if (l.k === 'cheque') (out.cheques ||= []).push({ sum: l.sum, number: l.ref || undefined });
        else if (l.k === 'cash') out.cash = { sum: ((out.cash && out.cash.sum) || 0) + l.sum };
        else (out.payments ||= {})[l.k === 'bit' ? 'bit' : 'other'] = { sum: l.sum, card_brand: l.method, payer_name: (l.payers || []).join(', ') || undefined };
      }
      return out;
    };
    const paid = Array.isArray(o.lines) && o.lines.length ? fromLines(o.lines) : pay;
    const body = Object.assign({
      doctype, client_name: o.toName || b.guest.name || 'אורח', email: b.guest.email || undefined, vat_id: o.idNo || b.guest.idNo || undefined,
      lang: o.lang || 'he', currency_code: o.currency || 'ILS',
      items: [{ description: o.description || `לינה בצימרים שביט ${b.from}–${b.to}${b.unit ? ` יחידה ${b.unit}` : ''}`, unitprice_incvat: amount, quantity: 1 }],
      // One document per payment, even if this is called twice for the same one.
      sanity_string: o.ref ? `shavit-${o.ref}` : undefined,
    }, exempt ? { tax_exempt: 1 } : {}, doctype === 'invoice' ? {} : paid,
      // A receipt for one card charge, on a tax invoice issued before it (several cards, one invoice).
      o.basedOn ? { based_on: [{ doctype: o.basedOn.doctype, docnum: o.basedOn.docnum }] } : {});
    if (doctype === 'receipt') delete body.items; // a receipt has payments only
    for (const k of Object.keys(body)) if (body[k] === undefined) delete body[k];
    if (mode !== 'live') {
      await record('לא נשלח', `${IC}/doc/create (מצב ניסיון: מה שהיה נשלח)`, body, { status: false, reason: 'test_mode' });
      return { status: false, reason: 'test_mode' };
    }
    const r = await send('doc/create', body);
    if (!r.data || !r.data.status) throw new PayError(502, `iCount לא הפיק את המסמך: ${(r.data && (r.data.reason || r.data.error_description)) || 'HTTP ' + r.status}`);
    // invoice_reference_number = the Tax Authority allocation number (מספר הקצאה), when iCount got one.
    return { status: true, doctype, docnum: r.data.docnum, doc_url: r.data.doc_url || r.data.pdf_link || '', allocation: r.data.invoice_reference_number || '' };
  }

  const createPayPage = () => { throw new PayError(403, 'עמודי תשלום עוברים דרך Z-Credit, לא דרך iCount.'); };
  return { mode, real: true, check, createDoc, createPayPage };
}
