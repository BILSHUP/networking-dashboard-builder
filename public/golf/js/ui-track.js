// Track tab: live camera (trigger on impact) or imported clip -> ball track -> launch conditions -> flight.
import { S, $, $$, esc, toast, sheet, on, emit, changed, persist, round, curHole, curPos, addShot, setActualManual, clubById, activeClubs, priorFor, envFor, fd, fdn, fspeed, fheight, fside, du, fromU, bearing } from './core.js';
import { LiveCapture, framesFromVideo, paintFrame } from './capture.js';
import { detectShot, ballPatchScore } from './detect.js';
import { makeCamera, fitLaunch, focalPx, projectFlight } from './fit.js';
import { simulate, smashFactor, MPH } from './physics.js';
import { classifyShape, classifyContact, SHAPE_NAMES, CONTACT_NAMES, CONTACT_LABEL } from './tips.js';
import { chipset, wireChips } from './ui-play.js';

const T = { step: 'idle', cap: null, src: null, W: 16, H: 9, ball: null, target: null, frames: null, det: null, obs: [], fit: null, cam: null, idx: 0, res: null, tags: {}, msg: '', built: false, lock: null, path: null, tau: Infinity, statsA: 1, edit: false, play: null };
const TRACER_COLORS = ['#ff2d2d', '#ffd60a', '#1ea7ff', '#39ff7a', '#ff4fd8', '#ffffff'];
const AXIS_FOR = { slice: 14, fade: 5, straight: 0, draw: -5, hook: -14, push: 0, pull: 0 };
const view = () => $('#view-track');
const set = (step, msg) => { T.step = step; if (msg != null) T.msg = msg; draw(); controls(); };

function build() {
  if (T.built) return; T.built = true;
  view().innerHTML = `
    <div class="chips" id="tclubs"></div>
    <div class="row" style="margin:8px 0"><div class="chips" id="tview"></div><span class="grow"></span><button class="chip ghost" id="guide">How to set up</button></div>
    <div class="stage" id="stage" style="aspect-ratio:16/9"><video playsinline muted></video><canvas id="ov"></canvas><div class="hud" hidden></div><div class="big"></div></div>
    <div id="tctl" style="margin-top:10px"></div><div id="tres" style="margin-top:10px"></div>
    <input type="file" id="tfile" accept="video/*" hidden>`;
  const v = view();
  $('#ov', v).addEventListener('pointerdown', tap);
  $('#guide', v).onclick = guide;
  $('#tfile', v).onchange = (e) => e.target.files[0] && openFile(e.target.files[0]);
  $('#tview', v).onclick = (e) => { const b = e.target.closest('[data-v]'); if (!b) return; S.settings.view = b.dataset.v; persist(); T.target = null; if (T.step === 'review') { T.obs = []; T.res = null; $('#tres', view()).innerHTML = ''; T.step = T.frames && T.src !== 'live' ? 'mark' : T.cap ? 'mark' : 'idle'; if (T.step !== 'mark' || T.src === 'live') T.frames = null; } header(); set(T.step); };
  $('#tclubs', v).onclick = (e) => { const b = e.target.closest('[data-v]'); if (!b) return; S.lastClubId = b.dataset.v; persist(); header(); if (T.step === 'review' && T.obs.length) refit({ keepEdit: T.edit }); };
  document.addEventListener('visibilitychange', () => { if (document.hidden && T.cap) stopCam(); });
}

function header() {
  const v = view();
  if (!clubById(S.lastClubId)?.enabled) S.lastClubId = activeClubs()[0]?.id;
  $('#tclubs', v).innerHTML = activeClubs().map((c) => `<button class="chip ${c.id === S.lastClubId ? 'on' : ''}" data-v="${c.id}">${esc(c.name)}</button>`).join('');
  $('#tview', v).innerHTML = [['dtl', 'Down-the-line'], ['faceon', 'Face-on']].map(([k, n]) => `<button class="chip ${S.settings.view === k ? 'on' : ''}" data-v="${k}">${n}</button>`).join('');
  $('#tclubs .on', v)?.scrollIntoView({ inline: 'center', block: 'nearest' });
}

function guide() {
  sheet(`<h2>Camera setup</h2>
    <h3>Down-the-line (best for direction: slice, hook, push, pull)</h3>
    <ol class="steps"><li>Stand the phone on a tripod or against your bag, <b>${S.settings.camDist} m directly behind the ball</b>, about <b>${S.settings.camHeight} m</b> high (hand height), looking down the target line.</li><li>Frame it so the ball is in the lower third and there is plenty of sky above.</li><li>Tap the ball, then tap your target on the screen.</li></ol>
    <h3>Face-on (best for ball speed and launch angle)</h3>
    <ol class="steps"><li>Put the phone <b>${S.settings.camDist} m</b> in front of you (facing your chest), square to the target line.</li><li>Put the ball near the edge of the frame so its flight crosses the picture.</li><li>Tap the ball.</li></ol>
    <p class="mut small">Change the distances in Setup if your phone is somewhere else — the maths depends on them. Bright daylight and a clean white ball help a lot. For the most accurate numbers, film in your phone's slow-motion mode and use <b>Import video</b>.</p>`);
}

