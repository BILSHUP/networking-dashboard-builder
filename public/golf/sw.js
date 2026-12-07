// Caddie Cam offline app shell. Scope: /golf/ (registered from js/app.js). The site's root /sw.js is separate.
// Code (HTML / CSS / JS / manifest) is network-first so updates land immediately, with the cache as the
// offline fallback; icons and vendored Leaflet are cache-first. Map tiles, course and weather APIs are
// cross-origin and pass straight through.
// Bump VERSION when the file list changes. golf-tests/sw.test.mjs checks every js/*.js is listed here.
const VERSION = 'caddie-v1';
const PRECACHE = [
  './',
  'index.html',
  'styles.css',
  'manifest.webmanifest',
  'icon.svg',
  'icon-192.png',
  'icon-512.png',
  'apple-touch-icon.png',
  'js/app.js',
  'js/capture.js',
  'js/core.js',
  'js/course.js',
  'js/cues.js',
  'js/detect.js',
  'js/fit.js',
  'js/geo.js',
  'js/learn.js',
  'js/physics.js',
  'js/replay.js',
  'js/session.js',
  'js/store.js',
  'js/tips.js',
  'js/ui-bag.js',
  'js/ui-play.js',
  'js/ui-session.js',
  'js/ui-track.js',
  'vendor/leaflet/leaflet.css',
  'vendor/leaflet/leaflet.js',
  'vendor/leaflet/images/layers.png',
  'vendor/leaflet/images/layers-2x.png',
  'vendor/leaflet/images/marker-icon.png',
  'vendor/leaflet/images/marker-icon-2x.png',
  'vendor/leaflet/images/marker-shadow.png',
];

self.addEventListener('install', (e) => {
  // add one by one so a single missing file can't stop the whole shell from installing
  e.waitUntil(caches.open(VERSION).then((c) => Promise.all(PRECACHE.map((u) => c.add(new Request(u, { cache: 'reload' })).catch((err) => console.warn('precache', u, err))))).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k.startsWith('caddie-') && k !== VERSION).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});

const isCode = (url) => url.pathname.endsWith('/') || /\.(html|css|js|mjs|webmanifest|json)$/.test(url.pathname);

self.addEventListener('fetch', (e) => {
  const req = e.request, url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== location.origin || !url.pathname.startsWith(new URL(self.registration.scope).pathname)) return;
  if (req.mode === 'navigate' || isCode(url)) {
    e.respondWith(fetch(req).then((res) => {
      if (res.ok) { const copy = res.clone(); caches.open(VERSION).then((c) => c.put(req, copy)); }
      return res;
    }).catch(() => caches.match(req, { ignoreSearch: true }).then((r) => r || (req.mode === 'navigate' ? caches.match('index.html') : undefined)).then((r) => r || Response.error())));
    return;
  }
  e.respondWith(caches.match(req).then((hit) => hit || fetch(req).then((res) => {
    if (res.ok) { const copy = res.clone(); caches.open(VERSION).then((c) => c.put(req, copy)); }
    return res;
  })));
});
