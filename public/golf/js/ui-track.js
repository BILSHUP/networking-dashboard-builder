// Track tab: live camera (trigger on impact) or imported clip -> ball track -> launch conditions -> flight.
import { S, $, $$, esc, toast, sheet, on, emit, changed, persist, round, curHole, curPos, addShot, setActualManual, clubById, activeClubs, priorFor, envFor, fd, fdn, fspeed, fheight, fside, du, fromU, bearing } from './core.js';
import { LiveCapture, framesFromVideo } from './capture.js';
import { ballPatchScore } from './detect.js';
import { detectShotAsync, cancelDetect } from './detect-worker.js';
import { makeCamera, fitLaunch, focalPx, projectFlight } from './fit.js';
import { simulate, smashFactor, MPH } from './physics.js';
import { classifyShape, classifyContact, SHAPE_NAMES, CONTACT_NAMES, CONTACT_LABEL } from './tips.js';
import { chipset, wireChips } from './ui-play.js';
import { timedPath, playReplay, drawFinal, recordCanvas, canvasBlob, prepareShare, shareNow, downloadBlob } from './replay.js';
import { renderSessionCard, syncSessionStart } from './ui-session.js';
import { cue as playCue, setSoundWanted } from './cues.js';

const T = { step: 'idle', cap: null, src: null, W: 16, H: 9, ball: null, target: null, frames: null, det: null, obs: [], fit: null, cam: null, idx: 0, res: null, tags: {}, msg: '', built: false, lock: null };
const AXIS_FOR = { slice: 14, fade: 5, straight: 0, draw: -5, hook: -14, push: 0, pull: 0 };
const view = () => $('#view-track');
const set = (step, msg) => { const prev = T.step; T.step = step; if (msg != null) T.msg = msg; draw(); controls(); extras(prev); };

function build() {
  if (T.built) return; T.built = true;
  view().innerHTML = `
    <div class="chips" id="tclubs"></div>
    <div class="row" style="margin:8px 0"><div class="chips" id="tview"></div><span class="grow"></span><button class="chip ghost" id="guide">How to set up</button></div>
    <div class="stage" id="stage" style="aspect-ratio:16/9"><video playsinline muted></video><canvas id="ov" role="img" aria-label="Camera view: tap the ball, then your target. Shows the traced ball flight after a shot."></canvas><div id="tstatus" class="statusbar" role="status" aria-live="assertive" hidden></div><div class="hud" hidden></div><div class="big" aria-live="polite"></div></div>
    <div id="tx" class="row wrap replaybar" hidden></div>
    <div id="tctl" style="margin-top:10px"></div><div id="tres" style="margin-top:10px"></div><div id="tsess" style="margin-top:10px"></div>
    <input type="file" id="tfile" accept="video/*" hidden>`;
  const v = view();
  $('#ov', v).addEventListener('pointerdown', tap);
  $('#guide', v).onclick = guide;
  $('#tfile', v).onchange = (e) => e.target.files[0] && openFile(e.target.files[0]);
  $('#tview', v).onclick = (e) => { const b = e.target.closest('[data-v]'); if (!b) return; S.settings.view = b.dataset.v; persist(); T.target = null; if (T.step === 'review') { T.obs = []; T.res = null; $('#tres', view()).innerHTML = ''; T.step = T.frames && T.src !== 'live' ? 'mark' : T.cap ? 'mark' : 'idle'; if (T.step !== 'mark' || T.src === 'live') T.frames = null; } header(); set(T.step); };
  $('#tclubs', v).onclick = (e) => { const b = e.target.closest('[data-v]'); if (!b) return; S.lastClubId = b.dataset.v; persist(); header(); if (T.step === 'review' && T.obs.length) refit(); };
  document.addEventListener('visibilitychange', () => { if (document.hidden && T.cap) stopCam(); });
}

