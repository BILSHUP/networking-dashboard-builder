// Play tab: course lobby, GPS map, shot logging, scoring.
import { S, $, $$, esc, toast, sheet, pressable, on, emit, changed, live, round, curHole, holeShots, startRound, endRound, holeScore, roundTotals, curPos, setActual, addShot, deleteShot, pendingShot, clubById, activeClubs, fd, fdn, du, fside, fspeed, toU, fromU, courseApi, dist, bearing, offset, gpsOnce, refreshWeather, envFor, startGps } from './core.js';
import { recommend } from './learn.js';
import { SHAPE_NAMES, CONTACT_NAMES, CONTACT_LABEL } from './tips.js';
import { greenDistances } from './course.js';
import { labelledShots, downloadLabelled, isConfirmed, shownTotal } from './calib.js';

const view = () => $('#view-play');
let map, mapEl, lay, mode = null, measure = null, fitted = null;
const L = () => window.L;

// ---- lobby ------------------------------------------------------------------
function renderLobby() {
  const v = view(); v.classList.remove('round'); mode = 'lobby';
  const rounds = [...S.rounds].sort((a, b) => b.ts - a.ts).slice(0, 12);
  v.innerHTML = `
  <div class="card"><h2>Start a round</h2>
    <p class="mut small">Pick a course to get the satellite map, distances to the green and shot-by-shot tracking.</p>
    <button id="near" class="btn pri block">📍 Find courses near me</button>
    <div class="row" style="margin-top:8px"><input type="search" id="q" placeholder="Search course name or town" enterkeyhint="search"><button id="go" class="btn">Search</button></div>
    <div id="results" class="list" style="margin-top:6px"></div>
    <button id="nocourse" class="btn block" style="margin-top:8px">Play without a course map</button>
  </div>
  <div class="card"><h2>Rounds</h2>${rounds.length ? `<div class="list">${rounds.map((r) => { const t = roundTotals(r); return `<div data-r="${r.id}"><div class="grow"><b>${esc(r.course?.name || 'Unmapped round')}</b><div class="mut small">${new Date(r.ts).toLocaleDateString()} · ${t.played} holes</div></div><b>${t.strokes || '–'}</b><span class="${t.diff <= 0 ? 'under' : 'over'}">${t.played ? (t.diff > 0 ? '+' : '') + t.diff : ''}</span></div>`; }).join('')}</div>` : '<p class="mut">No rounds yet. Range sessions on the Track tab still build your club distances.</p>'}</div>`;
  const res = $('#results', v);
  const show = (list) => {
    res.innerHTML = list.length ? list.slice(0, 15).map((c, i) => `<div data-i="${i}"><div class="grow"><b>${esc(c.name)}</b><div class="mut small">${c.dist != null ? fd(c.dist) + ' away' : esc(c.sub || '')}</div></div><span>›</span></div>`).join('') : '<p class="mut" style="padding:8px 0">No golf courses found. Try a different search, or play without a map.</p>';
    $$('[data-i]', res).forEach((el) => pressable(el, () => pick(list[+el.dataset.i])));
  };
  const busy = (t) => (res.innerHTML = `<p class="mut" style="padding:8px 0">${t}</p>`);
  $('#near', v).onclick = async () => {
    busy('Getting your location…');
    try { const p = await gpsOnce(); busy('Searching for courses…'); show(await courseApi.coursesNear(p)); } catch (e) { busy(esc('Could not search: ' + e.message)); }
  };
  const search = async () => {
    const q = $('#q', v).value.trim(); if (!q) return;
    busy('Searching…');
    try { show(await courseApi.searchCourses(q)); } catch (e) { busy(esc('Search failed: ' + e.message)); }
  };
  $('#go', v).onclick = search; $('#q', v).onkeydown = (e) => { if (e.key === 'Enter') search(); };
  $('#nocourse', v).onclick = () => { startRound(null, null); toast('Tap the map to set the pin for each hole.'); };
  $$('[data-r]', v).forEach((el) => pressable(el, () => scorecard(S.rounds.find((r) => r.id === el.dataset.r))));
  async function pick(c) {
    busy(`Loading ${esc(c.name)}…`);
    let parsed = null;
    try { parsed = await courseApi.loadCourse(c); } catch (e) { toast('Could not load course details — using the satellite map only.'); }
    startRound(c, parsed);
    if (!parsed?.holes?.length) toast('This course has no hole-by-hole data yet. Tap the map to set each pin.', 5000);
  }
}

