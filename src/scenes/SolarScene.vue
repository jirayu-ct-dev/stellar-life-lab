<script setup lang="ts">
import { computed, onUnmounted, reactive, ref, shallowRef, watch } from 'vue'
import { AdditiveBlending, BackSide, BufferGeometry, Color, DoubleSide, Float32BufferAttribute, Vector3 } from 'three'
import type { Line, Mesh, Object3D } from 'three'
import { TresCanvas } from '@tresjs/core'
import type { TresContextWithClock } from '@tresjs/core'
import { OrbitControls } from '@tresjs/cientos'
import { EffectComposerPmndrs, BloomPmndrs } from '@tresjs/post-processing'
import { displaySize, blackbodyLinearRgb, blackbodyHex, luminance, radius as msRadius, temperature } from '../models/star.js'
import { lifeView, SCHWARZSCHILD_KM_PER_MSUN, BH_VISUAL_MASS } from '../models/life.js'
import {
  PLANETS, MOONS, SPEEDS, createSystem, advance, orbitOf,
  habitableZone, equilibriumTemp, sunAt, lifeStep, swapCenter, engulf, R_SUN_AU, SUN_STORY_SECONDS,
} from '../models/solarSystem.js'
import { starVertex, starFragment, haloFragment, skyVertex, skyFragment } from './starShader'
import StarBody from './StarBody.vue'
import BlackHoleLensPmndrs from './BlackHoleLensPmndrs.vue'
import { createHoleUniforms, updateHole, DISK_OUT_M } from './blackHole'
import { horizonRadius, PICTURE_SPIN } from '../models/kerr.js'

const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches
const hasWebGL = !!document.createElement('canvas').getContext('webgl2')

// ---- Picture scales (all exaggerated, labelled in the panel) ----
const DIST_SCALE = 3 // scene units at 1 AU; distances drawn as √r so Mercury and Neptune both fit
const PLANET_SCALE = 0.06 // Earth's drawn radius; planet radii drawn as √R
const SUN_SCALE = 0.35
// Event horizon of the pictured spinning hole (a = 0.7) as a share of r_s: r₊ = M(1 + √(1 − a²)).
const HORIZON_PER_RS = horizonRadius(PICTURE_SPIN) / 2
const KM_PER_M = SCHWARZSCHILD_KM_PER_MSUN / 2 // GM/c² in km per M☉
/** Real sizes of a black hole of mass M (M☉), and how much larger the picture draws its disk. */
const holeScaleNote = (M: number) => {
  const mKm = KM_PER_M * M
  // drawn: r_s on the stars' size scale; real: r_s on the orbits' (√-distance) scale
  const rsDrawn = SUN_SCALE * displaySize((SCHWARZSCHILD_KM_PER_MSUN * M) / 695700)
  const diskDrawnAU = ((DISK_OUT_M / 2) * rsDrawn / DIST_SCALE) ** 2
  const diskRealAU = (DISK_OUT_M * mKm) / 1.496e8
  return `ขอบฟ้าจริงกว้างราว ${nf(HORIZON_PER_RS * 2 * mKm, 3)} กม. จานแก๊สราว ${nf(DISK_OUT_M * mKm, 2)} กม. ภาพวาดใหญ่กว่าจริงราว ${nf(diskDrawnAU / diskRealAU, 1)} เท่า วงโคจรจึงไม่ได้ผ่านจานจริง`
}
const SYSTEM_DISTANCE = Math.hypot(24, 30) // the starting camera distance
const toScene = (x: number, y: number, z: number, out: Vector3) => {
  // ecliptic (x, y, z) → scene (x, z, −y): ecliptic north is up
  const r = Math.hypot(x, y, z) || 1e-9
  const k = (DIST_SCALE * Math.sqrt(r)) / r
  return out.set(x * k, z * k, -y * k)
}
const planetSize = (km: number) => PLANET_SCALE * Math.sqrt(km / 6371)
// Moon distances drawn from the planet's drawn size, √ of the real ratio; periods slowed down.
const moonDistance = (m: (typeof MOONS)[number], p: (typeof PLANETS)[number]) =>
  planetSize(p.radiusKm) * (1.6 + 0.45 * Math.sqrt(m.aKm / p.radiusKm))
const moonDisplayPeriod = (days: number) => Math.sign(days) * 4 * (Math.abs(days) / 27.32) ** 0.3 // seconds

let sys = createSystem()
// 'orbit': today's solar system, just orbiting;
// 'life': the Sun follows its real future (Schröder & Smith 2008);
// 'whatif': swap the Sun for something else in an instant and watch what the planets do.
type Mode = 'orbit' | 'life' | 'whatif'
const mode = ref<Mode>('orbit')
let storySec = 0
// Tides from the giant Sun drag close planets inward.
const tides = ref(false)
const playing = ref(!reducedMotion)
const speed = ref(1)
const STEPS = 1000
// A gas disk round the black hole: not what a lone hole has, but what one fed by a companion
// star would show (a hypothetical case, labelled as such).
const gasDisk = ref(true)
// ---- "What if": swap the Sun for something else in an instant ----
type Center = 'star' | 'black-hole' | 'neutron-star' | 'none'
const CENTERS: { id: Center; label: string }[] = [
  { id: 'star', label: 'ดาวฤกษ์' },
  { id: 'black-hole', label: 'หลุมดำ' },
  { id: 'neutron-star', label: 'ดาวนิวตรอน' },
  { id: 'none', label: 'ไม่มีอะไร' },
]
// Mass ranges, M☉: stars as in the star lesson; black holes from 1 M☉ (lighter than any made by
// a star, to show that only mass matters) to 100; neutron stars as measured, ~1.1–2.3.
const WI_RANGE = { star: [0.1, 40], 'black-hole': [1, 100], 'neutron-star': [1.1, 2.3] } as const
const R_RANGE = [0.1, 1000] as const // star radius, R☉
const logTo = (x: number, [a, b]: readonly [number, number]) => Math.round((STEPS * Math.log(x / a)) / Math.log(b / a))
// two significant figures: a slider's log steps would otherwise show 0.998 for 1
const logFrom = (v: number, [a, b]: readonly [number, number]) => Number((a * (b / a) ** (v / STEPS)).toPrecision(2))
const center = ref<Center>('black-hole')
const wiSliders = reactive({
  star: logTo(1, WI_RANGE.star),
  'black-hole': logTo(1, WI_RANGE['black-hole']),
  'neutron-star': logTo(1.4, WI_RANGE['neutron-star']),
})
const wiMassSlider = computed({
  get: () => (center.value === 'none' ? 0 : wiSliders[center.value]),
  set: (v: number) => {
    if (center.value !== 'none') wiSliders[center.value] = v
  },
})
const wiMass = computed(() => (center.value === 'none' ? 0 : logFrom(wiSliders[center.value], WI_RANGE[center.value])))
const wiRadiusSlider = ref(logTo(1, R_RANGE))
const wiRadius = computed(() => logFrom(wiRadiusSlider.value, R_RANGE))
const centerName = computed(() => CENTERS.find((c) => c.id === center.value)!.label)

