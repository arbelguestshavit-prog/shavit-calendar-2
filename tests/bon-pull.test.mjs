// Copy from B-On: new orders are added, changed ones updated, nothing deleted, B-On never contacted.
import test from 'node:test';
import assert from 'node:assert/strict';
import { setup, D } from './helpers.mjs';
import { rowHash, HASH_COLS } from '../server/bon-pull.js';

const HEAD = ['מספר הזמנה', 'שם מלא', 'תאריך כניסה', 'תאריך יציאה', 'יחידת אירוח', 'הרכב האורחים', 'עלות האירוח', 'סה"כ תוספות', 'הנחה', 'סה"כ לפני מע״מ', 'מע״מ', 'סה"כ כולל מע״מ', 'סה״כ שולם', 'יתרה לתשלום', 'סטטוס', 'נוצר בתאריך', 'טלפון', 'אימייל', 'כתובת', 'מקור ההזמנה', 'לקוח תייר / ללא מע"מ', 'משתמש'];
const dmy = iso => iso.split('-').reverse().join('-');
const row = o => HEAD.map(k => o[k] ?? '');
const far = n => D.add(D.todayIL(), 200 + n);
const r = (no, o = {}) => row(Object.assign({ 'מספר הזמנה': String(no), 'שם מלא': 'אורח ' + no, 'תאריך כניסה': dmy(far(no % 50)), 'תאריך יציאה': dmy(far(no % 50 + 2)),
  'יחידת אירוח': 'חדר פשוט', 'הרכב האורחים': '2 / 0 / 0', 'עלות האירוח': '1,000.00', 'סה"כ תוספות': '0', 'סה"כ כולל מע״מ': '1,000.00', 'סה״כ שולם': '0', 'סטטוס': 'מאושרת', 'נוצר בתאריך': dmy(D.todayIL()), 'טלפון': '050-0000' + String(no).padStart(3, '0') }, o));

async function fresh() {
  const t = await setup({ DEMO_MODE: '0' }, { seed: false });
  const imp = await t.call('POST', '/api/import', { state: { bookings: [], guests: [], periods: [], settings: {}, addonCatalog: [] } });
  assert.equal(imp.status, 200);
  return t;
}

test('new B-On order is added once, a second pull adds nothing', async () => {
  const t = await fresh();
  const rows = [['דוח הזמנות'], HEAD, r(901), r(902, { 'יחידת אירוח': 'חדר שינה ומרפסת 1, חדר שינה ומרפסת2', 'הרכב האורחים': '4 / 0 / 0' }), r(903, { 'סטטוס': 'מבוטלת' }), row([])];
  let res = (await t.call('POST', '/api/bon/pull', { rows })).data;
  assert.deepEqual(res.added.map(x => x.no), ['901', '902']);
  assert.equal(res.skippedCancelled, 1);
  let st = await t.state();
  assert.equal(st.bookings.length, 3, 'linked order = 2 bookings');
  const b = st.bookings.find(x => x.id === 'bon-901');
  assert.equal(b.unit, 7); assert.equal(b.bonId, '901'); assert.ok(b.num);
  assert.ok(st.guests.some(g => g.id === b.guestId));
  res = (await t.call('POST', '/api/bon/pull', { rows })).data;
  assert.equal(res.added.length, 0); assert.equal(res.updated.length, 0);
  assert.equal((await t.state()).bookings.length, 3);
  const s = (await t.call('GET', '/api/bon/status')).data.last;
  assert.equal(s.read, 3);
  t.close();
});