function stageSize(w, h) { T.W = w; T.H = h; const st = $('#stage', view()), c = $('#ov', view()); st.style.aspectRatio = `${w}/${h}`; c.width = w; c.height = h; }

// ---- live camera --------------------------------------------------------------
async function startCam() {
  const video = $('#stage video', view());
  try {
    if (T.src === 'file') { URL.revokeObjectURL(video.src); video.removeAttribute('src'); video.controls = false; }
    T.cap = new LiveCapture(video, { procLong: S.settings.procLong });
    const info = await T.cap.start();
    T.src = 'live'; T.frames = null; T.ball = T.target = null; T.obs = []; T.res = null; $('#tres', view()).innerHTML = '';
    stageSize(info.W, info.H);
    video.hidden = false;
    T.cap.onShot = (frames) => { T.frames = frames; set('busy', 'Analysing…'); setTimeout(analyze, 30); };
    T.cap.onStatus = () => set('rec', 'Recording…');
    try { T.lock = await navigator.wakeLock?.request('screen'); } catch { /* optional */ }
    clearInterval(T.hudT); T.hudT = setInterval(hud, 700);
    set('mark');
  } catch (e) { T.cap = null; toast('Camera: ' + (e.message || e.name)); set('idle'); }
}
function stopCam() { T.cap?.stop(); T.cap = null; clearInterval(T.hudT); T.lock?.release?.(); T.lock = null; $('.hud', view()).hidden = true; if (T.src === 'live' && T.step !== 'review') { T.src = null; set('idle', ''); } else if (T.src === 'live') controls(); }
function hud() {
  const h = $('.hud', view()); if (!T.cap) return (h.hidden = true);
  h.hidden = false; const fps = Math.round(T.cap.fps);
  h.innerHTML = `${fps} fps${fps && fps < 50 ? ' · <b style="color:var(--warn)">low — use Import video with slow-mo for better tracking</b>' : ''}`;
}
function arm() {
  const r = ballR();
  T.cap.arm(T.ball[0], T.ball[1], r);
  set('armed', 'Armed — swing when ready');
}

// ---- recorded clip ----------------------------------------------------------
async function openFile(file) {
  if (T.cap) stopCam();
  const video = $('#stage video', view());
  T.src = 'file'; T.frames = null; T.ball = T.target = null; T.obs = []; T.res = null; $('#tres', view()).innerHTML = '';
  video.srcObject = null; video.src = URL.createObjectURL(file); video.controls = true; video.hidden = false;
  await new Promise((res) => (video.onloadedmetadata = res));
  stageSize(video.videoWidth, video.videoHeight);
  set('scrub', '');
}
async function extract() {
  const video = $('#stage video', view()), s = S.settings, cur = video.currentTime;
  set('busy', 'Reading frames… 0%');
  const out = await framesFromVideo(video, { tStart: Math.max(0, cur - 0.4 * s.slowmo), tEnd: Math.min(video.duration, cur + 1.6 * s.slowmo), fps: s.fileFps, slowmo: s.slowmo, procLong: s.procLong, onProgress: (p) => { $('.big', view()).textContent = `Reading frames… ${Math.round(p * 100)}%`; } });
  if (out.frames.length < 6) { toast('Not enough video after that point — scrub to just before impact.'); return set('scrub', ''); }
  T.frames = out.frames; stageSize(out.W, out.H); video.controls = false; video.hidden = true; T.idx = 0;
  set('mark');
}

// ---- marking + analysis -----------------------------------------------------
function tap(e) {
  const c = e.currentTarget, r = c.getBoundingClientRect();
  const p = [((e.clientX - r.left) / r.width) * T.W, ((e.clientY - r.top) / r.height) * T.H];
  if (T.step === 'mark') {
    if (!T.ball) T.ball = p; else if (S.settings.view === 'dtl' && !T.target) T.target = p; else return;
    set('mark');
  } else if (T.step === 'review' && T.det && T.frames) {
    const base = T.det.impact != null ? T.det.impact : 1;
    if (T.idx < base) return toast('Step forward to a frame after impact, then tap the ball.');
    T.obs = T.obs.filter((o) => o.frame !== T.idx);
    T.obs.push({ t: T.frames[T.idx].t - T.det.tStill, u: p[0], v: p[1], frame: T.idx, manual: true });
    T.obs.sort((a, b) => a.frame - b.frame);
    stopPlay(); refit({ keepEdit: true });
  }
}
const focal = () => focalPx(S.settings.eqFocal, Math.max(T.W, T.H));
const ballR = () => Math.max(2, (focal() * 0.0213) / Math.hypot(S.settings.camDist, S.settings.camHeight));