// In the what-if mode the swap happens as soon as it is chosen.
const reset = () => {
  sys = createSystem()
  storySec = 0
  if (mode.value === 'whatif') swapCenter(sys, wiMass.value)
}
// Changes apply at once, also mid-play: planets keep their positions and speeds.
watch([center, wiSliders], () => mode.value === 'whatif' && swapCenter(sys, wiMass.value))
const togglePlay = () => (playing.value = !playing.value)

/** What sits in the middle in the what-if mode, in the same shape as a star on its track. */
const whatIfNow = () => {
  const M = wiMass.value
  // Remnants are drawn as in the star-life lesson (a 30 M☉ star's black hole, a 12 M☉ star's pulsar).
  const lesson = (mass: number) => lifeView({ mass, phase: 'remnant', t: storySec, acc: 0, quiet: false } as Parameters<typeof lifeView>[0])
  switch (center.value) {
    case 'star': {
      // main-sequence surface temperature for that mass; brightness from size and temperature
      const T = temperature(luminance(M), msRadius(M))
      const R = wiRadius.value
      return { age: 0, M, L: R * R * (T / 5772) ** 4, R, T, phase: 'star', sudden: true, view: null, hidden: false }
    }
    case 'black-hole': {
      const v = lesson(30)
      // radius: the event horizon of the pictured spinning hole
      return { age: 0, M, L: 0, R: (HORIZON_PER_RS * SCHWARZSCHILD_KM_PER_MSUN * M) / 695700, T: v.temperature, phase: 'black-hole', sudden: true, view: v, hidden: false }
    }
    case 'neutron-star': {
      // Hurley et al. (2000) eq. 93: a young neutron star, ~10 km, ~2×10⁶ K
      const L = 2 * M ** (2 / 3)
      const R = 1.4e-5
      return { age: 0, M, L, R, T: 5772 * (L / R ** 2) ** 0.25, phase: 'neutron-star', sudden: true, view: lesson(12), hidden: false }
    }
    default:
      return { age: 0, M: 0, L: 0, R: 0, T: 5772, phase: 'none', sudden: true, view: null, hidden: true }
  }
}
// Camera: the whole system, or close to the star to see a pulsar, black hole or nebula.
const camView = ref<'system' | 'star'>('system')
let dollyBack = false
watch(camView, (v) => (dollyBack = v === 'system'))
const setView = (m: Mode) => {
  mode.value = m
  if (m === 'orbit') camView.value = 'system' // no camera choice here
  reset()
  if (!reducedMotion) playing.value = true
}

// ---- Uniforms and objects updated every frame ----
const sunUniforms = { uTime: { value: 0 }, uColor: { value: new Color() }, uGlow: { value: 1 }, uCellScale: { value: 4 } }
const skyUniforms = createHoleUniforms()
const sunRef = shallowRef<Mesh>()
const starBodyRef = shallowRef<InstanceType<typeof StarBody>>()
const haloRef = shallowRef<Mesh>()
const planetRefs: (Object3D | null)[] = []
const moonRefs: (Object3D | null)[] = []
const orbitRefs: (Line | null)[] = []
const ORBIT_POINTS = 256
const ESCAPE_DRAW_AU = 3000
const orbitGeometries = PLANETS.map(() => {
  const g = new BufferGeometry()
  g.setAttribute('position', new Float32BufferAttribute(new Float32Array((ORBIT_POINTS + 1) * 3), 3))
  return g
})
onUnmounted(() => orbitGeometries.forEach((g) => g.dispose()))

const PLANET_COLORS = PLANETS.map((p) => new Color(...p.color))
const MOON_PLANET = MOONS.map((m) => PLANETS.findIndex((p) => p.id === m.planet))
const tmp = new Vector3()
const tmp2 = new Vector3()

const drawOrbit = (i: number) => {
  const line = orbitRefs[i]
  if (!line) return
  const o = orbitOf(sys.planets[i], sys.M)
  line.visible = !sys.engulfed[i] && !sys.disrupted[i]
  if (!line.visible) return
  // A bound planet draws its ellipse; one that has escaped draws its way out (an open hyperbola),
  // so its flight is visible, cut off far out at ESCAPE_DRAW_AU.
  const arr = orbitGeometries[i].attributes.position.array as Float32Array
  if (o.e > 1e3) {
    // Next to no pull (nothing in the middle): the path is a straight line along the velocity.
    // (The conic formula is numerically useless at such eccentricity.)
    const b = sys.planets[i]
    const sp = Math.hypot(b.vx, b.vy, b.vz) || 1
    for (let k = 0; k <= ORBIT_POINTS; k++) {
      const t = ((k / ORBIT_POINTS) * 2 - 1) * ESCAPE_DRAW_AU
      toScene(b.x + (b.vx / sp) * t, b.y + (b.vy / sp) * t, b.z + (b.vz / sp) * t, tmp)
      arr.set([tmp.x, tmp.y, tmp.z], k * 3)
    }
    orbitGeometries[i].attributes.position.needsUpdate = true
    return
  }
  const open = !o.bound
  const nuMax = open ? Math.acos(Math.max(-1, Math.min(1, (o.p / ESCAPE_DRAW_AU - 1) / o.e))) : Math.PI
  const [px, py, pz] = o.P
  const [nx, ny, nz] = o.N
  const [qx, qy, qz] = [ny * pz - nz * py, nz * px - nx * pz, nx * py - ny * px] // Q = N × P
  for (let k = 0; k <= ORBIT_POINTS; k++) {
    const nu = open ? -nuMax + (2 * nuMax * k) / ORBIT_POINTS : (k / ORBIT_POINTS) * Math.PI * 2
    const r = Math.min(ESCAPE_DRAW_AU, o.p / Math.max(1e-6, 1 + o.e * Math.cos(nu)))
    const [c, s] = [Math.cos(nu) * r, Math.sin(nu) * r]
    toScene(c * px + s * qx, c * py + s * qy, c * pz + s * qz, tmp)
    arr[k * 3] = tmp.x
    arr[k * 3 + 1] = tmp.y
    arr[k * 3 + 2] = tmp.z
  }
  orbitGeometries[i].attributes.position.needsUpdate = true
}

