// Camera geometry + launch-condition fitting.
// Instead of converting pixels to speed with a single scale factor, we model the phone as a pinhole
// camera at a known spot and search for the launch conditions whose simulated 3-D flight, projected
// into the image, best matches the tracked ball positions. The same code handles both camera setups
// (down-the-line and face-on), and club/player history enters as soft priors on what is hard to see.
import { simulate, DEG } from './physics.js';

/** Focal length in pixels from a 35mm-equivalent focal length (video = 16:9 crop of a 4:3 sensor). */
export function focalPx(eqFocalMm, longSidePx) {
  return (eqFocalMm / 43.27) * (longSidePx / 0.8);
}

/**
 * Build the camera from the setup the golfer gave us.
 * World: ball at origin, x toward target, y left, z up.
 * o = { view:'dtl'|'faceon', hand:'R'|'L', f, W, H, dist (horizontal metres camera->ball), height (m),
 *       ball:[u,v] pixel of the ball, target:[u,v] pixel of the aim point (dtl only, optional) }
 */
export function makeCamera(o) {
  const cx = o.W / 2, cy = o.H / 2, f = o.f;
  const xn = (o.ball[0] - cx) / f, yn = (o.ball[1] - cy) / f;
  const norm = Math.hypot(1, xn, yn);
  const K = (o.height * norm) / Math.hypot(o.dist, o.height);
  const pitch = Math.asin(Math.max(-1, Math.min(1, K / Math.hypot(1, yn)))) - Math.atan(yn); // + = looking down
  const off = (u, v) => { // horizontal bearing of a pixel ray relative to camera heading (+ = left / ccw)
    const a = (u - cx) / f, b = (v - cy) / f;
    return -Math.atan2(a, Math.cos(pitch) - b * Math.sin(pitch));
  };
  const bBall = off(o.ball[0], o.ball[1]);
  let yaw, C;
  const place = () => { C = [-o.dist * Math.cos(yaw + bBall), -o.dist * Math.sin(yaw + bBall), o.height]; };
  if (o.view === 'faceon') {
    // Camera faces the golfer, optical axis square to the target line.
    yaw = (o.hand === 'L' ? -90 : 90) * DEG;
    place();
  } else {
    const t = o.target || [cx, cy];
    const bT = off(t[0], t[1]), far = o.targetDist || 180;
    yaw = -bT; place();
    for (let i = 0; i < 4; i++) { yaw = Math.atan2(-C[1], far - C[0]) - bT; place(); }
  }
  const cp = Math.cos(pitch), sp = Math.sin(pitch), cyw = Math.cos(yaw), syw = Math.sin(yaw);
  const fw = [cp * cyw, cp * syw, -sp], rt = [syw, -cyw, 0], dn = [-sp * cyw, -sp * syw, -cp];
  return {
    C, yaw, pitch, f, cx, cy, W: o.W, H: o.H,
    project(p) {
      const q = [p[0] - C[0], p[1] - C[1], p[2] - C[2]];
      const Z = q[0] * fw[0] + q[1] * fw[1] + q[2] * fw[2];
      if (Z < 0.05) return null;
      return [cx + (f * (q[0] * rt[0] + q[1] * rt[1])) / Z, cy + (f * (q[0] * dn[0] + q[1] * dn[1] + q[2] * dn[2])) / Z, Z];
    },
    /** World-space direction of the ray through pixel (u, v); inverse of project() up to scale. */
    ray(u, v) {
      const a = (u - cx) / f, b = (v - cy) / f;
      return [fw[0] + a * rt[0] + b * dn[0], fw[1] + a * rt[1] + b * dn[1], fw[2] + a * rt[2] + b * dn[2]];
    },
  };
}

