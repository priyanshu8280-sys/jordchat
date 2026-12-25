// Keeps the app itself available offline. It never stores anything from /api/.
const CACHE = 'jordchat-app-2';
self.addEventListener('install', (e) => { self.skipWaiting(); e.waitUntil(caches.open(CACHE).then((c) => c.addAll(['/', '/theme.js', '/icon.svg']))); });
self.addEventListener('activate', (e) => e.waitUntil(caches.keys().then((all) => Promise.all(all.filter((n) => n !== CACHE).map((n) => caches.delete(n)))).then(() => self.clients.claim())));
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin || url.pathname.startsWith('/api/')) return;
  const save = async (key, res) => { if (res.ok) { const c = await caches.open(CACHE); await c.put(key, res.clone()); } return res; };
  if (e.request.mode === 'navigate') return e.respondWith(fetch(e.request).then((r) => save('/', r)).catch(() => caches.match('/')));
  if (url.pathname.startsWith('/assets/')) return e.respondWith(caches.match(e.request).then((hit) => hit || fetch(e.request).then((r) => save(e.request, r))));
  e.respondWith(fetch(e.request).then((r) => save(e.request, r)).catch(() => caches.match(e.request)));
});
self.addEventListener('message', async (e) => {
  // The page lists the files it uses, so old versions can be cleared out.
  if (!Array.isArray(e.data?.keep)) return;
  const c = await caches.open(CACHE);
  for (const req of await c.keys()) { const p = new URL(req.url).pathname; if (p.startsWith('/assets/') && !e.data.keep.includes(p)) await c.delete(req); }
});