// DOM labels follow the planets on screen.
const viewportRef = shallowRef<HTMLElement>()
const labelRefs: (HTMLElement | null)[] = []

// Throttled snapshot for the DOM (numbers don't need 60 Hz).
type Row = { name: string; dist: number; period: number; speed: number; temp: number; status: 'bound' | 'escaped' | 'engulfed' | 'torn' }
type SunPhase = 'ms' | 'rgb' | 'he' | 'agb' | 'wd'
const snapshot = ref({ year: 2000, M: 1, L: 1, R: 1, T: 5772, age: 4.58, phase: 'ms' as string, ended: false, rows: [] as Row[], lostMoons: 0, engulfedMoons: 0, tornMoons: 0, isHole: false })
let sinceSnapshot = 1
let lastM = -1
let sinceOrbit = 1
let moonClock = 0

const fps = ref(0)
let frames = 0
let since = 0

const onLoop = ({ delta, elapsed, camera }: TresContextWithClock) => {
  if (playing.value) {
    // The Sun's story runs at its own pace; the speed buttons speed up the orbits. Slow motion
    // (below 1×) slows everything.
    const dt = Math.min(delta, 0.25) * Math.min(speed.value, 1)
    const next = storySec + dt
    if (mode.value === 'orbit') {
      // today's Sun: no story
    } else if (mode.value === 'life') {
      lifeStep(sys, storySec, Math.min(SUN_STORY_SECONDS, next), tides.value)
      storySec = Math.min(SUN_STORY_SECONDS, next)
    } else {
      storySec = next
    }
    advance(sys, delta, speed.value)
    moonClock += dt
  }
  if (!reducedMotion) sunUniforms.uTime.value = elapsed

  // The Sun: on its published track (Schröder & Smith 2008), or what was swapped in.
  const sun: ReturnType<typeof sunAt> & { hidden?: boolean } = mode.value === 'whatif' ? whatIfNow() : sunAt(storySec)
  // a star swapped in can be big enough to swallow planets
  if (mode.value === 'whatif') engulf(sys, sun.R * R_SUN_AU)
  sunUniforms.uColor.value.setRGB(...blackbodyLinearRgb(sun.T))
  // Brighter stars glow more; capped so a supernova does not white out the whole system.
  const glow = Math.min(2.2, Math.max(0.5, 1.2 + 0.22 * Math.log10(Math.max(sun.L, 1e-6))))
  sunUniforms.uGlow.value = glow
  sunUniforms.uCellScale.value = 4 - 2.5 * Math.min(1, Math.max(0, Math.log10(sun.R / 2) / Math.log10(25)))
  // A giant star is drawn on the same √-distance scale as the orbits, so engulfment shows truthfully.
  const sunSize = Math.max(SUN_SCALE * displaySize(sun.R), DIST_SCALE * Math.sqrt(sun.R * R_SUN_AU))
  const cam = camera.activeCamera.value
  let starFrame = sunSize
  const v = sun.view
  if (sunRef.value) sunRef.value.visible = !v && !sun.hidden
  if (haloRef.value) haloRef.value.visible = !v && !sun.hidden
  if (v) {
    // A remnant drawn as in the star-life lesson (pulsar beams, black hole), with no nebula, so
    // the planets stay in view.
    const holeMass = center.value === 'black-hole' ? sun.M : 0
    const diskAmount = holeMass > 0 && gasDisk.value ? 1 : 0
    // The lesson draws a 10 M☉ hole; here r_s follows the actual mass (2.95 km per M☉), on the
    // same exaggerated size scale as the stars, growing as the core collapses.
    const lessonRs = displaySize((SCHWARZSCHILD_KM_PER_MSUN * BH_VISUAL_MASS) / 695700)
    const rs = holeMass > 0 ? (v.rs / lessonRs) * displaySize((SCHWARZSCHILD_KM_PER_MSUN * holeMass) / 695700) : 0
    const view = { ...v, rs, body: { ...v.body, glow: Math.min(v.body.glow, glow) }, shell: { ...v.shell, opacity: 0 } }
    starBodyRef.value?.update(view, elapsed, cam.position.length(), SUN_SCALE, 1, sunSize / SUN_SCALE, diskAmount)
    skyUniforms.uDisk.value = diskAmount
    if (!reducedMotion) skyUniforms.uTime.value = elapsed
    updateHole(skyUniforms, rs * SUN_SCALE, cam.position)
    starFrame = Math.max(sunSize, v.frame * SUN_SCALE)
  } else {
    starBodyRef.value?.hide()
    updateHole(skyUniforms, 0, cam.position)
    skyUniforms.uDisk.value = 0
    sunRef.value?.scale.setScalar(sunSize)
    haloRef.value?.scale.setScalar(sunSize * 1.8)
  }
  // Glide the camera in or out, keeping the direction the user turned it to.
  const want = camView.value === 'star' ? 6 * starFrame ** 0.6 : dollyBack ? SYSTEM_DISTANCE : 0
  if (want > 0) {
    const len = cam.position.length()
    cam.position.setLength(len + (want - len) * (1 - Math.exp(-3 * Math.min(delta, 0.1))))
    if (dollyBack && Math.abs(want - len) < 0.02 * want) dollyBack = false
  }

  PLANETS.forEach((_, i) => {
    const b = sys.planets[i]
    const obj = planetRefs[i]
    if (!obj) return
    obj.visible = !sys.engulfed[i] && !sys.disrupted[i]
    obj.position.copy(toScene(b.x, b.y, b.z, tmp))
  })
  MOONS.forEach((m, i) => {
    const obj = moonRefs[i]
    if (!obj) return
    obj.visible = !sys.moonsEngulfed[i] && !sys.moonsDisrupted[i]
    const lost = sys.lostMoons[i]
    if (lost) {
      obj.position.copy(toScene(lost.x, lost.y, lost.z, tmp))
      return
    }
    const pi = MOON_PLANET[i]
    const d = moonDistance(m, PLANETS[pi])
    const th = (2 * Math.PI * moonClock) / moonDisplayPeriod(m.periodDays)
    const inc = (m.incl * Math.PI) / 180
    tmp2.set(Math.cos(th) * d, 0, Math.sin(th) * d).applyAxisAngle(AXIS_X, inc)
    obj.position.copy(toScene(sys.planets[pi].x, sys.planets[pi].y, sys.planets[pi].z, tmp)).add(tmp2)
  })

  // Orbits change only when the mass does (or an orbit has been disturbed), so redraw a few times a second.
  sinceOrbit += delta
  if (sys.M !== lastM || sinceOrbit > 0.5) {
    PLANETS.forEach((_, i) => drawOrbit(i))
    lastM = sys.M
    sinceOrbit = 0
  }

  // Labels: project each planet to the screen.
  const vp = viewportRef.value
  if (vp) {
    const w = vp.clientWidth
    const h = vp.clientHeight
    PLANETS.forEach((_, i) => {
      const el = labelRefs[i]
      const obj = planetRefs[i]
      if (!el || !obj) return
      // behind the hole and close enough in line to be visibly bent or hidden: the label would
      // point at the wrong place
      const hidden = behindShadow(cam.position, obj.position, 3 * 2.598 * skyUniforms.uRs.value)
      tmp.copy(obj.position).project(camera.activeCamera.value)
      const onScreen = tmp.z < 1 && Math.abs(tmp.x) < 1.1 && Math.abs(tmp.y) < 1.1
      el.style.opacity = onScreen && !sys.engulfed[i] && !sys.disrupted[i] && !hidden ? '1' : '0'
      el.style.transform = `translate(${((tmp.x + 1) / 2) * w}px, ${((1 - tmp.y) / 2) * h}px)`
    })
  }

  sinceSnapshot += delta
  if (sinceSnapshot > 0.25) {
    sinceSnapshot = 0
    snapshot.value = {
      year: 2000 + sys.t,
      M: sun.M,
      L: sun.L,
      R: sun.R,
      isHole: mode.value === 'whatif' && center.value === 'black-hole',
      T: sun.T,
      age: sun.age,
      phase: sun.phase,
      ended: mode.value === 'life' && storySec >= SUN_STORY_SECONDS,
      lostMoons: sys.lostMoons.filter((m, i) => m && !sys.moonsEngulfed[i] && !sys.moonsDisrupted[i]).length,
      engulfedMoons: sys.moonsEngulfed.filter(Boolean).length,
      tornMoons: sys.moonsDisrupted.filter(Boolean).length,
      rows: PLANETS.map((p, i) => {
        const o = orbitOf(sys.planets[i], sys.M)
        return {
          name: p.name, dist: o.r, period: o.periodYears, speed: o.v * 4.74, temp: equilibriumTemp(sun.L, o.r),
          status: sys.engulfed[i] ? 'engulfed' : sys.disrupted[i] ? 'torn' : o.bound ? 'bound' : 'escaped',
        }
      }),
    }
  }

  frames++
  since += delta
  if (since >= 1) {
    fps.value = Math.round(frames / since)
    frames = 0
    since = 0
  }
}
const AXIS_X = new Vector3(1, 0, 0)
// Is the sight line from the camera to a point blocked by the black hole's shadow (a ball of
// radius bc at the origin, lying between them)?
const behindShadow = (c: Vector3, p: Vector3, bc: number) => {
  if (bc <= 0) return false
  tmp2.subVectors(p, c)
  const t = -c.dot(tmp2) / tmp2.lengthSq()
  if (t <= 0 || t >= 1) return false
  return tmp2.multiplyScalar(t).add(c).length() < bc
}

