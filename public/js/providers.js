/* MOCK integration layer, shared by the browser preview and the server.
   NOTHING here talks to a real service. Each function builds the request we
   would send and returns a sample response shaped like the real API, and every
   call goes to `log` so it shows in the "חיבורים מדומים" screen.
   Shapes follow the providers' public docs as we understand them and must be
   re-checked against the live docs before any real connection is approved:
     Beds24 API v2, Z-Credit WebCheckout, iCount API v3, WhatsApp Cloud API via 360dialog (shavit-bot). */
(function (root) {
  'use strict';
  const C = () => root.ShavitCore;

  function make({ log, now = () => new Date().toISOString(), base = 'https://shavit.example', settings = () => ({}) }) {
    const rid = (p, n = 8) => p + Math.random().toString(36).slice(2, 2 + n).toUpperCase().padEnd(n, '7');
    const dm = s => C().dates.dm(s);
    async function call(service, method, url, request, response) {
      await log({ at: now(), service, method, url, request, response });
      return response;
    }

    /* Beds24 API v2 (channel manager -> Booking.com) */
    const beds24 = {
      // The request bodies are shared with the real connection (server/beds24-live.js).
      buildCalendar(changes) {
        // changes: [{unit, date, price, numAvail, minStay, maxStay, closedArrival, closedDeparture}]
        const byRoom = {};
        for (const c of changes) (byRoom[c.unit] ||= []).push(c);
        return Object.entries(byRoom).map(([unit, list]) => ({
          roomId: C().beds24.roomId(unit, settings()),
          calendar: list.map(c => {
            const e = { from: c.date, to: c.date };
            if (c.price != null) e.price1 = c.price;
            if (c.numAvail != null) e.numAvail = c.numAvail;
            if (c.minStay != null) e.minStay = c.minStay;
            // Beds24 v2: maxStay 1..364, null removes it (our 0 = no maximum; 0 itself became "1 night").
            if (c.maxStay != null) e.maxStay = +c.maxStay > 0 ? Math.min(+c.maxStay, 364) : null;
            // Beds24 v2 has no closedArrival/closedDeparture fields: they are the day's "override".
            if (c.closedArrival != null || c.closedDeparture != null) {
              e.override = c.closedArrival && c.closedDeparture ? 'noCheckInOrCheckOut' : c.closedArrival ? 'noCheckIn' : c.closedDeparture ? 'noCheckOut' : 'none';
            }
            return e;
          }),
        }));
      },
      buildBooking(b) {
        return [{ id: b.beds24Id ? +b.beds24Id : b.extRef ? +String(b.extRef).replace(/\D/g, '') : undefined, roomId: b.whole ? C().beds24.roomId(0, settings()) : b.unit ? C().beds24.roomId(b.unit, settings()) : null, arrival: b.from, departure: b.to, numAdult: +b.adults, numChild: +b.children, status: b.status === 'cancelled' ? 'cancelled' : 'confirmed' }];
      },
      pushCalendar(changes) {
        const body = beds24.buildCalendar(changes);
        return call('Beds24', 'POST', 'https://api.beds24.com/v2/inventory/rooms/calendar', body,
          body.map(r => ({ success: true, modified: { roomId: r.roomId, calendar: r.calendar.length } })));
      },
      updateBooking(b) {
        const body = beds24.buildBooking(b);
        return call('Beds24', 'POST', 'https://api.beds24.com/v2/bookings', body,
          [{ success: true, new: !b.extRef && !b.beds24Id, modified: { id: body[0].id || 70000000 + Math.floor(Math.random() * 1e6) } }]);
      },
      // Pull bookings changed since a time (reconciliation in case a webhook was missed).
      getBookings(modifiedFrom, sample = []) {
        const url = `https://api.beds24.com/v2/bookings?modifiedFrom=${encodeURIComponent(modifiedFrom)}&includeInvoiceItems=false`;
        return call('Beds24', 'GET', url, null, { success: true, type: 'booking', count: sample.length, pages: { nextPageExists: false }, data: sample });
      },
    };

    /* Z-Credit WebCheckout (payment page; card token / J5 for guarantee) */
    const zcredit = {
      createSession(b, amount, kind) {
        const body = { Key: '***', Local: 'He', UniqueId: `${b.id}-${kind}-${Date.now()}`, SuccessUrl: `${base}/pay/ok`, CancelUrl: `${base}/pay/cancel`, CallbackUrl: `${base}/api/pay/callback/zcredit`, PaymentType: kind === 'guarantee' ? 'authorize' : 'regular', CreateInvoice: false, Customer: { Name: b.guest.name, PhoneNumber: b.guest.phone }, CartItems: [{ Amount: amount, Currency: 'ILS', Name: kind === 'guarantee' ? 'ביטחון J5' : 'תשלום להזמנה', Quantity: 1 }] };
        const sid = rid('', 24).toLowerCase();
        return call('Z-Credit', 'POST', 'https://pci.zcredit.co.il/webcheckout/api/WebCheckout/CreateSession', body,
          { HasError: false, ReturnCode: 0, ReturnMessage: 'Success', Data: { SessionId: sid, SessionUrl: `https://pci.zcredit.co.il/webcheckout/he/${sid}` } });
      },
      // Charge a saved card token (one-time charge, instalments, or a J5 hold / refund).
      // kind: 'charge' | 'hold' (תפיסת מסגרת, J5) | 'refund' (זיכוי). creditType: 1 regular, 8 instalments, 6 credit.
      chargeToken(card, amount, { kind = 'charge', payments = 1, creditType = payments > 1 ? 8 : 1, refOrig = null, holder = '' } = {}) {
        const body = { TerminalNumber: '***', Password: '***', CardNumber: card && card.token ? card.token : '***', ExpDate_MMYY: card && card.exp, TransactionSum: amount, CreditType: creditType, NumberOfPayments: payments,
          J: kind === 'hold' ? 5 : 0, TransactionType: kind === 'refund' ? '53' : '01', OriginalZCreditReferenceNumber: refOrig || undefined, CustomerName: holder };
        return call('Z-Credit', 'POST', 'https://pci.zcredit.co.il/ZCreditWS/api/Transaction/CommitFullTransaction', body,
          { HasError: false, ReturnCode: 0, ReturnMessage: 'Success', ReferenceNumber: rid('', 9), ApprovalNumber: String(Math.floor(1e6 + Math.random() * 9e6)), CardNum: card && card.last4, Total: amount, NumberOfPayments: payments, IsJ5: kind === 'hold' });
      },
      // Check a card and keep a token for later, without charging (אימות ושמירת אשראי).
      verifyCard(holder) {
        const body = { TerminalNumber: '***', Password: '***', CardNumber: '(הוזן בעמוד המאובטח של Z-Credit)', J: 2, CustomerName: holder || '' };
        return call('Z-Credit', 'POST', 'https://pci.zcredit.co.il/ZCreditWS/api/Transaction/CommitFullTransaction', body,
          { HasError: false, ReturnCode: 0, ReturnMessage: 'Success', Token: rid('tok_', 16), CardNum: String(1000 + Math.floor(Math.random() * 8999)), ExpDate_MMYY: '0' + (1 + Math.floor(Math.random() * 9)) + '2' + (8 + Math.floor(Math.random() * 2)), CardName: 'Visa' });
      },
      // What Z-Credit posts to our CallbackUrl after the guest pays (simulated).
      callback(b, amount, j5) {
        const res = { SessionId: rid('', 24).toLowerCase(), ReferenceNumber: rid('', 9), Total: amount, CardNum: '4580', ExpDate_MMYY: '0929', Token: j5 ? rid('tok_', 16) : undefined, ApprovalNumber: String(Math.floor(1e6 + Math.random() * 9e6)), IsJ5: !!j5, UniqueID: b.id };
        return call('Z-Credit', 'CALLBACK', `${base}/api/pay/callback/zcredit (סימולציה)`, null, res);
      },
    };

    /* iCount API v3 (tax invoice / receipt, and the terminal's payment page) */
    const icount = {
      // doctype: invrec (חשבונית מס/קבלה), receipt (קבלה), invoice (חשבונית מס), refund (חשבונית זיכוי).
      createDoc(b, amount, method, o = {}) {
        const doctype = o.doctype || 'invrec';
        const vatExempt = !!(b.vatExempt || o.vatExempt);
        const body = { cid: '***', user: '***', pass: '***', doctype, client_name: o.toName || b.guest.name, vat_id: o.idNo || b.guest.idNo || undefined, lang: o.lang || 'he', currency_code: o.currency || 'ILS', vat_type: vatExempt ? 'exempt' : 'included', description: o.description || undefined,
          items: [{ description: o.description || (b.kind === 'stay' ? `לינה ${dm(b.from)}–${dm(b.to)}` : `הזמנה ${dm(b.from)}`), unitprice_incvat: amount, quantity: 1 }],
          [method === 'אשראי' ? 'cc' : method === 'צ׳ק' ? 'cheques' : method === 'העברה בנקאית' ? 'banktransfer' : 'cash']: { sum: amount } };
        if (doctype === 'invoice') delete body[method === 'אשראי' ? 'cc' : 'cash'];
        const num = 30000 + Math.floor(Math.random() * 999);
        return call('iCount', 'POST', 'https://api.icount.co.il/api/v3.php/doc/create', body,
          { status: true, reason: '', doctype, docnum: num, doc_url: `https://app.icount.co.il/doc/${rid('', 12).toLowerCase()}` });
      },
      createPayPage(b, amount) {
        const body = { cid: '***', user: '***', pass: '***', sum: amount, currency_code: 'ILS', client_name: b.guest.name, description: 'תשלום להזמנה', ipn_url: `${base}/api/pay/callback/icount` };
        return call('iCount', 'POST', 'https://api.icount.co.il/api/v3.php/paypage/generate_sale', body,
          { status: true, reason: '', sale_url: `https://app.icount.co.il/m/${rid('', 10).toLowerCase()}`, sale_uniqid: rid('', 16).toLowerCase() });
      },
    };

    /* shavit-bot over 360dialog (WhatsApp Cloud API message shape) */
    const whatsapp = {
      send(phone, text, template) {
        const to = String(phone || '').replace(/\D/g, '').replace(/^0/, '972');
        const body = { messaging_product: 'whatsapp', recipient_type: 'individual', to, type: 'text', text: { body: text }, _template: template };
        return call('shavit-bot (360dialog)', 'POST', 'https://waba-v2.360dialog.io/messages', body,
          { messaging_product: 'whatsapp', contacts: [{ input: to, wa_id: to }], messages: [{ id: 'wamid.' + rid('', 28) }] });
      },
    };

    /* SMS (sample shape of an Israeli SMS gateway such as 019 / InforU; provider not chosen yet) */
    const sms = {
      send(phone, text, template) {
        const to = String(phone || '').replace(/\D/g, '');
        const body = { source: 'ShavitZim', destinations: [to], message: text, _template: template };
        return call('SMS', 'POST', 'https://sms.example/api/send (ספק עוד לא נבחר)', body, { status: 0, message: 'SMS will be sent', shipment_id: rid('', 10) });
      },
    };
    /* Email (sample shape of a transactional email API; provider not chosen yet) */
    const email = {
      send(to, subject, text, template) {
        const body = { from: 'צימרים שביט <bookings@shavit.example>', to: [to], subject, text, _template: template };
        return call('Email', 'POST', 'https://mail.example/v1/send (ספק עוד לא נבחר)', body, { id: rid('msg_', 12), status: 'queued' });
      },
    };

    return { mode: 'mock', beds24, zcredit, icount, whatsapp, sms, email };
  }

  /* Sample data for trying the channel flow (never sent anywhere). */
  // A made-up Booking.com booking in Beds24's shape, for trying the flow.
  function sampleChannelBooking(st, kind, today) {
    const Core = root.ShavitCore, D = Core.dates, C = Core.make(() => st);
    if (kind === 'cancel' || kind === 'modify') {
      const b = st.bookings.filter(x => x.source === 'booking' && x.status === 'confirmed' && x.from > today && x.unit).sort((a, c) => a.from.localeCompare(c.from))[0];
      if (!b) throw new Error('אין הזמנה עתידית מבוקינג לשנות');
      const [first, ...rest] = (b.guest.name || 'Guest').split(' ');
      const to = kind === 'modify' ? D.add(b.to, 1) : b.to;
      return { id: b.beds24Id ? +b.beds24Id : 60000000 + Math.floor(Math.random() * 1e6), apiReference: String(b.extRef || '').replace(/^BDC-/, '') || undefined, roomId: Core.beds24.roomId(b.unit, st.settings), status: kind === 'cancel' ? 'cancelled' : 'confirmed', arrival: b.from, departure: to, numAdult: b.adults, numChild: b.children, firstName: first, lastName: rest.join(' '), phone: b.guest.phone, email: b.guest.email };
    }
    // new: the first free 2-night slot in the next 3 weeks (or a taken one, to show overbooking)
    const names = [['Lena', 'Hoffmann'], ['James', 'Carter'], ['Noa', 'Shalev'], ['Marco', 'Rossi']];
    const [firstName, lastName] = names[Math.floor(Math.random() * names.length)];
    let slot = null;
    for (let i = 1; i < 21 && !slot; i++) for (const u of Core.UNITS) { const f = D.add(today, i); if (!C.conflicts(u.id, f, D.add(f, 2)).length) { slot = { u: u.id, f }; break; } }
    if (kind === 'overbook' || !slot) { const b = st.bookings.find(x => x.kind === 'stay' && x.unit && x.status === 'confirmed' && x.from > today); slot = { u: b.unit, f: b.from }; }
    const id = 60000000 + Math.floor(Math.random() * 1e6);
    return { id, apiReference: String(4500000 + Math.floor(Math.random() * 99999)), roomId: Core.beds24.roomId(slot.u, st.settings), status: 'confirmed', arrival: slot.f, departure: D.add(slot.f, 2), numAdult: 2, numChild: 0, firstName, lastName, phone: '+49 151 0000' + String(id).slice(-4), email: '', price: C.totals({ kind: 'stay', source: 'booking', unit: slot.u, from: slot.f, to: D.add(slot.f, 2), adults: 2, children: 0, addons: [], payments: [] }).lodging, referer: 'Booking.com' };
  }

  root.ShavitProviders = { make, sampleChannelBooking };
})(typeof globalThis !== 'undefined' ? globalThis : this);
