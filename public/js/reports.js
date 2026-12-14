/* Reports: revenue and occupancy by month, unit and source. Lodging revenue is
   spread evenly over the nights of each booking; add-ons count in the month of
   arrival. Cancelled bookings and blocks are left out. */
const Reports = (() => {
  let root, month = U.today().slice(0, 7);
  const SRC = Store.SOURCES;
  const COMMISSION = 0.15; // estimated Booking.com commission, for the "net" column only

  const monthDays = m => { const [y, mo] = m.split('-').map(Number); return new Date(y, mo, 0).getDate(); };
  const addMonth = (m, n) => { const [y, mo] = m.split('-').map(Number); const d = new Date(y, mo - 1 + n, 1); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`; };
  const MONTHS = ['ינואר', 'פברואר', 'מרץ', 'אפריל', 'מאי', 'יוני', 'יולי', 'אוגוסט', 'ספטמבר', 'אוקטובר', 'נובמבר', 'דצמבר'];
  const mLabel = m => `${MONTHS[+m.slice(5) - 1]} ${m.slice(0, 4)}`;
  const mShort = m => `${MONTHS[+m.slice(5) - 1]} ${m.slice(2, 4)}`;
  const pct = (a, b) => b ? Math.round(a / b * 100) : 0;

  function calc(m) {
    const first = `${m}-01`, n = monthDays(m), last = U.add(first, n - 1);
    const units = Object.fromEntries(Store.UNITS.map(u => [u.id, { nights: 0, rev: 0 }]));
    const srcs = Object.fromEntries(Object.keys(SRC).map(k => [k, { bookings: 0, nights: 0, rev: 0, addons: 0 }]));
    let nights = 0, lodging = 0, addons = 0, bookings = 0, cancelled = 0, guests = 0;
    for (const b of Store.state.bookings) {
      if (b.kind === 'block') continue;
      if (b.status === 'cancelled') { if (b.from >= first && b.from <= last) cancelled++; continue; }
      const t = Store.totals(b);
      // What the guest really pays: after the booking discount, and without VAT for a VAT-exempt tourist.
      const f = t.sub > 0 ? t.total / t.sub : 1, addonRev = t.addonSum * f;
      if (b.from >= first && b.from <= last) {
        bookings++; addons += addonRev; srcs[b.source].addons += addonRev;
        if (b.kind === 'stay') { srcs[b.source].bookings++; guests += (+b.adults || 0) + (+b.children || 0); }
      }
      if (b.kind !== 'stay' || !b.unit) continue;
      const len = U.diff(b.from, b.to), per = len ? t.lodging * f / len : 0;
      for (let i = 0; i < len; i++) {
        const d = U.add(b.from, i);
        if (d < first || d > last) continue;
        nights++; lodging += per;
        units[b.unit].nights++; units[b.unit].rev += per;
        srcs[b.source].nights++; srcs[b.source].rev += per;
      }
    }
    const cap = Store.UNITS.length * n;
    return { m, n, cap, nights, lodging, addons, total: lodging + addons, bookings, cancelled, guests, units, srcs,
      occ: pct(nights, cap), adr: nights ? lodging / nights : 0, revpar: lodging / cap };
  }

  const bar = (v, max, cls = '') => `<div class="hbar ${cls}"><i style="width:${max ? Math.max(0, Math.min(100, v / max * 100)) : 0}%"></i></div>`;

  function render() {
    const r = calc(month), prev = calc(addMonth(month, -1)), t = U.today().slice(0, 7);
    const delta = (a, b, money) => { if (!b) return ''; const d = Math.round((a - b) / b * 100); return `<small class="${d >= 0 ? 'up' : 'down'}">${d >= 0 ? '▲' : '▼'} ${Math.abs(d)}% מ${MONTHS[+prev.m.slice(5) - 1]}</small>`; };
    const trend = Array.from({ length: 8 }, (_, i) => calc(addMonth(t, i - 6)));
    const maxRev = Math.max(...trend.map(x => x.total), 1);
    const maxUnit = Math.max(...Object.values(r.units).map(u => u.rev), 1);
    root.innerHTML = `
      <div class="ph"><h1>דוחות</h1><p>הכנסות ותפוסה. כל המספרים מחושבים מהזמנות הדוגמה.</p></div>
      <div class="toolbar">
        <div class="nav">
          <button data-m="-1">חודש קודם</button>
          <label class="range"><span>${mLabel(month)}</span><input type="month" id="r-month" value="${month}" aria-label="חודש"></label>
          <button data-m="1">חודש הבא</button>
          <button data-m="0">החודש</button>
        </div>
        ${month >= t ? `<span class="hint">${month === t ? 'החודש עוד לא נגמר: כולל הזמנות עתידיות שכבר נקבעו' : 'חודש עתידי: רק הזמנות שכבר נקבעו'}</span>` : ''}
      </div>
      <div class="kpis">
        <div class="kpi main"><span>הכנסות כולל מע״מ</span><b>${U.money(r.total)}</b>${delta(r.total, prev.total)}<small>לינה ${U.money(r.lodging)} · תוספות ${U.money(r.addons)}</small></div>
        <div class="kpi"><span>תפוסה</span><b>${r.occ}%</b>${delta(r.occ, prev.occ)}<small>${r.nights} מתוך ${r.cap} לילות</small></div>
        <div class="kpi"><span>מחיר ממוצע ללילה</span><b>${U.money(r.adr)}</b>${delta(r.adr, prev.adr)}<small>הכנסה מלינה חלקי לילות שנמכרו</small></div>
        <div class="kpi"><span>הכנסה ליחידה זמינה</span><b>${U.money(r.revpar)}</b><small>לכל יחידה בכל לילה בחודש</small></div>
        <div class="kpi"><span>הזמנות שנכנסות בחודש</span><b>${r.bookings}</b><small>${r.guests} אורחים${r.cancelled ? ` · ${r.cancelled} ביטולים` : ''}</small></div>
      </div>

      <section class="card"><h2>לפי חודש</h2>
        <div class="trend">${trend.map(x => `<button class="tcol${x.m === month ? ' on' : ''}${x.m > t ? ' fut' : ''}" data-pick="${x.m}" aria-label="${mLabel(x.m)}: ${U.money(x.total)}, תפוסה ${x.occ}%">
          <span class="tv">${U.money(x.total / 1000)}K</span><span class="tb"><i style="height:${x.total / maxRev * 100}%"></i></span>
          <span class="to">${x.occ}%</span><span class="tl">${mShort(x.m)}</span></button>`).join('')}</div>
        <p class="muted">גובה העמודה: הכנסות. מתחת: אחוז תפוסה. עמודות בהירות הן חודשים עתידיים עם ההזמנות שכבר נקבעו. לחיצה על חודש מציגה אותו.</p>
      </section>

      <div class="two">
        <section class="card"><h2>לפי יחידה · ${mLabel(month)}</h2>
          <table class="rtab stack"><thead><tr><th>יחידה</th><th>לילות</th><th>תפוסה</th><th>הכנסה מלינה</th><th>ממוצע ללילה</th></tr></thead><tbody>
          ${Store.UNITS.map(u => { const x = r.units[u.id]; return `<tr><td><b>${U.esc(u.name)}</b> <small>${U.esc(u.type)}</small></td><td>${x.nights}</td>
            <td><div class="occ">${bar(x.nights, r.n)}<span>${pct(x.nights, r.n)}%</span></div></td><td>${U.money(x.rev)}${bar(x.rev, maxUnit, 'thin')}</td><td>${x.nights ? U.money(x.rev / x.nights) : '—'}</td></tr>`; }).join('')}
          </tbody><tfoot><tr><td>סה״כ</td><td>${r.nights}</td><td>${r.occ}%</td><td>${U.money(r.lodging)}</td><td>${U.money(r.adr)}</td></tr></tfoot></table>
        </section>

        <section class="card"><h2>לפי מקור · ${mLabel(month)}</h2>
          <table class="rtab stack"><thead><tr><th>מקור</th><th>הזמנות</th><th>לילות</th><th>הכנסה</th><th>חלק</th><th>ממוצע ללילה</th></tr></thead><tbody>
          ${Object.entries(r.srcs).map(([k, x]) => { const rev = x.rev + x.addons; return `<tr><td><i class="src s-${k}">${SRC[k].icon}</i> ${SRC[k].label}</td><td>${x.bookings}</td><td>${x.nights}</td>
            <td>${U.money(rev)}${k === 'booking' && rev ? `<small class="net">אחרי עמלה משוערת ${COMMISSION * 100}%: ${U.money(rev * (1 - COMMISSION))}</small>` : ''}</td>
            <td><div class="occ">${bar(rev, r.total, 's-' + k)}<span>${pct(rev, r.total)}%</span></div></td><td>${x.nights ? U.money(x.rev / x.nights) : '—'}</td></tr>`; }).join('')}
          </tbody></table>
          <p class="muted">עמלת בוקינג של ${COMMISSION * 100}% היא הערכה לדוגמה. בשלב מנהל הערוצים נשתמש בעמלה האמיתית מכל הזמנה.</p>
        </section>
      </div>`;
  }

  function mount(el) {
    root = el;
    el.addEventListener('click', e => {
      const b = e.target.closest('button'); if (!b) return;
      if (b.dataset.m) { month = b.dataset.m === '0' ? U.today().slice(0, 7) : addMonth(month, +b.dataset.m); render(); }
      if (b.dataset.pick) { month = b.dataset.pick; render(); }
    });
    el.addEventListener('change', e => { if (e.target.id === 'r-month' && e.target.value) { month = e.target.value; render(); } });
  }

  return { mount, render: el => { if (el) root = el; render(); } };
})();