function header() {
  const v = view();
  if (!clubById(S.lastClubId)?.enabled) S.lastClubId = activeClubs()[0]?.id;
  $('#tclubs', v).innerHTML = activeClubs().map((c) => `<button class="chip ${c.id === S.lastClubId ? 'on' : ''}" aria-pressed="${c.id === S.lastClubId}" data-v="${c.id}">${esc(c.name)}</button>`).join('');
  $('#tview', v).innerHTML = [['dtl', 'Down-the-line'], ['faceon', 'Face-on']].map(([k, n]) => `<button class="chip ${S.settings.view === k ? 'on' : ''}" aria-pressed="${S.settings.view === k}" data-v="${k}">${n}</button>`).join('');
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
    T.cap.onShot = (frames) => { T.frames = frames; startAnalyze(); };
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
  const tStart = Math.max(0, cur - 0.4 * s.slowmo);
  T.abort = false; T.extracting = true;
  set('busy', 'Reading frames… 0%');
  const ac = (T.ac = new AbortController());
  let out;
  try {
    out = await framesFromVideo(video, { tStart, tEnd: Math.min(video.duration, cur + 1.6 * s.slowmo), fps: s.fileFps, slowmo: s.slowmo, procLong: s.procLong, signal: ac.signal, onProgress: (p) => { T.msg = `Reading frames… ${Math.round(p * 100)}%`; const b = $('#tstatus b', view()); if (b && T.step === 'busy') b.textContent = T.msg; } });
  } catch (e) {
    T.extracting = false; T.abort = false;
    console.error(e); toast('Could not read this clip: ' + (e?.message || e)); cueFor('error');
    video.currentTime = cur; return set('scrub', '');
  }
  T.extracting = false;
  if (T.abort || out.stopped === 'abort') { T.abort = false; video.currentTime = cur; return set('scrub', ''); }
  if (out.frames.length < 6) { toast(out.stopped ? 'Could not read the video — try another clip' : 'Too little video left — scrub to just before impact'); return set('scrub', ''); }
  if (out.dropped || out.stopped) toast(`${out.dropped} frame${out.dropped === 1 ? '' : 's'} could not be read${out.stopped ? ' — stopped early' : ''}`);
  T.frames = out.frames; T.vmap = { tStart, slowmo: s.slowmo }; stageSize(out.W, out.H); video.controls = false; video.hidden = true; T.idx = 0;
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
    if (T.idx < base) return toast('Go to a frame after impact, then tap the ball');
    T.obs = T.obs.filter((o) => o.frame !== T.idx);
    T.obs.push({ t: T.frames[T.idx].t - T.det.tStill, u: p[0], v: p[1], frame: T.idx, manual: true });
    T.obs.sort((a, b) => a.frame - b.frame);
    refit();
  }
}
const focal = () => focalPx(S.settings.eqFocal, Math.max(T.W, T.H));
const ballR = () => Math.max(2, (focal() * 0.0213) / Math.hypot(S.settings.camDist, S.settings.camHeight));

async function analyze() {
  const s = S.settings, frames = T.frames, opts = { view: s.view, hand: s.hand, ballR: ballR() }, run = (T.run = (T.run || 0) + 1);
  let det;
  // the worker gets a copy of the pixels (frames stay drawable) and itself falls back to this thread if it
  // crashes or hangs; an error here is the detector's own
  try { det = await detectShotAsync(frames, T.W, T.H, T.ball, opts); } catch { det = { error: 'failed' }; }
  if (T.frames !== frames || T.run !== run) return; // a newer clip or analysis superseded this one
  if (det.error || !det.obs.length) {
    // live false trigger (waggle, someone walking past): if the ball is still sitting there, quietly re-arm
    if (T.src === 'live' && T.cap && ballPatchScore(T.frames[T.frames.length - 1].g, T.frames[0].g, T.W, T.H, Math.round(T.ball[0]), Math.round(T.ball[1]), 4) < 10) { toast('Ignored movement — still armed'); return arm(); }
    T.det = det.error ? { impact: 1, tStill: T.frames[0].t, frameGap: T.frames[1].t - T.frames[0].t, obs: [] } : det;
    T.obs = []; T.res = null; T.idx = Math.min(T.frames.length - 1, (T.det.impact || 1));
    $('#tres', view()).innerHTML = `<div class="card"><b>Couldn't find the ball flight automatically.</b><p class="mut small">Step through the frames with the slider and tap the ball in two or more frames after impact — the app will fit the flight to your taps.</p></div>`;
    return set('review', '');
  }
  T.det = det; T.obs = det.obs; T.idx = det.impact;
  refit();
}

