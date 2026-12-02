// A star's whole life as a short table of key points (like the Sun's table of Schröder & Smith
// 2008), for any initial mass, so the planets can feel it. Units: M☉, L☉, R☉, Gyr.
//
// Where the numbers come from:
// - Shapes with mass: the analytic stellar-evolution formulae of Hurley, Pols & Tout (2000, MNRAS
//   315, 543; "SSE"), at Z = 0.02 (ζ = 0, so each coefficient is the α column of their Appendix).
// - Mass lost on the red-giant branch: Schröder & Cuntz (2005) wind, the one Schröder & Smith used.
// - White-dwarf mass: Cummings et al. (2018, ApJ 866, 21), MIST-based fit, eqs. 4–6.
// - Massive stars: lifetimes and masses at the end of H, He and C burning from Ekström et al.
//   (2012, A&A 537, A146) Table 2, non-rotating models; neutron-star mass from Hurley eq. 92.
// - Calibration: below 8 M☉ every point is scaled so that 1 M☉ gives the Sun's published table
//   exactly; the change with mass comes from the sources above.
import { luminance, radius } from './star.js'
import { lifeView, endingKind, remnantKind, DURATION } from './life.js'

export const TRACK_MIN_MASS = 0.8 // lighter stars outlive the Universe: none has left the main sequence yet
export const TRACK_MAX_MASS = 40
export const UNIVERSE_AGE_GYR = 13.8
export const SUPERNOVA_PEAK_L = 1e9 // L☉, core-collapse supernovae peak at ~10⁸–10⁹ L☉
export const RSG_MAX_R = 1500 // R☉, about the largest red supergiants measured (Levesque et al. 2005)

// ---- Hurley, Pols & Tout (2000) at Z = 0.02 ----
const Z = 0.02
const SIGMA = Math.log10(Z)
export const M_HEF = 1.995 // eq. 2: heaviest star with a degenerate helium core (helium flash)
const M_FGB = 13.048 / (1 + 0.0012) // eq. 3
const B1 = 0.397
const B2 = Math.min(Math.max(10 ** (-4.6739 - 0.9394 * SIGMA), -0.04167 + 55.67 * Z), 0.4771 - 9329.21 * Z ** 2.94)
const B3 = Math.max(10 ** Math.max(-0.1451, -2.2794 - 1.5175 * SIGMA - 0.254 * SIGMA ** 2), 0.7307 + 14265.1 * Z ** 3.395)
const B55 = Math.min(0.99164 - 743.123 * Z ** 2.83, 1.0422)

/** Luminosity at the end of the main sequence, eq. 8. @param {number} M */
export const lTMS = (M) => {
  const a14 = 3858.911
  return (1.031538 * a14 * M ** 3 + 1.043715 * a14 * M ** 4 + 785.9573 * M ** (7.19658 + 1.8)) / (a14 + 288.872 * M ** 5 + M ** 7.19658)
}

/** Radius at the end of the main sequence, eqs. 9 and 9a (joined by a straight line). @param {number} M */
export const rTMS = (M) => {
  const a17 = 10 ** Math.max(0.097 - 0.1072 * (SIGMA + 3), Math.max(0.097, Math.min(0.1461, 0.1461 + 0.1237 * (SIGMA + 2))))
  const a20 = 26.52091
  const low = (/** @type {number} */ m) => (0.2187715 * a20 + 1.46644 * a20 * m ** 1.472103) / (a20 + m ** 3.071048)
  const high = (/** @type {number} */ m) => (-8.672073e-2 * m ** 3 + 2.61789 * m ** 5.502535 + 1.075567e-2 * m ** 7.002535) / (1.476246 + m ** 5)
  if (M <= a17) return low(M)
  if (M >= a17 + 0.1) return high(M)
  return low(a17) + ((high(a17 + 0.1) - low(a17)) * (M - a17)) / 0.1
}

/** Luminosity at the base of the giant branch, eq. 10. @param {number} M */
const lBGB = (M) =>
  (95.11033 * M ** 4.597479 + 31.13458 * M ** 9.301992) / (1.413057 ** 6.682518 + 39.10862 * M ** 4.637345 + M ** 6.682518)

