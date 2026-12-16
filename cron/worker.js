/* A tiny scheduled Worker (Pages has no timers): every 5 minutes it sends the phone alerts of the
   manager's reminders that are due. It runs the calendar's own code directly on the same D1
   database (binding DB), so no secret travels over the internet and nothing else is opened.
   The calendar checks one line (taskNext) and does nothing when no reminder is due.
   Guest WhatsApp reminders are NOT sent automatically (the manager sends them by hand).

   Deploy: `cd cron && npx wrangler deploy` (bundles ../server). In the dashboard it was pasted as
   one bundled file: `npx esbuild cron/worker.js --bundle --format=esm --minify`. */
import { handle } from '../server/app.js';

const SITE = 'https://shavit-calendar.pages.dev';
export default {
  async scheduled(event, env, ctx) {
    const req = new Request(`${SITE}/api/tasks/notify`, { method: 'POST', headers: { 'sec-fetch-site': 'same-origin', 'content-type': 'application/json' }, body: '{}' });
    const r = await handle(req, Object.assign({ PUBLIC_URL: SITE }, env), ctx);
    const text = await r.text();
    if (r.status !== 200 || !/"skipped":true/.test(text)) console.log(r.status, text);
  },
};
