/** L'app s'ouvre sans réseau : la dernière version vue est gardée. Le réseau passe d'abord, s'il répond en deux secondes. */
const KEPT = 'app';
const FILES = ['./', 'app.css', 'main.js', 'roads.js', 'alert.js', 'draw.js', 'zones.js', 'zones.txt', 'manifest.webmanifest', 'icon-180.png', 'icon-192.png', 'qr.png'];

self.addEventListener('install', e => {
  self.skipWaiting();
  e.waitUntil(caches.open(KEPT).then(c => c.addAll(FILES.map(f => new Request(f, { cache: 'reload' })))));
});
self.addEventListener('activate', e => e.waitUntil(clients.claim()));

self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || !url.href.startsWith(registration.scope)) return;      // les cartes sont gardées par la page
  e.respondWith((async () => {
    const cache = await caches.open(KEPT), kept = await cache.match(e.request, { ignoreSearch: true });
    const fresh = fetch(e.request, { cache: 'no-cache' }).then(async r => { if (r.ok) await cache.put(url.origin + url.pathname, r.clone()); return r; });
    e.waitUntil(fresh.catch(() => {}));
    if (!kept) return fresh;
    const late = new Promise(done => setTimeout(done, 2000, kept));
    return Promise.race([fresh.then(r => r.ok ? r : kept, () => kept), late]);
  })());
});
