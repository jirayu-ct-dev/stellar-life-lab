// Solar system with an adjustable Sun mass. Units: AU, years, solar masses, so GM☉ = 4π².
// Planets move as test particles around the Sun (planet–planet pulls are ignored: tiny over
// the times shown), integrated with fixed-step leapfrog so frame rate never changes the result.
// Moons orbit their planet on circles; a moon is lost to the Sun when it lies outside half the
// planet's Hill radius, then it moves around the Sun like a planet.
import { luminance } from './star.js'
import { SUN_LIFE, trackOf, trackAt, trackSeconds } from './stellarTrack.js'

export const GM_SUN = 4 * Math.PI ** 2 // AU³/yr² per M☉
export const STEP = 0.001 // yr
export const SIM_YEARS_PER_SECOND = 0.25 // at 1×: Earth goes round in 4 s
export const SPEEDS = [0.25, 0.5, 1, 5, 20]
export const MIN_SUN_MASS = 0.1
export const MAX_SUN_MASS = 10
/** e-folding time of the "gradual" mass change. Slow next to inner orbits, so a·M stays ~constant. */
export const GRADUAL_TAU_YEARS = 100
const KM_PER_AU = 1.495978707e8
const KG_PER_MSUN = 1.98847e30
const DEG = Math.PI / 180

/**
 * Keplerian elements at J2000 from JPL "Approximate Positions of the Planets" (Standish,
 * Table 1, valid 1800–2050): a [AU], e, I [deg], L mean longitude, ϖ longitude of perihelion,
 * Ω longitude of ascending node [deg]. Radius [km] and mass [kg] from the NASA planetary fact
 * sheet. Colours are approximate appearance, for the picture only.
 */
export const PLANETS = [
  { id: 'mercury', name: 'ดาวพุธ', a: 0.38709927, e: 0.20563593, I: 7.00497902, L: 252.2503235, peri: 77.45779628, node: 48.33076593, radiusKm: 2439.7, massKg: 3.3011e23, color: [0.55, 0.53, 0.5], tilt: 0.03 },
  { id: 'venus', name: 'ดาวศุกร์', a: 0.72333566, e: 0.00677672, I: 3.39467605, L: 181.9790995, peri: 131.60246718, node: 76.67984255, radiusKm: 6051.8, massKg: 4.8675e24, color: [0.9, 0.8, 0.55], tilt: 177.4 },
  { id: 'earth', name: 'โลก', a: 1.00000261, e: 0.01671123, I: -0.00001531, L: 100.46457166, peri: 102.93768193, node: 0, radiusKm: 6371.0, massKg: 5.9722e24, color: [0.25, 0.45, 0.85], tilt: 23.44 },
  { id: 'mars', name: 'ดาวอังคาร', a: 1.52371034, e: 0.0933941, I: 1.84969142, L: -4.55343205, peri: -23.94362959, node: 49.55953891, radiusKm: 3389.5, massKg: 6.4171e23, color: [0.8, 0.4, 0.25], tilt: 25.19 },
  { id: 'jupiter', name: 'ดาวพฤหัสบดี', a: 5.202887, e: 0.04838624, I: 1.30439695, L: 34.39644051, peri: 14.72847983, node: 100.47390909, radiusKm: 69911, massKg: 1.89819e27, color: [0.82, 0.7, 0.55], tilt: 3.13 },
  { id: 'saturn', name: 'ดาวเสาร์', a: 9.53667594, e: 0.05386179, I: 2.48599187, L: 49.95424423, peri: 92.59887831, node: 113.66242448, radiusKm: 58232, massKg: 5.6834e26, color: [0.88, 0.8, 0.6], tilt: 26.73 },
  { id: 'uranus', name: 'ดาวยูเรนัส', a: 19.18916464, e: 0.04725744, I: 0.77263783, L: 313.23810451, peri: 170.9542763, node: 74.01692503, radiusKm: 25362, massKg: 8.6813e25, color: [0.6, 0.85, 0.9], tilt: 97.77 },
  { id: 'neptune', name: 'ดาวเนปจูน', a: 30.06992276, e: 0.00859048, I: 1.77004347, L: -55.12002969, peri: 44.96476227, node: 131.78422574, radiusKm: 24622, massKg: 1.02413e26, color: [0.3, 0.45, 0.9], tilt: 28.32 },
]

