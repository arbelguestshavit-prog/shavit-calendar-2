/* Shared helpers: dates as local "YYYY-MM-DD" strings, money, escaping, toasts. */
const U = (() => {
  const pad = n => String(n).padStart(2, '0');
  const iso = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const parse = s => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
  const add = (s, n) => { const d = parse(s); d.setDate(d.getDate() + n); return iso(d); };
  const diff = (a, b) => Math.round((parse(b) - parse(a)) / 864e5);
  const today = () => iso(new Date());
  const range = (from, n) => Array.from({ length: n }, (_, i) => add(from, i));
  const DAYS = ['ראשון', 'שני', 'שלישי', 'רביעי', 'חמישי', 'שישי', 'שבת'];
  const DAYS_SHORT = ['א׳', 'ב׳', 'ג׳', 'ד׳', 'ה׳', 'ו׳', 'ש׳'];
  const dow = s => parse(s).getDay();
  const dm = s => { const d = parse(s); return `${d.getDate()}.${d.getMonth() + 1}`; };
  const dmy = s => { const d = parse(s); return `${d.getDate()}.${d.getMonth() + 1}.${d.getFullYear()}`; };
  const dayLabel = s => `${DAYS[dow(s)]} ${dm(s)}`;
  // Whole shekels as before; agorot only when there are any (e.g. a VAT-free price 449.15). `|| 0` turns -0 into 0, never "-₪0".
  const money = n => { const v = (Math.round((Number(n) || 0) * 100) / 100) || 0; return '₪' + v.toLocaleString('en-US', { minimumFractionDigits: Number.isInteger(v) ? 0 : 2, maximumFractionDigits: 2 }); };
  const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const now = () => { const d = new Date(); return `${dmy(iso(d))} ${pad(d.getHours())}:${pad(d.getMinutes())}`; };
  const uid = p => p + Math.random().toString(36).slice(2, 8);
  const clone = o => JSON.parse(JSON.stringify(o));

  // Sample holiday labels (only what the demo period needs).
  const HOLIDAYS = {};
  for (let i = 0; i < 8; i++) HOLIDAYS[add('2026-12-05', i)] = 'חנוכה';
  const holiday = s => HOLIDAYS[s] || '';

  function toast(msg, kind = '') {
    let box = document.getElementById('toasts');
    const t = document.createElement('div');
    t.className = 'toast ' + kind;
    t.textContent = msg;
    box.appendChild(t);
    setTimeout(() => t.remove(), 3500);
  }

  return { iso, parse, add, diff, today, range, DAYS, DAYS_SHORT, dow, dm, dmy, dayLabel, money, esc, now, uid, clone, holiday, toast };
})();
