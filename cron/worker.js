/* A tiny scheduled Worker (Pages has no timers): every 5 minutes it sends the phone alerts of the
   manager's reminders that are due. It runs the calendar's own alerts code (server/alerts.js)
   directly on the same D1 database (binding DB), so no secret travels over the internet and
   nothing else is opened. It reads one line (taskNext) when no reminder is due.
   Guest WhatsApp reminders are NOT sent automatically (the manager sends them by hand).

   Deploy: `cd cron && npx wrangler deploy`. In the dashboard it was uploaded as one bundled file:
   `npx esbuild cron/worker.js --bundle --format=esm --minify`. */
import { runTaskAlerts } from '../server/alerts.js';

const SITE = 'https://shavit-calendar.pages.dev';
export default {
  async scheduled(event, env) {
    const r = await runTaskAlerts(env.DB, env, SITE);
    if (!r.skipped) console.log(JSON.stringify(r));
  },
};
