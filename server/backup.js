/* Backup of everything in the database, as one JSON file.

   How the nightly copy to Google Drive works (OFF until the manager switches it on):
   a small Google Apps Script in the manager's own Google account (tools/drive-backup.gs)
   runs every night, downloads /api/backup/download with the secret BACKUP_TOKEN, saves the
   file in a Drive folder and keeps only the newest 30. No Google keys are stored here.

   It stays off while BACKUP_TOKEN is not set in Cloudflare: then the download only works
   for someone logged in to the calendar ("download a backup" button). */

export const TABLES = ['units', 'guests', 'bookings', 'rate_periods', 'day_prices', 'day_rules', 'day_notes', 'settings', 'payment_events', 'channel_events', 'api_log'];
const SKIP_SETTINGS = new Set(['authFails', 'rev', 'hookRate']); // login counter, not business data

export async function exportAll(db, now = new Date()) {
  const tables = {};
  const rows = await Promise.all(TABLES.map(t => db.prepare(`SELECT * FROM ${t}`).all().then(r => r.results || [])));
  TABLES.forEach((t, i) => { tables[t] = t === 'settings' ? rows[i].filter(r => !SKIP_SETTINGS.has(r.key)) : rows[i]; });
  const counts = Object.fromEntries(TABLES.map(t => [t, tables[t].length]));
  return { kind: 'shavit-calendar-backup', version: 1, createdAt: now.toISOString(), counts, tables };
}

export function fileName(now = new Date()) {
  // Israel date, so the night's file has the right day in its name.
  const d = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jerusalem', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
  return `shavit-backup-${d}.json`;
}

/* Put a backup back into the database (replaces everything). All-or-nothing (one batch). */
export async function restoreAll(db, backup) {
  if (!backup || backup.kind !== 'shavit-calendar-backup' || !backup.tables) throw new Error('זה לא קובץ גיבוי של היומן');
  for (const t of Object.keys(backup.tables)) if (!TABLES.includes(t)) throw new Error(`טבלה לא מוכרת בגיבוי: ${t}`);
  const st = [];
  // Delete children first (bookings point at units), insert parents first.
  for (const t of [...TABLES].reverse()) st.push(db.prepare(t === 'settings' ? `DELETE FROM settings WHERE key NOT IN ('authFails', 'rev', 'hookRate')` : `DELETE FROM ${t}`));
  for (const t of TABLES) {
    for (const row of backup.tables[t] || []) {
      if (t === 'settings' && SKIP_SETTINGS.has(row.key)) continue;
      const cols = Object.keys(row);
      if (!cols.length || cols.some(c => !/^[a-z_][a-z0-9_]*$/i.test(c))) throw new Error(`שורה לא תקינה בטבלה ${t}`);
      st.push(db.prepare(`INSERT INTO ${t} (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`).bind(...cols.map(c => row[c])));
    }
  }
  await db.batch(st);
  return { ok: true, counts: Object.fromEntries(TABLES.map(t => [t, (backup.tables[t] || []).length])) };
}

/* Last nightly copies, for the screen ("last backup: tonight 02:00"). */
export async function noteDownload(db, by) {
  try {
    const r = await db.prepare('SELECT value FROM settings WHERE key = ?').bind('backupLog').first();
    const log = r ? JSON.parse(r.value) : [];
    log.unshift({ at: new Date().toISOString(), by });
    await db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').bind('backupLog', JSON.stringify(log.slice(0, 30))).run();
  } catch (e) { /* not critical */ }
}
