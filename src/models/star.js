// Main-sequence star model. Units: solar (M☉, L☉, R☉), kelvin, years.

/** IAU 2015 nominal solar effective temperature (Resolution B3). */
export const SUN_TEFF_K = 5772

export const MIN_MASS = 0.1
export const MAX_MASS = 40

/** @param {number} mass M☉ */
export const clampMass = (mass) =>
  Math.min(MAX_MASS, Math.max(MIN_MASS, Number.isFinite(mass) ? mass : 1))

/**
 * Mass–luminance relation, piecewise fit (Duric 2004, Advanced Astrophysics).
 * @param {number} mass M☉
 * @returns {number} L☉
 */
export const luminance = (mass) => {
  if (mass < 0.43) return 0.23 * mass ** 2.3
  if (mass < 2) return mass ** 4
  if (mass < 55) return 1.4 * mass ** 3.5
  return 32000 * mass
}

/**
 * Approximate main-sequence mass–radius relation: R ∝ M^0.8 below 1 M☉, M^0.57 above.
 * @param {number} mass M☉
 * @returns {number} R☉
 */
export const radius = (mass) => mass ** (mass < 1 ? 0.8 : 0.57)

/**
 * Effective temperature from Stefan–Boltzmann, L = 4πR²σT⁴, in solar units.
 * @param {number} lum L☉
 * @param {number} rad R☉
 */
export const temperature = (lum, rad) => SUN_TEFF_K * (lum / rad ** 2) ** 0.25

/**
 * Main-sequence lifetime ≈ 10¹⁰ yr × M^-2.5.
 * @param {number} mass M☉
 */
export const lifetimeYears = (mass) => 1e10 * mass ** -2.5

/**
 * Likely end state by initial mass. Boundaries are uncertain in reality.
 * @param {number} mass M☉
 * @returns {'brown-dwarf' | 'white-dwarf' | 'neutron-star' | 'black-hole'}
 */
export const fate = (mass) => {
  if (mass < 0.08) return 'brown-dwarf'
  if (mass < 8) return 'white-dwarf'
  if (mass < 20) return 'neutron-star'
  return 'black-hole'
}

// CIE 1931 colour-matching functions, multi-lobe fit by Wyman, Sloan & Shirley (2013, JCGT 2(2)).
/** @param {number} x @param {number} mu @param {number} s1 @param {number} s2 */
const lobe = (x, mu, s1, s2) => {
  const t = (x - mu) / (x < mu ? s1 : s2)
  return Math.exp(-0.5 * t * t)
}

/**
 * CIE 1931 x̄ȳz̄ at a wavelength.
 * @param {number} nm
 * @returns {[number, number, number]}
 */
const cmf = (nm) => [
  1.056 * lobe(nm, 599.8, 37.9, 31) + 0.362 * lobe(nm, 442, 16, 26.7) - 0.065 * lobe(nm, 501.1, 20.4, 26.2),
  0.821 * lobe(nm, 568.8, 46.9, 40.5) + 0.286 * lobe(nm, 530.9, 16.3, 31.1),
  1.217 * lobe(nm, 437, 11.8, 36) + 0.681 * lobe(nm, 459, 26, 13.8),
]

/**
 * XYZ → linear sRGB (D65), scaled so the brightest channel is 1.
 * @param {number} X @param {number} Y @param {number} Z
 * @returns {[number, number, number]}
 */
const xyzToRgb = (X, Y, Z) => {
  // shortcut: out-of-gamut channels clip to 0; spectral lines are outside sRGB, so their hue is approximate
  const rgb = [
    3.2406 * X - 1.5372 * Y - 0.4986 * Z,
    -0.9689 * X + 1.8758 * Y + 0.0415 * Z,
    0.0557 * X - 0.204 * Y + 1.057 * Z,
  ].map((c) => Math.max(0, c))
  const max = Math.max(...rgb)
  return /** @type {[number, number, number]} */ (rgb.map((c) => c / max))
}

/**
 * Colour of a blackbody, as linear sRGB scaled so the brightest channel is 1.
 * Integrates Planck's law against the CIE observer.
 * @param {number} tempK
 */
export const blackbodyLinearRgb = (tempK) => {
  let X = 0
  let Y = 0
  let Z = 0
  for (let nm = 380; nm <= 780; nm += 5) {
    const m = nm * 1e-9
    const planck = 1 / (m ** 5 * Math.expm1(1.4388e-2 / (m * tempK)))
    const [x, y, z] = cmf(nm)
    X += planck * x
    Y += planck * y
    Z += planck * z
  }
  return xyzToRgb(X, Y, Z)
}

/**
 * Colour of a single emission line (e.g. Hα 656.3 nm, [O III] 500.7 nm).
 * @param {number} nm
 */
export const emissionLinearRgb = (nm) => xyzToRgb(...cmf(nm))

/**
 * Picture size for a physical radius. Radii span ~10⁻⁵ R☉ (neutron star) to ~10³ R☉
 * (supergiant), so the picture uses R^0.22: equal ratios in R give equal ratios on screen.
 * @param {number} radiusSun R☉
 */
export const displaySize = (radiusSun) => radiusSun ** 0.22

/**
 * Same colour as a CSS hex string (gamma-encoded sRGB).
 * @param {number} tempK
 */
export const blackbodyHex = (tempK) =>
  '#' +
  blackbodyLinearRgb(tempK)
    .map((c) => (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055))
    .map((c) => Math.round(c * 255).toString(16).padStart(2, '0'))
    .join('')

/**
 * Everything the scene needs for one star. Display values are exaggerated for the
 * picture and must be labelled: size via displaySize(), glow from log L.
 * @param {number} massInput M☉
 */
export const describeStar = (massInput) => {
  const mass = clampMass(massInput)
  const L = luminance(mass)
  const R = radius(mass)
  const T = temperature(L, R)
  return {
    mass,
    luminance: L,
    radius: R,
    temperature: T,
    lifetimeYears: lifetimeYears(mass),
    fate: fate(mass),
    color: blackbodyLinearRgb(T),
    colorHex: blackbodyHex(T),
    displayRadius: displaySize(R),
    displayGlow: 1.2 + 0.22 * Math.log10(L),
  }
}
