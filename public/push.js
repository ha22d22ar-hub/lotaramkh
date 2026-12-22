// נטען בתוך ה-service worker
self.addEventListener('push', (e) => {
  const d = e.data ? e.data.json() : {}
  e.waitUntil(self.registration.showNotification(d.title || 'ניהול המחלקה', { body: d.body, icon: 'icon-192.png', badge: 'icon-192.png', dir: 'rtl', lang: 'he', data: { url: d.url || '' } }))
})
self.addEventListener('notificationclick', (e) => {
  e.notification.close()
  const url = new URL('#/' + e.notification.data.url, self.registration.scope).href
  e.waitUntil(self.clients.matchAll({ type: 'window' }).then(async (all) => {
    if (!all.length) return self.clients.openWindow(url)
    await all[0].focus()
    all[0].postMessage({ go: e.notification.data.url })
  }))
})
