// Ball-flight physics: point-mass golf ball with drag + Magnus lift, wind and air density.
// World frame: x = toward target, y = left of target, z = up. Units SI internally.
// Sign conventions exposed to the app (TrackMan-style): hla / spinAxis / lateral are POSITIVE TO THE RIGHT.

export const MPH = 0.44704, YD = 0.9144, RPM = Math.PI / 30, DEG = Math.PI / 180;
const BALL_M = 0.04593, BALL_R = 0.021335, AREA = Math.PI * BALL_R * BALL_R, G = 9.80665;

// Aerodynamic coefficients vs spin ratio S = r*omega/v. Linear-drag / saturating-lift form.
// Calibrated by golf-tests/calibrate-aero.mjs on real radar-tracked range shots (Inrange data set): fit the first
// ~60 m of each track, predict carry/apex/hang time, with the TrackMan PGA Tour averages as a constraint.
// Held-out range days (178 shots): carry error from the true launch 6.4 m mean (old constants: 8.9 m); fitted
// from the first 60 m of track 5.1 m. Re-running the calibration on the per-day split moved the held-out error by
// < 0.1 m, so these constants are kept. vc sits at the search limit: the "drag falls with speed" term acts as a
// plain linear slope over golf speeds.
// cl0 is an intercept for the spin range real shots use (S > ~0.03), not a claim about a spinless ball.
export const AERO = { cd0: 0.1239, cd1: 0.2311, cdv: 0.168, vc: 119.13, cl0: 0.1341, cl1: 0.5408, cl2: -0.2512, clMax: 0.4396, spinDecay: 15 };

export function airDensity(tempC = 15, pressureHpa = 1013.25, humidity = 0.5) {
  const T = tempC + 273.15;
  const psat = 6.1078 * Math.pow(10, (7.5 * tempC) / (tempC + 237.3)); // hPa
  const pv = humidity * psat, pd = pressureHpa - pv;
  return (pd * 100) / (287.058 * T) + (pv * 100) / (461.495 * T);
}

export function pressureAtAltitude(altM = 0) {
  return 1013.25 * Math.pow(1 - 2.25577e-5 * altM, 5.25588);
}

/**
 * Simulate a shot.
 * @param {object} s launch: ballSpeed (m/s), vla (deg up), hla (deg, + right), spin (rpm total), spinAxis (deg, + = fade/slice tilt)
 * @param {object} env  { rho, windSpeed (m/s), windFrom (deg, direction wind blows FROM, relative to target line: 0 = pure headwind, 90 = from the right), z0 }
 * @returns trajectory points [{t,x,y,z}] and summary (metres / seconds / degrees; lateral + right)
 */
