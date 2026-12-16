/* Screen "סוכנים ובוטים": keys for bots and agents (shavit-bot, Claude, ...), their permissions,
   revoking a key, and the log of everything they did. The server side is server/agents.js. */
const AgentsUI = (() => {
  const ACTIONS = {
    get_info: 'פרטי המקום', check_availability: 'בדיקת זמינות ומחיר', get_calendar: 'לוח ימים', list_bookings: 'רשימת הזמנות',
    get_booking: 'צפייה בהזמנה', find_guest: 'חיפוש אורח', create_booking: 'יצירת הזמנה', update_booking: 'שינוי הזמנה', cancel_booking: 'ביטול הזמנה',
  };
  const SCOPE_WORDS = { read: 'צפייה', book: 'יצירת הזמנה', edit: 'שינוי הזמנה', cancel: 'ביטול' };
  let el = null;
  const when = iso => { if (!iso) return '—'; const d = new Date(iso); return isNaN(d) ? iso : d.toLocaleString('he-IL', { timeZone: 'Asia/Jerusalem', day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit' }); };

  function mount(node) {
    el = node;
    el.addEventListener('submit', async e => {
      if (e.target.id !== 'ag-new') return;
      e.preventDefault();
      const f = new FormData(e.target);
      const scopes = f.getAll('scope');
      try {
        const r = await Store.api('POST', '/api/agent-keys', { name: f.get('name'), scopes });
        showKey(r.key, r.secret);
        render();
      } catch (err) { U.toast(err.message, 'err'); }
    });
    el.addEventListener('click', e => {
      const rv = e.target.closest('[data-revoke]');
      if (rv) {
        App.dialog('ביטול מפתח', `<p>לבטל את המפתח של <b>${U.esc(rv.dataset.name)}</b>? מהרגע הזה הסוכן לא יוכל להיכנס ליומן. אי אפשר להחזיר מפתח שבוטל, אבל אפשר ליצור לו מפתח חדש.</p>`,
          [{ label: 'ביטול המפתח', cls: 'danger', fn: async () => { try { await Store.api('POST', `/api/agent-keys/${rv.dataset.revoke}/revoke`, {}); U.toast('המפתח בוטל', 'ok'); render(); return true; } catch (err) { U.toast(err.message, 'err'); return false; } } }]);
      }
      const p = e.target.closest('[data-preset]');
      if (p) { const want = p.dataset.preset.split(','); el.querySelectorAll('#ag-new input[name=scope]').forEach(c => { c.checked = want.includes(c.value); }); const n = el.querySelector('#ag-new input[name=name]'); if (!n.value) n.value = p.dataset.label; }
    });
  }

  function copyBtn(text, label = 'העתקה') {
    return `<button type="button" class="ghost" onclick="navigator.clipboard.writeText(${U.esc(JSON.stringify(text))}).then(()=>U.toast('הועתק','ok'))">${label}</button>`;
  }
  function showKey(key, secret) {
    const base = location.origin;
    App.dialog(`המפתח של ${key.name}`, `
      <p class="msg warn"><b>המפתח מוצג עכשיו בפעם היחידה.</b> העתיקו אותו ושמרו אותו במקום בטוח (למשל בהגדרות של הבוט). אם הוא ילך לאיבוד, מבטלים ויוצרים חדש.</p>
      <p><code dir="ltr" class="agkey">${U.esc(secret)}</code></p><div class="btns">${copyBtn(secret, 'העתקת המפתח')}</div>
      <h3>איך מחברים</h3>
      <p><b>בוט וואטסאפ או כל תוכנה:</b> הכתובת <code dir="ltr">${U.esc(base)}/api/agent/v1</code>, ובכל בקשה הכותרת <code dir="ltr">Authorization: Bearer ${U.esc(secret.slice(0, 10))}…</code></p>
      <p><b>Claude וסוכנים שמדברים MCP:</b> הכתובת <code dir="ltr">${U.esc(base)}/api/mcp</code> עם אותה כותרת.</p>
      <p><b>אפליקציה שמבקשת רק כתובת:</b> <code dir="ltr">${U.esc(base)}/api/mcp/${U.esc(secret)}</code> ${copyBtn(`${base}/api/mcp/${secret}`, 'העתקת הכתובת')}<br><small class="muted">הכתובת הזו כוללת את המפתח, אז שומרים עליה כמו על סיסמה.</small></p>`);
  }

  async function render() {
    if (!el) return;
    if (!Store.remote) {
      el.innerHTML = `<div class="ph"><h1>סוכנים ובוטים</h1></div><p class="empty">המסך הזה עובד רק כשהיומן מחובר לשרת (באתר עצמו), כי המפתחות נשמרים בשרת.</p>`;
      return;
    }
    let data;
    try { data = await Store.api('GET', '/api/agent-keys?limit=150'); } catch (err) { el.innerHTML = `<p class="msg err">${U.esc(err.message)}</p>`; return; }
    const active = data.keys.filter(k => k.active), old = data.keys.filter(k => !k.active);
    el.innerHTML = `<div class="ph"><h1>סוכנים ובוטים</h1>
      <p>כאן נותנים לבוט הוואטסאפ, ל-Claude ולכל סוכן אחר כניסה ישירה ליומן: לבדוק זמינות ומחירים, לראות הזמנות, ולפי ההרשאה גם ליצור, לשנות או לבטל. לכל סוכן מפתח משלו, וכל פעולה שלו נרשמת למטה.</p></div>
      <div class="opsgrid">
        <section class="ops"><h2>מפתח חדש</h2>
          <form id="ag-new">
            <label>שם הסוכן<input name="name" maxlength="60" placeholder="למשל: בוט וואטסאפ" required></label>
            <p class="muted">מוכנים מראש: <button type="button" class="ghost" data-preset="read,book" data-label="בוט וואטסאפ">בוט וואטסאפ</button> <button type="button" class="ghost" data-preset="read" data-label="Claude (צפייה)">רק צפייה</button> <button type="button" class="ghost" data-preset="read,book,edit,cancel" data-label="Claude">הכול</button></p>
            ${Object.entries(data.scopes).map(([k, t]) => `<label class="chk"><span><input type="checkbox" name="scope" value="${k}" ${k === 'read' || k === 'book' ? 'checked' : ''}> <b>${SCOPE_WORDS[k]}</b> · ${U.esc(t)}</span></label>`).join('')}
            <p class="muted">אף סוכן לא יכול למחוק הזמנות, לשנות מחירים, תשלומים, חשבוניות או הגדרות. יחידה תפוסה, הגבלות ימים ואורח ברשימה השחורה נחסמים, ורק אתם יכולים לעקוף אותם.</p>
            <div class="btns"><button type="submit">יצירת מפתח</button></div>
          </form></section>
        <section class="ops"><h2>מפתחות פעילים</h2>
          ${active.length ? `<table class="gtab stack"><thead><tr><th>סוכן</th><th>הרשאות</th><th>שימוש אחרון</th><th></th></tr></thead><tbody>
            ${active.map(k => `<tr><td><b>${U.esc(k.name)}</b><br><small dir="ltr" class="muted">${U.esc(k.prefix)}…</small></td><td>${k.scopes.map(s => SCOPE_WORDS[s]).join(', ')}</td><td>${when(k.lastUsedAt)}</td>
              <td><button class="ghost danger" data-revoke="${k.id}" data-name="${U.esc(k.name)}">ביטול</button></td></tr>`).join('')}</tbody></table>`
            : '<p class="muted">עוד אין מפתחות. צרו מפתח לסוכן הראשון.</p>'}
          ${old.length ? `<p class="muted">מפתחות שבוטלו: ${old.map(k => U.esc(k.name)).join(', ')}</p>` : ''}
          <p class="muted">מדריך טכני לסוכנים: <code dir="ltr">/api/agent/v1</code> ו-<code dir="ltr">/api/agent/v1/openapi.json</code> (עם מפתח).</p>
        </section>
      </div>
      <h2 class="sub">יומן פעולות של סוכנים</h2>
      ${data.log.length ? `<div class="card flush"><table class="gtab stack"><thead><tr><th>מתי</th><th>סוכן</th><th>פעולה</th><th>הזמנה</th><th>פרטים</th><th>תוצאה</th></tr></thead><tbody>
        ${data.log.map(x => `<tr><td>${when(x.at)}</td><td>${U.esc(x.keyName || '')}<small class="muted"> · ${x.via === 'mcp' ? 'MCP' : 'API'}</small></td><td>${U.esc(ACTIONS[x.action] || x.action)}</td>
          <td>${x.target ? `<a href="#booking-${U.esc(String(x.target).match(/^\d+$/) ? ((Store.state.bookings.find(b => +b.num === +x.target) || {}).id || '') : x.target)}">${U.esc(x.target)}</a>` : ''}</td>
          <td>${U.esc(x.detail || '')}</td><td>${x.ok ? '<span class="tag">בוצע</span>' : '<span class="tag no">נחסם</span>'}</td></tr>`).join('')}</tbody></table></div>`
        : '<p class="empty">עוד אין פעולות. כשסוכן ייכנס ליומן, כל מה שהוא עושה יופיע כאן.</p>'}`;
  }

  return { mount, render };
})();
