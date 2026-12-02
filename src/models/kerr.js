// The shadow of a spinning (Kerr) black hole, as seen by a distant observer.
// Bardeen (1973), "Timelike and null geodesics in the Kerr metric": photons on the unstable
// spherical orbits r between the prograde and retrograde photon-orbit radii trace the edge of
// the shadow on the observer's sky. Units: M = GM/c² = 1 (so r_s = 2), spin a = J/(Mc) in 0..1.
//
// Sky coordinates: α along the line where the hole's equator crosses the view, positive on the
// side receding from the observer; β along the projected spin axis. A spinning hole's shadow is
// flattened and shifted on the side turning towards us (prograde photons orbit closer in).

/** The Schwarzschild shadow radius 3√3 M (photon capture impact parameter). */
export const SCHWARZSCHILD_SHADOW = 3 * Math.sqrt(3)
/** Spin assumed for the picture: measured stellar black-hole spins range ~0.1 to >0.95. */
export const PICTURE_SPIN = 0.7

/** @param {number} a */
const photonOrbits = (a) => [
  2 * (1 + Math.cos((2 / 3) * Math.acos(-a))), // prograde (smallest)
  2 * (1 + Math.cos((2 / 3) * Math.acos(a))), // retrograde (largest)
]

/**
 * Edge of the shadow, as a radius (in M) at N equally spaced position angles φ = 2πk/N measured
 * from the +α axis towards +β. The hole's centre is always inside, so one radius per angle.
 * @param {number} a spin 0..1 @param {number} incl angle between spin axis and line of sight, rad
 * @param {number} [N]
 */
export const kerrShadow = (a, incl, N = 64) => {
  const out = new Float32Array(N)
  if (a < 1e-3) return out.fill(SCHWARZSCHILD_SHADOW)
  const th = Math.min(Math.PI - 0.02, Math.max(0.02, incl)) // pole-on is the a→circle limit
  const s = Math.sin(th)
  const c = Math.cos(th)
  const [r1, r2] = photonOrbits(a)
  /** @type {[number, number][]} */
  const pts = []
  const K = 600
  for (let k = 0; k <= K; k++) {
    const r = r1 + ((r2 - r1) * k) / K
    const xi = (r * r * (3 - r) - a * a * (r + 1)) / (a * (r - 1))
    const eta = (r ** 3 * (4 * a * a - r * (r - 3) ** 2)) / (a * a * (r - 1) ** 2)
    const b2 = eta + a * a * c * c - xi * xi * (c / s) ** 2
    if (b2 < 0) continue
    const al = -xi / s
    const be = Math.sqrt(b2)
    pts.push([Math.atan2(be, al), Math.hypot(al, be)], [Math.atan2(-be, al), Math.hypot(al, be)])
  }
  // Sort by angle and read the radius off at each bin (wrapping round).
  pts.sort((p, q) => p[0] - q[0])
  const n = pts.length
  for (let k = 0; k < N; k++) {
    let phi = (2 * Math.PI * k) / N
    if (phi > Math.PI) phi -= 2 * Math.PI
    let j = pts.findIndex((p) => p[0] >= phi)
    if (j < 0) j = 0
    const [p0, p1] = [pts[(j - 1 + n) % n], pts[j]]
    let span = p1[0] - p0[0]
    let off = phi - p0[0]
    if (span <= 0) span += 2 * Math.PI
    if (off < 0) off += 2 * Math.PI
    out[k] = p0[1] + ((p1[1] - p0[1]) * Math.min(1, off / span))
  }
  return out
}

/** Smallest shadow radius over all viewing angles (edge-on, prograde side), in M. @param {number} a */
export const kerrMinShadow = (a) => Math.min(...kerrShadow(a, Math.PI / 2))

/** Event-horizon radius r₊ = M(1 + √(1 − a²)), in M. @param {number} a */
export const horizonRadius = (a) => 1 + Math.sqrt(1 - a * a)

/**
 * Innermost stable circular orbit for gas orbiting with the spin (prograde), in M: inside it gas
 * plunges in, so a thin disk ends here. Bardeen, Press & Teukolsky (1972), eq. 2.21.
 * @param {number} a
 */
export const iscoRadius = (a) => {
  const z1 = 1 + Math.cbrt(1 - a * a) * (Math.cbrt(1 + a) + Math.cbrt(1 - a))
  const z2 = Math.sqrt(3 * a * a + z1 * z1)
  return 3 + z2 - Math.sqrt((3 - z1) * (3 + z1 + 2 * z2))
}
