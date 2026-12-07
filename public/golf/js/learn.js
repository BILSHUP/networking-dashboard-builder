// The self-improving part: everything here is recomputed from the shot log, so each confirmed
// landing spot immediately sharpens club distances, dispersion, and the camera-model corrections.
import { simulate, typicalLaunch, DEG } from './physics.js';
import { SKILL } from './store.js';

const mean = (a) => a.reduce((s, x) => s + x, 0) / (a.length || 1);
const sd = (a) => { if (a.length < 2) return 0; const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };
const median = (a) => { const b = [...a].sort((x, y) => x - y), n = b.length; return n ? (n % 2 ? b[(n - 1) / 2] : (b[n / 2 - 1] + b[n / 2]) / 2) : 0; };
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
export const stat = { mean, sd, median, clamp };

// Mishits that shouldn't define "how far this club goes".
const BAD_CONTACT = new Set(['top', 'fat', 'shank']);

// Effect of a tagged shot shape / contact on distance and direction, used when there is no camera data.
// lat = offline as a fraction of distance (+ right for a right-hander), d = distance multiplier.
export const SHAPES = {
  straight: { lat: 0, d: 1 }, fade: { lat: 0.04, d: 0.98 }, draw: { lat: -0.04, d: 1.01 },
  slice: { lat: 0.14, d: 0.9 }, hook: { lat: -0.13, d: 0.95 }, push: { lat: 0.08, d: 0.99 }, pull: { lat: -0.08, d: 1 },
};
export const CONTACTS = {
  solid: 1, thin: 0.88, toe: 0.9, heel: 0.9, fat: 0.6, top: 0.25, shank: 0.4, sky: 0.6,
};

/** Best-known result of a shot: the confirmed landing if there is one, else the camera prediction. */
export function result(shot) {
  if (shot.actual && shot.actual.excluded && shot.source !== 'camera') return null; // "estimate is right" on a manual log adds no information
  const a = shot.actual, cam = shot.source === 'camera' && shot.predicted;
  if (a && a.total != null) {
    // an in-app mark may confirm only the distance or only the direction: the rest stays an estimate
    const dOk = a.distKnown !== false, lOk = a.dirKnown !== false;
    if (dOk) return { total: a.total, lateral: lOk ? a.lateral ?? 0 : cam ? shot.predicted.lateral : 0, known: 'actual' };
    if (cam) return { total: shot.predicted.total, lateral: lOk ? (a.lateral / Math.max(1, a.total)) * shot.predicted.total : shot.predicted.lateral, known: 'camera' };
    return null;
  }
  if (shot.source === 'camera' && shot.predicted) return { total: shot.predicted.total, lateral: shot.predicted.lateral, known: 'camera' };
  return null;
}

const baseFactor = (state) => SKILL[state.settings.skill] ?? 0.82;
const full = (s) => s.swing !== 'partial';

/** Model distance for a club at a given player speed factor, still air, sea level. */
export function modelTotal(club, factor) {
  const r = simulate(typicalLaunch(club, factor));
  return { total: r.total, carry: r.carry };
}

/**
 * Player "strength": how the golfer's real distances compare with the baseline model, pooled over
 * every club. Lets a handful of 7-iron shots improve the predictions for clubs never yet hit.
 */
export function strength(state) {
  const f = baseFactor(state), ratios = [];
  const byId = Object.fromEntries(state.clubs.map((c) => [c.id, c]));
  const cache = {};
  for (const s of state.shots) {
    const c = byId[s.clubId];
    if (!c || !s.actual || s.actual.excluded || s.actual.distKnown === false || !(s.actual.total > 3) || !full(s) || BAD_CONTACT.has(s.contact)) continue;
    cache[c.id] ??= modelTotal(c, f).total;
    ratios.push(clamp(s.actual.total / cache[c.id], 0.5, 1.6));
  }
  const n = ratios.length, k = 4;
  return { value: n ? (median(ratios) * n + k) / (n + k) : 1, n };
}

