// App shell: tab navigation, conditions chip, boot.
import { S, $, $$, on, live, toast, round, curPos, startGps, refreshWeather, sheet, fspeed, metric, persist, applyTheme } from './core.js';
import { airDensity } from './physics.js';
import { renderPlay } from './ui-play.js';
import { renderTrack, leaveTrack } from './ui-track.js';
import { renderBag, renderInsights, renderSettings } from './ui-bag.js';

const RENDER = { play: renderPlay, track: renderTrack, bag: renderBag, insights: renderInsights, settings: renderSettings };
let tab = 'play', stale = false;
function show(t) {
  if (tab === 'track' && t !== 'track') leaveTrack(); // don't leave the camera (and battery) running in the background
  tab = t; stale = false;
  for (const k of Object.keys(RENDER)) $('#view-' + k).hidden = k !== t;
  $$('#tabs button').forEach((b) => { const cur = b.dataset.tab === t; b.classList.toggle('on', cur); if (cur) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current'); });
  RENDER[t]();
}
$('#tabs').addEventListener('click', (e) => { const b = e.target.closest('[data-tab]'); if (b) show(b.dataset.tab); });
on('goto', show);
// Re-rendering replaces the view's DOM, which would wipe a half-typed number: wait until the field is left.
const typing = () => { const a = document.activeElement; return !!a && $('#view-' + tab).contains(a) && (a.tagName === 'TEXTAREA' || (a.tagName === 'INPUT' && /^(text|number|search|email|tel|url|)$/.test(a.type))); };
on('change', () => { if (tab === 'track') return; if (typing()) { stale = true; return; } RENDER[tab](); });
document.addEventListener('focusout', () => setTimeout(() => { if (stale && tab !== 'track' && !typing() && !document.querySelector('.sheet-wrap')) { stale = false; RENDER[tab](); } }, 250));

const compass = (d) => ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'][Math.round(d / 45) % 8];
function wxChip() {
  const w = live.wx, el = $('#wx');
  if (!w) return (el.textContent = '— conditions');
  el.textContent = `💨 ${fspeed(w.windSpeed)} ${compass(w.windFromCompass)} · ${metric() ? Math.round(w.tempC) + '°C' : Math.round(w.tempC * 1.8 + 32) + '°F'}`;
}
on('wx', wxChip); on('change', wxChip);
$('#wx').onclick = async () => {
  if (!live.wx) { const p = curPos() || round()?.course?.center; if (p) await refreshWeather(p); }
  const w = live.wx;
  if (!w) return sheet('<h2>Conditions</h2><p class="mut">Start a round or turn on GPS and the app will pull wind, temperature and air pressure for where you are. They are used in every distance estimate.</p>');
  const rho = airDensity(w.tempC, w.pressure, w.humidity);
  sheet(`<h2>Conditions</h2><div class="grid2">
    <div class="metric"><b>${fspeed(w.windSpeed)}</b><span>wind from ${compass(w.windFromCompass)} (${Math.round(w.windFromCompass)}°)</span></div>
    <div class="metric"><b>${fspeed(w.gust ?? w.windSpeed)}</b><span>gusts</span></div>
    <div class="metric"><b>${metric() ? Math.round(w.tempC) + '°C' : Math.round(w.tempC * 1.8 + 32) + '°F'}</b><span>temperature</span></div>
    <div class="metric"><b>${Math.round(w.elevation ?? 0)} m</b><span>elevation</span></div></div>
    <p class="mut small" style="margin-top:8px">Air density ${rho.toFixed(3)} kg/m³ — the ball flies about ${Math.abs(Math.round((1.225 / rho - 1) * 45))}% ${rho < 1.225 ? 'further' : 'shorter'} than at sea level on a mild day. Wind is applied relative to each shot's aim line.</p>`);
};

addEventListener('caddie:savefail', () => toast('Phone storage is full — export a backup in Setup, then delete old rounds', 6000));

applyTheme();
$('#theme').onclick = () => { applyTheme(S.settings.theme === 'sun' ? 'dark' : 'sun'); persist(); if (tab === 'settings') RENDER[tab](); };

// Offline app shell (golf/sw.js, scoped to /golf/ so it never clashes with the site's root worker).
// A slow network serves cached code; when a newer version arrives in the background, offer a reload.
function updateReady() {
  if ($('#upd')) return;
  const b = document.createElement('button');
  b.id = 'upd'; b.className = 'btn pri'; b.textContent = 'New version ready — tap to reload';
  b.onclick = () => location.reload();
  document.body.appendChild(b);
}
if ('serviceWorker' in navigator && location.protocol !== 'file:') {
  const hadController = !!navigator.serviceWorker.controller;
  navigator.serviceWorker.addEventListener('message', (e) => { if (e.data?.type === 'caddie-update') updateReady(); });
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (hadController) updateReady(); });
  addEventListener('load', () => navigator.serviceWorker.register(new URL('../sw.js', import.meta.url), { scope: new URL('../', import.meta.url).pathname })
    .then((reg) => document.addEventListener('visibilitychange', () => { if (!document.hidden) reg.update().catch(() => {}); }))
    .catch((e) => console.warn('sw', e)));
}

if (S.settings.useGps && round()) startGps();
show('play');