const lHeIHigh = (/** @type {number} */ M) => (107.1738 ** 2 + 734.8793 * M ** 3.8) / (9.219293 ** 2 + M ** 2)
/** Luminosity at helium ignition (tip of the red-giant branch for M < M_HeF), eq. 49. @param {number} M */
export const lHeI = (M) => {
  if (M >= M_HEF) return lHeIHigh(M)
  const b9 = 2751.631
  const b10 = -0.03820831
  const a1 = (b9 * M_HEF ** b10 - lHeIHigh(M_HEF)) / lHeIHigh(M_HEF)
  return (b9 * M ** b10) / (1 + a1 * Math.exp(15 * (M - M_HEF)))
}

/** Minimum luminosity during core helium burning, eq. 51 (M ≥ M_HeF). @param {number} M */
const lMinHe = (M) => {
  const b15 = 3.629118
  const b14 = 2.917412 ** b15
  const b16 = 4.916389 ** b15
  const b17 = 1 - 0.3880523
  const c = b17 / M_FGB ** 0.1 + (b16 * b17 - b14) / M_FGB ** (b15 + 0.1)
  return (lHeI(M) * (b14 + c * M ** (b15 + 0.1))) / (b16 + M ** b15)
}

/** Luminosity at the end of core helium burning, eq. 56 (M ≥ M_HeF). @param {number} M */
const lBAGB = (M) => {
  const b33 = 2.474401
  return (74.25137 ** b33 + 926.8325 * M ** (b33 + 1.8)) / (11.27018 ** b33 + M ** b33)
}

/** Giant-branch radius, eq. 46. @param {number} Mt current mass @param {number} L */
export const rGB = (Mt, L) =>
  Math.min(0.9960283 * Mt ** -0.2561062, 1.157338 * Mt ** -0.4022765) * (L ** B1 + B2 * L ** B3)

/** Asymptotic-giant-branch (and red-supergiant) radius, eq. 74. @param {number} M0 initial @param {number} Mt current @param {number} L */
export const rAGB = (M0, Mt, L) => {
  const high = Math.min(1.125124 * Mt ** -0.3349489, 1.467794 * Mt ** -0.4658512) * (L ** B1 + B2 * L ** (B55 * B3))
  const low = (1.110866 - 0.1584333 * Mt) * (L ** B1 + B2 * L ** B3)
  if (M0 >= M_HEF) return high
  if (M0 <= M_HEF - 0.2) return low
  return low + ((high - low) * (M0 - (M_HEF - 0.2))) / 0.2
}

/** Core mass at the end of core helium burning, eq. 66. @param {number} M */
const mcBAGB = (M) => (0.1445216 ** 4 * M ** (4 * 1.304129) + 0.5114149 ** 4) ** 0.25

/** Core mass–luminosity relation L = min(B Mc^q, D Mc^p), eq. 37, with its mass dependence. @param {number} M */
const coreLaw = (M) => {
  const D0 = 5.37
  const B = Math.max(3e4, 500 + 1.75e4 * M ** 0.6)
  const hiLogD = (/** @type {number} */ m) => Math.max(-1, 0.975 * D0 - 0.18 * m, 0.5 * D0 - 0.06 * m)
  if (M <= M_HEF) return { p: 6, q: 3, B, D: 10 ** D0 }
  if (M >= 2.5) return { p: 5, q: 2, B, D: 10 ** hiLogD(M) }
  const x = (M - M_HEF) / (2.5 - M_HEF)
  return { p: 6 - x, q: 3 - x, B, D: 10 ** (D0 + (hiLogD(2.5) - D0) * x) }
}
/** @param {number} M @param {number} Mc */
const lumFromCore = (M, Mc) => {
  const { p, q, B, D } = coreLaw(M)
  return Math.min(B * Mc ** q, D * Mc ** p)
}
/** @param {number} M @param {number} L */
const coreFromLum = (M, L) => {
  const { p, q, B, D } = coreLaw(M)
  return Math.max((L / D) ** (1 / p), (L / B) ** (1 / q))
}

/** Naked helium star radius (a Wolf–Rayet star's size), eq. 78. @param {number} M */
const rZHe = (M) => (0.2391 * M ** 4.6) / (M ** 4 + 0.162 * M ** 3 + 0.0065)
/** White-dwarf radius, eq. 91 (Chandrasekhar mass 1.44). @param {number} M */
export const rWD = (M) => 0.0115 * Math.sqrt((1.44 / M) ** (2 / 3) - (M / 1.44) ** (2 / 3))
/** Carbon–oxygen white-dwarf luminosity after cooling for t Myr, eq. 90 (Mestel cooling). @param {number} M @param {number} t */
export const lWD = (M, t) => (635 * M * Z ** 0.4) / (15 * (t + 0.1)) ** 1.4
export const WD_COOLING_MYR = 100 // the story's last row: 100 Myr after the AGB (12.3 → 12.4 Gyr for the Sun)