function analyze() {
  const s = S.settings;
  const det = detectShot(T.frames, T.W, T.H, T.ball, { view: s.view, hand: s.hand, ballR: ballR() });
  if (det.error || !det.obs.length) {
    // live false trigger (waggle, someone walking past): if the ball is still sitting there, quietly re-arm
    if (T.src === 'live' && T.cap && ballPatchScore(T.frames[T.frames.length - 1].g, T.frames[0].g, T.W, T.H, Math.round(T.ball[0]), Math.round(T.ball[1]), 4) < 10) { toast('Movement near the ball ignored — still armed'); return arm(); }
    T.det = det.error ? { impact: 1, tStill: T.frames[0].t, frameGap: T.frames[1].t - T.frames[0].t, obs: [] } : det;
    T.obs = []; T.res = null; T.idx = Math.min(T.frames.length - 1, (T.det.impact || 1));
    $('#tres', view()).innerHTML = `<div class="card"><b>Couldn't find the ball flight automatically.</b><p class="mut small">Step through the frames with the slider and tap the ball in two or more frames after impact — the app will fit the flight to your taps.</p></div>`;
    return set('review', '');
  }
  T.det = det; T.obs = det.obs; T.idx = det.impact;
  refit();
}

function refit(opt = {}) {
  const s = S.settings, club = clubById(S.lastClubId);
  T.cam = makeCamera({ view: s.view, hand: s.hand, f: focal(), W: T.W, H: T.H, dist: s.camDist, height: s.camHeight, ball: T.ball, target: T.target });
  T.z0 = club.type === 'driver' ? 0.04 : 0;
  T.fit = fitLaunch(T.obs, T.cam, priorFor(club), { view: s.view, frameGap: T.det.frameGap, z0: T.z0 });
  const L = T.fit.launch, m = T.fit.measured;
  T.tags = { contact: classifyContact(L, club, S, m), shape: m.hla ? classifyShape(L.hla, 0, 100, s.hand) : 'straight', swing: 'full' };
  compute(); T.edit = !!opt.keepEdit; set('review', '');
  if (!T.edit) replay();
}

function launchWithTags() {
  const L = { ...T.fit.launch }, mir = S.settings.hand === 'L' ? -1 : 1;
  if (!T.fit.measured.axis) L.spinAxis = (AXIS_FOR[T.tags.shape] ?? 0) * mir;
  if (!T.fit.measured.hla) L.hla = (L.hla || 0) + ({ push: 5, pull: -5, slice: 1, hook: -1 }[T.tags.shape] || 0) * mir;
  return L;
}
function compute() {
  const p = curPos(), h = curHole();
  const env = envFor(p && h?.pin ? bearing(p, h.pin) : null) || {};
  const L = launchWithTags();
  T.res = { L, sim: simulate(L, env), env };
  T.path = projectFlight(T.cam, L, T.z0);
  results();
}

