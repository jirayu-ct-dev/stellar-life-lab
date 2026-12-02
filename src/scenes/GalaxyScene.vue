<script setup lang="ts">
// The Milky Way at the scale of light-years: the Sun (carrying the whole solar system) going
// round the centre, bobbing through the disk, with Sgr A* at the Galactic Centre.
import { computed, onUnmounted, ref, shallowRef } from 'vue'
import { AdditiveBlending, BufferGeometry, CanvasTexture, Color, DoubleSide, Float32BufferAttribute, Matrix4, Vector3 } from 'three'
import type { Group, Mesh, Points } from 'three'
import { TresCanvas } from '@tresjs/core'
import type { TresContextWithClock } from '@tresjs/core'
import { OrbitControls } from '@tresjs/cientos'
import { BloomPmndrs, EffectComposerPmndrs } from '@tresjs/post-processing'
import { SPEEDS, PLANETS, MOONS, createSystem, advance, keplerShift } from '../models/solarSystem.js'
import { horizonRadius, PICTURE_SPIN } from '../models/kerr.js'
import {
  sunAt, MYR_PER_KPC_PER_KMS, R0_KPC, V0_KMS, ORBIT_MYR, Z_PERIOD_MYR, Z_AMP_PC, LY_PER_PC, OMEGA_ARMS,
  SGR_A_MASS, SGR_A_RS_KM, DISK_SCALE_KPC, ARM_PITCH_DEG,
  ECLIPTIC_POLE_LB, EQUINOX_LB, galacticVector,
} from '../models/galaxy.js'
import { diskVertex, diskFragment } from './galaxyDiskShader'
import { DIST_SCALE, toScene, planetSize, moonDistance, moonDisplayPeriod } from './solarDraw'
import BlackHoleLensPmndrs from './BlackHoleLensPmndrs.vue'
import { createHoleUniforms, updateHole } from './blackHole'

const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches
const hasWebGL = !!document.createElement('canvas').getContext('webgl2')

// Scene unit: 1 kpc. Time: 10 Myr per second at 1×.
const MYR_PER_SECOND = 10
const SUN_START = Math.PI / 2 + 0.6 // the Sun starts on the side nearer the camera; centre at the origin
const GALAXY_DISTANCE = Math.hypot(18, 28)
const FOLLOW_DISTANCE = 1.35
const KM_PER_KPC = 3.086e16
const AU_PER_KPC = 2.063e8
const KMS_PER_AU_YR = 4.74
// Sgr A* is drawn with r_s = 0.26 kpc, enlarged so its shadow, gas disk and light bending stand
// out clearly from the whole-galaxy view as well as when zooming in on the centre.
const RS_DRAW = 0.26
const HOLE_ZOOM = RS_DRAW / (SGR_A_RS_KM / KM_PER_KPC)
const HORIZON_DRAW = (horizonRadius(PICTURE_SPIN) / 2) * RS_DRAW
// The solar system, drawn as on the solar-system page (√ distances), Neptune ~0.5 kpc across.
const SOLAR_KPC_PER_UNIT = 0.03
const NEPTUNE_AU = 30.07
const SOLAR_ZOOM = (SOLAR_KPC_PER_UNIT * DIST_SCALE * Math.sqrt(NEPTUNE_AU)) / (NEPTUNE_AU / AU_PER_KPC)
// Enlarge planet and moon spheres inside the follow view so their shapes and Saturn's rings read clearly.
const PLANET_BOOST = 3.2

const playing = ref(!reducedMotion)
const speed = ref(1)
let tMyr = 0
const camView = ref<'galaxy' | 'sun'>('galaxy')

// Soft circular sprite so disk stars look like round points of light rather than hard pixel squares.
const makeStarTexture = () => {
  const c = document.createElement('canvas')
  c.width = c.height = 64
  const ctx = c.getContext('2d')!
  const g = ctx.createRadialGradient(32, 32, 0, 32, 32, 32)
  g.addColorStop(0, 'rgba(255,255,255,1)')
  g.addColorStop(0.35, 'rgba(255,255,255,0.85)')
  g.addColorStop(1, 'rgba(255,255,255,0)')
  ctx.fillStyle = g
  ctx.fillRect(0, 0, 64, 64)
  return new CanvasTexture(c)
}
const starTexture = makeStarTexture()

