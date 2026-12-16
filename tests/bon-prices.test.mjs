// B-On prices/rules reader: positions -> dates, units, rules; odd last-day prices skipped.
import test from 'node:test';
import assert from 'node:assert/strict';
import { parseBonPrices } from '../tools/bon-prices.mjs';

const units = ['3814', '3815', '3816', '3817', '3818', '3819', '3820'];
const text = ['start 2026-12-16 days 4',
  'U3814 P 510x2,1100,593.22', 'U3815 SAME 3814', ...['3816', '3817', '3818', '3819', '3820'].map(u => `U${u} P 400x4`),
  'U3907 P 3500,4000,6500 REPEAT_WEEK_3500x5_4000_6500_FILL 4',
  'MIN2 ALL_EXCEPT_3907 1-2', 'CTA ALL_EXCEPT_3907 3', 'CTD ALL_EXCEPT_3907 0', 'CTD 3907 2'].join('\n');

test('reads prices, extra-person price and rules per unit and date', () => {
  const r = parseBonPrices(text);
  assert.deepEqual(r.direct['1|2026-12-18'], { price: 1100, extra: 100 });
  assert.deepEqual(r.direct['2|2026-12-18'], { price: 1100, extra: 100 }, 'SAME copies');
  assert.deepEqual(r.direct['6|2026-12-16'], { price: 400, extra: 0 }, 'double room: no extra person');
  assert.deepEqual(r.direct['0|2026-12-18'], { price: 6500 });
  assert.equal(r.direct['0|2026-12-19'].price, 3500, 'whole compound weekly pattern continues');
  assert.equal(r.direct['1|2026-12-19'], undefined, 'non-round last-day price skipped');
  assert.equal(r.skipped.length, 2);
  assert.deepEqual(r.rules['3|2026-12-17'], { minNights: 2 });
  assert.deepEqual(r.rules['7|2026-12-19'], { cta: true });
  assert.deepEqual(r.rules['5|2026-12-16'], { ctd: true });
  assert.deepEqual(r.rules['0|2026-12-18'], { ctd: true });
  assert.equal(r.rules['0|2026-12-17'], undefined);
});

test('refuses a unit with a missing or short price list', () => {
  assert.throws(() => parseBonPrices(text.replace('U3820 P 400x4', 'U3820 P 400x3')), /3820/);
});