// Habitable zone ring, redrawn when the (throttled) mass changes.
const hz = computed(() => {
  const z = habitableZone(snapshot.value.L)
  return { inner: DIST_SCALE * Math.sqrt(z.inner), outer: DIST_SCALE * Math.sqrt(z.outer), au: z }
})

const nf = (n: number, digits = 3) => n.toLocaleString('th-TH', { maximumSignificantDigits: digits })
const label = computed(() => `ระบบสุริยะ มวลดาวฤกษ์ตรงกลาง ${nf(snapshot.value.M)} เท่าของดวงอาทิตย์ตอนนี้`)
const anyEscaped = computed(() => snapshot.value.rows.some((r) => r.status === 'escaped'))

const SUN_PHASES = ['ms', 'rgb', 'he', 'agb', 'wd'] as const
const SUN_PHASE_TH = { ms: 'ลำดับหลัก', rgb: 'ยักษ์แดง', he: 'เผาฮีเลียม', agb: 'ยักษ์แดงอีกรอบ', wd: 'ดาวแคระขาว' } as const
const SUN_PHASE_TEXT = {
  ms: 'ดวงอาทิตย์ค่อย ๆ สว่างขึ้นขณะเผาไฮโดรเจนในแกน เขตเอื้อต่อชีวิตจึงเลื่อนออกไป อีกราวพันล้านปีโลกจะร้อนเกินกว่าจะมีน้ำเป็นของเหลว',
  rgb: 'ไฮโดรเจนในแกนหมด ดวงอาทิตย์พองเป็นยักษ์แดงจนรัศมีราว 1.2 AU และเสียมวลไปราวหนึ่งในสามผ่านลมดาว แรงดึงที่อ่อนลงทำให้วงโคจรของดาวเคราะห์ขยายออก ดาวพุธและดาวศุกร์ถูกกลืน ส่วนโลกจะรอดหรือไม่ขึ้นกับแรงไทดัล (ดูตัวเลือกด้านล่าง)',
  he: 'แกนร้อนพอจะเผาฮีเลียม ดวงอาทิตย์หดลงเหลือราว 11 เท่าของตอนนี้ และอยู่ช่วงนี้ราว 130 ล้านปี',
  agb: 'ฮีเลียมในแกนหมด ดวงอาทิตย์พองขึ้นอีกรอบและพ่นมวลออกจนเหลือราว 0.54 เท่าของตอนนี้',
  wd: 'เปลือกนอกหลุดลอยออกไป เหลือแกนเป็นดาวแคระขาวขนาดราวโลกที่ค่อย ๆ เย็นลง ดาวเคราะห์ที่รอดโคจรห่างกว่าเดิมเกือบสองเท่า ในความมืดและหนาว',
} as const
const sunPhase = computed(() => snapshot.value.phase as SunPhase)
// How the remnant in the middle is drawn, and what is exaggerated.
const remnantNote = computed(() => {
  if (center.value === 'neutron-star')
    return 'ภาพหมุนช้ากว่าจริงมาก ลำรังสีจริงเป็นคลื่นวิทยุและรังสีเอกซ์ที่ตามองไม่เห็น สีฟ้าวาดเพื่อให้เห็นทิศ เลือกมุมกล้อง "ใกล้ดาวฤกษ์" เพื่อดูชัด ๆ'
  if (center.value !== 'black-hole') return ''
  const lens = 'เงามืดดัดแสงของทุกอย่างด้านหลัง ภาพสมมติว่าหลุมดำหมุน (a = 0.7) เงาจึงแบนด้านหนึ่ง'
  const disk = gasDisk.value ? ' · จานแก๊สเป็นกรณีสมมติ ด้านที่วิ่งเข้าหาเราสว่างกว่า (ดอปเพลอร์) หมุนช้าและสีต่างจากจริง จานจริงแผ่รังสีเอกซ์' : ''
  return `${lens}${disk} · ${holeScaleNote(wiMass.value)}`
})
// What the swap does, in words, from the physics: only the mass in the middle sets the pull.
const whatIfText = computed(() => {
  const k = wiMass.value
  const pull =
    center.value === 'none'
      ? 'ไม่มีแรงดึงตรงกลางเลย ดาวเคราะห์จึงวิ่งเป็นเส้นตรงด้วยความเร็วเดิมออกไปในอวกาศ ดวงจันทร์ยังติดไปกับดาวแม่ของมัน'
      : Math.abs(k - 1) < 0.02
        ? 'มวลเท่าดวงอาทิตย์ แรงดึงที่ระยะของดาวเคราะห์จึงเท่าเดิม วงโคจรไม่เปลี่ยนเลย แรงโน้มถ่วงขึ้นกับมวล ไม่ได้ขึ้นกับขนาดหรือชนิดของสิ่งที่อยู่ตรงกลาง'
        : k < 0.5
          ? `มวลตรงกลางเหลือ ${nf(k)} เท่าของดวงอาทิตย์ ไม่ถึงครึ่ง ดาวเคราะห์ที่ยังวิ่งด้วยความเร็วเดิมจึงเร็วเกินกว่าจะถูกดึงไว้ และหลุดออกไป`
          : k < 1
            ? `มวลตรงกลางเหลือ ${nf(k)} เท่าของดวงอาทิตย์ แรงดึงอ่อนลง วงโคจรยืดเป็นวงรีออกไปไกลขึ้นและคาบนานขึ้น`
            : `มวลตรงกลางเป็น ${nf(k)} เท่าของดวงอาทิตย์ ดาวเคราะห์ที่ยังวิ่งด้วยความเร็วเดิมช้าเกินกว่าจะวนเป็นวงกลม จึงตกเข้าหาตรงกลางเป็นวงรี เฉียดเข้าไปใกล้แล้วถูกเหวี่ยงกลับออกมาถึงระยะเดิม วนซ้ำแบบดาวหาง ไม่ถูกดูดเข้าไป เพราะโมเมนตัมเชิงมุมทำให้มันวิ่งอ้อม ต้องพุ่งตรงเข้าหาเกือบพอดีถึงจะตกลงไป ถ้าเฉียดใกล้เกินจะถูกแรงไทดัลฉีก ดวงจันทร์ที่อยู่ไกลจากดาวแม่อาจถูกดึงหลุด`
  const light = {
    star: `ดาวดวงนี้สว่าง ${nf(snapshot.value.L)} เท่าของดวงอาทิตย์ (คิดจากขนาดและอุณหภูมิผิวของดาวลำดับหลักมวลนี้) เขตเอื้อต่อชีวิตจึงย้ายตาม${wiRadius.value * R_SUN_AU > 0.3 ? ' ดาวที่ใหญ่เกินวงโคจรจะกลืนดาวเคราะห์' : ''}`,
    'black-hole': `หลุมดำไม่ปล่อยแสง ดาวเคราะห์จึงมืดและหนาวลง${gasDisk.value ? ' (จานแก๊สเรืองแสงเป็นกรณีสมมติ แสงส่วนใหญ่เป็นรังสีเอกซ์)' : ''}`,
    'neutron-star': `ดาวนิวตรอนเพิ่งเกิดกว้างเพียงราว 20 กม. แต่ผิวร้อนราว 2 ล้านเคลวิน จึงส่องสว่างราว ${nf(snapshot.value.L, 2)} เท่าของดวงอาทิตย์ เกือบทั้งหมดเป็นรังสีเอกซ์ ไม่ใช่แสงที่ตามองเห็น ฟ้าของดาวเคราะห์จึงมืด และดาวนิวตรอนจะเย็นลงมากภายในราวล้านปี (Hurley et al. 2000)`,
    none: 'ไม่มีแสงจากตรงกลาง ทุกอย่างมืดสนิท',
  }[center.value]
  return `${pull} · ${light}`
})
const yearsPassed = computed(() => Math.max(0, snapshot.value.year - 2000))
const ageText = computed(() => {
  const s = snapshot.value
  if (s.phase === 'wd') return 'อายุเกิน 12.3 พันล้านปี'
  const fromNow = s.age - 4.58
  return `อายุ ${nf(s.age)} พันล้านปี${fromNow > 0.005 ? ` (อีก ${nf(fromNow)} พันล้านปีจากนี้)` : ' (ตอนนี้)'}`
})
</script>

