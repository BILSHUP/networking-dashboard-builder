// In-app calibration: the golfer marks where a tracked shot really landed (a tap on the video for
// direction, plus the carry / total they saw or read off a launch monitor). Each marked shot becomes
// (1) a confirmed landing that trains the camera corrections in learn.js and (2) a labelled test case
// that can be exported and replayed against the tracker offline (golf-tests/score-labelled.mjs).
import { DEG } from './physics.js';

export const LABEL_FORMAT = 'caddie-cam-labelled';
export const LABEL_VERSION = 1;
export const HOW = ['eye', 'rangefinder', 'monitor'];
export const HOW_LABEL = { eye: 'My eyes', rangefinder: 'Rangefinder / GPS', monitor: 'Launch monitor / Toptracer' };
const THUMB_KEEP = 40;

/**
 * Where a tapped pixel lands on the ground, given how far down the target line the ball came down.
 * A camera a metre off the ground cannot resolve distance at 150 m (a pixel is tens of metres), but the
 * horizontal direction of the tap is sharp, so distance comes from the golfer and direction from the tap.
 * Returns { along, right, angle } in metres / degrees (+ right of the target line), or null.
 */
export function landingFromTap(cam, u, v, along) {
  if (!cam?.ray || !(along > 0)) return null;
  const d = cam.ray(u, v), h = Math.hypot(d[0], d[1]);
  if (h < 1e-6 || d[0] / h < 0.05) return null; // pointing sideways or back toward the golfer
  const s = (along - cam.C[0]) / d[0];
  if (!(s > 0)) return null;
  const right = -(cam.C[1] + s * d[1]);
  return { along, right, angle: Math.atan2(right, along) / DEG };
}

/** Pixel of a ground point (along / right of the target line, metres); null if behind the camera. */
export function landingPixel(cam, along, right) {
  return cam?.project ? cam.project([along, -right, 0]) : null;
}

const num = (x) => (typeof x === 'number' && isFinite(x) && x > 0 ? x : null);

/**
 * Build the confirmed-landing record for a camera shot.
 * o = { carry, total, offline (metres, + right; null when not given — wins over the tap), tapAt(along) -> {angle} | null,
 *       raw: { carry, total } uncorrected camera estimate, how: 'eye'|'rangefinder'|'monitor' }
 * Returns null when the golfer gave nothing.
 */
export function makeLabel(o) {
  const carry = num(o.carry), total = num(o.total), raw = o.raw || {};
  const off = typeof o.offline === 'number' && isFinite(o.offline) ? o.offline : null;
  const distKnown = carry != null || total != null;
  const rawCarry = Math.max(1, raw.carry || raw.total || 1), rawTotal = Math.max(1, raw.total || rawCarry);
  const T = total ?? (carry != null ? carry * (rawTotal / rawCarry) : rawTotal);
  // the tap marks where the ball came down, so measure its direction at the carry distance
  // a typed offline (e.g. read off a Toptracer screen) beats a tap on a far-away spot
  const tap = off == null && o.tapAt ? o.tapAt(carry ?? (total != null ? total * (rawCarry / rawTotal) : rawCarry)) : null;
  const dirKnown = !!tap || off != null;
  if (!distKnown && !dirKnown) return null;
  const lateral = tap ? T * Math.tan(tap.angle * DEG) : off ?? 0;
  return {
    total: T, lateral, carry, src: 'calib', at: Date.now(), how: HOW.includes(o.how) ? o.how : 'eye',
    distKnown, dirKnown, totalFrom: total != null ? 'typed' : carry != null ? 'carry' : 'estimate',
    ...(tap ? { tapAngle: +tap.angle.toFixed(3) } : {}),
  };
}

/** A calibration label from a launch monitor or rangefinder is better than walking up with GPS. */
/** Is the shot's finishing distance confirmed (not just its direction)? */
export const isConfirmed = (s) => !!s?.actual && s.actual.total != null && s.actual.distKnown !== false;
/** Distance to show for a shot: the confirmed one, else the estimate. */
export const shownTotal = (s) => (isConfirmed(s) ? s.actual.total : s.predicted?.total ?? s.actual?.total);

export const trustedLabel = (a) => !!a && a.src === 'calib' && a.how !== 'eye' && a.distKnown;

/** Shots with a confirmed landing: the labelled set. */
export function labelledShots(state, { roundId = null, cameraOnly = false } = {}) {
  return state.shots.filter((s) => s.actual && s.actual.total != null && !s.actual.excluded
    && (!roundId || s.roundId === roundId) && (!cameraOnly || s.source === 'camera'));
}

const r3 = (x) => (typeof x === 'number' && isFinite(x) ? +x.toFixed(3) : x ?? null);
const pick = (o, keys) => (o ? Object.fromEntries(keys.filter((k) => o[k] !== undefined).map((k) => [k, typeof o[k] === 'number' ? r3(o[k]) : o[k]])) : null);

