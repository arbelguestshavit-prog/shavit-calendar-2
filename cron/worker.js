/* A tiny scheduled Worker (Pages has no timers): every 5 minutes it sends the phone alerts of the
   manager's reminders that are due. It runs the calendar's own alerts code (server/alerts.js)
   directly on the same D1 database (binding DB), so no secret travels over the internet and
   nothing else is opened. It reads one line (taskNext) when no reminder is due.
   With the variable BEDS24_MODE it also runs the Beds24 upkeep (retry + missed bookings).
   Guest WhatsApp reminders are NOT sent automatically (the manager sends them by hand).

   Deploy: `cd cron && npx wrangler deploy`. In the dashboard it was uploaded as one bundled file:
   `npx esbuild cron/worker.js --bundle --format=esm --minify`. */
import { runTaskAlerts } from '../server/alerts.js';
import { upkeep } from '../server/app.js';

const SITE = 'https://shavit-calendar.pages.dev';
export default {
  async scheduled(event, env) {
    const r = await runTaskAlerts(env.DB, env, SITE);
    if (!r.skipped) console.log(JSON.stringify(r));
    // Beds24 upkeep (only when the Worker has the variable BEDS24_MODE = "live" or "read"): send
    // again what is waiting, and every 10 minutes ask Beds24 for a booking whose notification was
    // missed. So it also happens when no screen of the calendar is open.
    if (env.BEDS24_MODE && env.BEDS24_MODE !== 'mock') {
      await upkeep(env.DB, Object.assign({ INTEGRATIONS: 'mock', BEDS24_STORED_KEY: '1' }, env), SITE, { timer: true }).catch(e => console.log('upkeep: ' + ((e && e.message) || e)));
    }
  },
};