/**
 * Mass lost on the red-giant branch, M☉: the Schröder & Cuntz (2005) wind
 * Ṁ = 8×10⁻¹⁴ L R / M (Teff/4000 K)^3.5 (1 + g☉/4300 g) M☉/yr, integrated while the helium core
 * grows (dMc/dt = A_H L, Hurley §5.2) from the base of the giant branch to helium ignition.
 * @param {number} M
 */
const rgbMassLoss = (M) => {
  const AH = 10 ** Math.max(-4.8, Math.min(-5.7 + 0.8 * M, -4.1 + 0.14 * M)) * 1e-6 // M☉ L☉⁻¹ yr⁻¹
  const L0 = lBGB(M)
  const L1 = lHeI(M)
  const N = 400
  let m = M
  let Lp = L0
  let mc = coreFromLum(M, L0)
  for (let i = 1; i <= N; i++) {
    const L = L0 * (L1 / L0) ** (i / N)
    const mc2 = coreFromLum(M, L)
    const Lm = Math.sqrt(L * Lp)
    const R = rGB(m, Lm)
    const T = 5772 * (Lm / R ** 2) ** 0.25
    const mdot = ((8e-14 * Lm * R) / m) * (T / 4000) ** 3.5 * (1 + R ** 2 / (4300 * m))
    m -= mdot * ((mc2 - mc) / (AH * Lm))
    mc = mc2
    Lp = L
  }
  return M - m
}

/** White-dwarf mass from initial mass, Cummings et al. (2018) MIST-based IFMR. @param {number} Mi */
export const whiteDwarfMass = (Mi) => (Mi < 2.85 ? 0.08 * Mi + 0.489 : Mi < 3.6 ? 0.187 * Mi + 0.184 : 0.107 * Mi + 0.471)

// ---- Ekström et al. (2012), Table 2, non-rotating ----
const EK_MASS = [0.8, 0.9, 1, 1.1, 1.25, 1.35, 1.5, 1.7, 2, 2.5, 3, 4, 5, 7, 9, 12, 15, 20, 25, 32, 40]
const EK_TH = [21552.716, 13461.1, 8540.32, 5464.714, 4352.893, 3221.584, 2241.796, 1633.828, 1008.831, 537.935, 320.585, 152.082, 88.193, 41.721, 26.261, 15.33, 11.015, 7.74, 6.31, 5.207, 4.439] // Myr
const EK_HIGH = [9, 12, 15, 20, 25, 32, 40]
const EK_END_H = [8.993, 11.94, 14.812, 19.672, 24.18, 30.107, 36.509] // M☉ at the end of H burning
const EK_END_HE = [8.802, 11.364, 13.34, 9.024, 8.757, 11.151, 13.02] // end of He burning
const EK_END_C = [8.802, 11.308, 13.249, 8.635, 8.289, 10.922, 12.821] // end of C burning (9 M☉: not computed, end of He used)
const EK_T_HE = [3.492, 2.124, 1.315, 0.874, 0.692, 0.543, 0.478] // Myr
/** Linear in log M between grid points; below the grid, scale the first point with M. @param {number[]} xs @param {number[]} ys @param {number} x @param {boolean} [logY] */
const interp = (xs, ys, x, logY = false) => {
  if (x <= xs[0]) return ys[0] * (logY ? 1 : x / xs[0])
  let i = 1
  while (i < xs.length - 1 && x > xs[i]) i++
  const f = Math.min(1, (Math.log(x) - Math.log(xs[i - 1])) / (Math.log(xs[i]) - Math.log(xs[i - 1])))
  return logY ? ys[i - 1] * (ys[i] / ys[i - 1]) ** f : ys[i - 1] + (ys[i] - ys[i - 1]) * f
}
/** Main-sequence lifetime, Gyr (Ekström et al. 2012). @param {number} M */
export const mainSequenceGyr = (M) => interp(EK_MASS, EK_TH, M, true) / 1000

// ---- The Sun ----

/**
 * The Sun's evolution, Schröder & Smith (2008, MNRAS 386, 155), Table 1: age [Gyr], mass [M☉],
 * luminosity [L☉], radius [R☉]. The white dwarf is not in their table: their final mass 0.5405 M☉,
 * with radius and brightness from Hurley et al. (2000) eqs. 91 and 90 after 100 Myr of cooling.
 * `secs` is how long each step takes on screen.
 */
