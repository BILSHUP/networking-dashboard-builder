// Camera capture: live trigger-on-impact recording, and frame extraction from a recorded video file.
import { ballPatchScore } from './detect.js';

/**
 * Grey (luma) at full size for the tracker, plus colour at quarter size for the replay.
 * c holds [Cb, Cr] per 4x4 block — a few KB per frame instead of megabytes of RGBA.
 */
export function chromaSize(W, H) { return { cw: Math.ceil(W / 4), ch: Math.ceil(H / 4) }; }
export function toYC(rgba, W, H, g, c) {
  toGray(rgba, g);
  const { cw, ch } = chromaSize(W, H);
  for (let y = 0, j = 0; y < ch; y++) {
    const yy = Math.min(H - 1, y * 4 + 1);
    for (let x = 0; x < cw; x++, j += 2) {
      const k = yy * W + Math.min(W - 1, x * 4 + 1), i = k * 4, Y = g[k];
      c[j] = Math.max(0, Math.min(255, 128 + 0.564 * (rgba[i + 2] - Y)));
      c[j + 1] = Math.max(0, Math.min(255, 128 + 0.713 * (rgba[i] - Y)));
    }
  }
}
/** Rebuild an RGBA frame from luma + low-res chroma. */
export function paintFrame(fr, W, H, out) {
  const g = fr.g, c = fr.c;
  if (!c) { for (let i = 0, j = 0; i < g.length; i++, j += 4) { out[j] = out[j + 1] = out[j + 2] = g[i]; out[j + 3] = 255; } return; }
  const cw = Math.ceil(W / 4);
  for (let y = 0, i = 0, j = 0; y < H; y++) {
    const row = (y >> 2) * cw * 2;
    for (let x = 0; x < W; x++, i++, j += 4) {
      const q = row + (x >> 2) * 2, Y = g[i], cb = c[q] - 128, cr = c[q + 1] - 128;
      out[j] = Y + 1.403 * cr; out[j + 1] = Y - 0.344 * cb - 0.714 * cr; out[j + 2] = Y + 1.773 * cb; out[j + 3] = 255;
    }
  }
}

export function toGray(rgba, out) {
  for (let i = 0, j = 0; j < out.length; i += 4, j++) out[j] = (rgba[i] * 77 + rgba[i + 1] * 150 + rgba[i + 2] * 29) >> 8;
  return out;
}

export function procSize(vw, vh, long = 960) {
  const s = Math.min(1, long / Math.max(vw, vh));
  return { W: Math.round((vw * s) / 2) * 2, H: Math.round((vh * s) / 2) * 2 };
}