export function clubStats(state, clubId) {
  const shots = state.shots.filter((s) => s.clubId === clubId && full(s));
  // a "landing" marked behind or on top of the start point is a mis-tap or a ricochet, not a club distance
  const res = shots.map((s) => ({ s, r: result(s) })).filter((x) => x.r && x.r.total > 3);
  const good = res.filter((x) => !BAD_CONTACT.has(x.s.contact));
  const tot = good.map((x) => x.r.total), lat = good.map((x) => x.r.lateral);
  const m = mean(tot), s = sd(tot);
  const latAng = good.map((x) => Math.atan2(x.r.lateral, Math.max(1, x.r.total)) / DEG);
  const n = good.length;
  // Consistency 0-100: blends distance spread (CV) and directional spread.
  let consistency = null;
  if (n >= 3) {
    const cv = s / Math.max(1, m), angSd = sd(latAng);
    consistency = Math.round(clamp(100 - cv * 100 * 4 - angSd * 3.5, 0, 100));
  }
  const sorted = [...tot].sort((a, b) => a - b);
  const q = (p) => (sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))] : 0);
  return {
    n, nAll: shots.length, nConfirmed: good.filter((x) => x.r.known === 'actual').length,
    mean: m, median: median(tot), sd: s, min: sorted[0] ?? 0, max: sorted[sorted.length - 1] ?? 0, p20: q(0.2), p80: q(0.8),
    latMean: mean(lat), latSd: sd(lat), angMean: mean(latAng), angSd: sd(latAng),
    missRight: n ? lat.filter((x) => x > Math.max(4, 0.04 * m)).length / n : 0,
    missLeft: n ? lat.filter((x) => x < -Math.max(4, 0.04 * m)).length / n : 0,
    mishits: res.length ? (res.length - good.length) / res.length : 0,
    consistency, points: res.map((x) => ({ total: x.r.total, lateral: x.r.lateral, known: x.r.known, bad: BAD_CONTACT.has(x.s.contact), ts: x.s.ts })),
  };
}

/** Expected result for a club right now: the player's own data, shrunk toward the model when data is thin. */
export function expected(state, club, env) {
  const st = clubStats(state, club.id), str = strength(state);
  const base = modelTotal(club, baseFactor(state));
  const prior = base.total * str.value, k = 3;
  const total = (st.n * st.mean + k * prior) / (st.n + k);
  const sdPrior = total * 0.09, latSdPrior = total * 0.08;
  const sdv = st.n >= 3 ? (st.n * st.sd + k * sdPrior) / (st.n + k) : sdPrior;
  const latSd = st.n >= 3 ? (st.n * st.latSd + k * latSdPrior) / (st.n + k) : latSdPrior;
  const latMean = st.n >= 3 ? (st.n * st.latMean) / (st.n + k) : 0;
  let playsFactor = 1;
  if (env) {
    const l = typicalLaunch(club, baseFactor(state) * str.value);
    playsFactor = simulate(l, env).total / Math.max(1, simulate(l).total);
  }
  return {
    total: total * playsFactor, still: total, carry: total * (base.carry / base.total) * playsFactor,
    sd: sdv, latSd, latMean, n: st.n, playsFactor, source: st.n >= 3 ? 'yours' : st.n ? 'blend' : 'model',
  };
}

/**
 * Camera-model corrections learned from shots that have BOTH a raw camera prediction and a confirmed
 * landing. distRatio multiplies predicted distance; angBias (deg, + right) is added to direction.
 * Per-club values are shrunk toward the global value, the global toward "no correction".
 */
export function corrections(state, clubId) {
  const none = { distRatio: 1, carryRatio: 1, angBias: 0, n: 0, nDist: 0, nDir: 0, off: true };
  if (state.settings?.useCorrections === false) return clubId ? { ...none, global: none } : none;
  const since = state.settings?.corrSince || 0;
  // "start again" counts from when the landing was marked, not when the shot was hit
  const rows = state.shots.filter((s) => s.source === 'camera' && s.raw && s.actual && s.actual.total > 3 && !s.actual.excluded && (s.actual.at || s.ts) >= since);
  // A mark can carry a distance, a direction, or both. Face-on footage cannot see left/right, so its
  // offline numbers say nothing about the tracker's direction error. Eyeballed marks count half.
  const distRow = (s) => s.actual.distKnown !== false, dirRow = (s) => s.actual.dirKnown !== false && s.fit?.view !== 'faceon';
  const w = (s) => (s.actual.src === 'calib' && s.actual.how === 'eye' ? 0.5 : 1);
  const wsum = (l) => l.reduce((t, s) => t + w(s), 0);
  const ratio = (s) => s.actual.total / Math.max(1, s.raw.total);
  // weighted median: a launch-monitor mark really does outvote an eyeballed one
  const wmed = (vals, list) => { const o = vals.map((v, i) => [v, w(list[i])]).sort((a, b) => a[0] - b[0]); const h = o.reduce((t, x) => t + x[1], 0) / 2; let c = 0; for (let i = 0; i < o.length; i++) { c += o[i][1]; if (Math.abs(c - h) < 1e-9 && i + 1 < o.length) return (o[i][0] + o[i + 1][0]) / 2; if (c > h) return o[i][0]; } return o.length ? o[o.length - 1][0] : 0; };
  const shrink = (vals, list, k, prior) => { const n = wsum(list); return n ? (wmed(vals, list) * n + prior * k) / (n + k) : prior; };
  const calc = (list, k, d0, c0, a0) => {
    const dl = list.filter(distRow), al = list.filter(dirRow), cl = dl.filter((s) => s.actual.carry > 0 && s.raw.carry > 0);
    const d = dl.map((s) => clamp(ratio(s), 0.6, 1.6));
    const c = cl.map((s) => clamp(s.actual.carry / s.raw.carry, 0.6, 1.6));
    const a = al.map((s) => clamp((Math.atan2(s.actual.lateral, s.actual.total) - Math.atan2(s.raw.lateral, s.raw.total)) / DEG, -25, 25));
    const distRatio = shrink(d, dl, k, d0);
    // carry: measured carries where there are some, leaning on the overall distance correction (or c0) otherwise
    const carryRatio = shrink(c, cl, k, c0 ?? distRatio);
    return { distRatio, carryRatio, angBias: shrink(a, al, k, a0), n: list.length, nDist: dl.length, nDir: al.length, nCarry: cl.length };
  };
  const g = calc(rows, 5, 1, null, 0);
  if (!clubId) return g;
  const mine = rows.filter((s) => s.clubId === clubId), dOwn = calc(mine, 4, g.distRatio, g.distRatio, g.angBias).distRatio;
  // a club's carry leans on its own distance correction, scaled by how carry relates to total over all clubs
  const c = calc(mine, 4, g.distRatio, (dOwn * g.carryRatio) / g.distRatio, g.angBias);
  return { ...c, global: g };
}

