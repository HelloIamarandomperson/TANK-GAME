// Only here so phones can show turn alerts (Android Chrome allows notifications only through a service worker).
// It caches nothing. Tapping an alert brings the game's tab to the front.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));
self.addEventListener('notificationclick', e => {
  e.notification.close();
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(list => {
    const tab = list.find(c => c.url.includes('room=')) || list[0];
    if (tab) return tab.focus();
    return self.clients.openWindow('./');
  }));
});
