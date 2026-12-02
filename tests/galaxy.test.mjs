import { test } from 'node:test'
import assert from 'node:assert/strict'
import { sunAt, ORBIT_MYR, Z_PERIOD_MYR, Z_AMP_PC, Z0_PC, W0_KMS } from '../src/models/galaxy.js'

test('the Sun goes round the Galaxy in ~220 Myr, ~20 times in its life', () => {
  assert.ok(ORBIT_MYR > 210 && ORBIT_MYR < 230, `${ORBIT_MYR}`)
  assert.ok(Math.abs(sunAt(ORBIT_MYR).theta - 2 * Math.PI) < 1e-9)
  const lifeOrbits = sunAt(4600).orbits
  assert.ok(lifeOrbits > 19 && lifeOrbits < 23, `${lifeOrbits}`)
})

test('the Sun bobs ~100 pc above and below the plane every ~85 Myr, starting from today', () => {
  const now = sunAt(0)
  assert.ok(Math.abs(now.zPc - Z0_PC) < 1e-9)
  assert.ok(Math.abs(now.vz - W0_KMS) < 1e-9)
  assert.ok(Z_PERIOD_MYR > 75 && Z_PERIOD_MYR < 95, `${Z_PERIOD_MYR}`)
  assert.ok(Z_AMP_PC > 90 && Z_AMP_PC < 110, `${Z_AMP_PC}`)
  // back where it started after one bob, and never past the amplitude
  assert.ok(Math.abs(sunAt(Z_PERIOD_MYR).zPc - Z0_PC) < 1e-6)
  for (let t = 0; t < Z_PERIOD_MYR; t += 1) assert.ok(Math.abs(sunAt(t).zPc) <= Z_AMP_PC + 1e-9)
  // velocity is the slope of height (km/s ≈ 1.0227 pc/Myr)
  const dt = 0.01
  const slope = (sunAt(10 + dt).zPc - sunAt(10 - dt).zPc) / (2 * dt) / 1.0227
  assert.ok(Math.abs(slope - sunAt(10).vz) < 1e-3, `${slope} vs ${sunAt(10).vz}`)
})

test('the planets orbit in a plane tilted ~60° to the Galaxy', async () => {
  const { galacticVector, ECLIPTIC_POLE_LB, EQUINOX_LB } = await import('../src/models/galaxy.js')
  const pole = galacticVector(...ECLIPTIC_POLE_LB)
  const eq = galacticVector(...EQUINOX_LB)
  assert.ok(Math.abs(pole.reduce((s, v, i) => s + v * eq[i], 0)) < 1e-3, 'equinox lies in the ecliptic')
  const tilt = (Math.acos(pole[2]) * 180) / Math.PI
  assert.ok(Math.abs(tilt - 60.2) < 0.1, `${tilt}`)
})

test('outer disk warp is flat at the centre and bends in opposite directions across the disk', async () => {
  const { diskWarpKpc } = await import('../src/models/galaxy.js')
  assert.equal(diskWarpKpc(2, Math.PI / 2), 0)
  const up = diskWarpKpc(14, Math.PI / 2)
  const down = diskWarpKpc(14, -Math.PI / 2)
  assert.ok(up > 0.5 && down < -0.5, `${up} vs ${down}`)
})
