/* B-On prices and day rules -> this calendar's day prices and rules.
   Input: the text file read from B-On's "יומן רב יחידות" screen (online booking engine),
   one day per position from `start` (see /mnt/project-files/bon-import/).
     U<id> P  <prices, "550x5" = 550 for 5 days>      U<id> SAME <other id>
     U<id> P  a,b,c REPEAT_WEEK_...                    (whole compound: weekly pattern)
     MIN2 ALL_EXCEPT_3907 <day ranges>                 minimum 2 nights on those arrival days
     CTA / CTD ALL_EXCEPT_3907 | <id> <day ranges>     no arrival / no departure
   Output: { direct: { "unit|date": { price, extra } }, rules: { "unit|date": {...} }, skipped: [...] } */

export const UNIT_MAP = { 3814: 1, 3815: 2, 3816: 3, 3817: 4, 3819: 5, 3818: 6, 3820: 7, 3907: 0 };
const EXTRA = { 3818: 0 }; // per extra adult a night; all others 100

const addDays = (iso, n) => { const d = new Date(iso + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const expand = s => s.split(',').flatMap(t => { const [v, n] = t.split('x'); return Array(n ? +n : 1).fill(+v); });
const ranges = s => (s || '').split(',').filter(Boolean).flatMap(t => { const [a, b] = t.split('-').map(Number); return Array.from({ length: (b ?? a) - a + 1 }, (_, i) => a + i); });

export function parseBonPrices(text) {
  const lines = text.split('\n').map(l => l.trim()).filter(Boolean);
  const [, start, , days] = lines[0].split(' ');
  const n = +days;
  const prices = {}, same = {}, rule = {};
  const ids = Object.keys(UNIT_MAP);
  for (const l of lines.slice(1)) {
    let m;
    if ((m = l.match(/^U(\d+) P (.+)$/))) {
      if (m[2].includes('REPEAT_WEEK')) {
        const head = expand(m[2].split(' ')[0]);
        const week = [3500, 3500, 3500, 3500, 3500, 4000, 6500];
        const out = head.slice();
        while (out.length < n) out.push(...week);
        prices[m[1]] = out.slice(0, n);
      } else prices[m[1]] = expand(m[2]);
    } else if ((m = l.match(/^U(\d+) SAME (\d+)$/))) same[m[1]] = m[2];
    else if ((m = l.match(/^(MIN2|CTA|CTD) (ALL_EXCEPT_3907|\d+) ?(.*)$/))) {
      const who = m[2] === 'ALL_EXCEPT_3907' ? ids.filter(x => x !== '3907') : [m[2]];
      for (const id of who) ((rule[id] = rule[id] || {})[m[1]] = rule[id][m[1]] || []).push(...ranges(m[3]));
    }
  }
  for (const [a, b] of Object.entries(same)) prices[a] = prices[b];
  const direct = {}, rules = {}, skipped = [];
  for (const id of ids) {
    const unit = UNIT_MAP[id], p = prices[id];
    if (!p || p.length !== n) throw new Error(`B-On unit ${id}: expected ${n} days, got ${p ? p.length : 0}`);
    p.forEach((v, i) => {
      const date = addDays(start, i);
      // B-On shows a computed, non-round price on the last day of its range: not a real price.
      if (!Number.isInteger(v)) { skipped.push({ unit, date, price: v }); return; }
      direct[`${unit}|${date}`] = unit === 0 ? { price: v } : { price: v, extra: EXTRA[id] ?? 100 };
    });
    const r = rule[id] || {};
    const set = (i, k, v) => { const key = `${unit}|${addDays(start, i)}`; (rules[key] = rules[key] || {})[k] = v; };
    for (const i of r.MIN2 || []) set(i, 'minNights', 2);
    for (const i of r.CTA || []) set(i, 'cta', true);
    for (const i of r.CTD || []) set(i, 'ctd', true);
  }
  return { start, days: n, direct, rules, skipped };
}
