/* Mock integrations for the screens. The request/response shapes live in
   providers.js (shared with the server). NOTHING here talks to a real service.
   - Browser-only mode (the preview): the call runs here and is logged locally.
   - Server mode (wrangler / D1): the call goes to our own server, which runs
     the same mock and logs it in the database. Beds24 calendar/booking pushes
     are done by the server itself after each save, so the screens skip them. */
const Mock = (() => {
  const P = ShavitProviders.make({
    now: U.now,
    settings: () => Store.state.settings,
    log: e => { const S = Store.state; S.apiLog.unshift(e); S.apiLog.length = Math.min(S.apiLog.length, 120); Store.saveLocal(); },
  });
  // Real data (server, demo mode off): a simulated charge, invoice or message must never look real.
  // Such an action stops here with a clear message, before anything is written on the booking.
  const off = () => Store.remote && !Store.demo;
  const NAMES = { zcredit: 'חיוב באשראי', icount: 'iCount (חשבוניות)', whatsapp: 'שליחה אוטומטית בוואטסאפ', sms: 'SMS', email: 'שליחת מייל' };
  const notYet = svc => Object.assign(new Error(`${NAMES[svc] || svc} עוד לא מחובר באמת. הפעולה לא בוצעה ושום דבר לא נרשם.`), { notConnected: true });
  const delay = () => new Promise(r => setTimeout(r, 250 + Math.random() * 350));
  const out = {};
  for (const svc of ['beds24', 'zcredit', 'icount', 'whatsapp', 'sms', 'email']) {
    out[svc] = {};
    for (const fn of Object.keys(P[svc])) {
      out[svc][fn] = async (...args) => {
        if (Store.remote) {
          if (svc === 'beds24') return { skipped: 'השרת מעדכן את Beds24 בעצמו אחרי כל שמירה' };
          if (off()) throw notYet(svc);
          return Store.api('POST', `/api/mock/${svc}/${fn}`, { args });
        }
        await delay();
        return P[svc][fn](...args);
      };
    }
  }
  // Documents: one series for the whole system. Every document, from any screen, goes through the
  // iCount MOCK layer (DEMO-1001, DEMO-1002, ...) and can be opened as a demo document.
  out.icount.createDoc = async (b, amount, method, o = {}) => {
    if (off()) throw notYet('icount');
    await delay();
    const r = IcountUI.IC.issueDoc(b, amount, method, o);
    if (!r.status) throw new Error(r.reason);
    return r;
  };
  // Every calendar change sent to the channel manager is also prepared for WuBook (mock: logged in "לוג וובוק" only).
  const pc = out.beds24.pushCalendar;
  out.beds24.pushCalendar = async changes => {
    try { if (window.WubookUI && changes && changes.length) WubookUI.pushOut([...new Set(changes.map(c => c.date))].sort()); } catch (e) { /* the log is best-effort */ }
    return pc(changes);
  };
  Object.defineProperty(out, 'off', { get: off });
  return out;
})();
