// Ball detection off the main thread. This file is both the worker script and the main-thread client:
//  - loaded as a module Worker, it runs detectShot on the frames it is sent and sends the pixel buffers back;
//  - imported on the main thread, detectShotAsync() posts the job to that worker (transferring the frames'
//    Uint8Arrays rather than copying ~50 MB of pixels), and falls back to running detectShot right here
//    when Workers (or module Workers) are not available.
import { detectShot } from './detect.js';

const IN_WORKER = typeof WorkerGlobalScope !== 'undefined' && typeof self !== 'undefined' && self instanceof WorkerGlobalScope;

if (IN_WORKER) {
  self.onmessage = (e) => {
    const { id, frames, W, H, ball, opts } = e.data || {};
    const back = frames ? [...new Set(frames.map((f) => f.g.buffer))] : [];
    try {
      const res = detectShot(frames, W, H, ball, opts);
      self.postMessage({ id, res, gs: frames.map((f) => f.g) }, back);
    } catch (err) {
      self.postMessage({ id, error: String(err?.message || err), gs: frames ? frames.map((f) => f.g) : [] }, back);
    }
  };
  self.postMessage({ ready: true });
}

let worker = null, seq = 0;
const pending = new Map();

function startWorker() {
  if (worker) return worker;
  worker = new Promise((resolve, reject) => {
    let w;
    try { w = new Worker(new URL('./detect-worker.js', import.meta.url), { type: 'module' }); } catch (err) { reject(err); return; }
    const timer = setTimeout(() => { w.terminate(); reject(new Error('detect worker did not start')); }, 5000);
    w.onmessage = (e) => {
      if (e.data?.ready) { clearTimeout(timer); w.onmessage = onReply; resolve(w); }
    };
    w.onerror = (e) => {
      clearTimeout(timer);
      e.preventDefault?.();
      reject(new Error(e.message || 'detect worker failed'));
      // a crash mid-job: its frames went with it, so the job cannot be retried here
      for (const [id, job] of pending) { pending.delete(id); job.reject(new Error('detect worker crashed')); }
      worker = Promise.reject(new Error('detect worker crashed')); worker.catch(() => {});
    };
  });
  worker.catch(() => {});
  return worker;
}

function onReply(e) {
  const { id, res, error, gs } = e.data || {};
  const job = pending.get(id); if (!job) return;
  pending.delete(id);
  gs?.forEach((g, i) => { job.frames[i].g = g; }); // the pixel buffers come home
  if (error) job.reject(new Error(error)); else job.resolve(res);
}

/**
 * detectShot(frames, W, H, ball, opts) in a Web Worker. While it runs, frames[i].g are detached (empty);
 * they are put back before the promise resolves. opts must be plain data (no functions).
 */
export async function detectShotAsync(frames, W, H, ball, opts = {}) {
  let w = null;
  if (typeof Worker !== 'undefined') { try { w = await startWorker(); } catch { w = null; } }
  if (!w) return detectShot(frames, W, H, ball, opts);
  return new Promise((resolve, reject) => {
    const id = ++seq;
    const transfer = [...new Set(frames.map((f) => f.g.buffer))];
    pending.set(id, { frames, resolve, reject });
    try {
      w.postMessage({ id, frames: frames.map((f) => ({ t: f.t, g: f.g })), W, H, ball, opts }, transfer);
    } catch { // nothing was transferred (e.g. a value that cannot be cloned): do it here instead
      pending.delete(id);
      resolve(detectShot(frames, W, H, ball, opts));
    }
  });
}
