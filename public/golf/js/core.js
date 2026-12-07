// Shared app state, helpers and the shot / round operations used by every screen.
import { load, save, saveNow, uid, defaults, SKILL } from './store.js';
import { airDensity, typicalLaunch, MPH, YD } from './physics.js';
import { predict, strength, clubStats } from './learn.js';
import { dist, bearing, offset, decompose } from './geo.js';
import * as courseApi from './course.js';
import { trustedLabel, isConfirmed } from './calib.js';

export const S = load();
export const persist = () => save(S);
export { uid, saveNow, defaults };

// ---- tiny event bus ---------------------------------------------------------
const subs = {};
export const on = (ev, fn) => (subs[ev] ||= []).push(fn);
export const emit = (ev, data) => (subs[ev] || []).forEach((fn) => fn(data));
export const changed = () => { persist(); emit('change'); };

// ---- DOM helpers ------------------------------------------------------------
export const $ = (sel, el = document) => el.querySelector(sel);
export const $$ = (sel, el = document) => [...el.querySelectorAll(sel)];
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

let toastT;
export function toast(msg, ms = 2600) {
  const t = $('#toast'); t.textContent = msg; t.classList.add('show');
  clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('show'), ms);
}

/**
 * Make a non-button element (a list row) behave like a button: focusable, announced as a button,
 * activated by click, Enter or Space. Prefer real <button>s; use this for rich rows.
 */
export function pressable(el, fn, label) {
  el.setAttribute('role', 'button'); el.tabIndex = 0;
  if (label) el.setAttribute('aria-label', label);
  el.onclick = fn;
  el.onkeydown = (e) => { if ((e.key === 'Enter' || e.key === ' ') && e.target === el) { e.preventDefault(); fn(e); } };
  return el;
}

const FOCUSABLE = 'button:not([disabled]), [href], input:not([disabled]):not([type=hidden]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';
/** A selector that finds "the same" element again after its view re-rendered (id, or a data-* key). */
function refindSelector(el) {
  if (!el || el === document.body || !el.getAttribute) return null;
  if (el.id) return '#' + CSS.escape(el.id);
  for (const a of el.attributes) if (a.name.startsWith('data-')) return `[${a.name}="${CSS.escape(a.value)}"]`;
  return null;
}

/**
 * Bottom sheet / modal. Returns the sheet element; call .close() to dismiss. Escape closes, Tab is kept
 * inside the sheet, and focus returns to the control that opened it (found again if the view re-rendered).
 */
export function sheet(html, { onClose } = {}) {
  const wrap = document.createElement('div');
  wrap.className = 'sheet-wrap';
  wrap.innerHTML = `<div class="sheet" role="dialog" aria-modal="true" tabindex="-1"><button class="sheet-x" aria-label="Close">✕</button>${html}</div>`;
  const el = wrap.firstElementChild, back = document.activeElement, backSel = refindSelector(back);
  const h = el.querySelector('h2'); if (h) { h.id ||= 'sh' + uid(); el.setAttribute('aria-labelledby', h.id); }
  const top = () => wrap === [...document.querySelectorAll('.sheet-wrap')].pop();
  const key = (e) => {
    if (!wrap.isConnected || !top()) return;
    if (e.key === 'Escape') { e.stopPropagation(); el.close(); return; }
    if (e.key !== 'Tab') return;
    const f = [...el.querySelectorAll(FOCUSABLE)].filter((x) => x.offsetParent !== null || x === document.activeElement);
    if (!f.length) { e.preventDefault(); el.focus(); return; }
    const first = f[0], last = f[f.length - 1], a = document.activeElement;
    if (!el.contains(a)) { e.preventDefault(); (e.shiftKey ? last : first).focus(); }
    else if (e.shiftKey && (a === first || a === el)) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && a === last) { e.preventDefault(); first.focus(); }
  };
  el.close = () => {
    if (!wrap.isConnected) return;
    wrap.remove(); document.removeEventListener('keydown', key, true); onClose?.();
    const restore = () => {
      if (document.querySelector('.sheet-wrap') && document.activeElement && document.activeElement !== document.body) return; // another sheet took over
      const t = back && back.isConnected ? back : backSel ? document.querySelector(backSel) : null;
      if (t && typeof t.focus === 'function') t.focus({ preventScroll: true });
    };
    restore(); requestAnimationFrame(restore); // again after a re-render the close may have triggered
  };
  wrap.addEventListener('click', (e) => { if (e.target === wrap) el.close(); });
  $('.sheet-x', el).onclick = el.close;
  document.addEventListener('keydown', key, true);
  document.body.appendChild(wrap);
  el.focus({ preventScroll: true }); // the dialog itself, so screen readers start at the top and no keyboard pops up
  return el;
}

