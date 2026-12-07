// Bag (club distances + consistency), Coach (tips, caddie, learning status) and Setup screens.
import { S, $, $$, esc, toast, sheet, pressable, changed, persist, saveNow, defaults, uid, live, applyTheme, clubById, round, curHole, curPos, envFor, fd, fdn, du, toU, fromU, fside, dist, bearing, startGps, stopGps } from './core.js';
import { clubStats, expected, recommend, corrections, accuracy, strength } from './learn.js';
import { insights } from './tips.js';
import { shotSheet } from './ui-play.js';
import { niceTicks } from './session.js';
import { labelledShots, downloadLabelled, describeCor, isConfirmed, shownTotal } from './calib.js';

// ---- Bag --------------------------------------------------------------------
export function renderBag() {
  const v = $('#view-bag');
  const rows = S.clubs.map((c) => ({ c, st: clubStats(S, c.id), ex: expected(S, c) }));
  const max = Math.max(100, ...rows.map((r) => Math.max(r.st.max, r.ex.still))) * 1.05;
  const pct = (m) => (100 * m) / max;
  v.innerHTML = `<div class="card"><div class="row between"><h2 style="margin:0">Your bag</h2><button class="btn sm" id="addc">＋ Club</button></div>
    <p class="mut small" style="margin-top:4px">Distances here are <b>total</b> (carry + roll), where the ball finished. Bar = your usual range (middle 60% of shots). Green line = average. Grey = model estimate until you have 3+ shots. Tap a club for details.</p>
    <div class="list">${rows.map(({ c, st, ex }) => `<div class="clubrow" data-c="${c.id}" style="${c.enabled ? '' : 'opacity:.45'}">
      <div class="nm">${esc(c.name)}<div class="mut small">${c.loft}° · ${st.n} shot${st.n === 1 ? '' : 's'}</div></div>
      <div class="bar">${st.n >= 3 ? `<i style="left:${pct(st.p20)}%;width:${Math.max(1, pct(st.p80) - pct(st.p20))}%"></i>` : ''}<b class="${st.n >= 3 ? '' : 'est'}" style="left:${pct(ex.still)}%"></b></div>
      <div class="val">${fdn(ex.still)}<span class="mut small"> ${du()}</span><div class="mut small" style="font-weight:400">total</div></div>
      <div class="cons ${st.consistency == null ? 'mut' : st.consistency >= 70 ? 'under' : st.consistency < 45 ? 'over' : ''}" title="Consistency score">${st.consistency ?? '–'}</div></div>`).join('')}</div>
    <p class="mut small" style="margin:8px 0 0">Right-hand number is a 0–100 consistency score (distance and direction spread).</p></div>`;
  $$('[data-c]', v).forEach((el) => { const c = clubById(el.dataset.c); pressable(el, () => clubSheet(c), `${c.name}: about ${fd(expected(S, c).still)} total. Open club details`); });
  $('#addc', v).onclick = () => { const c = { id: 'c' + uid(), name: 'New club', type: 'iron', loft: 30, enabled: true }; S.clubs.push(c); changed(); clubSheet(c); };
}

/**
 * Dispersion plot: where each shot finished, left/right (x) against total distance (y), with labelled
 * axes in the player's units. Canvas height comes from its CSS height (drawn at 2× for sharpness).
 */
