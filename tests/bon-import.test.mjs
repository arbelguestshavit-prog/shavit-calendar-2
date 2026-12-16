// B-On move: Excel rows (made-up sample, no real guests) -> bookings, linked orders, guests, report.
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildState } from '../tools/bon-import.mjs';

const RES_HEAD = ['מספר הזמנה', 'תאריך כניסה', 'תאריך יציאה', 'יחידת אירוח', 'הרכב האורחים', 'לקוח תייר / ללא מע"מ', 'עלות האירוח', 'סה"כ תוספות', 'סה״כ שולם', 'סה"כ כולל מע״מ', 'נוצר בתאריך', 'טלפון', 'שם מלא', 'אימייל', 'כתובת', 'סטטוס', 'מקור ההזמנה', 'הערות לשימוש פנימי', 'מספרי חשבוניות / קבלות'];
const row = o => RES_HEAD.map(k => o[k] ?? '');
const reservations = [['דוח הזמנות'], RES_HEAD,
  row({ 'מספר הזמנה': '101', 'תאריך כניסה': '10-01-2027', 'תאריך יציאה': '12-01-2027', 'יחידת אירוח': 'חדר פשוט', 'הרכב האורחים': '2/1/0', 'עלות האירוח': 1000, 'סה"כ תוספות': 0, 'סה״כ שולם': 300, 'סה"כ כולל מע״מ': 1000, 'נוצר בתאריך': '01-12-2026', 'טלפון': '050-0000001', 'שם מלא': 'אורח לדוגמה', 'סטטוס': 'מאושרת', 'מקור ההזמנה': 'Booking' }),
  row({ 'מספר הזמנה': '102', 'תאריך כניסה': '01-06-2026', 'תאריך יציאה': '03-06-2026', 'יחידת אירוח': 'חדר שינה ומרפסת 1, חדר שינה ומרפסת2', 'הרכב האורחים': '4/0/0', 'לקוח תייר / ללא מע"מ': 'כן', 'עלות האירוח': 2000, 'סה"כ כולל מע״מ': 2000, 'טלפון': '050-0000002', 'שם מלא': 'Tourist Sample', 'סטטוס': "בוצע צ'ק אאוט" }),
  row({ 'מספר הזמנה': '103', 'תאריך כניסה': '01-02-2027', 'תאריך יציאה': '02-02-2027', 'יחידת אירוח': 'יחידה לא מוכרת', 'הרכב האורחים': '2/0/0' }),
];
const clients = [['שם', 'טלפון', 'אימייל'], ['אורח לדוגמה', '0500000001', 'a@example.com'], ['בלי טלפון', '', '']];

test('turns B-On rows into bookings, linked orders and guest cards', () => {
  const { state, report } = buildState({ reservations, clients, today: '2026-12-16' });
  assert.equal(report.bookings, 2);
  assert.equal(report.future, 1); assert.equal(report.past, 1);
  assert.equal(report.groups, 1);
  assert.deepEqual(report.unknownUnits.map(u => u.no), ['103']);
  assert.deepEqual(report.totalMismatch, [], 'our totals equal B-On totals, tourist included');
  assert.equal(report.guestsSkipped, 1);
  assert.equal(report.guests, 2, 'same phone in clients and bookings = one card');

  const b = state.bookings.find(x => x.id === 'bon-101');
  assert.equal(b.unit, 7); assert.equal(b.source, 'booking'); assert.equal(b.status, 'confirmed');
  assert.equal(b.payments[0].amount, 300);
  assert.equal(Object.values(b.reminders).some(Boolean), false, 'no reminders for moved bookings');

  const g = state.bookings.filter(x => x.groupId === 'grp-bon-102');
  assert.equal(g.length, 2);
  assert.equal(g[0].priceOverride, 2360, 'tourist price stored with VAT, vatExempt takes it off');
  assert.equal(g[1].priceOverride, 0, 'price on the first unit only');
  assert.equal(g[0].status, 'checkedout');
});

test('B-On price period: most common price per day type, no default minimum, no discounts', async () => {
  const { bonPeriod } = await import('../tools/bon-import.mjs');
  const direct = { '1|2027-01-04': { price: 500 }, '1|2027-01-05': { price: 500 }, '1|2027-01-11': { price: 600 }, '0|2027-01-04': { price: 3500 } };
  const p = bonPeriod({ direct });
  assert.equal(p.from, '2027-01-04'); assert.equal(p.to, '2027-01-11');
  assert.equal(p.prices[1].direct[0], 500);
  assert.deepEqual(p.minNights, [1, 1, 1]); assert.deepEqual(p.los, []);
});
