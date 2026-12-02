// Life of one star as a story timeline: main sequence → giant → ending → remnant.
// Time here is "story seconds" (not years). Post-main-sequence sizes and colours are
// qualitative until we load published tracks (MIST / Hurley et al. 2000); the UI must say so.
import { describeStar, blackbodyLinearRgb, emissionLinearRgb, displaySize, clampMass } from './star.js'

export const STEP = 1 / 60
export const SPEEDS = [1, 5, 20]
/** @typedef {'main' | 'giant' | 'ending' | 'remnant'} Phase */
/** @type {Phase[]} */
export const PHASES = ['main', 'giant', 'ending', 'remnant']
/** @type {Record<Phase, number>} story seconds at 1× */
export const DURATION = { main: 4, giant: 6, ending: 6, remnant: Infinity }

// Speed-up only applies before the ending: the supernova brightening and pulsar beams
// always play at 1× so nothing flashes more than 3 times a second.
/** @param {Phase} phase */
const speedApplies = (phase) => phase === 'main' || phase === 'giant'

/** Display spin of the pulsar, rev/s. The Crab pulsar really spins ~30 rev/s (P = 33.7 ms). */
export const PULSAR_DISPLAY_REV_PER_S = 0.5
export const CRAB_REV_PER_S = 30
/** Angle between magnetic and spin axes in the picture. Real pulsars span roughly 0–90°. */
export const PULSAR_DISPLAY_TILT_DEG = 5

export const WHITE_DWARF_RADIUS = 0.009 // R☉, about Earth's radius
export const NEUTRON_STAR_RADIUS = 12 / 695700 // R☉, ~12 km
export const SCHWARZSCHILD_KM_PER_MSUN = 2.95
export const BH_VISUAL_MASS = 10 // M☉; real remnant masses are uncertain, the picture assumes this

export const GIANT_TEMP = 3600 // K, red giant / supergiant, qualitative
export const WD_TEMP = 30000 // K, young white dwarf, qualitative
const NS_TEMP = 1e6 // K, young neutron star surface, qualitative
const SN_PEAK_TEMP = 15000
const SN_PEAK_GLOW = 7

/**
 * @param {number} mass M☉
 * @returns {{ mass: number, phase: Phase, t: number, acc: number }}
 */
export const createLife = (mass) => ({ mass: clampMass(mass), phase: 'main', t: 0, acc: 0 })

/** @param {ReturnType<typeof createLife>} s @param {number} h */
const step = (s, h) => {
  s.t += h
  const d = DURATION[s.phase]
  if (s.t >= d) {
    s.t -= d
    s.phase = PHASES[PHASES.indexOf(s.phase) + 1]
  }
}

/**
 * Fixed-step advance. Frame rate never changes the result; only `speed` does.
 * @param {ReturnType<typeof createLife>} s
 * @param {number} dt real seconds since last call
 * @param {number} speed 1, 5 or 20
 */
export const advance = (s, dt, speed = 1) => {
  s.acc += Math.min(Math.max(dt, 0), 0.25) // a background tab returns with a huge dt; don't jump
  while (s.acc >= STEP) {
    s.acc -= STEP
    step(s, STEP * (speedApplies(s.phase) ? speed : 1))
  }
  return s
}

/** Jump to the start of the next phase. @param {ReturnType<typeof createLife>} s */
export const skipPhase = (s) => {
  if (s.phase === 'remnant') return s
  s.phase = PHASES[PHASES.indexOf(s.phase) + 1]
  s.t = 0
  s.acc = 0
  return s
}

/** @param {number} x */
const clamp01 = (x) => Math.min(1, Math.max(0, x))
/** @param {number} x smoothstep 0..1 */
const ease = (x) => {
  const c = clamp01(x)
  return c * c * (3 - 2 * c)
}
/** @param {number} a @param {number} b @param {number} x */
const lerp = (a, b, x) => a + (b - a) * x
/** Interpolate in log space, for sizes and temperatures. @param {number} a @param {number} b @param {number} x */
const lerpLog = (a, b, x) => a * (b / a) ** x
/** @param {number} a @param {number} b @param {number} x */
const window01 = (a, b, x) => ease((x - a) / (b - a))