export function scatter(c, st) {
  const w = (c.width = c.clientWidth * 2), h = (c.height = Math.max(200, c.clientHeight * 2)), g = c.getContext('2d');
  const pts = st.points; if (!pts.length) return;
  const D = pts.map((p) => toU(p.total)), Lt = pts.map((p) => toU(p.lateral));
  const dMin = Math.min(...D), dMax = Math.max(...D), pad = Math.max(4, (dMax - dMin) * 0.15);
  let lo = Math.max(0, dMin - pad), hi = dMax + pad; if (hi - lo < 12) { const m = (hi + lo) / 2; lo = Math.max(0, m - 6); hi = lo + 12; }
  const maxL = Math.max(10, ...Lt.map(Math.abs)) * 1.15;
  const L0 = 78, R0 = 14, T0 = 30, B0 = 40; // plot margins (canvas px)
  const X = (l) => L0 + ((l + maxL) / (2 * maxL)) * (w - L0 - R0), Y = (d) => h - B0 - ((d - lo) / (hi - lo)) * (h - T0 - B0);
  const mut = '#9db8a8', grid = '#21402e';
  g.clearRect(0, 0, w, h); g.font = '20px sans-serif'; g.lineWidth = 2; g.textBaseline = 'middle';
  // distance axis (left): gridlines + labels
  g.textAlign = 'right';
  for (const t of niceTicks(lo, hi, 3)) { const y = Y(t); g.strokeStyle = grid; g.beginPath(); g.moveTo(L0, y); g.lineTo(w - R0, y); g.stroke(); g.fillStyle = mut; g.fillText(String(t), L0 - 10, y); }
  g.textAlign = 'left'; g.textBaseline = 'top'; g.fillStyle = mut; g.fillText(`total, ${du()}`, 8, 4);
  // left/right axis (bottom): centre line + labels
  g.textAlign = 'center';
  for (const t of niceTicks(-maxL, maxL, 4)) {
    const x = X(t); if (x < L0 + 14 || x > w - R0 - 14) continue;
    g.strokeStyle = t === 0 ? '#3d6b50' : grid; g.beginPath(); g.moveTo(x, T0 - 6); g.lineTo(x, h - B0); g.stroke();
    g.fillStyle = mut; g.fillText(t === 0 ? 'on line' : `${Math.abs(t)} ${t < 0 ? 'L' : 'R'}`, x, h - B0 + 8);
  }
  g.textAlign = 'right'; g.fillText(`left / right, ${du()}`, w - R0, 4);
  if (st.n >= 3) {
    g.strokeStyle = '#62e07a88'; g.beginPath();
    g.ellipse(X(toU(st.latMean)), Y(toU(st.mean)), Math.max(6, (toU(st.latSd) / (2 * maxL)) * (w - L0 - R0) * 1.5), Math.max(6, (toU(st.sd) / (hi - lo)) * (h - T0 - B0) * 1.5), 0, 0, 7); g.stroke();
  }
  pts.forEach((p, i) => { g.fillStyle = p.bad ? '#ff6b5e' : p.known === 'actual' ? '#ffffff' : '#ffc24d'; g.beginPath(); g.arc(X(Lt[i]), Y(D[i]), 7, 0, 7); g.fill(); });
  g.textAlign = 'left'; g.textBaseline = 'alphabetic';
}