test('a change in B-On updates the booking; a change made only in the calendar is kept', async () => {
  const t = await fresh();
  await t.call('POST', '/api/bon/pull', { rows: [HEAD, r(910), r(911, { 'יחידת אירוח': 'חדר דאבל6' })] });
  // Manager changes notes on 911 in the calendar; B-On did not change it.
  let st = await t.state();
  const b911 = st.bookings.find(x => x.id === 'bon-911');
  await t.call('POST', '/api/sync', { bookings: { 'bon-911': Object.assign({}, b911, { notes: 'הערה מהיומן', unit: 5 }) } });
  // In B-On 910 moves a day and gets cancelled later.
  const res = (await t.call('POST', '/api/bon/pull', { rows: [HEAD, r(910, { 'תאריך יציאה': dmy(far(10 + 3)), 'סה״כ שולם': '300' }), r(911, { 'יחידת אירוח': 'חדר דאבל6' })] })).data;
  assert.deepEqual(res.updated.map(x => x.no), ['910']);
  st = await t.state();
  const b = st.bookings.find(x => x.id === 'bon-910');
  assert.equal(b.to, far(13)); assert.equal(b.payments.find(p => p.method === 'B-On').amount, 300);
  assert.ok(b.log.some(l => /עודכן לפי B-On/.test(l.text)));
  const k = st.bookings.find(x => x.id === 'bon-911');
  assert.equal(k.unit, 5); assert.equal(k.notes, 'הערה מהיומן');
  await t.call('POST', '/api/bon/pull', { rows: [HEAD, r(910, { 'תאריך יציאה': dmy(far(13)), 'סה״כ שולם': '300', 'סטטוס': 'מבוטלת' })] });
  st = await t.state();
  assert.equal(st.bookings.find(x => x.id === 'bon-910').status, 'cancelled');
  assert.equal(st.bookings.length, 2, 'nothing deleted');
  t.close();
});

test('bookings from the first move are only marked, not changed', async () => {
  const t = await fresh();
  const st0 = await t.state();
  // As if imported by the move: no bonSnap.
  await t.call('POST', '/api/bon/pull', { rows: [HEAD, r(920)] });
  const b = (await t.state()).bookings[0];
  delete b.bonSnap; b.notes = 'מהמעבר';
  await t.call('POST', '/api/sync', { bookings: { [b.id]: b } });
  const res = (await t.call('POST', '/api/bon/pull', { rows: [HEAD, r(920, { 'שם מלא': 'שם אחר' })] })).data;
  assert.equal(res.marked, 1); assert.equal(res.updated.length, 0);
  assert.deepEqual(res.differs.map(x => x.no), ['920'], 'a difference found on the first look is reported');
  const after = (await t.state()).bookings[0];
  assert.equal(after.guest.name, 'אורח 920'); assert.ok(after.bonSnap);
  assert.equal(st0.bookings.length, 0);
  t.close();
});

test('whole compound and a clash with an existing booking', async () => {
  const t = await fresh();
  const res = (await t.call('POST', '/api/bon/pull', { rows: [HEAD, r(930, { 'יחידת אירוח': 'כל המתחם', 'הרכב האורחים': '14 / 0 / 0' }), r(931, { 'תאריך כניסה': dmy(far(30)), 'תאריך יציאה': dmy(far(31)) })] })).data;
  assert.deepEqual(res.added.map(x => x.no), ['930']);
  assert.equal(res.refused.length, 1, 'phone booking on a taken unit is refused and reported');
  assert.equal((await t.state()).bookings.filter(b => b.groupId === 'grp-bon-930').length, 7);
  t.close();
});

test('rejects a body that is not a B-On table', async () => {
  const t = await fresh();
  const res = await t.call('POST', '/api/bon/pull', { rows: [['x']] });
  assert.equal(res.status, 400);
  t.close();
});

test('fingerprints: the calendar gives back the same fingerprint the browser makes', async () => {
  const t = await fresh();
  const row = r(940);
  await t.call('POST', '/api/bon/pull', { rows: [HEAD, row] });
  const h = (await t.call('GET', '/api/bon/hashes')).data;
  assert.deepEqual(h.cols, HASH_COLS);
  assert.equal(h.hashes['940'], rowHash(HASH_COLS.map(c => row[HEAD.indexOf(c)])));
  assert.equal(rowHash(['1,000.00 ₪']), rowHash(['1,000.00']), 'shekel sign and spaces do not count');
  t.close();
});

test('whole compound with children: adults first, nobody over a unit size', async () => {
  const t = await fresh();
  await t.call('POST', '/api/bon/pull', { rows: [HEAD, r(950, { 'יחידת אירוח': 'כל המתחם', 'הרכב האורחים': '8 / 7 / 0' })] });
  const g = (await t.state()).bookings.filter(b => b.groupId === 'grp-bon-950').sort((a, b) => a.unit - b.unit);
  assert.deepEqual(g.map(b => [b.adults, b.children]), [[2, 0], [2, 0], [2, 0], [2, 0], [0, 4], [0, 2], [0, 1]]);
  t.close();
});
