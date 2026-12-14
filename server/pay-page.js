/* The guest-facing pages behind the permanent payment link (Hebrew, phone first). */
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const shell = (title, inner) => `<!DOCTYPE html><html lang="he" dir="rtl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex"><title>${esc(title)} · צימרים שביט</title>
<style>
body{margin:0;font:16px/1.5 system-ui,-apple-system,"Segoe UI",Arial,sans-serif;background:#f4f1ea;color:#1f2a24}
main{max-width:440px;margin:0 auto;padding:24px 16px}
.card{background:#fff;border-radius:14px;padding:20px;box-shadow:0 1px 3px rgba(0,0,0,.08)}
h1{font-size:22px;margin:0 0 8px}.brand{color:#2f6b4f;font-weight:700;margin-bottom:12px}
.amt{font-size:34px;font-weight:800;margin:12px 0}.muted{color:#66706a;font-size:14px}
.demo{background:#fff4d6;border:1px solid #e8c66a;border-radius:10px;padding:10px;font-size:14px;margin:14px 0}
code{direction:ltr;display:block;word-break:break-all;font-size:12px;background:#f6f6f6;padding:8px;border-radius:8px}
button{font:inherit;width:100%;padding:14px;border-radius:10px;border:0;margin-top:10px;cursor:pointer}
.ok{background:#2f6b4f;color:#fff;font-weight:700}.no{background:#eee}
a{color:#2f6b4f}
</style></head><body><main><div class="brand">צימרים שביט · מושב ארבל</div><div class="card">${inner}</div></main></body></html>`;

export function simplePage(title, text) {
  return shell(title, `<h1>${esc(title)}</h1><p>${text}</p>`);
}

export function payPage({ b, kind, amount, sessionUrl, provider, token, money, dm }) {
  const what = kind === 'guarantee' ? 'שמירת כרטיס אשראי לביטחון (בלי חיוב)' : kind === 'balance' ? 'תשלום יתרה' : 'תשלום להזמנה';
  return shell(what, `
    <h1>${esc(what)}</h1>
    <p>${esc(b.guest.name)} · ${dm(b.from)}–${dm(b.to)}${b.unit ? ` · יחידה ${b.unit}` : ''}</p>
    ${kind === 'guarantee' ? '<p class="muted">נשמור את פרטי הכרטיס אצל חברת הסליקה, ולא יבוצע חיוב.</p>' : `<div class="amt">${money(amount)}</div>`}
    <div class="demo"><b>דף לדוגמה.</b> במצב אמיתי הלינק הזה מעביר ישר לעמוד התשלום המאובטח של ${provider === 'icount' ? 'iCount' : 'Z-Credit'}, שנוצר עכשיו מחדש:
      <code>${esc(sessionUrl)}</code></div>
    <form method="post" action="/pay/${esc(token)}/simulate?k=${esc(kind)}">
      <button class="ok" name="ok" value="1">סימולציה: ${kind === 'guarantee' ? 'הכרטיס נשמר' : 'התשלום הצליח'}</button>
      <button class="no" name="ok" value="0">סימולציה: התשלום נכשל</button>
    </form>`);
}