export const SUN_LIFE = [
  { age: 4.58, M: 1, L: 1, R: 1, phase: 'ms', secs: 0 },
  { age: 7.13, M: 1, L: 1.26, R: 1.11, phase: 'ms', secs: 3 },
  { age: 10.0, M: 1, L: 1.84, R: 1.37, phase: 'ms', secs: 3 },
  { age: 12.17, M: 0.668, L: 2730, R: 256, phase: 'rgb', secs: 8 },
  { age: 12.17, M: 0.668, L: 53.7, R: 11.2, phase: 'he', secs: 2.5 },
  { age: 12.3, M: 0.546, L: 2090, R: 149, phase: 'agb', secs: 5 },
  { age: 12.3, M: 0.544, L: 4170, R: 179, phase: 'agb', secs: 1.5 },
  { age: 12.4, M: 0.5405, L: lWD(0.5405, WD_COOLING_MYR), R: rWD(0.5405), phase: 'wd', secs: 7 },
]

// Where the Sun's later rows sit between the red-giant tip mass and the white dwarf.
const SUN_TIP = SUN_LIFE[3].M
const SUN_WD = SUN_LIFE[7].M
const AGB_LEFT = [(SUN_LIFE[5].M - SUN_WD) / (SUN_TIP - SUN_WD), (SUN_LIFE[6].M - SUN_WD) / (SUN_TIP - SUN_WD)]
// The Sun's main sequence brightens and swells along this path between its start and end rows.
const MS_SHAPE_L = Math.log(SUN_LIFE[1].L / SUN_LIFE[0].L) / Math.log(SUN_LIFE[2].L / SUN_LIFE[0].L)
const MS_SHAPE_R = Math.log(SUN_LIFE[1].R / SUN_LIFE[0].R) / Math.log(SUN_LIFE[2].R / SUN_LIFE[0].R)

/** Key points of a star that ends as a white dwarf, before calibration. @param {number} M @param {number} dM @param {number} Mf */
const lowRaw = (M, dM, Mf) => {
  const L0 = luminance(M)
  const R0 = radius(M)
  const Le = lTMS(M)
  const Re = rTMS(M)
  // A wind strong enough to strip the whole envelope would leave a star with no red-giant tip;
  // keep a thin envelope (a blue horizontal-branch star) instead.
  const Mtip = Math.max(M - dM, Mf + 0.02)
  const Ltip = lHeI(M)
  const Lhe = lMinHe(Math.max(M, M_HEF)) // low-mass stars share the red-clump brightness
  // AGB tip: luminosity follows the core without third dredge-up (Hurley §5.4, eqs. 66, 69, 73)
  const mcB = mcBAGB(M)
  const mcDU = mcB <= 0.8 ? mcB : 0.44 * mcB + 0.448
  const lambda = Math.min(0.9, 0.3 + 0.001 * M ** 5)
  const mcNoDU = mcDU + Math.max(0, Mf - mcDU) / (1 - lambda)
  const Lagb = lumFromCore(M, mcNoDU)
  const Ma = Mf + AGB_LEFT[0] * (Mtip - Mf)
  const Mb = Mf + AGB_LEFT[1] * (Mtip - Mf)
  return [
    { M, L: L0, R: R0 },
    { M, L: L0 * (Le / L0) ** MS_SHAPE_L, R: R0 * (Re / R0) ** MS_SHAPE_R },
    { M, L: Le, R: Re },
    { M: Mtip, L: Ltip, R: rGB(Mtip, Ltip) },
    { M: Mtip, L: Lhe, R: rGB(Mtip, Lhe) },
    { M: Ma, L: Lagb / 2, R: rAGB(M, Ma, Lagb / 2) },
    { M: Mb, L: Lagb, R: rAGB(M, Mb, Lagb) },
    { M: Mf, L: lWD(Mf, WD_COOLING_MYR), R: rWD(Mf) },
  ]
}

const SUN_DM = SUN_LIFE[0].M - SUN_TIP
const DM_SCALE = SUN_DM / rgbMassLoss(1)
// Schröder & Smith's final mass sits 0.03 M☉ below the Cummings fit (inside its 0.06 M☉ scatter);
// carry that offset for Sun-like stars and let it fade out by 2 M☉.
const MF_OFFSET = SUN_WD - whiteDwarfMass(1)
/** @param {number} M */
const finalMass = (M) => Math.min(M, whiteDwarfMass(M) + MF_OFFSET * Math.min(1, Math.max(0, 2 - M)))
const SUN_RAW = lowRaw(1, SUN_DM, SUN_WD)
const CAL = SUN_RAW.map((r, i) => ({ L: SUN_LIFE[i].L / r.L, R: SUN_LIFE[i].R / r.R }))

