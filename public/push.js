// נטען בתוך ה-service worker
self.addEventListener('push', (e) => {
  const d = e.data ? e.data.json() : {}
  e.waitUntil(self.registration.showNotification(d.title || 'ניהול המחלקה', { body: d.body, icon: 'icon-192.png', badge: 'icon-192.png', dir: 'rtl', lang: 'he', data: { url: d.url || '' },
    // משימה חדשה נשארת על המסך עד שמגיבים, עם כפתור אישור במכשירים שתומכים
    ...(d.ack && { requireInteraction: true, vibrate: [200, 100, 200], actions: [{ action: 'ack', title: 'אישור קבלה' }, { action: 'open', title: 'פתח' }] }) }))
})
self.addEventListener('notificationclick', (e) => {
  e.notification.close()
  const go = e.notification.data.url + (e.action === 'ack' ? '?ack=1' : '')
  const url = new URL('#/' + go, self.registration.scope).href
  e.waitUntil(self.clients.matchAll({ type: 'window' }).then(async (all) => {
    if (!all.length) return self.clients.openWindow(url)
    await all[0].focus()
    all[0].postMessage({ go })
  }))
})
