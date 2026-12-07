// Animated tracer replay of a tracked shot, plus image / video export.
// The timing and path helpers are pure (node-tested); the drawing helpers take a 2D context.
import { simulate } from './physics.js';

// ---- pure helpers -------------------------------------------------------------
/**
 * Like fit.projectFlight(), but keeps the flight time of every projected point so the tracer can be
 * drawn "up to time t". Returns [{ t, u, v }] (image pixels) and the simulated flight.
 */
export function timedPath(cam, launch, z0 = 0, maxT = 8) {
  const sim = simulate(launch, { z0: z0 + 0.0213 }, { dt: 0.01, maxT });
  const pts = [];
  for (const p of sim.pts) { const q = cam.project([p.x, p.y, Math.max(0.0213, p.z)]); if (q && isFinite(q[0]) && isFinite(q[1])) pts.push({ t: p.t, u: q[0], v: q[1] }); }
  return { pts, sim };
}

/** The part of a timed path flown by flight time t, ending with an interpolated point exactly at t. */
export function pathUntil(pts, t) {
  if (!pts.length || t <= pts[0].t) return [];
  const out = [];
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i];
    if (p.t <= t) { out.push(p); continue; }
    const a = pts[i - 1], f = (t - a.t) / Math.max(1e-9, p.t - a.t);
    if (f > 0) out.push({ t, u: a.u + (p.u - a.u) * f, v: a.v + (p.v - a.v) * f });
    break;
  }
  return out;
}

const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const easeOut = (u) => 1 - (1 - u) ** 3;

/**
 * Replay clock. ft = flight time (s, relative to launch; negative before impact) of each frame that will
 * be shown, ascending. The recorded frames play back slowed so they last ~2 s, then the tracer carries
 * on over the last frame to the landing (hang time) with an ease-out.
 * Returns { at(ms) -> { frame, t, phase: 'video'|'tail'|'done' }, videoMs, tailMs, totalMs }.
 */
export function replayClock(ft, hang, { videoTargetMs = 2000, minRate = 1000, maxRate = 8000 } = {}) {
  const n = ft.length, f0 = n ? ft[0] : 0, f1 = n ? ft[n - 1] : 0;
  const span = Math.max(1e-3, f1 - f0);
  const rate = n > 1 ? clamp(videoTargetMs / span, minRate, maxRate) : minRate; // ms of playback per second of flight
  const videoMs = n > 1 ? span * rate : 0;
  const rest = Math.max(0, hang - Math.max(0, f1));
  const tailMs = rest > 0 ? clamp(rest * 450, 700, 2400) : 0;
  const at = (ms) => {
    if (ms < videoMs) {
      const t = f0 + ms / rate;
      let lo = 0, hi = n - 1; // last frame with ft <= t
      while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (ft[mid] <= t) lo = mid; else hi = mid - 1; }
      return { frame: lo, t, phase: 'video' };
    }
    const u = tailMs ? clamp((ms - videoMs) / tailMs, 0, 1) : 1;
    const t = Math.max(0, f1) + rest * easeOut(u);
    return { frame: Math.max(0, n - 1), t: u >= 1 ? Math.max(hang, f1) : t, phase: u >= 1 ? 'done' : 'tail' };
  };
  return { at, videoMs, tailMs, totalMs: videoMs + tailMs };
}

