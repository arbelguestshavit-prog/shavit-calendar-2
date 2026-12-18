/* Screen 1: prices & availability grid. */
const Prices = (() => {
  const V = { start: U.today(), days: 7, plan: 'direct', pending: {}, multi: false, sel: new Set(), showRules: (() => { try { return localStorage.getItem('shavit-prices-rules') === '1'; } catch (e) { return false; } })() };
  const PLAN = { direct: 'ישיר', booking: 'בוקינג' };
  const other = p => p === 'direct' ? 'booking' : 'direct';
  const RULES = ['closed', 'minNights', 'maxNights', 'cta', 'ctd'];
  let root;

  /* ---- values with unsaved changes layered on top ---- */
  const pk = (f, plan, u, d) => `${f}|${plan}|${u}|${d}`;
  const has = k => Object.prototype.hasOwnProperty.call(V.pending, k);
  function price(plan, u, d) {
    const k = pk('price', plan, u, d);
    if (has(k)) return V.pending[k];
    if (u === 0) {
      const o = Store.state.ov[plan][`0|${d}`];
      if (o && o.price != null) return o.price;
      return Store.UNITS.reduce((s, x) => s + price(plan, x.id, d), 0);
    }
    return Store.price(plan, u, d);
  }
  function extra(plan, u, d) { const k = pk('extra', plan, u, d); return has(k) ? V.pending[k] : Store.extra(plan, u, d); }
  function rule(u, d) {
    const r = Object.assign({}, Store.rule(u, d));
    for (const f of RULES) { const k = pk(f, '*', u, d); if (has(k)) r[f] = V.pending[k]; }
    return r;
  }
  const changed = (u, d) => Object.keys(V.pending).some(k => k.endsWith(`|${u}|${d}`));
  function set(f, plan, u, d, val) {
    const isRule = RULES.includes(f);
    const k = pk(f, isRule ? '*' : plan, u, d);
    const stored = f === 'price' ? Store.price(plan, u, d) : f === 'extra' ? Store.extra(plan, u, d) : Store.rule(u, d)[f];
    const same = f === 'minNights' ? (+val || 1) === (+stored || 1) : f === 'maxNights' ? (+val || 0) === (+stored || 0) : isRule ? !!val === !!stored : +val === +stored;
    if (val === undefined || same) delete V.pending[k]; else V.pending[k] = val;
  }

  /* ---- apply a change set to many cells (selection, bulk update) ---- */
  function applyTo(cells, ch) {
    let n = 0;
    for (const { u, d } of cells) {
      for (const plan of ch.plans || [V.plan]) {
        if (ch.priceSet != null) set('price', plan, u, d, ch.priceSet);
        if (ch.pricePct != null) set('price', plan, u, d, Math.round(price(plan, u, d) * (1 + ch.pricePct / 100) / 10) * 10);
        if (ch.extra != null && u !== 0) set('extra', plan, u, d, ch.extra);
      }
      for (const f of RULES) if (ch[f] != null) set(f, '*', u, d, ch[f]);
      n++;
    }
    return n;
  }

  // A price far from the current one is usually a typing mistake (9500 instead of 950), and it
  // would go straight to the channel manager: ask before saving.
  function oddPrices() {
    const odd = [];
    for (const k of Object.keys(V.pending)) {
      const [f, plan, u, d] = k.split('|');
      if (f !== 'price') continue;
      const now = Store.price(plan, +u, d), val = +V.pending[k];
      if ((now > 0 && (val > now * 3 || val < now / 3)) || (+u !== 0 && val > 20000)) odd.push({ plan, u: +u, d, now, val });
    }
    return odd;
  }
  async function saveAll(sure) {
    const keys = Object.keys(V.pending);
    if (!keys.length) { U.toast('אין שינויים לשמירה'); return; }
    const odd = sure ? [] : oddPrices();
    if (odd.length) {
      App.dialog('מחיר חריג, לבדוק לפני השמירה', `<p>${odd.length === 1 ? 'המחיר הזה שונה מאוד מהמחיר הנוכחי' : `${odd.length} מחירים שונים מאוד מהמחיר הנוכחי`}. אולי טעות הקלדה?</p>
        <ul>${odd.slice(0, 8).map(o => `<li>${o.u ? 'יחידה ' + o.u : 'כל המתחם'} · ${U.dayLabel(o.d)} · מחיר ${PLAN[o.plan]}: <b>${U.money(o.val)}</b> במקום ${U.money(o.now)}</li>`).join('')}${odd.length > 8 ? `<li>ועוד ${odd.length - 8}</li>` : ''}</ul>
        <p class="muted">אחרי השמירה המחיר נשלח גם לבוקינג. אפשר לסגור ולתקן, או לשמור כך.</p>`,
        [{ label: 'המחירים נכונים, לשמור', cls: 'danger', fn: () => { saveAll(true); return true; } }]);
      return;
    }
    const S = Store.state;
    const touched = new Map();
    for (const k of keys) {
      const [f, plan, u, d] = k.split('|');
      const val = V.pending[k];
      const ck = `${u}|${d}`;
      if (f === 'price' || f === 'extra') {
        const o = S.ov[plan][ck] || (S.ov[plan][ck] = {});
        o[f] = val === '' ? null : +val;
      } else {
        const r = S.rules[ck] || (S.rules[ck] = {});
        r[f] = f === 'minNights' || f === 'maxNights' ? (+val > (f === 'minNights' ? 1 : 0) ? +val : null) : val;
      }
      if (u !== '0' && (plan === 'booking' || plan === '*')) touched.set(ck, { u: +u, d });
    }
    V.pending = {};
    Store.save();
    render();
    U.toast(`נשמרו ${keys.length} שינויים`, 'ok');
    if (touched.size) {
      const changes = [...touched.values()].map(({ u, d }) => {
        return Store.channelDay(u, d);
      });
      await Mock.beds24.pushCalendar(changes);
      U.toast(Store.remote && Store.channel && Store.channel.mode !== 'mock' ? `${changes.length} ימים נשלחים ל-Beds24` : `עודכנו ${changes.length} ימים בבוקינג (מדומה, דרך Beds24)`);
    }
  }

  /* ---- render ---- */
  function cell(u, d) {
    const r = rule(u, d);
    const a = Store.avail(u, d, r);
    const p = price(V.plan, u, d), alt = price(other(V.plan), u, d);
    const closedNow = u === 0 ? a.state === 'closed' : (r.closed || a.block);
    const chg = changed(u, d), sel = V.sel.has(`${u}|${d}`);
    const tags = [];
    if (r.minNights > 1) tags.push(`<span class="tag">מינ׳ ${r.minNights}</span>`);
    if (r.cta) tags.push('<span class="tag">אין כניסה</span>');
    if (r.ctd) tags.push('<span class="tag">אין יציאה</span>');
    if (r.maxNights > 0) tags.push(`<span class="tag">מקס׳ ${r.maxNights}</span>`);
    const avCls = a.state === 'free' ? 'g' : a.state === 'booked' ? 'r' : 'k';
    const avTxt = a.state === 'free' ? 'פנוי' : a.state === 'booked' ? 'תפוס' : 'סגור';
    const id = `p-${u}-${d}`;
    return `<td class="pc${chg ? ' chg' : ''}${closedNow && u !== 0 ? ' closed' : ''}${sel ? ' sel' : ''}" data-u="${u}" data-d="${d}">
      <input class="pr" id="${id}" type="text" inputmode="numeric" value="${U.money(p)}" aria-label="מחיר ${PLAN[V.plan]} ${u ? 'יחידה ' + u : 'כל המתחם'} ${U.dm(d)}">
      <div class="alt" data-s="${other(V.plan) === 'booking' ? 'B' : 'ישיר'}"><span class="altl">${PLAN[other(V.plan)]}</span> ${U.money(alt)}</div>
      ${V.showRules && u !== 0 ? ruleCtrls(u, d, r) : tags.length ? `<div class="tags">${tags.join('')}</div>` : ''}
      <div class="cr">
        <span class="av ${avCls}" title="${avTxt}">${a.n}</span>
        ${chg ? '<span class="chgl">שונה</span>' : ''}
        ${u === 0 ? '<span class="auto">אוטומטי</span>' : ''}
        <label class="cl"><input type="checkbox" class="clc" ${closedNow ? 'checked' : ''} ${(u === 0 && a.auto) || a.block ? 'disabled' : ''}> סגור</label>
      </div>
    </td>`;
  }

  // Restrictions edited right in the cell: no check-in, no check-out, minimum and maximum nights.
  function ruleCtrls(u, d, r) {
    const k = f => `data-rf="${f}" aria-label="${{ cta: 'אין כניסה', ctd: 'אין יציאה', minNights: 'מינימום לילות', maxNights: 'מקסימום לילות' }[f]} יחידה ${u} ${U.dm(d)}"`;
    return `<div class="rc">
      <label class="${r.cta ? 'on' : ''}" title="אין כניסה (צ׳ק-אין) ביום הזה"><input type="checkbox" ${k('cta')} ${r.cta ? 'checked' : ''}> אין כניסה</label>
      <label class="${r.ctd ? 'on' : ''}" title="אין יציאה (צ׳ק-אאוט) ביום הזה"><input type="checkbox" ${k('ctd')} ${r.ctd ? 'checked' : ''}> אין יציאה</label>
      <label class="num ${r.minNights > 1 ? 'on' : ''}" title="מינימום לילות לכניסה ביום הזה${r.minFromPeriod ? ' (מהמחירון)' : ''}">מינ׳<input type="number" min="1" inputmode="numeric" ${k('minNights')} value="${r.minNights || 1}"></label>
      <label class="num ${r.maxNights > 0 ? 'on' : ''}" title="מקסימום לילות לכניסה ביום הזה. ריק = בלי הגבלה">מקס׳<input type="number" min="0" inputmode="numeric" ${k('maxNights')} value="${r.maxNights || ''}" placeholder="–"></label>
    </div>`;
  }

  // The 7-day view is a strip of a whole month (31 days) scrolled sideways: 4 days on the screen of a
  // phone, 7 on a computer, units fixed at the side (as on the occupancy board).
  const STRIP = 31;
  const isPhone = () => matchMedia('(max-width:600px)').matches;
  const perScreen = () => isPhone() ? 4 : 7;
  const isStrip = () => V.days === 7;
  let stripPos = null; // where the strip was scrolled to, kept when the screen redraws after an edit

  function render() {
    const strip = isStrip();
    const old = root.querySelector('.gridwrap');
    if (strip && old && stripPos && stripPos.start === V.start) stripPos.x = old.scrollLeft;
    const keep = strip && stripPos && stripPos.start === V.start ? stripPos.x : 0;
    const days = U.range(V.start, strip ? STRIP : V.days);
    const t = U.today();
    const nPend = Object.keys(V.pending).length;
    const head = days.map(d => {
      const h = U.holiday(d);
      return `<th class="${d === t ? 'today' : ''}${U.dow(d) >= 5 ? ' we' : ''}"><b>${V.days > 7 ? U.DAYS_SHORT[U.dow(d)] + ' ' + U.dm(d) : U.dayLabel(d)}</b>${d === t || h ? `<small>${[h, d === t ? 'היום' : ''].filter(Boolean).join(' · ')}</small>` : ''}</th>`;
    }).join('');
    const rowUnits = [...Store.UNITS, Store.WHOLE];
    // The end of the strip: one tall cell beside all the rows with "next month" and "today".
    const endCell = `<td class="send" rowspan="${rowUnits.length}"><button data-nav="1">לחודש הבא ←</button><button class="ghost" data-nav="0">היום</button></td>`;
    const rows = rowUnits.map((u, ri) =>
      `<tr class="${u.id === 0 ? 'whole' : ''}"><th class="un" scope="row"><b>${U.esc(u.name)}</b><small>${U.esc(u.type)}</small></th>${days.map(d => cell(u.id, d)).join('')}${strip && ri === 0 ? endCell : ''}</tr>`).join('');

    root.innerHTML = `
      <div class="ph"><h1>מחירים וזמינות</h1><p>כל היחידות לפי ימים. המחירים כוללים מע״מ.${Mock.off ? '' : ' נתונים לדוגמה בלבד.'}</p></div>
      <div class="toolbar">
        <button class="pri" data-nav="0">היום</button>
        <div class="seg" role="group" aria-label="מחירון">
          <button data-plan="direct" class="${V.plan === 'direct' ? 'on' : ''}">עריכת מחיר ישיר (בוט)</button>
          <button data-plan="booking" class="${V.plan === 'booking' ? 'on' : ''}">מחיר בוקינג</button>
        </div>
        <div class="nav">
          ${strip && !isPhone() ? '<button data-step="-1">שבוע קודם</button>' : ''}<button data-nav="-1">חודש קודם</button>
          <label class="range"><span id="p-rng">${U.DAYS[U.dow(days[0])]} ${U.dm(days[0])} עד ${U.DAYS[U.dow(days.at(-1))]} ${U.dmy(days.at(-1))}</span><input type="date" id="p-start" value="${V.start}" aria-label="מתאריך"></label>
          <button data-nav="1">חודש הבא</button>${strip && !isPhone() ? '<button data-step="1">שבוע הבא</button>' : ''}
        </div>
        <div class="seg" role="group" aria-label="טווח">
          <button data-days="7" class="${V.days === 7 ? 'on' : ''}">7 ימים</button>
          <button data-days="31" class="${V.days === 31 ? 'on' : ''}">31 ימים</button>
        </div>
        <div class="savebox">
          ${nPend ? '<button class="ghost" data-act="discard">ביטול שינויים</button>' : ''}
          <button class="save" data-act="save">שמירה${nPend ? ` (${nPend})` : ''}</button>
        </div>
      </div>
      <div class="scroll gridwrap${strip ? ' strip' : ''}"><table class="pgrid ${V.days > 7 || (strip && isPhone()) ? 'wide' : ''} ${V.multi ? 'multi' : ''}${strip ? ' strip' : ''}" style="--n:${days.length + (strip ? 1 : 0)}">
        <thead><tr><th class="un">יחידה</th>${head}${strip ? '<th class="send"></th>' : ''}</tr></thead><tbody>${rows}</tbody></table></div>
      <div class="below">
        <button class="out" data-act="bulk">עדכון גורף</button>
        <button class="out" data-act="periods">מחירונים בין תאריכים</button>
        <button class="out" data-act="whole">מחיר לכל המתחם</button>
        <button class="out ${V.showRules ? 'on' : ''}" data-act="rules">${V.showRules ? 'הסתרת הגבלות בתאים' : 'הצגת הגבלות בתאים'}</button>
        <button class="out ${V.multi ? 'on' : ''}" data-act="multi">${V.multi ? 'סיום בחירה מרובה' : 'בחירה מרובה'}</button>
        <span class="hint">${V.multi ? 'לוחצים על תאים כדי לסמן אותם, ואז קובעים מחיר או סוגרים לכולם' : 'בכל תא: סגור למכירה, אין כניסה, אין יציאה, מינימום ומקסימום לילות. לחיצה על שטח ריק בתא פותחת את כל ההגדרות של היום'}</span>
      </div>
      ${V.multi && V.sel.size ? selBar() : ''}
      <div class="legend">
        <span><i class="av g">1</i> פנוי למכירה</span><span><i class="av r">0</i> תפוס</span><span><i class="av k">0</i> סגור למכירה</span>
        <span><i class="sw chg"></i> שינוי שעוד לא נשמר</span><span>מינ׳/מקס׳ = מינימום/מקסימום לילות לכניסה ביום הזה</span><span class="muted">${Store.remote && Store.channel && Store.channel.mode === 'live' ? '״שמירה״ שולחת את השינויים ל-Beds24. מחובר ל-Beds24, עדיין לא לבוקינג' : '״שמירה״ שולחת את השינויים גם לבוקינג (כרגע מדומה)'}</span>
      </div>`;
    if (strip) armStrip(days, keep);
  }
  function armStrip(days, keep) {
    const w = root.querySelector('.gridwrap'), rng = root.querySelector('#p-rng');
    stripPos = { start: V.start, x: keep };
    if (keep) w.scrollLeft = keep;
    let raf = 0;
    const show = () => {
      raf = 0;
      stripPos = { start: V.start, x: w.scrollLeft };
      const cell = w.querySelector('thead th:not(.un)'), cw = cell ? cell.getBoundingClientRect().width : 0;
      if (!cw || !rng) return;
      const i = Math.max(0, Math.min(days.length - 1, Math.round(Math.abs(w.scrollLeft) / cw)));
      const j = Math.min(days.length - 1, i + perScreen() - 1);
      rng.textContent = `${U.DAYS[U.dow(days[i])]} ${U.dm(days[i])} עד ${U.DAYS[U.dow(days[j])]} ${U.dmy(days[j])}`;
    };
    w.addEventListener('scroll', () => { if (!raf) raf = requestAnimationFrame(show); }, { passive: true });
    show();
  }
  // "שבוע הבא/קודם" on a computer: slide one screen (7 days); past the end, the next/previous month.
  function stepStrip(dir) {
    const w = root.querySelector('.gridwrap'), cell = w && w.querySelector('thead th:not(.un)');
    if (!cell) return;
    const rtl = getComputedStyle(w).direction === 'rtl';
    const cw = cell.getBoundingClientRect().width, max = w.scrollWidth - w.clientWidth, at = Math.abs(w.scrollLeft);
    if (dir > 0 && at >= max - 2) { stripPos = null; V.start = U.add(V.start, STRIP); render(); return; }
    if (dir < 0 && at <= 2) {
      stripPos = null; V.start = U.add(V.start, -STRIP); render();
      const w2 = root.querySelector('.gridwrap'); w2.scrollLeft = (rtl ? -1 : 1) * (w2.scrollWidth - w2.clientWidth);
      return;
    }
    const target = Math.max(0, Math.min(max, Math.round(at / cw) * cw + dir * 7 * cw));
    w.scrollTo({ left: rtl ? -target : target, behavior: 'smooth' });
  }

  function selBar() {
    return `<div class="selbar" role="region" aria-label="פעולות על תאים מסומנים">
      <b>נבחרו ${V.sel.size} תאים</b>
      <label>מחיר <input type="number" id="sb-price" inputmode="numeric" placeholder="₪"></label><button data-sb="price">קבע</button>
      <label>שינוי <input type="number" id="sb-pct" inputmode="numeric" placeholder="%"></label><button data-sb="pct">החל</button>
      <button data-sb="close">סגירה למכירה</button><button data-sb="open">פתיחה</button>
      <button data-sb="cta1">אין כניסה</button><button data-sb="cta0">לאפשר כניסה</button>
      <button data-sb="ctd1">אין יציאה</button><button data-sb="ctd0">לאפשר יציאה</button>
      <label>מינ׳ לילות <input type="number" id="sb-min" min="1" inputmode="numeric"></label><button data-sb="min">קבע</button>
      <label>מקס׳ לילות <input type="number" id="sb-max" min="0" inputmode="numeric" placeholder="0 = בלי"></label><button data-sb="max">קבע</button>
      <button class="ghost" data-sb="clear">ניקוי בחירה</button></div>`;
  }

  /* ---- dialogs ---- */
  function cellDialog(u, d) {
    const r = rule(u, d);
    const name = u ? `יחידה ${u}` : 'כל המתחם';
    const dl = App.dialog(`${name} · ${U.dayLabel(d)}`, `
      <div class="fgrid">
        <label>מחיר ישיר (בוט)<input type="number" id="cd-pd" value="${price('direct', u, d)}"></label>
        <label>מחיר בוקינג<input type="number" id="cd-pb" value="${price('booking', u, d)}"></label>
        ${u ? `<label>אדם נוסף ללילה, ישיר<input type="number" id="cd-ed" value="${extra('direct', u, d)}"></label>
        <label>אדם נוסף ללילה, בוקינג<input type="number" id="cd-eb" value="${extra('booking', u, d)}"></label>
        <label>מינימום לילות<input type="number" min="1" id="cd-min" value="${r.minNights || 1}"></label>
        <label>מקסימום לילות<input type="number" min="0" id="cd-max" value="${r.maxNights || ''}" placeholder="בלי הגבלה"></label>` : ''}
      </div>
      ${u ? `<div class="checks">
        <label><input type="checkbox" id="cd-cta" ${r.cta ? 'checked' : ''}> אין כניסה ביום הזה (CTA)</label>
        <label><input type="checkbox" id="cd-ctd" ${r.ctd ? 'checked' : ''}> אין יציאה ביום הזה (CTD)</label>
        <label><input type="checkbox" id="cd-cl" ${r.closed ? 'checked' : ''}> סגור למכירה</label></div>` : '<p class="muted">המתחם כולו נסגר אוטומטית כשיש הזמנה באחת היחידות. המחיר המוצג הוא סכום היחידות, אפשר לקבוע מחיר אחר.</p>'}
      <p class="muted">${Store.period(d) ? 'מחירון: ' + U.esc(Store.period(d).name) : ''}</p>`,
      [{ label: 'עדכון', cls: 'pri', fn: () => {
        const q = id => dl.querySelector(id);
        set('price', 'direct', u, d, +q('#cd-pd').value);
        set('price', 'booking', u, d, +q('#cd-pb').value);
        if (u) {
          set('extra', 'direct', u, d, +q('#cd-ed').value);
          set('extra', 'booking', u, d, +q('#cd-eb').value);
          const m = +q('#cd-min').value; set('minNights', '*', u, d, m || 1); set('maxNights', '*', u, d, +q('#cd-max').value || 0);
          set('cta', '*', u, d, q('#cd-cta').checked); set('ctd', '*', u, d, q('#cd-ctd').checked); set('closed', '*', u, d, q('#cd-cl').checked);
        }
        render(); return true;
      } }]);
  }

  function bulkDialog() {
    const t = V.start;
    const dl = App.dialog('עדכון גורף לטווח תאריכים', `
      <fieldset><legend>יחידות</legend><div class="checks row">
        ${[...Store.UNITS, Store.WHOLE].map(u => `<label><input type="checkbox" name="bu" value="${u.id}" ${u.id ? 'checked' : ''}> ${U.esc(u.name)}</label>`).join('')}</div></fieldset>
      <div class="fgrid">
        <label>מתאריך<input type="date" id="bk-from" value="${t}"></label>
        <label>עד תאריך (כולל)<input type="date" id="bk-to" value="${U.add(t, 30)}"></label>
      </div>
      <fieldset><legend>ימים בשבוע</legend><div class="checks row">
        ${U.DAYS.map((n, i) => `<label><input type="checkbox" name="bw" value="${i}" checked> ${n}</label>`).join('')}</div></fieldset>
      <div class="fgrid">
        <label>מחירון<select id="bk-plan"><option value="cur">${PLAN[V.plan]} (המוצג)</option><option value="direct">ישיר</option><option value="booking">בוקינג</option><option value="both">שניהם</option></select></label>
        <label>מחיר<select id="bk-pm"><option value="">ללא שינוי</option><option value="set">קביעת מחיר</option><option value="pct">שינוי באחוזים</option></select></label>
        <label>ערך (₪ או %)<input type="number" id="bk-pv"></label>
        <label>אדם נוסף ללילה (₪)<input type="number" id="bk-ex" placeholder="ללא שינוי"></label>
        <label>מינימום לילות<input type="number" min="1" id="bk-min" placeholder="ללא שינוי"></label>
        <label>מקסימום לילות<input type="number" min="0" id="bk-max" placeholder="ללא שינוי (0 = בלי)"></label>
        <label>סגור למכירה<select id="bk-cl"><option value="">ללא שינוי</option><option value="1">לסגור</option><option value="0">לפתוח</option></select></label>
        <label>כניסה (CTA)<select id="bk-cta"><option value="">ללא שינוי</option><option value="1">לחסום כניסה</option><option value="0">לאפשר כניסה</option></select></label>
        <label>יציאה (CTD)<select id="bk-ctd"><option value="">ללא שינוי</option><option value="1">לחסום יציאה</option><option value="0">לאפשר יציאה</option></select></label>
      </div><p class="muted">השינויים יסומנו בצהוב בטבלה ויישמרו רק בלחיצה על ״שמירה״.</p>`,
      [{ label: 'החלה על הטווח', cls: 'pri', fn: () => {
        const q = id => dl.querySelector(id);
        const units = [...dl.querySelectorAll('[name=bu]:checked')].map(x => +x.value);
        const wd = new Set([...dl.querySelectorAll('[name=bw]:checked')].map(x => +x.value));
        const from = q('#bk-from').value, to = q('#bk-to').value;
        if (!from || !to || to < from) { U.toast('טווח תאריכים לא תקין', 'err'); return false; }
        if (U.diff(from, to) > 400) { U.toast('אפשר עד 400 ימים בכל עדכון', 'err'); return false; }
        const pl = q('#bk-plan').value;
        const ch = { plans: pl === 'cur' ? [V.plan] : pl === 'both' ? ['direct', 'booking'] : [pl] };
        const pm = q('#bk-pm').value, pv = q('#bk-pv').value;
        if (pm === 'set' && pv !== '') ch.priceSet = +pv;
        if (pm === 'pct' && pv !== '') ch.pricePct = +pv;
        if (q('#bk-ex').value !== '') ch.extra = +q('#bk-ex').value;
        if (q('#bk-min').value !== '') ch.minNights = +q('#bk-min').value;
        if (q('#bk-max').value !== '') ch.maxNights = +q('#bk-max').value;
        for (const [f, id] of [['closed', '#bk-cl'], ['cta', '#bk-cta'], ['ctd', '#bk-ctd']]) if (q(id).value !== '') ch[f] = q(id).value === '1';
        const cells = [];
        for (const d of U.range(from, U.diff(from, to) + 1)) if (wd.has(U.dow(d))) for (const u of units) cells.push({ u, d });
        const n = applyTo(cells, ch);
        render();
        U.toast(`עודכנו ${n} תאים. לא לשכוח ללחוץ ״שמירה״`, 'ok');
        return true;
      } }]);
  }

  function periodsDialog() {
    const S = Store.state;
    const list = () => S.periods.map((p, i) => `<li><span><b>${U.esc(p.name)}</b> <small>${U.dmy(p.from)} עד ${U.dmy(p.to)}</small></span>
      <span><button data-pe="${i}">עריכה</button>${i ? `<button class="ghost" data-pd="${i}">מחיקה</button>` : ''}</span></li>`).join('');
    const dl = App.dialog('מחירונים לפי טווחי תאריכים', `<p class="muted">מחירון מאוחר ברשימה גובר על מוקדם. מחיר או כלל שנקבעו ידנית בתא גוברים על כל המחירונים. בכל מחירון אפשר לקבוע גם מינימום לילות, מחיר בוקינג באחוזים מעל הישיר והנחה לשהות ארוכה.</p><ul class="plist">${list()}</ul>`,
      [{ label: 'מחירון חדש', cls: 'pri', fn: () => { editPeriod(null); return true; } }]);
    dl.addEventListener('click', e => {
      const ed = e.target.closest('[data-pe]'), del = e.target.closest('[data-pd]');
      if (ed) { dl.close(); editPeriod(+ed.dataset.pe); }
      if (del) { S.periods.splice(+del.dataset.pd, 1); Store.save(); dl.querySelector('.plist').innerHTML = list(); render(); U.toast('המחירון נמחק'); }
    });
  }

  function editPeriod(i) {
    const S = Store.state;
    const p = i == null ? U.clone(S.periods[0]) : S.periods[i];
    if (i == null) { p.id = U.uid('p'); p.name = 'מחירון חדש'; p.from = V.start; p.to = U.add(V.start, 30); }
    const rows = Store.UNITS.map(u => `<tr><th>${U.esc(u.name)}</th>${['direct', 'booking'].map(pl => p.prices[u.id][pl].map((v, k) => `<td><input type="number" data-pp="${u.id}|${pl}|${k}" value="${v}" aria-label="${u.name} ${PLAN[pl]}"></td>`).join('')).join('')}</tr>`).join('');
    const dl = App.dialog(i == null ? 'מחירון חדש' : 'עריכת מחירון', `
      <div class="fgrid">
        <label>שם<input id="pe-name" value="${U.esc(p.name)}"></label>
        <label>מתאריך<input type="date" id="pe-from" value="${p.from}"></label>
        <label>עד תאריך (כולל)<input type="date" id="pe-to" value="${p.to}"></label>
        <label>אדם נוסף, ישיר<input type="number" id="pe-ed" value="${p.extra.direct}"></label>
        <label>אדם נוסף, בוקינג<input type="number" id="pe-eb" value="${p.extra.booking}"></label>
        <label>מחיר בוקינג = ישיר + %<input type="number" id="pe-bpct" value="${p.bookingPct ?? ''}" placeholder="ריק = לפי הטבלה"></label>
      </div>
      <fieldset><legend>מינימום לילות לכניסה ביום (ברירת מחדל של המחירון)</legend><div class="fgrid">
        ${['א׳–ד׳, ש׳', 'חמישי', 'שישי'].map((n, k) => `<label>${n}<input type="number" min="1" id="pe-mn${k}" value="${(p.minNights || [])[k] || 1}"></label>`).join('')}</div></fieldset>
      <fieldset><legend>הנחה לשהות ארוכה (מחירון ישיר)</legend><div class="fgrid">
        ${[0, 1].map(k => `<label>מ-__ לילות<input type="number" min="2" id="pe-ln${k}" value="${((p.los || [])[k] || {}).nights || ''}"></label><label>הנחה %<input type="number" min="0" max="90" id="pe-lp${k}" value="${((p.los || [])[k] || {}).pct || ''}"></label>`).join('')}</div></fieldset>
      <div class="scroll"><table class="ptable"><thead>
        <tr><th></th><th colspan="3">ישיר (בוט)</th><th colspan="3">בוקינג</th></tr>
        <tr><th>יחידה</th><th>א׳–ד׳, ש׳</th><th>חמישי</th><th>שישי</th><th>א׳–ד׳, ש׳</th><th>חמישי</th><th>שישי</th></tr></thead>
        <tbody>${rows}</tbody></table></div>`,
      [{ label: 'שמירת מחירון', cls: 'pri', fn: async () => {
        const q = id => dl.querySelector(id);
        p.name = q('#pe-name').value || 'מחירון'; p.from = q('#pe-from').value; p.to = q('#pe-to').value;
        if (!p.from || !p.to || p.to < p.from) { U.toast('טווח תאריכים לא תקין', 'err'); return false; }
        p.extra = { direct: +q('#pe-ed').value, booking: +q('#pe-eb').value };
        p.bookingPct = q('#pe-bpct').value === '' ? null : +q('#pe-bpct').value;
        p.minNights = [0, 1, 2].map(k => Math.max(1, +q('#pe-mn' + k).value || 1));
        p.los = [0, 1].map(k => ({ nights: +q('#pe-ln' + k).value, pct: +q('#pe-lp' + k).value })).filter(x => x.nights > 1 && x.pct > 0);
        for (const inp of dl.querySelectorAll('[data-pp]')) { const [u, pl, k] = inp.dataset.pp.split('|'); p.prices[u][pl][+k] = +inp.value; }
        if (i == null) S.periods.push(p);
        Store.save(); render();
        U.toast('המחירון נשמר', 'ok');
        const days = U.range(p.from, Math.min(U.diff(p.from, p.to) + 1, 60)).filter(d => d >= U.today());
        if (days.length) Mock.beds24.pushCalendar(days.flatMap(d => Store.UNITS.map(u => ({ unit: u.id, date: d, price: Store.price('booking', u.id, d) }))));
        return true;
      } }]);
  }

  /* ---- events ---- */
  function mount(el) {
    root = el;
    render();
    root.addEventListener('click', e => {
      const b = e.target.closest('button');
      if (b) {
        if (b.dataset.plan) { V.plan = b.dataset.plan; render(); }
        else if (b.dataset.days) { V.days = +b.dataset.days; render(); }
        else if (b.dataset.step) stepStrip(+b.dataset.step);
        else if (b.dataset.nav) { stripPos = null; V.start = b.dataset.nav === '0' ? U.today() : U.add(V.start, +b.dataset.nav * (isStrip() ? STRIP : V.days)); render(); }
        else if (b.dataset.act === 'save') saveAll();
        else if (b.dataset.act === 'discard') { V.pending = {}; render(); U.toast('השינויים בוטלו'); }
        else if (b.dataset.act === 'bulk') bulkDialog();
        else if (b.dataset.act === 'periods') periodsDialog();
        else if (b.dataset.act === 'whole') wholeDialog();
        else if (b.dataset.act === 'rules') { V.showRules = !V.showRules; try { localStorage.setItem('shavit-prices-rules', V.showRules ? '1' : '0'); } catch (e) { /* private mode */ } render(); }
        else if (b.dataset.act === 'multi') { V.multi = !V.multi; V.sel.clear(); render(); }
        else if (b.dataset.sb) selAction(b.dataset.sb);
        return;
      }
      const td = e.target.closest('td.pc');
      if (!td || e.target.closest('input,label')) return;
      const u = +td.dataset.u, d = td.dataset.d;
      if (V.multi || e.ctrlKey || e.metaKey) {
        if (!V.multi) V.multi = true;
        const k = `${u}|${d}`; V.sel.has(k) ? V.sel.delete(k) : V.sel.add(k); render();
      } else cellDialog(u, d);
    });
    root.addEventListener('focusin', e => { if (e.target.matches('.pr')) { e.target.value = String(price(V.plan, +e.target.closest('td').dataset.u, e.target.closest('td').dataset.d)); e.target.select(); } });
    root.addEventListener('keydown', e => { if (e.target.matches('.pr') && e.key === 'Enter') e.target.blur(); });
    root.addEventListener('change', e => {
      const td = e.target.closest('td.pc');
      if (e.target.id === 'p-start' && e.target.value) { V.start = e.target.value; render(); return; }
      if (!td) return;
      const u = +td.dataset.u, d = td.dataset.d;
      if (e.target.matches('.pr')) {
        const txt = String(e.target.value).replace(/[₪,\s]/g, '');
        const v = /^\d+(\.\d+)?$/.test(txt) ? +txt : 0; // a minus sign or letters make the price invalid, instead of being dropped silently
        if (!v) { U.toast('מחיר לא תקין', 'err'); render(); return; }
        set('price', V.plan, u, d, v);
      } else if (e.target.matches('.clc')) set('closed', '*', u, d, e.target.checked);
      else if (e.target.dataset.rf) {
        const f = e.target.dataset.rf;
        if (f === 'cta' || f === 'ctd') set(f, '*', u, d, e.target.checked);
        else {
          const v = Math.max(0, Math.round(+e.target.value || 0));
          const minN = f === 'minNights' ? v : +rule(u, d).minNights || 1, maxN = f === 'maxNights' ? v : +rule(u, d).maxNights || 0;
          if (maxN && maxN < minN) { U.toast('המקסימום קטן מהמינימום', 'err'); render(); return; }
          set(f, '*', u, d, f === 'minNights' ? (v || 1) : v);
        }
      }
      const id = document.activeElement && document.activeElement.id;
      render();
      if (id && id !== e.target.id) { const n = document.getElementById(id); if (n) n.focus(); }
    });
  }

  function selAction(a) {
    const cells = [...V.sel].map(k => { const [u, d] = k.split('|'); return { u: +u, d }; });
    const q = id => root.querySelector(id);
    if (a === 'clear') { V.sel.clear(); render(); return; }
    let ch = {};
    if (a === 'price') { const v = +q('#sb-price').value; if (!v) return U.toast('צריך להקליד מחיר', 'err'); ch.priceSet = v; }
    if (a === 'pct') { const v = +q('#sb-pct').value; if (!v) return U.toast('צריך להקליד אחוז', 'err'); ch.pricePct = v; }
    if (a === 'close') ch.closed = true;
    if (a === 'open') ch.closed = false;
    if (a === 'cta1' || a === 'cta0') ch.cta = a === 'cta1';
    if (a === 'ctd1' || a === 'ctd0') ch.ctd = a === 'ctd1';
    if (a === 'min') { const v = +q('#sb-min').value; if (!(v >= 1)) return U.toast('צריך מספר לילות', 'err'); ch.minNights = v; }
    if (a === 'max') { if (q('#sb-max').value === '') return U.toast('צריך מספר לילות (0 = בלי הגבלה)', 'err'); ch.maxNights = +q('#sb-max').value; }
    applyTo(cells, ch);
    render();
    U.toast(`עודכנו ${cells.length} תאים. לא לשכוח ״שמירה״`, 'ok');
  }

  // "כל המתחם" can have its own nightly price. Empty = the sum of the seven units.
  function wholeDialog() {
    const w = Store.state.settings.wholePrice || [], d = U.today();
    const sum = Store.UNITS.reduce((s, u) => s + Store.price('direct', u.id, d), 0);
    const f = (i, l) => `<label>${l}<input type="number" min="0" inputmode="numeric" id="wp-${i}" value="${+w[i] || ''}" placeholder="סכום היחידות"></label>`;
    const dl = App.dialog('מחיר לכל המתחם', `<p>מחיר ללילה כשמזמינים את כל 7 היחידות יחד, במחירון הישיר. שדה ריק: סכום המחירים של כל היחידות (היום זה ${U.money(sum)}).</p>
      <div class="fgrid">${f(0, 'לילה רגיל (א׳–ד׳, מוצ״ש)')}${f(1, 'ליל חמישי')}${f(2, 'ליל שישי')}</div>
      <p class="muted">מחיר שהוקלד בטבלה לתאריך מסוים בשורת ״כל המתחם״ גובר על המחיר הזה. הזמנות קיימות לא משתנות.</p>`,
      [{ label: 'שמירה', cls: 'pri', fn: () => {
        const v = [0, 1, 2].map(i => Math.max(0, +dl.querySelector('#wp-' + i).value || 0));
        Store.state.settings.wholePrice = v.some(Boolean) ? v : null;
        Store.save(); render(); U.toast(v.some(Boolean) ? 'המחיר לכל המתחם נשמר' : 'כל המתחם חזר לסכום היחידות', 'ok'); return true;
      } }]);
  }

  return { mount, render: () => render(), discard() { V.pending = {}; }, get pendingCount() { return Object.keys(V.pending).length; } };
})();