function results() {
  const el = $('#tres', view()), club = clubById(S.lastClubId), { L, sim } = T.res, m = T.fit.measured, f = T.fit;
  const tag = (ok) => `<i class="tag ${ok ? 'meas' : 'est'}">${ok ? 'measured' : 'estimated'}</i>`;
  const M = (val, label, ok) => `<div class="metric"><b>${val}</b><span>${label}${ok == null ? '' : tag(ok)}</span></div>`;
  const dir = (x, u = '°') => (Math.abs(x) < 0.05 ? '0' + u : Math.abs(x).toFixed(1) + u + (x > 0 ? ' R' : ' L'));
  const conf = f.n >= 6 && f.rms < 3 ? 'Good track' : f.n >= 3 ? 'Fair track' : 'Weak track';
  el.innerHTML = `<div class="card">
    <div class="row between"><h2 style="margin:0">${esc(club.name)} · ${fd(sim.total)}</h2><span class="chip ghost">${conf} · ${f.n} pts</span></div>
    <canvas class="plot" id="plot" height="150" style="margin:10px 0"></canvas>
    <div class="grid3">
      ${M(fd(sim.carry), 'carry')}${M(fd(sim.total), 'total')}${M(fside(sim.totalLateral), 'offline')}
      ${M(fspeed(L.ballSpeed), 'ball speed', m.speed)}${M(L.vla.toFixed(1) + '°', 'launch angle', m.vla)}${M(dir(L.hla), 'start direction', m.hla)}
      ${M(fspeed(L.ballSpeed / smashFactor(club)), 'club speed', false)}${M(Math.round(L.spin / 10) * 10 + ' rpm', 'spin', false)}${M(dir(L.spinAxis), 'spin axis', m.axis)}
      ${M(fheight(sim.apex), 'peak height')}${M(sim.hang.toFixed(1) + ' s', 'hang time')}${M(Math.round(sim.descent) + '°', 'landing angle')}
      ${M(fside(sim.curve).replace('on line', 'none'), 'curve')}${M(fd(sim.roll), 'roll-out')}${M(smashFactor(club).toFixed(2), 'smash (typical)')}
    </div>
    <p class="mut small" style="margin:10px 0 6px">${S.settings.view === 'faceon' ? 'Face-on view cannot see left/right — tell the app what the ball did:' : m.axis ? 'Curve was measured from the tracked flight.' : 'The ball left the frame before it curved — tell the app what it did:'}</p>
    <label class="f"><span>Ball flight</span>${chipset('shape', SHAPE_NAMES, T.tags.shape)}</label>
    <label class="f"><span>Contact</span>${chipset('contact', CONTACT_NAMES, T.tags.contact, (x) => CONTACT_LABEL[x] || x)}</label>
    ${round() ? '' : `<div class="grid2"><label class="f"><span>Actual distance, if known (${du()})</span><input type="number" id="ad" inputmode="numeric" placeholder="optional"></label><label class="f"><span>Offline (− left / + right)</span><input type="number" id="al" inputmode="numeric" placeholder="0"></label></div>`}
    <div class="row"><button class="btn pri grow" id="save">Save shot${round() ? ' & show on map' : ''}</button><button class="btn" id="discard">Discard</button></div></div>`;
  wireChips(el, T.tags);
  $$('[data-set]', el).forEach((s) => s.addEventListener('click', () => setTimeout(() => { const keep = [$('#ad', el)?.value, $('#al', el)?.value]; stopPlay(); compute(); draw(); if ($('#ad', el)) { $('#ad', el).value = keep[0]; $('#al', el).value = keep[1]; } }, 0)));
  plot($('#plot', el), sim);
  $('#discard', el).onclick = again;
  $('#save', el).onclick = () => {
    const shot = addShot({ clubId: club.id, source: 'camera', launch: T.res.L, measured: m, fit: { rms: f.rms, n: f.n, view: S.settings.view }, ...T.tags });
    const ad = parseFloat($('#ad', el)?.value);
    if (isFinite(ad)) { setActualManual(shot, fromU(ad), fromU(parseFloat($('#al', el).value) || 0)); changed(); }
    toast('Shot saved'); again();
    if (round()) emit('goto', 'play');
  };
}
function again() { stopPlay(); T.path = null; T.edit = false; T.frames = null; T.obs = []; T.res = null; T.det = null; $('#tres', view()).innerHTML = ''; if (T.src === 'live' && T.cap) set('mark'); else if (T.src === 'file') { const v = $('#stage video', view()); v.hidden = false; v.controls = true; T.ball = T.target = null; set('scrub', ''); } else { T.src = null; set('idle', ''); } }

function plot(c, sim) {
  const w = (c.width = c.clientWidth * 2), h = (c.height = 300), g = c.getContext('2d');
  const maxX = Math.max(30, sim.totalX * 1.08), pad = 16, half = h / 2;
  const sx = (x) => pad + (x / maxX) * (w - 2 * pad);
  const zs = Math.min((half - 28) / Math.max(5, sim.apex), (w - 2 * pad) / maxX * 3);
  const lat = Math.max(12, Math.abs(sim.totalLateral) * 1.3, ...sim.pts.map((p) => Math.abs(p.y) * 1.2)), ls = (half - 30) / 2 / lat;
  g.clearRect(0, 0, w, h); g.lineWidth = 2; g.font = '20px sans-serif';
  g.strokeStyle = '#264a36'; g.beginPath(); g.moveTo(pad, half - 8); g.lineTo(w - pad, half - 8); g.moveTo(pad, half + (half) / 2 + 6); g.lineTo(w - pad, half + half / 2 + 6); g.stroke();
  g.fillStyle = '#9db8a8'; g.fillText('side', pad, 22); g.fillText('from above', pad, half + 18);
  g.strokeStyle = '#62e07a'; g.lineWidth = 4; g.beginPath();
  sim.pts.forEach((p, i) => { const X = sx(p.x), Y = half - 8 - p.z * zs; i ? g.lineTo(X, Y) : g.moveTo(X, Y); }); g.stroke();
  g.beginPath(); sim.pts.forEach((p, i) => { const X = sx(p.x), Y = half + half / 2 + 6 - p.y * ls; i ? g.lineTo(X, Y) : g.moveTo(X, Y); }); g.stroke();
  // roll-out
  g.setLineDash([6, 6]); g.strokeStyle = '#ffc24d'; const last = sim.pts[sim.pts.length - 1];
  g.beginPath(); g.moveTo(sx(last.x), half - 8); g.lineTo(sx(sim.totalX), half - 8); g.moveTo(sx(last.x), half + half / 2 + 6 - last.y * ls); g.lineTo(sx(sim.totalX), half + half / 2 + 6 + sim.totalLateral * ls); g.stroke(); g.setLineDash([]);
}

