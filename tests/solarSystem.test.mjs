import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  PLANETS, MOONS, GM_SUN, STEP, SIM_YEARS_PER_SECOND, createSystem, setSunMass, advance, orbitOf,
  stateFromElements, moonPeriodFromMassDays, habitableZone, equilibriumTemp,
  SUN_LIFE, SUN_STORY_SECONDS, sunAt, setSunMassAdiabatic, engulf, R_SUN_AU,
  coreMass, tidalDecayRate, lifeStep, trackStep,
} from '../src/models/solarSystem.js'
import { trackOf, trackAt, trackSeconds, whiteDwarfMass } from '../src/models/stellarTrack.js'

const close = (actual, expected, relTol, msg = '') =>
  assert.ok(Math.abs(actual - expected) <= relTol * Math.abs(expected), `${msg} ${actual} not within ${relTol * 100}% of ${expected}`)

const runYears = (s, years, frameDt = 1 / 60, speed = 20) => {
  const frames = Math.round(years / (SIM_YEARS_PER_SECOND * speed * frameDt))
  for (let i = 0; i < frames; i++) advance(s, frameDt, speed)
  return s
}

test('elements give back their own orbit: a, e, and Earth takes a year', () => {
  for (const p of PLANETS) {
    const o = orbitOf(stateFromElements(p, GM_SUN), 1)
    close(o.a, p.a, 1e-9, p.id)
    assert.ok(Math.abs(o.e - p.e) < 1e-9, p.id)
  }
  close(orbitOf(stateFromElements(PLANETS[2], GM_SUN), 1).periodYears, 1, 1e-4)
  close(orbitOf(stateFromElements(PLANETS[7], GM_SUN), 1).periodYears, 164.8, 0.01, 'Neptune')
})

test('moon data is self-consistent: periods from the planet masses match the tables', () => {
  for (const m of MOONS) close(moonPeriodFromMassDays(m), Math.abs(m.periodDays), 0.02, m.name)
})

test('integration conserves energy and Earth comes back after one year', () => {
  const s = createSystem()
  const start = { ...s.planets[2] }
  const a0 = orbitOf(s.planets[2], 1).a
  runYears(s, 1, 1 / 60, 1)
  const end = s.planets[2]
  assert.ok(Math.hypot(end.x - start.x, end.y - start.y, end.z - start.z) < 0.01, 'Earth back near start')
  close(orbitOf(end, 1).a, a0, 1e-5, 'Earth a drift')
  close(orbitOf(s.planets[0], 1).a, PLANETS[0].a, 1e-4, 'Mercury a drift')
})

test('frame rate does not change the result', () => {
  const a = createSystem()
  const b = createSystem()
  for (let i = 0; i < 30 * 6; i++) advance(a, 1 / 30, 20)
  for (let i = 0; i < 144 * 6; i++) advance(b, 1 / 144, 20)
  assert.ok(Math.abs(a.t - b.t) <= STEP + 1e-9, `${a.t} vs ${b.t}`)
  const d = Math.hypot(a.planets[0].x - b.planets[0].x, a.planets[0].y - b.planets[0].y)
  assert.ok(d < 0.05, `Mercury differs by ${d} AU (at most one step apart)`)
})

test('sudden mass loss: half or more unbinds a circular orbit, less makes it eccentric', () => {
  const s = createSystem()
  setSunMass(s, 0.6, false)
  const venus = orbitOf(s.planets[1], s.M) // Venus is nearly circular
  assert.ok(venus.bound)
  close(venus.e, 1 / 0.6 - 1, 0.03, 'Venus e after sudden loss') // e = M0/M1 − 1
  setSunMass(s, 0.45, false)
  assert.equal(orbitOf(s.planets[1], s.M).bound, false)
})

test('gradual mass loss widens orbits so that a·M stays about constant', () => {
  const s = createSystem()
  setSunMass(s, 0.5, true)
  runYears(s, 1000)
  close(s.M, 0.5, 0.01, 'mass reached')
  const o = orbitOf(s.planets[2], s.M)
  assert.ok(o.bound)
  close(o.a * s.M, 1, 0.05, 'Earth a·M')
  assert.ok(o.e < 0.05, `Earth stays near-circular (e=${o.e})`)
})

