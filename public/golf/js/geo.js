// Geodesy helpers (spherical earth is plenty accurate at golf-hole scale).
const R = 6371008.8, D = Math.PI / 180;

export function dist(a, b) {
  const dLat = (b.lat - a.lat) * D, dLng = (b.lng - a.lng) * D;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * D) * Math.cos(b.lat * D) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}
export function bearing(a, b) {
  const y = Math.sin((b.lng - a.lng) * D) * Math.cos(b.lat * D);
  const x = Math.cos(a.lat * D) * Math.sin(b.lat * D) - Math.sin(a.lat * D) * Math.cos(b.lat * D) * Math.cos((b.lng - a.lng) * D);
  return (Math.atan2(y, x) / D + 360) % 360;
}
export function dest(a, brg, d) {
  const br = brg * D, dr = d / R, la = a.lat * D, lo = a.lng * D;
  const lat = Math.asin(Math.sin(la) * Math.cos(dr) + Math.cos(la) * Math.sin(dr) * Math.cos(br));
  const lng = lo + Math.atan2(Math.sin(br) * Math.sin(dr) * Math.cos(la), Math.cos(dr) - Math.sin(la) * Math.sin(lat));
  return { lat: lat / D, lng: lng / D };
}
// Point "along" metres down the aim line and "right" metres to the right of it.
export function offset(start, aimBrg, along, right) {
  return dest(dest(start, aimBrg, along), aimBrg + 90, right);
}
// Inverse of offset(): decompose a point into along / right of the aim line.
export function decompose(start, aimBrg, p) {
  const d = dist(start, p), b = (bearing(start, p) - aimBrg) * D;
  return { along: d * Math.cos(b), right: d * Math.sin(b) };
}
export function centroid(pts) {
  let lat = 0, lng = 0;
  for (const p of pts) { lat += p.lat; lng += p.lng; }
  return { lat: lat / pts.length, lng: lng / pts.length };
}