/**
 * Major moons: semi-major axis [km], sidereal period [days, negative = retrograde],
 * radius [km], from the NASA/JPL planetary satellite physical and orbital parameters.
 * `incl` is the tilt of the orbit plane used in the picture [deg, approximate].
 */
export const MOONS = [
  { name: 'ดวงจันทร์', planet: 'earth', aKm: 384400, periodDays: 27.321661, radiusKm: 1737.4, incl: 5.1 },
  { name: 'โฟบอส', planet: 'mars', aKm: 9376, periodDays: 0.31891, radiusKm: 11.1, incl: 26 },
  { name: 'ดีมอส', planet: 'mars', aKm: 23463, periodDays: 1.26244, radiusKm: 6.2, incl: 27 },
  { name: 'ไอโอ', planet: 'jupiter', aKm: 421700, periodDays: 1.769138, radiusKm: 1821.6, incl: 3 },
  { name: 'ยูโรปา', planet: 'jupiter', aKm: 671034, periodDays: 3.551181, radiusKm: 1560.8, incl: 3.5 },
  { name: 'แกนีมีด', planet: 'jupiter', aKm: 1070412, periodDays: 7.154553, radiusKm: 2634.1, incl: 3.2 },
  { name: 'คัลลิสโต', planet: 'jupiter', aKm: 1882709, periodDays: 16.689018, radiusKm: 2410.3, incl: 3.3 },
  { name: 'ไมมัส', planet: 'saturn', aKm: 185539, periodDays: 0.942422, radiusKm: 198.2, incl: 27 },
  { name: 'เอนเซลาดัส', planet: 'saturn', aKm: 237948, periodDays: 1.370218, radiusKm: 252.1, incl: 26.7 },
  { name: 'ทีทิส', planet: 'saturn', aKm: 294619, periodDays: 1.887802, radiusKm: 531.1, incl: 27.8 },
  { name: 'ไดโอนี', planet: 'saturn', aKm: 377396, periodDays: 2.736915, radiusKm: 561.4, incl: 26.7 },
  { name: 'รีอา', planet: 'saturn', aKm: 527108, periodDays: 4.518212, radiusKm: 763.8, incl: 27 },
  { name: 'ไททัน', planet: 'saturn', aKm: 1221870, periodDays: 15.945421, radiusKm: 2574.7, incl: 27 },
  { name: 'ไอแอพิทัส', planet: 'saturn', aKm: 3560820, periodDays: 79.3215, radiusKm: 734.5, incl: 15 },
  { name: 'มิแรนดา', planet: 'uranus', aKm: 129390, periodDays: 1.413479, radiusKm: 235.8, incl: 98 },
  { name: 'แอเรียล', planet: 'uranus', aKm: 191020, periodDays: 2.520379, radiusKm: 578.9, incl: 97.8 },
  { name: 'อัมเบรียล', planet: 'uranus', aKm: 266000, periodDays: 4.144177, radiusKm: 584.7, incl: 97.8 },
  { name: 'ไททาเนีย', planet: 'uranus', aKm: 435910, periodDays: 8.705872, radiusKm: 788.4, incl: 97.8 },
  { name: 'โอเบอรอน', planet: 'uranus', aKm: 583520, periodDays: 13.463239, radiusKm: 761.4, incl: 97.8 },
  { name: 'ไทรทัน', planet: 'neptune', aKm: 354759, periodDays: -5.876854, radiusKm: 1353.4, incl: 130 },
]

const MOON_PLANET_INDEX = MOONS.map((m) => PLANETS.findIndex((p) => p.id === m.planet))

