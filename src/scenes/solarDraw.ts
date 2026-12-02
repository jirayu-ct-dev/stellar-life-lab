// How the solar system is drawn (shared by the solar-system and Milky Way pages): distances as √r
// so Mercury and Neptune both fit, planet sizes as √R, moons spread out and slowed down.
import type { Vector3 } from 'three'
import { MOONS, PLANETS } from '../models/solarSystem.js'

export const DIST_SCALE = 3 // scene units at 1 AU
const PLANET_SCALE = 0.06 // Earth's drawn radius
export const toScene = (x: number, y: number, z: number, out: Vector3) => {
  // ecliptic (x, y, z) → scene (x, z, −y): ecliptic north is up
  const r = Math.hypot(x, y, z) || 1e-9
  const k = (DIST_SCALE * Math.sqrt(r)) / r
  return out.set(x * k, z * k, -y * k)
}
export const planetSize = (km: number) => PLANET_SCALE * Math.sqrt(km / 6371)
// Moon distances drawn from the planet's drawn size, √ of the real ratio; periods slowed down.
export const moonDistance = (m: (typeof MOONS)[number], p: (typeof PLANETS)[number]) =>
  planetSize(p.radiusKm) * (1.6 + 0.45 * Math.sqrt(m.aKm / p.radiusKm))
export const moonDisplayPeriod = (days: number) => Math.sign(days) * 4 * (Math.abs(days) / 27.32) ** 0.3 // seconds
