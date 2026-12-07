// Ball detection off the main thread. This file is both the worker script and the main-thread client:
//  - loaded as a module Worker, it runs detectShot on the frames it is sent;
//  - imported on the main thread, detectShotAsync() posts the job to that worker and falls back to running
//    detectShot right here when Workers (or module Workers) are not available, or the worker crashes or hangs.
//
// The caller's frames are never handed over: their pixels are copied into one buffer that is transferred
// (so the copy costs one memcpy, not a structured clone), and the originals stay usable for drawing the
// preview while the job runs, for a second analysis, and for the main-thread fallback.
import { detectShot } from './detect.js';

const IN_WORKER = typeof WorkerGlobalScope !== 'undefined' && typeof self !== 'undefined' && self instanceof WorkerGlobalScope;

if (IN_WORKER) {
  self.onmessage = (e) => {
    const { id, buf, ts, W, H, ball, opts } = e.data || {};
    try {
      const n = W * H, frames = ts.map((t, i) => ({ t, g: new Uint8Array(buf, i * n, n) }));
      self.postMessage({ id, res: detectShot(frames, W, H, ball, opts) });
    } catch (err) {
      self.postMessage({ id, error: String(err?.message || err) });
    }
  };
  self.postMessage({ ready: true });
}

/** True when every frame holds a full W*H picture (not a detached / emptied buffer). */
export function framesUsable(frames, W, H) {
  return Array.isArray(frames) && frames.length > 0 && frames.every((f) => f && f.g && f.g.length === W * H && f.g.buffer.byteLength > 0);
}

/** Copy the frames' pixels into one transferable buffer. */
export function packFrames(frames, W, H) {
  const n = W * H, buf = new ArrayBuffer(n * frames.length), all = new Uint8Array(buf);
  frames.forEach((f, i) => all.set(f.g, i * n));
  return { buf, ts: frames.map((f) => f.t) };
}

/** How long a job may take before the worker is presumed hung: generous, since phones are slow. */
export const jobTimeout = (nFrames) => 20000 + 400 * nFrames;

/**
 * The worker client, with its environment injected so the logic runs (and is tested) without a browser.
 *  spawn()           -> a Worker-like object { postMessage, terminate, onmessage, onerror } or throws
 *  fallback(...args) -> detectShot on this thread
 *  timeoutFor(n)     -> ms a job on n frames may take; startTimeout = ms the worker may take to load
 * Jobs run one at a time (a second call waits for the first). A job that times out, or whose worker
 * crashes, terminates that worker and is re-run by the fallback; the next job starts a fresh worker.
 * After maxFailures failed starts/crashes in a row the worker is given up on for good.
 */
export function makeDetectClient({ spawn, fallback = detectShot, timeoutFor = jobTimeout, startTimeout = 5000, maxFailures = 2 } = {}) {
  let worker = null, failures = 0, seq = 0, tail = Promise.resolve();
  const stats = { worker: 0, fallback: 0, timeouts: 0, crashes: 0 };
  const kill = (w) => { try { w.terminate(); } catch { /* already gone */ } if (worker === w) worker = null; };
  const start = () => new Promise((resolve, reject) => {
    let w;
    try { w = spawn(); } catch (err) { reject(err); return; }
    const timer = setTimeout(() => { kill(w); reject(new Error('detect worker did not start')); }, startTimeout);
    w.onmessage = (e) => { if (e.data?.ready) { clearTimeout(timer); resolve(w); } };
    w.onerror = (e) => { clearTimeout(timer); e?.preventDefault?.(); kill(w); reject(new Error(e?.message || 'detect worker failed')); };
  });
  const getWorker = async () => {
    if (worker) return worker;
    if (!spawn || failures >= maxFailures) return null;
    try { worker = await start(); return worker; } catch { failures++; return null; }
  };
  const local = (frames, W, H, ball, opts) => { stats.fallback++; return fallback(frames, W, H, ball, opts); };
  const runOne = async (frames, W, H, ball, opts) => {
    if (!framesUsable(frames, W, H)) return { error: 'no-frames' }; // never analyse emptied buffers
    const w = await getWorker();
    if (!w) return local(frames, W, H, ball, opts);
    const { buf, ts } = packFrames(frames, W, H), id = ++seq;
    const out = await new Promise((resolve) => {
      let done = false;
      const finish = (r) => { if (done) return; done = true; clearTimeout(timer); resolve(r); };
      const timer = setTimeout(() => { stats.timeouts++; failures++; kill(w); finish({ retry: true }); }, timeoutFor(frames.length));
      w.onmessage = (e) => { const d = e.data || {}; if (d.id === id) finish(d); };
      w.onerror = (e) => { e?.preventDefault?.(); stats.crashes++; failures++; kill(w); finish({ retry: true }); };
      try { w.postMessage({ id, buf, ts, W, H, ball, opts }, [buf]); } catch { finish({ retry: true, unsent: true }); }
    });
    if (out.retry) return local(frames, W, H, ball, opts); // the originals are intact: run it here
    failures = 0; stats.worker++;
    if (out.error) throw new Error(out.error);
    return out.res;
  };
  return {
    stats,
    /** detectShot(frames, W, H, ball, opts) off the main thread. opts must be plain data (no functions). */
    run(frames, W, H, ball, opts = {}) {
      const p = tail.then(() => runOne(frames, W, H, ball, opts));
      tail = p.catch(() => {});
      return p;
    },
  };
}

let client = null;
/** detectShot(frames, W, H, ball, opts) in a Web Worker; frames are left untouched. */
export function detectShotAsync(frames, W, H, ball, opts = {}) {
  if (!client) {
    const spawn = typeof Worker === 'undefined' ? null : () => new Worker(new URL('./detect-worker.js', import.meta.url), { type: 'module' });
    client = makeDetectClient({ spawn });
  }
  return client.run(frames, W, H, ball, opts);
}