// ---- drawing ----------------------------------------------------------------
// ---- Shot-tracer style rendering ------------------------------------------------
const tImpact = () => T.det.tStill + (T.fit?.t0 || 0);
function stopPlay() { if (T.play) { cancelAnimationFrame(T.play.raf); T.play.done?.(); T.play = null; } T.tau = Infinity; T.statsA = 1; }

/** Instant replay: slow-motion video with the tracer growing behind the ball, then the rest of the flight, then the stats. */
function replay() {
  stopPlay();
  if (!T.frames || !T.res || !T.path) return Promise.resolve();
  T.edit = false;
  const n = T.frames.length, i0 = Math.max(0, T.det.impact - 20), tA = T.frames[i0].t, tB = T.frames[n - 1].t, ti = tImpact();
  const SLOW = 0.5, FAST = 1.5, flightAtEnd = Math.max(0, tB - ti), hang = T.res.sim.hang;
  const durA = (tB - tA) / SLOW, durB = Math.max(0, hang - flightAtEnd) / FAST, durC = 0.45;
  return new Promise((done) => {
    const P = (T.play = { raf: 0, done, start: null });
    const step = (now) => {
      if (T.play !== P) return;
      P.start ??= now;
      const e = (now - P.start) / 1000;
      T.statsA = 0;
      if (e < durA) { const vt = tA + e * SLOW; let i = T.idx < i0 ? i0 : T.idx; if (T.frames[i].t > vt) i = i0; while (i < n - 1 && T.frames[i + 1].t <= vt) i++; T.idx = i; T.tau = vt - ti; }
      else if (e < durA + durB) { T.idx = n - 1; T.tau = flightAtEnd + (e - durA) * FAST; }
      else { T.idx = n - 1; T.tau = Infinity; T.statsA = Math.min(1, (e - durA - durB) / durC); }
      draw();
      const fr = $('#fr', view()); if (fr) { fr.value = T.idx; $('#frn', view()).textContent = `frame ${T.idx + 1}`; }
      if (e >= durA + durB + durC) { T.play = null; T.statsA = 1; draw(); return done(); }
      P.raf = requestAnimationFrame(step);
    };
    P.raf = requestAnimationFrame(step);
  });
}

function drawTracer(g, u) {
  const pts = T.path, tau = T.tau, col = S.settings.tracer || TRACER_COLORS[0];
  if (!pts || pts.length < 2 || tau <= 0) return;
  // points flown so far, with the head interpolated between simulation steps
  const P = [];
  for (let i = 0; i < pts.length; i++) {
    if (pts[i][3] <= tau) { P.push(pts[i]); continue; }
    const a = pts[i - 1]; if (a) { const f = (tau - a[3]) / (pts[i][3] - a[3]); P.push(a.map((x, j) => x + (pts[i][j] - x) * f)); }
    break;
  }
  if (P.length < 2) return;
  const width = (Z) => 1.2 + 3.2 * Math.min(1, 9 / Math.max(3, Z)); // nearer = thicker, like a real tracer
  const pass = (scale, style, blur, alpha) => {
    g.save(); g.lineCap = g.lineJoin = 'round'; g.strokeStyle = style; g.globalAlpha = alpha; g.shadowColor = col; g.shadowBlur = blur * u;
    for (let i = 0; i < P.length - 1; i += 3) {
      const j = Math.min(P.length - 1, i + 3);
      g.lineWidth = width(P[Math.min(P.length - 1, i + 1)][2]) * scale * u;
      g.beginPath(); g.moveTo(P[i][0], P[i][1]); for (let q = i + 1; q <= j; q++) g.lineTo(P[q][0], P[q][1]); g.stroke();
    }
    g.restore();
  };
  pass(1.9, col, 9, 0.45); pass(1, col, 4, 1); pass(0.34, '#fff', 0, 0.95);
  const head = P[P.length - 1], flying = isFinite(tau) && tau < T.res.sim.hang;
  g.save(); g.shadowColor = col; g.shadowBlur = 8 * u; g.fillStyle = '#fff';
  if (flying) { g.beginPath(); g.arc(head[0], head[1], Math.max(1.6 * u, (0.0213 * T.cam.f) / head[2]), 0, 7); g.fill(); }
  else { g.strokeStyle = '#fff'; g.lineWidth = 1.2 * u; g.beginPath(); g.ellipse(head[0], head[1], 5 * u, 2 * u, 0, 0, 7); g.stroke(); }
  g.restore();
  // apex call-out once the ball has passed its peak
  let ap = pts[0]; for (const p of pts) if (p[4] > ap[4]) ap = p;
  if (S.settings.tracerStats && tau > ap[3] && ap[1] > 14 * u && ap[0] > 0 && ap[0] < T.W) label(g, u, ap[0] + 8 * u, ap[1] - 6 * u, fheight(T.res.sim.apex));
}

