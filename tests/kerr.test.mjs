import { test } from 'node:test'
import assert from 'node:assert/strict'
import { kerrShadow, kerrMinShadow, SCHWARZSCHILD_SHADOW } from '../src/models/kerr.js'

const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg}: ${a} vs ${b}`)

test('a non-spinning hole casts a round shadow of radius 3√3 M', () => {
  for (const r of kerrShadow(0, 1)) near(r, SCHWARZSCHILD_SHADOW, 1e-5, 'radius')
})

test('a fast-spinning hole seen edge-on: flattened on the approaching side (Bardeen 1973)', () => {
  const s = kerrShadow(0.9, Math.PI / 2, 64)
  // edges on the equator: the prograde photon orbit r = 1.558 M gives α = −2.84; retrograde 3.91 M gives +6.83
  near(s[0], 6.83, 0.03, 'receding side')
  near(s[32], 2.85, 0.03, 'approaching side')
  near(s[16], s[48], 1e-6, 'symmetric about the equator')
})

test('seen down the spin axis the shadow is round again; the smallest edge is edge-on', () => {
  const s = kerrShadow(0.7, 0.02)
  assert.ok(Math.max(...s) - Math.min(...s) < 0.1)
  assert.ok(kerrMinShadow(0.7) < Math.min(...kerrShadow(0.7, Math.PI / 4)))
})

test('gas disk edge: ISCO is 6 M without spin and 1 M at maximal spin; horizon 2 M → 1 M', async () => {
  const { iscoRadius, horizonRadius } = await import('../src/models/kerr.js')
  near(iscoRadius(0), 6, 1e-9, 'Schwarzschild ISCO')
  near(iscoRadius(1), 1, 1e-6, 'extreme Kerr ISCO')
  near(horizonRadius(0), 2, 1e-12, 'r_s')
  assert.ok(iscoRadius(0.7) > horizonRadius(0.7))
})
