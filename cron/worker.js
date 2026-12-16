/* A tiny scheduled Worker (Pages has no timers): every 5 minutes it asks the calendar to send
   the phone alerts of the manager's reminders that are due (/api/tasks/notify). The calendar
   checks one line in the database and does nothing when no reminder is due.
   Guest WhatsApp reminders are NOT sent automatically (the manager sends them by hand). */
export default {
  async scheduled(event, env, ctx) {
    ctx.waitUntil(fetch(`${env.CALENDAR_URL}/api/tasks/notify`, { method: 'POST', headers: { 'x-shavit-secret': env.CRON_SECRET, 'content-type': 'application/json' }, body: '{}' }));
  },
};
