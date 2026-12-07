// Track tab: live camera (trigger on impact) or imported clip -> ball track -> launch conditions -> flight.
import { S, $, $$, esc, toast, sheet, on, emit, changed, persist, round, curHole, curPos, addShot, offset, clubById, activeClubs, priorFor, envFor, fd, fdn, fspeed, fheight, fside, du, fromU, bearing } from './core.js';
import { LiveCapture, framesFromVideo, paintFrame } from './capture.js';
import { ballPatchScore } from './detect.js';
import { detectShotAsync, cancelDetect } from './detect-worker.js';
import { makeCamera, fitLaunch, focalPx, projectFlight } from './fit.js';
import { simulate, smashFactor, MPH } from './physics.js';
import { classifyShape, classifyContact, SHAPE_NAMES, CONTACT_NAMES, CONTACT_LABEL } from './tips.js';
import { chipset, wireChips } from './ui-play.js';
import { recordCanvas, canvasBlob, prepareShare, shareNow, downloadBlob } from './replay.js';
import { renderSessionCard, syncSessionStart } from './ui-session.js';
import { cue as playCue, setSoundWanted } from './cues.js';
import { predict, corrections } from './learn.js';
import { landingFromTap, landingPixel, makeLabel, pruneThumbs, describeCor, labelledShots, HOW, HOW_LABEL } from './calib.js';