<template>
  <section class="star-scene solar-scene">
    <div ref="viewportRef" class="viewport" role="img" :aria-label="label">
      <TresCanvas v-if="hasWebGL" clear-color="#02030a" :dpr="[1, 2]" @loop="onLoop">
        <TresPerspectiveCamera :position="[0, 24, 30]" :near="0.01" :far="2000" />
        <!-- Close to the star the camera drifts round on its own, as in the star-life lesson, so a
             black hole's bending of the starlight behind it keeps moving. -->
        <OrbitControls
          :enable-pan="false"
          :min-distance="0.3"
          :max-distance="150"
          enable-damping
          :auto-rotate="camView === 'star' && !reducedMotion"
          :auto-rotate-speed="0.8"
        />
        <TresAmbientLight :intensity="0.12" />
        <TresPointLight :position="[0, 0, 0]" :intensity="3" :decay="0" />
        <TresMesh :render-order="-1">
          <TresSphereGeometry :args="[800, 32, 32]" />
          <TresShaderMaterial :vertex-shader="skyVertex" :fragment-shader="skyFragment" :uniforms="skyUniforms" :side="BackSide" :depth-write="false" />
        </TresMesh>

        <StarBody v-if="mode === 'whatif'" ref="starBodyRef" :mass="center === 'neutron-star' ? 12 : 30" />
        <TresMesh ref="sunRef">
          <TresSphereGeometry :args="[1, 64, 64]" />
          <TresShaderMaterial :vertex-shader="starVertex" :fragment-shader="starFragment" :uniforms="sunUniforms" />
        </TresMesh>
        <TresMesh ref="haloRef">
          <TresSphereGeometry :args="[1, 32, 32]" />
          <TresShaderMaterial
            :vertex-shader="starVertex"
            :fragment-shader="haloFragment"
            :uniforms="sunUniforms"
            :side="BackSide"
            :blending="AdditiveBlending"
            :depth-write="false"
            transparent
          />
        </TresMesh>

        <!-- Habitable zone: where liquid water could exist on a planet's surface. -->
        <TresMesh :rotation="[-Math.PI / 2, 0, 0]">
          <TresRingGeometry :args="[hz.inner, hz.outer, 128]" />
          <TresMeshBasicMaterial color="#3ddc84" :opacity="0.1" transparent :side="DoubleSide" :depth-write="false" />
        </TresMesh>

        <TresLine v-for="(p, i) in PLANETS" :key="`orbit-${p.id}`" :ref="(el: any) => (orbitRefs[i] = el)" :geometry="orbitGeometries[i]">
          <TresLineBasicMaterial :color="PLANET_COLORS[i]" :opacity="0.35" transparent />
        </TresLine>

        <TresGroup v-for="(p, i) in PLANETS" :key="p.id" :ref="(el: any) => (planetRefs[i] = el)">
          <TresMesh :scale="planetSize(p.radiusKm)" :rotation="[0, 0, (p.tilt * Math.PI) / 180]">
            <TresSphereGeometry :args="[1, 32, 32]" />
            <TresMeshStandardMaterial :color="PLANET_COLORS[i]" :roughness="0.9" />
          </TresMesh>
          <!-- Saturn's rings: 1.24–2.27 planet radii (D to A ring), tilted 26.7°. -->
          <TresMesh v-if="p.id === 'saturn'" :rotation="[-Math.PI / 2 + (p.tilt * Math.PI) / 180, 0, 0]">
            <TresRingGeometry :args="[planetSize(p.radiusKm) * 1.24, planetSize(p.radiusKm) * 2.27, 96]" />
            <!-- written to depth so a black hole's lens pass bends the rings along with the planet -->
            <TresMeshBasicMaterial color="#d8c8a0" :opacity="0.55" transparent :side="DoubleSide" />
          </TresMesh>
        </TresGroup>

        <TresMesh
          v-for="(m, i) in MOONS"
          :key="m.name"
          :ref="(el: any) => (moonRefs[i] = el)"
          :scale="Math.max(0.012, planetSize(m.radiusKm) * 0.8)"
        >
          <TresSphereGeometry :args="[1, 16, 16]" />
          <TresMeshStandardMaterial color="#b9b4ad" :roughness="1" />
        </TresMesh>

        <EffectComposerPmndrs>
          <BlackHoleLensPmndrs :hole="skyUniforms" />
          <BloomPmndrs mipmap-blur :intensity="0.9" :luminance-threshold="0.7" :luminance-smoothing="0.3" />
        </EffectComposerPmndrs>
      </TresCanvas>
      <p v-else class="fallback">เบราว์เซอร์นี้ไม่รองรับ WebGL จึงแสดงภาพ 3D ไม่ได้ ตารางด้านข้างยังใช้งานได้</p>
      <div class="planet-labels" aria-hidden="true">
        <span v-for="(p, i) in PLANETS" :key="p.id" :ref="(el: any) => (labelRefs[i] = el)">{{ p.name }}</span>
      </div>
    </div>
    <p v-if="hasWebGL" class="fps" aria-hidden="true">{{ fps }} fps</p>

    <!-- Live numbers: small text in the top-left corner of the picture. -->
    <div class="hud">
      <p class="hud-star">
        <strong>{{ mode === 'whatif' ? centerName : 'ดวงอาทิตย์' }}</strong>
        <template v-if="mode === 'whatif' && center === 'none'">ไม่มีแรงดึงและแสง</template>
        <template v-else>
        {{ nf(snapshot.M) }} M☉ ·
        {{ snapshot.isHole ? `ขอบฟ้า ${nf(snapshot.R * 695700)} กม.` : snapshot.R < 0.05 ? `${nf(snapshot.R * 695700)} กม.` : `${nf(snapshot.R)} R☉` }} ·
        <template v-if="snapshot.L > 0">
          {{ nf(snapshot.L) }} L☉ ·
          <span class="swatch" :style="{ background: blackbodyHex(snapshot.T) }" aria-hidden="true" />{{ nf(snapshot.T, 2) }} K
        </template>
        <template v-else>ไม่ปล่อยแสง</template>
        </template>
      </p>
      <table class="hud-table">
        <thead>
          <tr><th scope="col">ดาวเคราะห์</th><th scope="col">ระยะ AU</th><th scope="col">คาบ ปี</th><th scope="col">อุณหภูมิ*</th></tr>
        </thead>
        <tbody>
          <tr v-for="r in snapshot.rows" :key="r.name" :class="{ escaped: r.status !== 'bound' }">
            <th scope="row">{{ r.name }}</th>
            <template v-if="r.status === 'engulfed'">
              <td colspan="3">ถูกกลืน</td>
            </template>
            <template v-else-if="r.status === 'torn'">
              <td colspan="3">ถูกแรงไทดัลฉีก</td>
            </template>
            <template v-else>
              <td>{{ nf(r.dist) }}</td>
              <td>{{ r.status === 'bound' ? nf(r.period) : `หลุด ${nf(r.speed, 2)} กม./วิ` }}</td>
              <td>{{ snapshot.L > 0 ? `${nf(r.temp, 2)} K` : '–' }}</td>
            </template>
          </tr>
        </tbody>
      </table>
    </div>

    <div class="panel">
      <div class="block">
        <div class="seg view-tabs" role="group" aria-label="โหมดระบบสุริยะ">
          <button type="button" :aria-pressed="mode === 'orbit'" @click="setView('orbit')">โคจรปกติ</button>
          <button type="button" :aria-pressed="mode === 'life'" @click="setView('life')">ชีวิตดวงอาทิตย์</button>
          <button type="button" :aria-pressed="mode === 'whatif'" @click="setView('whatif')">แทนที่ดวงอาทิตย์</button>
        </div>
        <template v-if="mode === 'orbit'">
          <h1>ระบบสุริยะตอนนี้</h1>
          <p class="desc">ดาวเคราะห์ทั้งแปดโคจรรอบดวงอาทิตย์ตามวงโคจรจริง ดวงในโคจรเร็ว ดวงนอกโคจรช้า ตัวเลขมุมบนซ้ายคือระยะ คาบ และอุณหภูมิของแต่ละดวง</p>
          <p class="clock">ผ่านไป <strong>{{ nf(yearsPassed) }}</strong> ปี</p>
        </template>
        <template v-else-if="mode === 'life'">
          <ol class="phases" aria-label="ช่วงชีวิตของดวงอาทิตย์">
            <li v-for="p in SUN_PHASES" :key="p" :aria-current="p === snapshot.phase ? 'step' : undefined">{{ SUN_PHASE_TH[p] }}</li>
          </ol>
          <h1>{{ SUN_PHASE_TH[sunPhase] ?? '' }}</h1>
          <p class="desc" aria-live="polite">{{ SUN_PHASE_TEXT[sunPhase] ?? '' }}</p>
          <p class="clock">{{ ageText }}</p>
          <div class="field tides">
            <span id="tides-label" class="field-label">แรงไทดัลจากดวงอาทิตย์ยักษ์</span>
            <div class="seg" role="group" aria-labelledby="tides-label">
              <button type="button" :aria-pressed="!tides" @click="tides = false">ไม่คิด</button>
              <button type="button" :aria-pressed="tides" @click="tides = true">คิด</button>
            </div>
            <p class="note">
              {{ tides
                ? 'ดวงอาทิตย์ยักษ์ถูกแรงโน้มถ่วงของดาวเคราะห์ดึงให้นูน แต่หมุนช้ากว่าดาวเคราะห์โคจร ส่วนนูนจึงถ่วงดาวเคราะห์ไว้จนวงโคจรค่อย ๆ หดเข้า โลกจึงถูกกลืนก่อนดวงอาทิตย์ใหญ่สุดราวล้านปี (งานวิจัยได้ราวครึ่งล้านปี)'
                : 'ไม่คิดแรงไทดัล: วงโคจรโลกขยายออกไปราว 1.5 AU ไกลกว่าดวงอาทิตย์ที่ใหญ่สุดราว 1.2 AU โลกจึงรอด ซึ่งเป็นข้อสรุปของงานวิจัยรุ่นก่อน' }}
            </p>
          </div>
          <p v-if="snapshot.phase === 'wd'" class="note">ดาวแคระขาวไม่อยู่ในตารางของงานวิจัยนี้ ขนาดและความสว่างคิดจากสูตรของ Hurley et al. (2000) หลังเย็นลงราว 100 ล้านปี</p>
        </template>
        <template v-else-if="mode === 'whatif'">
          <h1>ถ้าดวงอาทิตย์กลายเป็น{{ centerName }}</h1>
          <p class="desc" aria-live="polite">{{ whatIfText }}</p>
          <p v-if="remnantNote" class="note">{{ remnantNote }}</p>
          <p class="note">การสลับในพริบตาเป็นการทดลองทางความคิด ในธรรมชาติไม่มีอะไรมาแทนที่ดวงอาทิตย์ได้ทันที แต่ช่วยให้เห็นว่าดาวเคราะห์ตอบสนองต่อมวลตรงกลางอย่างไร</p>
          <p class="clock">ผ่านไป <strong>{{ nf(yearsPassed) }}</strong> ปีหลังสลับ</p>
        </template>
      </div>

      <div class="block controls">
        <button type="button" class="primary" @click="togglePlay">
          <span aria-hidden="true">{{ playing ? '❚❚' : '▶' }}</span>
          {{ playing ? 'หยุด' : 'เล่น' }}
        </button>
        <div class="speeds" role="group" aria-label="ความเร็วเวลา">
          <button v-for="s in SPEEDS" :key="s" type="button" :aria-pressed="speed === s" @click="speed = s">{{ s }}×</button>
        </div>
        <button v-if="mode !== 'orbit'" type="button" class="icon" aria-label="เริ่มใหม่" title="เริ่มใหม่" @click="reset">
          <span aria-hidden="true">↺</span>
        </button>
      </div>

      <div v-if="mode !== 'orbit'" class="block">
        <div class="field">
          <span id="cam-label" class="field-label">มุมกล้อง</span>
          <div class="seg" role="group" aria-labelledby="cam-label">
            <button type="button" :aria-pressed="camView === 'system'" @click="camView = 'system'">ทั้งระบบ</button>
            <button type="button" :aria-pressed="camView === 'star'" @click="camView = 'star'">ใกล้ดาวฤกษ์</button>
          </div>
        </div>
      </div>

      <div v-if="mode === 'whatif'" class="block settings">
        <div class="field">
          <span id="wi-center" class="field-label">แทนที่ดวงอาทิตย์ด้วย</span>
          <div class="seg seg-2" role="group" aria-labelledby="wi-center">
            <button v-for="c in CENTERS" :key="c.id" type="button" :aria-pressed="center === c.id" @click="center = c.id">{{ c.label }}</button>
          </div>
        </div>
        <label v-if="center !== 'none'" class="mass">
          <span>มวล <output>{{ nf(wiMass) }} M☉</output></span>
          <input v-model.number="wiMassSlider" type="range" min="0" :max="STEPS" step="1" />
        </label>
        <label v-if="center === 'star'" class="mass">
          <span>รัศมี <output>{{ nf(wiRadius) }} R☉ ({{ nf(wiRadius * R_SUN_AU) }} AU)</output></span>
          <input v-model.number="wiRadiusSlider" type="range" min="0" :max="STEPS" step="1" />
        </label>
        <p v-if="center === 'neutron-star'" class="note">ดาวนิวตรอนที่วัดมวลได้หนักราว 1.1–2.3 เท่าของดวงอาทิตย์ หนักกว่านี้จะยุบเป็นหลุมดำ</p>
        <p v-if="center === 'black-hole'" class="note">หลุมดำที่เกิดจากดาวหนักราว 3 เท่าของดวงอาทิตย์ขึ้นไป ที่เบากว่านั้นเป็นกรณีสมมติ ใช้ดูว่ามวลเท่านั้นที่กำหนดแรงดึง ขนาดหลุมดำขึ้นกับมวลอย่างเดียว (ขอบฟ้ากว้างราว 2.5 กม. ต่อมวลดวงอาทิตย์) จึงปรับรัศมีแยกไม่ได้</p>
        <div v-if="center === 'black-hole'" class="field">
          <span id="wi-disk" class="field-label">จานแก๊สรอบหลุมดำ (กรณีสมมติ)</span>
          <div class="seg" role="group" aria-labelledby="wi-disk">
            <button type="button" :aria-pressed="gasDisk" @click="gasDisk = true">มี</button>
            <button type="button" :aria-pressed="!gasDisk" @click="gasDisk = false">ไม่มี</button>
          </div>
        </div>
      </div>

      <div class="block">
      <p class="note">
        <template v-if="snapshot.L > 0">
          <span class="hz-key" aria-hidden="true" /> วงสีเขียว = เขตเอื้อต่อชีวิต {{ nf(hz.au.inner) }}–{{ nf(hz.au.outer) }} AU: ระยะที่ดาวเคราะห์แบบโลกอุ่นพอให้น้ำเป็นของเหลวได้
        </template>
        <template v-else>ตรงกลางไม่ปล่อยแสง จึงไม่มีเขตเอื้อต่อชีวิต ดาวเคราะห์เหลือเพียงความร้อนจากภายในของตัวเอง</template>
        <template v-if="snapshot.lostMoons"> · ดวงจันทร์หลุดจากดาวแม่ไปโคจรรอบดาวฤกษ์เอง {{ snapshot.lostMoons }} ดวง</template>
        <template v-if="snapshot.engulfedMoons"> · ดวงจันทร์ถูกกลืนไปด้วย {{ snapshot.engulfedMoons }} ดวง</template>
        <template v-if="snapshot.tornMoons"> · ดวงจันทร์ถูกแรงไทดัลฉีก {{ snapshot.tornMoons }} ดวง</template>
        <template v-if="snapshot.rows.some((r) => r.status === 'torn')"> · ดาวเคราะห์ที่ถูกฉีกเฉียดเข้าไปใกล้กว่าระยะ R(M/m)^⅓ ที่แรงไทดัลของตรงกลางดึงเนื้อดาวแรงกว่าแรงโน้มถ่วงของตัวดาวเอง เนื้อดาวจะถูกยืดเป็นสายแล้วกระจายเป็นวงรอบตรงกลาง (ภาพไม่ได้วาดเศษนั้น)</template>
        <template v-if="anyEscaped"> · ดาวเคราะห์ที่หลุดวิ่งออกไปตามเส้นโค้งเปิด (ไฮเพอร์โบลา) ไม่กลับมาอีก ภาพย่อระยะไกลลงมาก จึงดูเคลื่อนช้า</template>
      </p>
      <p class="note">* อุณหภูมิสมดุลแบบไม่มีบรรยากาศและไม่สะท้อนแสง</p>
      </div>

      <p class="block footnote">
        ชีวิตดวงอาทิตย์: Schröder &amp; Smith 2008 (MNRAS 386, 155) เวลาในภาพเร่งมากและแต่ละช่วงยาวไม่เท่าจริง
        วงโคจรขยายตามการเสียมวลแบบช้า (ระยะ × มวล คงที่) · แรงไทดัลแบบ Zahn (1977) ตามรูปที่ Villaver &amp; Livio (2009) ใช้
        แบบประมาณ ไม่คิดแรงเสียดทานจากแก๊สรอบดาว ·
        ภาพไม่ตามสเกล: ระยะวาดแบบรากที่สอง ดาวเคราะห์และดวงอาทิตย์ขยายใหญ่มาก ระยะดวงจันทร์ขยายและโคจรช้ากว่าจริง
        ไม่คิดแรงดึงระหว่างดาวเคราะห์ ·
        วงโคจร: JPL (Standish) · ขนาด มวล และดวงจันทร์: NASA/JPL · เขตเอื้อต่อชีวิต: Kopparapu et al. 2013
      </p>
    </div>
  </section>
</template>
