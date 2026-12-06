// Shot classification + swing-fault diagnosis. Rule-based on the "new ball flight laws":
// the ball starts roughly where the clubface points and curves away from the swing path.
import { typicalLaunch } from './physics.js';
import { result, clubStats } from './learn.js';
import { SKILL } from './store.js';

/** Shape from measured launch: hla = start direction, curve = sideways movement in the air (both + right, metres/deg). */
export function classifyShape(hla, curveM, carryM, hand = 'R') {
  const m = hand === 'L' ? -1 : 1;
  const start = hla * m, curve = (curveM * m) / Math.max(20, carryM); // curve as fraction of carry
  const sR = start > 3, sL = start < -3, cR = curve > 0.035, cL = curve < -0.035, bigR = curve > 0.09, bigL = curve < -0.09;
  if (bigR) return 'slice';
  if (bigL) return 'hook';
  if (sR && !cL) return cR ? 'slice' : 'push';
  if (sL && !cR) return cL ? 'hook' : 'pull';
  if (cR) return 'fade';
  if (cL) return 'draw';
  return 'straight';
}

/** Contact quality guessed from launch numbers versus what the club normally produces. */
export function classifyContact(launch, club, state, measured = {}) {
  const typ = typicalLaunch(club, SKILL[state.settings.skill] ?? 0.82);
  const sp = launch.ballSpeed / typ.ballSpeed, la = launch.vla / typ.vla;
  if (measured.vla && launch.vla < 3 && club.type !== 'driver') return 'top';
  if (measured.vla && launch.vla < 2) return 'top';
  if (measured.speed && measured.vla) {
    if (sp < 0.55 && la < 0.6) return 'top';
    if (club.type === 'driver' && launch.vla > 24 && sp < 0.8) return 'sky';
    if (sp < 0.68 && la >= 0.75) return 'fat';
  }
  if (measured.vla && la < 0.55) return 'thin';
  return 'solid';
}