test('a much heavier Sun strips the Moon from Earth; the real Sun does not', () => {
  const keep = runYears(createSystem(), 0.5)
  assert.ok(keep.lostMoons.every((m) => m === null))
  const s = createSystem()
  setSunMass(s, 10, false)
  runYears(s, 0.2)
  assert.ok(s.lostMoons[0] !== null, 'Moon lost at 10 M☉')
})

test('habitable zone and temperatures follow luminosity', () => {
  const sun = habitableZone(1)
  assert.ok(sun.inner < 1 && sun.outer > 1.5, 'Earth inside the Sun’s zone')
  assert.ok(habitableZone(2730).inner > 40, 'giant Sun pushes the zone out past Neptune’s neighbourhood')
  close(equilibriumTemp(1, 1), 278.6, 0.02)
  assert.ok(equilibriumTemp(1, 0.39) > equilibriumTemp(1, 30))
})

test('Sun timeline reproduces the Schröder & Smith (2008) table rows', () => {
  let t = 0
  for (const k of SUN_LIFE) {
    t += k.secs
    const s = sunAt(t)
    close(s.M, k.M, 1e-9, `M at ${k.age}`)
    close(s.L, k.L, 1e-9, `L at ${k.age}`)
    close(s.R, k.R, 1e-9, `R at ${k.age}`)
  }
  close(sunAt(0).T, 5772, 0.01, 'today')
  const tip = sunAt(SUN_LIFE.slice(0, 4).reduce((a, k) => a + k.secs, 0))
  close(tip.T, 2602, 0.01, 'RGB tip Teff from L and R')
  close(sunAt(SUN_STORY_SECONDS).M, 0.5405, 1e-9, 'white dwarf mass')
})

test('Sun timeline changes smoothly (no jumps between frames)', () => {
  let prev = sunAt(0)
  for (let t = 1 / 60; t <= SUN_STORY_SECONDS; t += 1 / 60) {
    const s = sunAt(t)
    assert.ok(Math.abs(Math.log(s.L / prev.L)) < 0.15 && Math.abs(Math.log(s.R / prev.R)) < 0.15, `jump at ${t}`)
    prev = s
  }
})

test('slow mass loss: orbits widen by M_old/M_new and keep their shape', () => {
  const s = createSystem()
  const before = orbitOf(s.planets[2], 1)
  for (let m = 1; m >= 0.668; m -= 0.001) setSunMassAdiabatic(s, m)
  setSunMassAdiabatic(s, 0.668)
  const after = orbitOf(s.planets[2], 0.668)
  close(after.a, before.a / 0.668, 1e-6, 'Earth a at RGB tip') // paper: ~1.50 AU
  close(after.e, before.e, 1e-6, 'Earth e unchanged')
})

test('red giant swallows Mercury and Venus; Mars survives', () => {
  const s = createSystem()
  setSunMassAdiabatic(s, 0.668)
  // check over one full orbit of each planet at the tip of the red-giant branch
  for (let i = 0; i < 2000; i++) {
    advance(s, 1 / 60, 20)
    engulf(s, 256 * R_SUN_AU)
  }
  assert.deepEqual(s.engulfed.slice(0, 4), [true, true, false, false])
})

test('core mass–luminosity gives the RGB-tip core of a solar-mass star', () => {
  close(coreMass(2730, 0.668), 0.478, 0.02)
})

const liveSunLife = (tides) => {
  const s = createSystem()
  let t = 0
  while (t < SUN_STORY_SECONDS) {
    const next = Math.min(SUN_STORY_SECONDS, t + 1 / 60)
    lifeStep(s, t, next, tides)
    advance(s, 1 / 60, 5)
    t = next
  }
  return s
}

test('with tides the giant Sun swallows Earth; without them Earth survives (Schröder & Smith 2008)', () => {
  const withTides = liveSunLife(true)
  assert.deepEqual(withTides.engulfed.slice(0, 4), [true, true, true, false], 'tides: Mercury, Venus, Earth gone; Mars stays')
  assert.ok(withTides.engulfed.slice(4).every((e) => !e), 'giant planets untouched')
  const without = liveSunLife(false)
  assert.deepEqual(without.engulfed.slice(0, 4), [true, true, false, false])
})