function label(g, u, x, y, text) {
  g.save(); g.font = `700 ${10 * u}px -apple-system, "Segoe UI", Roboto, sans-serif`;
  const w = g.measureText(text).width + 10 * u; x = Math.min(x, T.W - w - 4 * u);
  g.fillStyle = '#000b'; g.beginPath(); g.roundRect(x, y - 13 * u, w, 17 * u, 5 * u); g.fill();
  g.fillStyle = '#fff'; g.fillText(text, x + 5 * u, y - 1 * u); g.restore();
}

/** Broadcast-style lower third: club + the headline numbers, drawn onto the video so it is part of any export. */
function drawStats(g, u) {
  if (!S.settings.tracerStats || !T.res || T.statsA <= 0) return;
  const { sim, L } = T.res, col = S.settings.tracer || TRACER_COLORS[0], club = clubById(S.lastClubId);
  const cells = [['CARRY', fd(sim.carry)], ['BALL SPEED', fspeed(L.ballSpeed)], ['APEX', fheight(sim.apex)], ['OFFLINE', Math.abs(sim.totalLateral) < 0.5 ? '0' : fdn(Math.abs(sim.totalLateral)) + (sim.totalLateral > 0 ? ' R' : ' L')]];
  const pad = 8 * u, h = 40 * u, w = T.W - 2 * pad, y = T.H - h - pad + (1 - T.statsA) * 14 * u, cw = w / cells.length;
  g.save(); g.globalAlpha = T.statsA;
  g.fillStyle = '#000a'; g.beginPath(); g.roundRect(pad, y, w, h, 9 * u); g.fill();
  g.fillStyle = col; g.beginPath(); g.roundRect(pad, y, 4 * u, h, [9 * u, 0, 0, 9 * u]); g.fill();
  g.textAlign = 'center';
  cells.forEach(([k, v], i) => {
    const x = pad + cw * (i + 0.5);
    g.fillStyle = '#fff'; g.font = `800 ${15 * u}px -apple-system, "Segoe UI", Roboto, sans-serif`; g.fillText(v, x, y + 19 * u);
    g.fillStyle = '#ffffffb0'; g.font = `600 ${8 * u}px -apple-system, "Segoe UI", Roboto, sans-serif`; g.fillText(k, x, y + 32 * u);
  });
  g.textAlign = 'left'; g.font = `800 ${11 * u}px -apple-system, "Segoe UI", Roboto, sans-serif`;
  const name = (club?.name || '').toUpperCase(), tw = g.measureText(name).width + 16 * u;
  g.fillStyle = '#000a'; g.beginPath(); g.roundRect(pad, pad, tw, 20 * u, 6 * u); g.fill();
  g.fillStyle = col; g.fillRect(pad + 6 * u, pad + 15 * u, tw - 12 * u, 1.6 * u);
  g.fillStyle = '#fff'; g.fillText(name, pad + 8 * u, pad + 13 * u);
  g.restore();
}