function refit() {
  const s = S.settings, club = clubById(S.lastClubId);
  T.cam = makeCamera({ view: s.view, hand: s.hand, f: focal(), W: T.W, H: T.H, dist: s.camDist, height: s.camHeight, ball: T.ball, target: T.target });
  T.z0 = club.type === 'driver' ? 0.04 : 0;
  T.fit = fitLaunch(T.obs, T.cam, priorFor(club), { view: s.view, frameGap: T.det.frameGap, z0: T.z0 });
  const L = T.fit.launch, m = T.fit.measured;
  T.tags = { contact: classifyContact(L, club, S, m), shape: m.hla ? classifyShape(L.hla, 0, 100, s.hand) : 'straight', swing: 'full' };
  compute(); set('review', '');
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
  results();
}

function results() {
  const el = $('#tres', view()), club = clubById(S.lastClubId), { L, sim } = T.res, m = T.fit.measured, f = T.fit;
  const tag = (ok) => `<i class="tag ${ok ? 'meas' : 'est'}">${ok ? 'measured' : 'estimated'}</i>`;
  const M = (val, label, ok) => `<div class="metric"><b>${val}</b><span>${label}${ok == null ? '' : tag(ok)}</span></div>`;
  const dir = (x, u = '°') => (Math.abs(x) < 0.05 ? '0' + u : Math.abs(x).toFixed(1) + u + (x > 0 ? ' R' : ' L'));
  const conf = f.n >= 6 && f.rms < 3 ? 'Good track' : f.n >= 3 ? 'Fair track' : 'Weak track';
  // carry is the headline once here (and once on the replay overlay); total and offline sit under it, the
  // three launch numbers the camera measures come next, everything else folds under "More numbers"
  el.innerHTML = `<div class="card review">
    <div class="row between"><h2 style="margin:0">${esc(club.name)} · ${fd(sim.carry)} <span class="hsub">carry</span></h2><span class="chip ghost">${conf} · ${f.n} pts</span></div>
    <p class="mut small" style="margin:2px 0 8px">${fd(sim.total)} total with roll · ${fside(sim.totalLateral)} where it finished</p>
    <div class="grid3">
      ${M(fspeed(L.ballSpeed), 'ball speed', m.speed)}${M(L.vla.toFixed(1) + '°', 'launch angle', m.vla)}${M(dir(L.hla), 'start direction', m.hla)}
    </div>
    <p class="mut small" style="margin:10px 0 6px">${S.settings.view === 'faceon' ? 'Face-on view cannot see left/right — tell the app what the ball did:' : m.axis ? 'Curve was measured from the tracked flight.' : 'The ball left the frame before it curved — tell the app what it did:'}</p>
    <label class="f"><span>Ball flight</span>${chipset('shape', SHAPE_NAMES, T.tags.shape)}</label>
    <label class="f"><span>Contact</span>${chipset('contact', CONTACT_NAMES, T.tags.contact, (x) => CONTACT_LABEL[x] || x)}</label>
    ${round() ? '' : `<div class="grid2"><label class="f"><span>Actual distance, if known (${du()})</span><input type="number" id="ad" inputmode="numeric" placeholder="optional"></label><label class="f"><span>Offline (− left / + right)</span><input type="number" id="al" inputmode="numeric" placeholder="0"></label></div>`}
    <details class="more" id="more"${T.moreOpen ? ' open' : ''}><summary>More numbers</summary>
      <canvas class="plot" id="plot" height="150" style="margin:6px 0 10px" role="img" aria-label="Flight from the side and from above"></canvas>
      <div class="grid3">
      ${M(fspeed(L.ballSpeed / smashFactor(club)), 'club speed', false)}${M(Math.round(L.spin / 10) * 10 + ' rpm', 'spin', false)}${M(dir(L.spinAxis), 'spin axis', m.axis)}
      ${M(fheight(sim.apex), 'peak height')}${M(sim.hang.toFixed(1) + ' s', 'hang time')}${M(Math.round(sim.descent) + '°', 'landing angle')}
      ${M(fside(sim.curve).replace('on line', 'none'), 'curve')}${M(fd(sim.roll), 'roll-out')}${M(smashFactor(club).toFixed(2), 'smash (typical)')}
      </div></details>
    <div class="savebar row"><button class="btn pri grow" id="save">Save shot${round() ? ' & show on map' : ''}</button><button class="btn" id="discard">Discard</button></div></div>`;
  wireChips(el, T.tags);
  $$('[data-set]', el).forEach((s) => s.addEventListener('click', () => setTimeout(() => { const keep = [$('#ad', el)?.value, $('#al', el)?.value]; compute(); draw(); if ($('#ad', el)) { $('#ad', el).value = keep[0]; $('#al', el).value = keep[1]; } }, 0)));
  const more = $('#more', el), drawPlot = () => more.open && plot($('#plot', el), sim);
  more.addEventListener('toggle', () => { T.moreOpen = more.open; drawPlot(); });
  drawPlot();
  $('#discard', el).onclick = again;
  $('#save', el).onclick = () => {
    const shot = addShot({ clubId: club.id, source: 'camera', launch: T.res.L, measured: m, fit: { rms: f.rms, n: f.n, view: S.settings.view }, ...T.tags });
    const ad = parseFloat($('#ad', el)?.value);
    if (isFinite(ad)) { setActualManual(shot, fromU(ad), fromU(parseFloat($('#al', el).value) || 0)); changed(); }
    toast(`Saved · ${club.name} ${fd(sim.carry)}`); again();
    if (S.settings.autoRearm && T.src === 'live' && T.cap && T.ball && (S.settings.view === 'faceon' || T.target) && !round()) arm();
    if (round()) return emit('goto', 'play');
    // show the session row this shot just changed; keep the live camera in view while it is running
    sessionCard({ flash: club.id, scroll: !T.cap });
  };
}
function again() { T.frames = null; T.obs = []; T.res = null; T.det = null; $('#tres', view()).innerHTML = ''; if (T.src === 'live' && T.cap) set('mark'); else if (T.src === 'file') { const v = $('#stage video', view()); v.hidden = false; v.controls = true; T.ball = T.target = null; set('scrub', ''); } else { T.src = null; set('idle', ''); } }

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
function draw() {
  const v = view(), c = $('#ov', v); if (!c) return;
  const g = c.getContext('2d'), k = Math.max(1, T.W / 480);
  g.clearRect(0, 0, c.width, c.height);
  if (T.frames && (T.step === 'review' || (T.step === 'mark' && T.src === 'file') || T.step === 'busy')) {
    const fr = T.frames[Math.min(T.idx, T.frames.length - 1)], img = g.createImageData(T.W, T.H), d = img.data;
    for (let i = 0, j = 0; i < fr.g.length; i++, j += 4) { d[j] = d[j + 1] = d[j + 2] = fr.g[i]; d[j + 3] = 255; }
    g.putImageData(img, 0, 0);
  }
  g.lineWidth = 2 * k;
  if (T.ball) { g.strokeStyle = '#62e07a'; g.beginPath(); g.arc(T.ball[0], T.ball[1], 9 * k, 0, 7); g.stroke(); }
  if (T.target) { g.strokeStyle = '#ffc24d'; g.beginPath(); g.moveTo(T.target[0] - 10 * k, T.target[1]); g.lineTo(T.target[0] + 10 * k, T.target[1]); g.moveTo(T.target[0], T.target[1] - 10 * k); g.lineTo(T.target[0], T.target[1] + 10 * k); g.stroke(); if (T.ball) { g.setLineDash([4 * k, 8 * k]); g.beginPath(); g.moveTo(T.ball[0], T.ball[1]); g.lineTo(T.target[0], T.target[1]); g.stroke(); g.setLineDash([]); } }
  if (T.step === 'review') {
    if (T.res && T.cam) { const path = projectFlight(T.cam, T.res.L, T.z0); g.strokeStyle = '#ff5a4d'; g.lineWidth = 3 * k; g.beginPath(); path.forEach((p, i) => (i ? g.lineTo(p[0], p[1]) : g.moveTo(p[0], p[1]))); g.stroke(); }
    if (T.showC && T.det?.cands) { // what the detector saw in this frame: grey boxes = moving things it considered
      const k0 = T.det.candFrames ? T.det.candFrames.indexOf(T.idx) : T.idx - T.det.impact;
      g.strokeStyle = 'rgba(120,200,255,.85)'; g.lineWidth = 1 * k;
      for (const b of T.det.cands[k0] || []) g.strokeRect(b.x - b.w / 2 - 2, b.y - b.h / 2 - 2, b.w + 4, b.h + 4);
      g.lineWidth = 2 * k;
    }
    for (const o of T.obs) { g.fillStyle = o.frame === T.idx ? '#fff' : o.manual ? '#ffc24d' : '#62e07a'; g.beginPath(); g.arc(o.u, o.v, (o.frame === T.idx ? 5 : 3) * k, 0, 7); g.fill(); }
  }
  const big = $('.big', v);
  big.textContent = T.step === 'mark' ? (!T.ball ? 'Tap the ball' : S.settings.view === 'dtl' && !T.target ? 'Now tap your target' : '') : T.step === 'idle' ? T.msg || 'Camera off — start it or import a clip below' : T.step === 'busy' ? '' : T.msg || ''; // busy: the status bar says it
  $('#stage', v).classList.toggle('idle', T.step === 'idle');
}