/** Nelder–Mead simplex minimiser. */
export function nelderMead(fn, x0, steps, { maxIter = 400, tol = 1e-6 } = {}) {
  const n = x0.length;
  let sim = [x0.slice()];
  for (let i = 0; i < n; i++) { const p = x0.slice(); p[i] += steps[i]; sim.push(p); }
  let fs = sim.map(fn);
  for (let it = 0; it < maxIter; it++) {
    const idx = fs.map((_, i) => i).sort((a, b) => fs[a] - fs[b]);
    sim = idx.map((i) => sim[i]); fs = idx.map((i) => fs[i]);
    if (Math.abs(fs[n] - fs[0]) < tol * (Math.abs(fs[0]) + tol)) break;
    const c = new Array(n).fill(0);
    for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) c[j] += sim[i][j] / n;
    const at = (k) => c.map((cj, j) => cj + k * (sim[n][j] - cj));
    const xr = at(-1), fr = fn(xr);
    if (fr < fs[0]) { const xe = at(-2), fe = fn(xe); if (fe < fr) { sim[n] = xe; fs[n] = fe; } else { sim[n] = xr; fs[n] = fr; } }
    else if (fr < fs[n - 1]) { sim[n] = xr; fs[n] = fr; }
    else {
      const xc = at(fr < fs[n] ? -0.5 : 0.5), fc = fn(xc);
      if (fc < Math.min(fr, fs[n])) { sim[n] = xc; fs[n] = fc; }
      else for (let i = 1; i <= n; i++) { sim[i] = sim[i].map((v, j) => sim[0][j] + 0.5 * (v - sim[0][j])); fs[i] = fn(sim[i]); }
    }
  }
  let b = 0; for (let i = 1; i <= n; i++) if (fs[i] < fs[b]) b = i;
  return { x: sim[b], f: fs[b] };
}

/**
 * Fit launch conditions to a tracked ball path.
 * obs    [{t,u,v}]  t = seconds after the last frame where the ball was still at rest
 * cam    from makeCamera()
 * prior  { ballSpeed, vla, spin, hla, spinAxis } typical launch for this club/player (+ learned tendencies)
 * o      { view, frameGap (s between last-still frame and first moving frame), z0, sigmaPx,
 *          camSetup (the makeCamera options; when given, camera distance and height are refined too) }
 * returns { launch (blended with the prior: use for distances), track (the pure fit: draw the tracer with it and cam),
 *           measured, rms, n, t0, duration, cam (the refined camera) }
 */