test('tides are negligible for today’s Sun', () => {
  assert.ok(tidalDecayRate({ M: 1, L: 1, R: 1 }, 1, 5.9722e24) < 1e-20)
})

const liveTrack = (mass, quiet = false, secs = 40) => {
  const tr = trackOf(mass, quiet)
  const s = createSystem(tr.mass)
  let t = 0
  const end = Math.min(secs, trackSeconds(tr))
  while (t < end) {
    const next = Math.min(end, t + 1 / 60)
    trackStep(s, tr, t, next, false)
    advance(s, 1 / 60, 5)
    t = next
  }
  return s
}
const bound = (s) => s.planets.map((p, i) => !s.engulfed[i] && orbitOf(p, s.M).bound)

test('planets start on their real orbits around a star of any mass', () => {
  const o = orbitOf(createSystem(10).planets[2], 10)
  close(o.a, PLANETS[2].a, 1e-9)
  close(o.periodYears, 1 / Math.sqrt(10), 1e-4)
})

test('the chosen-mass track at 1 M☉ is exactly the Sun’s table, and the same planets survive', () => {
  assert.deepEqual(trackOf(1).rows, SUN_LIFE)
  const own = liveTrack(1)
  const sun = liveSunLife(false)
  assert.deepEqual(own.engulfed, sun.engulfed)
})

test('nearby masses give nearby lives (no jump next to 1 M☉)', () => {
  const a = trackOf(0.999).rows
  const b = trackOf(1.001).rows
  for (let i = 0; i < a.length; i++) {
    close(a[i].R, b[i].R, 0.01, `R row ${i}`)
    close(a[i].M, b[i].M, 0.01, `M row ${i}`)
  }
})

test('key points follow the published relations', () => {
  close(whiteDwarfMass(3), 0.187 * 3 + 0.184, 1e-12, 'Cummings eq. 5')
  close(trackOf(3).Mrem, whiteDwarfMass(3), 0.02, 'white dwarf of a 3 M☉ star')
  assert.ok(trackOf(5).rows.some((r) => r.R * R_SUN_AU > 5), '5 M☉ AGB star grows past 5 AU (Mustill & Villaver 2012)')
  assert.ok(trackOf(2.5).rows[3].R < 60, 'above ~2 M☉ helium ignites quietly: no big red-giant tip')
  for (const m of [9, 12, 15, 20, 25, 32, 40]) {
    const t = trackOf(m)
    assert.ok(Math.max(...t.rows.map((r) => r.R)) <= 1500 + 1e-9, `${m} M☉ supergiant within the observed limit`)
    if (t.remnant === 'neutron-star') assert.ok(t.Mrem > 1.2 && t.Mrem < 1.9, `neutron star ${t.Mrem}`)
    assert.ok(t.Mrem <= t.rows.at(-1).M + 1e-9, 'remnant never heavier than the star')
  }
  close(trackOf(15).rows.at(-1).M, 13.249, 1e-6, 'Ekström 15 M☉ at the end of C burning')
  assert.ok(trackOf(30).rows.at(-1).phase === 'wr', '30 M☉ ends as a Wolf–Rayet star')
})

test('chosen-mass lives: a white dwarf keeps its far planets, a supernova flings planets off', () => {
  assert.ok(bound(liveTrack(1.5)).slice(4).every(Boolean), 'giant planets stay around a white dwarf')
  assert.ok(!bound(liveTrack(12)).some(Boolean), '12 M☉: neutron star keeps ~12 % of the mass, planets fly off')
  assert.ok(bound(liveTrack(30, true)).slice(5).every(Boolean), 'quiet collapse: nothing is lost, planets stay')
})

