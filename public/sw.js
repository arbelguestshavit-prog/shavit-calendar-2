/* Helper that the phone keeps in the background for the calendar's alerts.
   It only shows the reminders that the calendar sends and opens the booking when the
   alert is pressed. It keeps no data and does not store pages (the calendar always loads fresh). */
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));

self.addEventListener('push', e => {
  let m = {};
  try { m = e.data ? e.data.json() : {}; } catch (err) { m = { body: e.data ? e.data.text() : '' }; }
  e.waitUntil(self.registration.showNotification(m.title || 'תזכורת מהיומן', {
    body: m.body || '', tag: m.tag || undefined, renotify: !!m.tag, dir: 'rtl', lang: 'he',
    icon: '/icons/icon-192.png', data: { url: m.url || '/#board' },
  }));
});

self.addEventListener('notificationclick', e => {
  e.notification.close();
  const url = new URL((e.notification.data && e.notification.data.url) || '/#board', self.location.origin).href;
  e.waitUntil((async () => {
    const all = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const c of all) {
      if (new URL(c.url).origin === self.location.origin) { await c.focus(); if ('navigate' in c) { try { await c.navigate(url); } catch (err) { /* focus is enough */ } } return; }
    }
    await self.clients.openWindow(url);
  })());
});