function controls() {
  const el = $('#tctl', view()), s = S.settings, ready = T.ball && (s.view === 'faceon' || T.target);
  const B = (id, label, cls = '', dis = false) => `<button class="btn ${cls}" id="${id}" ${dis ? 'disabled' : ''}>${label}</button>`;
  let h = '';
  if (T.step === 'idle') h = `<div class="row">${B('cam', '🎥 Start camera', 'pri grow')}${B('imp', 'Import video', 'grow')}</div>
    <details class="card howto" style="margin-top:10px"${S.shots.length ? '' : ' open'}><summary><h3>How it works</h3></summary><ol class="steps"><li>Set the phone down so it can see the ball and its flight.</li><li>Tap the ball (and your target) on screen, then arm it.</li><li>Swing. The app catches impact, traces the ball and estimates where it finished.</li><li>Tell it where the ball really ended up — every confirmation makes the next estimate better.</li></ol></details>`;
  else if (T.step === 'mark') h = `<div class="row">${T.src === 'live' ? B('arm', 'Arm', 'pri grow', !ready) : B('an', 'Analyse shot', 'pri grow', !ready)}${B('re', 'Re-mark', '', !T.ball)}${T.src === 'live' ? B('stop', 'Stop') : B('imp', 'Other clip')}</div>`;
  else if (T.step === 'armed' || T.step === 'rec') h = `<div class="row">${B('dis', 'Disarm', 'grow')}${B('stop', 'Stop camera')}</div>`;
  else if (T.step === 'scrub') h = `<p class="mut small">Pause the clip <b>just before impact</b>, check the two settings, then continue.</p><div class="grid2">
      <label class="f"><span>Frames per second in the file</span><select id="ffps">${[24, 30, 60, 120, 240].map((x) => `<option ${x === s.fileFps ? 'selected' : ''}>${x}</option>`).join('')}</select></label>
      <label class="f"><span>Slow-motion</span><select id="fslow">${[[1, 'Normal speed'], [2, '2× slow'], [4, '4× slow'], [8, '8× slow']].map(([x, n]) => `<option value="${x}" ${x === s.slowmo ? 'selected' : ''}>${n}</option>`).join('')}</select></label></div>
      <div class="row">${B('use', 'Impact is about here →', 'pri grow')}${B('cam', 'Live camera')}</div>`;
  else if (T.step === 'review') h = `<div class="row"><input type="range" id="fr" aria-label="Video frame" min="0" max="${(T.frames?.length || 1) - 1}" value="${T.idx}" class="grow"><span class="mut small" id="frn" style="min-width:76px;text-align:right;white-space:nowrap"></span></div>
      <p class="mut small" style="margin:6px 0 8px">Wrong track? Slide to a frame after impact and tap the ball to correct it.</p>
      <div class="row tools">${B('cands', T.showC ? 'Hide detections' : 'Show detections', 'sm')}${B('clr', 'Clear points', 'sm')}${B('new', T.src === 'live' && T.cap ? 'Next shot' : 'Done', 'sm')}</div>`;
  el.innerHTML = h;
  const on1 = (id, fn) => { const b = $('#' + id, el); if (b) b.onclick = fn; };
  on1('cam', startCam); on1('imp', () => $('#tfile', view()).click()); on1('arm', arm); on1('stop', stopCam);
  on1('re', () => { T.ball = T.target = null; set('mark'); }); on1('dis', () => { T.cap.disarm(); set('mark', ''); });
  on1('an', startAnalyze); on1('use', extract);
  on1('cands', () => { T.showC = !T.showC; controls(); draw(); });
  on1('clr', () => { T.obs = []; T.res = null; T.fit = null; $('#tres', view()).innerHTML = ''; draw(); }); on1('new', again);
  const ff = $('#ffps', el); if (ff) { ff.onchange = () => { s.fileFps = +ff.value; persist(); }; $('#fslow', el).onchange = (e) => { s.slowmo = +e.target.value; persist(); }; }
  const fr = $('#fr', el); if (fr) { const lab = () => ($('#frn', el).textContent = `frame ${T.idx + 1}${T.det && T.idx === T.det.impact ? ' ⚡' : ''}`); fr.oninput = () => { T.idx = +fr.value; lab(); draw(); }; lab(); }
}

