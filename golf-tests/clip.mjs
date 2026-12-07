#!/usr/bin/env node
// Run the Caddie Cam ball detector on a real video clip, outside the browser.
// Needs ffmpeg + ffprobe on PATH. See golf-tests/clips/README.md for the full workflow.
//
//   One clip:   node golf-tests/clip.mjs my-swing.mov --ball 812,1530 [--target 840,600] [--view dtl|faceon]
//                    [--hand R|L] [--slowmo 8] [--ballR px] [--start 1.2] [--dur 2.5] [--proc 960] [--out golf-tests/out]
//   Find coords: node golf-tests/clip.mjs my-swing.mov --grid [--start 1.2]   (writes a frame with a pixel grid)
//   Regression: node golf-tests/clip.mjs              (runs every golf-tests/clips/*.json whose video exists)
//               node golf-tests/clip.mjs --save        (same, and records today's result as the expected one)
//
// --ball/--target are in the VIDEO's own pixels (read them off the --grid image). Results are written to
// --out: <name>.json (track + launch fit), <name>-track.png (rest frame with the track drawn on), and
// <name>-track.mp4 (every analysed frame with detections boxed and the track so far).
import { spawnSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { detectShot } from '../public/golf/js/detect.js';
import { makeCamera, fitLaunch, focalPx } from '../public/golf/js/fit.js';
import { typicalLaunch } from '../public/golf/js/physics.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const CLIPS = path.join(HERE, 'clips');

function args(argv) {
  const o = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) { const k = a.slice(2), v = argv[i + 1]; if (v == null || v.startsWith('--')) o[k] = true; else { o[k] = v; i++; } } else o._.push(a);
  }
  return o;
}
const pair = (s) => (s ? String(s).split(',').map(Number) : null);

function need(bin) {
  const r = spawnSync(bin, ['-version'], { encoding: 'utf8' });
  if (r.error) { console.error(`${bin} not found. Install ffmpeg (https://ffmpeg.org/download.html) and make sure ${bin} is on PATH.`); process.exit(2); }
}

export function probe(file) {
  const r = spawnSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height,r_frame_rate,avg_frame_rate,duration:stream_tags=rotate:stream_side_data=rotation', '-of', 'json', file], { encoding: 'utf8' });
  if (r.status) throw new Error('ffprobe failed: ' + r.stderr);
  const s = JSON.parse(r.stdout).streams[0];
  const rate = (x) => { const [a, b] = String(x || '0/1').split('/').map(Number); return b ? a / b : a; };
  let rot = Number(s.tags?.rotate || s.side_data_list?.find((d) => d.rotation != null)?.rotation || 0);
  rot = ((rot % 360) + 360) % 360;
  // ffmpeg auto-rotates on decode, so a portrait phone clip comes out portrait
  const [w, h] = rot === 90 || rot === 270 ? [s.height, s.width] : [s.width, s.height];
  return { w, h, fps: rate(s.r_frame_rate) || rate(s.avg_frame_rate), duration: Number(s.duration) || null };
}

function procSize(vw, vh, long = 960) { const s = Math.min(1, long / Math.max(vw, vh)); return { W: Math.round((vw * s) / 2) * 2, H: Math.round((vh * s) / 2) * 2 }; }

/** Decode to greyscale frames at processing size, with each frame's real presentation time. */
export function readFrames(file, { start = 0, dur = 3, proc = 960, slowmo = 1, info }) {
  const { W, H } = procSize(info.w, info.h, proc);
  const r = spawnSync('ffmpeg', ['-v', 'info', '-nostats', '-ss', String(start), '-t', String(dur), '-i', file,
    '-vf', `scale=${W}:${H}:flags=area,showinfo,format=gray`, '-fps_mode', 'passthrough', '-f', 'rawvideo', '-'],
  { maxBuffer: 2 ** 31, encoding: 'buffer' });
  if (r.status) throw new Error('ffmpeg failed: ' + r.stderr.toString().slice(-800));
  const pts = [...r.stderr.toString().matchAll(/pts_time:\s*([-\d.]+)/g)].map((m) => Number(m[1]));
  const n = Math.floor(r.stdout.length / (W * H)), frames = [];
  for (let i = 0; i < n; i++) {
    const t = pts[i] != null ? pts[i] : i / info.fps;
    frames.push({ t: t / slowmo, g: new Uint8Array(r.stdout.buffer, r.stdout.byteOffset + i * W * H, W * H).slice() });
  }
  return { frames, W, H };
}

