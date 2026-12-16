// Backup: full copy of the database, restorable; nightly Drive copy only with its own secret.
import test from 'node:test';
import assert from 'node:assert/strict';
import { setup } from './helpers.mjs';
import { gate } from '../server/auth.js';
import { TABLES, fileName } from '../server/backup.js';

test('download holds every table, restore brings the same data back', async () => {
  const t = await setup();
  const before = await t.state();
  await t.DB.prepare("INSERT INTO settings (key, value) VALUES ('authFails', '{}')").run();
  const r = await t.call('GET', '/api/backup/download');
  assert.equal(r.status, 200);
  assert.match(r.headers.get('content-disposition'), /shavit-backup-\d{4}-\d{2}-\d{2}\.json/);
  const bk = r.data;
  assert.equal(bk.kind, 'shavit-calendar-backup');
  assert.deepEqual(Object.keys(bk.tables).sort(), [...TABLES].sort());
  assert.equal(bk.tables.bookings.length, before.bookings.length);
  assert.ok(bk.tables.bookings.length > 5);
  assert.ok(!bk.tables.settings.some(x => x.key === 'authFails'), 'login counter is not backed up');
  assert.ok(JSON.stringify(bk).length < 5e6, 'small file');
  // Lose data, then restore.
  await t.DB.prepare('DELETE FROM bookings').run();
  await t.DB.prepare('DELETE FROM guests').run();
  assert.equal((await t.state()).bookings.length, 0);
  assert.equal((await t.call('POST', '/api/backup/restore', { backup: bk })).status, 400, 'needs confirmation');
  const rr = await t.call('POST', '/api/backup/restore', { backup: bk, confirm: 'שחזור' });
  assert.equal(rr.status, 200, JSON.stringify(rr.data));
  const after = await t.state();
  const strip = s => JSON.stringify({ b: s.bookings.sort((a, b) => a.id < b.id ? -1 : 1), g: s.guests, ov: s.ov, rules: s.rules, notes: s.notes, settings: s.settings });
  assert.equal(strip(after), strip(before));
  t.close();
});

test('restore refuses files that are not calendar backups', async () => {
  const t = await setup();
  for (const backup of [null, { kind: 'x' }, { kind: 'shavit-calendar-backup', tables: { evil: [] } }, { kind: 'shavit-calendar-backup', tables: { bookings: [{ 'id; DROP TABLE units': 1 }] } }]) {
    assert.equal((await t.call('POST', '/api/backup/restore', { backup, confirm: 'שחזור' })).status, 400);
  }
  assert.ok((await t.state()).bookings.length > 5, 'nothing was lost');
  t.close();
});

test('status: nightly off until BACKUP_TOKEN is set; records manual and Drive downloads', async () => {
  let t = await setup();
  assert.equal((await t.call('GET', '/api/backup/status')).data.nightly, false);
  await t.call('GET', '/api/backup/download');
  assert.ok((await t.call('GET', '/api/backup/status')).data.lastManual);
  t.close();
  t = await setup({ BACKUP_TOKEN: 'b'.repeat(32) });
  await t.call('GET', '/api/backup/download', null, { 'x-shavit-backup': 'b'.repeat(32) });
  const st = (await t.call('GET', '/api/backup/status')).data;
  assert.equal(st.nightly, true);
  assert.ok(st.lastDrive);
  t.close();
});

test('lock: backup needs login, Drive token opens only the download', async () => {
  const ENV = { APP_USER: 'gefen', APP_PASSWORD: 'Correct-Horse-7' };
  const tok = 'k'.repeat(40);
  const req = (p, h = {}, m = 'GET') => new Request('https://x.test' + p, { method: m, headers: h });
  // Off (no BACKUP_TOKEN): nothing without login.
  assert.equal((await gate(req('/api/backup/download', { 'x-shavit-backup': tok }), ENV)).status, 401);
  const on = Object.assign({ BACKUP_TOKEN: tok }, ENV);
  assert.equal(await gate(req('/api/backup/download', { 'x-shavit-backup': tok }), on), null);
  assert.equal((await gate(req('/api/backup/download', { 'x-shavit-backup': 'wrong' }), on)).status, 401);
  for (const p of ['/api/state', '/api/backup/status', '/api/bookings']) assert.equal((await gate(req(p, { 'x-shavit-backup': tok }), on)).status, 401, p);
  assert.equal((await gate(req('/api/backup/restore', { 'x-shavit-backup': tok }, 'POST'), on)).status, 401);
  // A short token is never accepted.
  assert.equal((await gate(req('/api/backup/download', { 'x-shavit-backup': 'short' }), Object.assign({ BACKUP_TOKEN: 'short' }, ENV))).status, 401);
});

test('file name uses the Israel date', () => {
  assert.equal(fileName(new Date('2026-12-16T22:30:00Z')), 'shavit-backup-2026-12-17.json');
});