export class LiveCapture {
  constructor(video, { procLong = 960, pre = 0.5, post = 1.6 } = {}) {
    this.video = video; this.procLong = procLong; this.pre = pre; this.post = post;
    this.canvas = document.createElement('canvas');
    this.ring = []; this.armed = null; this.collect = null; this.running = false; this.fps = 0; this._times = [];
    this.onShot = null; this.onStatus = null;
  }
  async start() {
    if (!navigator.mediaDevices?.getUserMedia) throw new Error('Camera not available in this browser (needs HTTPS).');
    this.stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 120 } } });
    const track = this.stream.getVideoTracks()[0];
    try { // push the sensor to its fastest mode — frame rate matters more than resolution here
      const cap = track.getCapabilities?.();
      if (cap?.frameRate?.max > 30) await track.applyConstraints({ frameRate: { ideal: cap.frameRate.max } });
    } catch { /* keep defaults */ }
    this.track = track;
    this.video.srcObject = this.stream;
    this.video.muted = true; this.video.playsInline = true;
    await this.video.play();
    const { W, H } = procSize(this.video.videoWidth, this.video.videoHeight, this.procLong);
    this.W = W; this.H = H; this.canvas.width = W; this.canvas.height = H;
    this.ctx = this.canvas.getContext('2d', { willReadFrequently: true });
    this.running = true;
    this._loop();
    return { W, H, nominalFps: track.getSettings?.().frameRate };
  }
  _loop() {
    const v = this.video;
    const step = (now, meta) => {
      if (!this.running) return;
      this._frame(meta?.mediaTime ?? now / 1000);
      next();
    };
    const next = () => (v.requestVideoFrameCallback ? v.requestVideoFrameCallback(step) : requestAnimationFrame((n) => step(n)));
    next();
  }
  _frame(t) {
    this._times.push(t); if (this._times.length > 30) this._times.shift();
    if (this._times.length > 5) this.fps = (this._times.length - 1) / Math.max(1e-3, this._times[this._times.length - 1] - this._times[0]);
    if (!this.armed) return;
    this.ctx.drawImage(this.video, 0, 0, this.W, this.H);
    const max = Math.max(8, Math.ceil(this.pre * Math.max(30, this.fps)));
    const old = !this.collect && this.ring.length >= max ? this.ring.shift() : null;
    const cs = chromaSize(this.W, this.H);
    const g = old ? old.g : new Uint8Array(this.W * this.H), c = old ? old.c : new Uint8Array(cs.cw * cs.ch * 2);
    toYC(this.ctx.getImageData(0, 0, this.W, this.H).data, this.W, this.H, g, c);
    const fr = { t, g, c };
    if (this.collect) {
      this.collect.push(fr);
      if (t - this.trigT >= this.post) { const frames = this.collect; this.collect = null; this.armed = null; this.ring = []; this.onShot?.(frames); }
      return;
    }
    this.ring.push(fr);
    const a = this.armed;
    if (!a.ref) { if (this.ring.length >= 3) a.ref = new Uint8Array(g); return; }
    const sc = ballPatchScore(g, a.ref, this.W, this.H, a.bx, a.by, a.r);
    // learn how much the ball patch jitters while nothing happens (noise, compression, a breeze on the
    // grass, a hand-held phone) and only fire well above that
    const thr = Math.max(a.thr, a.floor * 2.5 + 6);
    a.hits = sc > thr ? a.hits + 1 : 0;
    if (!a.hits) a.floor = a.n < 10 ? Math.max(a.floor, sc) : a.floor * 0.97 + Math.min(sc, a.floor * 2) * 0.03;
    a.n++;
    if (a.hits >= 2) { this.trigT = t; this.collect = this.ring; this.ring = []; this.onStatus?.('recording'); }
  }
  /** Start watching the ball at processing-pixel (bx,by). Fires onShot(frames) once it leaves. */
  arm(bx, by, r = 4) { this.ring = []; this.collect = null; this.armed = { bx: Math.round(bx), by: Math.round(by), r: Math.max(3, Math.round(r)), ref: null, hits: 0, thr: 12, floor: 0, n: 0 }; }
  disarm() { this.armed = null; this.collect = null; this.ring = []; }
  stop() { this.running = false; this.disarm(); this.stream?.getTracks().forEach((t) => t.stop()); this.video.srcObject = null; }
}

/**
 * Pull frames out of a recorded clip by seeking, so no frames are dropped regardless of playback speed.
 * fps    = frames per second stored in the file
 * slowmo = how much slower than real life the file plays (8 for a 240 fps clip saved as 30 fps slow-mo)
 *
 * Frame times are presentation times (the start of each frame), one time base for the whole clip: where
 * the browser has requestVideoFrameCallback the time is that of the frame actually shown (meta.mediaTime),
 * so variable-frame-rate clips get their real timing; otherwise (or when the callback is slow to come) it
 * is estimated on the same grid: snapped to the last known frame time, or else the start of the frame
 * interval that was asked for. A frame that repeats the previous one, or a seek that times out, is dropped
 * and counted rather than reused.
 *
 * signal  = AbortSignal to stop early; budgetMs = overall time limit; after maxTimeouts seeks in a row time
 * out the video is presumed stuck. Stopping early keeps the frames read so far (result.stopped says why).
 * onProgress(fraction, { frames, dropped }).
 */
export async function framesFromVideo(video, { tStart, tEnd, fps = 60, slowmo = 1, procLong = 960, onProgress, maxFrames = 420, signal, budgetMs = 120000, maxTimeouts = 8, seekOpts } = {}) {
  const { W, H } = procSize(video.videoWidth, video.videoHeight, procLong);
  const c = document.createElement('canvas'); c.width = W; c.height = H;
  const ctx = c.getContext('2d', { willReadFrequently: true });
  return readFrames(video, { tStart, tEnd, fps, slowmo, onProgress, maxFrames, signal, budgetMs, maxTimeouts, seekOpts }, () => {
    ctx.drawImage(video, 0, 0, W, H);
    // luma for the detector + low-res chroma so the replay can be shown in colour
    const cs = chromaSize(W, H), g = new Uint8Array(W * H), c = new Uint8Array(cs.cw * cs.ch * 2);
    toYC(ctx.getImageData(0, 0, W, H).data, W, H, g, c);
    return { g, c };
  }, W, H);
}

