// Haptic + audio cues for the capture flow (armed, shot captured, analysis done).
// Both are best-effort: vibrate is missing on iOS, and audio needs a user gesture to unlock.
export const CUES = {
  armed: { vib: 35, tones: [[880, 0.09]] },
  captured: { vib: [40, 50, 40], tones: [[660, 0.07], [990, 0.09]] },
  done: { vib: 70, tones: [[523, 0.08], [784, 0.08], [1047, 0.14]] },
  error: { vib: [90, 60, 90], tones: [[300, 0.18]] },
};

let ac = null;
function audio() {
  if (ac) return ac;
  const A = typeof window !== 'undefined' && (window.AudioContext || window.webkitAudioContext);
  if (!A) return null;
  try { ac = new A(); } catch { ac = null; }
  return ac;
}
// Unlock on the first tap so later cues (fired from camera callbacks, not gestures) can play -- but only
// once sound is wanted: with cues off (or vibration only) no AudioContext is ever created.
let soundWanted = () => false;
/** Tell the cue module whether sound cues are on (a function, read at each tap). */
export function setSoundWanted(fn) { soundWanted = typeof fn === 'function' ? fn : () => !!fn; }
if (typeof window !== 'undefined') {
  const unlock = () => {
    if (!soundWanted()) return; // keep listening: the player may turn sound on later
    const a = audio(); a?.resume?.(); window.removeEventListener('pointerdown', unlock, true);
  };
  window.addEventListener('pointerdown', unlock, true);
}

export function beep(tones) {
  const a = audio(); if (!a) return;
  try {
    if (a.state === 'suspended') a.resume();
    let t = a.currentTime + 0.01;
    for (const [f, d] of tones) {
      const o = a.createOscillator(), g = a.createGain();
      o.type = 'sine'; o.frequency.value = f;
      g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.25, t + 0.01); g.gain.exponentialRampToValueAtTime(0.0001, t + d);
      o.connect(g).connect(a.destination); o.start(t); o.stop(t + d + 0.02);
      t += d + 0.03;
    }
  } catch { /* audio is optional */ }
}

/** Fire a cue by name. opts.sound / opts.haptic default to on. */
export function cue(kind, { sound = true, haptic = true } = {}) {
  const c = CUES[kind]; if (!c) return;
  if (haptic) try { navigator.vibrate?.(c.vib); } catch { /* not supported */ }
  if (sound) beep(c.tones);
}