/** @typedef {{ x: number, y: number, z: number, vx: number, vy: number, vz: number }} Body */

/**
 * Heliocentric ecliptic position and velocity from Keplerian elements.
 * @param {typeof PLANETS[number]} p @param {number} mu GM of the Sun
 * @returns {Body}
 */
export const stateFromElements = (p, mu) => {
  const w = (p.peri - p.node) * DEG // argument of perihelion
  const M = ((((p.L - p.peri) % 360) + 540) % 360 - 180) * DEG // mean anomaly in [-π, π)
  let E = M + p.e * Math.sin(M)
  for (let i = 0; i < 20; i++) E -= (E - p.e * Math.sin(E) - M) / (1 - p.e * Math.cos(E))
  const xo = p.a * (Math.cos(E) - p.e)
  const yo = p.a * Math.sqrt(1 - p.e * p.e) * Math.sin(E)
  const n = Math.sqrt(mu / p.a ** 3)
  const rdot = (n * p.a) / (1 - p.e * Math.cos(E))
  const vxo = -rdot * Math.sin(E)
  const vyo = rdot * Math.sqrt(1 - p.e * p.e) * Math.cos(E)
  const [cw, sw, cO, sO, cI, sI] = [Math.cos(w), Math.sin(w), Math.cos(p.node * DEG), Math.sin(p.node * DEG), Math.cos(p.I * DEG), Math.sin(p.I * DEG)]
  /** @param {number} a @param {number} b */
  const rot = (a, b) => [
    (cw * cO - sw * sO * cI) * a + (-sw * cO - cw * sO * cI) * b,
    (cw * sO + sw * cO * cI) * a + (-sw * sO + cw * cO * cI) * b,
    sw * sI * a + cw * sI * b,
  ]
  const [x, y, z] = rot(xo, yo)
  const [vx, vy, vz] = rot(vxo, vyo)
  return { x, y, z, vx, vy, vz }
}

/** Moon angular speed from the planet's mass (Kepler III). @param {typeof MOONS[number]} m */
export const moonPeriodFromMassDays = (m) => {
  const planet = /** @type {typeof PLANETS[number]} */ (PLANETS.find((p) => p.id === m.planet))
  const a = m.aKm * 1000
  return (2 * Math.PI * Math.sqrt(a ** 3 / (6.6743e-11 * planet.massKg))) / 86400
}

/** Our planets on their real orbits, around a star of mass M (speeds set for that star). */
export const createSystem = (M = 1) => ({
  t: 0, // years since J2000
  M,
  targetM: M,
  gradual: true,
  acc: 0,
  planets: PLANETS.map((p) => stateFromElements(p, GM_SUN * M)),
  /** @type {(Body | null)[]} heliocentric state once a moon has been pulled away, else null */
  lostMoons: MOONS.map(() => null),
  /** @type {boolean[]} swallowed by the giant Sun */
  engulfed: PLANETS.map(() => false),
  /** @type {boolean[]} moon swallowed: with its planet, or on its own after being pulled away */
  moonsEngulfed: MOONS.map(() => false),
  /** @type {boolean[]} torn apart by the centre's tides on a too-close pass */
  disrupted: PLANETS.map(() => false),
  /** @type {boolean[]} moon torn apart (it passes as close as its planet) */
  moonsDisrupted: MOONS.map(() => false),
})

/** @typedef {ReturnType<typeof createSystem>} System */

/**
 * @param {System} s @param {number} mass M☉ @param {boolean} gradual
 */
export const setSunMass = (s, mass, gradual) => {
  s.targetM = Math.min(MAX_SUN_MASS, Math.max(MIN_SUN_MASS, Number.isFinite(mass) ? mass : 1))
  s.gradual = gradual
  if (!gradual) s.M = s.targetM
}

/** A centre with no mass at all ("nothing there"): kept a hair above zero so orbit maths stays finite. */
export const NO_MASS = 1e-9

