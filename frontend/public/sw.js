/* PrintHub service worker: the whole app works offline, plus web push. Never caches API responses. */
const SHELL = 'printhub-shell-v5';
const CORE = ['/', '/icon.svg', '/logo-mark.png', '/favicon.png'];

self.addEventListener('install', (e) => {
  e.waitUntil((async () => {
    const cache = await caches.open(SHELL);
    await Promise.all(CORE.map((u) => cache.add(u).catch(() => {})));
    try {
      // Save every page file of this version, so any screen opens without a connection.
      const res = await fetch('/asset-manifest.json', { cache: 'no-store' });
      if (res.ok) {
        const files = await res.json();
        await Promise.all(files.filter((f) => !f.endsWith('.map')).map((f) => cache.match(f).then((hit) => hit || cache.add(f)).catch(() => {})));
        const keep = new Set(files);
        for (const req of await cache.keys()) {
          const p = new URL(req.url).pathname;
          if (p.startsWith('/assets/') && !keep.has(p)) await cache.delete(req);   // files from older versions
        }
      }
    } catch (_) { /* offline during install: files are saved as they are used */ }
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== SHELL).map((k) => caches.delete(k)))).then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== location.origin || url.pathname.startsWith('/api/') || url.pathname.startsWith('/media/')) return;
  if (req.mode === 'navigate') {
    // network first; on no connection, or a very slow one, open the saved app instead
    e.respondWith(
      Promise.race([fetch(req), new Promise((_, no) => setTimeout(no, 5000))])
        .catch(() => caches.match('/').then((shell) => shell || fetch(req)))
    );
    return;
  }
  if (url.pathname.startsWith('/assets/')) {
    e.respondWith(
      caches.match(req).then((hit) => hit || fetch(req).then((res) => {
        if (res.ok) { const copy = res.clone(); caches.open(SHELL).then((c) => c.put(req, copy)); }
        return res;
      }))
    );
  }
});

self.addEventListener('push', (e) => {
  let data = {};
  try { data = e.data ? e.data.json() : {}; } catch (_) {}
  e.waitUntil(self.registration.showNotification(data.title || 'PrintHub', {
    body: data.body || '', icon: '/icon.svg', badge: '/icon.svg', vibrate: [120, 60, 120],
    tag: data.url || 'printhub', renotify: true, data: { url: data.url || '/' },
  }));
});

self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const url = (e.notification.data && e.notification.data.url) || '/';
  e.waitUntil(self.clients.matchAll({ type: 'window' }).then((list) => {
    for (const c of list) { if ('focus' in c) { c.navigate(url); return c.focus(); } }
    return self.clients.openWindow(url);
  }));
});
