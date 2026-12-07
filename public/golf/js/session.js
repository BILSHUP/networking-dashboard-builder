// Range session maths (pure — no DOM, no app state; node-tested).
// A "range session" is every shot that is not part of a round, logged since the session started.
import { result } from './learn.js';

export const SESSION_IDLE_MS = 3 * 3600e3; // a gap this long with no range shots starts a new session

const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : null);
const sd = (a) => { if (a.length < 2) return 0; const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };
const BAD = new Set(['top', 'fat', 'shank']);

/**
 * When the current range session started. Keeps a stored start unless the player has been idle for
 * longer than SESSION_IDLE_MS (since the start or their last range shot), in which case a new session
 * starts now. With nothing stored, the session picks up the latest run of range shots (no idle gap) if
 * it is still going, so the card isn't empty the first time it is shown.
 */
export function sessionStart(stored, shots, now = Date.now()) {
  const range = shots.filter((s) => s.roundId == null && s.ts <= now).map((s) => s.ts).sort((a, b) => a - b);
  if (stored) {
    let last = stored; // a loop, not Math.max(...range): spreading a long history can overflow the stack
    for (const t of range) if (t > last) last = t;
    return now - last > SESSION_IDLE_MS ? now : stored;
  }
  if (!range.length || now - range[range.length - 1] > SESSION_IDLE_MS) return now;
  let i = range.length - 1;
  while (i > 0 && range[i] - range[i - 1] <= SESSION_IDLE_MS) i--;
  return range[i];
}

/** Shots that belong to the range session that started at `since`. */
export const rangeShots = (shots, since) => shots.filter((s) => s.roundId == null && s.ts >= since).sort((a, b) => a.ts - b.ts);

/**
 * Per-club averages for a range session.
 * Returns { n, clubs: [{ clubId, name, n, carry, total, ballSpeed, launch, offline, offlineSd }], st }
 * where every average is null when no shot had that number (metres / m/s / degrees). Each row's st
 * (and the overall st) is shaped like learn.clubStats() ({ n, mean, sd, latMean, latSd, points }) so the Bag
 * dispersion plot can draw it.
 */
export function sessionSummary(shots, { since = 0, clubs = [] } = {}) {
  const list = rangeShots(shots, since);
  const order = clubs.map((c) => c.id), byId = new Map();
  for (const s of list) {
    if (!byId.has(s.clubId)) byId.set(s.clubId, []);
    byId.get(s.clubId).push(s);
  }
  const rows = [...byId.entries()].map(([clubId, ss]) => {
    const res = ss.map(result).filter(Boolean);
    const carry = ss.map((s) => s.predicted?.carry).filter(Number.isFinite);
    const speed = ss.map((s) => s.launch?.ballSpeed).filter(Number.isFinite);
    const vla = ss.map((s) => s.launch?.vla).filter(Number.isFinite);
    const lat = res.map((r) => r.lateral).filter(Number.isFinite);
    return {
      clubId, name: clubs.find((c) => c.id === clubId)?.name ?? '?', n: ss.length,
      carry: mean(carry), total: mean(res.map((r) => r.total)), ballSpeed: mean(speed), launch: mean(vla),
      offline: mean(lat), offlineSd: sd(lat),
    };
  }).sort((a, b) => ((order.indexOf(a.clubId) + 1 || 1e9) - (order.indexOf(b.clubId) + 1 || 1e9)));
  const points = list.map((s) => ({ s, r: result(s) })).filter((x) => x.r)
    .map(({ s, r }) => ({ total: r.total, lateral: r.lateral, known: r.known, bad: BAD.has(s.contact), clubId: s.clubId, ts: s.ts }));
  for (const r of rows) r.st = dispersion(points.filter((p) => p.clubId === r.clubId));
  return { n: list.length, clubs: rows, st: dispersion(points) };
}

/** Spread of a set of landing points, in the shape learn.clubStats() returns (mishits excluded from the stats). */
export function dispersion(points) {
  const good = points.filter((p) => !p.bad), tot = good.map((p) => p.total), lt = good.map((p) => p.lateral);
  return { n: good.length, mean: mean(tot) ?? 0, sd: sd(tot), latMean: mean(lt) ?? 0, latSd: sd(lt), points };
}

/**
 * "Nice" axis ticks (multiples of 1, 2 or 5 × 10^k) inside [lo, hi], aiming for about `count` intervals.
 * Used for the dispersion plot's distance and left/right axes.
 */
export function niceTicks(lo, hi, count = 4) {
  if (!isFinite(lo) || !isFinite(hi)) return [];
  if (hi < lo) [lo, hi] = [hi, lo];
  if (hi === lo) return [lo];
  const span = hi - lo, raw = span / Math.max(1, count), mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 5, 10].map((m) => m * mag).reduce((b, s) => (Math.abs(Math.log(s / raw)) < Math.abs(Math.log(b / raw)) ? s : b));
  const out = [];
  for (let k = Math.ceil(lo / step - 1e-9); k * step <= hi + step * 1e-9; k++) out.push(+(k * step).toFixed(10));
  return out;
}
