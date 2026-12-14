/* Test helpers: a fresh in-memory database, the screens' own sample data, and a request helper. */
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openD1 } from '../server/sqlite-d1.js';
import { handle } from '../server/app.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
export const Core = globalThis.ShavitCore;
export const D = Core.dates;

// Run the browser files (util, core, data) in a sandbox to get the exact sample data the screens make.
export function sampleState() {
  const store = {};
  const ctx = vm.createContext({ console, Intl, Date, Math, JSON, localStorage: { getItem: k => store[k] ?? null, setItem: (k, v) => { store[k] = v; } } });
  for (const f of ['util.js', 'core.js', 'providers.js', 'data.js']) vm.runInContext(readFileSync(join(root, 'public/js', f), 'utf8'), ctx, { filename: f });
  return JSON.parse(vm.runInContext('JSON.stringify(Store.state)', ctx));
}

export async function setup(envExtra = {}, { seed = true } = {}) {
  const DB = openD1(':memory:').migrate();
  const env = Object.assign({ DB, INTEGRATIONS: 'mock', DEMO_MODE: '1', PAY_CALLBACK_SECRET: 'test-secret', BEDS24_WEBHOOK_SECRET: 'test-secret', PUBLIC_URL: 'https://shavit.test' }, envExtra);
  const call = async (method, path, body, headers = {}) => {
    const isForm = body instanceof URLSearchParams;
    const r = await handle(new Request('https://shavit.test' + path, {
      method, headers: Object.assign(body && !isForm ? { 'content-type': 'application/json' } : {}, headers),
      body: body == null ? undefined : isForm ? body : JSON.stringify(body),
    }), env, { waitUntil() {} });
    const text = await r.text();
    let data = text;
    try { data = JSON.parse(text); } catch (e) { /* html */ }
    return { status: r.status, data, headers: r.headers };
  };
  const state = async () => (await call('GET', '/api/state')).data.state;
  const log = async () => (await DB.prepare('SELECT service, method, url, request, response FROM api_log ORDER BY id').all()).results.map(r => Object.assign(r, { request: JSON.parse(r.request), response: JSON.parse(r.response) }));
  let sample = null;
  if (seed) { sample = sampleState(); const r = await call('POST', '/api/import', { state: sample }); if (r.status !== 200) throw new Error(JSON.stringify(r.data)); }
  return { env, DB, call, state, log, sample, close: () => DB.close() };
}

// Find the first night in the next weeks when a unit is free for n nights.
export function freeSlot(st, unit, n = 2, startIn = 10) {
  const C = Core.make(() => st);
  for (let i = startIn; i < 120; i++) {
    const f = D.add(D.todayIL(), i);
    if (!C.conflicts(unit, f, D.add(f, n)).length) return f;
  }
  throw new Error('no free slot');
}

export function newBooking(o = {}) {
  return Object.assign({
    id: 'bt' + Math.random().toString(36).slice(2, 8), kind: 'stay', source: 'phone', status: 'confirmed', unit: 6,
    guest: { name: 'אורח בדיקה', phone: '050-0000001', email: '', idNo: '' }, adults: 2, children: 0, notes: '', priceOverride: null, depositPct: 30,
    addons: [], payments: [], card: null, invoices: [], signature: null, reminders: { confirm: true, deposit: true, arrival: true, checkin: true, review: false }, log: [],
  }, o);
}