const T = { step: 'idle', cap: null, src: null, W: 16, H: 9, ball: null, target: null, frames: null, det: null, obs: [], fit: null, cam: null, idx: 0, res: null, tags: {}, msg: '', built: false, lock: null, land: null, landMode: false, lab: null, prior: null, path: null, tau: Infinity, statsA: 1, edit: false, play: null };
const TRACER_COLORS = ['#ff2d2d', '#ffd60a', '#1ea7ff', '#39ff7a', '#ff4fd8', '#ffffff'];
const freshLab = () => ({ carry: '', total: '', off: '', side: null, how: S.settings.lastHow || 'eye', tried: false });
// Spin-axis tilt behind each shape tag. Scaled by 0.8 when AERO was recalibrated on radar shots (the new lift curves
// the ball ~1.2x more per degree of tilt on average), so a "fade" or "slice" tag still curves about as much as before.
const AXIS_FOR = { slice: 11, fade: 4, straight: 0, draw: -4, hook: -11, push: 0, pull: 0 };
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
  $('#ov', v).addEventListener('click', landTap); // a click is never a scroll, so a drag across the video can't move the landing mark
  $('#guide', v).onclick = guide;
  $('#tfile', v).onchange = (e) => e.target.files[0] && openFile(e.target.files[0]);
  $('#tview', v).onclick = (e) => { const b = e.target.closest('[data-v]'); if (!b) return; S.settings.view = b.dataset.v; persist(); T.target = null; T.land = null; T.landMode = false; T.lab = null; if (T.step === 'review') { T.obs = []; T.res = null; $('#tres', view()).innerHTML = ''; T.step = T.frames && T.src !== 'live' ? 'mark' : T.cap ? 'mark' : 'idle'; if (T.step !== 'mark' || T.src === 'live') T.frames = null; } header(); set(T.step); };
  $('#tclubs', v).onclick = (e) => { const b = e.target.closest('[data-v]'); if (!b) return; S.lastClubId = b.dataset.v; persist(); header(); if (T.step === 'review' && T.obs.length) refit({ keepEdit: T.edit }); };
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
    T.src = 'live'; T.lab = null; T.land = null; T.frames = null; T.ball = T.target = null; T.obs = []; T.res = null; $('#tres', view()).innerHTML = '';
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
  T.src = 'file'; T.lab = null; T.land = null; T.frames = null; T.ball = T.target = null; T.obs = []; T.res = null; $('#tres', view()).innerHTML = '';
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
function landTap(e) {
  if (!T.landMode) return;
  const r = e.currentTarget.getBoundingClientRect();
  const p = [((e.clientX - r.left) / r.width) * T.W, ((e.clientY - r.top) / r.height) * T.H];
  T.land = T.det?.toRef ? T.det.toRef(T.idx, p[0], p[1]) : p; // kept in the first frame's pixels, like the track
  draw(); controls();
  // check the spot right away, while the golfer is still looking at the video
  const { err, warn } = readLabel(), msg = $('#landmsg', view());
  T.landBad = !!err && /^(That|Tap)/.test(err);
  if (msg) { msg.textContent = T.landBad ? err : warn || ''; msg.style.color = T.landBad ? 'var(--bad)' : 'var(--warn)'; }
  const ok = $('#landok', view()); if (ok) ok.disabled = T.landBad;
}
function tap(e) {
  const c = e.currentTarget, r = c.getBoundingClientRect();
  const p = [((e.clientX - r.left) / r.width) * T.W, ((e.clientY - r.top) / r.height) * T.H];
  if (T.landMode) return;
  if (T.step === 'mark') {
    if (!T.ball) T.ball = p; else if (S.settings.view === 'dtl' && !T.target) T.target = p; else return;
    set('mark');
  } else if (T.step === 'review' && T.det && T.frames) {
    const base = T.det.impact != null ? T.det.impact : 1;
    if (T.idx < base) return toast('Go to a frame after impact, then tap the ball');
    T.obs = T.obs.filter((o) => o.frame !== T.idx);
    // the fit works in the first frame's pixels; on a moving camera the tap is in this frame's own pixels
    const q = T.det.toRef ? T.det.toRef(T.idx, p[0], p[1]) : p;
    T.obs.push({ t: T.frames[T.idx].t - T.det.tStill, u: q[0], v: q[1], x: p[0], y: p[1], frame: T.idx, manual: true });
    T.obs.sort((a, b) => a.frame - b.frame);
    stopPlay(); refit({ keepEdit: true });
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

function refit(opt = {}) {
  const s = S.settings, club = clubById(S.lastClubId);
  const setup = { view: s.view, hand: s.hand, f: focal(), W: T.W, H: T.H, dist: s.camDist, height: s.camHeight, ball: T.ball, target: T.target };
  T.z0 = club.type === 'driver' ? 0.04 : 0;
  T.prior = priorFor(club);
  T.fit = fitLaunch(T.obs, makeCamera(setup), T.prior, { view: s.view, frameGap: T.det.frameGap, z0: T.z0, camSetup: setup });
  T.cam = T.fit.cam || makeCamera(setup); // distance/height refined by the fit, so the tracer sits on the tracked ball
  const L = T.fit.launch, m = T.fit.measured;
  T.tags = { contact: classifyContact(L, club, S, m), shape: m.hla ? classifyShape(L.hla, 0, 100, s.hand) : 'straight', swing: 'full' };
  compute(); T.edit = !!opt.keepEdit; set('review', '');
  if (!T.edit) startReplay();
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
  // the tracer follows the pure fit so it sits on the tracked ball; distances use the prior-blended launch
  const Lt = T.fit.track ? { ...L, ballSpeed: T.fit.track.ballSpeed, vla: T.fit.track.vla, spin: T.fit.track.spin } : L;
  T.res = { L, Lt, sim: simulate(L, env), env, pred: predict(S, clubById(S.lastClubId), L, env) };
  T.path = projectFlight(T.cam, Lt, T.z0);
  results();
}

function results() {
  const el = $('#tres', view()), club = clubById(S.lastClubId), { L, sim, pred } = T.res, m = T.fit.measured, f = T.fit;
  const tag = (ok) => `<i class="tag ${ok ? 'meas' : 'est'}">${ok ? 'measured' : 'estimated'}</i>`;
  const M = (val, label, ok) => `<div class="metric"><b>${val}</b><span>${label}${ok == null ? '' : tag(ok)}</span></div>`;
  const dir = (x, u = '°') => (Math.abs(x) < 0.05 ? '0' + u : Math.abs(x).toFixed(1) + u + (x > 0 ? ' R' : ' L'));
  const conf = f.n >= 6 && f.rms < 3 ? 'Good track' : f.n >= 3 ? 'Fair track' : 'Weak track';
  // what the golfer sees is what gets saved: the tracker's flight, adjusted by their marked shots
  // (a club with no marks of its own still inherits the overall correction, exactly as predict() does)
  const cor = pred.cor, G = cor ? cor.global ?? cor : null, gn = G && G.nDist + G.nDir > 0 ? G.n : 0, adj = cor && !cor.off && gn > 0;
  const out = adj ? { carry: pred.carry, total: pred.total, lateral: pred.lateral } : { carry: sim.carry, total: sim.total, lateral: sim.totalLateral };
  T.lab ||= freshLab();
  const dtl = S.settings.view === 'dtl', lab = T.lab, showOff = !dtl || !T.land || lab.how === 'monitor';
  const inp = (id, label, val, ph = '') => `<label class="f"><span>${label}</span><input type="number" id="${id}" inputmode="decimal" min="0" value="${esc(val)}" placeholder="${esc(ph)}"></label>`;
  // carry is the headline (and on the replay overlay); total and offline sit under it, everything else
  // folds under "More numbers"
  el.innerHTML = `<div class="card review">
    <div class="row between"><h2 style="margin:0">${esc(club.name)} · ${fd(out.carry)} <span class="hsub">carry</span></h2><span class="chip ghost">${conf} · ${f.n} pts</span></div>
    ${adj ? `<div class="row" style="margin-top:6px;align-items:flex-start"><p class="mut small grow" style="margin:0">${gn < 3 ? 'Early estimate: ' : ''}adjusted from ${gn} shot${gn === 1 ? '' : 's'} you marked. Camera alone: ${fd(sim.total)}, ${fside(sim.totalLateral)}.</p><button class="chip" id="corwhy" style="min-height:44px">How?</button></div>` : ''}
    <button class="chip" id="golan" style="margin-top:8px;min-height:44px">📍 ${T.lab.carry || T.lab.total || T.land ? 'Your real numbers ↓' : 'Mark where it really landed'}</button>
    ${cor?.off && labelledShots(S, { cameraOnly: true }).length ? '<p class="mut small" style="margin:4px 0 0">Camera only — adjustments from your marked shots are off (Setup → Calibration).</p>' : ''}
    <canvas class="plot" id="plot" height="150" style="margin:10px 0" role="img" aria-label="Flight from the side and from above"></canvas>
    <div class="grid3">${M(fd(out.carry), 'carry')}${M(fd(out.total), 'total')}${M(fside(out.lateral), 'offline')}</div>
    <details class="more"${T.moreOpen ? ' open' : ''}><summary>More numbers</summary><div class="grid3">
      ${M(fspeed(L.ballSpeed), 'ball speed', m.speed)}${M(L.vla.toFixed(1) + '°', 'launch angle', m.vla)}${M(dir(L.hla), 'start direction', m.hla)}
      ${M(fspeed(L.ballSpeed / smashFactor(club)), 'club speed', false)}${M(Math.round(L.spin / 10) * 10 + ' rpm', 'spin', false)}${M(dir(L.spinAxis), 'spin axis', m.axis)}
      ${M(fheight(sim.apex), 'peak height')}${M(sim.hang.toFixed(1) + ' s', 'hang time')}${M(Math.round(sim.descent) + '°', 'landing angle')}
      ${M(fside(sim.curve).replace('on line', 'none'), 'curve')}${M(fd(sim.roll), 'roll-out')}${M(smashFactor(club).toFixed(2), 'smash (typical)')}
    </div></details>
    <p class="mut small" style="margin:10px 0 6px">${S.settings.view === 'faceon' ? 'Face-on view cannot see left/right — tell the app what the ball did:' : m.axis ? 'Curve was measured from the tracked flight.' : 'The ball left the frame before it curved — tell the app what it did:'}</p>
    <div id="tagsets"><label class="f"><span>Ball flight</span>${chipset('shape', SHAPE_NAMES, T.tags.shape)}</label>
    <label class="f"><span>Contact</span>${chipset('contact', CONTACT_NAMES, T.tags.contact, (x) => CONTACT_LABEL[x] || x)}</label></div>
    <div class="land" id="land">
      <h3 style="margin-top:6px">Where did it really land? <span class="mut small" style="font-weight:400">optional</span></h3>
      <p class="mut small">Tell the app the real numbers and it learns how far you really hit it.</p>
      <label class="f"><span>Numbers from</span>${chipset('how', HOW, lab.how, (x) => HOW_LABEL[x])}</label>
      <div class="grid2">${inp('lc', `Carry (${du()})`, lab.carry, lab.how === 'monitor' ? 'from the screen' : '')}${inp('lt', `Total (${du()})`, lab.total, lab.how === 'monitor' ? 'from the screen' : '')}</div>
      ${dtl ? `<div class="row" style="margin-bottom:4px"><button class="btn grow" id="landtap">📍 ${T.land ? 'Move the landing mark' : 'Tap where it landed on the video'}</button>${T.land ? '<button class="btn" id="landclr">Clear</button>' : ''}</div><p class="small" id="landdir" style="margin:0 0 8px"></p>` : ''}
      ${!showOff ? '<p class="mut small" style="margin:0 0 8px">Offline comes from your tap. Clear the mark to type a number instead.</p>' : ''}
      ${showOff ? `<div class="f"><span class="mut" style="display:block;font-size:12.5px;margin-bottom:3px">Offline (${du()})${dtl && T.land ? ' from the screen — if you type it, it replaces your tap' : ''}</span><div class="row"><input type="number" id="lo" inputmode="decimal" min="0" value="${esc(lab.off)}" placeholder="e.g. 5" style="width:7em">${chipset('side', ['L', 'R'], lab.side, (x) => (x === 'L' ? 'Left' : 'Right'))}</div></div>` : ''}
      <p class="small" id="landerr" style="color:var(--bad);margin:0 0 8px" role="alert"></p>
    </div>
    <div class="savebar row"><button class="btn pri grow" id="save">Save shot${round() ? ' & show on map' : ''}</button><button class="btn" id="discard">Discard</button></div></div>`;
  wireChips($('#tagsets', el), T.tags);
  wireChips($('#land', el), T.lab);
  const keepLab = () => { for (const [id, k] of [['lc', 'carry'], ['lt', 'total'], ['lo', 'off']]) { const i = $('#' + id, el); if (i) T.lab[k] = i.value; } };
  $$('#land input', el).forEach((i) => (i.oninput = () => { keepLab(); landInfo(); }));
  $('#tagsets', el).addEventListener('click', (e) => e.target.closest('[data-v]') && setTimeout(() => { keepLab(); stopPlay(); compute(); draw(); }, 0));
  // picking where the numbers came from changes which fields are offered (a monitor gives an exact offline)
  $('[data-set=how]', el).addEventListener('click', () => setTimeout(() => { keepLab(); S.settings.lastHow = T.lab.how; persist(); results(); }, 0));
  $('[data-set=side]', el)?.addEventListener('click', () => setTimeout(landInfo, 0));
  $('details.more', el).ontoggle = (e) => (T.moreOpen = e.target.open);
  $('#landtap', el)?.addEventListener('click', () => { keepLab(); stopPlay(); T.landMode = true; T.landBefore = T.land; T.idxBefore = T.idx; T.idx = 0; draw(); controls(); $('#stage', view()).scrollIntoView({ behavior: 'smooth', block: 'start' }); });
  $('#landclr', el)?.addEventListener('click', () => { keepLab(); T.land = null; results(); draw(); });
  $('#corwhy', el)?.addEventListener('click', () => corSheet(club, cor));
  $('#golan', el).onclick = () => $('#land', el).scrollIntoView({ behavior: 'smooth', block: 'start' });
  plot($('#plot', el), sim);
  landInfo();
  $('#discard', el).onclick = again;
  $('#save', el).onclick = () => {
    keepLab(); T.lab.tried = true;
    const { label, err } = readLabel(true);
    if (err) { landInfo(); $('#landerr', el).scrollIntoView({ behavior: 'smooth', block: 'center' }); return; }
    const shot = addShot({ clubId: club.id, source: 'camera', launch: T.res.L, measured: m, fit: { rms: f.rms, n: f.n, view: S.settings.view }, ...T.tags });
    shot.calib = calibRecord(!!label);
    // a direction-only mark gets no map position: the Play tab still asks where it finished
    if (label) { shot.actual = label; if (label.distKnown && shot.start && shot.aim != null) Object.assign(shot.actual, offset(shot.start, shot.aim, label.total, label.dirKnown ? label.lateral : shot.predicted.lateral * (label.total / Math.max(1, shot.predicted.total)))); }
    pruneThumbs(S); changed();
    toast(label ? savedMsg(club, label) : `Saved · ${club.name} ${fd(T.res.sim.carry)}`, label ? 4200 : 2600); again();
    if (S.settings.autoRearm && T.src === 'live' && T.cap && T.ball && (S.settings.view === 'faceon' || T.target) && !round()) arm();
    if (round()) return emit('goto', 'play');
    // show the session row this shot just changed; keep the live camera in view while it is running
    sessionCard({ flash: club.id, scroll: !T.cap });
  };
}

function savedMsg(club, label) {
  const c = corrections(S, club.id);
  if (c.off) return 'Saved with your real numbers';
  if (!label.distKnown) return S.settings.view === 'faceon' ? 'Saved. Offline counts toward your club stats' : 'Saved. Direction noted — add carry or total next time too';
  const p = Math.round((c.distRatio - 1) * 100), n = c.nDist;
  return `Saved · ${club.name} now ${Math.abs(p) < 1 ? 'matches the camera' : `~${Math.abs(p)}% ${p < 0 ? 'shorter' : 'longer'}`} (${n} marked)`;
}

/**
 * The golfer's landing info as a confirmed-landing record.
 * Returns { label (null = nothing given), err (blocks saving), warn (shown, does not block) }.
 * strict = the golfer pressed Save, so also check numbers that are only wrong once typing is finished.
 */
function readLabel(strict = false) {
  const n = (x) => (x == null || String(x).trim() === '' ? null : parseFloat(x));
  const dtl = S.settings.view === 'dtl', useOff = !dtl || !T.land || T.lab.how === 'monitor';
  const c = n(T.lab.carry), t = n(T.lab.total), o = useOff ? n(T.lab.off) : null;
  if ([c, t, o].some((x) => x != null && !isFinite(x))) return { err: 'Check the numbers — only digits, please.' };
  if ((c != null && c <= 0) || (t != null && t <= 0) || (o != null && o < 0)) return { err: 'Distances must be more than 0.' };
  if (strict && c != null && t != null && t < c * 0.9) return { err: 'Total is shorter than carry — check the two numbers.' };
  if (o != null && o > 0 && !T.lab.side) return { err: 'Say whether it finished left or right.' };
  const raw = { carry: T.res.sim.carry, total: T.res.sim.total };
  const tapAt = dtl && T.land && T.cam ? (along) => landingFromTap(T.cam, T.land[0], T.land[1], along) : null;
  const off = o == null ? null : fromU(o) * (T.lab.side === 'L' ? -1 : 1);
  const label = makeLabel({ carry: c == null ? null : fromU(c), total: t == null ? null : fromU(t), offline: off, tapAt, raw, how: T.lab.how });
  if (tapAt && off == null && !(label && label.tapAngle != null)) return { err: 'That spot is not in front of the camera — move the mark further down the range.' };
  let warn = null;
  const P = T.res.pred, est = { carry: P?.carry || T.res.sim.carry, total: P?.total || T.res.sim.total };
  if (tapAt && off == null) { const d = T.cam.ray(T.land[0], T.land[1]); if (Math.atan2(d[2], Math.hypot(d[0], d[1])) > 5 * Math.PI / 180) return { err: 'Tap on the ground where it came down, not in the sky.' }; }
  const odd = (x, ref) => x != null && ref > 0 && (fromU(x) < ref * 0.5 || fromU(x) > ref * 1.6);
  if (odd(c, est.carry) || odd(t, est.total)) warn = `That's a long way from the app's ${odd(t, est.total) ? 'total of ' + fd(est.total) : 'carry of ' + fd(est.carry)} — check the number. (You can fix a saved shot from the Bag tab.)`;
  if (label?.tapAngle != null) {
    const guess = Math.atan2(P?.lateral ?? T.res.sim.totalLateral, P?.total || T.res.sim.total) * 180 / Math.PI, a = label.tapAngle;
    if (Math.abs(a) > 35) return { err: 'That mark is far off your target line — move it to where the ball came down.' };
    if (Math.abs(a - guess) > 15 || Math.abs(a) > 25) warn = `That's a long way ${a > guess ? 'right' : 'left'} of the app's guess — move the mark if it's off.`;
  }
  return { label, warn };
}
function landInfo() {
  const v = view(), d = $('#landdir', v), e = $('#landerr', v); if (!e) return;
  const r = readLabel(!!T.lab?.tried);
  e.textContent = r.err && (T.lab?.tried || /^(That|Tap)/.test(r.err)) ? r.err : '';
  e.style.color = 'var(--bad)';
  if (!r.err && r.warn && !(T.land && d)) { e.textContent = r.warn; e.style.color = 'var(--warn)'; }
  if (!d) return;
  if (!T.land || r.err) { d.textContent = ''; return; }
  const lab = r.label, fromTap = lab?.tapAngle != null;
  d.innerHTML = r.warn ? `<span style="color:var(--warn)">${esc(r.warn)}</span>`
    : fromTap ? `📍 ${esc(fside(lab.lateral))} of your target${lab.distKnown ? '' : ' — add carry or total too'}` : '';
}
function corSheet(club, cor) {
  const g = cor.global || cor, cd = describeCor(cor), gd = describeCor(g);
  sheet(`<h2>How estimates are adjusted</h2>
    <p class="mut small">You have marked where ${g.n} tracked shot${g.n === 1 ? '' : 's'} really landed. The app compares each with what the camera measured and nudges new estimates the same way. One or two shots move it only a little; it settles as you mark more. A mark from a launch monitor or rangefinder outweighs an eyeballed one.</p>
    <h3>${esc(club.name)}${cor.n ? ` · ${cor.n} marked` : ' · none marked yet, so it uses your overall numbers'}</h3>
    <p>Distance: ${cd.dist}.<br>Carry: ${cd.carry}.<br>Direction: ${cd.dir}.</p>
    ${cor.global && g.n > cor.n ? `<h3>All clubs · ${g.n} marked <span class="mut small" style="font-weight:400">(used for clubs you haven't marked)</span></h3><p class="small">Distance: ${gd.dist}. Direction: ${gd.dir}.</p>` : ''}
    <p class="mut small" style="margin-top:8px">Turn this off or start it again in Setup → Calibration.</p>`);
}

const r1 = (x) => Math.round(x * 10) / 10, r4 = (x) => Math.round(x * 1e4) / 1e4;
/** What a later replay of this shot needs: camera setup, taps, tracked points and a small still image. */
function calibRecord(withThumb) {
  const s = S.settings;
  return {
    v: 1, view: s.view, hand: s.hand, W: T.W, H: T.H, f: r1(focal()), cam: { dist: s.camDist, height: s.camHeight, eqFocal: s.eqFocal },
    ball: T.ball && T.ball.map(r1), target: T.target && T.target.map(r1), land: T.land && T.land.map(r1),
    obs: T.obs.map((o) => [o.frame, r4(o.t), r1(o.u), r1(o.v), o.manual ? 1 : 0]),
    impact: T.det?.impact ?? null, frameGap: T.det?.frameGap ? Math.round(T.det.frameGap * 1e7) / 1e7 : null, z0: T.z0 || 0,
    prior: T.prior ? Object.fromEntries(Object.entries(T.prior).map(([k, x]) => [k, typeof x === 'number' ? r4(x) : x])) : null,
    src: T.src, fps: T.src === 'file' ? s.fileFps : null, slowmo: T.src === 'file' ? s.slowmo : null,
    thumb: withThumb ? thumb() : null,
  };
}
function thumb() {
  try {
    const fr = T.frames?.[0]; if (!fr) return null;
    const c = document.createElement('canvas'); c.width = T.W; c.height = T.H;
    const g = c.getContext('2d'), img = g.createImageData(T.W, T.H);
    paintFrame(fr, T.W, T.H, img.data);
    g.putImageData(img, 0, 0);
    const w = Math.min(320, T.W), h = Math.round((T.H * w) / T.W), t = document.createElement('canvas'); t.width = w; t.height = h;
    t.getContext('2d').drawImage(c, 0, 0, w, h);
    return t.toDataURL('image/jpeg', 0.6);
  } catch { return null; }
}
function endLand() { T.landMode = false; if (T.idxBefore != null) T.idx = T.idxBefore; T.idxBefore = null; results(); draw(); controls(); $('#land', view())?.scrollIntoView({ behavior: 'smooth', block: 'center' }); }
function again() { stopPlay(); T.path = null; T.edit = false; T.frames = null; T.obs = []; T.res = null; T.det = null; T.land = null; T.landMode = false; T.lab = null; $('#tres', view()).innerHTML = ''; if (T.src === 'live' && T.cap) set('mark'); else if (T.src === 'file') { const v = $('#stage video', view()); v.hidden = false; v.controls = true; T.ball = T.target = null; set('scrub', ''); } else { T.src = null; set('idle', ''); } }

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
  // the path is in the first frame's pixels: on a moving camera, draw it where it falls in the frame on screen
  const m = T.det?.fromRef, pts = m && T.path ? T.path.map((p) => [...m(T.idx, p[0], p[1]), ...p.slice(2)]) : T.path;
  const tau = T.tau, col = S.settings.tracer || TRACER_COLORS[0];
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
    if (T.res && T.cam && T.path) { drawTracer(g, u); if (!T.edit && !T.landMode) drawStats(g, u); }
    // tracked points, the fitted path and the landing marks live in the first frame's pixels: draw them where
    // they fall in the frame on screen (they differ when the camera moved)
    const scr = (u, v) => (T.det?.fromRef ? T.det.fromRef(T.idx, u, v) : [u, v]);
    if (T.showC && T.det?.cands) { // what the detector saw in this frame: boxes = moving things it considered
      const k0 = T.det.candFrames ? T.det.candFrames.indexOf(T.idx) : T.idx - T.det.impact;
      g.strokeStyle = 'rgba(120,200,255,.85)'; g.lineWidth = 1 * k;
      for (const b of T.det.cands[k0] || []) g.strokeRect(b.x - b.w / 2 - 2, b.y - b.h / 2 - 2, b.w + 4, b.h + 4);
      g.lineWidth = 2 * k;
    }
    if (T.edit || T.landMode) for (const o of T.obs) { const q = scr(o.u, o.v); g.fillStyle = o.frame === T.idx ? '#fff' : o.manual ? '#ffc24d' : '#62e07a'; g.beginPath(); g.arc(q[0], q[1], (o.frame === T.idx ? 5 : 3) * k, 0, 7); g.fill(); }
    if (T.landMode && T.land && T.res && T.cam) { // after the golfer's own tap: where the app thought it came down, for comparison
      const P = T.res.pred, q0 = P ? landingPixel(T.cam, P.carry, (P.lateral * P.carry) / Math.max(1, P.total)) : null, q = q0 && scr(q0[0], q0[1]);
      if (q && q[0] > -50 && q[0] < T.W + 50 && q[1] > -50 && q[1] < T.H + 50) { g.globalAlpha = 0.7; g.strokeStyle = '#ffc24d'; g.setLineDash([3 * k, 3 * k]); g.beginPath(); g.arc(q[0], q[1], 6 * k, 0, 7); g.stroke(); g.setLineDash([]); g.fillStyle = '#ffc24d'; g.font = `600 ${14 * k}px sans-serif`; g.fillText("app's guess", q[0] + 9 * k, q[1] + 16 * k); g.globalAlpha = 1; }
    }
    if (T.land && (T.landMode || T.step === 'review')) { // the golfer's landing mark: a pin
      const [x, y] = scr(T.land[0], T.land[1]), up = y > 32 * k ? -1 : 1; g.strokeStyle = '#fff'; g.fillStyle = '#ff5a4d'; g.lineWidth = 2 * k;
      g.beginPath(); g.moveTo(x, y); g.lineTo(x, y + up * 22 * k); g.stroke(); g.beginPath(); g.arc(x, y + up * 22 * k, 6 * k, 0, 7); g.fill(); g.stroke();
      g.beginPath(); g.ellipse(x, y, 7 * k, 3 * k, 0, 0, 7); g.stroke();
    }
  }
  const big = $('.big', v);
  big.textContent = T.landMode ? (T.land ? '' : 'Tap where the ball landed') : T.step === 'mark' ? (!T.ball ? 'Tap the ball' : S.settings.view === 'dtl' && !T.target ? 'Now tap your target' : '') : T.step === 'idle' ? T.msg || 'Camera off — start it or import a clip below' : T.step === 'busy' ? '' : T.msg || ''; // busy: the status bar says it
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
  else if (T.step === 'review') h = `${T.res && !T.landMode ? `<div class="row" style="margin-bottom:8px"><div class="row grow" style="gap:7px;justify-content:center">${TRACER_COLORS.map((c) => `<button class="swatch ${c === (s.tracer || TRACER_COLORS[0]) ? 'on' : ''}" data-col="${c}" style="background:${c}" aria-label="Tracer colour ${c}" aria-pressed="${c === (s.tracer || TRACER_COLORS[0])}"></button>`).join('')}</div><button class="chip ${s.tracerStats ? 'on' : ''}" id="st" aria-pressed="${!!s.tracerStats}">Stats</button></div>` : ''}
      <div class="row"><input type="range" id="fr" aria-label="Video frame" min="0" max="${(T.frames?.length || 1) - 1}" value="${T.idx}" class="grow"><span class="mut small" id="frn" style="min-width:76px;text-align:right;white-space:nowrap"></span></div>
      ${T.landMode ? `<p class="small" style="margin:8px 0">Tap where it landed. Out of sight? Tap far down your target line. <span class="mut">(Showing the first frame so you can see the range; slide to follow the flight.)</span></p><p class="small" id="landmsg" role="alert" style="margin:0 0 8px"></p><div class="row">${B('landok', 'Done', 'pri grow', !T.land)}${B('landno', 'Cancel')}</div>`
      : `<p class="mut small" style="margin:6px 0 8px">Tracer off? Slide to a frame after impact and tap the ball to correct it.</p>
      <div class="row tools">${B('cands', T.showC ? 'Hide detections' : 'Show detections', 'sm')}${B('clr', 'Clear points', 'sm')}${B('new', T.src === 'live' && T.cap ? 'Next shot' : 'Done', 'sm')}</div>`}`;
  el.innerHTML = h;
  const on1 = (id, fn) => { const b = $('#' + id, el); if (b) b.onclick = fn; };
  on1('cam', startCam); on1('imp', () => $('#tfile', view()).click()); on1('arm', arm); on1('stop', stopCam);
  on1('re', () => { T.ball = T.target = null; set('mark'); }); on1('dis', () => { T.cap.disarm(); set('mark', ''); });
  on1('an', startAnalyze); on1('use', extract);
  on1('landok', endLand); on1('landno', () => { T.land = T.landBefore ?? null; endLand(); });
  on1('cands', () => { T.showC = !T.showC; controls(); draw(); });
  on1('clr', () => { stopPlay(); T.edit = true; T.path = null; T.obs = []; T.res = null; T.fit = null; $('#tres', view()).innerHTML = ''; draw(); }); on1('new', again);
  const ff = $('#ffps', el); if (ff) { ff.onchange = () => { s.fileFps = +ff.value; persist(); }; $('#fslow', el).onchange = (e) => { s.slowmo = +e.target.value; persist(); }; }
  const fr = $('#fr', el); if (fr) { const lab = () => ($('#frn', el).textContent = `frame ${T.idx + 1}${T.det && T.idx === T.det.impact ? ' ⚡' : ''}`); fr.oninput = () => { stopPlay(); T.edit = true; T.idx = +fr.value; if (T.det && T.fit) T.tau = Math.max(0.001, T.frames[T.idx].t - tImpact()); lab(); draw(); }; lab(); }
  on1('st', () => { s.tracerStats = !s.tracerStats; persist(); controls(); draw(); });
  $$('[data-col]', el).forEach((b) => (b.onclick = () => { s.tracer = b.dataset.col; persist(); controls(); draw(); }));
  replayBar();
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

// ---- replay bar + share ------------------------------------------------------
// The tracer itself is drawn by draw()/replay() above; this bar plays it and shares it. Sharing prepares
// the file first and opens the share sheet from a fresh tap, so the browser treats it as a user gesture.
function stopReplay() { const was = !!T.play; stopPlay(); if (was) { draw(); replayBar(); } }
const canReplay = () => T.step === 'review' && T.res && T.cam && T.path && T.frames?.length && T.det && !T.landMode;
function replayBar() {
  const el = $('#tx', view()); if (!el) return;
  el.hidden = !canReplay();
  if (el.hidden) return (el.innerHTML = '');
  const rec = typeof MediaRecorder !== 'undefined' && !!$('#ov', view()).captureStream;
  el.innerHTML = `<button class="btn pri" id="rplay">${T.play ? '■ Stop' : '▶ Replay'}</button><button class="btn" id="rshare">Share image</button>${rec ? '<button class="btn" id="rrec">Save video</button>' : ''}`;
  $('#rplay', el).onclick = () => (T.play ? stopReplay() : startReplay());
  $('#rshare', el).onclick = shareImage;
  const r = $('#rrec', el); if (r) r.onclick = shareVideo;
}
function startReplay() {
  if (!canReplay()) return Promise.resolve();
  $('.big', view()).textContent = '';
  const p = replay(); replayBar();
  p.then(() => replayBar());
  return p;
}
async function shareImage() {
  if (!canReplay()) return;
  stopPlay(); T.edit = false; T.tau = Infinity; T.statsA = 1; draw(); // the finished tracer and stats
  const blob = await canvasBlob($('#ov', view()));
  if (!blob) return toast('Could not create the image');
  shareSheet(prepareShare(blob, `caddie-cam-${Date.now()}.png`), 'image');
}
async function shareVideo() {
  if (!canReplay() || T.play) return;
  toast('Recording replay…', 4000);
  const blob = await recordCanvas($('#ov', view()), () => startReplay());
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
Object.assign(window.__caddie, { set, replay: startReplay, leaveTrack });
