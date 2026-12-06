// Writes synthetic-but-messy sample videos (H.264, so with real compression artefacts) into golf-tests/clips/,
// so the clip harness has something to chew on before you have your own footage.
// Run: node golf-tests/make-sample-clips.mjs   then   node golf-tests/clip.mjs
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeCamera, focalPx } from '../public/golf/js/fit.js';
import { renderReal } from './synth.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const W = 960, H = 540, f = focalPx(26, W);
const SAMPLES = [
  { name: 'sample-dtl-60fps-handheld', view: 'dtl', ball: [470, 430], target: [485, 210], fps: 60, o: { noise: 3, shake: 0.7, gainDrift: -0.06, shutter: 0.5 } },
  { name: 'sample-faceon-240fps-slowmo', view: 'faceon', ball: [200, 470], fps: 240, o: { noise: 3, shutter: 0.3, ballR: 2.2, pre: 20, post: 70 } },
];

async function encode(file, frames, fps) {
  const p = spawn('ffmpeg', ['-v', 'error', '-y', '-f', 'rawvideo', '-pix_fmt', 'gray', '-s', `${W}x${H}`, '-r', String(fps), '-i', '-', '-c:v', 'libx264', '-crf', '20', '-pix_fmt', 'yuv420p', file]);
  for (const fr of frames) if (!p.stdin.write(Buffer.from(fr.g.buffer, fr.g.byteOffset, fr.g.length))) await new Promise((r) => p.stdin.once('drain', r));
  p.stdin.end();
  return new Promise((res, rej) => p.on('close', (c) => (c ? rej(new Error('ffmpeg exit ' + c)) : res())));
}

for (const s of SAMPLES) {
  const cam = s.view === 'dtl' ? makeCamera({ view: 'dtl', hand: 'R', f, W, H, dist: 3, height: 1, ball: s.ball, target: s.target }) : makeCamera({ view: 'faceon', hand: 'R', f, W, H, dist: 5, height: 0.9, ball: s.ball });
  const clip = renderReal(cam, { ballSpeed: 50, vla: 19, hla: s.view === 'dtl' ? 3 : 0, spin: 5500, spinAxis: 0 }, { ball: s.ball, fps: s.fps, ...s.o });
  const file = path.join(HERE, 'clips', s.name + '.mp4');
  await encode(file, clip.frames, s.fps);
  console.log('wrote', path.relative(process.cwd(), file), `(truth: 50 m/s = 112 mph, 19° up, ${s.view === 'dtl' ? '3° right' : 'direction not visible face-on'})`);
}