/** @param {number} mass */
export const endingKind = (mass) => (mass < 8 ? 'planetary-nebula' : 'supernova')
/** @param {number} mass */
export const remnantKind = (mass) => (mass < 8 ? 'white-dwarf' : mass < 20 ? 'neutron-star' : 'black-hole')

/**
 * Everything the scene draws at this moment. Sizes are scene units from displaySize().
 * @param {ReturnType<typeof createLife>} s
 */
export const lifeView = (s) => {
  const ms = describeStar(s.mass)
  const remnant = remnantKind(s.mass)
  const giantR = 100 * s.mass ** 0.6 // R☉, qualitative: ~100 for the Sun, ~600 at 20 M☉
  const giantGlow = Math.max(ms.displayGlow, 1.5)
  const rsSun = (SCHWARZSCHILD_KM_PER_MSUN * BH_VISUAL_MASS) / 695700
  const remnantR = remnant === 'white-dwarf' ? WHITE_DWARF_RADIUS : remnant === 'neutron-star' ? NEUTRON_STAR_RADIUS : rsSun
  const remnantT = remnant === 'white-dwarf' ? WD_TEMP : remnant === 'neutron-star' ? NS_TEMP : SN_PEAK_TEMP
  const remnantGlow = remnant === 'white-dwarf' ? 1.1 : remnant === 'neutron-star' ? 2.4 : 0
  const giantSize = displaySize(giantR)
  // Camera framing: a planetary nebula is the show, so keep the whole shell in view;
  // a black hole frames its shadow (2.6 r_s); a neutron star leaves room for its beams.
  const remnantFrame =
    remnant === 'white-dwarf' ? giantSize * 6 : remnant === 'neutron-star' ? 0.5 : 2.6 * displaySize(rsSun) * 1.2

  let R = ms.radius
  let T = ms.temperature
  let glow = ms.displayGlow
  let cellScale = 4
  let bodyVisible = 1
  let shellSize = 0
  let shellOpacity = 0
  let shellHeat = 0
  let rs = 0
  let beams = 0
  let frame = displaySize(ms.radius)
  let spinTime = 0

  if (s.phase === 'giant') {
    const x = ease(s.t / DURATION.giant)
    R = lerpLog(ms.radius, giantR, x)
    T = lerpLog(ms.temperature, GIANT_TEMP, x)
    glow = lerp(ms.displayGlow, giantGlow, x)
    cellScale = lerp(4, 1.5, x)
    frame = displaySize(R)
  } else if (s.phase === 'ending' || s.phase === 'remnant') {
    const u = s.phase === 'ending' ? s.t / DURATION.ending : 1
    const after = s.phase === 'remnant' ? s.t : 0
    frame = lerpLog(giantSize, remnantFrame, ease(u))
    cellScale = lerp(1.5, 4, ease(u))
    if (s.mass < 8) {
      R = lerpLog(giantR, remnantR, window01(0, 0.45, u)) // core is exposed as the envelope leaves
      T = lerpLog(GIANT_TEMP, remnantT, ease(u))
      glow = lerp(giantGlow, remnantGlow, ease(u))
      shellSize = giantSize * (1 + 2 * window01(0, 0.8, u) + 0.04 * after)
      shellOpacity = (u < 0.3 ? 0.9 * window01(0, 0.3, u) : lerp(0.9, 0.5, window01(0.3, 1, u))) * Math.exp(-after / 30)
    } else {
      const rise = window01(0.05, 0.4, u) // ~2 s gentle brightening, never a jump
      const fall = window01(0.4, 1, u)
      R = lerpLog(giantR, remnantR, window01(0.05, 0.35, u))
      T = u < 0.4 ? lerpLog(GIANT_TEMP, SN_PEAK_TEMP, rise) : lerpLog(SN_PEAK_TEMP, remnantT, fall)
      glow = u < 0.4 ? lerp(giantGlow, SN_PEAK_GLOW, rise) : lerp(SN_PEAK_GLOW, remnantGlow, fall)
      shellSize = giantSize * (1 + 3 * window01(0.05, 1, u) + 0.05 * after)
      shellOpacity = (u < 0.35 ? window01(0.1, 0.35, u) : lerp(1, 0.35, window01(0.35, 1, u))) * Math.exp(-after / 30)
      shellHeat = 1 - window01(0.2, 0.8, u)
      if (remnant === 'black-hole') {
        bodyVisible = 1 - window01(0.3, 0.6, u)
        rs = window01(0.25, 0.65, u) * displaySize(rsSun)
      } else {
        beams = window01(0.7, 1, u)
        spinTime = u * DURATION.ending + after
      }
    }
  }

  return {
    phase: s.phase,
    ending: endingKind(s.mass),
    remnant,
    temperature: T,
    body: {
      size: displaySize(R),
      color: blackbodyLinearRgb(T),
      glow: glow * bodyVisible,
      cellScale,
    },
    shell: { size: shellSize, opacity: shellOpacity, heat: shellHeat },
    /** Schwarzschild radius in scene units (0 = no black hole). */
    rs,
    beams,
    spinAngle: 2 * Math.PI * PULSAR_DISPLAY_REV_PER_S * spinTime,
    /** Scene radius the camera should keep in view. */
    frame,
  }
}

