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
 */
export async function framesFromVideo(video, { tStart, tEnd, fps = 60, slowmo = 1, procLong = 960, onProgress, maxFrames = 420 }) {
  const { W, H } = procSize(video.videoWidth, video.videoHeight, procLong);
  const c = document.createElement('canvas'); c.width = W; c.height = H;
  const ctx = c.getContext('2d', { willReadFrequently: true });
  const seek = (t) => new Promise((res, rej) => {
    const ok = () => { video.removeEventListener('seeked', ok); res(); };
    video.addEventListener('seeked', ok);
    video.currentTime = t; setTimeout(() => { video.removeEventListener('seeked', ok); res(); }, 1500);
  });
  video.pause();
  const frames = [], step = 1 / fps;
  const n = Math.min(maxFrames, Math.floor((tEnd - tStart) / step));
  for (let i = 0; i < n; i++) {
    const t = tStart + i * step + step * 0.5;
    await seek(t);
    ctx.drawImage(video, 0, 0, W, H);
    const cs = chromaSize(W, H), g = new Uint8Array(W * H), c = new Uint8Array(cs.cw * cs.ch * 2);
    toYC(ctx.getImageData(0, 0, W, H).data, W, H, g, c);
    frames.push({ t: (t - tStart) / slowmo, g, c });
    onProgress?.((i + 1) / n);
  }
  return { frames, W, H };
}