function clubSheet(c) {
  const st = clubStats(S, c.id), ex = expected(S, c), cor = corrections(S, c.id);
  const shots = S.shots.filter((s) => s.clubId === c.id).sort((a, b) => b.ts - a.ts).slice(0, 20);
  const el = sheet(`<h2>${esc(c.name)}</h2>
    <div class="grid3" style="margin-bottom:10px">
      <div class="metric"><b>${fdn(ex.still)}</b><span>${ex.source === 'model' ? 'model estimate' : 'expected'} total, ${du()}</span></div>
      <div class="metric"><b>${st.n >= 2 ? '±' + fdn(st.sd) : '–'}</b><span>total spread</span></div>
      <div class="metric"><b>${st.consistency ?? '–'}</b><span>consistency /100</span></div>
      <div class="metric"><b>${st.n ? fdn(st.min) + '–' + fdn(st.max) : '–'}</b><span>shortest–longest</span></div>
      <div class="metric"><b>${st.n >= 3 ? fside(st.latMean).replace(' ' + du(), '') : '–'}</b><span>average miss</span></div>
      <div class="metric"><b>${st.n ? Math.round(st.missLeft * 100) + ' / ' + Math.round(st.missRight * 100) + '%' : '–'}</b><span>miss left / right</span></div>
    </div>
    ${st.points.length ? `<canvas class="plot" id="sc" style="height:180px" role="img" aria-label="Dispersion plot of ${esc(c.name)} shots, left/right against distance"></canvas><p class="mut small" style="margin-top:4px">White = confirmed landing · yellow = camera estimate · red = mishit. ${st.nConfirmed} of ${st.n} confirmed.${cor.n && !cor.off ? ` From your marked shots, this club ${describeCor(cor).dist}; direction ${describeCor(cor).dir}.` : ''}</p>` : '<p class="mut">No shots yet with this club.</p>'}
    ${shots.length ? `<h3 style="margin-top:12px">Recent shots</h3><div class="list">${shots.map((s) => `<div data-s="${s.id}"><div class="grow">${new Date(s.ts).toLocaleDateString([], { month: 'short', day: 'numeric' })} · ${s.source === 'camera' ? '🎥' : '✍️'} ${esc(s.shape || '')} ${s.contact && s.contact !== 'solid' ? '· ' + esc(s.contact) : ''}</div><b>${fdn(shownTotal(s))}${isConfirmed(s) ? '' : '?'} <span class="mut small" style="font-weight:400">${du()} total</span></b></div>`).join('')}</div><p class="mut small" style="margin-top:4px">? = camera estimate, landing not confirmed.</p>` : ''}
    <h3 style="margin-top:14px">Club details</h3>
    <div class="grid3"><label class="f"><span>Name</span><input type="text" id="cn" value="${esc(c.name)}" maxlength="14"></label>
      <label class="f"><span>Loft °</span><input type="number" id="cl" value="${c.loft}" min="5" max="70" step="0.5"></label>
      <label class="f"><span>Type</span><select id="ct">${['driver', 'wood', 'hybrid', 'iron', 'wedge'].map((t) => `<option ${t === c.type ? 'selected' : ''}>${t}</option>`).join('')}</select></label></div>
    <div class="row"><button class="btn pri grow" id="cs">Save</button><button class="btn" id="ce">${c.enabled ? 'Take out of bag' : 'Put in bag'}</button><button class="btn bad" id="cd">Delete</button></div>`);
  const sc = $('#sc', el); if (sc) scatter(sc, st);
  $$('[data-s]', el).forEach((r) => pressable(r, () => { el.close(); shotSheet(S.shots.find((s) => s.id === r.dataset.s)); }));
  $('#cs', el).onclick = () => { c.name = $('#cn', el).value.trim() || c.name; c.loft = Math.min(70, Math.max(5, parseFloat($('#cl', el).value) || c.loft)); c.type = $('#ct', el).value; changed(); el.close(); };
  $('#ce', el).onclick = () => { c.enabled = !c.enabled; changed(); el.close(); };
  $('#cd', el).onclick = () => { if (!confirm(`Delete ${c.name} and its ${S.shots.filter((s) => s.clubId === c.id).length} shots?`)) return; S.shots = S.shots.filter((s) => s.clubId !== c.id); S.clubs = S.clubs.filter((x) => x.id !== c.id); changed(); el.close(); };
}