/** Everything needed to replay a shot offline, in metres / m/s / degrees. */
export function exportJSON(state, { roundId = null, thumbs = true } = {}) {
  const shots = labelledShots(state, { roundId });
  const clubs = Object.fromEntries(state.clubs.map((c) => [c.id, c]));
  const roundIds = new Set(shots.map((s) => s.roundId).filter(Boolean));
  return {
    format: LABEL_FORMAT, version: LABEL_VERSION, exported: new Date().toISOString(), units: 'metric (m, m/s, deg)',
    player: { hand: state.settings.hand, skill: state.settings.skill },
    rounds: state.rounds.filter((r) => roundIds.has(r.id)).map((r) => ({ id: r.id, date: new Date(r.ts).toISOString(), course: r.course?.name || null })),
    shots: shots.map((s) => {
      const c = clubs[s.clubId];
      const calib = s.calib ? { ...s.calib } : null;
      if (calib && !thumbs) delete calib.thumb;
      return {
        id: s.id, date: new Date(s.ts).toISOString(), roundId: s.roundId, hole: s.hole, source: s.source,
        club: c ? { name: c.name, type: c.type, loft: c.loft } : null,
        shape: s.shape, contact: s.contact, swing: s.swing,
        launch: pick(s.launch, ['ballSpeed', 'vla', 'hla', 'spin', 'spinAxis']), measured: s.measured, fit: s.fit,
        env: s.env, predicted: pick(s.predicted, ['carry', 'total', 'lateral']), raw: pick(s.raw, ['carry', 'total', 'lateral']),
        actual: pick(s.actual, ['carry', 'total', 'lateral', 'src', 'how', 'distKnown', 'dirKnown', 'totalFrom', 'tapAngle']),
        calib,
      };
    }),
  };
}

const CSV_COLS = ['date', 'course', 'hole', 'club', 'source', 'view', 'ball_speed_ms', 'launch_deg', 'start_dir_deg', 'spin_rpm', 'spin_axis_deg',
  'fit_points', 'fit_rms_px', 'raw_carry_m', 'raw_total_m', 'raw_lateral_m', 'pred_carry_m', 'pred_total_m', 'pred_lateral_m',
  'actual_carry_m', 'actual_total_m', 'actual_lateral_m', 'label_from', 'distance_known', 'direction_known'];
const cell = (x) => {
  let s = x == null ? '' : typeof x === 'number' ? String(r3(x)) : String(x);
  if (typeof x === 'string' && /^[=+\-@\t\r]/.test(s)) s = "'" + s; // keep spreadsheets from running names as formulas
  return /[\x22,\n]/.test(s) ? `"${s.replace(/\x22/g, '""')}"` : s; };

/** Spreadsheet-friendly flat table of the same labelled shots. */
export function exportCSV(state, opts = {}) {
  const j = exportJSON(state, { ...opts, thumbs: false });
  const course = Object.fromEntries(j.rounds.map((r) => [r.id, r.course]));
  const rows = j.shots.map((s) => [s.date, course[s.roundId] ?? '', s.hole, s.club?.name, s.source, s.fit?.view ?? s.calib?.view ?? '',
    s.launch?.ballSpeed, s.launch?.vla, s.launch?.hla, s.launch?.spin, s.launch?.spinAxis, s.fit?.n, s.fit?.rms,
    s.raw?.carry, s.raw?.total, s.raw?.lateral, s.predicted?.carry, s.predicted?.total, s.predicted?.lateral,
    s.actual?.carry, s.actual?.total, s.actual?.lateral, s.actual?.how || s.actual?.src, s.actual?.distKnown ?? true, s.actual?.dirKnown ?? true]);
  return [CSV_COLS, ...rows].map((r) => r.map(cell).join(',')).join('\n') + '\n';
}

/** Keep localStorage small: only the newest calibrated shots keep their still image. */
export function pruneThumbs(state, keep = THUMB_KEEP) {
  const withThumb = state.shots.filter((s) => s.calib?.thumb).sort((a, b) => b.ts - a.ts);
  for (const s of withThumb.slice(keep)) delete s.calib.thumb;
}

/** Hand a file to the phone's share sheet where it can take files, else download it. */
export async function download(name, text, type) {
  try {
    const file = new File([text], name, { type });
    if (navigator.canShare?.({ files: [file] })) { await navigator.share({ files: [file], title: name }); return; }
  } catch (e) { if (e?.name === 'AbortError') return; }
  const a = document.createElement('a'), url = URL.createObjectURL(new Blob([text], { type }));
  a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}
export async function downloadLabelled(state, { roundId = null, format = 'json' } = {}) {
  const n = labelledShots(state, { roundId }).length;
  if (!n) return 0;
  const day = new Date().toISOString().slice(0, 10), tag = roundId ? 'round' : 'all';
  if (format === 'csv') await download(`caddie-cam-labelled-${tag}-${day}.csv`, exportCSV(state, { roundId }), 'text/csv');
  else await download(`caddie-cam-labelled-${tag}-${day}.json`, JSON.stringify(exportJSON(state, { roundId }), null, 1), 'application/json');
  return n;
}

/** Plain-language summary of a correction from corrections(): { dist, carry, dir }. */
export function describeCor(cor) {
  const pct = (r, verb) => { const p = Math.round((r - 1) * 100); return Math.abs(p) < 1 ? 'matches what the camera reads' : `${verb} about ${Math.abs(p)}% ${p < 0 ? 'shorter' : 'further'} than the camera reads`; };
  const a = cor.angBias;
  return {
    dist: Math.abs(cor.distRatio - 1) < 0.005 ? 'matches what the camera reads' : pct(cor.distRatio, 'lands'),
    carry: Math.abs(cor.carryRatio - 1) < 0.005 ? 'matches what the camera reads' : pct(cor.carryRatio, 'carries'),
    dir: Math.abs(a) < 0.5 ? 'spot on' : `about ${Math.abs(a).toFixed(1)}° further ${a > 0 ? 'right' : 'left'} than the camera's line`,
  };
}
