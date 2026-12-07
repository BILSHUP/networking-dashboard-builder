// Caddie Cam offline app shell. Scope: /golf/ (registered from js/app.js). The site's root /sw.js is separate.
// Code and pages (HTML / CSS / JS / manifest): the network gets NET_TIMEOUT_MS to answer; after that the
// cached copy is served (and, for SLOW_MEMORY_MS, other code is served from cache straight away) so a weak-but-connected signal on the course never leaves a blank screen. The
// network request keeps going in the background and refreshes the cache; if it brings a changed file
// after a cached copy was served, open pages get a 'caddie-update' message and offer a reload. Icons and
// vendored Leaflet are cache-first. Map tiles, course and weather APIs are cross-origin and pass straight through.
// Bump VERSION when the file list changes. golf-tests/ui.test.mjs checks every js/*.js is listed here.
const VERSION = 'caddie-v3';
const NET_TIMEOUT_MS = 2500;
const SLOW_MEMORY_MS = 30000; // after a timeout, serve cached code at once for this long (one wait, not one per import level)
let slowUntil = 0;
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
  'js/calib.js',
  'js/capture.js',
  'js/core.js',
  'js/course.js',
  'js/cues.js',
  'js/detect.js',
  'js/detect-worker.js',
  'js/fit.js',
  'js/geo.js',
  'js/landing.js',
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

/** Did a file change? Compares the bytes (the shell is small; validators can lie after a re-upload). */
async function differs(a, b) {
  const [x, y] = await Promise.all([a.arrayBuffer(), b.arrayBuffer()]);
  if (x.byteLength !== y.byteLength) return true;
  const u = new Uint8Array(x), v = new Uint8Array(y);
  for (let i = 0; i < u.length; i++) if (u[i] !== v[i]) return true;
  return false;
}

async function notifyUpdate() {
  for (const c of await self.clients.matchAll({ type: 'window' })) c.postMessage({ type: 'caddie-update' });
}

/** Network with a time limit, falling back to cache; the network answer always refreshes the cache. */
function codeResponse(e) {
  const req = e.request;
  let servedStale = false, stored = null;
  const store = async (res) => {
    const cache = await caches.open(VERSION);
    const old = await cache.match(req, { ignoreSearch: true });
    const changed = old ? await differs(old, res.clone()) : false;
    await cache.put(req, res);
    if (changed && servedStale) await notifyUpdate();
  };
  const net = fetch(req).then((res) => { if (res.ok && res.type !== 'opaque') stored = store(res.clone()); return res; });
  e.waitUntil(net.then(() => stored, () => null).catch(() => null));
  const cached = () => caches.match(req, { ignoreSearch: true }).then((r) => r || (req.mode === 'navigate' ? caches.match('index.html') : undefined));
  let timer;
  // the network just proved slow: don't make every module in the import chain wait out its own timeout
  const budget = req.mode !== 'navigate' && Date.now() < slowUntil ? 0 : NET_TIMEOUT_MS;
  const late = new Promise((r) => (timer = setTimeout(r, budget, 'slow')));
  return Promise.race([net, late]).then(
    (res) => { clearTimeout(timer); if (res !== 'slow') { if (budget) slowUntil = 0; return res; } if (budget) slowUntil = Date.now() + SLOW_MEMORY_MS; return cached().then((c) => { if (c) { servedStale = true; return c; } return net; }); },
    () => { clearTimeout(timer); return cached().then((c) => { if (c) { servedStale = true; return c; } return Response.error(); }); },
  ).catch(() => Response.error());
}

self.addEventListener('fetch', (e) => {
  const req = e.request, url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== location.origin || !url.pathname.startsWith(new URL(self.registration.scope).pathname)) return;
  if (req.mode === 'navigate' || isCode(url)) return e.respondWith(codeResponse(e));
  e.respondWith(caches.match(req).then((hit) => hit || fetch(req).then((res) => {
    if (res.ok) { const copy = res.clone(); caches.open(VERSION).then((c) => c.put(req, copy)); }
    return res;
  })));
});