// ---- Coach ------------------------------------------------------------------
let caddieDist = null;
export function renderInsights() {
  const v = $('#view-insights');
  const p = curPos(), h = curHole(), toPin = p && h?.pin ? dist(p, h.pin) : null;
  const d = caddieDist ?? toPin ?? fromU(150);
  const env = envFor(p && h?.pin ? bearing(p, h.pin) : null);
  const recs = recommend(S, d, env).slice(0, 3);
  const tips = insights(S), acc = accuracy(S), cor = corrections(S), str = strength(S);
  const confirmed = S.shots.filter((s) => isConfirmed(s) && !s.actual.excluded).length;
  const shapes = {}; for (const s of S.shots.slice(-60)) if (s.shape) shapes[s.shape] = (shapes[s.shape] || 0) + 1;
  const nSh = Object.values(shapes).reduce((a, b) => a + b, 0);
  v.innerHTML = `
  <div class="card"><h2>Which club?</h2>
    <div class="row"><input type="number" id="cdist" inputmode="numeric" value="${Math.round(toU(d))}" style="width:110px"><span>${du()} to target</span>${toPin ? `<button class="chip" id="usepin">Use pin (${fdn(toPin)})</button>` : ''}</div>
    <div class="list" style="margin-top:6px">${recs.map((x, i) => `<div style="cursor:default"><div class="grow"><b>${i === 0 ? '✅ ' : ''}${esc(x.club.name)}</b><div class="mut small">${x.exp.source === 'model' ? 'model estimate' : `from your ${x.exp.n} shots`} · spread ±${fdn(x.exp.sd)}${Math.abs(x.exp.latMean) > 4 ? ` · tends ${fside(x.exp.latMean)} — aim ${x.exp.latMean > 0 ? 'left' : 'right'}` : ''}</div></div><b>${fd(x.exp.total)}</b></div>`).join('')}</div>
    ${env && env.hasAim && env.windSpeed > 1.5 ? `<p class="mut small" style="margin-top:6px">Includes today's wind and air density for the current hole.</p>` : ''}</div>
  <div class="card"><h2>What to work on</h2>${tips.length ? '' : `<p class="mut">${S.shots.length < 3 ? 'Log or track a few shots and your patterns will show up here — slices, pushes, tops, chunks, and what to do about them.' : 'No strong miss pattern in your recent shots. Keep logging the ball flight and contact for each shot.'}</p>`}</div>
  ${tips.map((t) => `<div class="card tip ${t.level}"><h3>${esc(t.title)}</h3><p class="mut small">${esc(t.evidence)}</p><p>${esc(t.body)}</p>${t.fixes.length ? `<ul>${t.fixes.map((f) => `<li>${esc(f)}</li>`).join('')}</ul>` : ''}</div>`).join('')}
  ${nSh >= 5 ? `<div class="card"><h2>Ball-flight mix</h2>${Object.entries(shapes).sort((a, b) => b[1] - a[1]).map(([k, n]) => `<div class="row" style="margin-bottom:4px"><div style="width:64px">${k}</div><div class="grow" style="background:#0d1f17;border-radius:6px;height:12px"><div style="width:${(100 * n) / nSh}%;height:12px;border-radius:6px;background:${k === 'straight' || k === 'fade' || k === 'draw' ? 'var(--acc)' : 'var(--warn)'}"></div></div><div class="small mut" style="width:36px;text-align:right">${Math.round((100 * n) / nSh)}%</div></div>`).join('')}</div>` : ''}
  <div class="card"><h2>How much the app has learned</h2>
    <div class="grid3">
      <div class="metric"><b>${S.shots.length}</b><span>shots logged</span></div>
      <div class="metric"><b>${confirmed}</b><span>landings confirmed</span></div>
      <div class="metric"><b>${acc.n >= 2 ? fdn(acc.mean) : '–'}</b><span>avg estimate error (${du()})</span></div>
    </div>
    ${acc.first != null && acc.n >= 6 ? `<p style="margin-top:8px">Estimate error: <b>${fd(acc.first)}</b> on your first confirmed shots → <b class="${acc.recent <= acc.first ? 'under' : 'over'}">${fd(acc.recent)}</b> on the most recent.</p>` : ''}
    <p class="mut small" style="margin-top:8px">${cor.off ? 'Adjustments from your marked shots are turned off (Setup → Calibration).' : cor.n ? `Camera model correction from ${cor.n} confirmed camera shots: distance ×${cor.distRatio.toFixed(2)}, direction ${cor.angBias >= 0 ? '+' : ''}${cor.angBias.toFixed(1)}°.` : 'No confirmed camera shots yet — confirm where tracked shots finish to calibrate the camera model.'} ${str.n ? `Your distances run ${Math.round(str.value * 100)}% of the baseline for your skill setting; this is applied to clubs you haven't hit yet.` : ''}</p></div>`;
  $('#cdist', v).onchange = (e) => { const x = parseFloat(e.target.value); if (x > 0) { caddieDist = fromU(x); renderInsights(); } };
  const up = $('#usepin', v); if (up) up.onclick = () => { caddieDist = null; renderInsights(); };
}

// ---- Setup ------------------------------------------------------------------
// ---- Calibration: marked landings -> corrections + exportable test data ----------
function calibCard() {
  const s = S.settings, all = labelledShots(S), cam = labelledShots(S, { cameraOnly: true }), cor = corrections(S), d = describeCor(cor);
  const since = s.corrSince ? cam.filter((x) => (x.actual.at || x.ts) >= s.corrSince).length : cam.length;
  const rounds = S.rounds.filter((r) => all.some((x) => x.roundId === r.id)).sort((a, b) => b.ts - a.ts);
  return `<div class="card"><h2>Calibration</h2>
    <p class="mut small">After tracking a shot, tell the app where it really landed (Track → <i>Where did it really land?</i>). ${cam.length} tracked shot${cam.length === 1 ? '' : 's'} marked so far${s.corrSince ? `, ${since} since you started again` : ''}.</p>
    <label class="f"><span>Use my marked shots to adjust estimates</span><select id="useCor"><option value="1" ${s.useCorrections !== false ? 'selected' : ''}>On</option><option value="0" ${s.useCorrections === false ? 'selected' : ''}>Off (camera only)</option></select></label>
    ${s.useCorrections !== false && cor.n ? `<p class="small">Overall (all clubs): your ball ${d.dist}; direction ${d.dir}. Each club also learns its own — see it on the club in Bag.</p>` : ''}
    <div class="row wrap" style="margin-top:6px"><button class="btn" id="lblc" ${all.length ? '' : 'disabled'}>Save as spreadsheet (CSV)</button><button class="btn" id="lblj" ${all.length ? '' : 'disabled'}>Full data for re-testing (JSON)</button></div>
    ${rounds.length ? `<label class="f" style="margin-top:8px"><span>One round</span><select id="lblr" style="width:100%">${rounds.map((r) => `<option value="${esc(r.id)}">${new Date(r.ts).toLocaleDateString()} · ${esc(r.course?.name || 'Round')} · ${all.filter((x) => x.roundId === r.id).length} marked</option>`).join('')}</select></label><button class="btn" id="lblrgo">Export this round (CSV)</button>` : ''}
    <p class="mut small" style="margin-top:8px">Includes a small picture and the camera info for each shot (${all.length} in total), for checking the tracker's accuracy.</p>
    ${cam.length ? '<button class="btn link" id="corReset">Start the adjustments again…</button>' : ''}</div>`;
}
function wireCalib(v) {
  const s = S.settings, ex = async (opts) => { const n = await downloadLabelled(S, opts); toast(n ? `Exported ${n} shot${n === 1 ? '' : 's'}` : 'No marked shots to export'); };
  $('#useCor', v).onchange = (e) => { s.useCorrections = e.target.value === '1'; changed(); };
  const j = $('#lblj', v); if (j) j.onclick = () => ex({ format: 'json' });
  const c = $('#lblc', v); if (c) c.onclick = () => ex({ format: 'csv' });
  const r = $('#lblrgo', v); if (r) r.onclick = () => ex({ roundId: $('#lblr', v).value, format: 'csv' });
  const z = $('#corReset', v); if (z) z.onclick = () => { if (!confirm('Start the adjustments again from now? Your marked shots stay saved and still count for club distances and export.')) return; s.corrSince = Date.now(); changed(); toast('Adjustments start again from your next marked shot'); };
}

export function renderSettings() {
  const v = $('#view-settings'), s = S.settings;
  const sel = (id, opts, cur) => `<select id="${id}">${opts.map(([val, n]) => `<option value="${val}" ${String(val) === String(cur) ? 'selected' : ''}>${n}</option>`).join('')}</select>`;
  v.innerHTML = `
  <div class="card"><h2>You</h2><div class="grid2">
    <label class="f"><span>Units</span>${sel('units', [['yd', 'Yards / mph'], ['m', 'Metres / km/h']], s.units)}</label>
    <label class="f"><span>You play</span>${sel('hand', [['R', 'Right-handed'], ['L', 'Left-handed']], s.hand)}</label></div>
    <label class="f"><span>Starting point for distances (the app replaces this with your real numbers as you log shots)</span>${sel('skill', [['beginner', 'Newer golfer — 7 iron ≈ 105 yd, driver ≈ 170'], ['average', 'Average golfer — 7 iron ≈ 138 yd, driver ≈ 213'], ['good', 'Low handicap — 7 iron ≈ 155 yd, driver ≈ 240'], ['elite', 'Elite / tour — 7 iron ≈ 177 yd, driver ≈ 280']], s.skill)}</label>
    <label class="f"><span>GPS</span>${sel('useGps', [['1', 'On — use my location on the course'], ['0', 'Off — I will place myself on the map']], s.useGps ? 1 : 0)}</label></div>
  <div class="card"><h2>Display &amp; alerts</h2><div class="grid2">
    <label class="f" style="grid-column:1/-1"><span>Theme</span>${sel('theme', [['dark', 'Dark'], ['sun', 'Sunlight (high contrast)']], s.theme || 'dark')}</label>
    <label class="f"><span>Capture alerts</span>${sel('cues', [['both', 'Sound + vibration'], ['vib', 'Vibration only'], ['sound', 'Sound only'], ['off', 'Off']], s.cues || 'both')}</label></div></div>
  <div class="card"><h2>Camera position</h2><p class="mut small">The tracker turns pixels into speeds and angles using where the phone is. Measure roughly — a pace is about 0.9 m.</p><div class="grid2">
    <label class="f"><span>Phone to ball (m)</span><input type="number" id="camDist" value="${s.camDist}" min="1" max="15" step="0.1"></label>
    <label class="f"><span>Lens height above ground (m)</span><input type="number" id="camHeight" value="${s.camHeight}" min="0.05" max="3" step="0.05"></label>
    <label class="f"><span>Lens</span>${sel('eqFocal', [[13, 'Ultra-wide (0.5×)'], [24, 'Main, wide (24 mm)'], [26, 'Main (1×, 26 mm)'], [52, '2× tele'], [77, '3× tele']], s.eqFocal)}</label>
    <label class="f"><span>Analysis detail</span>${sel('procLong', [[640, 'Fast'], [960, 'Balanced'], [1280, 'Detailed (newer phones)']], s.procLong)}</label></div></div>
  ${calibCard()}
  <div class="card"><h2>Your data</h2><p class="mut small">Everything is stored on this device only. ${S.shots.length} shots, ${S.rounds.length} rounds.</p>
    <div class="row wrap"><button class="btn" id="exp">Export backup</button><button class="btn" id="imp">Import backup</button><button class="btn bad" id="reset">Erase everything</button></div><input type="file" id="impf" accept="application/json" hidden></div>
  <p class="mut small center">Maps: Esri World Imagery · Course data © OpenStreetMap contributors · Weather: Open-Meteo</p>`;
  const bind = (id, fn) => ($('#' + id, v).onchange = (e) => { fn(e.target.value); changed(); });
  bind('units', (x) => (s.units = x)); bind('hand', (x) => (s.hand = x)); bind('skill', (x) => (s.skill = x));
  bind('useGps', (x) => { s.useGps = x === '1'; if (s.useGps) startGps(); else stopGps(); });
  bind('camDist', (x) => (s.camDist = Math.min(15, Math.max(1, parseFloat(x) || 3)))); bind('camHeight', (x) => (s.camHeight = Math.min(3, Math.max(0.05, parseFloat(x) || 1))));
  bind('theme', (x) => applyTheme(x)); bind('cues', (x) => (s.cues = x));
  bind('eqFocal', (x) => (s.eqFocal = +x)); bind('procLong', (x) => (s.procLong = +x));
  wireCalib(v);
  $('#exp', v).onclick = () => { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([JSON.stringify(S)], { type: 'application/json' })); a.download = `caddie-cam-backup-${new Date().toISOString().slice(0, 10)}.json`; a.click(); };
  $('#imp', v).onclick = () => $('#impf', v).click();
  $('#impf', v).onchange = async (e) => {
    try { const j = JSON.parse(await e.target.files[0].text()); if (!Array.isArray(j.shots) || !Array.isArray(j.clubs)) throw new Error('not a Caddie Cam backup'); if (!confirm(`Replace current data with this backup (${j.shots.length} shots)?`)) return; const d = defaults(); for (const k of Object.keys(S)) delete S[k]; Object.assign(S, d, j, { settings: { ...d.settings, ...(j.settings || {}) } }); saveNow(S); location.reload(); } catch (err) { toast('Import failed: ' + err.message); }
  };
  $('#reset', v).onclick = () => { if (!confirm('Erase all shots, rounds and settings on this device?')) return; for (const k of Object.keys(S)) delete S[k]; Object.assign(S, defaults()); saveNow(S); location.reload(); };
}