// ---- The disk, as a cloud of points (a picture, not a star catalogue) ----
const rand = (() => {
  let a = 12345
  return () => {
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
})()
const gauss = () => Math.sqrt(-2 * Math.log(rand() + 1e-12)) * Math.cos(2 * Math.PI * rand())
const YOUNG = new Color('#9ec0ff')
const MID = new Color('#e8eefc')
const OLD = new Color('#ffd59e')
const WARM = new Color('#ffb978')

const makeDisk = (n: number) => {
  const pos = new Float32Array(n * 3)
  const col = new Float32Array(n * 3)
  const orbit = new Float32Array(n * 4)
  const style = new Float32Array(n * 2)
  const k = 1 / Math.tan((ARM_PITCH_DEG * Math.PI) / 180)
  const armOmega = OMEGA_ARMS / MYR_PER_KPC_PER_KMS
  const cTmp = new Color()
  for (let i = 0; i < n; i++) {
    // exponential disk starting outside the cleared inner zone so Sgr A* stands out clearly
    let r = -DISK_SCALE_KPC * Math.log(rand() * rand() + 1e-12)
    if (r < 3.4) r = 3.4 + rand() * 3.2
    if (r > 16) r = 4.5 + rand() * 11.5
    const onArm = rand() < 0.64
    // four trailing logarithmic arms (the rotation runs towards +θ, so arms bend back)
    const arm = Math.floor(rand() * 4)
    let th = onArm ? (arm * Math.PI) / 2 - k * Math.log(r / 3.2) + (gauss() * 0.22) / Math.sqrt(r) : rand() * 2 * Math.PI
    th += SUN_START + 0.35 // keep the Sun between two major arms
    const zBase = gauss() * (onArm ? 0.09 : 0.25)
    pos.set([r * Math.cos(th), zBase, r * Math.sin(th)], i * 3)
    // Field stars follow differential rotation (inner stars faster: V0 / r); arm stars keep the
    // spiral density-wave pattern rate so the four arms stay distinct over billions of years.
    const starOmega = onArm ? armOmega : (V0_KMS / r / MYR_PER_KPC_PER_KMS) * (0.92 + 0.16 * rand())
    orbit.set([r, th, starOmega, rand() * 2 * Math.PI], i * 4)
    const bright = rand() ** 2.2
    style.set([1.8 + 2.8 * bright, (onArm ? 0.42 : 0.3) + 0.48 * bright], i * 2)
    if (onArm) cTmp.copy(YOUNG).lerp(MID, rand() * 0.65)
    else cTmp.copy(OLD).lerp(WARM, rand() * 0.5)
    col.set([cTmp.r, cTmp.g, cTmp.b], i * 3)
  }
  const g = new BufferGeometry()
  g.setAttribute('position', new Float32BufferAttribute(pos, 3))
  g.setAttribute('color', new Float32BufferAttribute(col, 3))
  g.setAttribute('aOrbit', new Float32BufferAttribute(orbit, 4))
  g.setAttribute('aStyle', new Float32BufferAttribute(style, 2))
  return g
}
// Deep-space background: distant field stars and background spiral galaxies at layered 3D depths
// so rotating/zooming the camera produces clear parallax instead of a flat static backdrop.
const makeBackground = () => {
  const starCount = 2600
  const galaxySpecs = [
    { dir: [0.62, 0.32, -0.72], dist: 68, radius: 11, tint: '#cfe0ff', core: '#ffe2b8', count: 650, tiltX: 0.7, tiltZ: 0.4 },
    { dir: [-0.72, 0.24, -0.65], dist: 82, radius: 10, tint: '#ffe3c4', core: '#ffd4a3', count: 520, tiltX: 1.1, tiltZ: -0.5 },
    { dir: [0.22, -0.42, -0.88], dist: 92, radius: 9.5, tint: '#b8d0ff', core: '#fff0d4', count: 480, tiltX: 0.5, tiltZ: 0.9 },
    { dir: [-0.42, -0.28, 0.86], dist: 74, radius: 11, tint: '#d4e2ff', core: '#ffe5bf', count: 560, tiltX: 0.9, tiltZ: 0.3 },
    { dir: [0.85, -0.18, 0.49], dist: 88, radius: 9, tint: '#ffdcb8', core: '#ffcf96', count: 420, tiltX: 1.25, tiltZ: -0.2 },
    { dir: [-0.15, 0.76, 0.63], dist: 96, radius: 10, tint: '#c5d8ff', core: '#ffe9c7', count: 460, tiltX: 0.35, tiltZ: 0.8 },
    { dir: [0.48, 0.65, 0.59], dist: 110, radius: 9, tint: '#e0d4ff', core: '#ffe2c2', count: 380, tiltX: 1.0, tiltZ: 0.6 },
    { dir: [-0.82, -0.42, -0.38], dist: 105, radius: 9.5, tint: '#c2dcff', core: '#ffe0b5', count: 400, tiltX: 0.6, tiltZ: -0.9 },
    { dir: [0.12, 0.25, 0.96], dist: 78, radius: 8.5, tint: '#d8e6ff', core: '#ffe8c6', count: 420, tiltX: 0.8, tiltZ: -0.4 },
    { dir: [-0.55, 0.62, -0.56], dist: 86, radius: 9, tint: '#ffdfbe', core: '#fff0d4', count: 420, tiltX: 0.45, tiltZ: 0.7 },
  ]
  const total = starCount + galaxySpecs.reduce((s, g) => s + g.count, 0)
  const pos = new Float32Array(total * 3)
  const col = new Float32Array(total * 3)
  const palette = [new Color('#cfdfff'), new Color('#fff4e3'), new Color('#ffe0b8'), new Color('#b7ceff')]
  let idx = 0
  for (let i = 0; i < starCount; i++) {
    const u = rand() * 2 - 1
    const phi = rand() * 2 * Math.PI
    const s = Math.sqrt(1 - u * u)
    const dist = 62 + rand() * 135
    pos.set([dist * s * Math.cos(phi), dist * u, dist * s * Math.sin(phi)], idx * 3)
    const c = palette[Math.floor(rand() * palette.length)]
    const b = 0.32 + 0.62 * rand() ** 1.5
    col.set([c.r * b, c.g * b, c.b * b], idx * 3)
    idx++
  }
  const v = new Vector3()
  const axisX = new Vector3(1, 0, 0)
  const axisZ = new Vector3(0, 0, 1)
  for (const g of galaxySpecs) {
    const centre = new Vector3(...g.dir).normalize().multiplyScalar(g.dist)
    const tint = new Color(g.tint)
    const core = new Color(g.core)
    for (let i = 0; i < g.count; i++) {
      const t = rand() ** 1.4
      const r = t * g.radius
      const arm = i % 2
      const th = arm * Math.PI + r * 0.5 + gauss() * 0.32
      v.set(r * Math.cos(th), gauss() * 0.22 * (1 - 0.6 * t), r * Math.sin(th))
        .applyAxisAngle(axisX, g.tiltX)
        .applyAxisAngle(axisZ, g.tiltZ)
        .add(centre)
      pos.set([v.x, v.y, v.z], idx * 3)
      const c = t < 0.25 ? core : tint
      const b = (0.35 + 0.65 * (1 - t)) * (0.65 + 0.35 * rand())
      col.set([c.r * b, c.g * b, c.b * b], idx * 3)
      idx++
    }
  }
  return { pos, col }
}
const tmp = new Vector3()
const geom = ({ pos, col }: { pos: Float32Array; col: Float32Array }) => {
  const g = new BufferGeometry()
  g.setAttribute('position', new Float32BufferAttribute(pos, 3))
  g.setAttribute('color', new Float32BufferAttribute(col, 3))
  return g
}
const diskGeometry = makeDisk(34000)
const diskUniforms = {
  uTime: { value: 0 },
  uPixelRatio: { value: Math.min(window.devicePixelRatio || 1, 2) },
}
const bgGeometry = geom(makeBackground())

// Full galactic orbit of the Sun (1 full trip = ORBIT_MYR), gently dimming toward the trailing end.
const TRAIL_POINTS = 720
const TRAIL_MYR = ORBIT_MYR
const trailGeometry = new BufferGeometry()
trailGeometry.setAttribute('position', new Float32BufferAttribute(new Float32Array(TRAIL_POINTS * 3), 3))
{
  const col = new Float32Array(TRAIL_POINTS * 3)
  const c = new Color('#ffd166')
  for (let k = 0; k < TRAIL_POINTS; k++) {
    const f = 0.35 + 0.65 * (1 - k / (TRAIL_POINTS - 1)) ** 0.7
    col.set([c.r * f, c.g * f, c.b * f], k * 3)
  }
  trailGeometry.setAttribute('color', new Float32BufferAttribute(col, 3))
}

// ---- The solar system round the Sun, tilted as it really is to the Galaxy ----
// Its axes, fixed in space: galactic directions as they are today (towards the centre, along the
// rotation, north) turned into scene directions.
const galToScene = (v: number[]) => {
  const [x, y, z] = v
  const toCentre = new Vector3(-Math.cos(SUN_START), 0, -Math.sin(SUN_START))
  const along = new Vector3(-Math.sin(SUN_START), 0, Math.cos(SUN_START))
  return toCentre.multiplyScalar(x).addScaledVector(along, y).add(new Vector3(0, z, 0))
}
const eclX = galToScene(galacticVector(EQUINOX_LB[0], EQUINOX_LB[1]))
const eclZ = galToScene(galacticVector(ECLIPTIC_POLE_LB[0], ECLIPTIC_POLE_LB[1]))
const eclY = eclZ.clone().cross(eclX)
// the solar-system page's scene axes are (ecliptic x, ecliptic north, −ecliptic y)
const solarBasis = new Matrix4().makeBasis(eclX, eclZ, eclY.clone().negate())

const sys = createSystem()
let moonClock = 0
const MOON_PLANET = MOONS.map((m) => PLANETS.findIndex((p) => p.id === m.planet))
const AXIS_X = new Vector3(1, 0, 0)
// Trails: where the Sun and each planet have been over the last 1.2 years, curved along the Sun's
// real galactic path at the Sun's real speed (~48 AU/yr). Moons orbit close to their planet so long
// trails on moons would only draw cluttered straight lines.
const TRAIL_YEARS = 1.2
const TRAIL_K = 480
const solarTrail = (color: Color) => {
  const g = new BufferGeometry()
  g.setAttribute('position', new Float32BufferAttribute(new Float32Array(TRAIL_K * 3), 3))
  const col = new Float32Array(TRAIL_K * 3)
  for (let k = 0; k < TRAIL_K; k++) {
    const f = (1 - k / TRAIL_K) ** 1.4 // fades towards the far end (drawn additively)
    col.set([color.r * f, color.g * f, color.b * f], k * 3)
  }
  g.setAttribute('color', new Float32BufferAttribute(col, 3))
  return g
}
const PLANET_COLORS = PLANETS.map((p) => new Color(...p.color))
const solarRef = shallowRef<Group>()
const planetRefs: (Group | null)[] = []
const moonRefs: (Mesh | null)[] = []
const planetTrails = PLANET_COLORS.map(solarTrail)
const sunTrail = solarTrail(new Color('#ffbe55'))
const solarTrails = [sunTrail, ...planetTrails]
const solarInverse = solarBasis.clone().transpose()
const drift = new Vector3()

// ---- Sgr A*: a spinning black hole with a gas disk, bending the light behind it ----
const hole = createHoleUniforms()
hole.uDisk.value = 1
hole.uSky.value = 0 // seen from outside the Galaxy there is no starry sky behind it, only the disk's own stars

onUnmounted(() => {
  starTexture.dispose()
  ;[diskGeometry, bgGeometry, trailGeometry, ...solarTrails].forEach((g) => g.dispose())
})

// ---- Every frame ----
const worldRef = shallowRef<Group>()
const bgRef = shallowRef<Points>()
const sunRef = shallowRef<Group>()
let bgAngle = 0
const viewportRef = shallowRef<HTMLElement>()
const labelRefs: (HTMLElement | null)[] = []
const planetLabelRefs: (HTMLElement | null)[] = []
const LABELS = [
  { text: 'ดวงอาทิตย์', at: () => sunPos },
  { text: 'Sgr A*', at: () => CENTRE },
]
const CENTRE = new Vector3()
const sunPos = new Vector3()
let follow = 0
const tmp2 = new Vector3()
// the camera glides only after a view change, so the user's own zoom is kept
let dolly = false

const place = (t: number, out: Vector3) => {
  const s = sunAt(t)
  const th = SUN_START + s.theta
  return out.set(s.rKpc * Math.cos(th), s.zPc / 1000, s.rKpc * Math.sin(th))
}

const snapshot = ref({ t: 0, zPc: 20.8, vz: 7.25, orbits: 0 })
let sinceSnapshot = 1

const onLoop = ({ delta, camera }: TresContextWithClock) => {
  if (playing.value) {
    tMyr += Math.min(delta, 0.25) * speed.value * MYR_PER_SECOND
    // the planets keep the solar-system page's clock (Earth round in 4 s at 1×), not the Galaxy's
    advance(sys, delta, speed.value)
    moonClock += Math.min(delta, 0.25) * Math.min(speed.value, 1)
    if (!reducedMotion) {
      bgAngle += Math.min(delta, 0.1) * (0.018 + 0.006 * Math.min(speed.value, 5))
      if (bgRef.value) {
        bgRef.value.rotation.y = bgAngle
        bgRef.value.rotation.x = Math.sin(bgAngle * 0.5) * 0.08
      }
    }
  }
  diskUniforms.uTime.value = tMyr
  place(tMyr, sunPos)
  sunRef.value?.position.copy(sunPos)

  // the path behind the Sun (full orbit)
  const arr = trailGeometry.attributes.position.array as Float32Array
  for (let k = 0; k < TRAIL_POINTS; k++) {
    place(tMyr - (TRAIL_MYR * k) / (TRAIL_POINTS - 1), tmp)
    arr.set([tmp.x, tmp.y, tmp.z], k * 3)
  }
  trailGeometry.attributes.position.needsUpdate = true

  // The solar system grows into view as the camera closes in on the Sun.
  const solar = solarRef.value
  if (solar) {
    solar.visible = follow > 0.02
    solar.position.copy(sunPos)
    solar.quaternion.setFromRotationMatrix(solarBasis)
    solar.scale.setScalar(SOLAR_KPC_PER_UNIT * follow)
    PLANETS.forEach((_, i) => {
      const b = sys.planets[i]
      const obj = planetRefs[i]
      if (!obj) return
      obj.position.copy(toScene(b.x, b.y, b.z, tmp))
    })
    MOONS.forEach((m, i) => {
      const obj = moonRefs[i]
      if (!obj) return
      const pi = MOON_PLANET[i]
      const pObj = planetRefs[pi]
      if (!pObj) return
      const th = (2 * Math.PI * moonClock) / moonDisplayPeriod(m.periodDays)
      const d = moonDistance(m, PLANETS[pi]) * PLANET_BOOST
      tmp.set(Math.cos(th) * d, 0, Math.sin(th) * d).applyAxisAngle(AXIS_X, (m.incl * Math.PI) / 180)
      obj.position.copy(pObj.position).add(tmp)
    })

    // Curve the trails right along the Sun's galactic orbit (matching the drawn solar-system scale)
    // so they hug the yellow galactic curve instead of shooting out as a tangent straight line.
    const kpcPerYr = (V0_KMS / KMS_PER_AU_YR) * DIST_SCALE * SOLAR_KPC_PER_UNIT
    const myrPerYr = kpcPerYr * (ORBIT_MYR / (2 * Math.PI * R0_KPC))
    const invScale = 1 / SOLAR_KPC_PER_UNIT
    const sunArr = sunTrail.attributes.position.array as Float32Array
    const planetArrs = planetTrails.map((g) => g.attributes.position.array as Float32Array)
    for (let k = 0; k < TRAIL_K; k++) {
      const dt = (-TRAIL_YEARS * k) / (TRAIL_K - 1)
      place(tMyr + dt * myrPerYr, tmp2)
      drift.copy(tmp2).sub(sunPos).multiplyScalar(invScale).applyMatrix4(solarInverse)
      sunArr.set([drift.x, drift.y, drift.z], k * 3)
      PLANETS.forEach((_, i) => {
        const [x, y, z] = keplerShift(sys.planets[i], sys.M, dt)
        toScene(x, y, z, tmp).add(drift)
        planetArrs[i].set([tmp.x, tmp.y, tmp.z], k * 3)
      })
    }
    solarTrails.forEach((g) => (g.attributes.position.needsUpdate = true))
  }

  // Follow the Sun: slide the whole galaxy so the Sun sits where the camera looks.
  const cam = camera.activeCamera.value
  const want = camView.value === 'sun' ? 1 : 0
  const ease = 1 - Math.exp(-3 * Math.min(delta, 0.1))
  follow += (want - follow) * ease
  worldRef.value?.position.copy(sunPos).multiplyScalar(-follow)
  const wantDist = camView.value === 'sun' ? FOLLOW_DISTANCE : GALAXY_DISTANCE
  const len = cam.position.length()
  // In the galaxy view keep the Sun legible as a marker; in the follow view size it to fit inside Mercury's orbit.
  const camDist = tmp.copy(sunPos).addScaledVector(sunPos, -follow).distanceTo(cam.position)
  const sunRadius = 0.009 * camDist * (1 - follow) + 0.65 * SOLAR_KPC_PER_UNIT * follow
  sunRef.value?.scale.setScalar(sunRadius)
  if (Math.abs(wantDist - len) > 0.01 * wantDist && dolly) cam.position.setLength(len + (wantDist - len) * ease)
  else dolly = false

  // Keep Sgr A* visible at the Galactic Centre in both the whole-galaxy and follow-Sun views.
  hole.uHolePos.value.copy(sunPos).multiplyScalar(-follow)
  updateHole(hole, RS_DRAW, cam.position)
  if (playing.value && !reducedMotion) {
    hole.uTime.value += Math.min(delta, 0.1) * (2.4 + 0.8 * Math.min(speed.value, 5))
  }

  const vp = viewportRef.value
  if (vp) {
    const w = vp.clientWidth
    const h = vp.clientHeight
    LABELS.forEach((l, i) => {
      const el = labelRefs[i]
      if (!el) return
      tmp2.copy(l.at()).addScaledVector(sunPos, -follow).project(cam)
      const on = tmp2.z < 1 && Math.abs(tmp2.x) < 1.1 && Math.abs(tmp2.y) < 1.1
      el.style.opacity = on ? '1' : '0'
      el.style.transform = `translate(${((tmp2.x + 1) / 2) * w}px, ${((1 - tmp2.y) / 2) * h}px)`
    })
    const showPlanets = follow > 0.35 ? Math.min(1, (follow - 0.35) / 0.4) : 0
    PLANETS.forEach((_, i) => {
      const el = planetLabelRefs[i]
      const obj = planetRefs[i]
      if (!el || !obj) return
      if (showPlanets <= 0) {
        el.style.opacity = '0'
        return
      }
      tmp2
        .copy(obj.position)
        .multiplyScalar(SOLAR_KPC_PER_UNIT * follow)
        .applyMatrix4(solarBasis)
        .addScaledVector(sunPos, 1 - follow)
        .project(cam)
      const on = tmp2.z < 1 && Math.abs(tmp2.x) < 1.1 && Math.abs(tmp2.y) < 1.1
      el.style.opacity = on ? String(showPlanets) : '0'
      el.style.transform = `translate(${((tmp2.x + 1) / 2) * w}px, ${((1 - tmp2.y) / 2) * h}px)`
    })
  }

  sinceSnapshot += delta
  if (sinceSnapshot > 0.25) {
    sinceSnapshot = 0
    const s = sunAt(tMyr)
    snapshot.value = { t: tMyr, zPc: s.zPc, vz: s.vz, orbits: s.orbits }
  }
}
const setCam = (v: 'galaxy' | 'sun') => {
  camView.value = v
  dolly = true
}

const nf = (n: number, digits = 3) => n.toLocaleString('th-TH', { maximumSignificantDigits: digits })
const label = computed(
  () => `ทางช้างเผือก ดวงอาทิตย์อยู่ห่างใจกลาง ${nf(R0_KPC)} กิโลพาร์เซก สูงจากระนาบกาแล็กซี ${nf(snapshot.value.zPc, 2)} พาร์เซก`,
)
const lyFromKpc = (kpc: number) => kpc * 1000 * LY_PER_PC
</script>

<template>
  <section class="star-scene galaxy-scene">
    <div ref="viewportRef" class="viewport" role="img" :aria-label="label">
      <TresCanvas v-if="hasWebGL" clear-color="#02030a" :dpr="[1, 2]" @loop="onLoop">
        <TresPerspectiveCamera :position="[0, 18, 28]" :near="0.001" :far="600" />
        <OrbitControls :enable-pan="false" :min-distance="0.02" :max-distance="120" enable-damping />
        <TresAmbientLight :intensity="0.45" />
        <TresGroup ref="worldRef">
          <!-- Distant background stars and spiral galaxies inside worldRef with depth so Sgr A* bends their light -->
          <TresPoints ref="bgRef" :geometry="bgGeometry" :frustum-culled="false">
            <TresPointsMaterial
              :size="0.55"
              :size-attenuation="true"
              :map="starTexture"
              :alpha-test="0.3"
              vertex-colors
              transparent
              :opacity="0.82"
              :blending="AdditiveBlending"
            />
          </TresPoints>
          <TresPoints :geometry="diskGeometry" :frustum-culled="false">
            <TresShaderMaterial
              :vertex-shader="diskVertex"
              :fragment-shader="diskFragment"
              :uniforms="diskUniforms"
              :blending="AdditiveBlending"
              transparent
            />
          </TresPoints>

          <!-- Sgr A*'s horizon, black and writing depth so nothing behind it shows through; the lens
               pass draws its shadow, disk and bent light -->
          <TresMesh>
            <TresSphereGeometry :args="[HORIZON_DRAW, 32, 16]" />
            <TresMeshBasicMaterial color="#000000" />
          </TresMesh>

          <!-- Full galactic orbit of the Sun: its first-frame bounds would cull it -->
          <TresLine :geometry="trailGeometry" :frustum-culled="false">
            <TresLineBasicMaterial vertex-colors :opacity="0.85" transparent />
          </TresLine>

          <TresGroup ref="sunRef">
            <TresMesh>
              <TresSphereGeometry :args="[1, 24, 24]" />
              <TresMeshBasicMaterial color="#ffd98a" />
            </TresMesh>
            <TresMesh :scale="1.75">
              <TresSphereGeometry :args="[1, 20, 16]" />
              <TresMeshBasicMaterial color="#ff9e3d" :opacity="0.32" transparent :blending="AdditiveBlending" :depth-write="false" />
            </TresMesh>
            <TresMesh :scale="2.8">
              <TresSphereGeometry :args="[1, 16, 12]" />
              <TresMeshBasicMaterial color="#ff7b29" :opacity="0.12" transparent :blending="AdditiveBlending" :depth-write="false" />
            </TresMesh>
          </TresGroup>

          <TresGroup ref="solarRef" :visible="false">
            <TresPointLight :position="[0, 0, 0]" :intensity="2.8" :decay="0" />
            <TresLine v-for="(g, i) in solarTrails" :key="i" :geometry="g" :frustum-culled="false">
              <TresLineBasicMaterial vertex-colors :blending="AdditiveBlending" :depth-write="false" transparent />
            </TresLine>
            <TresGroup v-for="(p, i) in PLANETS" :key="p.id" :ref="(el: any) => (planetRefs[i] = el)">
              <TresMesh :scale="planetSize(p.radiusKm) * PLANET_BOOST" :rotation="[0, 0, (p.tilt * Math.PI) / 180]">
                <TresSphereGeometry :args="[1, 24, 24]" />
                <TresMeshStandardMaterial :color="PLANET_COLORS[i]" :roughness="0.85" />
              </TresMesh>
              <TresMesh v-if="p.id === 'saturn'" :rotation="[-Math.PI / 2 + (p.tilt * Math.PI) / 180, 0, 0]">
                <TresRingGeometry :args="[planetSize(p.radiusKm) * PLANET_BOOST * 1.24, planetSize(p.radiusKm) * PLANET_BOOST * 2.27, 64]" />
                <TresMeshBasicMaterial color="#d8c8a0" :opacity="0.6" transparent :side="DoubleSide" />
              </TresMesh>
            </TresGroup>
            <TresMesh
              v-for="(m, i) in MOONS"
              :key="m.name"
              :ref="(el: any) => (moonRefs[i] = el)"
              :scale="Math.max(0.035, planetSize(m.radiusKm) * 0.8 * PLANET_BOOST)"
            >
              <TresSphereGeometry :args="[1, 12, 12]" />
              <TresMeshStandardMaterial color="#c9c4bd" :roughness="0.95" />
            </TresMesh>
          </TresGroup>
        </TresGroup>
        <EffectComposerPmndrs>
          <BlackHoleLensPmndrs :hole="hole" />
          <BloomPmndrs mipmap-blur :intensity="0.55" :luminance-threshold="0.65" :luminance-smoothing="0.3" />
        </EffectComposerPmndrs>
      </TresCanvas>
      <p v-else class="fallback">เบราว์เซอร์นี้ไม่รองรับ WebGL จึงแสดงภาพ 3D ไม่ได้ ตัวเลขด้านข้างยังใช้งานได้</p>
      <div class="planet-labels" aria-hidden="true">
        <span v-for="(l, i) in LABELS" :key="l.text" :ref="(el: any) => (labelRefs[i] = el)">{{ l.text }}</span>
        <span v-for="(p, i) in PLANETS" :key="p.id" :ref="(el: any) => (planetLabelRefs[i] = el)">{{ p.name }}</span>
      </div>
    </div>

    <div class="hud">
      <p class="hud-star"><strong>ดวงอาทิตย์</strong>ห่างใจกลาง {{ nf(R0_KPC) }} kpc ({{ nf(lyFromKpc(R0_KPC)) }} ปีแสง) · {{ V0_KMS }} กม./วิ</p>
      <p class="hud-star">
        สูงจากระนาบกาแล็กซี {{ snapshot.zPc >= 0 ? '+' : '' }}{{ nf(snapshot.zPc, 2) }} พาร์เซก ({{ nf(snapshot.zPc * LY_PER_PC, 2) }} ปีแสง) ·
        {{ snapshot.vz >= 0 ? 'กำลังขึ้น' : 'กำลังลง' }} {{ nf(Math.abs(snapshot.vz), 2) }} กม./วิ
      </p>
      <p class="hud-star"><strong>Sgr A*</strong>{{ nf(SGR_A_MASS / 1e6, 2) }} ล้าน M☉ · ขอบฟ้าราว {{ nf(SGR_A_RS_KM / 1e6, 2) }} ล้าน กม.</p>
    </div>

    <div class="panel">
      <div class="block">
        <h1>ทางช้างเผือก</h1>
        <p class="desc">
          ดวงอาทิตย์พาดาวเคราะห์ทั้งหมดวิ่งรอบใจกลางกาแล็กซีด้วยความเร็วราว {{ V0_KMS }} กม./วินาที ครบรอบราว {{ nf(ORBIT_MYR, 2) }} ล้านปี
          และขยับขึ้นลงผ่านแผ่นกาแล็กซีครบรอบทุกราว {{ nf(Z_PERIOD_MYR, 2) }} ล้านปี สูงสุดราว {{ nf(Z_AMP_PC, 2) }} พาร์เซก
          แรงที่ดึงดวงอาทิตย์ไว้มาจากมวลของดาวทั้งกาแล็กซีและสสารมืด หลุมดำใจกลางแทบไม่มีผลที่ระยะนี้
        </p>
        <p class="clock">ผ่านไป <strong>{{ nf(snapshot.t) }}</strong> ล้านปี · ครบ <strong>{{ nf(snapshot.orbits, 2) }}</strong> รอบ (ตลอดอายุ 4,600 ล้านปี ดวงอาทิตย์วนมาแล้วราว 20 รอบ)</p>
      </div>

      <div class="block controls">
        <button type="button" class="primary" @click="playing = !playing">
          <span aria-hidden="true">{{ playing ? '❚❚' : '▶' }}</span> {{ playing ? 'หยุด' : 'เล่น' }}
        </button>
        <div class="speeds" role="group" aria-label="ความเร็วเวลา">
          <button v-for="s in SPEEDS" :key="s" type="button" :aria-pressed="speed === s" @click="speed = s">{{ s }}×</button>
        </div>
      </div>

      <div class="block settings">
        <div class="field">
          <span id="gx-cam" class="field-label">มุมกล้อง</span>
          <div class="seg" role="group" aria-labelledby="gx-cam">
            <button type="button" :aria-pressed="camView === 'galaxy'" @click="setCam('galaxy')">ทั้งกาแล็กซี</button>
            <button type="button" :aria-pressed="camView === 'sun'" @click="setCam('sun')">ตามดวงอาทิตย์</button>
          </div>
        </div>
      </div>

      <div class="block">
        <p class="note">
          มุม "ตามดวงอาทิตย์" วาดระบบสุริยะ ขยายใหญ่กว่าจริงราว {{ nf(SOLAR_ZOOM / 1e6, 2) }} ล้านเท่า
          (วงโคจรดาวเนปจูนจริงกว้างเพียงราว 0.0003 พาร์เซก) และขยายตัวดาวเคราะห์กับดวงจันทร์ให้เห็นรูปร่างชัดเจน
          เส้นของดาวเคราะห์คือทางที่ผ่านมา {{ TRAIL_YEARS }} ปี ขณะวิ่งโค้งไปตามแนววงโคจรของดวงอาทิตย์ (เส้นสีทอง) ด้วยความเร็วจริงราว 48 AU ต่อปี
          ดาวเคราะห์จึงไม่ได้วนเป็นวงกลม แต่ส่ายเป็นคลื่นไปตามทาง
          ระยะจากดวงอาทิตย์วาดแบบรากที่สองเหมือนหน้าระบบสุริยะ ระยะที่วิ่งไปข้างหน้าวาดตามสเกลของโลก
          ระนาบวงโคจรเอียงกับแผ่นกาแล็กซีราว 60° (ไม่ได้ลากเป็นหางตามหลังตรง ๆ) และชี้ทิศเดิมในอวกาศตลอดเส้นทาง
          ดาวเคราะห์ใช้นาฬิกาของหน้าระบบสุริยะ (โลกครบรอบใน 4 วินาทีที่ 1×) ไม่ใช่เวลาของกาแล็กซี ·
          เส้นสีเหลืองใหญ่คือทางเดินของดวงอาทิตย์รอบกาแล็กซีครบ 1 รอบที่ผ่านมา ·
          แขนกังหันและคานเป็นรูปแบบความหนาแน่นที่หมุนช้ากว่าหรือเร็วกว่าดาวแต่ละดวง ภาพไม่ได้วาดดาวแต่ละดวงเคลื่อนที่
        </p>
        <p class="note">
          Sgr A*: หลุมดำมวลยิ่งยวดใจกลางกาแล็กซี วาดใหญ่กว่าจริงราว {{ nf(HOLE_ZOOM / 1e6, 2) }} ล้านเท่า เพื่อให้เห็นเงามืด จานแก๊ส และการดัดแสง
          จริง ๆ แก๊สรอบ Sgr A* บางเบาและร้อนมาก จึงมืดกว่าหลุมดำที่กลืนแก๊สมากหลายพันล้านเท่า ภาพของ EHT (2022) เห็นเป็นวงแสงจาง ๆ
          ภาพนี้วาดเป็นจานแบนให้เห็นการหมุนและการดัดแสง สมมติหลุมดำหมุนที่ a = 0.7 (ค่าจริงและทิศของแกนหมุนยังไม่แน่นอน)
        </p>
      </div>

      <p class="block footnote">
        ระยะใจกลาง: GRAVITY Collaboration 2019 · ความเร็ววงโคจร: Eilers et al. 2019 (ประมาณเป็นวงกลม จริงรีเล็กน้อย) ·
        การขึ้นลง: ตำแหน่ง Bennett &amp; Bovy 2019 ความเร็ว Schönrich et al. 2010 ความหนาแน่นแผ่น McKee et al. 2015 ·
        Sgr A*: GRAVITY Collaboration 2022 ·
        แผ่นดาว: Bland-Hawthorn &amp; Gerhard 2016 (แผ่นบาง ~300 พาร์เซก) · ความบิดงอขอบแผ่นดาว (warp นอกระยะ ~8 kpc): Skowron et al. 2019, Chen et al. 2019 ·
        แขนกังหัน: มุม ~12° ตาม Reid et al. 2019 ตำแหน่งแขนวาดโดยประมาณ ·
        ความเร็วหมุนของแขน: Dias et al. 2019 ·
        ภาพไม่ตามสเกล: ดวงอาทิตย์ ระบบสุริยะ และ Sgr A* ขยายใหญ่มาก เว้นพื้นที่ใจกลางให้เห็นหลุมดำ Sgr A* ชัดเจน และเพิ่มดาวกับกาแล็กซีไกล ๆ เป็นฉากหลังอวกาศลึก เวลาเร่งราว 10 ล้านปีต่อวินาทีที่ 1×
      </p>
    </div>
  </section>
</template>
