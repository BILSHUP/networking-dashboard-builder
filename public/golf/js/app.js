// App shell: tab navigation, conditions chip, boot.
import { S, $, $$, on, live, toast, round, curPos, startGps, refreshWeather, sheet, fspeed, metric } from './core.js';
import { airDensity } from './physics.js';
import { renderPlay } from './ui-play.js';
import { renderTrack } from './ui-track.js';
import { renderBag, renderInsights, renderSettings } from './ui-bag.js';

const RENDER = { play: renderPlay, track: renderTrack, bag: renderBag, insights: renderInsights, settings: renderSettings };
let tab = 'play';
function show(t) {
  tab = t;
  for (const k of Object.keys(RENDER)) $('#view-' + k).hidden = k !== t;
  $$('#tabs button').forEach((b) => b.classList.toggle('on', b.dataset.tab === t));
  RENDER[t]();
}
$('#tabs').addEventListener('click', (e) => { const b = e.target.closest('[data-tab]'); if (b) show(b.dataset.tab); });
on('goto', show);
on('change', () => { if (tab !== 'track') RENDER[tab](); });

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
if (S.settings.useGps && round()) startGps();
show('play');