function draw() {
  const v = view(), c = $('#ov', v); if (!c) return;
  const g = c.getContext('2d'), k = Math.max(1, T.W / 480), u = Math.max(T.W, T.H * 0.6) / 360;
  const review = T.step === 'review';
  g.clearRect(0, 0, c.width, c.height);
  if (T.frames && (review || (T.step === 'mark' && T.src === 'file') || T.step === 'busy')) {
    if (!T.img || T.img.width !== T.W || T.img.height !== T.H) T.img = g.createImageData(T.W, T.H);
    paintFrame(T.frames[Math.min(T.idx, T.frames.length - 1)], T.W, T.H, T.img.data);
    g.putImageData(T.img, 0, 0);
  }
  g.lineWidth = 2 * k;
  if (!review || T.edit) {
    if (T.ball) { g.strokeStyle = '#62e07a'; g.beginPath(); g.arc(T.ball[0], T.ball[1], 9 * k, 0, 7); g.stroke(); }
    if (T.target) { g.strokeStyle = '#ffc24d'; g.beginPath(); g.moveTo(T.target[0] - 10 * k, T.target[1]); g.lineTo(T.target[0] + 10 * k, T.target[1]); g.moveTo(T.target[0], T.target[1] - 10 * k); g.lineTo(T.target[0], T.target[1] + 10 * k); g.stroke(); if (T.ball) { g.setLineDash([4 * k, 8 * k]); g.beginPath(); g.moveTo(T.ball[0], T.ball[1]); g.lineTo(T.target[0], T.target[1]); g.stroke(); g.setLineDash([]); } }
  }
  if (review) {
    if (T.res && T.cam && T.path) { drawTracer(g, u); if (!T.edit) drawStats(g, u); }
    if (T.showC && T.det?.cands) { // what the detector saw in this frame: boxes = moving things it considered
      const k0 = T.det.candFrames ? T.det.candFrames.indexOf(T.idx) : T.idx - T.det.impact;
      g.strokeStyle = 'rgba(120,200,255,.85)'; g.lineWidth = 1 * k;
      for (const b of T.det.cands[k0] || []) g.strokeRect(b.x - b.w / 2 - 2, b.y - b.h / 2 - 2, b.w + 4, b.h + 4);
      g.lineWidth = 2 * k;
    }
    if (T.edit) for (const o of T.obs) { g.fillStyle = o.frame === T.idx ? '#fff' : o.manual ? '#ffc24d' : '#62e07a'; g.beginPath(); g.arc(o.u, o.v, (o.frame === T.idx ? 5 : 3) * k, 0, 7); g.fill(); }
  }
  const big = $('.big', v);
  big.textContent = T.step === 'mark' ? (!T.ball ? 'Tap the ball' : S.settings.view === 'dtl' && !T.target ? 'Now tap your target' : '') : T.msg || '';
}

/** Export the replay (video where the browser can record a canvas, otherwise a still). */
async function saveClip() {
  const c = $('#ov', view()), name = `caddie-cam-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}`;
  const deliver = async (blob, ext) => {
    const file = new File([blob], `${name}.${ext}`, { type: blob.type });
    if (navigator.canShare?.({ files: [file] })) { try { await navigator.share({ files: [file], title: 'My shot' }); return; } catch (e) { if (e.name === 'AbortError') return; } }
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = file.name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  };
  const mime = window.MediaRecorder && c.captureStream ? ['video/mp4;codecs=avc1', 'video/mp4', 'video/webm;codecs=vp9', 'video/webm'].find((m) => MediaRecorder.isTypeSupported(m)) : null;
  if (!mime || !T.res) { T.tau = Infinity; T.statsA = 1; draw(); return c.toBlob((b) => b && deliver(b, 'png'), 'image/png'); }
  toast('Recording the replay…');
  const rec = new MediaRecorder(c.captureStream(30), { mimeType: mime, videoBitsPerSecond: 6e6 }), chunks = [];
  rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
  const stopped = new Promise((r) => (rec.onstop = r));
  rec.start();
  await replay();
  await new Promise((r) => setTimeout(r, 900));
  rec.stop(); await stopped;
  T.lastClip = { size: chunks.reduce((a, b) => a + b.size, 0), mime };
  await deliver(new Blob(chunks, { type: mime.split(';')[0] }), mime.includes('mp4') ? 'mp4' : 'webm');
}