// ---- map --------------------------------------------------------------------
function ensureMap() {
  if (map) return;
  mapEl = document.createElement('div'); mapEl.id = 'map';
  map = L().map(mapEl, { zoomControl: false, maxZoom: 20, zoomSnap: 0.25 });
  L().tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', { maxNativeZoom: 19, maxZoom: 20, attribution: 'Imagery © Esri, Maxar, Earthstar Geographics · Course data © OpenStreetMap contributors' }).addTo(map);
  lay = { course: L().layerGroup().addTo(map), hole: L().layerGroup().addTo(map), me: L().layerGroup().addTo(map), measure: L().layerGroup().addTo(map) };
  map.setView([39.5, -98.35], 4);
  map.on('click', (e) => { measure = { lat: e.latlng.lat, lng: e.latlng.lng }; drawMeasure(true); });
}
const ll = (p) => [p.lat, p.lng];
const icon = (html, size = 22) => L().divIcon({ html, className: '', iconSize: [size, size], iconAnchor: [size / 2, size / 2] });
const tip = (layer, text) => layer.bindTooltip(text, { permanent: true, direction: 'center', className: 'dl' });

function drawCourse() {
  lay.course.clearLayers();
  const f = round()?.feats; if (!f) return;
  const poly = (list, style) => list.forEach((pts) => L().polygon(pts.map(ll), { weight: 1, interactive: false, ...style }).addTo(lay.course));
  poly(f.fairway, { color: '#b8f5b0', fillOpacity: 0.06, opacity: 0.5 });
  poly(f.water, { color: '#5fb4ff', fillOpacity: 0.25 });
  poly(f.bunker, { color: '#e8d5a0', fillOpacity: 0.3 });
  poly(f.tee, { color: '#ffffff', fillOpacity: 0.12, opacity: 0.6 });
  poly(f.green, { color: '#7CFC8A', fillOpacity: 0.18, weight: 2 });
}

function drawHole() {
  lay.hole.clearLayers();
  const r = round(), h = curHole(r); if (!r || !h) return;
  if (h.line) L().polyline(h.line.map(ll), { color: '#fff', weight: 1, opacity: 0.45, dashArray: '4 8', interactive: false }).addTo(lay.hole);
  if (h.pin) {
    const m = L().marker(ll(h.pin), { icon: L().divIcon({ html: '<div class="flag">⛳</div>', className: '', iconSize: [26, 26], iconAnchor: [8, 24] }), draggable: true, zIndexOffset: 500 }).addTo(lay.hole);
    m.on('dragend', () => { const p = m.getLatLng(); h.pin = { lat: p.lat, lng: p.lng }; changed(); toast('Pin moved'); });
  }
  const shots = holeShots(r, h.n), pend = pendingShot();
  shots.forEach((s, i) => {
    if (!s.start) return;
    const ok = isConfirmed(s), end = ok && s.actual.lat != null ? s.actual : s.predicted?.lat != null ? s.predicted : null;
    L().marker(ll(s.start), { icon: icon(`<div class="dot">${i + 1}</div>`), interactive: true }).addTo(lay.hole).on('click', () => shotSheet(s));
    if (!end) return;
    const line = L().polyline([ll(s.start), ll(end)], { color: ok ? '#ffffff' : '#ffc24d', weight: 2.5, dashArray: ok ? null : '6 6', interactive: false }).addTo(lay.hole);
    tip(line, fdn(dist(s.start, end)));
    if (s === pend) {
      const ring = [];
      for (let a = 0; a < 360; a += 15) ring.push(ll(offset(s.start, s.aim, s.predicted.total + 1.5 * s.predicted.sdAlong * Math.cos((a * Math.PI) / 180), s.predicted.lateral + 1.5 * s.predicted.sdLat * Math.sin((a * Math.PI) / 180))));
      L().polygon(ring, { color: '#ffc24d', weight: 1, fillOpacity: 0.18, interactive: false }).addTo(lay.hole);
      const m = L().marker(ll(end), { icon: icon('<div class="dot pred">?</div>', 26), draggable: true, zIndexOffset: 800 }).addTo(lay.hole);
      m.on('dragend', () => { const p = m.getLatLng(); setActual(s, { lat: p.lat, lng: p.lng }, 'drag'); changed(); toast('Landing spot saved — model updated'); });
    }
  });
  drawMe();
}