/**
 * Swap the centre for something of mass M in an instant (a thought experiment): the planets
 * keep their positions and speeds, only the pull changes. M = 0 means nothing is there.
 * @param {System} s @param {number} M M☉
 */
export const swapCenter = (s, M) => {
  s.M = s.targetM = Math.max(NO_MASS, Number.isFinite(M) ? M : 1)
  s.gradual = false
}

/** A moon's mass from its orbit (Kepler III is about the planet, so use rock-ice density instead). */
/** @param {typeof MOONS[number]} m */
const moonMassKg = (m) => (4 / 3) * Math.PI * (m.radiusKm * 1000) ** 3 * 2000 // ~2 g/cm³, rock and ice

/** Moon angle around its planet at time t (real period, so stripping uses the true phase). */
/** @param {number} i moon index @param {number} t years */
export const moonAngle = (i, t) => (2 * Math.PI * t * 365.25) / MOONS[i].periodDays

/** @param {Body} b @param {number} mu @param {number} h */
const leapfrog = (b, mu, h) => {
  const kick = (/** @type {number} */ dt) => {
    const r2 = b.x * b.x + b.y * b.y + b.z * b.z
    const f = -mu / (r2 * Math.sqrt(r2))
    b.vx += f * b.x * dt
    b.vy += f * b.y * dt
    b.vz += f * b.z * dt
  }
  kick(h / 2)
  b.x += b.vx * h
  b.y += b.vy * h
  b.z += b.vz * h
  kick(h / 2)
}

/**
 * Follow a body for time h, cutting the step so that a close, fast pass by the centre is
 * followed properly: each sub-step is at most 2 % of the time to cross the current distance
 * (r/v) and of the local orbit time (√(r³/μ)). Leapfrog with a fixed step would miss a pass that
 * lasts minutes and fling the body out with energy it never had. Returns false if the body came
 * inside rStop (torn apart), else true.
 * @param {Body} b @param {number} mu @param {number} h @param {number} rStop
 */
const follow = (b, mu, h, rStop) => {
  let left = h
  for (let n = 0; n < 100000 && left > 0; n++) {
    const r = Math.hypot(b.x, b.y, b.z)
    const v = Math.hypot(b.vx, b.vy, b.vz) || 1e-12
    const dt = Math.min(left, (0.02 * r) / v, 0.02 * Math.sqrt(r ** 3 / Math.max(mu, 1e-12)))
    leapfrog(b, mu, dt)
    left -= dt
    if (Math.hypot(b.x, b.y, b.z) < rStop) return false
  }
  return true
}

/**
 * Tidal disruption distance r_t ≈ R (M/m)^⅓ (Hills 1975; Rees 1988): closer than this the
 * centre's tides pull a body apart harder than its own gravity holds it. Order of magnitude
 * (the factor depends on the body's makeup and spin). For today's Sun it lies inside the Sun.
 * @param {number} radiusKm @param {number} massKg @param {number} M centre, M☉
 */
export const tidalDisruptionAU = (radiusKm, massKg, M) => (radiusKm / KM_PER_AU) * Math.cbrt((M * KG_PER_MSUN) / massKg)

/** Half the Hill radius: beyond this a moon is not held by its planet. */
/** @param {Body} p @param {number} massKg @param {number} M */
export const moonHoldRadiusAU = (p, massKg, M) =>
  0.5 * Math.hypot(p.x, p.y, p.z) * Math.cbrt(massKg / KG_PER_MSUN / (3 * M))

