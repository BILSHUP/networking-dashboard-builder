// Optional browser boot smoke test for Caddie Cam (not part of `npm run test:golf`: it needs Playwright
// and a Chromium). Run: node golf-tests/smoke-browser.mjs
//
// Serves public/ on a random local port, loads /golf/ in headless Chromium and checks:
//  - no console errors / uncaught page errors while booting and using the app;
//  - every tab renders something;
//  - a synthetic swing clip pushed through window.__caddie.inject reaches the review screen via the
//    detection worker, with a carry number, and the shot can be saved into the range session.
// Exits 0 with "SKIP" when Playwright or a browser is not available, 1 on any failure.
//
// Environment: PLAYWRIGHT_MODULE (path to playwright's index.mjs), CHROMIUM_PATH (browser binary).
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { join, extname, resolve, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const PUBLIC = resolve(HERE, '../public');
const skip = (why) => { console.log(`SKIP browser smoke test: ${why}`); process.exit(0); };

async function loadPlaywright() {
  const tries = [process.env.PLAYWRIGHT_MODULE, 'playwright', '/opt/node22/lib/node_modules/playwright/index.mjs'].filter(Boolean);
  for (const t of tries) {
    try { const m = await import(t.startsWith('/') ? pathToFileURL(t).href : t); if (m.chromium) return m; } catch { /* next */ }
  }
  return null;
}
function chromiumPath() {
  if (process.env.CHROMIUM_PATH) return process.env.CHROMIUM_PATH;
  const p = '/opt/pw-browsers/chromium-1243/chrome-linux64/chrome';
  return existsSync(p) ? p : undefined; // undefined: let Playwright use its own download
}

const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.svg': 'image/svg+xml', '.png': 'image/png' };
function serve() {
  const srv = createServer(async (req, res) => {
    let path = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    let body;
    try {
      if (path === '/__synth.mjs') { // the test clip renderer, pointed at the served physics module
        body = (await readFile(join(HERE, 'synth.mjs'), 'utf8')).replace("'../public/golf/js/physics.js'", "'/golf/js/physics.js'")
          // the H.264 round trip shells out to ffmpeg: not in a browser (the smoke clip does not use it)
          .replace("import { spawnSync } from 'node:child_process';", "const spawnSync = () => ({ error: new Error('no ffmpeg in the browser') });");
        path = 'synth.mjs';
      } else {
        if (path.endsWith('/')) path += 'index.html';
        const file = resolve(PUBLIC, '.' + path);
        if (!file.startsWith(PUBLIC)) throw new Error('outside');
        body = await readFile(file);
      }
    } catch { res.writeHead(404); return res.end('not found'); }
    res.writeHead(200, { 'content-type': TYPES[extname(path)] || 'application/octet-stream', 'cache-control': 'no-store' });
    res.end(body);
  });
  return new Promise((r) => srv.listen(0, '127.0.0.1', () => r(srv)));
}

const pw = await loadPlaywright();
if (!pw) skip('playwright is not installed (set PLAYWRIGHT_MODULE to its index.mjs)');
let browser;
try { browser = await pw.chromium.launch({ executablePath: chromiumPath() }); } catch (e) { skip('could not start Chromium: ' + String(e.message).split('\n')[0]); }

const srv = await serve();
const BASE = `http://127.0.0.1:${srv.address().port}/golf/`;
const errors = [], fails = [];
const check = (ok, what) => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}`); if (!ok) fails.push(what); };
try {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, serviceWorkers: 'block' });
  const page = await ctx.newPage();
  page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  page.on('requestfailed', (r) => errors.push('requestfailed: ' + r.url()));
  await page.goto(BASE, { waitUntil: 'load' });
  await page.waitForFunction(() => document.querySelector('#view-play')?.children.length > 0, null, { timeout: 10000 }).catch(() => {});
  check(await page.evaluate(() => document.querySelector('#view-play').children.length > 0), 'app boots and renders the Play tab');

  for (const tab of ['play', 'track', 'bag', 'insights', 'settings']) {
    await page.click(`#tabs [data-tab=${tab}]`);
    await page.waitForTimeout(250);
    const r = await page.evaluate((t) => { const v = document.querySelector('#view-' + t); return { shown: !v.hidden, kids: v.children.length, cur: document.querySelector(`#tabs [data-tab=${t}]`).getAttribute('aria-current') }; }, tab);
    check(r.shown && r.kids > 0 && r.cur === 'page', `tab ${tab} renders`);
  }

  await page.click('#tabs [data-tab=track]');
  const res = await page.evaluate(async () => {
    const { renderReal } = await import('/__synth.mjs');
    const { makeCamera, focalPx } = await import('/golf/js/fit.js');
    const W = 960, H = 540, f = focalPx(26, W), ball = [470, 430], target = [485, 210];
    const cam = makeCamera({ view: 'dtl', hand: 'R', f, W, H, dist: 3, height: 1, ball, target });
    const clip = renderReal(cam, { ballSpeed: 50, vla: 19, hla: 3, spin: 5500, spinAxis: 0 }, { ball, fps: 60, noise: 3, shake: 0.7, shutter: 0.5 });
    const t0 = performance.now();
    await window.__caddie.inject(clip.frames, W, H, ball, target);
    return { ms: Math.round(performance.now() - t0), step: window.__caddie.T.step, pts: window.__caddie.T.obs.length, head: document.querySelector('#tres h2')?.textContent || '' };
  });
  check(res.step === 'review', `synthetic clip reaches review (${res.ms} ms, step=${res.step})`);
  check(res.pts >= 3, `ball tracked (${res.pts} points)`);
  check(page.workers().some((w) => w.url().includes('detect-worker.js')), 'detection ran in the Web Worker');
  check(/carry/.test(res.head), `result headline shows carry ("${res.head.trim()}")`);
  check(await page.isVisible('#tx #rplay'), 'replay button is shown');
  check(await page.isVisible('#save'), 'save button is visible');
  // the tracer: auto replay after analysis, Stop, colour pick, share image, landing mark
  check(await page.evaluate(() => !!window.__caddie.T.path && !!window.__caddie.T.play), 'tracer replay starts after analysis');
  await page.click('#tx #rplay');
  check(await page.evaluate(() => !window.__caddie.T.play), 'Stop ends the replay');
  await page.click('[data-col="#1ea7ff"]');
  check(await page.evaluate(async () => (await import('/golf/js/core.js')).S.settings.tracer === '#1ea7ff'), 'tracer colour can be changed');
  await page.click('#tx #rshare');
  await page.waitForSelector('.sheet img.sharepv', { timeout: 5000 }).then(() => check(true, 'Share image prepares the picture first'), () => check(false, 'Share image prepares the picture first'));
  await page.keyboard.press('Escape');
  await page.waitForTimeout(300);
  await page.click('#landtap');
  await page.waitForTimeout(900); // the stage scrolls into view
  const box = await page.locator('#ov').boundingBox();
  await page.mouse.click(box.x + box.width * 0.52, box.y + box.height * 0.5);
  check(await page.evaluate(() => window.__caddie.T.landMode && !!window.__caddie.T.land), 'landing mark can be placed on the video');
  await page.click('#landok');
  check(await page.evaluate(() => !window.__caddie.T.landMode), 'landing mark confirmed');
  const before = await page.evaluate(async () => (await import('/golf/js/core.js')).S.shots.length);
  await page.click('#save');
  await page.waitForTimeout(400);
  const after = await page.evaluate(async () => (await import('/golf/js/core.js')).S.shots.length);
  check(after === before + 1, 'saving adds the shot');
  check(await page.evaluate(() => !!document.querySelector('#tsess tr.flash')), 'saved club is highlighted in the range session');
  await ctx.close();
} catch (e) {
  fails.push('exception: ' + e.message);
  console.log('FAIL', e.message);
} finally {
  await browser.close();
  srv.close();
}
check(!errors.length, 'no console or page errors' + (errors.length ? ':\n  ' + errors.join('\n  ') : ''));
console.log(fails.length ? `\n${fails.length} browser smoke check(s) failed` : '\nbrowser smoke test passed');
process.exit(fails.length ? 1 : 0);