function drawMe() {
  if (!lay) return;
  lay.me.clearLayers();
  const p = curPos(), h = curHole();
  if (!p) return;
  if (p.src === 'gps' && p.acc) L().circle(ll(p), { radius: Math.min(p.acc, 60), color: '#5fb4ff', weight: 1, fillOpacity: 0.1, interactive: false }).addTo(lay.me);
  L().marker(ll(p), { icon: icon('<div class="dot me"></div>', 16), interactive: false, zIndexOffset: 300 }).addTo(lay.me);
  if (h?.pin) L().polyline([ll(p), ll(h.pin)], { color: '#5fb4ff', weight: 1.5, opacity: 0.8, interactive: false }).addTo(lay.me);
}

function drawMeasure(openPopup) {
  lay.measure.clearLayers();
  if (!measure) return;
  const p = curPos(), h = curHole(), pend = pendingShot();
  const m = L().marker(ll(measure), { icon: icon('<div class="dot meas"></div>', 22) }).addTo(lay.measure);
  if (p) tip(L().polyline([ll(p), ll(measure)], { color: '#fff', weight: 2, dashArray: '2 6' }).addTo(lay.measure), fdn(dist(p, measure)));
  if (h?.pin) tip(L().polyline([ll(measure), ll(h.pin)], { color: '#fff', weight: 2, dashArray: '2 6' }).addTo(lay.measure), fdn(dist(measure, h.pin)));
  const el = document.createElement('div');
  el.innerHTML = `<div class="row wrap" style="gap:6px">${pend ? '<button class="btn sm pri" data-a="land">Ball finished here</button>' : ''}<button class="btn sm" data-a="pin">Move pin here</button><button class="btn sm" data-a="me">I'm here</button><button class="btn sm" data-a="x">Clear</button></div>`;
  el.onclick = (e) => {
    const a = e.target.dataset.a; if (!a) return;
    const pt = measure; measure = null; map.closePopup();
    if (a === 'land' && pend) { setActual(pend, pt, 'tap'); toast('Landing spot saved — model updated'); }
    if (a === 'pin') { h.pin = pt; fitted = null; }
    if (a === 'me') { round().manualPos = { ...pt, sticky: true }; }
    changed(); drawMeasure();
  };
  m.bindPopup(el, { closeButton: false, offset: [0, -6] });
  if (openPopup) m.openPopup();
}

function fitHole(force) {
  const r = round(), h = curHole(r); if (!map || !r) return;
  const key = r.id + ':' + r.hole + ':' + !!h.pin;
  if (!force && fitted === key) return;
  const pts = [];
  if (h.tee) pts.push(h.tee); if (h.pin) pts.push(h.pin);
  const p = curPos(); if (p && (!h.pin || dist(p, h.pin) < 900)) pts.push(p);
  for (const s of holeShots(r, h.n)) { if (s.start) pts.push(s.start); if (s.actual?.lat != null) pts.push(s.actual); else if (s.predicted?.lat != null) pts.push(s.predicted); }
  if (pts.length >= 2) map.fitBounds(pts.map(ll), { padding: [45, 45], maxZoom: 19 });
  else if (pts.length === 1) map.setView(ll(pts[0]), 17);
  else if (r.course?.center) map.setView(ll(r.course.center), 16);
  else return; // nothing known yet; try again when GPS arrives
  fitted = key;
}

