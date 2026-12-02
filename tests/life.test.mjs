import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  createLife, advance, skipPhase, lifeView, DURATION, STEP,
  PULSAR_DISPLAY_REV_PER_S, NEBULA_COLORS, nebulaShape, nebulaVariant, NEBULA_KINDS,
} from '../src/models/life.js'

const runFor = (mass, seconds, frameDt, speed = 1) => {
  const s = createLife(mass)
  for (let t = 0; t < seconds; t += frameDt) advance(s, frameDt, speed)
  return s
}

test('frame rate does not change the result', () => {
  const a = runFor(12, 14, 1 / 30)
  const b = runFor(12, 14, 1 / 144)
  assert.equal(a.phase, b.phase)
  assert.ok(Math.abs(a.t - b.t) < 2 * STEP + 1 / 30, `${a.t} vs ${b.t}`)
})

test('speed shortens main sequence and giant, but not the ending', () => {
  const fast = runFor(12, (DURATION.main + DURATION.giant) / 20 + 0.1, 1 / 60, 20)
  assert.equal(fast.phase, 'ending')
  const s = skipPhase(skipPhase(createLife(12)))
  for (let i = 0; i < 60 * 3; i++) advance(s, 1 / 60, 20)
  assert.equal(s.phase, 'ending', 'ending must still be running after 3 s at 20×')
})

test('slow motion slows every phase, the ending too', () => {
  const s = skipPhase(skipPhase(createLife(12)))
  for (let i = 0; i < 60 * DURATION.ending * 1.5; i++) advance(s, 1 / 60, 0.5)
  assert.equal(s.phase, 'ending', 'at 0.5× the ending takes twice as long')
})

test('each mass reaches its remnant', () => {
  for (const [mass, remnant, ending] of [[1, 'white-dwarf', 'planetary-nebula'], [12, 'neutron-star', 'supernova'], [30, 'black-hole', 'supernova']]) {
    const s = runFor(mass, 20, 1 / 60)
    assert.equal(s.phase, 'remnant')
    const v = lifeView(s)
    assert.equal(v.remnant, remnant)
    assert.equal(v.ending, ending)
  }
  assert.ok(lifeView(runFor(30, 20, 1 / 60)).rs > 0)
  assert.equal(lifeView(runFor(12, 20, 1 / 60)).rs, 0)
  assert.equal(lifeView(runFor(12, 20, 1 / 60)).beams, 1)
})

test('animation is continuous across every phase boundary (no jumps)', () => {
  for (const [mass, quiet] of [[0.3], [1], [5], [12], [30], [30, true]]) {
    const s = createLife(mass, quiet)
    let prev = lifeView(s)
    for (let i = 0; i < 60 * 22; i++) {
      advance(s, STEP)
      const v = lifeView(s)
      const ctx = `M=${mass} ${v.phase} t=${s.t.toFixed(3)}`
      assert.ok(Math.abs(Math.log(v.body.size / prev.body.size)) < 0.08, `size jump ${ctx}`)
      assert.ok(Math.abs(v.body.glow - prev.body.glow) < 0.15, `glow jump ${ctx}`)
      assert.ok(Math.abs(v.shell.opacity - prev.shell.opacity) < 0.05, `shell jump ${ctx}`)
      assert.ok(Math.abs(Math.log(v.frame / prev.frame)) < 0.05, `camera jump ${ctx}`)
      assert.ok(Math.abs(v.rs - prev.rs) < 0.01, `rs jump ${ctx}`)
      assert.ok(Math.abs(v.spinAngle - prev.spinAngle) < 0.1, `spin jump ${ctx}`)
      prev = v
    }
  }
})

test('pulsar beams flash at most 3 times per second', () => {
  // two beams, each can sweep past the viewer once per rotation
  assert.ok(2 * PULSAR_DISPLAY_REV_PER_S <= 3)
})

