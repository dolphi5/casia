// Offline mode only (registered when Setup turns it on): opens the app's own files from the copy Setup saved when the
// network fails. Network first, so a device with internet always gets the latest deploy. PHP calls are never cached.
// shortcut: a network that hangs rather than fails waits for the browser's own timeout; add one if park Wi-Fi does that.
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin || url.pathname.endsWith('.php')) return;
  e.respondWith(fetch(e.request).catch(async () =>
    (await caches.match(e.request)) || (e.request.mode === 'navigate' && await caches.match('./')) || Response.error()));
});
