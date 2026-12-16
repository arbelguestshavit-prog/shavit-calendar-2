/* Phone alerts for the manager's own reminders (b.tasks), run every 5 minutes by the timer
   Worker (cron/worker.js, directly on D1) or from the site. Kept apart from app.js so the timer
   carries only this small part of the calendar. */
import '../public/js/core.js';
import { loadState, W, withRev } from './db.js';
import * as Push from './push.js';

const Core = globalThis.ShavitCore;
const D = Core.dates;
const nowIso = () => new Date().toISOString();

/* ---------- the manager's own reminders: phone alerts at the time that was set ---------- */
export async function taskNext(db) {
  const r = await db.prepare("SELECT value FROM settings WHERE key = 'taskNext'").first();
  return r ? JSON.parse(r.value) : null;
}
export const pushOpts = (env, origin) => ({ contact: pushContact(env, origin), fetchImpl: typeof env.PUSH_FETCH === 'function' ? env.PUSH_FETCH : undefined });
const pushContact = (env, origin) => env.PUSH_CONTACT || (/^https:/.test(origin) ? origin : 'mailto:calendar@shavit.invalid');
function alertOf(b, t) {
  const where = b.kind === 'meal' ? 'בלי לינה' : b.unit ? `יחידה ${b.unit}` : 'חניה';
  return { title: `תזכורת: ${t.text}`, body: `${b.guest.name || 'ללא שם'} · ${where} · ${D.dm(b.from)}–${D.dm(b.to)}`, url: `/#booking-${b.id}`, tag: `task-${t.id}` };
}
export async function runTaskAlerts(db, env, origin, { force = false, now = D.nowIL() } = {}) {
  const next = await taskNext(db);
  if (!force && next !== null && (next === '' || next > now)) return { now, next, sent: 0, due: 0, skipped: true };
  const st = await loadState(db, { logLimit: 0 });
  const due = Core.tasks.toNotify(st.bookings, now);
  let res = { sent: 0, failed: 0, phones: (await Push.subscriptions(db)).length };
  if (due.length) {
    // Many at once (e.g. the first run): one summary alert instead of a pile.
    const msgs = due.length > 3
      ? [{ title: `${due.length} תזכורות`, body: due.slice(0, 4).map(x => `${x.t.text} (${x.b.guest.name || ''})`).join(' · '), url: '/#board', tag: 'tasks' }]
      : due.map(x => alertOf(x.b, x.t));
    for (const m of msgs) {
      const r = await Push.sendAll(db, m, pushOpts(env, origin));
      res = Object.assign(res, { sent: res.sent + r.sent, failed: res.failed + r.failed, phones: r.phones, errors: r.errors });
    }
  }
  const at = nowIso(), stm = [];
  // Marked as handled either way (so the timer does not read the whole calendar every 5 minutes),
  // but when no phone got it the screens say so instead of "sent".
  for (const x of due) { x.t.notifiedAt = at; if (res.sent > 0) delete x.t.missed; else x.t.missed = true; }
  for (const b of new Set(due.map(x => x.b))) stm.push(W.booking(db, b));
  const after = Core.tasks.next(st.bookings);
  stm.push(W.setting(db, 'taskNext', after));
  await (due.length ? withRev(db) : db).batch(stm); // the screens are told only when a booking really changed
  return Object.assign({ now, next: after, due: due.length }, res);
}