/** Pick a MediaRecorder mime type the browser supports (or '' when none / no MediaRecorder). */
export function pickMime(isSupported) {
  for (const m of ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm', 'video/mp4']) if (isSupported(m)) return m;
  return '';
}

// ---- drawing --------------------------------------------------------------------
/** Wide red glow plus a thin white core, with a glowing ball at the head. k = line scale. */
export function drawTracer(g, pts, k = 1) {
  if (pts.length < 2) return;
  g.save(); g.lineCap = 'round'; g.lineJoin = 'round';
  const path = () => { g.beginPath(); g.moveTo(pts[0].u, pts[0].v); for (let i = 1; i < pts.length; i++) g.lineTo(pts[i].u, pts[i].v); };
  path(); g.shadowColor = '#ff3b2f'; g.shadowBlur = 22 * k; g.strokeStyle = 'rgba(255,72,52,.9)'; g.lineWidth = 9 * k; g.stroke();
  path(); g.shadowBlur = 8 * k; g.shadowColor = '#ffd9d2'; g.strokeStyle = '#fff'; g.lineWidth = 2.4 * k; g.stroke();
  const h = pts[pts.length - 1];
  g.shadowBlur = 16 * k; g.shadowColor = '#fff'; g.fillStyle = '#fff'; g.beginPath(); g.arc(h.u, h.v, 3.6 * k, 0, 7); g.fill();
  g.restore();
}

export function drawLanding(g, p, k = 1) {
  g.save(); g.shadowColor = '#000'; g.shadowBlur = 6 * k;
  g.strokeStyle = '#ffc24d'; g.lineWidth = 2.5 * k;
  for (const r of [7, 14]) { g.beginPath(); g.arc(p.u, p.v, r * k, 0, 7); g.stroke(); }
  g.fillStyle = '#ffc24d'; g.beginPath(); g.arc(p.u, p.v, 3 * k, 0, 7); g.fill();
  g.restore();
}

/** Big carry / total label in the bottom-left corner. */
export function drawLabel(g, W, H, big, small, k = 1) {
  g.save();
  const fb = Math.round(34 * k), fs = Math.round(17 * k), pad = 12 * k;
  g.font = `800 ${fb}px -apple-system, "Segoe UI", Roboto, sans-serif`; const wb = g.measureText(big).width;
  g.font = `600 ${fs}px -apple-system, "Segoe UI", Roboto, sans-serif`; const ws = small ? g.measureText(small).width : 0;
  const bw = Math.max(wb, ws) + pad * 2, bh = fb + (small ? fs + 6 * k : 0) + pad * 1.6, x = 12 * k, y = H - bh - 12 * k;
  g.fillStyle = 'rgba(0,0,0,.62)'; g.beginPath(); g.roundRect ? g.roundRect(x, y, bw, bh, 10 * k) : g.rect(x, y, bw, bh); g.fill();
  g.fillStyle = '#fff'; g.textBaseline = 'top';
  g.font = `800 ${fb}px -apple-system, "Segoe UI", Roboto, sans-serif`; g.fillText(big, x + pad, y + pad * 0.8);
  if (small) { g.fillStyle = '#ffd36b'; g.font = `600 ${fs}px -apple-system, "Segoe UI", Roboto, sans-serif`; g.fillText(small, x + pad, y + pad * 0.8 + fb + 4 * k); }
  g.restore();
}

// ---- playback -------------------------------------------------------------------
/**
 * Play the replay on canvas. o = { canvas, ft, hang, pts, paint(i, ctx) -> maybe a Promise, label: [big, small], k }.
 * paint draws frame i (index into ft) as the background; it may be async (seeking a <video>).
 * Returns { stop(), done: Promise }.
 */
export function playReplay(o) {
  const { canvas } = o, g = canvas.getContext('2d'), W = canvas.width, H = canvas.height, k = o.k ?? Math.max(1, W / 480);
  const bg = document.createElement('canvas'); bg.width = W; bg.height = H; const bgx = bg.getContext('2d');
  const clock = replayClock(o.ft, o.hang);
  let shown = -1, want = 0, painting = false, stopped = false, t0 = null, raf = 0, resolve;
  const done = new Promise((r) => (resolve = r));
  const paint = (i) => {
    painting = true;
    Promise.resolve().then(() => o.paint(i, bgx)).catch(() => {}).then(() => { shown = i; painting = false; if (want !== shown && !stopped) paint(want); });
  };
  const frame = (now) => {
    if (stopped) return;
    if (t0 == null) t0 = now;
    // hold the clock while the very first background frame is still loading
    if (shown < 0) { if (!painting) paint(0); t0 = now; raf = requestAnimationFrame(frame); return; }
    const s = clock.at(now - t0);
    want = s.frame; if (want !== shown && !painting) paint(want);
    render(s.t, s.phase === 'done');
    if (s.phase === 'done') { stopped = true; resolve(true); return; }
    raf = requestAnimationFrame(frame);
  };
  const render = (t, end) => {
    g.clearRect(0, 0, W, H); g.drawImage(bg, 0, 0);
    const p = pathUntil(o.pts, t);
    drawTracer(g, p, k);
    if (end && o.pts.length) { drawLanding(g, o.pts[o.pts.length - 1], k); if (o.label) drawLabel(g, W, H, o.label[0], o.label[1], k); }
  };
  raf = requestAnimationFrame(frame);
  return { stop() { if (stopped) return; stopped = true; cancelAnimationFrame(raf); resolve(false); }, done, clock };
}

/** Draw the finished still (last frame, full tracer, landing, label) — for sharing without playing. */
export async function drawFinal(o) {
  const g = o.canvas.getContext('2d'), W = o.canvas.width, H = o.canvas.height, k = o.k ?? Math.max(1, W / 480);
  g.clearRect(0, 0, W, H);
  await o.paint(Math.max(0, o.ft.length - 1), g);
  drawTracer(g, o.pts, k);
  if (o.pts.length) drawLanding(g, o.pts[o.pts.length - 1], k);
  if (o.label) drawLabel(g, W, H, o.label[0], o.label[1], k);
}

/** Record whatever run() draws on the canvas to a video Blob (null when the browser can't). */
export async function recordCanvas(canvas, run, fps = 30) {
  if (typeof MediaRecorder === 'undefined' || !canvas.captureStream) return null;
  const mime = pickMime((m) => MediaRecorder.isTypeSupported?.(m));
  const stream = canvas.captureStream(fps), chunks = [];
  const rec = new MediaRecorder(stream, mime ? { mimeType: mime, videoBitsPerSecond: 4e6 } : undefined);
  rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
  const stopped = new Promise((r) => (rec.onstop = r));
  rec.start(100);
  try { await run(); await new Promise((r) => setTimeout(r, 400)); } finally { rec.stop(); stream.getTracks().forEach((t) => t.stop()); }
  await stopped;
  return new Blob(chunks, { type: (mime || 'video/webm').split(';')[0] });
}

export const canvasBlob = (canvas, type = 'image/png') => new Promise((res) => canvas.toBlob(res, type, 0.92));

/**
 * Wrap a finished blob for sharing. Do the slow work (drawing, encoding, recording) first, then show a
 * Share button whose click calls shareNow(): browsers only open the share sheet from a fresh user
 * gesture, so navigator.share must not wait behind any await.
 * Returns { blob, name, file, canShare } (canShare: this browser can share this file).
 */
export function prepareShare(blob, name, nav = globalThis.navigator) {
  const file = blob && typeof File !== 'undefined' ? new File([blob], name, { type: blob.type }) : null;
  let canShare = false;
  try { canShare = !!(file && nav?.share && nav.canShare?.({ files: [file] })); } catch { canShare = false; }
  return { blob, name, file, canShare };
}

/**
 * Open the system share sheet for a prepared file. Call it synchronously from the click handler: it
 * calls nav.share before returning. Resolves to 'shared' | 'cancelled' | 'error' | 'unsupported'.
 */
export function shareNow(p, nav = globalThis.navigator, title = 'Caddie Cam shot') {
  if (!p?.canShare) return Promise.resolve('unsupported');
  let pr;
  try { pr = nav.share({ files: [p.file], title }); } catch (e) { return Promise.resolve(e?.name === 'AbortError' ? 'cancelled' : 'error'); }
  return Promise.resolve(pr).then(() => 'shared', (e) => (e?.name === 'AbortError' ? 'cancelled' : 'error'));
}

/** Save a blob as a file (download). */
export function downloadBlob(blob, name) {
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name;
  document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}