/** Dark (default) or 'sun' — a high-contrast light theme for bright daylight. */
export function applyTheme(t = S.settings.theme) {
  S.settings.theme = t === 'sun' ? 'sun' : 'dark';
  document.body.classList.toggle('sun', S.settings.theme === 'sun');
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', S.settings.theme === 'sun' ? '#ffffff' : '#0d1f17');
  const b = document.getElementById('theme');
  if (b) { b.setAttribute('aria-pressed', String(S.settings.theme === 'sun')); b.title = S.settings.theme === 'sun' ? 'Switch to dark theme' : 'Switch to sunlight theme'; }
}

// ---- units ------------------------------------------------------------------
export const metric = () => S.settings.units === 'm';
export const du = () => (metric() ? 'm' : 'yd');
export const toU = (m) => (metric() ? m : m / YD);
export const fromU = (v) => (metric() ? v : v * YD);
export const fd = (m) => (m == null || !isFinite(m) ? '–' : Math.round(toU(m)) + ' ' + du());
export const fdn = (m) => (m == null || !isFinite(m) ? '–' : String(Math.round(toU(m))));
export const fspeed = (ms) => (metric() ? Math.round(ms * 3.6) + ' km/h' : Math.round(ms / MPH) + ' mph');
export const fheight = (m) => (metric() ? Math.round(m) + ' m' : Math.round(m * 3.2808) + ' ft');
export const fside = (m) => (Math.abs(toU(m)) < 0.5 ? 'on line' : Math.round(Math.abs(toU(m))) + ' ' + du() + (m > 0 ? ' right' : ' left'));

// ---- clubs ------------------------------------------------------------------
export const clubById = (id) => S.clubs.find((c) => c.id === id);
export const activeClubs = () => S.clubs.filter((c) => c.enabled);
export function priorFor(club) {
  const f = (SKILL[S.settings.skill] ?? 0.82) * Math.sqrt(strength(S).value); // distance ~ speed^~2 near these speeds
  const p = typicalLaunch(club, Math.min(1.05, f));
  const st = clubStats(S, club.id);
  if (st.n >= 4) p.hla = Math.max(-10, Math.min(10, st.angMean * 0.7)); // learned start-line tendency
  return p;
}

// ---- GPS + weather ----------------------------------------------------------
export const live = { gps: null, wx: null, watchId: null };
export function startGps() {
  if (!S.settings.useGps || !navigator.geolocation || live.watchId != null) return;
  live.watchId = navigator.geolocation.watchPosition(
    (p) => { live.gps = { lat: p.coords.latitude, lng: p.coords.longitude, acc: p.coords.accuracy, ts: Date.now() }; emit('gps'); },
    (e) => { emit('gpserror', e); },
    { enableHighAccuracy: true, maximumAge: 2000, timeout: 20000 },
  );
}
export function stopGps() { if (live.watchId != null) navigator.geolocation.clearWatch(live.watchId); live.watchId = null; live.gps = null; }
export function gpsOnce() {
  return new Promise((res, rej) => {
    if (live.gps) return res(live.gps);
    if (!navigator.geolocation) return rej(new Error('Location is not available on this device.'));
    navigator.geolocation.getCurrentPosition((p) => res({ lat: p.coords.latitude, lng: p.coords.longitude, acc: p.coords.accuracy }), (e) => rej(new Error(e.message || 'Location permission denied.')), { enableHighAccuracy: true, timeout: 15000 });
  });
}
export async function refreshWeather(pos) {
  if (!pos || (live.wx && Date.now() - live.wx.ts < 15 * 60e3 && dist(pos, live.wx.pos) < 5000)) return live.wx;
  try { live.wx = { ...(await courseApi.weather(pos)), pos }; emit('wx'); } catch (e) { console.warn('weather', e); }
  return live.wx;
}
/** Simulation environment for a shot aimed along compass bearing aim (deg). */
export function envFor(aim) {
  const w = live.wx;
  if (!w) return null;
  return { rho: airDensity(w.tempC, w.pressure, w.humidity), windSpeed: aim == null ? 0 : w.windSpeed, windFrom: aim == null ? 0 : ((w.windFromCompass - aim) % 360 + 360) % 360, hasAim: aim != null };
}

// ---- rounds -----------------------------------------------------------------
export const round = () => S.rounds.find((r) => r.id === S.activeRoundId) || null;
export const curHole = (r = round()) => (r ? r.holes[r.hole] : null);
export const holeShots = (r, n) => S.shots.filter((s) => s.roundId === r.id && s.hole === n).sort((a, b) => a.ts - b.ts);