/** The seek loop of framesFromVideo with the pixel grab injected (grab() -> Uint8Array of luma, or { g, c }), so it runs anywhere. */
export async function readFrames(video, { tStart, tEnd, fps = 60, slowmo = 1, onProgress, maxFrames = 420, signal, budgetMs = 120000, maxTimeouts = 8, seekOpts } = {}, grab, W, H) {
  const st = { rvfc: typeof video.requestVideoFrameCallback === 'function', hits: 0, tries: 0 };
  video.pause?.();
  const frames = [], step = 1 / fps, t0 = Date.now();
  const n = Math.min(maxFrames, Math.floor((tEnd - tStart) / step + 1e-6));
  let dropped = 0, estimated = 0, lastMedia = null, phase = null, timeoutsInRow = 0, stopped = null;
  // a frame's start time when the browser did not say: snap to the known frame grid, else the start of the
  // interval asked for (seeks aim at the middle of each frame interval)
  const estimate = (t) => (phase != null ? phase + Math.floor((t - phase) / step + 1e-3) * step : t - step / 2);
  for (let i = 0; i < n; i++) {
    if (signal?.aborted) { stopped = 'abort'; break; }
    if (Date.now() - t0 > budgetMs) { stopped = 'budget'; break; }
    const t = tStart + i * step + step * 0.5;
    const r = await seekFrame(video, t, st, seekOpts);
    if (r.timeout) {
      dropped++;
      if (++timeoutsInRow >= maxTimeouts) { stopped = 'timeouts'; break; }
    } else {
      timeoutsInRow = 0;
      // seeked but the frame callback did not come in time (slow phone): the picture is the new one, keep
      // it on the estimated time unless that is the frame already taken
      const tm = r.mediaTime ?? estimate(t);
      if (r.mediaTime != null) phase = r.mediaTime; else estimated++;
      if (lastMedia != null && Math.abs(tm - lastMedia) < Math.min(1e-4, step / 4)) dropped++; // same frame again
      else { const px = grab(); frames.push({ t: (tm - tStart) / slowmo, ...(px instanceof Uint8Array ? { g: px } : px) }); lastMedia = tm; }
    }
    onProgress?.((i + 1) / n, { frames: frames.length, dropped });
  }
  return { frames, W, H, dropped, estimated, stopped };
}

/**
 * Seek and wait for the new frame. Resolves { ok, mediaTime }: ok=false when the seek timed out (timeout) or
 * the frame callback came too late (stale; readFrames still keeps that frame on an estimated time, since the
 * seek itself finished and the picture is the new one), mediaTime = presentation time of the
 * frame on screen when known. st = { rvfc, hits, tries } is shared across calls: if the callback never
 * fires on the first few seeks (some browsers skip it for a paused video), it is not waited for again.
 */
export function seekFrame(video, t, st = { rvfc: false, hits: 0, tries: 0 }, { timeout = 1500, grace = 250 } = {}) {
  return new Promise((res) => {
    let done = false, seeked = false, meta = null, cb = null, tm1 = null, tm2 = null;
    const useCb = st.rvfc;
    const finish = (r) => {
      if (done) return; done = true;
      clearTimeout(tm1); clearTimeout(tm2); video.removeEventListener('seeked', onSeeked);
      if (cb != null && !meta) try { video.cancelVideoFrameCallback?.(cb); } catch { /* ignore */ }
      res(r);
    };
    const onSeeked = () => {
      seeked = true;
      if (!useCb) return finish({ ok: true, mediaTime: null });
      if (meta) return finish({ ok: true, mediaTime: meta.mediaTime });
      tm2 = setTimeout(() => {
        st.tries++;
        if (!st.hits && st.tries >= 3) st.rvfc = false; // this browser does not call back on paused seeks
        // until the callback is known to work, keep the frame (seeked fired, the picture is the new one)
        finish(st.hits ? { ok: false, stale: true } : { ok: true, mediaTime: null });
      }, grace);
    };
    if (useCb) cb = video.requestVideoFrameCallback((now, m) => { meta = m; st.hits++; if (seeked) finish({ ok: true, mediaTime: m.mediaTime }); });
    video.addEventListener('seeked', onSeeked);
    video.currentTime = t;
    tm1 = setTimeout(() => finish({ ok: false, timeout: true }), timeout);
  });
}