/** @param {System} s @param {number} h */
const step = (s, h) => {
  if (s.gradual && s.M !== s.targetM) {
    s.M += (s.targetM - s.M) * (1 - Math.exp(-h / GRADUAL_TAU_YEARS))
    if (Math.abs(s.M - s.targetM) < 1e-6) s.M = s.targetM
  }
  const mu = GM_SUN * s.M
  s.planets.forEach((p, i) => {
    if (s.engulfed[i] || s.disrupted[i]) return
    if (!follow(p, mu, h, tidalDisruptionAU(PLANETS[i].radiusKm, PLANETS[i].massKg, s.M))) s.disrupted[i] = true
  })
  s.t += h
  MOONS.forEach((m, i) => {
    if (s.moonsEngulfed[i] || s.moonsDisrupted[i]) return
    const lost = s.lostMoons[i]
    if (lost) {
      if (!follow(lost, mu, h, tidalDisruptionAU(m.radiusKm, moonMassKg(m), s.M))) s.moonsDisrupted[i] = true
      return
    }
    const pi = MOON_PLANET_INDEX[i]
    if (s.disrupted[pi]) {
      s.moonsDisrupted[i] = true
      return
    }
    if (s.engulfed[pi]) return
    const planet = s.planets[pi]
    const aAU = m.aKm / KM_PER_AU
    if (aAU < moonHoldRadiusAU(planet, PLANETS[pi].massKg, s.M)) return
    // Pulled away: carry on around the Sun from where it was, with the planet's velocity plus its own.
    const th = moonAngle(i, s.t)
    const v = (2 * Math.PI * aAU) / (m.periodDays / 365.25)
    s.lostMoons[i] = {
      x: planet.x + aAU * Math.cos(th), y: planet.y + aAU * Math.sin(th), z: planet.z,
      vx: planet.vx - v * Math.sin(th), vy: planet.vy + v * Math.cos(th), vz: planet.vz,
    }
  })
}

/**
 * Fixed-step advance: the same sim time gives the same state whatever the frame rate.
 * @param {System} s @param {number} dt real seconds @param {number} speed
 */
export const advance = (s, dt, speed = 1) => {
  s.acc += Math.min(Math.max(dt, 0), 0.25) * SIM_YEARS_PER_SECOND * speed
  while (s.acc >= STEP) {
    s.acc -= STEP
    step(s, STEP)
  }
  return s
}

/**
 * Osculating orbit of a body around the current Sun: shape, period, and whether it is bound.
 * @param {Body} b @param {number} M
 */
export const orbitOf = (b, M) => {
  const mu = GM_SUN * M
  const r = Math.hypot(b.x, b.y, b.z)
  const v2 = b.vx ** 2 + b.vy ** 2 + b.vz ** 2
  const energy = v2 / 2 - mu / r
  const rv = b.x * b.vx + b.y * b.vy + b.z * b.vz
  const ex = ((v2 - mu / r) * b.x - rv * b.vx) / mu
  const ey = ((v2 - mu / r) * b.y - rv * b.vy) / mu
  const ez = ((v2 - mu / r) * b.z - rv * b.vz) / mu
  const e = Math.hypot(ex, ey, ez)
  const bound = energy < 0
  const a = bound ? -mu / (2 * energy) : Infinity
  const hx = b.y * b.vz - b.z * b.vy
  const hy = b.z * b.vx - b.x * b.vz
  const hz = b.x * b.vy - b.y * b.vx
  return {
    r, a, e, bound,
    periodYears: bound ? Math.sqrt(a ** 3 / M) : Infinity,
    /** semi-latus rectum h²/μ: sets the size of an ellipse or of an escape path (hyperbola) */
    p: (hx * hx + hy * hy + hz * hz) / mu,
    /** speed, AU/yr (× 4.74 for km/s) */
    v: Math.sqrt(v2),
    /** perihelion direction (unit) and orbit normal, to draw the ellipse */
    P: e > 1e-9 ? [ex / e, ey / e, ez / e] : [b.x / r, b.y / r, b.z / r],
    N: (() => {
      const h = Math.hypot(hx, hy, hz)
      return [hx / h, hy / h, hz / h]
    })(),
  }
}

/**
 * Where a body on a bound orbit is dt years from now (dt < 0: in the past), following its present
 * Kepler ellipse. Used to draw where the planets have been. @param {Body} b @param {number} M
 * @param {number} dt years @returns {[number, number, number]}
 */
