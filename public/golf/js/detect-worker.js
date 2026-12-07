// Ball detection off the main thread. This file is both the worker script and the main-thread client:
//  - loaded as a module Worker, it runs detectShot on the frames it is sent;
//  - imported on the main thread, detectShotAsync() posts the job to that worker and falls back to running
//    detectShot right here when Workers (or module Workers) are not available, or the worker crashes or hangs.
//
// The caller's frames are never handed over: their pixels are copied into one buffer that is transferred
// (so the copy costs one memcpy, not a structured clone), and the originals stay usable for drawing the
// preview while the job runs, for a second analysis, and for the main-thread fallback.
// To keep that copy small, frames that repeat the previous one are dropped first, exactly as detectShot's
// own dedupe would drop them (the detector reads every pixel of every kept frame -- whole-frame shake
// alignment, brightness means -- so cropping to a region would change its results). The worker sends the
// buffer back with the answer so its copy is released at once instead of whenever its GC runs.
import { detectShot, dedupe, camMapping } from './detect.js';

const IN_WORKER = typeof WorkerGlobalScope !== 'undefined' && typeof self !== 'undefined' && self instanceof WorkerGlobalScope;

/** The worker's side of one job: rebuild frame views on the transferred buffer and run the detector. */
export function runJob({ id, buf, ts, W, H, ball, opts }) {
  try {
    const n = W * H, frames = ts.map((t, i) => ({ t, g: new Uint8Array(buf, i * n, n) }));
    return { id, res: postable(detectShot(frames, W, H, ball, opts)) };
  } catch (err) {
    return { id, error: String(err?.message || err) };
  }
}

if (IN_WORKER) {
  self.onmessage = (e) => {
    const d = e.data || {}, out = runJob(d);
    try { self.postMessage({ ...out, buf: d.buf }, d.buf ? [d.buf] : []); } catch { self.postMessage(out); }
  };
  self.onmessageerror = () => self.postMessage({ id: null, messageerror: true });
  self.postMessage({ ready: true });
}

/** A detectShot result without its functions (they cannot be posted): the camera motion goes as plain data (cam). */
export function postable(res) {
  if (!res || typeof res.camData !== 'function') return res;
  const { toRef, fromRef, camData, ...rest } = res;
  return { ...rest, cam: camData() };
}
/** The reverse of postable(): toRef/fromRef rebuilt from the posted camera data. */
export function withCam(res) {
  if (!res || res.error || !('cam' in res) || res.toRef) return res;
  return { ...res, ...camMapping(res.cam) };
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

/**
 * Drop repeated frames before they are copied, the way detectShot would, and map the worker's answer
 * (which indexes the kept frames) back to indices into the caller's frames. Returns null when nothing
 * would be dropped (or the caller turned dedupe off) so the job is sent unchanged.
 */
export function slimJob(frames, W, H, opts = {}) {
  if (opts.dedupe === false || frames.length < 2) return null;
  const keep = dedupe(frames, W, H);
  if (keep.length === frames.length) return null;
  return {
    frames: keep.map((i) => frames[i]),
    opts: { ...opts, dedupe: false },
    unmap(res) {
      if (!res || res.error) return res;
      const k = (i) => keep[i] ?? i;
      return { ...res, impact: k(res.impact), obs: res.obs.map((o) => ({ ...o, frame: k(o.frame) })), candFrames: res.candFrames?.map(k),
        quality: res.quality && { ...res.quality, dropped: frames.length - keep.length + res.quality.dropped },
        ...(res.cam ? { cam: { ...res.cam, keep: res.cam.keep.map(k) } } : {}) };
    },
  };
}

/**
 * How long a job may take before the worker is presumed hung. The detector runs at ~6-22 ms a frame on a
 * laptop; this allows a phone several times slower (about 80 s for 420 frames) before giving up on it.
 */
export const jobTimeout = (nFrames) => 15000 + 150 * nFrames;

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
  let worker = null, failures = 0, seq = 0, tail = Promise.resolve(), current = null, gen = 0;
  const stats = { worker: 0, fallback: 0, timeouts: 0, crashes: 0, cancelled: 0 };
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
  const CANCELLED = { error: 'cancelled' };
  const runOne = async (frames, W, H, ball, opts, g) => {
    if (g !== gen) return CANCELLED; // cancelled while it waited its turn
    if (!framesUsable(frames, W, H)) return { error: 'no-frames' }; // never analyse emptied buffers
    const w = await getWorker();
    if (g !== gen) return CANCELLED;
    if (!w) return local(frames, W, H, ball, opts);
    const slim = slimJob(frames, W, H, opts), sent = slim ? slim.frames : frames;
    let { buf, ts } = packFrames(sent, W, H);
    const id = ++seq;
    const out = await new Promise((resolve) => {
      let done = false;
      const finish = (r) => { if (done) return; done = true; clearTimeout(timer); if (current?.id === id) current = null; resolve(r); };
      const fail = (kind) => () => { stats[kind]++; failures++; kill(w); finish({ retry: true }); };
      const timer = setTimeout(fail('timeouts'), timeoutFor(sent.length));
      current = { id, cancel: () => { stats.cancelled++; kill(w); finish(CANCELLED); } };
      w.onmessage = (e) => { const d = e.data || {}; if (d.id === id) finish(d); else if (d.messageerror) fail('crashes')(); };
      w.onerror = (e) => { e?.preventDefault?.(); fail('crashes')(); };
      w.onmessageerror = fail('crashes'); // the answer could not be deserialised
      try { w.postMessage({ id, buf, ts, W, H, ball, opts: slim ? slim.opts : opts }, [buf]); } catch { finish({ retry: true, unsent: true }); }
      buf = null; // transferred (or failed): this side keeps no reference to the copy
    });
    if (out === CANCELLED) return CANCELLED;
    if (out.retry) return local(frames, W, H, ball, opts); // the originals are intact: run it here
    failures = 0; stats.worker++;
    if (out.error) throw new Error(out.error);
    return withCam(slim ? slim.unmap(out.res) : out.res);
  };
  return {
    stats,
    /** detectShot(frames, W, H, ball, opts) off the main thread. opts must be plain data (no functions). */
    run(frames, W, H, ball, opts = {}) {
      const g = gen, p = tail.then(() => runOne(frames, W, H, ball, opts, g));
      tail = p.catch(() => {});
      return p;
    },
    /**
     * Drop the running job and any queued ones: they resolve to { error: 'cancelled' }. A worker busy on a
     * job is terminated (it cannot be interrupted), so the next job starts at once on a fresh worker
     * instead of queueing behind the abandoned one, and its copy of the pixels is freed.
     */
    cancel() { gen++; current?.cancel(); },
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
/** Abandon any detection in flight (see makeDetectClient().cancel). */
export function cancelDetect() { client?.cancel(); }