/**
 * Planetary-nebula shape by initial mass. Observed trend: bipolar nebulae tend to come from
 * more massive progenitors, round/elliptical ones from lower-mass stars (Corradi & Schwarz
 * 1995, A&A 293, 871). A binary companion also shapes them, so this is a tendency, not a rule.
 * Ring nebulae (like M57) are thought to be barrel/bipolar shells seen nearly along their axis,
 * so "ring" is a barrel shape turned face-on, placed between elliptical and bipolar.
 * All weights change smoothly with mass so dragging the slider never snaps the shape.
 * @param {number} mass M☉
 */
export const nebulaShape = (mass) => {
  const pinch = window01(3, 4.5, mass) // 0 = no waist, 1 = full hourglass
  const barrel = window01(1.9, 2.4, mass) * (1 - window01(3, 3.6, mass)) // 1 = open-ended barrel, face-on
  const stretch = 1 + 0.4 * window01(0.9, 2, mass) * (1 - barrel) * (1 - pinch) // elliptical elongation
  /** @type {'round' | 'elliptical' | 'ring' | 'bipolar'} */
  const kind = pinch > 0.5 ? 'bipolar' : barrel > 0.25 ? 'ring' : stretch > 1.2 ? 'elliptical' : 'round'
  return { pinch, barrel, stretch, seed: mass * 7.3, kind }
}

// Planetary nebulae glow in emission lines, layered by ionisation: He II near the hot core,
// [O III] in the middle, Hα / [N II] at the outer edge.
export const NEBULA_COLORS = {
  core: emissionLinearRgb(468.6), // He II
  inner: emissionLinearRgb(500.7), // [O III]
  outer: emissionLinearRgb(656.3), // Hα
}

/**
 * "Infrared camera" view: false colour like JWST NIRCam images, where shorter infrared
 * wavelengths are shown blue and longer ones orange-red. Hot ionised gas inside → blue,
 * molecular hydrogen (H₂) in the cooler outer layers → orange. Not what an eye would see.
 */
export const NEBULA_INFRARED_COLORS = {
  core: /** @type {[number, number, number]} */ ([0.6, 0.9, 1.0]),
  inner: /** @type {[number, number, number]} */ ([0.3, 0.7, 1.0]),
  outer: /** @type {[number, number, number]} */ ([1.0, 0.4, 0.08]),
}