export const keplerShift = (b, M, dt) => {
  const o = orbitOf(b, M)
  const [px, py, pz] = o.P
  const [nx, ny, nz] = o.N
  const [qx, qy, qz] = [ny * pz - nz * py, nz * px - nx * pz, nx * py - ny * px] // Q = N × P
  const { a, e } = o
  const bb = a * Math.sqrt(1 - e * e)
  // eccentric anomaly now, from the position in the orbit's own plane
  const E0 = Math.atan2((b.x * qx + b.y * qy + b.z * qz) / bb, (b.x * px + b.y * py + b.z * pz) / a + e)
  const M1 = E0 - e * Math.sin(E0) + Math.sqrt((GM_SUN * M) / a ** 3) * dt
  let E = M1
  for (let k = 0; k < 8; k++) E -= (E - e * Math.sin(E) - M1) / (1 - e * Math.cos(E))
  const [x, y] = [a * (Math.cos(E) - e), bb * Math.sin(E)]
  return [x * px + y * qx, x * py + y * qy, x * pz + y * qz]
}

/**
 * Habitable zone (where a planet's surface could keep liquid water): the Sun's edges scale with √L.
 * Kopparapu et al. (2013): runaway greenhouse ~0.99 AU, maximum greenhouse ~1.70 AU.
 * @param {number} L star luminosity, L☉
 */
export const habitableZone = (L) => {
  const k = Math.sqrt(L)
  return { inner: 0.99 * k, outer: 1.7 * k }
}

/**
 * Equilibrium temperature of a planet with no atmosphere and no reflection, K.
 * 278.6 K at 1 AU from the Sun, ∝ L^¼ / √d.
 * @param {number} L L☉ @param {number} dAU
 */
export const equilibriumTemp = (L, dAU) => (278.6 * L ** 0.25) / Math.sqrt(dAU)

/** Main-sequence luminosity of a star of mass M (for the "set the mass yourself" mode). */
export { luminance as mainSequenceLuminance }

// ---- The Sun's own future ----

export const R_SUN_AU = 1 / 215 // Schröder & Smith 2008, Table 1 note

export { SUN_LIFE }
/** The Sun's own track: exactly Schröder & Smith's table. */
export const SUN_TRACK = trackOf(1)
export const SUN_STORY_SECONDS = trackSeconds(SUN_TRACK)
/** The Sun at a point of its story (seconds from "now"). @param {number} storySec */
export const sunAt = (storySec) => trackAt(SUN_TRACK, storySec)

/**
 * Change the Sun's mass slowly (adiabatically): over the millions of years the Sun takes, every
 * orbit keeps its shape and a·M stays constant, so positions scale by M_old/M_new and speeds by
 * the inverse. Exact for the slow limit, which the real mass loss is.
 * @param {System} s @param {number} M
 */
export const setSunMassAdiabatic = (s, M) => {
  const k = s.M / M
  for (const b of [...s.planets, ...s.lostMoons]) {
    if (!b) continue
    b.x *= k; b.y *= k; b.z *= k
    b.vx /= k; b.vy /= k; b.vz /= k
  }
  s.M = M
  s.targetM = M
}

/**
 * Planets inside the Sun's surface are swallowed (no tidal drag here, which would pull
 * them in sooner).
 * @param {System} s @param {number} sunRadiusAU
 */
export const engulf = (s, sunRadiusAU) => {
  s.planets.forEach((p, i) => {
    if (!s.engulfed[i] && Math.hypot(p.x, p.y, p.z) < sunRadiusAU) s.engulfed[i] = true
  })
  s.lostMoons.forEach((m, i) => {
    const inside = m ? Math.hypot(m.x, m.y, m.z) < sunRadiusAU : s.engulfed[MOON_PLANET_INDEX[i]]
    if (inside) s.moonsEngulfed[i] = true
  })
}

// ---- Tides from the giant Sun ----

/**
 * Helium core mass of a low-mass giant from its luminosity (core mass–luminosity relation,
 * L ≈ 2.3×10⁵ M_c⁶ L☉; Refsdal & Weigert 1970). Gives 0.48 M☉ at the Sun's RGB tip.
 * @param {number} L L☉ @param {number} M M☉
 */
