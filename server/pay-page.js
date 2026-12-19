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

/* Live mode: before the secure card page, the guest sees who they pay, for which stay, how much,
   the terms (must be accepted) and, for a guarantee, that nothing is charged now. Hebrew or English. */
const IT = {
  he: { dir: 'rtl', pay: 'תשלום להזמנה', bal: 'תשלום יתרה', hold: 'כרטיס אשראי לביטחון', stay: 'פרטי ההזמנה', unit: 'יחידה', nights: 'לילות', terms: 'התקנון', agree: 'קראתי ואני מסכים/ה לתקנון', go: 'המשך לתשלום מאובטח', goHold: 'המשך להזנת כרטיס מאובטחת', secure: 'פרטי הכרטיס מוזנים בעמוד המאובטח של חברת הסליקה ונשמרים אצלה בלבד, לא אצלנו.', other: 'English', otherLang: 'en', osek: 'עוסק מורשה', noAmex: 'לא ניתן לשלם בכרטיס אמריקן אקספרס.',
    holdWhy: 'הכרטיס <b>לא מחויב עכשיו</b>. הוא נשמר אצל חברת הסליקה כביטחון להזמנה, ויחויב רק לפי התקנון: ביטול מאוחר, אי הגעה או נזק ליחידה. לפני כל חיוב כזה נעדכן אותך. אחרי העזיבה הביטחון מתבטל.' },
  en: { dir: 'ltr', pay: 'Booking payment', bal: 'Balance payment', hold: 'Credit card guarantee', stay: 'Your booking', unit: 'Unit', nights: 'nights', terms: 'Terms', agree: 'I have read and agree to the terms', go: 'Continue to secure payment', goHold: 'Continue to secure card entry', secure: 'Card details are entered on the payment company\'s secure page and kept by them only, not by us.', other: 'עברית', otherLang: 'he', osek: 'Business no.', noAmex: 'American Express cards are not accepted.',
    holdWhy: 'Your card <b>is not charged now</b>. It is kept by the payment company as a guarantee for the booking, and is charged only as the terms say: late cancellation, no-show or damage. We will tell you before any such charge. The guarantee ends after check-out.' },
};
export function introPage({ b, kind, amount, lang, biz, terms, money, dm, nights, url }) {
  const L = IT[lang] || IT.he, hold = kind === 'guarantee';
  const u = new URL(url, 'https://x');
  u.searchParams.set('lang', L.otherLang); const other = u.pathname + u.search;
  u.searchParams.set('lang', lang); u.searchParams.set('go', '1'); const go = u.pathname + u.search;
  const title = hold ? L.hold : kind === 'balance' ? L.bal : L.pay;
  return shell(title, `<div dir="${L.dir}">
    <p style="text-align:end;margin:0"><a href="${esc(other)}">${L.other}</a></p>
    <h1>${esc(title)}</h1>
    <p><b>${L.stay}:</b> <bdi>${esc(b.guest.name)}</bdi> · <bdi dir="ltr">${dm(b.from)} – ${dm(b.to)}</bdi>${nights > 0 ? ` (${nights} ${L.nights})` : ''}${b.unit ? ` · ${L.unit} ${b.unit}` : ''}</p>
    ${hold ? `<p class="demo">${L.holdWhy}</p>` : `<div class="amt">${money(amount)}</div>`}
    <details><summary>${L.terms}</summary><pre style="white-space:pre-wrap;font:inherit;font-size:14px">${esc(terms)}</pre></details>
    <form method="get" action="${esc(u.pathname)}" onsubmit="return document.getElementById('ag').checked||(alert('${lang === 'he' ? 'צריך לאשר את התקנון' : 'Please accept the terms'}'),false)">
      ${[...u.searchParams].map(([k, v]) => `<input type="hidden" name="${esc(k)}" value="${esc(v)}">`).join('')}
      <label style="display:flex;gap:8px;align-items:center;margin-top:12px"><input type="checkbox" id="ag" required style="width:20px;height:20px"> ${L.agree}</label>
      <button class="ok">${hold ? L.goHold : L.go}</button>
    </form>
    <p class="muted">🔒 ${L.secure}</p>
    <p class="muted">💳 ${L.noAmex}</p>
    <p class="muted">${esc(lang === 'he' ? biz.name : biz.nameEn)} · ${L.osek} ${esc(biz.osek)} · <span dir="ltr">${esc(biz.phone)}</span></p></div>`);
}