const TIPS = {
  slice: {
    title: 'Slice — ball curving hard away from you',
    what: 'The clubface is open relative to your swing path at impact, usually with an out-to-in ("over the top") path. The more the face is open to the path, the more it curves.',
    fixes: [
      'Grip check: turn both hands slightly away from the target until you see 2–3 knuckles on your lead hand. A weak grip is the #1 cause of an open face.',
      'Start the downswing with your lower body and feel the trail elbow drop toward your hip — this shallows the club so it approaches from the inside.',
      'Drill: place a headcover just outside and behind the ball. Miss it on the way down. If you hit it, you are coming over the top.',
      'On the course today: aim down the side the ball starts on and club up — a slice costs carry distance.',
    ],
  },
  hook: {
    title: 'Hook — ball curving hard across your body',
    what: 'The clubface is closed relative to the swing path, usually with a path that is too far in-to-out or hands that flip through impact.',
    fixes: [
      'Grip check: if you see 3+ knuckles on your lead hand, weaken it slightly (rotate both hands toward the target).',
      'Keep your chest rotating through impact. When the body stalls, the hands flip the face shut.',
      'Drill: hit half-swing punch shots holding the face "quiet" — the logo on your glove should point at the target at the finish.',
    ],
  },
  push: {
    title: 'Push — starts on your trail side and stays there',
    what: 'Face and path are both pointing to the trail side at impact (face square to an in-to-out path). Often the ball is too far back or the body slides toward the target instead of rotating.',
    fixes: [
      'Check alignment first with a club on the ground — many "pushes" are just aiming there.',
      'Move the ball a ball-width forward in your stance.',
      'Feel your belt buckle turn to face the target by the finish instead of your hips sliding laterally.',
    ],
  },
  pull: {
    title: 'Pull — starts on your lead side and stays there',
    what: 'Face and path both point to the lead side: an out-to-in swing with a face square to that path. It is the same swing as a slice with a different face — fix the path.',
    fixes: [
      'Check that the ball is not too far forward and your shoulders are not open at address.',
      'Start down with the lower body; keep your back to the target a fraction longer so the arms can drop inside.',
      'Drill: set an alignment stick in the ground just outside the target line, a few feet ahead of the ball, and start shots to the trail side of it.',
    ],
  },
  top: {
    title: 'Topping it — the ball dives or rolls along the ground',
    what: 'The leading edge is striking the top half of the ball. The low point of the swing is too high or behind the ball — usually from standing up through impact or the lead arm bending ("chicken wing").',
    fixes: [
      'Hold your posture: keep your chest pointing down at the ball until after it is gone. Feel like your rear end stays against a wall behind you.',
      'Finish with weight on the lead foot — trail heel up, belt buckle at the target. Hanging back raises the club through impact.',
      'Drill: put a tee in the ground 2 inches ahead of the ball and brush both the ball and the tee.',
      'Do not try to lift the ball. Hit down and let the loft do the work.',
    ],
  },
  fat: {
    title: 'Chunking it — hitting the ground before the ball',
    what: 'The low point of the swing is behind the ball. Weight stays on the trail foot, or the wrists release ("cast") too early from the top.',
    fixes: [
      'Set up with ~55% of your weight on the lead foot and keep it there — especially with wedges.',
      'Feel your hands ahead of the clubhead at impact (shaft leaning toward the target).',
      'Drill: draw a line on the turf (or lay a towel 4 inches behind the ball) and make swings where the divot starts on the target side of the line.',
      'Check ball position: too far forward for the club makes fat shots more likely.',
    ],
  },
  thin: {
    title: 'Thin shots — low screamers',
    what: 'Contact is low on the face, close to a top. The club is bottoming out slightly too early or too high, often from early extension (hips moving toward the ball).',
    fixes: [
      'Maintain knee flex and spine angle through impact; avoid "standing up" to help the ball into the air.',
      'Shift pressure into the lead foot before the club comes down.',
      'Drill: hit shots off a tight lie with a short iron, focusing on brushing the grass after the ball.',
    ],
  },
  shank: {
    title: 'Shanks — ball shooting off sideways',
    what: 'The ball is hitting the hosel. Your hands are further from your body at impact than at address — weight drifting to the toes, or the trail knee kicking toward the ball.',
    fixes: [
      'Stand a touch further from the ball and keep weight in the middle of your feet, not the toes.',
      'Drill: place a second ball (or headcover) just outside your ball and miss it.',
      'Keep the trail arm closer to your side through impact.',
    ],
  },
  sky: {
    title: 'Sky balls — popping the driver straight up',
    what: 'The driver is coming down too steeply and hitting the ball with the crown/top edge. Tee height and a chopping, out-to-in swing are the usual causes.',
    fixes: [
      'Tee it so half the ball sits above the crown — no higher.',
      'Play the ball off your lead heel and tilt your lead shoulder slightly up at address.',
      'Feel a sweeping motion: brush the tee out of the ground instead of hitting down.',
    ],
  },
  toe: { title: 'Toe strikes', what: 'Contact toward the toe loses ball speed and twists the face.', fixes: ['Check you are not standing too far from the ball.', 'Use foot spray or impact tape on the face to see your pattern and adjust distance from the ball.'] },
  heel: { title: 'Heel strikes', what: 'Contact toward the heel loses speed and can lead to shanks.', fixes: ['Stand slightly further from the ball; keep weight off your toes.', 'Drill: place a tee just outside the ball and avoid clipping it.'] },
};

const GROUPS = { driver: 'Driver', wood: 'Woods & hybrids', hybrid: 'Woods & hybrids', iron: 'Irons', wedge: 'Wedges' };

