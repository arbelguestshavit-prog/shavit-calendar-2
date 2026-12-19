/* Reports: revenue and occupancy by month, unit and source. Lodging revenue is
   spread evenly over the nights of each booking; add-ons count in the month of
   arrival. Cancelled bookings and blocks are left out. */
const Reports = (() => {
  let root, month = U.today().slice(0, 7);
  const SRC = Store.SOURCES;

  const monthDays = m => { const [y, mo] = m.split('-').map(Number); return new Date(y, mo, 0).getDate(); };
  const addMonth = (m, n) => { const [y, mo] = m.split('-').map(Number); const d = new Date(y, mo - 1 + n, 1); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`; };
  const MONTHS = ['ינואר', 'פברואר', 'מרץ', 'אפריל', 'מאי', 'יוני', 'יולי', 'אוגוסט', 'ספטמבר', 'אוקטובר', 'נובמבר', 'דצמבר'];
  const mLabel = m => `${MONTHS[+m.slice(5) - 1]} ${m.slice(0, 4)}`;
  const mShort = m => `${MONTHS[+m.slice(5) - 1]} ${m.slice(2, 4)}`;
  const pct = (a, b) => b ? Math.round(a / b * 100) : 0;

  function calc(m) {
    const first = `${m}-01`, n = monthDays(m), last = U.add(first, n - 1);
    const units = Object.fromEntries(Store.UNITS.map(u => [u.id, { nights: 0, rev: 0 }]));
    const srcs = Object.fromEntries(Object.keys(SRC).map(k => [k, { bookings: 0, nights: 0, rev: 0, addons: 0, fee: 0, known: 0, est: 0 }]));
    let nights = 0, lodging = 0, addons = 0, bookings = 0, cancelled = 0, guests = 0;
    // Linked units of one order (same groupId) where the whole price sits on some units and others are 0:
    // the order's lodging is shared evenly over all its unit-nights, so one unit doesn't look hugely expensive.
    const live = Store.state.bookings.filter(b => b.kind === 'stay' && b.unit && b.status !== 'cancelled');
    const pool = {};
    for (const b of live) if (b.groupId) { const t = Store.totals(b), f = t.sub > 0 ? t.total / t.sub : 1, p = pool[b.groupId] = pool[b.groupId] || { rev: 0, nights: 0, zero: false }; p.rev += t.lodging * f; p.nights += U.diff(b.from, b.to); if (!(t.lodging > 0)) p.zero = true; }
    const odd = [];
    for (const b of Store.state.bookings) {
      if (b.kind === 'block') continue;
      if (b.status === 'cancelled') { if (b.from >= first && b.from <= last) cancelled++; continue; }
      const t = Store.totals(b);
      // What the guest really pays: after the booking discount, and without VAT for a VAT-exempt tourist.
      const f = t.sub > 0 ? t.total / t.sub : 1, addonRev = t.addonSum * f, src = srcs[ShavitCore.sourceOf(b)];
      if (b.from >= first && b.from <= last) {
        bookings++; addons += addonRev; src.addons += addonRev;
        if (b.kind === 'stay') { src.bookings++; guests += (+b.adults || 0) + (+b.children || 0); }
        // Booking.com commission: the real one when known, otherwise the estimate (counted by arrival month).
        const cm = ShavitCore.commissionOf(b, Store.state.settings, t.total);
        if (cm) { src.fee += cm.fee; cm.known ? src.known++ : src.est++; }
      }
      if (b.kind !== 'stay' || !b.unit) continue;
      const len = U.diff(b.from, b.to), gp = b.groupId && pool[b.groupId], shared = gp && gp.zero && gp.nights;
      const per = shared ? gp.rev / gp.nights : len ? t.lodging * f / len : 0;
      // A price per night more than double the price list (for example a whole group written on one unit): listed under the table.
      if (!shared && len && t.lodgingCalc > 0 && t.lodging > 2 * t.lodgingCalc && b.to > first && b.from <= last) odd.push({ b, per });
      for (let i = 0; i < len; i++) {
        const d = U.add(b.from, i);
        if (d < first || d > last) continue;
        nights++; lodging += per;
        units[b.unit].nights++; units[b.unit].rev += per;
        src.nights++; src.rev += per;
      }
    }
    const cap = Store.UNITS.length * n;
    return { m, n, cap, nights, lodging, addons, total: lodging + addons, bookings, cancelled, guests, units, srcs, odd,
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
      <div class="ph"><h1>דוחות</h1><p>הכנסות ותפוסה.${Mock.off ? '' : ' כל המספרים מחושבים מהזמנות הדוגמה.'}</p></div>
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
          <p class="muted">הזמנה של כמה יחידות יחד שהמחיר שלה רשום רק על חלק מהיחידות: המחיר מתחלק שווה בין כל היחידות שלה.</p>
          ${r.odd.length ? `<p class="msg warn">מחיר ללילה גבוה פי 2 ויותר מהמחירון, ולכן הממוצע של היחידה קופץ (אולי הזמנת קבוצה שנרשמה על יחידה אחת): ${r.odd.map(o => `<a href="#booking-${o.b.id}">הזמנה ${U.esc(o.b.num || o.b.id)}</a> (יחידה ${o.b.unit}, ${U.money(o.per)} ללילה)`).join(' · ')}</p>` : ''}
        </section>

        <section class="card"><h2>לפי ערוץ מכירה · ${mLabel(month)}</h2>
          <table class="rtab stack"><thead><tr><th>ערוץ</th><th>הזמנות</th><th>לילות</th><th>הכנסה</th><th>חלק</th><th>ממוצע ללילה</th></tr></thead><tbody>
          ${Object.entries(r.srcs).map(([k, x]) => { const rev = x.rev + x.addons; return `<tr><td><i class="src s-${k}">${SRC[k].icon}</i> ${SRC[k].label}</td><td>${x.bookings}</td><td>${x.nights}</td>
            <td>${U.money(rev)}${k === 'booking' && rev ? `<small class="net">עמלת בוקינג ${U.money(x.fee)}${x.est ? ` (${x.known ? `${x.known} ידועות, ` : ''}${x.est} משוערות)` : ''} · נטו בערך ${U.money(rev - x.fee)}</small>` : ''}</td>
            <td><div class="occ">${bar(rev, r.total, 's-' + k)}<span>${pct(rev, r.total)}%</span></div></td><td>${x.nights ? U.money(x.rev / x.nights) : '—'}</td></tr>`; }).join('')}
          </tbody></table>
          <p class="muted">עמלת בוקינג: הסכום האמיתי כשהוא הגיע מ-Beds24 או הוקלד במסך התשלום, ואחרת הערכה של ${ShavitCore.BOOKING_FEE_PCT}% מסכום ההזמנה. העמלה כאן לפי הזמנות שמגיעות החודש.</p>
        </section>
      </div>
      ${listHtml()}`;
  }

  /* ---- bookings list of the month: on screen, as a spreadsheet file, or printed ---- */
  let lf = 'active';
  const LF = { active: 'הזמנות פעילות', all: 'הכול, כולל מבוטלות', cancelled: 'רק מבוטלות', block: 'חסימות (כולל מבוטלות)' };
  const COLS = ['מספר', 'סטטוס', 'שם', 'טלפון', 'יחידה', 'כניסה', 'יציאה', 'לילות', 'אורחים', 'מקור', 'סה״כ', 'שולם', 'יתרה'];
  function listRows() {
    const first = `${month}-01`, last = U.add(first, monthDays(month) - 1);
    return Store.state.bookings.filter(b => b.from <= last && b.to > first || (b.from >= first && b.from <= last))
      .filter(b => lf === 'block' ? b.kind === 'block' : b.kind !== 'block' && (lf === 'all' || (lf === 'cancelled') === (b.status === 'cancelled')))
      .sort((a, b) => a.from.localeCompare(b.from) || (+a.unit || 99) - (+b.unit || 99))
      .map(b => { const t = Store.totals(b); return { b, cells: [b.num || '', Store.STATUSES[b.status] || b.status, b.guest.name || '', b.guest.phone || '', b.kind === 'meal' ? 'בלי לינה' : b.unit ? 'יחידה ' + b.unit : 'חניה', U.dmy(b.from), U.dmy(b.to),
        b.kind === 'meal' ? 0 : U.diff(b.from, b.to), (+b.adults || 0) + (+b.children || 0) + (+b.infants || 0), b.kind === 'block' ? 'חסימה' : SRC[ShavitCore.sourceOf(b)].label, t.total, t.paid, t.balance] }; });
  }
  function listHtml() {
    const rows = listRows(), sum = i => rows.reduce((s, r) => s + (+r.cells[i] || 0), 0);
    return `<section class="card" id="r-list"><h2>רשימת הזמנות · ${mLabel(month)}</h2>
      <div class="toolbar"><label>מה להציג <select id="r-lf">${Object.entries(LF).map(([k, v]) => `<option value="${k}" ${k === lf ? 'selected' : ''}>${v}</option>`).join('')}</select></label>
        <button data-list="csv">ייצוא לקובץ אקסל (CSV)</button><button data-list="print">הדפסת הרשימה</button><span class="muted">${rows.length} שורות</span></div>
      <div class="scroll"><table class="rtab stack"><thead><tr>${COLS.map(c => `<th>${c}</th>`).join('')}</tr></thead><tbody>
      ${rows.map(({ b, cells }) => `<tr>${cells.map((c, i) => `<td>${i === 0 ? `<a href="#booking-${b.id}">${U.esc(c)}</a>` : i === 3 ? `<span dir="ltr">${U.esc(c)}</span>` : i > 9 ? U.money(c) : U.esc(c)}</td>`).join('')}</tr>`).join('') || `<tr><td colspan="${COLS.length}" class="muted">אין שורות בחודש הזה</td></tr>`}
      </tbody>${rows.length ? `<tfoot><tr><td colspan="7">סה״כ</td><td>${sum(7)}</td><td>${sum(8)}</td><td></td><td>${U.money(sum(10))}</td><td>${U.money(sum(11))}</td><td>${U.money(sum(12))}</td></tr></tfoot>` : ''}</table></div>
      <p class="muted">הסכומים ברשימה הם של כל ההזמנה, כולל לילות שנופלים בחודש אחר. כרטיס ההכנסות למעלה סופר רק את הלילות של ${mLabel(month)}, אחרי הנחה (ובלי מע״מ לתייר פטור), ולכן הסכומים לא אמורים להיות שווים.</p></section>`;
  }
  function exportCsv() {
    const q = v => `"${String(v).replace(/"/g, '""')}"`;
    const text = '\ufeff' + [COLS, ...listRows().map(r => r.cells)].map(r => r.map(q).join(',')).join('\r\n');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([text], { type: 'text/csv;charset=utf-8' }));
    a.download = `shavit-bookings-${month}.csv`; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    U.toast('הקובץ ירד למחשב. הוא נפתח באקסל ובגוגל שיטס', 'ok');
  }
  function printList() {
    const rows = listRows(), w = window.open('', '_blank');
    if (!w) return U.toast('הדפדפן חסם את חלון ההדפסה. אפשר לייצא לקובץ במקום', 'err');
    w.document.write(`<!doctype html><html lang="he" dir="rtl"><head><meta charset="utf-8"><title>רשימת הזמנות ${mLabel(month)}</title>
      <style>body{font-family:Arial,sans-serif;margin:16px}h1{font-size:18px}table{border-collapse:collapse;width:100%;font-size:12px}th,td{border:1px solid #999;padding:4px 6px;text-align:right}th{background:#eee}</style></head><body>
      <h1>צימרים שביט · רשימת הזמנות · ${mLabel(month)} · ${LF[lf]}</h1><p>הודפס ב-${U.now()} · ${rows.length} שורות${Mock.off ? '' : ' · נתונים לדוגמה'}</p>
      <table><thead><tr>${COLS.map(c => `<th>${c}</th>`).join('')}</tr></thead><tbody>${rows.map(r => `<tr>${r.cells.map((c, i) => `<td>${i > 9 ? U.money(c) : U.esc(c)}</td>`).join('')}</tr>`).join('')}</tbody></table>
      <script>print()<\/script></body></html>`);
    w.document.close();
  }

  function mount(el) {
    root = el;
    el.addEventListener('click', e => {
      const b = e.target.closest('button'); if (!b) return;
      if (b.dataset.m) { month = b.dataset.m === '0' ? U.today().slice(0, 7) : addMonth(month, +b.dataset.m); render(); }
      if (b.dataset.pick) { month = b.dataset.pick; render(); }
      if (b.dataset.list === 'csv') exportCsv();
      if (b.dataset.list === 'print') printList();
    });
    el.addEventListener('change', e => { if (e.target.id === 'r-month' && e.target.value) { month = e.target.value; render(); } if (e.target.id === 'r-lf') { lf = e.target.value; const y = scrollY; render(); scrollTo(0, y); } });
  }

  return { mount, render: el => { if (el) root = el; render(); } };
})();