/** Store a moved session start (outside rendering), then draw the session card. */
function sessionCard(o) { syncSessionStart(); renderSessionCard($('#tsess', view()), o); }
export function renderTrack() { build(); header(); draw(); controls(); extras(); sessionCard(); }
on('change', () => { if (T.built && !view().hidden) { header(); sessionCard(); } });
// test hook: lets automated tests push synthetic frames through the real UI pipeline
const testClip = (frames, W, H, ball, target) => { build(); T.src = 'test'; T.frames = frames; stageSize(W, H); T.ball = ball; T.target = target; };
window.__caddie = {
  T,
  /** analyse synthetic frames directly (resolves when the result is on screen) */
  inject(frames, W, H, ball, target) { testClip(frames, W, H, ball, target); return analyze(); },
  /** the same through the busy screen, as the Analyse button does (so Cancel can be exercised) */
  analyse(frames, W, H, ball, target) { testClip(frames, W, H, ball, target); startAnalyze(); },
};

// ---- analysis runner: errors + cancel ------------------------------------------
function startAnalyze() { T.abort = false; set('busy', 'Analysing…'); setTimeout(runAnalyze, 30); }
function runAnalyze() {
  if (T.abort || T.step !== 'busy') { T.abort = false; return; } // cancelled while queued
  const fail = (e) => {
    console.error(e); toast('Analysis failed: ' + (e?.message || e)); cueFor('error');
    T.det = null; T.obs = []; T.res = null;
    if (T.src === 'live') T.frames = null;
    set(T.src === 'live' && !T.cap ? 'idle' : 'mark', '');
  };
  try { analyze().catch(fail); } catch (e) { fail(e); }
}
function cancelBusy() {
  T.abort = true;
  if (T.extracting) return T.ac?.abort(); // extract() stops reading and returns to scrubbing
  T.run = (T.run || 0) + 1; // a running analysis sees a newer run and drops its result
  cancelDetect(); // and the worker doing it is stopped, so the next shot does not queue behind it
  if (T.src === 'live') T.frames = null;
  set(T.src === 'live' && !T.cap ? 'idle' : 'mark', 'Cancelled');
}

