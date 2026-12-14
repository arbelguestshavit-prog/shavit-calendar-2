/* App shell: hash routing (#prices, #board, #booking-<id>, #mocks), dialogs, mock-call log. */
const App = (() => {
  const views = {};
  let preset = null;

  function dialog(title, body, buttons = []) {
    const dl = document.createElement('dialog');
    dl.className = 'dlg';
    dl.innerHTML = `<form method="dialog"><header><h2>${U.esc(title)}</h2><button class="x" value="x" aria-label="סגירה">×</button></header>
      <div class="dbody">${body}</div>
      <footer>${buttons.map((b, i) => `<button type="button" class="${b.cls || ''}" data-i="${i}">${U.esc(b.label)}</button>`).join('')}<button value="x" class="ghost">סגירה</button></footer></form>`;
    document.body.appendChild(dl);
    dl.addEventListener('click', async e => {
      const b = e.target.closest('[data-i]');
      if (b) { const ok = await buttons[+b.dataset.i].fn(); if (ok) dl.close(); }
    });
    dl.addEventListener('close', () => dl.remove());
    dl.showModal();
    return dl;
  }

  function mocksView(el) {
    const L = Store.state.apiLog;
    el.innerHTML = `<div class="ph"><h1>חיבורים מדומים</h1>
      <p>כל קריאה ל-Beds24, Z-Credit, iCount ו-shavit-bot נרשמת כאן עם הבקשה והתשובה לדוגמה. שום קריאה לא יוצאת החוצה.</p></div>
      <div class="toolbar"><button class="ghost" data-act="clear">ניקוי היומן</button><button class="danger" data-act="reset">איפוס כל נתוני הדוגמה</button></div>
      ${L.length ? `<ul class="apilog">${L.map(c => `<li><details><summary><span class="svc">${U.esc(c.service)}</span><b dir="ltr">${U.esc(c.method)} ${U.esc(c.url.replace(/^https:\/\//, ''))}</b><small>${U.esc(c.at)}</small></summary>
        <div class="io"><div><h3>בקשה</h3><pre dir="ltr">${U.esc(JSON.stringify(c.request, null, 2))}</pre></div><div><h3>תשובה מדומה</h3><pre dir="ltr">${U.esc(JSON.stringify(c.response, null, 2))}</pre></div></div></details></li>`).join('')}</ul>`
        : '<p class="empty">עוד אין קריאות. נסו לשמור שינוי מחיר, לגרור הזמנה מבוקינג או לשלוח לינק תשלום.</p>'}`;
  }

  function route() {
    const h = (location.hash || '#board').slice(1);
    const [name, ...rest] = h.split('-');
    const id = rest.join('-');
    const key = ['prices', 'board', 'booking', 'mocks', 'guests', 'reports'].includes(name) ? name : name === 'guest' ? 'guests' : 'board';
    document.querySelectorAll('main > section').forEach(s => { s.hidden = s.id !== 'v-' + key; });
    document.querySelectorAll('.tabs a').forEach(a => a.classList.toggle('on', a.getAttribute('href') === '#' + key || (key === 'booking' && a.getAttribute('href') === '#booking-new' && id === 'new')));
    const el = document.getElementById('v-' + key);
    if (key === 'prices') { if (!views.prices) { Prices.mount(el); views.prices = 1; } else Prices.render(); }
    if (key === 'board') { if (!views.board) { Board.mount(el); views.board = 1; } else Board.render(); }
    if (key === 'booking') { if (!views.booking) { Booking.mount(el); views.booking = 1; } Booking.open(id || 'new', preset); preset = null; }
    if (key === 'mocks') mocksView(el);
    if (key === 'guests') { if (!views.guests) { Guests.mount(el); views.guests = 1; } name === 'guest' ? Guests.card(el, id) : Guests.list(el); }
    if (key === 'reports') { if (!views.reports) { Reports.mount(el); views.reports = 1; } Reports.render(el); }
    document.getElementById('mockcount').textContent = Store.state.apiLog.length || '';
    window.scrollTo(0, 0);
  }

  function go(h) { if (location.hash === '#' + h) route(); else location.hash = h; }
  function newBooking(o) { preset = o; go('booking-new'); if (location.hash === '#booking-new') { /* handled by route */ } }

  {
    window.addEventListener('hashchange', route);
    // Label table cells with their column name, for the stacked phone layout.
    new MutationObserver(() => { for (const c of document.querySelectorAll('.stack td:not([data-l])')) { let i = 0, p = c; while ((p = p.previousElementSibling)) i += p.colSpan; c.dataset.l = c.closest('table').rows[0].cells[i]?.textContent || ''; } }).observe(document.body, { childList: true, subtree: true });
    document.addEventListener('click', e => { const i = e.target.closest('.range input'); if (i && i.showPicker) try { i.showPicker(); } catch (err) { /* native picker opens anyway on touch */ } });
    document.getElementById('v-mocks').addEventListener('click', e => {
      const a = e.target.closest('[data-act]'); if (!a) return;
      if (a.dataset.act === 'clear') { Store.state.apiLog = []; Store.save(); route(); }
      if (a.dataset.act === 'reset') dialog('איפוס נתוני הדוגמה', '<p>כל ההזמנות, המחירים וההערות יחזרו לנתוני הדוגמה ההתחלתיים.</p>', [{ label: 'איפוס', cls: 'danger', fn: () => { Store.reset(); location.hash = 'board'; location.reload(); return true; } }]);
    });
    // Keep the mock-call counter fresh.
    setInterval(() => { const n = document.getElementById('mockcount'); if (n) n.textContent = Store.state.apiLog.length || ''; }, 1500);
    route();
  }

  return { dialog, go, newBooking };
})();
