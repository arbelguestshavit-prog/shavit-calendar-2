/* A small stand-in for Cloudflare D1 on top of node's built-in SQLite, used by
   the tests and by the local node runner (server/dev.mjs). Same API subset:
   prepare().bind().all()/first()/run(), batch() (all-or-nothing), exec(). */
import { DatabaseSync } from 'node:sqlite';
import { readFileSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const val = v => v === undefined ? null : typeof v === 'boolean' ? (v ? 1 : 0) : v;

export function openD1(file = ':memory:') {
  const db = new DatabaseSync(file);
  class Stmt {
    constructor(sql, args = []) { this.sql = sql; this.args = args.map(val); }
    bind(...a) { return new Stmt(this.sql, a); }
    async all() { return { success: true, results: db.prepare(this.sql).all(...this.args).map(r => ({ ...r })) }; }
    async first(col) { const r = db.prepare(this.sql).get(...this.args); return r ? (col ? r[col] : { ...r }) : null; }
    async run() { const r = db.prepare(this.sql).run(...this.args); return { success: true, meta: { changes: r.changes, last_row_id: Number(r.lastInsertRowid) } }; }
    runSync() { return db.prepare(this.sql).run(...this.args); }
  }
  return {
    prepare: sql => new Stmt(sql),
    async batch(list) {
      db.exec('BEGIN');
      try { const out = list.map(s => s.runSync()); db.exec('COMMIT'); return out.map(r => ({ success: true, meta: { changes: r.changes } })); }
      catch (e) { db.exec('ROLLBACK'); throw e; }
    },
    async exec(sql) { db.exec(sql); },
    migrate() {
      const dir = join(dirname(fileURLToPath(import.meta.url)), '..', 'migrations');
      db.exec('CREATE TABLE IF NOT EXISTS _migrations (name TEXT PRIMARY KEY)');
      for (const f of readdirSync(dir).filter(f => f.endsWith('.sql')).sort()) {
        if (db.prepare('SELECT 1 FROM _migrations WHERE name = ?').get(f)) continue;
        db.exec(readFileSync(join(dir, f), 'utf8'));
        db.prepare('INSERT INTO _migrations (name) VALUES (?)').run(f);
      }
      return this;
    },
    close() { db.close(); },
  };
}