// ---- round screen -----------------------------------------------------------
function renderRound() {
  const v = view(), r = round();
  if (mode !== 'round:' + r.id) {
    mode = 'round:' + r.id; v.classList.add('round'); fitted = null;
    v.innerHTML = `<div class="holebar"></div><div style="flex:1;position:relative;display:flex;min-height:0" id="mapwrap"><button class="mapbtn" id="recenter" style="top:10px" title="Fit hole" aria-label="Fit hole">⤢</button><button class="mapbtn" id="locate" style="top:58px" title="My location" aria-label="My location"><span aria-hidden="true">📍</span></button></div><div class="playpanel"></div>`;
    ensureMap();
    $('#mapwrap', v).prepend(mapEl);
    $('#recenter', v).onclick = () => fitHole(true);
    $('#locate', v).onclick = () => { if (r.manualPos) { r.manualPos = null; changed(); } const p = live.gps; if (p) map.setView(ll(p), Math.max(map.getZoom(), 17)); else toast(S.settings.useGps ? 'Waiting for GPS…' : 'GPS is off in Setup.'); };
    drawCourse();
    startGps();
  }
  setTimeout(() => { map.invalidateSize(); fitHole(); }, 30);
  updateBar(); updatePanel(); drawHole(); drawMeasure();
  const c = curPos() || r.course?.center; if (c) refreshWeather(c);
}

function updateBar() {
  const r = round(), h = curHole(r); if (!r) return;
  const p = curPos(), t = roundTotals(r);
  const g = p && h.pin ? greenDistances(p, h) : null;
  $('.holebar', view()).innerHTML = `
    <button class="nav" id="prev" aria-label="Previous hole">‹</button>
    <div class="grow"><div class="hno">Hole ${h.n} <button class="chip ghost sm" id="par" style="padding:2px 8px;font-size:12px">Par ${h.par}</button></div>
      <div class="mut small">${esc(r.course?.name || 'Unmapped round')}${t.played ? ` · ${t.strokes} (${t.diff > 0 ? '+' : ''}${t.diff})` : ''}</div></div>
    <div class="fcb">${g ? `<div class="c">${fdn(g.center)}</div><div class="fb">${g.front != null ? `F ${fdn(g.front)}<br>B ${fdn(g.back)}` : du() + '<br>to pin'}</div>` : `<div class="fb">${h.pin ? 'no position' : 'tap map to<br>set the pin'}</div>`}</div>
    <button class="nav" id="next" aria-label="Next hole">›</button>`;
  const go = (d) => { r.hole = (r.hole + d + r.holes.length) % r.holes.length; r.manualPos = null; measure = null; fitted = null; changed(); };
  $('#prev').onclick = () => go(-1); $('#next').onclick = () => go(1);
  $('#par').onclick = () => { h.par = h.par >= 5 ? 3 : h.par + 1; changed(); };
}

function caddie() {
  const p = curPos(), h = curHole();
  if (!p || !h?.pin) return null;
  const d = dist(p, h.pin);
  if (d < 25) return null;
  return { d, recs: recommend(S, d, envFor(bearing(p, h.pin))) };
}

