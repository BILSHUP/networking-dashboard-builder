// Persistent app state (localStorage). Everything stays on the device.
const KEY = 'golf.caddie.v1';

export const DEFAULT_CLUBS = [
  ['Driver', 'driver', 10.5], ['3 Wood', 'wood', 15], ['5 Wood', 'wood', 18], ['4 Hybrid', 'hybrid', 22],
  ['5 Iron', 'iron', 25], ['6 Iron', 'iron', 28], ['7 Iron', 'iron', 32], ['8 Iron', 'iron', 36], ['9 Iron', 'iron', 41],
  ['PW', 'wedge', 45], ['GW', 'wedge', 50], ['SW', 'wedge', 56], ['LW', 'wedge', 60],
].map(([name, type, loft], i) => ({ id: 'c' + i, name, type, loft, enabled: true }));

// Ball-speed factor relative to tour average (1.0). Gives 7-iron totals of roughly 105 / 138 / 155 / 177 yd.
export const SKILL = { beginner: 0.68, average: 0.82, good: 0.9, elite: 1.0 };

export function defaults() {
  return {
    v: 1,
    settings: {
      units: 'yd', hand: 'R', skill: 'average', view: 'dtl',
      camDist: 3, camHeight: 1.0, eqFocal: 26, focalPx: null, teeHeight: 0,
      procLong: 960, fileFps: 60, slowmo: 1, useGps: true,
      theme: 'dark', cues: 'both', autoRearm: false,
    },
    clubs: DEFAULT_CLUBS.map((c) => ({ ...c })),
    shots: [], rounds: [], activeRoundId: null, lastClubId: 'c6',
  };
}

export function load() {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return defaults();
    const s = JSON.parse(raw), d = defaults();
    return { ...d, ...s, settings: { ...d.settings, ...(s.settings || {}) } };
  } catch { return defaults(); }
}

let timer = null;
export function save(state) {
  clearTimeout(timer);
  timer = setTimeout(() => {
    try { localStorage.setItem(KEY, JSON.stringify(state)); } catch (e) { console.warn('save failed', e); }
  }, 150);
}
export function saveNow(state) { clearTimeout(timer); localStorage.setItem(KEY, JSON.stringify(state)); }
export const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