/** Leave the Track tab: stop the camera and any replay so nothing keeps running in the background. */
export function leaveTrack() {
  stopReplay();
  if (T.cap) stopCam();
}

// ---- status bar + cues ---------------------------------------------------------
setSoundWanted(() => ['both', 'sound'].includes(S.settings.cues || 'both'));
function cueFor(kind) { const c = S.settings.cues || 'both'; if (c !== 'off') playCue(kind, { sound: c !== 'vib', haptic: c !== 'sound' }); }
function extras(prev) {
  const v = view(); if (!v || !T.built) return;
  const step = T.step;
  if (prev !== step) {
    if (step === 'armed') cueFor('armed');
    else if (step === 'rec') cueFor('captured');
    else if (step === 'review' && prev === 'busy' && T.res) cueFor('done');
    if (step !== 'review') stopReplay();
  }
  const bar = $('#tstatus', v);
  const st = { armed: ['armed', 'Armed — swing when ready'], rec: ['rec', 'Recording…'], busy: ['busy', T.msg || 'Working…'] }[step];
  bar.hidden = !st;
  if (st) {
    bar.className = 'statusbar ' + st[0];
    bar.innerHTML = `<span class="pulse" aria-hidden="true"></span><b class="grow">${esc(st[1])}</b>${step === 'busy' ? '<button class="btn sm" id="tcancel">Cancel</button>' : ''}`;
    const c = $('#tcancel', bar); if (c) c.onclick = cancelBusy;
  }
  replayBar();
}