/** Build insight cards from recent shots. Returns [{level, title, body, fixes[], evidence}] */
export function insights(state, { recent = 40 } = {}) {
  const out = [];
  const byId = Object.fromEntries(state.clubs.map((c) => [c.id, c]));
  const shots = state.shots.filter((s) => byId[s.clubId]).sort((a, b) => b.ts - a.ts).slice(0, recent);
  if (shots.length < 3) return out;
  const groups = {};
  for (const s of shots) (groups[GROUPS[byId[s.clubId].type] || 'Other'] ||= []).push(s);
  const seen = new Set();
  const consider = (label, list) => {
    const n = list.length;
    if (n < 3) return;
    const count = (key, field) => list.filter((s) => s[field] === key).length;
    const issues = [];
    for (const k of ['slice', 'hook', 'push', 'pull']) issues.push([k, count(k, 'shape')]);
    for (const k of ['top', 'fat', 'thin', 'shank', 'sky', 'toe', 'heel']) issues.push([k, count(k, 'contact')]);
    // slices and pushes share a miss side; merge fade->slice evidence lightly
    for (const [k, c] of issues.sort((a, b) => b[1] - a[1])) {
      const rate = c / n;
      if (c >= 2 && rate >= 0.25 && !seen.has(k + label)) {
        seen.add(k + label);
        const t = TIPS[k];
        out.push({ level: rate >= 0.4 ? 'high' : 'med', key: k, title: t.title, body: t.what, fixes: t.fixes, evidence: `${c} of your last ${n} ${label.toLowerCase()} shots (${Math.round(rate * 100)}%)` });
      }
    }
  };
  for (const [label, list] of Object.entries(groups)) consider(label, list);
  // Directional bias and distance consistency per club (needs known results).
  for (const club of state.clubs) {
    const st = clubStats(state, club.id);
    if (st.n < 5) continue;
    const u = state.settings.units === 'm' ? 1 : 1.0936, un = state.settings.units;
    if (Math.abs(st.latMean) > Math.max(6, st.mean * 0.05) && Math.abs(st.latMean) > st.latSd * 0.6) {
      const side = st.latMean > 0 ? 'right' : 'left';
      out.push({ level: 'med', key: 'bias', title: `${club.name}: you miss ${side} by ${Math.round(Math.abs(st.latMean) * u)} ${un} on average`, body: `Your pattern with this club is consistent enough to plan for. Until the swing fix sticks, aim ${Math.round(Math.abs(st.latMean) * u)} ${un} ${side === 'right' ? 'left' : 'right'} of your target.`, fixes: [], evidence: `${st.n} shots` });
    }
    if (st.sd / Math.max(1, st.mean) > 0.13) {
      out.push({ level: 'low', key: 'spread', title: `${club.name}: distance varies a lot (±${Math.round(st.sd * u)} ${un})`, body: 'Big distance swings usually come from strike location, not swing speed. Work on centred contact: slow to 80% effort and check where on the face you are hitting it (foot spray on the face works well).', fixes: [], evidence: `${st.n} shots, ${Math.round(st.min * u)}–${Math.round(st.max * u)} ${un}` });
    }
  }
  // Gapping: adjacent clubs that go nearly the same distance.
  const gaps = state.clubs.filter((c) => c.enabled).map((c) => ({ c, st: clubStats(state, c.id) })).filter((x) => x.st.n >= 4).sort((a, b) => b.st.mean - a.st.mean);
  for (let i = 1; i < gaps.length; i++) {
    const d = gaps[i - 1].st.mean - gaps[i].st.mean;
    if (d < 5) out.push({ level: 'low', key: 'gap', title: `${gaps[i - 1].c.name} and ${gaps[i].c.name} go almost the same distance`, body: 'When two clubs overlap, the longer one is usually not being struck well (longer clubs need more speed to launch properly). Consider replacing it with a hybrid or higher-lofted wood, or get the lofts checked.', fixes: [], evidence: `${Math.round(d * 1.0936)} yd gap` });
  }
  const order = { high: 0, med: 1, low: 2 };
  return out.sort((a, b) => order[a.level] - order[b.level]);
}

export const SHAPE_NAMES = ['straight', 'fade', 'draw', 'push', 'pull', 'slice', 'hook'];
export const CONTACT_NAMES = ['solid', 'thin', 'fat', 'top', 'toe', 'heel', 'shank', 'sky'];
export const CONTACT_LABEL = { fat: 'fat / chunk', top: 'topped' };
export { TIPS, result };