function controls() {
  const el = $('#tctl', view()), s = S.settings, ready = T.ball && (s.view === 'faceon' || T.target);
  const B = (id, label, cls = '', dis = false) => `<button class="btn ${cls}" id="${id}" ${dis ? 'disabled' : ''}>${label}</button>`;
  let h = '';
  if (T.step === 'idle') h = `<div class="row">${B('cam', '🎥 Start camera', 'pri grow')}${B('imp', 'Import video', 'grow')}</div>
    <div class="card" style="margin-top:10px"><h3>How it works</h3><ol class="steps"><li>Set the phone down so it can see the ball and its flight.</li><li>Tap the ball (and your target) on screen, then arm it.</li><li>Swing. The app catches impact, traces the ball and estimates where it finished.</li><li>Tell it where the ball really ended up — every confirmation makes the next estimate better.</li></ol></div>`;
  else if (T.step === 'mark') h = `<div class="row">${T.src === 'live' ? B('arm', 'Arm', 'pri grow', !ready) : B('an', 'Analyse shot', 'pri grow', !ready)}${B('re', 'Re-mark', '', !T.ball)}${T.src === 'live' ? B('stop', 'Stop') : B('imp', 'Other clip')}</div>`;
  else if (T.step === 'armed' || T.step === 'rec') h = `<div class="row">${B('dis', 'Disarm', 'grow')}${B('stop', 'Stop camera')}</div>`;
  else if (T.step === 'scrub') h = `<p class="mut small">Pause the clip <b>just before impact</b>, check the two settings, then continue.</p><div class="grid2">
      <label class="f"><span>Frames per second in the file</span><select id="ffps">${[24, 30, 60, 120, 240].map((x) => `<option ${x === s.fileFps ? 'selected' : ''}>${x}</option>`).join('')}</select></label>
      <label class="f"><span>Slow-motion</span><select id="fslow">${[[1, 'Normal speed'], [2, '2× slow'], [4, '4× slow'], [8, '8× slow']].map(([x, n]) => `<option value="${x}" ${x === s.slowmo ? 'selected' : ''}>${n}</option>`).join('')}</select></label></div>
      <div class="row">${B('use', 'Impact is about here →', 'pri grow')}${B('cam', 'Live camera')}</div>`;
  else if (T.step === 'review') h = `${T.res ? `<div class="row" style="margin-bottom:8px">${B('rp', '▶ Replay', 'sm pri')}<div class="row grow" style="gap:7px;justify-content:center">${TRACER_COLORS.map((c) => `<button class="swatch ${c === (s.tracer || TRACER_COLORS[0]) ? 'on' : ''}" data-col="${c}" style="background:${c}" aria-label="Tracer colour"></button>`).join('')}</div><button class="chip ${s.tracerStats ? 'on' : ''}" id="st">Stats</button></div>` : ''}
      <div class="row"><input type="range" id="fr" min="0" max="${(T.frames?.length || 1) - 1}" value="${T.idx}" class="grow"><span class="mut small" id="frn" style="width:64px;text-align:right"></span></div>
      <div class="row" style="margin-top:6px"><span class="mut small grow">Tracer off? Scrub to a frame and tap the ball.</span>${B('cands', T.showC ? 'Hide detections' : 'Show detections', 'sm')}${T.res ? B('shr', 'Share', 'sm') : ''}${B('clr', 'Clear', 'sm')}${B('new', T.src === 'live' && T.cap ? 'Next shot' : 'Done', 'sm')}</div>`;
  el.innerHTML = h;
  const on1 = (id, fn) => { const b = $('#' + id, el); if (b) b.onclick = fn; };
  on1('cam', startCam); on1('imp', () => $('#tfile', view()).click()); on1('arm', arm); on1('stop', stopCam);
  on1('re', () => { T.ball = T.target = null; set('mark'); }); on1('dis', () => { T.cap.disarm(); set('mark', ''); });
  on1('an', () => { set('busy', 'Analysing…'); setTimeout(analyze, 30); }); on1('use', extract);
  on1('cands', () => { T.showC = !T.showC; controls(); draw(); });
  on1('clr', () => { stopPlay(); T.edit = true; T.path = null; T.obs = []; T.res = null; T.fit = null; $('#tres', view()).innerHTML = ''; draw(); }); on1('new', again);
  const ff = $('#ffps', el); if (ff) { ff.onchange = () => { s.fileFps = +ff.value; persist(); }; $('#fslow', el).onchange = (e) => { s.slowmo = +e.target.value; persist(); }; }
  const fr = $('#fr', el); if (fr) { const lab = () => ($('#frn', el).textContent = `frame ${T.idx + 1}${T.det && T.idx === T.det.impact ? ' ⚡' : ''}`); fr.oninput = () => { stopPlay(); T.edit = true; T.idx = +fr.value; if (T.det && T.fit) T.tau = Math.max(0.001, T.frames[T.idx].t - tImpact()); lab(); draw(); }; lab(); }
  on1('rp', replay); on1('shr', saveClip);
  on1('st', () => { s.tracerStats = !s.tracerStats; persist(); controls(); draw(); });
  $$('[data-col]', el).forEach((b) => (b.onclick = () => { s.tracer = b.dataset.col; persist(); controls(); draw(); }));
}

export function renderTrack() { build(); header(); draw(); controls(); }
on('change', () => { if (T.built && !view().hidden) header(); });
// test hook: lets automated tests push synthetic frames through the real UI pipeline
window.__caddie = { T, inject(frames, W, H, ball, target) { build(); T.src = 'test'; T.frames = frames; stageSize(W, H); T.ball = ball; T.target = target; analyze(); } };