export function simulate(s, env = {}, opt = {}) {
  const rho = env.rho ?? 1.225, dt = opt.dt ?? 0.005, aero = opt.aero ?? AERO;
  const wf = (env.windFrom ?? 0) * DEG, ws = env.windSpeed ?? 0;
  // Wind velocity vector (air motion). From 0deg = headwind => air moves -x. From the right (90) => air moves +y (left).
  const wx = -ws * Math.cos(wf), wy = ws * Math.sin(wf);
  const v0 = s.ballSpeed, th = (s.vla ?? 12) * DEG, ph = -(s.hla ?? 0) * DEG; // ph: heading, + left
  let vx = v0 * Math.cos(th) * Math.cos(ph), vy = v0 * Math.cos(th) * Math.sin(ph), vz = v0 * Math.sin(th);
  let x = 0, y = 0, z = env.z0 ?? 0, t = 0;
  let w = (s.spin ?? 3000) * RPM;
  const tau = (s.spinAxis ?? 0) * DEG;
  // Spin axis unit vector: pure backspin = (0,-1,0) rotated to heading; tilt right => -z component.
  const ax = Math.sin(ph) * Math.cos(tau), ay = -Math.cos(ph) * Math.cos(tau), az = -Math.sin(tau);
  const pts = [{ t, x, y, z }];
  let apex = z, landed = false;
  const k = (0.5 * rho * AREA) / BALL_M;
  const maxT = opt.maxT ?? 15;
  while (t < maxT) {
    const rx = vx - wx, ry = vy - wy, rz = vz;
    const v = Math.hypot(rx, ry, rz) || 1e-9;
    const S = (BALL_R * w) / v;
    // drag falls with speed (Reynolds-number effect of the dimples)
    const cd = aero.cd0 + aero.cd1 * S + aero.cdv * Math.max(0, 1 - v / (aero.vc ?? 75));
    // cl0 is an intercept for the spin range real shots use; ramp it in below S = 0.03 so a spinless ball gets no lift
    const cl = Math.min(aero.clMax, Math.max(0, (aero.cl0 ?? 0) * Math.min(1, S / 0.03) + aero.cl1 * S + aero.cl2 * S * S));
    // lift direction = unit(axis x vrel)
    let lx = ay * rz - az * ry, ly = az * rx - ax * rz, lz = ax * ry - ay * rx;
    const ln = Math.hypot(lx, ly, lz) || 1e-9;
    lx /= ln; ly /= ln; lz /= ln;
    const axc = k * v * (-cd * rx + cl * v * lx);
    const ayc = k * v * (-cd * ry + cl * v * ly);
    const azc = k * v * (-cd * rz + cl * v * lz) - G;
    vx += axc * dt; vy += ayc * dt; vz += azc * dt;
    const nx = x + vx * dt, ny = y + vy * dt, nz = z + vz * dt;
    t += dt;
    w *= Math.exp(-dt / aero.spinDecay);
    if (nz <= 0 && vz < 0 && !opt.noGround) {
      const f = z / (z - nz || 1e-9);
      x += (nx - x) * f; y += (ny - y) * f; z = 0; t -= dt * (1 - f);
      pts.push({ t, x, y, z });
      landed = true;
      break;
    }
    x = nx; y = ny; z = nz;
    if (z > apex) apex = z;
    pts.push({ t, x, y, z });
  }
  const descent = Math.atan2(-vz, Math.hypot(vx, vy)) / DEG;
  const landSpeed = Math.hypot(vx, vy, vz);
  const carry = Math.hypot(x, y);
  // Rollout: empirical — shallow, fast, low-spin landings run; steep, spinny ones stop.
  const firm = env.firmness ?? 1; // 0.6 soft .. 1.4 firm
  const vh = Math.hypot(vx, vy);
  let roll = landed ? Math.max(0, 7.7 * vh * Math.exp(-descent / 20) * Math.exp(-(s.spin ?? 3000) / 6800) * firm) : 0;
  roll = Math.min(roll, carry * 0.35);
  const hd = vh > 1e-6 ? [vx / vh, vy / vh] : [1, 0];
  const tx = x + hd[0] * roll, ty = y + hd[1] * roll;
  return {
    pts, landed,
    carry, carryX: x, carryLateral: -y,
    total: Math.hypot(tx, ty), totalX: tx, totalLateral: -ty, roll,
    apex, hang: t, descent, landSpeed,
    curve: -y - Math.tan((s.hla ?? 0) * DEG) * x, // lateral movement away from the start line (+ right)
  };
}

// --- Club priors -------------------------------------------------------------
// Typical launch windows by loft, scaled from TrackMan tour data and USGA/R&A amateur launch studies.
// speedFactor scales ball speed for the player (1.0 = tour-like; ~0.78 = average male amateur).
export function typicalLaunch(club, speedFactor = 0.82) {
  const loft = club.loft;
  const isDriver = club.type === 'driver';
  // Tour ball speed (mph) as a function of loft (fit to TrackMan PGA table).
  const bump = club.type === 'wood' ? 8 : club.type === 'hybrid' ? 4 : 0;
  const tourSpeed = isDriver ? 167 : Math.max(60, 171.5 - 1.52 * loft - 0.001 * loft * loft + bump);
  const vla = isDriver ? 11.5 + (1 - speedFactor) * 6 : Math.min(38, 3.2 + 0.47 * loft + (1 - speedFactor) * 5);
  const spin = isDriver ? 2700 + (1 - speedFactor) * 1500 : Math.min(10500, 1650 + 168 * loft) * (0.55 + 0.45 * speedFactor);
  return { ballSpeed: tourSpeed * speedFactor * MPH, vla, spin, hla: 0, spinAxis: 0 };
}

// Rough smash-factor model to back out club head speed from ball speed.
export function smashFactor(club) {
  if (club.type === 'driver') return 1.46;
  return Math.max(1.05, 1.5 - 0.0058 * club.loft);
}