// ---- drawing (RGB buffers -> PNG/MP4 via ffmpeg) ----------------------------------------------------
function rgbFrom(g) { const o = Buffer.alloc(g.length * 3); for (let i = 0; i < g.length; i++) o[i * 3] = o[i * 3 + 1] = o[i * 3 + 2] = g[i]; return o; }
function dot(img, W, H, x, y, r, c) { for (let j = -r; j <= r; j++) for (let i = -r; i <= r; i++) { if (i * i + j * j > r * r) continue; const X = Math.round(x + i), Y = Math.round(y + j); if (X < 0 || Y < 0 || X >= W || Y >= H) continue; const k = (Y * W + X) * 3; img[k] = c[0]; img[k + 1] = c[1]; img[k + 2] = c[2]; } }
function ring(img, W, H, x, y, r, c) { for (let a = 0; a < 64; a++) { const X = Math.round(x + r * Math.cos(a / 10.2)), Y = Math.round(y + r * Math.sin(a / 10.2)); if (X >= 0 && Y >= 0 && X < W && Y < H) { const k = (Y * W + X) * 3; img[k] = c[0]; img[k + 1] = c[1]; img[k + 2] = c[2]; } } }
function box(img, W, H, b, c) {
  const x0 = Math.round(b.x - b.w / 2 - 2), x1 = Math.round(b.x + b.w / 2 + 2), y0 = Math.round(b.y - b.h / 2 - 2), y1 = Math.round(b.y + b.h / 2 + 2);
  const put = (X, Y) => { if (X >= 0 && Y >= 0 && X < W && Y < H) { const k = (Y * W + X) * 3; img[k] = c[0]; img[k + 1] = c[1]; img[k + 2] = c[2]; } };
  for (let x = x0; x <= x1; x++) { put(x, y0); put(x, y1); } for (let y = y0; y <= y1; y++) { put(x0, y); put(x1, y); }
}
function writePng(file, img, W, H) { spawnSync('ffmpeg', ['-v', 'error', '-y', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-s', `${W}x${H}`, '-i', '-', '-frames:v', '1', file], { input: img }); }
function writeGrid(file, g, W, H, scale) {
  const img = rgbFrom(g);
  const step = 50;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const vx = Math.round(x / scale), vy = Math.round(y / scale);
    if (vx % (step * 2) === 0 || vy % (step * 2) === 0) { const k = (y * W + x) * 3; img[k] = 255; img[k + 1] = vx % 500 === 0 || vy % 500 === 0 ? 60 : 200; img[k + 2] = 0; }
  }
  writePng(file, img, W, H);
}
async function writeMp4(file, frames, W, H, det, ball) {
  const p = spawn('ffmpeg', ['-v', 'error', '-y', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-s', `${W}x${H}`, '-r', '15', '-i', '-', '-pix_fmt', 'yuv420p', '-vf', 'pad=ceil(iw/2)*2:ceil(ih/2)*2', file]);
  for (let i = 0; i < frames.length; i++) {
    const img = rgbFrom(frames[i].g);
    ring(img, W, H, ball[0], ball[1], 9, [98, 224, 122]);
    const k = det.candFrames ? det.candFrames.indexOf(i) : -1;
    if (k >= 0) for (const b of det.cands[k]) box(img, W, H, b, [90, 170, 255]);
    for (const o of det.obs) if (o.frame <= i) dot(img, W, H, o.x ?? o.u, o.y ?? o.v, o.frame === i ? 4 : 2, o.frame === i ? [255, 255, 255] : [255, 90, 77]);
    if (i === det.impact) for (let y = 0; y < 6; y++) for (let x = 0; x < W; x++) { const q = (y * W + x) * 3; img[q] = 255; img[q + 1] = 194; img[q + 2] = 77; }
    if (!p.stdin.write(img)) await new Promise((r) => p.stdin.once('drain', r));
  }
  p.stdin.end();
  await new Promise((r) => p.on('close', r));
}

// ---- one clip --------------------------------------------------------------------------------------
export async function runClip(spec, { out, quiet, video = true } = {}) {
  const info = probe(spec.file);
  const slowmo = Number(spec.slowmo || 1), proc = Number(spec.proc || 960);
  const { frames, W, H } = readFrames(spec.file, { start: Number(spec.start || 0), dur: Number(spec.dur || 3), proc, slowmo, info });
  const sc = W / info.w, ball = spec.ball.map((v) => v * sc), target = spec.target ? spec.target.map((v) => v * sc) : null;
  const view = spec.view || 'dtl', hand = spec.hand || 'R';
  const camDist = Number(spec.camDist ?? 3), camHeight = Number(spec.camHeight ?? 1), f = focalPx(Number(spec.eqFocal ?? 26), Math.max(W, H));
  const ballR = spec.ballR ? Number(spec.ballR) * sc : Math.max(2, (f * 0.0213) / Math.hypot(camDist, camHeight));
  const t0 = Date.now();
  const det = detectShot(frames, W, H, ball, { view, hand, ballR });
  const ms = Date.now() - t0;
  const res = { name: spec.name, frames: frames.length, size: [W, H], fps: info.fps, ms, error: det.error || null };
  if (!det.error) {
    Object.assign(res, { impact: det.impact, quality: det.quality, track: det.obs.map((o) => [o.frame, +o.u.toFixed(1), +o.v.toFixed(1), +o.t.toFixed(4), +(o.x ?? o.u).toFixed(1), +(o.y ?? o.v).toFixed(1)]) });
    if (det.obs.length >= 3) {
      const cam = makeCamera({ view, hand, f, W, H, dist: camDist, height: camHeight, ball, target });
      const club = spec.club || { type: 'iron', loft: 32 };
      const fit = fitLaunch(det.obs, cam, typicalLaunch(club, 0.74), { view, frameGap: det.frameGap });
      const L = fit.launch;
      res.launch = { ballSpeedMph: +(L.ballSpeed / 0.44704).toFixed(1), vla: +L.vla.toFixed(1), hla: +(L.hla ?? 0).toFixed(1), spin: Math.round(L.spin || 0) };
    }
  }
  if (out) {
    fs.mkdirSync(out, { recursive: true });
    fs.writeFileSync(path.join(out, spec.name + '.json'), JSON.stringify(res, null, 1));
    if (!det.error) {
      const still = frames[Math.max(0, frames.findIndex((_, i) => i === det.impact) - 1)];
      const img = rgbFrom(still.g);
      ring(img, W, H, ball[0], ball[1], 9, [98, 224, 122]);
      det.obs.forEach((o, i) => dot(img, W, H, o.u, o.v, 3, i === 0 ? [255, 255, 255] : [255, 90, 77]));
      writePng(path.join(out, spec.name + '-track.png'), img, W, H);
      if (video) await writeMp4(path.join(out, spec.name + '-track.mp4'), frames, W, H, det, ball);
    }
  }
  if (!quiet) {
    console.log(`${spec.name}: ${frames.length} frames ${W}x${H} @ ${info.fps.toFixed(1)} fps (slow-mo ${slowmo}×), detector ${ms} ms`);
    if (det.error) console.log(`  ✗ ${det.error}`);
    else {
      console.log(`  impact at frame ${det.impact}, ${det.obs.length} ball points${det.quality.shaky ? ', camera shake compensated' : ''}${det.quality.dropped ? `, ${det.quality.dropped} repeated frames dropped` : ''}`);
      if (res.launch) console.log(`  launch: ${res.launch.ballSpeedMph} mph, ${res.launch.vla}° up, ${res.launch.hla}° ${res.launch.hla >= 0 ? 'right' : 'left'}`);
    }
  }
  return res;
}

/** Compare a run with the clip's expectations. Returns a list of problems (empty = pass). */
export function check(res, ex = {}) {
  const bad = [];
  if (res.error) return [`detector error: ${res.error}`];
  if (ex.impact != null && Math.abs(res.impact - ex.impact) > (ex.impactTol ?? 1)) bad.push(`impact ${res.impact}, expected ${ex.impact}`);
  if (ex.minPoints != null && res.track.length < ex.minPoints) bad.push(`${res.track.length} points, expected at least ${ex.minPoints}`);
  if (ex.track) {
    const tol = ex.tolPx ?? 4, got = new Map(res.track.map((p) => [p[0], p]));
    let hit = 0;
    // expected positions are where the ball is in that frame's own picture (what you see when checking by
    // eye), so compare with the image coordinates (track[4..5]; same as u,v when the camera is still)
    for (const [fr, u, v] of ex.track) { const p = got.get(fr); if (p && Math.hypot((p[4] ?? p[1]) - u, (p[5] ?? p[2]) - v) <= tol) hit++; }
    const need = Math.ceil((ex.minMatch ?? 0.8) * ex.track.length);
    if (hit < need) bad.push(`${hit}/${ex.track.length} expected ball positions matched within ${tol}px (need ${need})`);
  }
  for (const k of ['vla', 'hla', 'ballSpeedMph']) {
    if (ex[k] == null) continue;
    const tol = ex[k + 'Tol'] ?? (k === 'ballSpeedMph' ? 8 : 2.5);
    if (!res.launch || Math.abs(res.launch[k] - ex[k]) > tol) bad.push(`${k} ${res.launch?.[k]}, expected ${ex[k]} ±${tol}`);
  }
  return bad;
}

async function main() {
  const a = args(process.argv.slice(2));
  need('ffmpeg'); need('ffprobe');
  const out = a.out || path.join(HERE, 'out');
  if (a._.length) {
    const file = a._[0], name = a.name || path.basename(file).replace(/\.[^.]+$/, '');
    if (a.grid) {
      const info = probe(file);
      const { frames, W, H } = readFrames(file, { start: Number(a.start || 0), dur: 0.2, proc: Math.max(info.w, info.h), info });
      fs.mkdirSync(out, { recursive: true });
      const f = path.join(out, name + '-grid.png');
      writeGrid(f, frames[0].g, W, H, W / info.w);
      console.log(`Wrote ${f} (${info.w}x${info.h}). Yellow lines every 100 px, orange every 500 px — read the ball's x,y off it.`);
      return;
    }
    if (!a.ball) { console.error('Give the ball position: --ball x,y (video pixels). Use --grid to find it.'); process.exit(2); }
    const spec = { name, file, ball: pair(a.ball), target: pair(a.target), view: a.view, hand: a.hand, slowmo: a.slowmo, start: a.start, dur: a.dur, proc: a.proc, camDist: a.camDist, camHeight: a.camHeight, eqFocal: a.eqFocal, ballR: a.ballR };
    const res = await runClip(spec, { out, video: !a['no-video'] });
    console.log(`  → ${path.join(out, name)}-track.png / .mp4 / .json`);
    if (a.save) {
      fs.mkdirSync(CLIPS, { recursive: true });
      const rel = path.relative(CLIPS, path.resolve(file)).split(path.sep).join('/');
      const sj = { ...spec, file: rel, expect: expectFrom(res) };
      for (const k of Object.keys(sj)) if (sj[k] == null) delete sj[k]; else if (typeof sj[k] === 'string' && k !== 'file' && k !== 'name' && !isNaN(+sj[k])) sj[k] = +sj[k];
      fs.writeFileSync(path.join(CLIPS, name + '.json'), JSON.stringify(sj, null, 1));
      console.log(`  saved golf-tests/clips/${name}.json — check the .mp4 first, then commit it as a regression case`);
    }
    return;
  }
  // regression over golf-tests/clips/*.json
  const specs = fs.existsSync(CLIPS) ? fs.readdirSync(CLIPS).filter((f) => f.endsWith('.json')) : [];
  if (!specs.length) { console.log('No clips yet. See golf-tests/clips/README.md.'); return; }
  let fail = 0, ran = 0;
  for (const f of specs) {
    const spec = JSON.parse(fs.readFileSync(path.join(CLIPS, f), 'utf8'));
    spec.name = spec.name || f.replace(/\.json$/, '');
    spec.file = path.resolve(CLIPS, spec.file);
    if (!fs.existsSync(spec.file)) { console.log(`- ${spec.name}: video not found (${spec.file}), skipped`); continue; }
    const res = await runClip(spec, { out, quiet: true, video: !!a.video });
    ran++;
    if (a.save) {
      const raw = JSON.parse(fs.readFileSync(path.join(CLIPS, f), 'utf8'));
      raw.expect = { ...expectFrom(res), ...(raw.expect?.vla != null ? { vla: raw.expect.vla } : {}), ...(raw.expect?.hla != null ? { hla: raw.expect.hla } : {}), ...(raw.expect?.ballSpeedMph != null ? { ballSpeedMph: raw.expect.ballSpeedMph } : {}) };
      fs.writeFileSync(path.join(CLIPS, f), JSON.stringify(raw, null, 1));
    }
    const bad = check(res, spec.expect);
    const known = spec.knownFail && bad.length;
    console.log(`${known ? '~' : bad.length ? '✗' : '✓'} ${spec.name}: impact ${res.impact ?? '-'}, ${res.track?.length ?? 0} pts${res.launch ? `, ${res.launch.ballSpeedMph} mph ${res.launch.vla}°/${res.launch.hla}°` : ''} (${res.ms} ms)`);
    for (const b of bad) console.log('    ' + b);
    if (known) console.log('    (known failure, not counted — see the note in its .json)');
    else if (bad.length) fail++;
    else if (spec.knownFail) console.log('    now passes — remove "knownFail" from its .json');
  }
  console.log(`${ran - fail}/${ran} clips pass`);
  if (fail) process.exitCode = 1;
}
function expectFrom(res) {
  if (res.error) return {};
  return { impact: res.impact, minPoints: Math.max(3, Math.floor(res.track.length * 0.8)), track: res.track.map((p) => [p[0], p[4] ?? p[1], p[5] ?? p[2]]) };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main().catch((e) => { console.error(e.message || e); process.exit(1); });
