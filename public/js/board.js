/* Screen 2: occupancy board (units x days), with drag & drop and a parking strip. */
const Board = (() => {
  const V = { start: U.today(), days: 7, view: 'board', month: U.today().slice(0, 7), sel: U.today() };
  const ST = Store.STATUSES;
  let root, drag = null, press = null;

  const label = b => b.kind === 'block' ? U.esc(b.guest.name || 'חסום') :
    `${U.esc(b.guest.name || 'ללא שם')} · ${+b.children ? `${+b.adults}+${+b.children}` : +b.adults}`;
  // Short names where a bar is narrow: on a phone the first name only ("משפחת כהן" -> "כהן"),
  // and in the 31-day view a one- or two-night bar shows initials. The full name stays in the tooltip.
  const isPhone = () => matchMedia('(max-width:600px)').matches;
  const firstName = n => { const w = String(n).trim().split(/\s+/); return /^משפח(ת|ות)$/.test(w[0]) && w[1] ? w[1] : w[0]; };
  const initials = n => String(n).trim().split(/\s+/).filter(w => !/^משפח(ת|ות)$/.test(w)).slice(0, 2).map(w => w[0]).join('.') || String(n).slice(0, 2);
  function shortLabel(b, span) {
    if (b.kind === 'block') return U.esc(b.guest.name || 'חסום');
    const n = b.guest.name || 'ללא שם', ppl = +b.children ? `${+b.adults}+${+b.children}` : +b.adults;
    if (V.days > 7 && span <= 2) return U.esc(initials(n));
    if (isPhone()) return `${U.esc(firstName(n))}${span >= 2 ? ` · ${ppl}` : ''}`;
    return label(b);
  }
  // On a phone the week view shows 4 days with wider columns, so names fit.
  const shown = () => V.days === 7 && isPhone() ? 4 : V.days;
  // The short view is a strip of a whole month (31 days) that is scrolled sideways: 4 days on the
  // screen of a phone, 7 on a computer. The unit names stay fixed at the side.
  const STRIP = 31;
  const isStrip = () => V.view !== 'month' && V.days === 7;
  const perScreen = () => isPhone() ? 4 : 7;
  const count = () => isStrip() ? STRIP : shown();
  let stripPos = null; // where the strip was swiped to, kept across redraws of the same month
  const SRC1 = b => Store.SOURCES[ShavitCore.sourceOf(b)];
  const icon = b => b.kind === 'block' ? '' : `<i class="src s-${ShavitCore.sourceOf(b)}" title="${SRC1(b).label}">${SRC1(b).icon}</i>`;

  function bars(unit, days) {
    const first = days[0], n = days.length;
    return Store.state.bookings.filter(b => Store.active(b) && b.unit === unit && (b.kind === 'stay' || b.kind === 'block')).map(b => {
      const s = Math.max(U.diff(first, b.from), 0), e = Math.min(U.diff(first, b.to), n);
      if (e <= s) return '';
      const cutS = b.from < first, cutE = U.diff(first, b.to) > n;
      const gst = b.guestId && Store.guest(b.guestId);
      // Fully paid (balance 0): the name is underlined, as in EZGO.
      const t = b.kind === 'stay' && Store.totals(b), paid = t && t.total > 0 && t.balance < 0.01;
      return `<div class="bar k-${b.kind} s-${b.source}${paid ? ' paid' : ''}${gst && gst.blacklist ? ' bl' : ''}${b.kind === 'stay' ? ' st-' + b.status : ''}${b.status === 'pending' ? ' pend' : ''}${cutS ? ' cs' : ''}${cutE ? ' ce' : ''}${e - s === 1 ? ' n1' : ''}" data-bk="${b.id}" style="grid-column:${s + 2}/${e + 2}" tabindex="0" role="button" title="${U.esc(b.guest.name)} · ${U.dm(b.from)}–${U.dm(b.to)}${paid ? ' · שולם במלואו' : ''}${gst && gst.blacklist ? ' · ברשימה השחורה' : ''}" aria-label="${b.kind === 'block' ? 'חסימה' : 'הזמנה'} ${U.esc(b.guest.name)} ${U.dm(b.from)} עד ${U.dm(b.to)}${paid ? ', שולם במלואו' : ''}">${icon(b)}${gst && gst.blacklist ? '<i class="blm" aria-hidden="true">!</i>' : ''}${gst && gst.vip ? '<i class="vipm" aria-hidden="true">★</i>' : ''}${Tasks.openOf(b).length ? `<i class="tskm" title="תזכורת: ${U.esc(Tasks.openOf(b).map(t => t.text).join(', '))}">🔔</i>` : ''}<span>${shortLabel(b, e - s)}</span></div>`;
    }).join('');
  }

  function render() {
    closePop();
    if (V.view === 'month') return renderMonth();
    const strip = isStrip();
    const keep = strip && stripPos && stripPos.start === V.start ? stripPos.x : 0;
    const days = U.range(V.start, count()), t = U.today();
    const S = Store.state;
    const cols = `style="--n:${days.length + (strip ? 1 : 0)}"`;
    const head = days.map((d, i) => {
      const h = U.holiday(d);
      return `<div class="bh${d === t ? ' today' : ''}${U.dow(d) >= 5 ? ' we' : ''}" style="grid-column:${i + 2}"><b>${V.days > 7 ? U.DAYS_SHORT[U.dow(d)] + ' ' + U.dm(d) : U.dayLabel(d)}</b>${d === t || h ? `<small>${[d === t ? 'היום' : '', h].filter(Boolean).join(' · ')}</small>` : ''}</div>`;
    }).join('');
    const cells = (u) => days.map((d, i) => `<div class="bc${d === t ? ' today' : ''}" data-u="${u}" data-d="${d}" style="grid-column:${i + 2}"></div>`).join('');
    const unitRows = Store.UNITS.map(u => `<div class="brow" ${cols}><div class="lab"><b>${U.esc(u.name)}</b><small>${U.esc(u.type)}</small></div>${cells(u.id)}${bars(u.id, days)}</div>`).join('');
    const meals = days.map((d, i) => {
      const list = S.bookings.filter(b => Store.active(b) && b.kind === 'meal' && b.from === d);
      return `<div class="mc${d === t ? ' today' : ''}" style="grid-column:${i + 2}">${list.map(b => `<button class="meal" data-open="${b.id}">${mealText(b)}</button>`).join('')}</div>`;
    }).join('');
    /* "כל המתחם": open only when all seven units are free; a whole-compound order shows as booked. */
    const whole = days.map((d, i) => {
      const a = Store.avail(0, d);
      const on = Store.UNITS.map(u => Store.occupant(u.id, d));
      const wholeBk = on.every(o => o && o.whole && o.groupId && o.groupId === on[0].groupId);
      const [cls, txt, tip] = wholeBk ? ['wbk', 'הוזמן', 'הזמנה על כל המתחם'] : a.n ? ['wfree', 'פנוי', 'כל 7 היחידות פנויות: פתוח למכירה'] : a.auto ? ['wshut', 'סגור', 'סגור אוטומטית: יש יחידה תפוסה או חסומה'] : ['wshut', 'סגור ידנית', 'נסגר ידנית במסך המחירים'];
      return `<div class="wc ${cls}${d === t ? ' today' : ''}" style="grid-column:${i + 2}" title="${tip}">${txt}</div>`;
    }).join('');
    const stats = days.map(d => Store.dayStats(d));
    const ppl = stats.map((s, i) => `<div class="st ppl${days[i] === t ? ' today' : ''}" style="grid-column:${i + 2}">${s.people}</div>`).join('');
    const notes = days.map((d, i) => `<div class="nt${d === t ? ' today' : ''}" style="grid-column:${i + 2}"><textarea data-note="${d}" aria-label="הערות ${U.dayLabel(d)}" placeholder="+">${U.esc(S.notes[d] || '')}</textarea></div>`).join('');
    const parked = S.bookings.filter(b => Store.active(b) && b.kind === 'stay' && !b.unit);

    root.innerHTML = `
      <div class="ph"><h1>לוח תפוסה</h1><p>כל היחידות לפי ימים.${Mock.off ? '' : ' כל השמות וההזמנות לדוגמה.'}</p></div>
      <div class="toolbar">
        <button class="pri" data-nav="0">היום</button>
        <div class="nav">
          ${strip && !isPhone() ? '<button data-step="-1">שבוע קודם</button>' : ''}<button data-nav="-1">${V.days > 7 || strip ? 'חודש קודם' : shown() < 7 ? `${shown()} ימים אחורה` : 'שבוע קודם'}</button>
          <label class="range"><span id="b-rng">${U.DAYS[U.dow(days[0])]} ${U.dm(days[0])} עד ${U.DAYS[U.dow(days.at(-1))]} ${U.dmy(days.at(-1))}</span><input type="date" id="b-start" value="${V.start}" aria-label="מתאריך"></label>
          <button data-nav="1">${V.days > 7 || strip ? 'חודש הבא' : shown() < 7 ? `${shown()} ימים קדימה` : 'שבוע הבא'}</button>${strip && !isPhone() ? '<button data-step="1">שבוע הבא</button>' : ''}
        </div>
        <div class="seg" role="group" aria-label="טווח">
          <button data-days="7" class="${V.days === 7 ? 'on' : ''}">${shown() < 7 ? shown() : 7} ימים</button>
          <button data-days="31" class="${V.days === 31 ? 'on' : ''}">31 ימים</button>
        </div>
        <button class="save" data-new="1">+ הזמנה חדשה</button>
      </div>
      ${Tasks.panel()}
      ${(() => { // Summary of the days on screen, like B-On's month box (shown on a computer).
        const a = days[0], z = U.add(days.at(-1), 1);
        const arr = S.bookings.filter(b => Store.active(b) && b.kind === 'stay' && b.from >= a && b.from < z);
        const nts = arr.reduce((n, b) => n + Math.max(0, U.diff(b.from, b.to)), 0);
        const sum = arr.reduce((n, b) => n + (Store.totals(b).total || 0), 0);
        return `<div class="bsum"><span>הגעות ${U.dm(a)}–${U.dm(days.at(-1))}: <b>${arr.length}</b> (${nts} לילות)</span><span>סה״כ סכום: <b>${U.money(sum)}</b></span></div>`;
      })()}
      ${(() => { const ob = S.bookings.filter(b => b.overbooked && !b.unit && Store.active(b)); return ob.length ? `<p class="msg err big" role="alert">⚠ התנגשות: ${ob.length} הזמנות מהערוץ נכנסו על יחידה תפוסה ולא דרסו אותה. הן בחניה: ${ob.map(b => `<a href="#booking-${b.id}">${U.esc(b.guest.name)} ${U.dm(b.from)} (רצו יחידה ${b.overbooked.wanted})</a>`).join(', ')}</p>` : ''; })()}
      <div class="park${parked.length ? '' : ' slim'}" data-park="1">
        <b>הזמנה חונה</b>
        <div class="pchips">${parked.length ? parked.map(b => `<div class="bar chip s-${b.source}" data-bk="${b.id}" tabindex="0" role="button">${icon(b)}<span>${label(b)} · ${U.dm(b.from)} עד ${U.dm(b.to)}</span></div>`).join('') : '<span class="muted">אין הזמנות בחניה</span>'}</div>
        <span class="hint">גוררים לכאן הזמנה בזמן החלפת חדרים, ואחר כך גוררים אותה ליחידה שהתפנתה</span>
      </div>
      <div class="scroll bwrap${strip ? ' strip' : ''}" id="bwrap"><div class="board ${V.days > 7 ? 'wide' : ''}${strip ? ' strip' : ''}" style="--n:${days.length + (strip ? 1 : 0)}">
        <div class="brow head" ${cols}><div class="lab">יחידה</div>${head}${strip ? `<div class="bh send" style="grid-column:${days.length + 2}"><button data-nav="1">לחודש הבא ←</button><button class="ghost" data-nav="0">היום</button></div>` : ''}</div>
        ${unitRows}
        <div class="brow stats wrow" ${cols}><div class="lab"><b>כל המתחם</b><small>בוקינג/Airbnb: פתוח רק כשכל 7 פנויות</small></div>${whole}</div>
        <div class="brow meals" ${cols}><div class="lab"><b>ללא לינה</b><button class="plus" data-meal="1" aria-label="הזמנת ארוחות בלי לינה">+</button></div>${meals}</div>
        <div class="brow stats occrow" ${cols}><div class="lab">תפוסה</div>${stats.map((s, i) => `<div class="st occ${days[i] === t ? ' today' : ''}" style="grid-column:${i + 2}" title="${s.pct}%">${s.occ}/7</div>`).join('')}</div>
        <div class="brow stats" ${cols}><div class="lab">אנשים במתחם</div>${ppl}</div>
        <div class="brow notes" ${cols}><div class="lab">הערות היום</div>${notes}</div>
      </div></div>
      <div class="legend">
        <span><i class="src s-booking">B</i> בוקינג</span><span><i class="src s-bot">W</i> בוט וואטסאפ</span><span><i class="src s-phone">ט</i> טלפון או ידני</span>
        <span><i class="sw blk"></i> חסום</span>${statusLegend()}<span class="muted">לחיצה על הזמנה פותחת חלון קטן עם פרטים ופעולות. גרירה מעבירה ליחידה או לתאריכים אחרים (בטלפון: לחיצה ארוכה ואז גרירה). לחיצה על משבצת ריקה פותחת הזמנה חדשה.</span>
      </div>
      ${recentHtml()}`;
    armBars();
    if (strip) return armStrip(days, keep);
    if (V.days === 7) return;
    const tc = root.querySelector('.bh.today');
    if (tc) tc.scrollIntoView({ block: 'nearest', inline: 'center' });
  }
  // Swiping the strip: the date line above shows the days now on the screen, and the place is remembered
  // so a redraw (after a move or a status change) does not jump back to the start of the month.
  function armStrip(days, keep) {
    const w = root.querySelector('#bwrap'), rng = root.querySelector('#b-rng');
    if (!w) return;
    stripPos = { start: V.start, x: keep };
    if (keep) w.scrollLeft = keep;
    let raf = 0;
    const show = () => {
      raf = 0;
      stripPos = { start: V.start, x: w.scrollLeft };
      const cell = w.querySelector('.bh'), cw = cell ? cell.getBoundingClientRect().width : 0;
      if (!cw || !rng) return;
      const i = Math.max(0, Math.min(days.length - 1, Math.round(Math.abs(w.scrollLeft) / cw)));
      const j = Math.min(days.length - 1, i + perScreen() - 1);
      rng.textContent = `${U.DAYS[U.dow(days[i])]} ${U.dm(days[i])} עד ${U.DAYS[U.dow(days[j])]} ${U.dmy(days[j])}`;
    };
    w.addEventListener('scroll', () => { if (!raf) raf = requestAnimationFrame(show); }, { passive: true });
    show();
  }
  // "שבוע הבא/קודם" on a computer: slide the strip one screen (7 days); past the end, the next/previous month.
  function stepStrip(dir) {
    const w = root.querySelector('#bwrap'), cell = w && w.querySelector('.bh');
    if (!cell) return;
    const cw = cell.getBoundingClientRect().width, max = w.scrollWidth - w.clientWidth;
    const at = Math.abs(w.scrollLeft);
    if (dir > 0 && at >= max - 2) { stripPos = null; V.start = U.add(V.start, STRIP); render(); return; }
    if (dir < 0 && at <= 2) {
      V.start = U.add(V.start, -STRIP); stripPos = null; render();
      const w2 = root.querySelector('#bwrap'); w2.scrollLeft = -(w2.scrollWidth - w2.clientWidth) * (getComputedStyle(w2).direction === 'rtl' ? 1 : -1);
      return;
    }
    const target = Math.max(0, Math.min(max, Math.round(at / cw) * cw + dir * 7 * cw));
    w.scrollTo({ left: getComputedStyle(w).direction === 'rtl' ? -target : target, behavior: 'smooth' });
  }
  const mealText = b => {
    const parts = b.addons.map(x => x.name);
    return `${U.esc(parts.join(' + ') || 'ארוחה')} · ${(+b.adults || 0) + (+b.children || 0)} אנשים`;
  };

  /* ---- latest bookings: the ones that came in most recently, newest first ---- */
  let recentN = 10;
  function recentHtml() {
    const all = Store.state.bookings.filter(b => b.kind !== 'block')
      .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')) || (+b.num || 0) - (+a.num || 0));
    const when = iso => { const d = new Date(iso); return isNaN(d) ? '' : `${d.getDate()}.${d.getMonth() + 1} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };
    return `<section class="card recent"><h2>הזמנות אחרונות</h2>
      <div class="scroll"><table class="rtab stack"><thead><tr><th>מספר</th><th>התקבלה</th><th>שם</th><th>יחידה</th><th>תאריכים</th><th>מקור</th><th>סטטוס</th><th>סה״כ</th><th>יתרה</th></tr></thead><tbody>
      ${all.slice(0, recentN).map(b => { const t = Store.totals(b); return `<tr><td><a href="#booking-${b.id}"><b>${b.num || ''}</b></a></td><td>${when(b.createdAt)}</td><td><a href="#booking-${b.id}">${U.esc(b.guest.name || 'ללא שם')}</a></td>
        <td>${b.kind === 'meal' ? 'בלי לינה' : b.unit ? 'יחידה ' + b.unit : 'חניה'}</td><td>${U.dm(b.from)}–${U.dm(b.to)}</td><td>${U.esc(SRC1(b).label)}</td>
        <td><span class="stp st-${b.status}">${U.esc(ST[b.status] || b.status)}</span></td><td>${U.money(t.total)}</td><td>${U.money(t.balance)}</td></tr>`; }).join('') || '<tr><td colspan="9" class="muted">עוד אין הזמנות</td></tr>'}
      </tbody></table></div>
      ${all.length > recentN ? `<p class="more"><button class="ghost" data-recent="1">הצגת עוד 10</button><a href="#reports">לרשימה המלאה, עם ייצוא והדפסה</a></p>` : ''}</section>`;
  }

  /* ---- moving bookings ---- */
  async function moveTo(b, unit, from) {
    const nights = U.diff(b.from, b.to);
    const to = U.add(from, nights);
    const datesMove = from !== b.from, where = u => u ? 'יחידה ' + u : 'חניה';
    // Bookings that must not be moved by a drag. They can still be changed, on purpose, on the booking page.
    if (b.kind === 'stay') {
      const lock = b.status === 'checkedout' ? 'ההזמנה כבר יצאה' : b.to <= U.today() ? 'זאת הזמנה מהעבר'
        : b.status === 'checkedin' && datesMove ? 'האורחים כבר נכנסו, אי אפשר להזיז תאריכים (אפשר להחליף יחידה)'
        : ShavitCore.isChannel(b) && datesMove ? 'הזמנה שהגיעה מערוץ (בוקינג/וובוק): תאריכים משנים רק בערוץ. אפשר להחליף יחידה' : '';
      if (lock) { U.toast(`אי אפשר להזיז בגרירה: ${lock}. לשינוי מכוון פותחים את דף ההזמנה`, 'err'); return; }
    }
    if (unit) {
      const c = Store.conflicts(unit, from, to, b.id);
      if (c.length) { U.toast(`יחידה ${unit} תפוסה (${U.esc(c[0].guest.name)}). אפשר להעביר קודם את ההזמנה השנייה לחניה.`, 'err'); return; }
      const u = Store.UNITS.find(x => x.id === unit);
      if (b.kind === 'stay' && (+b.adults || 0) + (+b.children || 0) > u.max) { U.toast(`אי אפשר להעביר: ביחידה ${unit} יש מקום לעד ${u.max} אנשים, ובהזמנה ${(+b.adults || 0) + (+b.children || 0)}`, 'err'); return; }
    }
    const next = Object.assign(U.clone(b), { unit, from, to });
    const before = Store.totals(b).total, after = Store.totals(next).total;
    if (b.kind === 'stay' && (b.invoices || []).length && after !== before) { U.toast(`אי אפשר להזיז בגרירה: כבר הופקה חשבונית להזמנה, וההזזה משנה את המחיר (${U.money(before)} ← ${U.money(after)}). שנו בדף ההזמנה`, 'err'); return; }
    const rules = unit && b.kind === 'stay' ? Store.checkStay(next).filter(([lv, code]) => lv === 'warn' && ShavitCore.RULE_CODES.includes(code)) : [];
    const apply = () => {
      const was = `${where(b.unit)} ${U.dm(b.from)}`;
      Object.assign(b, { unit, from, to });
      b.log.push({ at: U.now(), text: `הועברה מ${was} אל ${where(unit)} ${U.dm(from)}${after !== before ? `, המחיר השתנה מ-${U.money(before)} ל-${U.money(after)}` : ''}${rules.length ? ' (אושרה חריגה מכללי הימים)' : ''}` });
      Store.keep(b); Store.upsert(b);
      render();
      U.toast(unit ? `${b.guest.name} הועברו ל${where(unit)}, ${U.dm(from)}–${U.dm(to)}` : `${b.guest.name} בחניה`, 'ok');
      if (b.source === 'booking' && unit) Mock.beds24.updateBooking(b);
      return true;
    };
    // Always ask first, and show exactly what changes.
    App.dialog(b.kind === 'block' ? 'להזיז את החסימה?' : 'להזיז את ההזמנה?', `
      <p><b>${U.esc(b.guest.name || '')}</b>${b.num ? ` · הזמנה ${b.num}` : ''}</p>
      <dl class="sum"><dt>עכשיו</dt><dd>${where(b.unit)} · ${U.dm(b.from)}–${U.dm(b.to)}</dd><dt>אחרי ההזזה</dt><dd><b>${where(unit)} · ${U.dm(from)}–${U.dm(to)}</b></dd>
      ${b.kind === 'stay' ? `<dt>מחיר</dt><dd>${after !== before ? `<b>${U.money(before)} ← ${U.money(after)}</b>` : `${U.money(before)}, בלי שינוי`}</dd>` : ''}</dl>
      ${after !== before ? '<p class="msg warn">המחיר משתנה לפי התאריכים או היחידה החדשים. אפשר לקבוע מחיר ידני בדף ההזמנה.</p>' : ''}
      ${rules.map(r => `<p class="msg warn">${U.esc(r[2])}</p>`).join('')}${rules.length ? '<p>ההזזה עוברת על כללי הימים. להזיז בכל זאת?</p>' : ''}`,
      [{ label: rules.length ? 'להזיז בכל זאת' : 'הזזה', cls: rules.length ? 'danger' : 'pri', fn: apply }]);
  }

  function targetAt(x, y) {
    const el = document.elementFromPoint(x, y);
    if (!el) return null;
    if (el.closest('[data-park]')) return { park: true };
    const c = el.closest('.bc') || (el.closest('.bar:not(.chip)') && cellUnder(el.closest('.bar'), x));
    return c ? { unit: +c.dataset.u, date: c.dataset.d, el: c } : null;
  }
  // When hovering over another bar, find the day cell under it by x position.
  function cellUnder(bar, x) {
    const row = bar.parentElement;
    return [...row.querySelectorAll('.bc')].find(c => { const r = c.getBoundingClientRect(); return x >= r.left && x <= r.right; });
  }

  function begin(p) {
    const b = Store.get(p.id);
    if (!b || b.kind === 'meal') return;
    const t = targetAt(p.x, p.y);
    const grab = t && t.date && b.unit ? Math.max(0, Math.min(U.diff(b.from, t.date), U.diff(b.from, b.to) - 1)) : 0;
    const r = p.el.getBoundingClientRect();
    const ghost = p.el.cloneNode(true);
    ghost.className += ' ghost';
    Object.assign(ghost.style, { width: Math.min(r.width, 260) + 'px', height: r.height + 'px', left: p.x - Math.min(r.width, 260) / 2 + 'px', top: p.y - r.height / 2 + 'px' });
    document.body.appendChild(ghost);
    p.el.classList.add('dragging');
    drag = { b, grab, ghost, el: p.el, over: null };
    if (navigator.vibrate) try { navigator.vibrate(15); } catch (e) { /* no vibration */ }
  }
  function moveDrag(x, y) {
    const g = drag.ghost;
    g.style.left = x - g.offsetWidth / 2 + 'px'; g.style.top = y - g.offsetHeight / 2 + 'px';
    root.querySelectorAll('.drop').forEach(n => n.classList.remove('drop', 'bad'));
    const t = targetAt(x, y);
    drag.over = t;
    if (t && t.park) root.querySelector('.park').classList.add('drop');
    else if (t && t.el) {
      const from = U.add(t.date, -drag.grab), to = U.add(from, U.diff(drag.b.from, drag.b.to));
      const bad = Store.conflicts(t.unit, from, to, drag.b.id).length > 0;
      root.querySelectorAll(`.bc[data-u="${t.unit}"]`).forEach(c => { if (c.dataset.d >= from && c.dataset.d < to) c.classList.add('drop', ...(bad ? ['bad'] : [])); });
    }
    const w = root.querySelector('#bwrap'), wr = w.getBoundingClientRect();
    if (x < wr.left + 40) w.scrollLeft -= 12; else if (x > wr.right - 40) w.scrollLeft += 12;
  }
  function endDrag(drop) {
    const { b, grab, ghost, el, over } = drag;
    ghost.remove(); el.classList.remove('dragging');
    root.querySelectorAll('.drop').forEach(n => n.classList.remove('drop', 'bad'));
    drag = null;
    if (!drop || !over) return;
    if (over.park) { if (b.kind === 'block') return U.toast('חסימה לא נכנסת לחניה', 'err'); if (b.unit) moveTo(b, null, b.from); return; }
    if (b.kind === 'block' && over.unit !== b.unit) { /* blocks may move between units too */ }
    const from = U.add(over.date, -grab);
    if (from === b.from && over.unit === b.unit) return;
    moveTo(b, over.unit, from);
  }

  // While a booking is dragged on a phone the page must not scroll. The blocking listener sits only on the
  // bookings themselves: one on the whole page made Chrome on Android wait for the page before every swipe,
  // so the board froze whenever the page was busy.
  const holdScroll = e => { if (drag && e.cancelable) e.preventDefault(); };
  function armBars() { root.querySelectorAll('.bar').forEach(b => b.addEventListener('touchmove', holdScroll, { passive: false })); }

  function mount(el) {
    root = el;
    render();
    root.addEventListener('pointerdown', e => {
      const bar = e.target.closest('.bar');
      if (!bar || e.button > 0) return;
      press = { id: bar.dataset.bk, el: bar, x: e.clientX, y: e.clientY, type: e.pointerType, moved: false };
      if (e.pointerType !== 'mouse') press.timer = setTimeout(() => { if (press && !press.moved) { begin(press); press = null; } }, 380);
      else e.preventDefault();
    });
    window.addEventListener('pointermove', e => {
      if (drag) { moveDrag(e.clientX, e.clientY); return; }
      if (!press) return;
      const dist = Math.hypot(e.clientX - press.x, e.clientY - press.y);
      if (press.type === 'mouse' && dist > 5) { const p = press; press = null; begin(p); if (drag) moveDrag(e.clientX, e.clientY); }
      else if (press.type !== 'mouse' && dist > 10) { clearTimeout(press.timer); press = null; }
    });
    window.addEventListener('pointerup', e => {
      if (drag) { endDrag(true); return; }
      if (press) { clearTimeout(press.timer); const id = press.id, el = press.el; press = null; if (!e.target.closest || e.target.closest('.bar')) showPop(id, el); }
    });
    window.addEventListener('pointercancel', () => { if (press) clearTimeout(press.timer); press = null; if (drag) endDrag(false); });
    root.addEventListener('contextmenu', e => { if (e.target.closest('.bar')) e.preventDefault(); });

    root.addEventListener('click', e => {
      const pa = e.target.closest('[data-pop]');
      if (pa) { popAction(pa.dataset.pop); return; }
      const md = e.target.closest('[data-mday]');
      if (md) { V.sel = md.dataset.mday; renderMonth(); return; }
      const b = e.target.closest('button');
      if (b) {
        if (b.dataset.recent) { recentN += 10; const y = scrollY; render(); scrollTo(0, y); return; }
        if (b.dataset.view) { V.view = b.dataset.view; if (V.view === 'board') V.start = V.sel || V.start; else { V.month = V.start.slice(0, 7); V.sel = V.start; } render(); return; }
        if (b.dataset.mnav) { V.month = b.dataset.mnav === '0' ? U.today().slice(0, 7) : addMonth(V.month, +b.dataset.mnav); V.sel = b.dataset.mnav === '0' ? U.today() : V.month + '-01'; renderMonth(); return; }
        if (b.dataset.newat) { const [u, d] = b.dataset.newat.split('|'); App.newBooking({ unit: +u, from: d, to: U.add(d, 1) }); return; }
        if (b.dataset.step) { stepStrip(+b.dataset.step); return; }
        if (b.dataset.nav) { stripPos = null; V.start = b.dataset.nav === '0' ? U.today() : U.add(V.start, +b.dataset.nav * count()); render(); }
        else if (b.dataset.days) { V.days = +b.dataset.days; render(); }
        else if (b.dataset.new) App.go('booking-new');
        else if (b.dataset.meal) App.newBooking({ kind: 'meal', unit: null, from: V.start, to: U.add(V.start, 1), adults: 2, addons: [Store.addonLine(Store.catalog().find(a => a.id === 'breakfast') || Store.catalog()[0], { kind: 'meal', adults: 2, children: 0 })] });
        else if (b.dataset.open) App.go('booking-' + b.dataset.open);
        return;
      }
      const c = e.target.closest('.bc');
      if (c && !drag) App.newBooking({ unit: +c.dataset.u, from: c.dataset.d, to: U.add(c.dataset.d, 1) });
    });
    root.addEventListener('keydown', e => { const bar = e.target.closest('.bar'); if (bar && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); showPop(bar.dataset.bk, bar); } });
    // Turning the phone (or resizing) across the phone width redraws with the right number of days.
    matchMedia('(max-width:600px)').addEventListener('change', () => { if (root && root.isConnected && !root.closest('[hidden]') && V.view !== 'month') render(); });
    document.addEventListener('keydown', e => { if (e.key === 'Escape' && pop) { const el = pop.anchor; closePop(); if (el && el.isConnected) el.focus(); } });
    document.addEventListener('pointerdown', e => { if (pop && !e.target.closest('.pop') && !e.target.closest('.bar') && !e.target.closest('dialog')) closePop(); });
    root.addEventListener('change', e => {
      if (e.target.id === 'b-start' && e.target.value) { V.start = e.target.value; render(); }
      if (e.target.id === 'pop-st') { popStatus(e.target.value); return; }
      if (e.target.dataset.note) { const S = Store.state; const v = e.target.value.trim(); if (v) S.notes[e.target.dataset.note] = v; else delete S.notes[e.target.dataset.note]; Store.save(); U.toast('ההערה נשמרה', 'ok'); }
    });
  }

  /* ---- quick popover on a booking (as EZGO's board): details, status, payment, check-in, cancel, guest card ---- */
  let pop = null;
  function closePop() { if (pop) { pop.el.remove(); pop = null; } }
  function statusLegend() { return Object.entries(ST).filter(([k]) => k !== 'cancelled').map(([k, v]) => `<span><i class="sw st-${k}"></i> ${U.esc(v)}</span>`).join(''); }
  function showPop(id, anchor) {
    closePop();
    const b = Store.get(id); if (!b) return;
    if (b.kind === 'block') { App.go('booking-' + id); return; }
    const t = Store.totals(b), gst = b.guestId && Store.guest(b.guestId);
    const grp = b.groupId ? Store.group(b).filter(x => x.id !== b.id) : [];
    const el = document.createElement('div');
    el.className = 'pop'; el.setAttribute('role', 'dialog'); el.setAttribute('aria-label', 'פרטי ההזמנה של ' + b.guest.name);
    el.innerHTML = `<header><b>${U.esc(b.guest.name || 'ללא שם')}</b>${gst && gst.vip ? ' <span class="vipm">★</span>' : ''}<button class="x" data-pop="close" aria-label="סגירה">×</button></header>
      ${gst && gst.blacklist ? `<p class="msg err">ברשימה השחורה${gst.blReason ? ': ' + U.esc(gst.blReason) : ''}</p>` : ''}
      <dl>
        <dt>טלפון</dt><dd dir="ltr">${b.guest.phone ? `<a href="tel:${U.esc(b.guest.phone.replace(/[^\d+]/g, ''))}">${U.esc(b.guest.phone)}</a>` : '—'}</dd>
        <dt>יחידה</dt><dd>${b.unit ? 'יחידה ' + b.unit : 'בחניה'}${grp.length ? ` <small>+ ${grp.map(x => x.unit ? 'יחידה ' + x.unit : 'חניה').join(', ')} באותה הזמנה</small>` : ''}</dd>
        <dt>תאריכים</dt><dd>${U.dayLabel(b.from)} ${U.esc(b.checkinTime || '')} עד ${U.dayLabel(b.to)} ${U.esc(b.checkoutTime || '')}</dd>
        <dt>אורחים</dt><dd>${+b.adults || 0} מבוגרים${+b.children ? `, ${+b.children} ילדים` : ''}${+b.infants ? `, ${+b.infants} תינוקות` : ''}</dd>
        <dt>ערוץ מכירה</dt><dd>${U.esc(SRC1(b).label)}${b.origin && b.origin !== SRC1(b).label ? ' · ' + U.esc(b.origin) : ''}</dd>
        <dt>כסף</dt><dd>${b.kind === 'stay' && !b.unit && b.priceOverride == null ? '<small>בלי יחידה עדיין אין מחיר לינה</small> · ' : ''}סה״כ ${U.money(t.total)} · שולם ${U.money(t.paid)} · <b>יתרה ${U.money(t.balance)}</b></dd>
        ${b.notes ? `<dt>הערות</dt><dd>${U.esc(b.notes)}</dd>` : ''}
      </dl>
      <label class="pst">סטטוס<select id="pop-st">${Object.entries(ST).map(([k, v]) => `<option value="${k}" ${k === b.status ? 'selected' : ''}>${U.esc(v)}</option>`).join('')}</select></label>
      <div class="btns pmain">
        <button class="pri" data-pop="open">פתיחת ההזמנה</button>
        <button data-pop="pay">תשלום</button>
        ${Store.waLink(b) ? `<a class="btn wa" target="_blank" rel="noopener" href="${U.esc(Store.waLink(b))}">וואטסאפ</a>` : ''}
      </div>
      <details class="pmore"><summary>עוד פעולות</summary><div class="btns">
        ${b.status === 'checkedin' ? '<button data-pop="checkout">צ׳ק אאוט</button>' : b.status !== 'checkedout' && b.status !== 'cancelled' ? '<button data-pop="checkin">צ׳ק אין</button>' : ''}
        ${Store.waLink(b) ? `<a class="btn wa" target="_blank" rel="noopener" href="${U.esc(Store.waLink(b, Store.confirmText(b)))}">אישור בוואטסאפ</a>` : ''}
        ${b.guestId ? '<button data-pop="client">כרטיס לקוח</button>' : ''}
        ${b.status !== 'cancelled' ? '<button class="danger" data-pop="cancel">ביטול ההזמנה</button>' : ''}
      </div></details>`;
    document.body.appendChild(el);
    const r = anchor.getBoundingClientRect(), w = Math.min(340, innerWidth - 16);
    el.style.width = w + 'px';
    const top = r.bottom + 6 + el.offsetHeight > innerHeight ? Math.max(8, r.top - el.offsetHeight - 6) : r.bottom + 6;
    el.style.top = top + scrollY + 'px';
    el.style.left = Math.max(8, Math.min(innerWidth - w - 8, r.left + r.width / 2 - w / 2)) + scrollX + 'px';
    pop = { el, id, anchor };
    el.querySelector('[data-pop="open"]').focus();
    el.addEventListener('click', e => { const a = e.target.closest('[data-pop]'); if (a) popAction(a.dataset.pop); });
    el.addEventListener('change', e => { if (e.target.id === 'pop-st') popStatus(e.target.value); });
  }
  function popStatus(st) {
    const b = Store.get(pop.id); if (!b) return;
    if (b.status === 'cancelled' && st !== 'cancelled' && b.unit && Store.conflicts(+b.unit, b.from, b.to, b.id).length) { U.toast('היחידה כבר תפוסה בתאריכים האלה, אי אפשר לשחזר', 'err'); showPop(b.id, pop.anchor); return; }
    if (st === 'cancelled') return popAction('cancel');
    const early = Store.checkStay(Object.assign({}, b, { status: st })).find(i => i[0] === 'err' && i[1] === 'early');
    if (early) { U.toast(early[2], 'err'); render(); return; }
    const was = b.status;
    b.status = st; b.log.push({ at: U.now(), text: `סטטוס שונה מ״${ST[was]}״ ל״${ST[st]}״` });
    Store.keep(b); Store.save(); render();
    if (was === 'cancelled') { if (b.source === 'booking') Mock.beds24.updateBooking(b); else if (b.unit) Mock.beds24.pushCalendar(U.range(b.from, U.diff(b.from, b.to)).map(d => ({ unit: +b.unit, date: d, numAvail: 0 }))); }
    U.toast(`${b.guest.name}: ${ST[st]}`, 'ok');
  }
  function popAction(a) {
    if (!pop) return;
    const id = pop.id, b = Store.get(id);
    if (a === 'close') { closePop(); return; }
    if (a === 'open') { closePop(); App.go('booking-' + id); return; }
    if (a === 'pay') { closePop(); App.go('pay-' + id); return; }
    if (a === 'client') { closePop(); App.go('guest-' + b.guestId); return; }
    if (a === 'checkin' || a === 'checkout') { popStatus(a === 'checkin' ? 'checkedin' : 'checkedout'); return; }
    if (a === 'cancel') {
      closePop();
      App.dialog('ביטול ההזמנה', `<p>לבטל את ההזמנה של <b>${U.esc(b.guest.name)}</b> (${U.dm(b.from)}–${U.dm(b.to)})? היחידה תתפנה למכירה.</p>`, [{ label: 'ביטול ההזמנה', cls: 'danger', fn: () => {
        b.status = 'cancelled'; b.log.push({ at: U.now(), text: 'ההזמנה בוטלה מהלוח' }); Store.keep(b); Store.save(); render();
        if (b.source === 'booking') Mock.beds24.updateBooking(b); else if (b.unit) Mock.beds24.pushCalendar(U.range(b.from, U.diff(b.from, b.to)).map(d => ({ unit: +b.unit, date: d, numAvail: 1 })));
        U.toast('ההזמנה בוטלה והיחידה התפנתה', 'ok'); return true;
      } }]);
    }
  }

  /* ---- month calendar (as EZGO): free units per day, holidays, and a side panel for the chosen day ---- */
  const addMonth = (ym, n) => { let [y, m] = ym.split('-').map(Number); m += n; while (m > 12) { m -= 12; y++; } while (m < 1) { m += 12; y--; } return `${y}-${String(m).padStart(2, '0')}`; };
  const MONTHS = ['ינואר', 'פברואר', 'מרץ', 'אפריל', 'מאי', 'יוני', 'יולי', 'אוגוסט', 'ספטמבר', 'אוקטובר', 'נובמבר', 'דצמבר'];
  function freeOn(d) { return Store.UNITS.filter(u => Store.avail(u.id, d).n > 0).length; }
  function renderMonth() {
    const first = V.month + '-01', t = U.today();
    const start = U.add(first, -U.dow(first));
    const n = Math.ceil((U.dow(first) + U.diff(first, addMonth(V.month, 1) + '-01')) / 7) * 7;
    const days = U.range(start, n);
    if (!V.sel || V.sel.slice(0, 7) !== V.month) V.sel = t.slice(0, 7) === V.month ? t : first;
    const [y, m] = V.month.split('-').map(Number);
    root.innerHTML = `
      <div class="ph"><h1>לוח תפוסה · חודש</h1><p>בכל יום: כמה יחידות פנויות. לחיצה על יום מציגה את כל היחידות שלו.</p></div>
      <div class="toolbar">
        <button class="pri" data-mnav="0">היום</button>
        <div class="nav"><button data-mnav="-1">חודש קודם</button><b class="mtitle">${MONTHS[m - 1]} ${y}</b><button data-mnav="1">חודש הבא</button></div>
        <div class="seg" role="group" aria-label="טווח"><button data-view="board">לוח שבועי</button><button class="on" data-view="month">חודש</button></div>
        <button class="save" data-new="1">+ הזמנה חדשה</button>
      </div>
      <div class="month">
        <div class="mgrid" role="grid" aria-label="${MONTHS[m - 1]} ${y}">
          ${U.DAYS_SHORT.map(d => `<div class="mh" role="columnheader">${d}</div>`).join('')}
          ${days.map(d => {
            const out = d.slice(0, 7) !== V.month, f = freeOn(d), h = U.holiday(d);
            const arr = Store.state.bookings.filter(b => Store.active(b) && b.kind === 'stay' && b.from === d).length;
            return `<button class="md${out ? ' out' : ''}${d === t ? ' today' : ''}${d === V.sel ? ' sel' : ''}${f === 0 ? ' full' : f <= 2 ? ' low' : ''}${U.dow(d) >= 5 ? ' we' : ''}" data-mday="${d}" role="gridcell" aria-label="${U.dayLabel(d)}: ${f} פנויות">
              <span class="dn">${+d.slice(8)}</span>${h ? `<small class="hol">${U.esc(h)}</small>` : ''}
              <span class="fr">${f === 0 ? 'מלא' : `${f} פנויות`}</span>${arr ? `<small class="arr">${arr} כניסות</small>` : ''}</button>`;
          }).join('')}
        </div>
        <aside class="mside card">${dayPanel(V.sel)}</aside>
      </div>
      <div class="legend"><span><i class="sw fr-ok"></i> יש פנויות</span><span><i class="sw fr-low"></i> 1–2 פנויות</span><span><i class="sw fr-full"></i> מלא</span></div>`;
  }
  function dayPanel(d) {
    const s = Store.dayStats(d), bs = Store.state.bookings.filter(b => Store.active(b) && b.kind !== 'block');
    const arrivals = bs.filter(b => b.kind === 'stay' && b.from === d), departures = bs.filter(b => b.kind === 'stay' && b.to === d);
    const meals = bs.filter(b => b.kind === 'meal' && b.from === d);
    return `<h2>${U.dayLabel(d)}${U.holiday(d) ? ' · ' + U.esc(U.holiday(d)) : ''}</h2>
      <p class="muted">תפוסה ${s.occ}/7 (${s.pct}%) · ${s.people} אנשים במתחם${Store.state.notes[d] ? ` · ${U.esc(Store.state.notes[d])}` : ''}</p>
      <ul class="dunits">${Store.UNITS.map(u => {
        const o = Store.occupant(u.id, d), a = Store.avail(u.id, d);
        if (o && o.kind === 'block') return `<li class="blk"><b>${U.esc(u.name)}</b><span>חסום: ${U.esc(o.guest.name)}</span></li>`;
        if (o) return `<li><b>${U.esc(u.name)}</b><button class="bar chip s-${o.source} st-${o.status}" data-bk="${o.id}"><span>${U.esc(o.guest.name)} · ${U.dm(o.from)}–${U.dm(o.to)}</span></button><small class="stp st-${o.status}">${U.esc(ST[o.status])}</small></li>`;
        return `<li class="free"><b>${U.esc(u.name)}</b><span>${a.state === 'closed' ? 'סגורה למכירה' : 'פנויה'}</span><button class="sm" data-newat="${u.id}|${d}">+ הזמנה</button></li>`;
      }).join('')}</ul>
      ${arrivals.length ? `<h3>כניסות</h3><ul class="dl">${arrivals.map(b => `<li><a href="#booking-${b.id}">${U.esc(b.guest.name)}</a> · יחידה ${b.unit || '?'} · ${U.esc(b.checkinTime || '')}</li>`).join('')}</ul>` : ''}
      ${departures.length ? `<h3>יציאות</h3><ul class="dl">${departures.map(b => `<li><a href="#booking-${b.id}">${U.esc(b.guest.name)}</a> · יחידה ${b.unit || '?'} · ${U.esc(b.checkoutTime || '')}</li>`).join('')}</ul>` : ''}
      ${meals.length ? `<h3>ללא לינה</h3><ul class="dl">${meals.map(b => `<li><a href="#booking-${b.id}">${U.esc(b.guest.name)}</a> · ${(+b.adults || 0) + (+b.children || 0)} אנשים</li>`).join('')}</ul>` : ''}`;
  }

  return { mount, render, moveTo };
})();
