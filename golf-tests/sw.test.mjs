// Behaviour of the offline shell (public/golf/sw.js) under slow, dead and fast networks, run in a vm
// with a fake Cache API. Timers are scaled down 100× so the 2.5 s network budget takes 25 ms here.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const SRC = readFileSync(new URL('../public/golf/sw.js', import.meta.url), 'utf8');
const ORIGIN = 'https://caddie.test', SCOPE = ORIGIN + '/golf/';
const SCALE = 0.01;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function makeWorld({ cached = {}, net }) {
  const store = new Map(); // url without search -> { body, headers }
  const key = (r) => { const u = new URL(typeof r === 'string' ? new URL(r, SCOPE) : r.url); return u.origin + u.pathname; };
  for (const [path, body] of Object.entries(cached)) store.set(key(path), { body, headers: {} });
  const resp = (e) => new Response(e.body, { headers: e.headers });
  const cache = {
    match: async (r) => (store.has(key(r)) ? resp(store.get(key(r))) : undefined),
    put: async (r, res) => { store.set(key(r), { body: await res.text(), headers: Object.fromEntries(res.headers) }); },
    add: async () => {},
  };
  const messages = [], handlers = {};
  const self = {
    addEventListener: (t, fn) => (handlers[t] = fn),
    registration: { scope: SCOPE },
    clients: { matchAll: async () => [{ postMessage: (m) => messages.push(m) }], claim: async () => {} },
    skipWaiting: () => {},
  };
  const ctx = vm.createContext({
    self, location: { origin: ORIGIN }, URL, Request, Response, console, Uint8Array, Promise,
    caches: { open: async () => cache, match: cache.match, keys: async () => [], delete: async () => true },
    fetch: (req) => net(req.url),
    setTimeout: (fn, ms, ...a) => setTimeout(fn, ms * SCALE, ...a), clearTimeout,
  });
  vm.runInContext(SRC, ctx);
  const request = async (path, mode = 'cors') => {
    let p; const waits = [];
    const req = new Request(path.startsWith('http') ? path : ORIGIN + path);
    const ev = { request: { url: req.url, method: 'GET', mode }, respondWith: (x) => (p = x), waitUntil: (x) => waits.push(x) };
    handlers.fetch(ev);
    if (!p) return null; // not handled: the browser fetches it normally
    const t0 = Date.now(), res = await p;
    return { res, ms: Date.now() - t0, body: res.type === 'error' ? null : await res.text(), settled: Promise.all(waits) };
  };
  return { request, store, messages, key };
}
const ok = (body, headers) => Promise.resolve(new Response(body, { headers }));
const hang = () => new Promise(() => {});
const after = (ms, body) => new Promise((r) => setTimeout(() => r(new Response(body)), ms));

test('sw: a hanging network serves the cached app code once the time budget runs out', async () => {
  const w = makeWorld({ cached: { 'js/app.js': 'cached app' }, net: hang });
  const r = await w.request('/golf/js/app.js');
  assert.equal(r.body, 'cached app');
  assert.ok(r.ms < 2500 * SCALE * 4 + 40, `served after ${r.ms} ms`);
  assert.ok(r.ms >= 2500 * SCALE * 0.8, 'waits for the network first');
});

test('sw: a fast network wins and refreshes the cache', async () => {
  const w = makeWorld({ cached: { 'js/app.js': 'old' }, net: () => ok('new') });
  const r = await w.request('/golf/js/app.js'); await r.settled;
  assert.equal(r.body, 'new');
  assert.equal(w.store.get(w.key('js/app.js')).body, 'new');
  assert.deepEqual(w.messages, [], 'no update prompt when the fresh copy was served');
});

test('sw: offline serves cache, and navigations fall back to index.html', async () => {
  const w = makeWorld({ cached: { 'styles.css': 'css', 'index.html': '<html>' }, net: () => Promise.reject(new TypeError('offline')) });
  assert.equal((await w.request('/golf/styles.css')).body, 'css');
  assert.equal((await w.request('/golf/?from=home', 'navigate')).body, '<html>');
  const miss = await w.request('/golf/js/nope.js');
  assert.equal(miss.res.type, 'error');
});

test('sw: with nothing cached it waits for a slow network instead of failing', async () => {
  const w = makeWorld({ net: () => after(3500 * SCALE, 'slow but here') });
  const r = await w.request('/golf/js/core.js');
  assert.equal(r.body, 'slow but here');
});

test('sw: a stale copy served on a slow network is refreshed in the background and pages are told', async () => {
  const w = makeWorld({ cached: { 'js/core.js': 'v1' }, net: () => after(4000 * SCALE, 'v2') });
  const r = await w.request('/golf/js/core.js');
  assert.equal(r.body, 'v1');
  await r.settled; await sleep(5);
  assert.equal(w.store.get(w.key('js/core.js')).body, 'v2');
  assert.deepEqual(w.messages.map((m) => m.type), ['caddie-update']);
  // the same bytes arriving late is not an update
  const w2 = makeWorld({ cached: { 'js/core.js': 'same' }, net: () => after(4000 * SCALE, 'same') });
  const r2 = await w2.request('/golf/js/core.js'); await r2.settled; await sleep(5);
  assert.deepEqual(w2.messages, []);
});

test('sw: requests outside /golf/ or cross-origin are left alone', async () => {
  let fetched = 0;
  const w = makeWorld({ net: () => { fetched++; return ok('x'); } });
  assert.equal(await w.request('/other/app.js'), null);
  assert.equal(await w.request('https://maps.test/golf/x.js'), null);
  assert.equal(fetched, 0);
});

test('sw: once the network has timed out, the rest of the import chain comes from cache at once', async () => {
  const w = makeWorld({ cached: { 'js/app.js': 'a', 'js/core.js': 'c', 'js/ui-play.js': 'p' }, net: hang });
  const first = await w.request('/golf/js/app.js');
  assert.ok(first.ms >= 2500 * SCALE * 0.8);
  for (const f of ['js/core.js', 'js/ui-play.js']) {
    const r = await w.request('/golf/' + f);
    assert.equal(r.body, f === 'js/core.js' ? 'c' : 'p');
    assert.ok(r.ms < 2500 * SCALE * 0.5, `${f} waited ${r.ms} ms`);
  }
});

test('sw: a changed file is detected by its bytes even when validators match', async () => {
  const hdr = { 'last-modified': 'Mon, 07 Dec 2026 10:00:00 GMT' };
  const w = makeWorld({ cached: { 'js/tips.js': 'old' }, net: () => new Promise((r) => setTimeout(() => r(new Response('new', { headers: hdr })), 4000 * SCALE)) });
  w.store.get(w.key('js/tips.js')).headers = hdr;
  const r = await w.request('/golf/js/tips.js'); await r.settled; await sleep(5);
  assert.equal(r.body, 'old');
  assert.deepEqual(w.messages.map((m) => m.type), ['caddie-update']);
});
