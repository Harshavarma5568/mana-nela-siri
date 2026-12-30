self.addEventListener('push', event => {
  const order = event.data?.text()
  if (!/^MNS-[\w-]{1,124}$/.test(order)) return
  event.waitUntil(self.registration.showNotification('MANA NELA SIRI', {
    body: 'New paid order. Open the owner workspace to review.',
    tag: 'paid-' + order,
    data: order,
  }))
})

self.addEventListener('notificationclick', event => {
  event.notification.close()
  const order = event.notification.data
  if (!/^MNS-[\w-]{1,124}$/.test(order)) return
  const target = new URL('admin#paid=' + order, self.location.href)
  event.waitUntil(self.clients.openWindow(target.href))
})