/**
 * @typedef {{ age: number, M: number, L: number, R: number, phase: string, secs: number }} Row
 * @typedef {{ mass: number, quiet: boolean, rows: Row[], isSun: boolean, massive: boolean,
 *   ending: string, remnant: string, Mrem: number, Lrem: number, Rrem: number, rowSeconds: number }} Track
 */

/** @param {Row[]} rows */
const sumSecs = (rows) => rows.reduce((t, r) => t + r.secs, 0)

/**
 * The life of a star of initial mass M (0.8–40 M☉).
 * @param {number} mass @param {boolean} [quiet] black holes only: collapse without a supernova
 * @returns {Track}
 */
export const trackOf = (mass, quiet = false) => {
  const M = Math.min(TRACK_MAX_MASS, Math.max(TRACK_MIN_MASS, Number.isFinite(mass) ? mass : 1))
  const ageScale = mainSequenceGyr(M) / mainSequenceGyr(1)
  if (M < 8) {
    const raw = lowRaw(M, rgbMassLoss(M) * DM_SCALE, finalMass(M))
    const rows = raw.map((r, i) => ({
      ...SUN_LIFE[i],
      age: SUN_LIFE[i].age * ageScale,
      M: r.M,
      L: r.L * CAL[i].L,
      R: r.R * CAL[i].R,
    }))
    const wd = rows[rows.length - 1]
    return { mass: M, quiet: false, rows: M === 1 ? SUN_LIFE : rows, isSun: M === 1, massive: false, ending: 'planetary-nebula', remnant: 'white-dwarf', Mrem: wd.M, Lrem: wd.L, Rrem: wd.R, rowSeconds: sumSecs(rows) }
  }
  // Massive stars (no calibration: their key points come straight from the sources)
  const tH = mainSequenceGyr(M)
  const tHe = interp(EK_HIGH, EK_T_HE, M, true) / 1000
  const MH = interp(EK_HIGH, EK_END_H, M)
  const MHe = interp(EK_HIGH, EK_END_HE, M)
  const MC = interp(EK_HIGH, EK_END_C, M)
  const Lrsg = lBAGB(M)
  const mcSN = Math.min(MC, Math.max(1.44, 0.773 * mcBAGB(M) - 0.35)) // eq. 75
  const Lpre = lumFromCore(M, mcSN)
  // 25–40 M☉ shed their hydrogen envelope and shrink to Wolf–Rayet stars before exploding
  // (Ekström et al. 2012); 20 M☉ is on the verge, so blend across 20–25 M☉.
  const wr = Math.min(1, Math.max(0, (M - 20) / 5))
  // Supergiant radii use the mass the star had entering that phase: with the much lower final
  // mass, eq. 74 would give radii beyond the largest red supergiants seen (~1500 R☉,
  // Levesque et al. 2005).
  const rsgR = (/** @type {number} */ L) => Math.min(RSG_MAX_R, rAGB(M, MH, L))
  const Rpre = rsgR(Lpre) ** (1 - wr) * rZHe(MC) ** wr
  const rows = [
    { age: 0.536 * tH, M, L: luminance(M), R: radius(M), phase: 'ms', secs: 0 },
    { age: tH, M: MH, L: lTMS(M), R: rTMS(M), phase: 'ms', secs: 6 },
    { age: tH + tHe * 0.9, M: MHe, L: Lrsg, R: rsgR(Lrsg), phase: 'rsg', secs: 8 },
    { age: tH + tHe, M: MC, L: Lpre, R: Rpre, phase: wr > 0.5 ? 'wr' : 'rsg', secs: 4 },
  ]
  const ending = endingKind(M, quiet)
  const remnant = remnantKind(M)
  const Mrem = remnant === 'neutron-star' ? 1.17 + 0.09 * mcSN : ending === 'failed-supernova' ? MC : mcSN
  return {
    mass: M, quiet, rows, isSun: false, massive: true, ending, remnant, Mrem,
    // Hurley eqs. 93–94: a young neutron star (10 km, ~2×10⁶ K); a black hole gives no light
    Lrem: remnant === 'neutron-star' ? 2 * Mrem ** (2 / 3) : 0,
    Rrem: remnant === 'neutron-star' ? 1.4e-5 : 4.24e-6 * Mrem,
    rowSeconds: sumSecs(rows),
  }
}

