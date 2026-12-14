/* Mock integration layer. NOTHING here talks to a real service.
   Each mock returns a sample response shaped like the real API, and every
   call is written to the "חיבורים מדומים" log so the shapes can be reviewed.
   In later stages each function is replaced by a call to our own Worker
   (/api/...), which will hold the real keys. Response shapes follow the
   providers' public docs as we understand them and must be re-checked
   against the live docs before any real connection is made. */
const Mock = (() => {
  const rid = (p, n = 8) => p + Math.random().toString(36).slice(2, 2 + n).toUpperCase();
  const delay = () => new Promise(r => setTimeout(r, 250 + Math.random() * 350));

  async function call(service, method, url, request, response) {
    await delay();
    const S = Store.state;
    S.apiLog.unshift({ at: U.now(), service, method, url, request, response });
    S.apiLog.length = Math.min(S.apiLog.length, 120);
    Store.save();
    return response;
  }

  /* Beds24 API v2 (channel manager -> Booking.com) */
  const beds24 = {
    pushCalendar(changes) {
      // changes: [{unit, date, price, numAvail, minStay, closedArrival, closedDeparture}]
      const byRoom = {};
      for (const c of changes) (byRoom[c.unit] ||= []).push(c);
      const body = Object.entries(byRoom).map(([unit, list]) => ({
        roomId: 500000 + +unit,
        calendar: list.map(c => {
          const e = { from: c.date, to: c.date };
          if (c.price != null) e.price1 = c.price;
          if (c.numAvail != null) e.numAvail = c.numAvail;
          if (c.minStay != null) e.minStay = c.minStay;
          if (c.closedArrival != null) e.closedArrival = c.closedArrival;
          if (c.closedDeparture != null) e.closedDeparture = c.closedDeparture;
          return e;
        }),
      }));
      return call('Beds24', 'POST', 'https://api.beds24.com/v2/inventory/rooms/calendar', body,
        body.map(r => ({ success: true, modified: { roomId: r.roomId, calendar: r.calendar.length } })));
    },
    updateBooking(b) {
      const body = [{ id: b.extRef ? +b.extRef.replace(/\D/g, '') : undefined, roomId: b.unit ? 500000 + +b.unit : null, arrival: b.from, departure: b.to, numAdult: +b.adults, numChild: +b.children, status: b.status === 'cancelled' ? 'cancelled' : 'confirmed' }];
      return call('Beds24', 'POST', 'https://api.beds24.com/v2/bookings', body,
        [{ success: true, new: !b.extRef, modified: { id: body[0].id || 70000000 + Math.floor(Math.random() * 1e6) } }]);
    },
  };

  /* Z-Credit WebCheckout (payment page) */
  const zcredit = {
    createSession(b, amount, kind) {
      const body = { Key: '***', Local: 'He', UniqueId: `${b.id}-${kind}`, SuccessUrl: 'https://shavit.example/pay/ok', CancelUrl: 'https://shavit.example/pay/cancel', CallbackUrl: 'https://shavit.example/api/pay/callback', PaymentType: kind === 'guarantee' ? 'authorize' : 'regular', CreateInvoice: false, Customer: { Name: b.guest.name, PhoneNumber: b.guest.phone }, CartItems: [{ Amount: amount, Currency: 'ILS', Name: kind === 'guarantee' ? 'ביטחון J5' : 'מקדמה להזמנה', Quantity: 1 }] };
      const sid = rid('', 24).toLowerCase();
      return call('Z-Credit', 'POST', 'https://pci.zcredit.co.il/webcheckout/api/WebCheckout/CreateSession', body,
        { HasError: false, ReturnCode: 0, ReturnMessage: 'Success', Data: { SessionId: sid, SessionUrl: `https://pci.zcredit.co.il/webcheckout/he/${sid}` } });
    },
    callback(b, amount, j5) {
      const res = { SessionId: rid('', 24).toLowerCase(), ReferenceNumber: rid('', 9), Total: amount, CardNum: '4580', ExpDate_MMYY: '0929', Token: j5 ? rid('tok_', 16) : undefined, ApprovalNumber: String(Math.floor(1e6 + Math.random() * 9e6)), IsJ5: !!j5, UniqueID: b.id };
      return call('Z-Credit', 'CALLBACK', 'https://shavit.example/api/pay/callback (סימולציה)', null, res);
    },
  };

  /* iCount API v3 (tax invoice / receipt) */
  const icount = {
    createDoc(b, amount, method) {
      const body = { cid: '***', user: '***', pass: '***', doctype: 'invrec', client_name: b.guest.name, lang: 'he', currency_code: 'ILS', vat_type: 'included', items: [{ description: `לינה ${U.dm(b.from)}–${U.dm(b.to)}`, unitprice_incvat: amount, quantity: 1 }], [method === 'אשראי' ? 'cc' : 'cash']: { sum: amount } };
      const num = 30000 + Math.floor(Math.random() * 999);
      return call('iCount', 'POST', 'https://api.icount.co.il/api/v3.php/doc/create', body,
        { status: true, reason: '', doctype: 'invrec', docnum: num, doc_url: `https://app.icount.co.il/doc/${rid('', 12).toLowerCase()}` });
    },
    // iCount terminal payment page (alternative to Z-Credit)
    createPayPage(b, amount) {
      const body = { cid: '***', user: '***', pass: '***', sum: amount, currency_code: 'ILS', client_name: b.guest.name, description: 'מקדמה להזמנה' };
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

  return { beds24, zcredit, icount, whatsapp };
})();