export function startRound(course, parsed) {
  let holes = parsed?.holes?.length ? parsed.holes.map((h) => ({ n: h.n, par: h.par, tee: h.tee, pin: h.pin, green: h.green, line: h.line, length: h.length })) : null;
  if (!holes) holes = Array.from({ length: 18 }, (_, i) => ({ n: i + 1, par: 4, tee: null, pin: null, green: null }));
  const r = { id: uid(), ts: Date.now(), course: course ? { id: course.id, name: course.name, center: course.center } : null, mapped: !!parsed?.holes?.length, holes, hole: 0, scores: {}, feats: parsed?.feats || null, manualPos: null, done: false };
  // keep storage small: only the active round carries the drawable course shapes
  for (const o of S.rounds) delete o.feats;
  S.rounds.push(r); S.activeRoundId = r.id;
  changed();
  return r;
}
export function endRound() { const r = round(); if (r) { r.done = true; delete r.feats; } S.activeRoundId = null; changed(); }

export function holeScore(r, h) {
  const sc = r.scores[h.n] || {}, shots = holeShots(r, h.n).length;
  const auto = shots + (sc.putts || 0) + (sc.pen || 0);
  return { shots, putts: sc.putts || 0, pen: sc.pen || 0, strokes: sc.strokes ?? (auto || null), auto, manual: sc.strokes != null };
}
export function roundTotals(r) {
  let strokes = 0, par = 0, putts = 0, played = 0;
  for (const h of r.holes) { const s = holeScore(r, h); if (s.strokes && (r.scores[h.n] || r.done || h !== r.holes[r.hole])) { strokes += s.strokes; par += h.par; putts += s.putts; played++; } }
  return { strokes, par, putts, played, diff: strokes - par };
}

/** Where the player / ball is right now. */
export function curPos() {
  const r = round();
  if (S.settings.useGps && live.gps && !(r && r.manualPos && r.manualPos.sticky)) return { ...live.gps, src: 'gps' };
  if (r?.manualPos) return { ...r.manualPos, src: 'manual' };
  const h = curHole();
  if (h?.tee) return { ...h.tee, src: 'tee' };
  return live.gps ? { ...live.gps, src: 'gps' } : null;
}

// ---- shots ------------------------------------------------------------------
export function setActual(shot, p, src = 'drag') {
  if (!shot.start || shot.aim == null) return;
  const d = decompose(shot.start, shot.aim, p);
  shot.actual = { lat: p.lat, lng: p.lng, total: d.along, lateral: d.right, src, at: Date.now() };
}
export function setActualManual(shot, total, lateral = 0) {
  shot.actual = { total, lateral, src: 'typed', at: Date.now() };
  if (shot.start && shot.aim != null) Object.assign(shot.actual, offset(shot.start, shot.aim, total, lateral));
}

/**
 * Record a shot. o = { clubId, source:'camera'|'manual', launch, measured, fit, shape, contact, swing, lie }
 * Predicts the landing spot, and — the learning loop — back-fills the previous shot's real finishing
 * position from GPS when the golfer is now standing at their ball.
 */
export function addShot(o) {
  const club = clubById(o.clubId), r = round(), h = curHole(r);
  const pos = curPos();
  if (r && h) {
    const prev = holeShots(r, h.n).pop();
    if (prev && prev.start && pos && pos.src === 'gps' && dist(pos, prev.start) > 8 && (!prev.actual || (prev.actual.src !== 'gps' && !trustedLabel(prev.actual)))) setActual(prev, pos, 'gps');
  }
  const start = pos ? { lat: pos.lat, lng: pos.lng } : null;
  const aim = start && h?.pin ? bearing(start, h.pin) : null;
  const env = envFor(aim);
  const p = predict(S, club, o.launch || null, env, o);
  const shot = {
    id: uid(), ts: Date.now(), clubId: club.id, roundId: r?.id || null, hole: h?.n ?? null, source: o.source,
    launch: o.launch || null, measured: o.measured || null, fit: o.fit || null,
    shape: o.shape || null, contact: o.contact || 'solid', swing: o.swing || 'full', lie: o.lie || null,
    start, aim, env: env ? { rho: +env.rho.toFixed(4), windSpeed: env.windSpeed, windFrom: env.windFrom } : null,
    predicted: { total: p.total, lateral: p.lateral, carry: p.carry, sdAlong: p.sdAlong, sdLat: p.sdLat },
    raw: p.raw, actual: null,
  };
  if (start && aim != null) Object.assign(shot.predicted, offset(start, aim, p.total, p.lateral));
  if (r) r.manualPos = null;
  S.shots.push(shot); S.lastClubId = club.id;
  changed();
  return shot;
}
export function deleteShot(id) { const i = S.shots.findIndex((s) => s.id === id); if (i >= 0) S.shots.splice(i, 1); changed(); }
export const pendingShot = () => { const r = round(), h = curHole(r); if (!r || !h) return null; const l = holeShots(r, h.n).pop(); return l && !isConfirmed(l) && l.predicted?.lat != null ? l : null; };

export { courseApi, dist, bearing, offset, decompose };
