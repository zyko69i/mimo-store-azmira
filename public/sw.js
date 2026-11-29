// Service worker MiMo Store : l'application s'ouvre même sans réseau (iPhone, écran d'accueil).
// Les données restent dans le navigateur (IndexedDB) ; ici on ne met en cache que l'application.
// Les appels /api ne sont jamais mis en cache.
const CACHE = 'mimo-app-v3';
const SHELL = ['/', '/index.html', '/manifest.json', '/icon-192.png', '/icon-512.png', '/favicon.svg'];

// Met en cache la page et les fichiers de l'application qu'elle charge (JS, CSS).
async function cacheApp() {
  const c = await caches.open(CACHE);
  await c.addAll(SHELL).catch(() => undefined);
  try {
    const html = await (await fetch('/index.html', { cache: 'no-store' })).text();
    const assets = [...new Set(html.match(/\/assets\/[^"'\s>]+/g) || [])];
    if (assets.length) await c.addAll(assets);
  } catch { /* hors ligne pendant l'installation */ }
}
self.addEventListener('install', (e) => {
  e.waitUntil(cacheApp().then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});

const FONT_HOSTS = ['api.fontshare.com', 'cdn.fontshare.com', 'fonts.googleapis.com', 'fonts.gstatic.com'];

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin === self.location.origin && url.pathname.startsWith('/api')) return;

  // Pages : réseau d'abord (mises à jour immédiates), sinon la dernière version en cache.
  if (req.mode === 'navigate') {
    e.respondWith(fetch(req).then((r) => { if (r.ok) { const copy = r.clone(); caches.open(CACHE).then((c) => c.put('/index.html', copy)); } return r; })
      .catch(() => caches.match('/index.html').then((r) => r || caches.match('/'))));
    return;
  }
  // Fichiers versionnés et polices : cache d'abord.
  if ((url.origin === self.location.origin && url.pathname.startsWith('/assets/')) || FONT_HOSTS.includes(url.hostname)) {
    e.respondWith(caches.match(req).then((hit) => hit || fetch(req).then((r) => { if (r.ok || r.type === 'opaque') { const copy = r.clone(); caches.open(CACHE).then((c) => c.put(req, copy)); } return r; })));
    return;
  }
  if (url.origin === self.location.origin) {
    e.respondWith(fetch(req).then((r) => { if (r.ok) { const copy = r.clone(); caches.open(CACHE).then((c) => c.put(req, copy)); } return r; }).catch(() => caches.match(req)));
  }
});
