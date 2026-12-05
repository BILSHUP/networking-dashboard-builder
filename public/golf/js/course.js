// Course maps (OpenStreetMap via Overpass), course search (Nominatim) and weather (Open-Meteo).
// All three are free, key-less public services; results are cached on the device.
import { dist, centroid, bearing } from './geo.js';

const OVERPASS = ['https://overpass-api.de/api/interpreter', 'https://overpass.kumi.systems/api/interpreter'];

async function overpass(q) {
  let err;
  for (const url of OVERPASS) {
    try {
      const r = await fetch(url, { method: 'POST', body: 'data=' + encodeURIComponent(q), headers: { 'Content-Type': 'application/x-www-form-urlencoded' } });
      if (!r.ok) throw new Error('Overpass ' + r.status);
      return await r.json();
    } catch (e) { err = e; }
  }
  throw err;
}

/** Golf courses within radius metres. */
export async function coursesNear(pos, radius = 20000) {
  const j = await overpass(`[out:json][timeout:25];nwr["leisure"="golf_course"](around:${radius},${pos.lat},${pos.lng});out tags center bb 60;`);
  return j.elements.filter((e) => e.tags && (e.center || e.lat != null)).map((e) => {
    const c = e.center ? { lat: e.center.lat, lng: e.center.lon } : { lat: e.lat, lng: e.lon };
    const b = e.bounds ? [e.bounds.minlat, e.bounds.minlon, e.bounds.maxlat, e.bounds.maxlon] : [c.lat - 0.012, c.lng - 0.015, c.lat + 0.012, c.lng + 0.015];
    return { id: e.type[0] + e.id, name: e.tags.name || 'Unnamed course', center: c, bbox: b, dist: dist(pos, c) };
  }).sort((a, b) => a.dist - b.dist);
}

/** Search courses by name anywhere (Nominatim), then return in the same shape as coursesNear. */
export async function searchCourses(text) {
  const r = await fetch('https://nominatim.openstreetmap.org/search?format=jsonv2&limit=12&q=' + encodeURIComponent(/golf/i.test(text) ? text : text + ' golf'));
  if (!r.ok) throw new Error('Search failed ' + r.status);
  const j = await r.json();
  return j.filter((e) => e.type === 'golf_course' || /golf/i.test(e.display_name)).map((e) => {
    const bb = e.boundingbox.map(Number); // [s, n, w, e]
    return { id: (e.osm_type || 'x')[0] + e.osm_id, name: e.name || e.display_name.split(',')[0], sub: e.display_name.split(',').slice(1, 4).join(',').trim(), center: { lat: +e.lat, lng: +e.lon }, bbox: [bb[0], bb[2], bb[1], bb[3]] };
  });
}

const ring = (el) => (el.geometry || []).map((p) => ({ lat: p.lat, lng: p.lon }));

/** Parse Overpass golf features into holes + drawable shapes. Exported for tests. */
export function parseCourse(elements) {
  const feats = { green: [], tee: [], fairway: [], bunker: [], water: [] }, holeWays = [];
  for (const el of elements) {
    const g = el.tags && el.tags.golf, pts = ring(el);
    if (!g || pts.length < 2) continue;
    if (g === 'hole') holeWays.push({ el, pts });
    else if (g === 'green') feats.green.push(pts);
    else if (g === 'tee') feats.tee.push(pts);
    else if (g === 'fairway') feats.fairway.push(pts);
    else if (g === 'bunker') feats.bunker.push(pts);
    else if (g === 'water_hazard' || g === 'lateral_water_hazard') feats.water.push(pts);
  }
  const seen = new Set(), holes = [];
  for (const { el, pts } of holeWays) {
    const n = parseInt(el.tags.ref, 10);
    if (!n || seen.has(n)) continue;
    seen.add(n);
    const tee = pts[0], end = pts[pts.length - 1];
    // snap the pin to the centre of the mapped green nearest the end of the hole line
    let green = null, best = 45;
    for (const g of feats.green) { const c = centroid(g), d = dist(c, end); if (d < best) { best = d; green = g; } }
    const pin = green ? centroid(green) : end;
    let len = 0; for (let i = 1; i < pts.length; i++) len += dist(pts[i - 1], pts[i]);
    holes.push({ n, par: parseInt(el.tags.par, 10) || (len < 230 ? 3 : len < 430 ? 4 : 5), parKnown: !!parseInt(el.tags.par, 10), tee, pin, green, line: pts, length: len, hcp: parseInt(el.tags.handicap, 10) || null });
  }
  holes.sort((a, b) => a.n - b.n);
  return { holes, feats };
}

export async function loadCourse(course) {
  const [s, w, n, e] = course.bbox, pad = 0.0015;
  const j = await overpass(`[out:json][timeout:30];way["golf"](${s - pad},${w - pad},${n + pad},${e + pad});out tags geom;`);
  return parseCourse(j.elements);
}

/** Front / centre / back of the green as seen from where the player is. */
export function greenDistances(pos, hole) {
  const c = dist(pos, hole.pin);
  if (!hole.green || hole.green.length < 3) return { front: null, center: c, back: null };
  const brg = bearing(pos, hole.pin);
  let front = Infinity, back = -Infinity;
  // sample the green outline, keep points close to the line of play
  const g = hole.green;
  for (let i = 0; i < g.length; i++) {
    const a = g[i], b = g[(i + 1) % g.length];
    for (let k = 0; k < 6; k++) {
      const p = { lat: a.lat + ((b.lat - a.lat) * k) / 6, lng: a.lng + ((b.lng - a.lng) * k) / 6 };
      const d = dist(pos, p), off = Math.abs(((bearing(pos, p) - brg + 540) % 360) - 180);
      if (d * Math.sin((off * Math.PI) / 180) < 6) { front = Math.min(front, d); back = Math.max(back, d); }
    }
  }
  return { front: isFinite(front) ? front : null, center: c, back: isFinite(back) ? back : null };
}

/** Current conditions. windFrom is a compass bearing (deg) the wind blows from. */
export async function weather(pos) {
  const r = await fetch(`https://api.open-meteo.com/v1/forecast?latitude=${pos.lat.toFixed(4)}&longitude=${pos.lng.toFixed(4)}&current=temperature_2m,relative_humidity_2m,surface_pressure,wind_speed_10m,wind_direction_10m,wind_gusts_10m&wind_speed_unit=ms`);
  if (!r.ok) throw new Error('Weather ' + r.status);
  const j = await r.json(), c = j.current;
  return { tempC: c.temperature_2m, humidity: c.relative_humidity_2m / 100, pressure: c.surface_pressure, windSpeed: c.wind_speed_10m, windFromCompass: c.wind_direction_10m, gust: c.wind_gusts_10m, elevation: j.elevation, ts: Date.now() };
}
