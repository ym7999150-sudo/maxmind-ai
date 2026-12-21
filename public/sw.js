/* MAXMIND AI service worker: installable app shell. Never caches /api/* (private, live data). */
const CACHE = 'mm-shell-v4.11.1';
const SHELL = ['/', '/index.html', '/css/app.css', '/js/main.js', '/js/core.js', '/js/i18n.js', '/js/icons.js', '/js/onboard.js', '/js/pet.js', '/js/office.mjs', '/brand/logo.svg', '/favicon.svg', '/manifest.webmanifest'];
self.addEventListener('install', (e) => { e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting())); });
self.addEventListener('activate', (e) => { e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener('fetch', (e) => {
  const req = e.request; const url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== location.origin || url.pathname.startsWith('/api/')) return;
  if (req.mode === 'navigate') { e.respondWith(fetch(req).then((r) => { const copy = r.clone(); caches.open(CACHE).then((c) => c.put('/', copy)); return r; }).catch(() => caches.match('/'))); return; }
  if (/^\/(css|js|brand)\/|\.(svg|png|ico|webmanifest)$/.test(url.pathname)) {
    e.respondWith(caches.open(CACHE).then(async (c) => { const hit = await c.match(req); const net = fetch(req).then((r) => { if (r.ok) c.put(req, r.clone()); return r; }).catch(() => hit); return hit || net; }));
  }
});
