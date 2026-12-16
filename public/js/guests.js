/* Guests: list, and a guest card with booking history, notes, VIP and blacklist. */
const Guests = (() => {
  let root, q = '', filter = 'all', shown = 50;
  const SRC = Store.SOURCES;

  function stats(g) {
    const bs = Store.guestBookings(g.id);
    const done = bs.filter(b => b.status !== 'cancelled' && b.kind === 'stay');
    const t = U.today();
    return {
      bs, stays: done.filter(b => b.from < t).length, upcoming: done.filter(b => b.from >= t).length,
      cancelled: bs.filter(b => b.status === 'cancelled').length,
      nights: done.reduce((s, b) => s + U.diff(b.from, b.to), 0),
      spent: bs.filter(b => b.status !== 'cancelled').reduce((s, b) => s + Store.totals(b).total, 0),
      paid: bs.reduce((s, b) => s + Store.totals(b).paid, 0),
      last: done.filter(b => b.from < t)[0],
    };
  }
  const flags = g => `${g.blacklist ? '<span class="flag bl">רשימה שחורה</span>' : ''}${g.vip ? '<span class="flag vip">VIP</span>' : ''}`;

  // With thousands of guests, working out every guest's history on each typed letter is slow on a
  // phone. While typing, the list made when the screen was drawn is reused and only filtered.
  let all = null;
  function found() {
    const S = Store.state;
    if (!all) all = S.guests.map(g => ({ g, s: stats(g) }));
    const term = q.trim().toLowerCase(), digits = q.replace(/\D/g, '');
    return all.filter(({ g, s }) =>
      (!term || g.name.toLowerCase().includes(term) || (digits.length > 2 && String(g.phone).replace(/\D/g, '').includes(digits))) &&
      (filter === 'all' || (filter === 'ret' && s.stays + s.upcoming > 1) || (filter === 'bl' && g.blacklist) || (filter === 'vip' && g.vip)))
      .sort((a, b) => (b.s.last ? b.s.last.from : '').localeCompare(a.s.last ? a.s.last.from : '') || a.g.name.localeCompare(b.g.name));
  }
  const bodyHtml = rows => rows.slice(0, shown).map(({ g, s }) => `<tr data-g="${g.id}" class="${g.blacklist ? 'blrow' : ''}">
          <td><a href="#guest-${g.id}"><b>${U.esc(g.name)}</b></a></td><td><span dir="ltr">${U.esc(g.phone)}</span></td>
          <td>${s.stays}${s.upcoming ? ` <small>(+${s.upcoming} עתידית)</small>` : ''}</td><td>${s.nights}</td><td>${U.money(s.paid)}</td>
          <td>${s.last ? U.dmy(s.last.from) : '—'}</td><td>${flags(g)}</td></tr>`).join('') || '<tr><td colspan="7" class="muted">לא נמצאו אורחים</td></tr>';
  const moreHtml = rows => rows.length > shown ? `<p class="more"><span class="muted">מוצגים ${shown} מתוך ${rows.length} אורחים.</span> <button data-more="1">הצגת עוד 50</button></p>` : `<p class="muted more">${rows.length} אורחים</p>`;
  // Typing in the search box: only the rows change, the box itself (and the phone keyboard) stays.
  function refill(el) {
    const rows = found(), tb = el.querySelector('#g-body'), more = el.querySelector('#g-more');
    if (!tb || !more) return list(el, true);
    tb.innerHTML = bodyHtml(rows); more.innerHTML = moreHtml(rows);
  }

  function list(el, keep) {
    root = el;
    if (!keep) all = null;
    const rows = found();
    el.innerHTML = `
      <div class="ph"><h1>אורחים</h1><p>כרטיס לכל אורח לפי מספר הטלפון: הזמנות קודמות, הערות ורשימה שחורה.${Mock.off ? '' : ' כל האורחים לדוגמה.'}</p></div>
      <div class="toolbar">
        <label class="search"><span class="sr">חיפוש</span><input type="search" id="g-q" value="${U.esc(q)}" placeholder="חיפוש לפי שם או טלפון"></label>
        <div class="seg" role="group" aria-label="סינון">
          ${[['all', 'כולם'], ['ret', 'חוזרים'], ['vip', 'VIP'], ['bl', 'רשימה שחורה']].map(([k, l]) => `<button data-f="${k}" class="${filter === k ? 'on' : ''}">${l}</button>`).join('')}
        </div>
      </div>
      <div class="card flush"><table class="gtab stack">
        <thead><tr><th>שם</th><th>טלפון</th><th>שהיות</th><th>לילות</th><th>סה״כ שילם</th><th>ביקור אחרון</th><th></th></tr></thead>
        <tbody id="g-body">${bodyHtml(rows)}</tbody>
      </table></div>
      <div id="g-more">${moreHtml(rows)}</div>`;
  }

  function card(el, id) {
    root = el;
    const g = Store.guest(id);
    if (!g) { el.innerHTML = '<p class="empty">האורח לא נמצא. <a href="#guests">לרשימת האורחים</a></p>'; return; }
    const s = stats(g), t = U.today();
    el.innerHTML = `
      <div class="ph"><a href="#guests" class="back">→ לכל האורחים</a><h1>${U.esc(g.name)} ${flags(g)}</h1>
        <p>${s.stays === 1 ? 'שהייה קודמת אחת' : s.stays + ' שהיות קודמות'} · ${s.nights} לילות · ${U.money(s.spent)} סה״כ${s.cancelled ? ` · ${s.cancelled} ביטולים` : ''}</p></div>
      ${g.blacklist ? `<p class="msg err big">האורח ברשימה השחורה${g.blReason ? ': ' + U.esc(g.blReason) : ''}</p>` : ''}
      <div class="bk">
        <div class="bkmain">
          <section class="card"><h2>פרטים</h2>
            <div class="fgrid">
              <label>שם<input data-gk="name" value="${U.esc(g.name)}"></label>
              <label>טלפון<input data-gk="phone" type="tel" dir="ltr" value="${U.esc(g.phone)}"></label>
              <label>אימייל<input data-gk="email" type="email" dir="ltr" value="${U.esc(g.email)}"></label>
              <label>ת״ז<input data-gk="idNo" inputmode="numeric" value="${U.esc(g.idNo)}"></label>
            </div>
            <label class="full">הערות על האורח (רואים אותן בכל הזמנה שלו)<textarea data-gk="notes" rows="3" placeholder="העדפות, אלרגיות, ימי הולדת…">${U.esc(g.notes)}</textarea></label>
            <div class="checks">
              <label><input type="checkbox" data-gk="vip" ${g.vip ? 'checked' : ''}> אורח VIP</label>
              <label><input type="checkbox" data-gk="blacklist" ${g.blacklist ? 'checked' : ''}> ברשימה השחורה</label>
            </div>
            ${g.blacklist ? `<label class="full">סיבה<input data-gk="blReason" value="${U.esc(g.blReason)}" placeholder="למה האורח ברשימה השחורה"></label>` : ''}
            <div class="btns"><button class="save" data-gsave="1">שמירה</button><button class="out" data-gnew="1">הזמנה חדשה לאורח</button></div>
          </section>
          <section class="card"><h2>הזמנות</h2>
            <table class="gtab stack"><thead><tr><th>תאריכים</th><th>יחידה</th><th>מקור</th><th>סטטוס</th><th>סכום</th><th>הערות</th></tr></thead><tbody>
            ${s.bs.map(b => `<tr class="${b.status === 'cancelled' ? 'cxl' : ''}"><td><a href="#booking-${b.id}">${U.dm(b.from)}–${U.dmy(b.to)}</a>${b.from >= t ? ' <small>(עתידית)</small>' : ''}</td>
              <td>${b.kind === 'meal' ? 'ארוחות' : b.unit ? 'יחידה ' + b.unit : 'חניה'}</td><td>${SRC[ShavitCore.sourceOf(b)].label}</td>
              <td>${b.status === 'cancelled' ? 'בוטלה' : b.status === 'pending' ? 'ממתינה' : 'מאושרת'}</td><td>${U.money(Store.totals(b).total)}</td><td>${U.esc(b.notes)}</td></tr>`).join('') || '<tr><td colspan="6" class="muted">אין הזמנות</td></tr>'}
            </tbody></table>
          </section>
        </div>
        <aside class="bkside"><div class="card">
          <h2>בקצרה</h2>
          <dl class="sum">
            <dt>שהיות</dt><dd>${s.stays}</dd><dt>עתידיות</dt><dd>${s.upcoming}</dd><dt>לילות</dt><dd>${s.nights}</dd>
            <dt>ממוצע ללילה</dt><dd>${s.nights ? U.money(s.bs.filter(b => b.status !== 'cancelled' && b.kind === 'stay').reduce((a, b) => a + Store.totals(b).lodging, 0) / s.nights) : '—'}</dd>
            <dt class="tot">סה״כ</dt><dd class="tot">${U.money(s.spent)}</dd>
          </dl>
          ${s.bs.length ? `<p class="muted">ביחידות: ${[...new Set(s.bs.filter(b => b.unit).map(b => b.unit))].sort().join(', ')}</p>` : ''}
        </div></aside>
      </div>`;
    el.dataset.gid = id;
  }

  function mount(el) {
    root = el;
    let wait = 0;
    el.addEventListener('input', e => { if (e.target.id === 'g-q') { q = e.target.value; shown = 50; clearTimeout(wait); wait = setTimeout(() => refill(el), 150); } });
    el.addEventListener('change', e => {
      if (e.target.dataset.gk === 'blacklist') { const g = Store.guest(el.dataset.gid); g.blacklist = e.target.checked; readCard(g); card(el, g.id); }
    });
    el.addEventListener('click', e => {
      const b = e.target.closest('button');
      if (b && b.dataset.f) { filter = b.dataset.f; shown = 50; list(el); return; }
      if (b && b.dataset.more) { shown += 50; list(el); return; }
      if (b && b.dataset.gsave) { const g = Store.guest(el.dataset.gid); readCard(g); if (!g.name.trim()) return U.toast('צריך שם', 'err'); Store.save(); card(el, g.id); U.toast('כרטיס האורח נשמר', 'ok'); return; }
      if (b && b.dataset.gnew) { const g = Store.guest(el.dataset.gid); readCard(g); Store.save(); App.newBooking({ guestId: g.id, guest: { name: g.name, phone: g.phone, email: g.email, idNo: g.idNo } }); return; }
      const tr = e.target.closest('tr[data-g]');
      if (tr && !e.target.closest('a')) App.go('guest-' + tr.dataset.g);
    });
  }
  function readCard(g) {
    root.querySelectorAll('[data-gk]').forEach(i => { g[i.dataset.gk] = i.type === 'checkbox' ? i.checked : i.value; });
  }

  return { mount, list, card, stats };
})();