function updatePanel() {
  const r = round(), h = curHole(r); if (!r) return;
  const shots = holeShots(r, h.n), pend = pendingShot(), sc = holeScore(r, h), cd = caddie();
  $('.playpanel', view()).innerHTML = `
    ${pend ? `<div class="banner"><b>Where did it finish?</b> Estimated ${fd(pend.predicted.total)}, ${fside(pend.predicted.lateral)}. Drag the <b style="color:var(--warn)">?</b> marker, or just walk to your ball — your next shot records the real spot.<div class="row" style="margin-top:6px"><button class="btn sm pri" id="atball">I'm at my ball</button><button class="btn sm" id="okpred">Estimate is right</button></div></div>` : ''}
    <div class="chips" style="margin-bottom:8px">
      ${cd ? `<button class="chip rec" id="cad">🧢 ${esc(cd.recs[0].club.name)} for ${fd(cd.d)}</button>` : ''}
      ${shots.map((s, i) => `<button class="chip" data-s="${s.id}">${i + 1} · ${esc(clubById(s.clubId)?.name || '?')} ${fdn(shownTotal(s))}${isConfirmed(s) ? '' : '?'}</button>`).join('')}
      ${shots.length ? '' : '<span class="mut small" style="padding:6px 2px">No shots on this hole yet</span>'}
    </div>
    <div class="row">
      <button class="btn pri grow" id="track">🎥 Track</button>
      <button class="btn grow" id="log">＋ Log shot</button>
      <button class="btn" id="score">${sc.strokes ? 'Score ' + sc.strokes : 'Score'}</button>
      <button class="btn" id="more" aria-label="More">⋯</button>
    </div>`;
  const v = view();
  $('#track', v).onclick = () => emit('goto', 'track');
  $('#log', v).onclick = () => logSheet();
  $('#score', v).onclick = scoreSheet;
  $('#more', v).onclick = moreSheet;
  if (cd) $('#cad', v).onclick = () => caddieSheet(cd);
  $$('[data-s]', v).forEach((b) => (b.onclick = () => shotSheet(S.shots.find((s) => s.id === b.dataset.s))));
  if (pend) {
    $('#atball', v).onclick = async () => { try { const p = live.gps || (await gpsOnce()); setActual(pend, p, 'gps'); changed(); toast('Landing spot saved from GPS — model updated'); } catch (e) { toast(e.message); } };
    $('#okpred', v).onclick = () => { setActual(pend, pend.predicted, 'confirm'); pend.actual.excluded = true; changed(); };
  }
}

const chipset = (name, items, cur, label = (x) => x) => `<div class="chips wrap" data-set="${name}">${items.map((x) => `<button class="chip ${x === cur ? 'on' : ''}" aria-pressed="${x === cur}" data-v="${esc(x)}">${esc(label(x))}</button>`).join('')}</div>`;
function wireChips(el, state) {
  $$('[data-set]', el).forEach((set) => set.addEventListener('click', (e) => {
    const b = e.target.closest('[data-v]'); if (!b) return;
    const k = set.dataset.set, v = b.dataset.v;
    state[k] = state[k] === v && set.dataset.opt != null ? null : v;
    $$('[data-v]', set).forEach((x) => { x.classList.toggle('on', x.dataset.v === state[k]); x.setAttribute('aria-pressed', String(x.dataset.v === state[k])); });
  }));
}
export { chipset, wireChips };

export function logSheet() {
  const cd = caddie();
  const st = { club: cd ? cd.recs[0].club.id : S.lastClubId, shape: 'straight', contact: 'solid', swing: 'full' };
  if (!clubById(st.club)?.enabled) st.club = activeClubs()[0]?.id;
  const el = sheet(`<h2>Log a shot</h2>
    <label class="f"><span>Club</span>${chipset('club', activeClubs().map((c) => c.id), st.club, (id) => clubById(id).name)}</label>
    <label class="f"><span>Swing</span>${chipset('swing', ['full', 'partial'], st.swing, (x) => (x === 'full' ? 'Full swing' : 'Partial / chip / pitch'))}</label>
    <label class="f"><span>Ball flight</span>${chipset('shape', SHAPE_NAMES, st.shape)}</label>
    <label class="f"><span>Contact</span>${chipset('contact', CONTACT_NAMES, st.contact, (x) => CONTACT_LABEL[x] || x)}</label>
    <button class="btn pri block" id="save">Save shot</button>
    <p class="mut small" style="margin-top:8px">The app estimates the landing spot from your history with this club. Confirm the real spot on the map to make the estimates smarter.</p>`);
  wireChips(el, st);
  $('#save', el).onclick = () => { addShot({ clubId: st.club, source: 'manual', shape: st.shape, contact: st.contact, swing: st.swing }); el.close(); if (!curPos()) toast('Shot logged. Turn on GPS or tap the map to place shots.'); };
}

export function shotSheet(s) {
  if (!s) return;
  const c = clubById(s.clubId), L0 = s.launch, k = du() === 'm' ? 1 : 0.9144;
  // a mark may confirm only the distance or only the direction: leave the unknown half blank, never pre-fill a guess
  const dOk = isConfirmed(s), lOk = !!s.actual && s.actual.dirKnown !== false;
  const d0 = dOk ? fdn(s.actual.total) : '', l0 = lOk ? String(Math.abs(Math.round((s.actual.lateral || 0) / k))) : '', side0 = lOk && Math.round((s.actual.lateral || 0) / k) ? (s.actual.lateral < 0 ? 'L' : 'R') : null;
  const how = s.actual?.src === 'calib' ? { eye: 'your eyes', rangefinder: 'a rangefinder / GPS', monitor: 'a launch monitor' }[s.actual.how] : null;
  const el = sheet(`<h2>${esc(c?.name || 'Shot')} <span class="mut small">${new Date(s.ts).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}</span></h2>
    <div class="grid3" style="margin-bottom:10px">
      <div class="metric"><b>${fdn(s.predicted?.total)}</b><span>estimated ${du()}</span></div>
      <div class="metric"><b>${dOk ? fdn(s.actual.total) : '–'}</b><span>actual ${du()}</span></div>
      <div class="metric"><b>${lOk ? fside(s.actual.lateral).replace(' ' + du(), '') : '–'}</b><span>offline</span></div>
    </div>
    ${L0 ? `<p class="mut small">Camera: ${fspeed(L0.ballSpeed)} ball speed · ${L0.vla.toFixed(1)}° launch · ${Math.abs(L0.hla).toFixed(1)}° ${L0.hla >= 0 ? 'right' : 'left'}</p>` : ''}
    <label class="f"><span>Ball flight</span>${chipset('shape', SHAPE_NAMES, s.shape)}</label>
    <label class="f"><span>Contact</span>${chipset('contact', CONTACT_NAMES, s.contact, (x) => CONTACT_LABEL[x] || x)}</label>
    <div class="grid2"><label class="f"><span>Actual distance (${du()})</span><input type="number" id="ad" inputmode="numeric" value="${d0}" placeholder="e.g. 150"></label>
    <div class="f"><span class="mut" style="display:block;font-size:12.5px;margin-bottom:3px">Offline (${du()})</span><div class="row"><input type="number" id="al" inputmode="decimal" min="0" value="${l0}" placeholder="e.g. 5" style="width:6em">${chipset('side', ['L', 'R'], side0, (x) => (x === 'L' ? 'Left' : 'Right'))}</div></div></div>
    ${how ? `<p class="mut small">Marked from ${how}${s.actual.carry ? ` · carry ${fd(s.actual.carry)}` : ''}. Clear a box to un-confirm it.</p>` : ''}
    <div class="row"><button class="btn pri grow" id="save">Save</button><button class="btn bad" id="del">Delete shot</button></div>`);
  const st = { shape: s.shape, contact: s.contact, side: side0 };
  wireChips(el, st);
  $('#save', el).onclick = () => {
    s.shape = st.shape; s.contact = st.contact;
    const adv = $('#ad', el).value.trim(), alv = $('#al', el).value.trim(), ad = parseFloat(adv), al = parseFloat(alv);
    if ((adv && !(ad > 0)) || (alv && !(al >= 0))) return toast('Check the numbers');
    if (al > 0 && !st.side) return toast('Say whether it finished left or right');
    const dEdit = adv !== d0, lEdit = alv !== l0 || (al > 0 && st.side !== side0);
    if (dEdit || lEdit) {
      // update only the half that was edited; keep what the mark already knew (carry, source, tap) for the rest
      const a = { ...(s.actual || {}) }; delete a.lat; delete a.lng; delete a.excluded;
      let distKnown = dOk, dirKnown = lOk;
      if (dEdit) { distKnown = !!adv; a.total = distKnown ? ad * k : s.predicted?.total ?? 0; a.carry = null; a.totalFrom = distKnown ? 'typed' : 'estimate'; }
      else if (!dOk) a.total = s.predicted?.total ?? 0;
      if (lEdit) { dirKnown = !!alv; a.lateral = dirKnown ? al * k * (st.side === 'L' ? -1 : 1) : s.predicted?.lateral ?? 0; delete a.tapAngle; }
      else if (!lOk) a.lateral = s.predicted?.lateral ?? 0;
      if (!distKnown && !dirKnown) s.actual = null;
      else {
        s.actual = { ...a, src: a.src === 'calib' ? 'calib' : 'typed', at: Date.now(), distKnown, dirKnown };
        if (distKnown && s.start && s.aim != null) Object.assign(s.actual, offset(s.start, s.aim, s.actual.total, s.actual.lateral));
      }
    }
    changed(); el.close();
  };
  $('#del', el).onclick = () => { deleteShot(s.id); el.close(); };
}

function caddieSheet(cd) {
  const env = live.wx, e0 = cd.recs[0].exp;
  sheet(`<h2>Caddie: ${fd(cd.d)} to the pin</h2>
    ${env && Math.abs(e0.playsFactor - 1) > 0.015 ? `<p class="mut small">Conditions make shots travel about ${Math.round(Math.abs(e0.playsFactor - 1) * 100)}% ${e0.playsFactor > 1 ? 'further' : 'shorter'} than normal right now.</p>` : ''}
    <div class="list">${cd.recs.slice(0, 4).map((x, i) => `<div style="cursor:default"><div class="grow"><b>${i === 0 ? '✅ ' : ''}${esc(x.club.name)}</b><div class="mut small">${x.exp.source === 'model' ? 'model estimate — no shots logged yet' : `your ${x.exp.n} shots`} · typical spread ±${fdn(x.exp.sd)}${Math.abs(x.exp.latMean) > 4 ? ` · tends ${fside(x.exp.latMean)}` : ''}</div></div><div class="right"><b>${fd(x.exp.total)}</b><div class="small ${Math.abs(x.miss) < x.exp.sd ? 'under' : 'over'}">${x.miss > 0 ? '+' : ''}${fdn(x.miss)}</div></div></div>`).join('')}</div>`);
}

function scoreSheet() {
  const r = round(), h = curHole(r);
  const el = sheet('<div id="sc"></div>');
  const draw = () => {
    const sc = holeScore(r, h), d = sc.strokes ? sc.strokes - h.par : null;
    $('#sc', el).innerHTML = `<h2>Hole ${h.n} · Par ${h.par}</h2>
      <div class="row between" style="margin-bottom:12px"><div>Putts</div><div class="stepper"><button data-k="putts" data-d="-1">−</button><b>${sc.putts}</b><button data-k="putts" data-d="1">+</button></div></div>
      <div class="row between" style="margin-bottom:12px"><div>Penalty strokes</div><div class="stepper"><button data-k="pen" data-d="-1">−</button><b>${sc.pen}</b><button data-k="pen" data-d="1">+</button></div></div>
      <div class="row between" style="margin-bottom:6px"><div><b>Strokes</b><div class="mut small">${sc.manual ? 'entered by hand' : `${sc.shots} tracked + putts + penalties`}</div></div><div class="stepper"><button data-k="strokes" data-d="-1">−</button><b>${sc.strokes ?? '–'}</b><button data-k="strokes" data-d="1">+</button></div></div>
      <p class="center ${d != null && d <= 0 ? 'under' : 'over'}">${d == null ? '' : d === 0 ? 'Par' : d === -1 ? 'Birdie' : d === -2 ? 'Eagle' : d === 1 ? 'Bogey' : d === 2 ? 'Double bogey' : (d > 0 ? '+' : '') + d}</p>
      <div class="row"><button class="btn grow" id="done">Done</button><button class="btn pri grow" id="nexth">Next hole ›</button></div>`;
    $$('[data-k]', el).forEach((b) => (b.onclick = () => {
      const s = (r.scores[h.n] ||= {}), k = b.dataset.k, dlt = +b.dataset.d;
      if (k === 'strokes') { const v = Math.max(0, (s.strokes ?? sc.strokes ?? h.par) + dlt); s.strokes = v || undefined; }
      else s[k] = Math.max(0, (s[k] || 0) + dlt);
      changed(); draw();
    }));
    $('#done', el).onclick = el.close;
    $('#nexth', el).onclick = () => { r.hole = (r.hole + 1) % r.holes.length; r.manualPos = null; measure = null; fitted = null; changed(); el.close(); };
  };
  draw();
}

export function scorecard(r) {
  if (!r) return;
  const t = roundTotals(r);
  const row = (h) => { const s = holeScore(r, h), d = s.strokes ? s.strokes - h.par : null; return `<tr><td>${h.n}</td><td>${h.par}</td><td class="${d == null ? '' : d < 0 ? 'under' : d > 0 ? 'over' : ''}">${s.strokes ?? '·'}</td><td>${s.strokes ? s.putts : '·'}</td><td>${S.shots.filter((x) => x.roundId === r.id && x.hole === h.n).length || '·'}</td></tr>`; };
  const el = sheet(`<h2>${esc(r.course?.name || 'Round')}</h2><p class="mut small">${new Date(r.ts).toLocaleDateString()} · ${t.played} holes played${t.played ? ` · ${t.strokes} strokes (${t.diff > 0 ? '+' : ''}${t.diff}) · ${t.putts} putts` : ''}</p>
    <table class="sc"><tr><th>Hole</th><th>Par</th><th>Score</th><th>Putts</th><th>Shots tracked</th></tr>${r.holes.map(row).join('')}<tr><th>Total</th><th>${r.holes.reduce((a, h) => a + h.par, 0)}</th><th>${t.strokes || '·'}</th><th>${t.putts || '·'}</th><th></th></tr></table>
    ${(() => { const n = labelledShots(S, { roundId: r.id }).length; return n ? `<p class="mut small" style="margin-top:10px">${n} shot${n === 1 ? '' : 's'} in this round ${n === 1 ? 'has' : 'have'} a confirmed landing.</p><div class="row"><button class="btn grow" id="lblround">Marked shots (CSV)</button><button class="btn" id="lblroundj">JSON</button></div>` : ''; })()}
    <div class="row" style="margin-top:12px">${r.id === S.activeRoundId ? '' : (r.done ? '<button class="btn grow" id="resume">Resume round</button>' : '')}<button class="btn bad" id="delr">Delete round</button></div>`);
  const exr = async (format) => { const n = await downloadLabelled(S, { roundId: r.id, format }); toast(`Exported ${n} shot${n === 1 ? '' : 's'}`); };
  const lb = $('#lblround', el); if (lb) { lb.onclick = () => exr('csv'); $('#lblroundj', el).onclick = () => exr('json'); }
  const res = $('#resume', el); if (res) res.onclick = () => { r.done = false; S.activeRoundId = r.id; changed(); el.close(); };
  $('#delr', el).onclick = () => { if (!confirm('Delete this round and its shots?')) return; S.shots = S.shots.filter((s) => s.roundId !== r.id); S.rounds = S.rounds.filter((x) => x.id !== r.id); if (S.activeRoundId === r.id) S.activeRoundId = null; changed(); el.close(); };
}

function moreSheet() {
  const r = round();
  const el = sheet(`<h2>Round</h2><div class="list">
    <div id="card"><div class="grow">Scorecard</div>›</div>
    <div id="end"><div class="grow">Finish round</div>›</div></div>
    <p class="mut small" style="margin-top:10px"><b>Map tips:</b> tap anywhere to measure a lay-up (distance from you and on to the pin), move the pin, or mark where your ball finished. Drag the flag to today's pin position. Tap a numbered dot to edit that shot.</p>`);
  $('#card', el).onclick = () => { el.close(); scorecard(r); };
  $('#end', el).onclick = () => { el.close(); endRound(); scorecard(r); };
}

export function renderPlay() { if (round()) renderRound(); else renderLobby(); }
on('gps', () => { if (round() && !$('#view-play').hidden) { drawMe(); updateBar(); fitHole(); } });
on('wx', () => { if (round() && !$('#view-play').hidden) updatePanel(); });