/** @param {number} x */
const smooth = (x) => x * x * (3 - 2 * x)
const clamp01 = (/** @type {number} */ x) => Math.min(1, Math.max(0, x))

/** Total story length in seconds (Infinity for massive stars: the remnant stays). @param {Track} track */
export const trackSeconds = (track) => (track.massive ? Infinity : track.rowSeconds)

/**
 * The star at a point of its story (seconds from the start).
 * Sizes and brightness are interpolated in log space between key points, mass linearly; the
 * temperature follows from L = 4πR²σT⁴. A massive star then explodes or collapses on the same
 * timeline and with the same look as the star-life lesson (`view`).
 * @param {Track} track @param {number} sec
 */
export const trackAt = (track, sec) => {
  const rows = track.rows
  if (track.massive && sec > track.rowSeconds) return endingAt(track, sec - track.rowSeconds)
  let t = Math.min(Math.max(sec, 0), track.rowSeconds)
  let i = 1
  while (i < rows.length - 1 && t > rows[i].secs) t -= rows[i++].secs
  const a = rows[i - 1]
  const b = rows[i]
  const x = smooth(Math.min(1, t / b.secs))
  const L = a.L * (b.L / a.L) ** x
  const R = a.R * (b.R / a.R) ** x
  let age = a.age + (b.age - a.age) * x
  // Climbing the red-giant branch, brightness is fed by the growing helium core, so the last
  // big swelling is quick: Δt = 1.854 Gyr · (L^-5/6 − L_tip^-5/6) from L = 2.3×10⁵ M_c⁶.
  if (track.isSun && b.phase === 'rgb') age = Math.max(age, b.age - 1.854 * (L ** (-5 / 6) - b.L ** (-5 / 6)))
  return {
    age, M: a.M + (b.M - a.M) * x, L, R, T: 5772 * (L / R ** 2) ** 0.25,
    phase: x < 0.5 && a.phase !== b.phase && i > 1 ? a.phase : b.phase,
    sudden: false, view: /** @type {ReturnType<typeof lifeView> | null} */ (null),
  }
}

/** A massive star's end: supernova or quiet collapse, then the remnant. @param {Track} track @param {number} t */
const endingAt = (track, t) => {
  const pre = track.rows[track.rows.length - 1]
  const phase = t < DURATION.ending ? 'ending' : 'remnant'
  const life = { mass: track.mass, phase, t: phase === 'ending' ? t : t - DURATION.ending, acc: 0, quiet: track.quiet }
  const v = lifeView(/** @type {any} */ (life))
  const u = phase === 'ending' ? t / DURATION.ending : 1
  // Follow the lesson's timing for the collapse: the fraction of the way (in log size) its star
  // has gone from giant to remnant, applied from this star's own pre-supernova size.
  const giant = lifeView(/** @type {any} */ ({ mass: track.mass, phase: 'giant', t: DURATION.giant, acc: 0, quiet: track.quiet })).radius
  const rem = lifeView(/** @type {any} */ ({ mass: track.mass, phase: 'remnant', t: 0, acc: 0, quiet: track.quiet })).radius
  const w = clamp01(Math.log(v.radius / giant) / Math.log(rem / giant))
  const R = pre.R * (track.Rrem / pre.R) ** w
  let L = pre.L * (Math.max(track.Lrem, 1e-6) / pre.L) ** w
  if (track.ending === 'supernova') {
    const f = u < 0.4 ? smooth(clamp01((u - 0.05) / 0.35)) : 1 - smooth(clamp01((u - 0.4) / 0.6))
    L = L ** (1 - f) * SUPERNOVA_PEAK_L ** f
  }
  if (track.remnant === 'black-hole' && v.body.glow === 0) L = 0
  return {
    age: pre.age, M: u >= 0.05 ? track.Mrem : pre.M, L, R,
    T: phase === 'remnant' && L > 0 ? 5772 * (L / R ** 2) ** 0.25 : v.temperature,
    phase, sudden: true, view: v,
  }
}

/** Seconds at which each stage starts (for a "next stage" button). @param {Track} track */
export const stageStarts = (track) => {
  const out = []
  let t = 0
  for (let i = 1; i < track.rows.length; i++) {
    // trackAt switches the label halfway along the step into a new phase
    if (track.rows[i].phase !== track.rows[i - 1].phase) out.push(t + track.rows[i].secs / 2)
    t += track.rows[i].secs
  }
  if (track.massive) out.push(track.rowSeconds, track.rowSeconds + DURATION.ending)
  return out
}
