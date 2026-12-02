import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  describeStar, luminance, radius, temperature, lifetimeYears, fate,
  blackbodyLinearRgb, blackbodyHex, clampMass, MIN_MASS, MAX_MASS,
} from '../src/models/star.js'

const close = (actual, expected, relTol) =>
  assert.ok(Math.abs(actual - expected) <= relTol * Math.abs(expected), `${actual} not within ${relTol * 100}% of ${expected}`)

test('the Sun: L ≈ 1, T ≈ 5,800 K, lifetime ≈ 10¹⁰ yr', () => {
  const sun = describeStar(1)
  close(sun.luminance, 1, 0.01)
  close(sun.radius, 1, 0.01)
  close(sun.temperature, 5800, 0.02)
  close(sun.lifetimeYears, 1e10, 0.01)
  assert.equal(sun.fate, 'white-dwarf')
})

test('Stefan–Boltzmann is consistent between L, R and T', () => {
  for (const m of [0.1, 0.5, 2, 10, 40]) {
    const s = describeStar(m)
    close(s.radius ** 2 * (s.temperature / 5772) ** 4, s.luminance, 1e-9)
  }
})

test('more massive stars are brighter, bigger, hotter and shorter-lived', () => {
  const masses = Array.from({ length: 200 }, (_, i) => MIN_MASS * (MAX_MASS / MIN_MASS) ** (i / 199))
  for (let i = 1; i < masses.length; i++) {
    const [a, b] = [masses[i - 1], masses[i]]
    assert.ok(luminance(b) > luminance(a))
    assert.ok(radius(b) > radius(a))
    assert.ok(temperature(luminance(b), radius(b)) > temperature(luminance(a), radius(a)))
    assert.ok(lifetimeYears(b) < lifetimeYears(a))
  }
})

test('luminance has no visible jumps at the piecewise boundaries', () => {
  for (const edge of [0.43, 2]) close(luminance(edge - 1e-9), luminance(edge), 0.05)
})

test('fate changes at the stated mass boundaries', () => {
  assert.equal(fate(0.05), 'brown-dwarf')
  assert.equal(fate(7.9), 'white-dwarf')
  assert.equal(fate(8), 'neutron-star')
  assert.equal(fate(19.9), 'neutron-star')
  assert.equal(fate(25), 'black-hole')
})

test('blackbody colour: cool is red, sun near white, hot is blue', () => {
  const [r3, g3, b3] = blackbodyLinearRgb(3000)
  assert.ok(r3 === 1 && g3 < r3 && b3 < g3)
  const [rs, gs, bs] = blackbodyLinearRgb(5772)
  assert.ok(rs === 1 && gs > 0.75 && bs > 0.6, `sun ${[rs, gs, bs]}`)
  const [r6, g6, b6] = blackbodyLinearRgb(6504)
  assert.ok(Math.min(r6, g6, b6) > 0.9, `D65-ish should be near white: ${[r6, g6, b6]}`)
  const [rh, , bh] = blackbodyLinearRgb(20000)
  assert.ok(bh === 1 && rh < bh)
  assert.match(blackbodyHex(5772), /^#[0-9a-f]{6}$/)
})

test('slider input is clamped and NaN-safe', () => {
  assert.equal(clampMass(0), MIN_MASS)
  assert.equal(clampMass(1000), MAX_MASS)
  assert.equal(clampMass(Number.NaN), 1)
})