/**
 * Predict where a shot finished.
 * launch = measured launch conditions (camera) or null (manual log -> uses club history + tagged shape).
 * Returns metres: total/carry along the aim line, lateral (+ right), plus 1-sigma uncertainty.
 */
export function predict(state, club, launch, env, tags = {}) {
  const exp = expected(state, club, env);
  const mirror = state.settings.hand === 'L' ? -1 : 1;
  if (launch) {
    const sim = simulate(launch, env || {});
    const cor = corrections(state, club.id);
    const ang = Math.atan2(sim.totalLateral, Math.max(1, sim.totalX)) + cor.angBias * DEG;
    const total = sim.total * cor.distRatio;
    const conf = clamp(cor.n / 8, 0, 1); // more confirmed shots -> tighter ellipse
    return {
      total: total * Math.cos(ang), lateral: total * Math.sin(ang), carry: Math.min(sim.carry * cor.carryRatio, total), // carry and total are learned separately; never show carry past total
      sdAlong: Math.max(4, total * (0.1 - 0.04 * conf)), sdLat: Math.max(4, total * (0.09 - 0.03 * conf)),
      raw: { total: sim.total, lateral: sim.totalLateral, carry: sim.carry }, sim, cor,
    };
  }
  const sh = SHAPES[tags.shape] || null, ct = CONTACTS[tags.contact] ?? 1;
  const partial = tags.swing === 'partial' ? 0.6 : 1;
  const total = exp.total * (sh ? sh.d : 1) * ct * partial;
  const lateral = sh ? sh.lat * mirror * total : exp.latMean * ct;
  return { total, lateral, carry: total * 0.93, sdAlong: Math.max(5, exp.sd * 1.2), sdLat: Math.max(5, sh ? exp.latSd * 0.8 : exp.latSd * 1.2), raw: null, sim: null };
}

/** Rank clubs for a target distance (metres). Considers the player's own spread, not just the average. */
export function recommend(state, distance, env) {
  const out = [];
  for (const club of state.clubs) {
    if (!club.enabled || club.type === 'putter') continue;
    const e = expected(state, club, env);
    const miss = e.total - distance;
    // expected absolute distance error given the player's spread with this club
    const score = Math.sqrt(miss * miss + e.sd * e.sd);
    out.push({ club, exp: e, miss, score });
  }
  out.sort((a, b) => a.score - b.score);
  return out;
}

/** Prediction error over time (confirmed shots only) — the visible proof the model is learning. */
export function accuracy(state) {
  // compare only what the golfer actually confirmed: a distance-only mark says nothing about offline
  // and a direction-only mark nothing about distance
  const rows = state.shots.filter((s) => s.predicted && s.actual && s.actual.total != null && !s.actual.excluded && (s.actual.distKnown !== false || s.actual.dirKnown !== false)).sort((a, b) => a.ts - b.ts);
  const errs = rows.map((s) => {
    const a = s.actual, dOk = a.distKnown !== false, lOk = a.dirKnown !== false;
    const scale = dOk ? 1 : s.predicted.total / Math.max(1, a.total);
    return Math.hypot(dOk ? s.predicted.total - a.total : 0, lOk ? s.predicted.lateral - a.lateral * scale : 0);
  });
  const half = Math.floor(errs.length / 2);
  return {
    n: errs.length, errs, mean: mean(errs),
    first: half ? mean(errs.slice(0, half)) : null, recent: half ? mean(errs.slice(half)) : null,
  };
}
