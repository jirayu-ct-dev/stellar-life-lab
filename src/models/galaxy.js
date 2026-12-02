// The Sun's motion around the Milky Way, and the sizes of what is drawn around the centre.
// Units: kpc, km/s, Myr. 1 kpc / (km/s) = 977.8 Myr.

export const MYR_PER_KPC_PER_KMS = 977.8
export const LY_PER_PC = 3.2616

/** Distance of the Sun from the Galactic Centre, kpc (GRAVITY Collaboration 2019: 8.178). */
export const R0_KPC = 8.178
/** Circular speed at the Sun, km/s (Eilers et al. 2019: 229). */
export const V0_KMS = 229
/** One trip round the Galaxy, Myr. */
export const ORBIT_MYR = (2 * Math.PI * R0_KPC * MYR_PER_KPC_PER_KMS) / V0_KMS

// Up and down through the disk: the Sun is now ~20.8 pc above the mid-plane (Bennett & Bovy 2019),
// moving up at 7.25 km/s (Schönrich, Binney & Dehnen 2010). Near the plane the disk's pull grows
// with height, so the Sun bobs like a spring: ν² = 4πGρ₀ with the local density
// ρ₀ = 0.097 M☉/pc³ (McKee, Parravano & Hollenbach 2015). Valid while |z| ≪ the disk's ~300 pc.
export const Z0_PC = 20.8
export const W0_KMS = 7.25
export const RHO0 = 0.097
const G_PC = 4.301e-3 // pc (km/s)² / M☉
/** Vertical angular frequency, km/s per pc. */
const NU = Math.sqrt(4 * Math.PI * G_PC * RHO0)
export const Z_PERIOD_MYR = ((2 * Math.PI) / NU) * (MYR_PER_KPC_PER_KMS / 1000)
export const Z_AMP_PC = Math.hypot(Z0_PC, W0_KMS / NU)

// Spiral arms and bar turn as patterns, not with the stars: arms near the Sun's own rate
// (Dias et al. 2019: 28.2 km/s/kpc, corotation close to the Sun), the bar faster
// (Portail et al. 2017: 39 km/s/kpc).
export const OMEGA_ARMS = 28.2
export const OMEGA_BAR = 39
/** Pattern turn in radians after t Myr. @param {number} omega km/s/kpc @param {number} t */
export const patternAngle = (omega, t) => (omega * t) / MYR_PER_KPC_PER_KMS

/** Sagittarius A*: 4.30 million M☉ (GRAVITY Collaboration 2022). */
export const SGR_A_MASS = 4.3e6
/** Its event horizon (non-spinning), km: 2.95 km per M☉. */
export const SGR_A_RS_KM = 2.95 * SGR_A_MASS

// The disk as drawn: stars thin out with scale length 2.6 kpc (Bland-Hawthorn & Gerhard 2016);
// four arms with pitch angle ~12° (Reid et al. 2019); a bar ~5 kpc long each way, at ~27° to the
// Sun–centre line (Wegg, Gerhard & Portail 2015).
export const DISK_SCALE_KPC = 2.6
export const ARM_PITCH_DEG = 12
export const BAR_HALF_KPC = 5
export const BAR_ANGLE_DEG = 27

/**
 * Vertical warp of the Milky Way's outer disk in kpc (Skowron et al. 2019; Chen et al. 2019):
 * flat inside r ≈ 8 kpc, then bending gently into an S-shape reaching ~0.95 kpc at r = 16 kpc.
 * @param {number} rKpc galactocentric radius [kpc]
 * @param {number} theta angle around the disk [rad]
 */
export const diskWarpKpc = (rKpc, theta) => {
  if (rKpc <= 8) return 0
  const u = Math.min(1, (rKpc - 8) / 8)
  return 0.95 * u * u * Math.sin(theta)
}

/**
 * Where the Sun is t Myr from now: on a circle of radius R0 (its real orbit is slightly
 * elliptical), angle θ growing with time, bobbing z above the plane.
 * @param {number} t Myr
 */
export const sunAt = (t) => {
  const th = (V0_KMS / R0_KPC) * (t / MYR_PER_KPC_PER_KMS)
  const w = (NU * 1000) / MYR_PER_KPC_PER_KMS // rad per Myr
  const zPc = Z0_PC * Math.cos(w * t) + (W0_KMS / NU) * Math.sin(w * t)
  const vz = -Z0_PC * NU * Math.sin(w * t) + W0_KMS * Math.cos(w * t)
  return { theta: th, rKpc: R0_KPC, zPc, vz, orbits: t / ORBIT_MYR }
}

// The solar system's tilt: the ecliptic's north pole and the March equinox, in galactic longitude
// and latitude (degrees; IAU J2000 frame). The planets' plane leans ~60° to the Galaxy's, and,
// like a gyroscope, keeps that direction in space as the Sun goes round.
export const ECLIPTIC_POLE_LB = [96.384, 29.811]
export const EQUINOX_LB = [96.337, -60.189]
/** Unit vector for (l, b) in degrees: x towards the centre, y along the rotation, z north. */
export const galacticVector = (/** @type {number} */ l, /** @type {number} */ b) => {
  const [lr, br] = [(l * Math.PI) / 180, (b * Math.PI) / 180]
  return [Math.cos(br) * Math.cos(lr), Math.cos(br) * Math.sin(lr), Math.sin(br)]
}