export const coreMass = (L, M) => Math.min(M - 0.01, (L / 2.3e5) ** (1 / 6))

const SEC_PER_YEAR = 3.156e7
/**
 * Orbital decay from tides raised on a star with a deep convective envelope (equilibrium tide,
 * Zahn 1977, in the form used by Villaver & Livio 2009):
 *   (1/a) da/dt = −(f/τ) (M_env/M) q (1+q) (R/a)⁸,   f = 9/2 · min[1, (P/2τ)²],
 *   τ = (M_env R² / 3L)^⅓ (eddy turnover time, envelope base taken as R_env ≪ R).
 * The steep (R/a)⁸ means it only matters once the Sun is a giant. Drag in the Sun's thin
 * outer gas is not included. Returns the rate in 1/yr.
 * @param {{ M: number, L: number, R: number }} sun @param {number} aAU @param {number} planetMassKg
 */
export const tidalDecayRate = (sun, aAU, planetMassKg) => {
  const Menv = Math.max(0, sun.M - coreMass(sun.L, sun.M))
  if (Menv <= 0) return 0
  const R = sun.R * R_SUN_AU
  const tauSec = Math.cbrt((Menv * KG_PER_MSUN * (sun.R * 6.957e8) ** 2) / (3 * sun.L * 3.828e26))
  const tau = tauSec / SEC_PER_YEAR
  const P = Math.sqrt(aAU ** 3 / sun.M)
  const f = 4.5 * Math.min(1, (P / (2 * tau)) ** 2)
  const q = planetMassKg / KG_PER_MSUN / sun.M
  return (f / tau) * (Menv / sun.M) * q * (1 + q) * (R / aAU) ** 8
}

/**
 * One frame of a star's life for its planets: follow the track from `fromSec` to `toSec` of the
 * story, lose mass (slowly: orbits widen; in a supernova: all at once, so planets keep their speed
 * and fly off if over half the mass is gone), optionally let tides drag planets inward over the
 * real years that passed, and swallow anything inside the star.
 * @param {System} s @param {import('./stellarTrack.js').Track} track
 * @param {number} fromSec @param {number} toSec @param {boolean} tides
 */
export const trackStep = (s, track, fromSec, toSec, tides) => {
  const star = trackAt(track, toSec)
  if (star.M !== s.M) {
    if (star.sudden) s.M = s.targetM = star.M
    else setSunMassAdiabatic(s, star.M)
  }
  if (tides && toSec > fromSec && !star.sudden) {
    const years = (star.age - trackAt(track, fromSec).age) * 1e9
    s.planets.forEach((p, i) => {
      if (s.engulfed[i] || years <= 0) return
      const r0 = Math.hypot(p.x, p.y, p.z)
      let a = r0
      // sub-steps keep each one short next to the decay time, which shrinks fast as a falls
      let left = years
      for (let n = 0; n < 400 && left > 0; n++) {
        const rate = tidalDecayRate(star, a, PLANETS[i].massKg)
        if (rate <= 0) break
        const h = Math.min(left, 0.05 / rate)
        a *= Math.exp(-rate * h)
        left -= h
        if (a < star.R * R_SUN_AU) break
      }
      if (a === r0) return
      // shrink the (nearly circular) orbit: positions by k, speeds by 1/√k to stay in orbit
      const k = a / r0
      const kv = 1 / Math.sqrt(k)
      p.x *= k; p.y *= k; p.z *= k
      p.vx *= kv; p.vy *= kv; p.vz *= kv
    })
  }
  engulf(s, star.R * R_SUN_AU)
  return star
}

/** The Sun's life (Schröder & Smith 2008). @param {System} s @param {number} fromSec @param {number} toSec @param {boolean} tides */
export const lifeStep = (s, fromSec, toSec, tides) => trackStep(s, SUN_TRACK, fromSec, toSec, tides)