// ---- tracer replay + share ----------------------------------------------------
let RP = null; // running replay controller
function stopReplay() { const was = RP; RP?.stop(); RP = null; if (was) replayBar(); }
const canReplay = () => T.step === 'review' && T.res && T.cam && T.frames?.length && T.det;
function replayBar() {
  const el = $('#tx', view()); if (!el) return;
  el.hidden = !canReplay();
  if (el.hidden) return (el.innerHTML = '');
  const rec = typeof MediaRecorder !== 'undefined' && !!$('#ov', view()).captureStream;
  el.innerHTML = `<button class="btn pri" id="rplay">${RP ? '■ Stop' : '▶ Replay'}</button><button class="btn" id="rshare">Share image</button>${rec ? '<button class="btn" id="rrec">Save video</button>' : ''}`;
  $('#rplay', el).onclick = () => (RP ? (stopReplay(), draw(), replayBar()) : replay());
  $('#rshare', el).onclick = shareImage;
  const r = $('#rrec', el); if (r) r.onclick = shareVideo;
}
function replayOpts() {
  const { pts, sim } = timedPath(T.cam, T.res.L, T.z0);
  const imp = T.det.impact ?? 1, i0 = Math.max(0, imp - 4), idx = [];
  for (let i = i0; i < T.frames.length; i++) idx.push(i);
  const t0 = T.fit?.t0 ?? 0, ft = idx.map((i) => T.frames[i].t - T.det.tStill - t0);
  const video = $('#stage video', view()), colour = T.src === 'file' && video.src && T.vmap && video.readyState >= 1;
  const club = clubById(S.lastClubId), res = T.res.sim;
  const paint = async (j, g) => {
    const fr = T.frames[idx[j]];
    if (colour) {
      const t = T.vmap.tStart + fr.t * T.vmap.slowmo;
      if (Math.abs(video.currentTime - t) > 1e-3) await new Promise((r) => { const ok = () => { video.removeEventListener('seeked', ok); r(); }; video.addEventListener('seeked', ok); video.currentTime = t; setTimeout(ok, 800); });
      g.drawImage(video, 0, 0, T.W, T.H);
    } else {
      const img = g.createImageData(T.W, T.H), d = img.data;
      for (let i = 0, j4 = 0; i < fr.g.length; i++, j4 += 4) { d[j4] = d[j4 + 1] = d[j4 + 2] = fr.g[i]; d[j4 + 3] = 255; }
      g.putImageData(img, 0, 0);
    }
  };
  return { canvas: $('#ov', view()), ft, hang: res.hang, pts, paint, label: [`${club?.name ? club.name + ' · ' : ''}${fd(res.carry)} carry`, `${fd(res.total)} total · ${fspeed(T.res.L.ballSpeed)} · ${T.res.L.vla.toFixed(1)}° launch`], sim };
}
function replay() {
  if (!canReplay()) return null;
  stopReplay();
  $('.big', view()).textContent = '';
  const ctl = playReplay(replayOpts());
  RP = ctl; replayBar();
  ctl.done.then(() => { if (RP === ctl) { RP = null; replayBar(); } });
  return ctl;
}
async function shareImage() {
  if (!canReplay()) return;
  stopReplay();
  const o = replayOpts(); await drawFinal(o);
  const blob = await canvasBlob(o.canvas);
  if (!blob) return toast('Could not create the image');
  shareSheet(prepareShare(blob, `caddie-cam-${Date.now()}.png`), 'image');
}
async function shareVideo() {
  if (!canReplay() || RP) return;
  const c = $('#ov', view()); toast('Recording replay…', 4000);
  const blob = await recordCanvas(c, () => replay()?.done);
  if (!blob || !blob.size) return toast('This browser cannot record video');
  shareSheet(prepareShare(blob, `caddie-cam-${Date.now()}.${blob.type.includes('mp4') ? 'mp4' : 'webm'}`), 'video');
}
/** The file is ready: preview it, and let a fresh tap open the share sheet (or save it). */
function shareSheet(p, kind) {
  const url = URL.createObjectURL(p.blob);
  const media = kind === 'video' ? `<video src="${url}" controls playsinline muted loop autoplay class="sharepv"></video>` : `<img src="${url}" alt="Shot tracer image" class="sharepv">`;
  const el = sheet(`<h2>Share ${kind}</h2>${media}
    <div class="row" style="margin-top:10px">${p.canShare ? '<button class="btn pri grow" id="shnow">Share…</button>' : ''}<button class="btn ${p.canShare ? '' : 'pri '}grow" id="shsave">Save to device</button></div>
    ${p.canShare ? '' : '<p class="mut small" style="margin-top:6px">This browser can\'t share files directly — save it, then share from your photos or files.</p>'}`, { onClose: () => setTimeout(() => URL.revokeObjectURL(url), 1000) });
  const sn = $('#shnow', el);
  if (sn) sn.onclick = () => { shareNow(p).then((r) => { if (r === 'shared') el.close(); else if (r === 'error') toast('Sharing failed — try Save to device'); }); };
  $('#shsave', el).onclick = () => { downloadBlob(p.blob, p.name); toast(kind === 'video' ? 'Video saved' : 'Image saved'); el.close(); };
  (sn || $('#shsave', el)).focus();
}
// test hook extras: drive the capture state machine (status bar, cues) without a camera
Object.assign(window.__caddie, { set, replay, leaveTrack });