test('chosen-mass life changes smoothly (only the supernova itself is sudden)', () => {
  for (const [m, q] of [[0.9, false], [3, false], [12, false], [30, true]]) {
    const tr = trackOf(m, q)
    let prev = trackAt(tr, 0)
    for (let t = 1 / 60; t < 40; t += 1 / 60) {
      const s = trackAt(tr, t)
      assert.ok(Number.isFinite(s.R) && s.R > 0 && s.M > 0, `bad state at ${t} for ${m}`)
      if (s.L > 0 && prev.L > 0 && !s.sudden) assert.ok(Math.abs(Math.log(s.L / prev.L)) < 0.5, `L jump at ${t} for ${m}`)
      if (!s.sudden && !prev.sudden) assert.ok(Math.abs(Math.log(s.R / prev.R)) < 0.5, `R jump at ${t} for ${m}`)
      if (!s.sudden) assert.ok(Math.abs(s.M - prev.M) < 0.05 * prev.M, `mass jump at ${t} for ${m}`)
      prev = s
    }
  }
})

test('moons go down with their planet, and a moon pulled away can be swallowed on its own', () => {
  const s = liveTrack(15)
  assert.ok(s.moonsEngulfed[0], 'Earth swallowed by the supergiant takes the Moon with it')
  const t = createSystem()
  t.lostMoons[3] = { x: 0.1, y: 0, z: 0, vx: 0, vy: 20, vz: 0 }
  engulf(t, 0.2)
  assert.ok(t.moonsEngulfed[3])
})

test('skipping ahead in small steps still lets the giant swallow the inner planets', () => {
  const tr = trackOf(1)
  const s = createSystem(1)
  for (let t = 0; t < trackSeconds(tr); ) {
    const to = Math.min(trackSeconds(tr), t + 1 / 30)
    trackStep(s, tr, t, to, false)
    t = to
  }
  assert.deepEqual(s.engulfed.slice(0, 3), [true, true, false])
})

test('swapping the Sun for a 1 M☉ black hole changes no orbit; for nothing, planets fly straight', async () => {
  const { swapCenter } = await import('../src/models/solarSystem.js')
  const s = createSystem()
  const before = orbitOf(s.planets[2], 1)
  swapCenter(s, 1)
  runYears(s, 1, 1 / 60, 1)
  close(orbitOf(s.planets[2], s.M).a, before.a, 1e-5, 'Earth a with a 1 M☉ hole')
  const t = createSystem()
  const v0 = { ...t.planets[2] }
  swapCenter(t, 0)
  runYears(t, 1, 1 / 60, 1)
  const e = t.planets[2]
  close(e.x, v0.x + v0.vx * t.t, 1e-6, 'straight line x')
  close(Math.hypot(e.vx, e.vy), Math.hypot(v0.vx, v0.vy), 1e-6, 'same speed')
  assert.ok(t.lostMoons.every((m) => m === null), 'moons stay with their planets')
})

test('a 100 M☉ hole swapped in: planets swing in and back out (no escape); the inner ones are torn apart', async () => {
  const { swapCenter } = await import('../src/models/solarSystem.js')
  const s = createSystem()
  swapCenter(s, 100)
  const a0 = s.planets.map((p) => orbitOf(p, 100).a)
  runYears(s, 5, 1 / 60, 5)
  s.planets.forEach((p, i) => {
    if (s.disrupted[i]) return
    const o = orbitOf(p, s.M)
    assert.ok(o.bound, `${PLANETS[i].id} stays bound`)
    close(o.a, a0[i], 0.03, `${PLANETS[i].id} keeps its orbit size`)
  })
  // pericentres ~0.002–0.008 AU are inside the tidal disruption distance (~0.014 AU)
  assert.deepEqual(s.disrupted, [true, true, true, true, false, false, false, false])
})

test('today’s Sun tears nothing apart', () => {
  const s = runYears(createSystem(), 2)
  assert.ok(s.disrupted.every((d) => !d) && s.moonsDisrupted.every((d) => !d))
})

test('keplerShift follows the same orbit as the step-by-step motion', async () => {
  const { keplerShift } = await import('../src/models/solarSystem.js')
  const s = createSystem()
  const start = s.planets.map((b) => ({ ...b }))
  runYears(s, 0.5)
  s.planets.forEach((b, i) => {
    const back = keplerShift(b, s.M, -s.t)
    assert.ok(Math.hypot(back[0] - start[i].x, back[1] - start[i].y, back[2] - start[i].z) < 1e-3 * (1 + Math.hypot(start[i].x, start[i].y)), PLANETS[i].id)
  })
})
