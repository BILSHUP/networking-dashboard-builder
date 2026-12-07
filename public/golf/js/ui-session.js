// Range session card (Track tab): shots since the session started that aren't part of a round.
import { S, $, esc, persist, fd, fdn, fspeed, fside, du } from './core.js';
import { sessionStart, sessionSummary } from './session.js';
import { scatter } from './ui-bag.js';

export function currentSession() {
  const start = sessionStart(S.range?.start, S.shots);
  if (S.range?.start !== start) { S.range = { start }; persist(); }
  return sessionSummary(S.shots, { since: start, clubs: S.clubs });
}

/** o.flash = clubId: highlight that club's row (just saved) and bring it into view unless o.scroll is false. */
export function renderSessionCard(el, o = {}) {
  if (!el) return;
  const sum = currentSession(), s = S.settings;
  const since = new Date(S.range.start).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  const pick = sum.clubs.find((r) => r.clubId === S.lastClubId && r.st.points.length) || null;
  const st = pick ? pick.st : sum.st;
  const num = (x, f) => (x == null ? '–' : f(x));
  el.innerHTML = `<div class="card" id="sesscard">
    <div class="row between"><div><h2 style="margin:0">Range session</h2><div class="mut small">${sum.n} shot${sum.n === 1 ? '' : 's'} since ${since} · not in a round</div></div>
      <button class="btn sm" id="sessnew">New session</button></div>
    <div class="row wrap" style="margin:10px 0 4px"><button class="chip ${s.autoRearm ? 'on' : ''}" id="rearm" aria-pressed="${!!s.autoRearm}">Auto re-arm after save</button>
      <span class="mut small">Live camera arms itself again after you save a shot.</span></div>
    ${sum.n ? `<div style="overflow-x:auto"><table class="sc sess"><tr><th style="text-align:left">Club</th><th>Shots</th><th>Carry ${du()}</th><th>Ball speed</th><th>Launch</th><th>Offline</th></tr>
      ${sum.clubs.map((r) => `<tr data-club="${esc(r.clubId)}" class="${r === pick ? 'cur' : ''}${o.flash === r.clubId ? ' flash' : ''}"><td style="text-align:left"><b>${esc(r.name)}</b></td><td>${r.n}</td><td>${num(r.carry, fdn)}</td><td>${num(r.ballSpeed, fspeed)}</td><td>${num(r.launch, (x) => x.toFixed(1) + '°')}</td><td>${num(r.offline, (x) => fside(x).replace(' ' + du(), ''))}</td></tr>`).join('')}</table></div>
      <p class="mut small" style="margin:4px 0 8px">Average carry (in the air) from the camera. Offline is where the ball finished, from your confirmed landing when you entered one.</p>
      ${st.points.length ? `<canvas class="plot" id="sessplot" style="height:150px" aria-label="Dispersion plot (total distance against left/right) of this session's shots${pick ? ' with the ' + esc(pick.name) : ''}" role="img"></canvas>
      <p class="mut small" style="margin-top:4px">Dispersion, ${pick ? esc(pick.name) + ' (selected club)' : 'all clubs'}: where the ball finished. ${pick && pick.carry != null ? `Average carry ${fd(pick.carry)} · ` : ''}average total (carry + roll) ${fd(st.mean)}${st.n >= 2 ? ' ±' + fdn(st.sd) : ''}.</p>` : ''}`
    : '<p class="mut small" style="margin:6px 0 0">Track or log shots without starting a round and this session\'s averages and spread show up here.</p>'}</div>`;
  $('#sessnew', el).onclick = () => { S.range = { start: Date.now() }; persist(); renderSessionCard(el); };
  $('#rearm', el).onclick = () => { s.autoRearm = !s.autoRearm; persist(); renderSessionCard(el); };
  const c = $('#sessplot', el); if (c) requestAnimationFrame(() => c.clientWidth && scatter(c, st));
  const fl = o.flash && $('tr.flash', el);
  if (fl && o.scroll !== false) requestAnimationFrame(() => fl.scrollIntoView({ block: 'center', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' }));
}
