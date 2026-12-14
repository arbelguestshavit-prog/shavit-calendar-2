/* A tiny scheduled Worker (Pages has no timers): every hour it asks the
   calendar to send the WhatsApp reminders that are due. Not deployed yet. */
export default {
  async scheduled(event, env, ctx) {
    ctx.waitUntil(fetch(`${env.CALENDAR_URL}/api/reminders/run`, { method: 'POST', headers: { 'x-shavit-secret': env.CRON_SECRET, 'content-type': 'application/json' }, body: '{}' }));
  },
};