test('supernova brightens gradually over at least a second', () => {
  const s = skipPhase(skipPhase(createLife(12)))
  const glows = []
  for (let i = 0; i < 60 * DURATION.ending; i++) glows.push(lifeView(advance(s, STEP)).body.glow)
  const peak = Math.max(...glows)
  const firstHalf = glows.findIndex((g) => g > glows[0] + (peak - glows[0]) * 0.1)
  const nearPeak = glows.findIndex((g) => g > glows[0] + (peak - glows[0]) * 0.9)
  assert.ok((nearPeak - firstHalf) * STEP >= 1, `rise took ${(nearPeak - firstHalf) * STEP}s`)
})

test('skip goes to the start of the next phase and stops at the remnant', () => {
  const s = createLife(1)
  advance(s, 1)
  skipPhase(s)
  assert.deepEqual([s.phase, s.t], ['giant', 0])
  skipPhase(skipPhase(skipPhase(s)))
  assert.equal(s.phase, 'remnant')
})

test('nebula emission colours: [O III] is green-blue, Hα is red', () => {
  const [r1, g1] = NEBULA_COLORS.inner
  const [r2, g2, b2] = NEBULA_COLORS.outer
  assert.ok(g1 > r1)
  assert.ok(r2 === 1 && g2 < 0.2 && b2 < 0.2)
  const [r0, , b0] = NEBULA_COLORS.core
  assert.ok(b0 > r0, 'He II 468.6 nm is blue')
})

test('nebula shape: round → elliptical → ring → bipolar with mass, changing smoothly', () => {
  assert.equal(nebulaShape(0.8).kind, 'round')
  assert.equal(nebulaShape(1.7).kind, 'elliptical')
  assert.equal(nebulaShape(2.6).kind, 'ring')
  assert.equal(nebulaShape(6).kind, 'bipolar')
  for (let m = 0.1; m < 8; m += 0.01) {
    const a = nebulaShape(m)
    const b = nebulaShape(m + 0.01)
    assert.ok(Math.abs(b.pinch - a.pinch) < 0.03 && Math.abs(b.barrel - a.barrel) < 0.04 && Math.abs(b.stretch - a.stretch) < 0.03, `shape jump at ${m}`)
  }
})

test('nebula variants: 0 follows the mass trend, others are repeatable and cover every kind', () => {
  assert.equal(nebulaVariant(6, 0).kind, nebulaShape(6).kind)
  assert.deepEqual(nebulaVariant(1, 7), nebulaVariant(1, 7))
  const seen = new Set(Array.from({ length: 40 }, (_, i) => nebulaVariant(1, i + 1).kind))
  for (const k of NEBULA_KINDS) assert.ok(seen.has(k), `kind ${k} never appears`)
  for (let i = 0; i < 40; i++) {
    const v = nebulaVariant(2, i)
    assert.ok(v.excite >= 0 && v.excite <= 1 && Math.abs(v.bend) <= 0.5 && v.lobeAmp <= 0.8)
  }
})

test('heavier stars give higher-excitation (bluer) nebulae on average', () => {
  assert.ok(nebulaVariant(4, 0).excite > nebulaVariant(1, 0).excite)
})

test('quiet collapse: black hole forms with no explosion and no shell', () => {
  const s = createLife(30, true)
  let peak = 0
  let shell = 0
  for (let i = 0; i < 60 * 22; i++) {
    const v = lifeView(advance(s, STEP))
    if (v.phase === 'ending' || v.phase === 'remnant') {
      peak = Math.max(peak, v.body.glow)
      shell = Math.max(shell, v.shell.opacity)
    }
  }
  const v = lifeView(s)
  assert.equal(v.ending, 'failed-supernova')
  assert.equal(v.remnant, 'black-hole')
  assert.ok(v.rs > 0)
  assert.equal(shell, 0)
  assert.ok(peak < 3, `quiet collapse should not flare like a supernova (peak ${peak})`)
  assert.equal(lifeView(createLife(12, true)).ending, 'supernova', 'quiet only applies to black holes')
})