export function fitLaunch(obs, cam, prior, o = {}) {
  const view = o.view || 'dtl', gap = o.frameGap ?? 1 / 60, z0 = (o.z0 ?? 0) + 0.0213, sig = o.sigmaPx ?? 2;
  const n = obs.length, dur = n ? obs[n - 1].t - obs[0].t : 0;
  // What the geometry can actually resolve in each setup.
  const measured = {
    vla: n >= 1,
    speed: view === 'faceon' ? n >= 2 : n >= 4 && dur > 0.12,
    hla: view === 'dtl' && n >= 2,
    axis: view === 'dtl' && n >= 8 && dur > 0.7,
  };
  if (!n) return { launch: { ...prior }, measured: { vla: false, speed: false, hla: false, axis: false }, rms: null, n: 0 };
  // With the camera distance/height fitted (o.camSetup), the image no longer pins the scene's size, so the club prior
  // on speed (a golfer's typical spread with one club, ~10 %) decides it together with the typed-in setup.
  const sSpeed = prior.ballSpeed * (measured.speed ? (o.speedSigma ?? (o.camSetup && dur < (o.camMaxDur ?? 0.4) ? 0.1 : view === 'faceon' ? 0.5 : 0.3)) : 0.08);
  const sHla = measured.hla ? 20 : o.hlaSigma ?? (view === 'faceon' ? 4 : 0.5), sAxis = measured.axis && !o.noAxis ? 12 : 0.5, sVla = 12;
  const tmax = obs[n - 1].t + 0.02, dt = 0.002;
  // Robust reprojection loss: a pseudo-Huber penalty so a few wrong detections (a club head, a bird) cannot drag
  // the whole flight. huber = threshold in sigmas; Infinity gives plain least squares.
  const hub = o.huber ?? 3, rho = Number.isFinite(hub) ? (r2) => 2 * hub * hub * (Math.sqrt(1 + r2 / (hub * hub)) - 1) : (r2) => r2;
  // Once the track is long enough for lift to bend it (>= 0.4 s), spin is fitted too, as a log-multiplier on the
  // club prior with a soft prior (30 %). Without it, a long track's curvature was forced into speed and angle
  // (radar benchmark: DTL 1 s tracks predicted carry worse than 0.5 s ones). Spin stays "estimated" in the UI.
  const sSpin = dur >= (o.spinMinDur ?? 0.4) ? o.spinSigma ?? 0.3 : 0;
  // Optional: o.camSetup = the makeCamera() options the golfer typed in, o.camSigma = their log error. Then the
  // camera distance and height are fitted too (each with its own soft prior), so a camera set up differently from
  // what was typed bends the fit less.
  // Only for short tracks (< 0.4 s, when spin is not fitted): with a long track the camera and spin freedoms together
  // let model error leak into wild launch angles (benchmark: worse tails), and the track pins the geometry anyway.
  const setup = o.camSetup && dur < (o.camMaxDur ?? 0.4) ? o.camSetup : null, sCam = setup ? o.camSigma ?? 0.06 : 0, iCam = sSpin ? 6 : 5;
  const camFor = (x) => (sCam ? makeCamera({ ...setup, dist: setup.dist * Math.exp(x[iCam]), height: setup.height * Math.exp(x[iCam + 1]) }) : cam);
  const unpack = (x) => ({ ballSpeed: x[0] * 10, vla: x[1], hla: x[2], spinAxis: x[3], t0: x[4] * gap, spinK: sSpin ? Math.exp(x[5]) : 1 });
  const spinOf = (L) => Math.max(800, Math.min(12000, L.spinK * prior.spin * Math.pow(Math.max(0.3, L.ballSpeed / prior.ballSpeed), 0.9)));
  const cost = (x) => {
    const L = unpack(x), cam = camFor(x);
    let pen = 0;
    if (L.ballSpeed < 2) pen += (2 - L.ballSpeed) ** 2 * 100;
    if (L.ballSpeed > 95) pen += (L.ballSpeed - 95) ** 2 * 100;
    if (x[4] < 0) pen += x[4] * x[4] * 400; if (x[4] > 1) pen += (x[4] - 1) ** 2 * 400;
    if (L.vla < -8) pen += (L.vla + 8) ** 2; if (L.vla > 65) pen += (L.vla - 65) ** 2;
    const sim = simulate({ ballSpeed: Math.max(1, L.ballSpeed), vla: L.vla, hla: L.hla, spin: spinOf(L), spinAxis: L.spinAxis }, { z0 }, { dt, maxT: tmax, noGround: false });
    const pts = sim.pts;
    let e = 0;
    for (const ob of obs) {
      const tau = Math.max(0, ob.t - L.t0), fi = Math.min(pts.length - 1.001, tau / dt), i = Math.max(0, Math.floor(fi)), fr = fi - i;
      const a = pts[i], b = pts[Math.min(pts.length - 1, i + 1)];
      const p = cam.project([a.x + (b.x - a.x) * fr, a.y + (b.y - a.y) * fr, Math.max(0.0213, a.z + (b.z - a.z) * fr)]);
      if (!p) { e += 1e4; continue; }
      e += rho(((p[0] - ob.u) ** 2 + (p[1] - ob.v) ** 2) / (sig * sig));
    }
    if (sSpin) e += (x[5] / sSpin) ** 2;
    if (sCam) e += (x[iCam] / sCam) ** 2 + (x[iCam + 1] / sCam) ** 2;
    // heavy-tailed: a thin or topped shot is far off the club's typical speed, and then the track should win
    const hs = o.speedHuber ?? 2, zs = ((L.ballSpeed - prior.ballSpeed) / sSpeed) ** 2;
    e += (Number.isFinite(hs) ? 2 * hs * hs * (Math.sqrt(1 + zs / (hs * hs)) - 1) : zs) + ((L.vla - prior.vla) / sVla) ** 2;
    e += ((L.hla - (prior.hla || 0)) / sHla) ** 2 + ((L.spinAxis - (prior.spinAxis || 0)) / sAxis) ** 2;
    return e + pen;
  };
  // Multi-start over speed: the cost surface has a long valley between speed and impact time.
  let best = null;
  for (const k of [0.45, 0.75, 1, 1.3]) {
    const x0 = [(prior.ballSpeed * k) / 10, prior.vla, prior.hla || 0, prior.spinAxis || 0, 0.5];
    const st1 = [1, 4, 3, 3, 0.25], st2 = [0.3, 1, 1, 1, 0.1];
    if (sSpin) { x0.push(0); st1.push(sSpin); st2.push(sSpin / 3); }
    if (sCam) { x0.push(0, 0); st1.push(sCam, sCam); st2.push(sCam / 3, sCam / 3); }
    let r = nelderMead(cost, x0, st1, { maxIter: 350 });
    r = nelderMead(cost, r.x, st2, { maxIter: 250 });
    if (!best || r.f < best.f) best = r;
  }
  const L = unpack(best.x), camFit = camFor(best.x);
  const track = { ballSpeed: L.ballSpeed, vla: L.vla, hla: L.hla, spinAxis: L.spinAxis, spin: spinOf(L) };
  // reprojection RMS (pixels), interpolated in time like the cost
  const sim = simulate(track, { z0 }, { dt, maxT: tmax });
  let se = 0;
  for (const ob of obs) {
    const tau = Math.max(0, ob.t - L.t0), fi = Math.min(sim.pts.length - 1.001, tau / dt), i = Math.max(0, Math.floor(fi)), fr = fi - i;
    const a = sim.pts[i], b = sim.pts[Math.min(sim.pts.length - 1, i + 1)];
    const p = camFit.project([a.x + (b.x - a.x) * fr, a.y + (b.y - a.y) * fr, Math.max(0.0213, a.z + (b.z - a.z) * fr)]);
    if (p) se += (p[0] - ob.u) ** 2 + (p[1] - ob.v) ** 2;
  }
  // Blend with the club prior. The track's speed/angle errors (camera setup, unseen spin) and the prior's (shot-to-
  // shot spread) are largely independent, so a weighted average beats either alone (radar benchmark: ~30 % less
  // carry error). But when the track clearly disagrees with the club (a thin or topped shot, a wrong club picked)
  // the track wins: the weight on it ramps from o.shrink (0.5) to 1 as the speed gap grows from 1 to 2.5 x the
  // club's typical spread (12 %). `track` is the unblended fit, for drawing the tracer on the ball.
  let launch = track;
  if (measured.speed && prior.ballSpeed > 0) {
    const gapZ = Math.abs(Math.log(track.ballSpeed / prior.ballSpeed)) / (o.clubSpread ?? 0.12);
    const w0 = o.shrink ?? 0.5, w = w0 + (1 - w0) * Math.max(0, Math.min(1, (gapZ - 1) / 1.5));
    if (w < 1) launch = { ...track, ballSpeed: prior.ballSpeed + w * (track.ballSpeed - prior.ballSpeed), vla: prior.vla + w * (track.vla - prior.vla), spin: prior.spin * Math.pow(track.spin / prior.spin, w) };
  }
  return { launch, track, measured, rms: Math.sqrt(se / n), n, t0: L.t0, duration: dur, cam: camFit };
}

/**
 * Project a simulated flight into the image (for drawing the tracer over the video).
 * Each point is [u, v, depth (m), time (s), height (m)].
 */
export function projectFlight(cam, launch, z0 = 0, maxT = 12) {
  const sim = simulate(launch, { z0: z0 + 0.0213 }, { dt: 0.01, maxT });
  const out = [];
  for (const p of sim.pts) { const q = cam.project([p.x, p.y, Math.max(0.0213, p.z)]); if (q) out.push([q[0], q[1], q[2], p.t, p.z]); }
  return out;
}
