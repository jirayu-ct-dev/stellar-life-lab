<script setup lang="ts">
import { computed, onUnmounted, ref, shallowRef, watch } from 'vue'
import { AdditiveBlending, BackSide, BufferGeometry, Color, DoubleSide, Float32BufferAttribute, Vector3 } from 'three'
import type { Group, Mesh } from 'three'
import { TresCanvas } from '@tresjs/core'
import type { TresContextWithClock } from '@tresjs/core'
import { OrbitControls } from '@tresjs/cientos'
import { EffectComposerPmndrs, BloomPmndrs } from '@tresjs/post-processing'
import { describeStar, displaySize, blackbodyHex, MIN_MASS, MAX_MASS } from '../models/star.js'
import {
  createLife, advance, skipPhase, lifeView, endingKind, remnantKind, nebulaVariant, DURATION, STEP, SPEEDS, PHASES,
  NEBULA_COLORS, NEBULA_INFRARED_COLORS, NEUTRON_STAR_RADIUS, WHITE_DWARF_RADIUS, GIANT_TEMP, WD_TEMP, PULSAR_DISPLAY_REV_PER_S, PULSAR_DISPLAY_TILT_DEG, CRAB_REV_PER_S, SCHWARZSCHILD_KM_PER_MSUN, BH_VISUAL_MASS,
} from '../models/life.js'
import {
  starVertex, starFragment, haloFragment, shellVertex, shellFragment, cloudFragment, beamVertex, beamFragment, fieldVertex, fieldFragment, skyVertex, skyFragment,
} from './starShader'

const SLIDER_STEPS = 1000
const massToSlider = (m: number) => Math.round((SLIDER_STEPS * Math.log(m / MIN_MASS)) / Math.log(MAX_MASS / MIN_MASS))
const sliderToMass = (v: number) => MIN_MASS * (MAX_MASS / MIN_MASS) ** (v / SLIDER_STEPS)

const slider = ref(massToSlider(1))
// Exact mass from a preset button; dragging the slider clears it (the slider's log steps
// can't land on round numbers like 1.00).
const presetMass = ref<number | null>(1)
const star = computed(() => describeStar(presetMass.value ?? sliderToMass(slider.value)))

const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches
const hasWebGL = !!document.createElement('canvas').getContext('webgl2')

// Life state is plain (not reactive): it changes every frame. `phase` mirrors it for the DOM.
// Black-hole path only: explode as a supernova, or collapse quietly (failed supernova).
const quietCollapse = ref(false)
let life = createLife(star.value.mass, quietCollapse.value)
const phase = ref(life.phase)
const playing = ref(false)
const speed = ref(1)

const restart = () => {
  life = createLife(star.value.mass, quietCollapse.value)
  phase.value = life.phase
}
watch(() => star.value.mass, restart)
watch(quietCollapse, (q) => {
  life.quiet = q
})
const isBlackHole = computed(() => remnantKind(star.value.mass) === 'black-hole')
const ending = computed(() => endingKind(star.value.mass, quietCollapse.value))

// One-click examples, one per ending. Picks the mass, restarts and plays the whole life.
const PRESETS = [
  { label: 'ดวงอาทิตย์', mass: 1 },
  { label: 'ดาวนิวตรอน', mass: 12 },
  { label: 'หลุมดำ', mass: 30 },
] as const
const choosePreset = (mass: number) => {
  presetMass.value = mass
  slider.value = massToSlider(mass)
  restart()
  if (!reducedMotion) playing.value = true
}

const togglePlay = () => {
  playing.value = !playing.value
}
const nextPhase = () => {
  skipPhase(life)
  // Reduced motion: each step shows the finished still of that phase instead of animating.
  if (reducedMotion && life.phase !== 'remnant') life.t = DURATION[life.phase] - STEP
  phase.value = life.phase
}
const reset = () => {
  playing.value = false
  restart()
}

const bodyUniforms = {
  uTime: { value: 0 },
  uColor: { value: new Color() },
  uGlow: { value: 1 },
  uCellScale: { value: 4 },
}
const shellUniforms = {
  uTime: { value: 0 },
  uOpacity: { value: 0 },
  uHeat: { value: 0 },
  uShape: { value: 0 },
  uRough: { value: 0.06 },
  uSeed: { value: 0 },
  uStretch: { value: 1 },
  uBarrel: { value: 0 },
  uLobeA: { value: new Vector3(1, 0, 0) },
  uLobeB: { value: new Vector3(0, 0, 1) },
  uLobeAmp: { value: 0 },
  uBend: { value: 0 },
  uWisp: { value: 0 },
  uInner: { value: new Color().setRGB(...NEBULA_COLORS.inner) },
  uOuter: { value: new Color().setRGB(...NEBULA_COLORS.outer) },
}
// Planetary nebula only: a smaller, rounder inner bubble of hot gas (He II / [O III]),
// drawn as soft cloud so it fills the centre without an outline.
const innerShellUniforms = {
  uTime: shellUniforms.uTime,
  uOpacity: { value: 0 },
  uHeat: { value: 0 },
  uShape: { value: 0.35 },
  uRough: { value: 0.06 },
  uSeed: { value: 5 },
  uStretch: { value: 1 },
  uBarrel: { value: 0 },
  uWisp: { value: 0 },
  uLayer: { value: 0.5 },
  uColor: { value: new Color() },
  uInner: { value: new Color().setRGB(...NEBULA_COLORS.core) },
  uOuter: { value: new Color().setRGB(...NEBULA_COLORS.inner) },
}
const INNER_SHELL_SCALE = 0.55
// Stacked cloud layers around the main shell: densest at the shell, thinning outward,
// so the nebula fades into space with outward streaks instead of ending at a hard frame.
const CLOUD_RADII = [0.75, 0.88, 1, 1.12, 1.26, 1.42, 1.6, 1.8]
const cloudDensity = (r: number) => (r <= 1 ? Math.exp(-(((r - 1) / 0.22) ** 2)) : Math.exp(-(r - 1) / 0.35))
const CLOUD_LAYERS = CLOUD_RADII.map((r) => ({
  r,
  weight: cloudDensity(r),
  uniforms: {
    uTime: shellUniforms.uTime,
    uOpacity: { value: 0 },
    uLayer: { value: r },
    uSeed: shellUniforms.uSeed,
    uRough: shellUniforms.uRough,
    uShape: shellUniforms.uShape,
    uStretch: shellUniforms.uStretch,
    uBarrel: shellUniforms.uBarrel,
    uLobeA: shellUniforms.uLobeA,
    uLobeB: shellUniforms.uLobeB,
    uLobeAmp: shellUniforms.uLobeAmp,
    uBend: shellUniforms.uBend,
    uColor: { value: new Color() },
  },
  base: new Color(), // planetary-nebula colour for this layer (set by the palette watch)
  supernova: new Color(), // supernova-remnant colour for this layer
}))
const cloudGroupRef = shallowRef<Group>()
const WHITE = new Color(1, 1, 1)
// Concentric outer arcs (like the rings around the Cat's Eye nebula): episodic mass loss.
const ARC_LAYERS = [1.3, 1.55, 1.85].map((r, i) => ({
  r,
  uniforms: {
    ...shellUniforms,
    uOpacity: { value: 0 },
    uHeat: { value: 0 },
    uWisp: { value: 0.6 },
    uSeed: { value: 50 + i * 13 },
  },
}))
const arcGroupRef = shallowRef<Group>()

// Visible light (emission lines) or an infrared camera's false colours.
const infrared = ref(false)
const nebulaVariantIndex = ref(0)
const nebula = computed(() => nebulaVariant(star.value.mass, nebulaVariantIndex.value))
watch(
  () => [infrared.value, nebula.value.excite] as const,
  ([ir, excite]) => {
    // Hotter cores (higher excitation) light up more He II / [O III]; cooler ones mostly Hα.
    const mix = (a: readonly number[], b: readonly number[], k: number): [number, number, number] => [
      a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k,
    ]
    const v = NEBULA_COLORS
    const c = ir
      ? NEBULA_INFRARED_COLORS
      : { core: mix(v.inner, v.core, excite), inner: mix(v.outer, v.inner, 0.3 + 0.7 * excite), outer: v.outer }
    innerShellUniforms.uInner.value.setRGB(...c.core)
    innerShellUniforms.uOuter.value.setRGB(...c.inner)
    innerShellUniforms.uColor.value.setRGB(...c.core).lerp(new Color().setRGB(...c.inner), 0.4)
    shellUniforms.uInner.value.setRGB(...c.inner)
    shellUniforms.uOuter.value.setRGB(...c.outer)
    const inner = new Color().setRGB(...c.inner)
    const outer = new Color().setRGB(...c.outer)
    for (const l of CLOUD_LAYERS) {
      const t = (l.r - CLOUD_RADII[0]) / (CLOUD_RADII[CLOUD_RADII.length - 1] - CLOUD_RADII[0])
      const k = t < 0.1 ? 0 : t > 0.4 ? 1 : (t - 0.1) / 0.3
      const dim = 1 - 0.4 * Math.max(0, (t - 0.6) / 0.4)
      l.base.copy(inner).lerp(outer, k).multiplyScalar(dim)
      // Supernova remnants (e.g. Cassiopeia A) show [O III] and Hα filaments, mostly red.
      l.supernova.setRGB(...NEBULA_COLORS.inner).lerp(new Color().setRGB(...NEBULA_COLORS.outer), 0.4 + 0.6 * k).multiplyScalar(dim)
    }
  },
  { immediate: true },
)
watch(
  nebula,
  (n) => {
    shellUniforms.uSeed.value = n.seed
    innerShellUniforms.uSeed.value = n.seed + 5
    innerShellUniforms.uShape.value = 0.35 * n.pinch
    innerShellUniforms.uStretch.value = 1 + (n.stretch - 1) * 0.6
    shellUniforms.uLobeA.value.set(...n.lobeA)
    shellUniforms.uLobeB.value.set(...n.lobeB)
  },
  { immediate: true },
)
// Orientation comes with the nebula (a ring nebula is a barrel seen down its axis).
const nebulaRotation = computed((): [number, number, number] => [nebula.value.tilt[0], 0, nebula.value.tilt[1]])
// Pulsar beams and field lines are drawn for visibility (real beams are radio/X-ray), so
// their electric blue is an artistic choice, labelled in the UI.
const beamUniforms = { uColor: { value: new Color(0.2, 0.5, 1.0) }, uOpacity: { value: 0 }, uTime: bodyUniforms.uTime }
const coreUniforms = { uColor: { value: new Color(0.75, 0.88, 1.0) }, uOpacity: beamUniforms.uOpacity, uTime: bodyUniforms.uTime }
const fieldUniforms = { uColor: { value: new Color(0.35, 0.6, 1.0) }, uOpacity: beamUniforms.uOpacity, uTime: bodyUniforms.uTime }
const BEAM_LAYERS = [
  { key: 'glow', radius: 0.16, uniforms: beamUniforms },
  { key: 'core', radius: 0.04, uniforms: coreUniforms },
]
const BEAM_DIRS = [1, -1]

// Dipole field lines r = L·sin²θ around the magnetic axis (y), from the star surface out and back.
const buildFieldLines = () => {
  const star = displaySize(NEUTRON_STAR_RADIUS)
  const positions: number[] = []
  const ts: number[] = []
  const SEG = 80
  for (const L of [0.22, 0.32, 0.45]) {
    const theta0 = Math.asin(Math.sqrt(star / L)) // where the line leaves the surface
    for (let k = 0; k < 8; k++) {
      const phi = (k / 8) * Math.PI * 2 + L * 3
      const point = (i: number) => {
        const th = theta0 + (Math.PI - 2 * theta0) * (i / SEG)
        const r = L * Math.sin(th) ** 2
        return [r * Math.sin(th) * Math.cos(phi), r * Math.cos(th), r * Math.sin(th) * Math.sin(phi)]
      }
      for (let i = 0; i < SEG; i++) {
        positions.push(...point(i), ...point(i + 1))
        ts.push(i / SEG, (i + 1) / SEG)
      }
    }
  }
  const g = new BufferGeometry()
  g.setAttribute('position', new Float32BufferAttribute(positions, 3))
  g.setAttribute('aT', new Float32BufferAttribute(ts, 1))
  return g
}
const fieldGeometry = buildFieldLines()
onUnmounted(() => fieldGeometry.dispose())
const skyUniforms = { uRs: { value: 0 } }

const BEAM_LENGTH = 2.6
const spinRef = shallowRef<Group>()
const bodyRef = shallowRef<Mesh>()
const haloRef = shallowRef<Mesh>()
const shellRef = shallowRef<Mesh>()
const innerShellRef = shallowRef<Mesh>()
const beamsRef = shallowRef<Group>()

const cameraDistance = (frame: number) => 6 * frame ** 0.6
let lastCameraTarget = cameraDistance(star.value.displayRadius)

const fps = ref(0)
let frames = 0
let since = 0

const onLoop = ({ elapsed, delta, camera }: TresContextWithClock) => {
  if (playing.value && !reducedMotion) advance(life, delta, speed.value)
  if (life.phase !== phase.value) phase.value = life.phase
  const v = lifeView(life)

  if (!reducedMotion) {
    bodyUniforms.uTime.value = elapsed
    shellUniforms.uTime.value = elapsed
  }
  bodyUniforms.uColor.value.setRGB(...v.body.color)
  bodyUniforms.uGlow.value = v.body.glow
  bodyUniforms.uCellScale.value = v.body.cellScale
  // Fade a shell the camera has ended up inside, so it doesn't fog the whole view.
  const isNebula = v.ending === 'planetary-nebula'
  const inside = Math.min(1, Math.max(0, (camera.activeCamera.value.position.length() / Math.max(v.shell.size, 1e-3) - 0.7) / 0.5))
  shellUniforms.uOpacity.value = v.shell.opacity * inside * (isNebula ? 0.15 : 0.45)
  shellUniforms.uHeat.value = v.shell.heat
  shellUniforms.uShape.value = isNebula ? nebula.value.pinch : 0
  shellUniforms.uStretch.value = isNebula ? nebula.value.stretch : 1
  shellUniforms.uBarrel.value = isNebula ? nebula.value.barrel : 0
  // Supernova remnants are lopsided: a weak extra lobe pair breaks the symmetry.
  shellUniforms.uLobeAmp.value = isNebula ? nebula.value.lobeAmp : 0.22
  shellUniforms.uBend.value = isNebula ? nebula.value.bend : 0
  for (const l of ARC_LAYERS) l.uniforms.uOpacity.value = isNebula ? v.shell.opacity * nebula.value.arcs * 0.5 * inside : 0
  const ring = nebula.value.barrel
  shellUniforms.uRough.value = isNebula ? 0.1 * (1 - 0.5 * ring) : 0.16
  shellUniforms.uWisp.value = isNebula ? 0 : 0.5
  // Ring nebulae look hollow: the inner bubble is smaller and fainter so the hole shows.
  innerShellUniforms.uOpacity.value = isNebula ? v.shell.opacity * 2.5 * (1 - 0.65 * ring) : 0
  // Gas clouds: planetary nebula, or the ragged filaments of a supernova remnant.
  const isSupernova = v.ending === 'supernova'
  for (const l of CLOUD_LAYERS) {
    l.uniforms.uOpacity.value = isNebula || isSupernova ? v.shell.opacity * l.weight * (isNebula ? 1.5 : 1.2) * inside : 0
    l.uniforms.uColor.value.copy(isSupernova ? l.supernova : l.base).lerp(WHITE, v.shell.heat)
  }
  beamUniforms.uOpacity.value = v.beams
  skyUniforms.uRs.value = v.rs

  bodyRef.value?.scale.setScalar(v.body.size)
  haloRef.value?.scale.setScalar(v.body.size * 1.8)
  if (shellRef.value) {
    shellRef.value.visible = v.shell.opacity > 0.001
    shellRef.value.scale.setScalar(Math.max(v.shell.size, 1e-3))
  }
  if (arcGroupRef.value) {
    arcGroupRef.value.visible = isNebula && nebula.value.arcs > 0 && v.shell.opacity > 0.001
    arcGroupRef.value.scale.setScalar(Math.max(v.shell.size, 1e-3))
  }
  if (cloudGroupRef.value) {
    cloudGroupRef.value.visible = (isNebula || v.ending === 'supernova') && v.shell.opacity > 0.001
    cloudGroupRef.value.scale.setScalar(Math.max(v.shell.size, 1e-3))
  }
  if (innerShellRef.value) {
    innerShellRef.value.visible = innerShellUniforms.uOpacity.value > 0.001
    innerShellRef.value.scale.setScalar(Math.max(v.shell.size * INNER_SHELL_SCALE * (1 - 0.25 * nebula.value.barrel), 1e-3))
  }
  if (beamsRef.value) beamsRef.value.visible = v.beams > 0.001
  if (spinRef.value) spinRef.value.rotation.y = v.spinAngle

  // Follow the star's size change while keeping whatever zoom the user chose.
  const target = cameraDistance(v.frame)
  camera.activeCamera.value.position.multiplyScalar(target / lastCameraTarget)
  lastCameraTarget = target

  frames++
  since += delta
  if (since >= 1) {
    fps.value = Math.round(frames / since)
    frames = 0
    since = 0
  }
}

const nf = (n: number, digits = 2) => n.toLocaleString('th-TH', { maximumSignificantDigits: digits })
const formatYears = (y: number) =>
  y >= 1e9 ? `${nf(y / 1e9, 3)} พันล้านปี` : y >= 1e6 ? `${nf(y / 1e6, 3)} ล้านปี` : `${nf(y, 3)} ปี`

const REMNANT_TH = { 'white-dwarf': 'ดาวแคระขาว', 'neutron-star': 'ดาวนิวตรอน (พัลซาร์)', 'black-hole': 'หลุมดำ' } as const

const phaseNames = computed(() => {
  const m = star.value.mass
  return {
    main: 'ลำดับหลัก',
    giant: m < 8 ? 'ยักษ์แดง' : 'มหายักษ์แดง',
    ending: ending.value === 'supernova' ? 'ซูเปอร์โนวา' : ending.value === 'failed-supernova' ? 'ยุบตัวเงียบ' : 'เนบิวลาดาวเคราะห์',
    remnant: REMNANT_TH[remnantKind(m)],
  }
})

const description = computed(() => {
  const m = star.value.mass
  const remnant = remnantKind(m)
  switch (phase.value) {
    case 'main':
      return 'หลอมไฮโดรเจนเป็นฮีเลียมในแกน แรงดันจากพลังงานฟิวชันสมดุลกับแรงโน้มถ่วง'
    case 'giant':
      return 'ไฮโดรเจนในแกนหมด แกนหดตัวและร้อนขึ้น เปลือกนอกพองออกและเย็นลงจึงเป็นสีแดง'
    case 'ending':
      if (ending.value === 'failed-supernova')
        return 'แกนเหล็กยุบตัว แต่แรงระเบิดไม่พอดันเปลือกนอกออกไป ดาวทั้งดวงจึงยุบลงเป็นหลุมดำ สว่างขึ้นเล็กน้อยช่วงสั้น ๆ แล้วหายไปจากท้องฟ้า'
      return ending.value === 'supernova'
        ? 'แกนเหล็กหลอมต่อเพื่อให้พลังงานไม่ได้อีก จึงยุบตัวในเสี้ยววินาที แล้วเปลือกนอกระเบิดออก สว่างได้ชั่วคราวพอ ๆ กับทั้งดาราจักร'
        : 'เปลือกนอกหลุดลอยออกไป แก๊สเรืองแสงจากรังสีของแกนร้อนที่เหลืออยู่'
    default:
      return remnant === 'white-dwarf'
        ? 'แกนคาร์บอน–ออกซิเจนที่เหลือ ขนาดราวโลก ค่อย ๆ เย็นลง มวลไม่เกินขีดจำกัดจันทรเศขร (~1.4 M☉)'
        : remnant === 'neutron-star'
          ? 'แกนยุบจนอิเล็กตรอนกับโปรตอนรวมกันเป็นนิวตรอน รัศมีราว 12 กม. หมุนเร็วมาก และปล่อยลำรังสีออกตามแกนแม่เหล็ก'
          : `แกนยุบต่อจนแม้แสงก็หนีไม่ได้ เห็นเพียงเงามืดและแสงดาวเบื้องหลังที่ถูกดัด รัศมีชวาร์ซชิลด์ = ${SCHWARZSCHILD_KM_PER_MSUN} กม. × มวล (M☉)`
  }
})

const phaseNote = computed(() => {
  const remnant = remnantKind(star.value.mass)
  if (phase.value === 'main') return ''
  if (phase.value === 'giant') return 'ขนาดและสีช่วงนี้แสดงเชิงคุณภาพ ยังไม่ได้ใช้ตารางวิวัฒนาการดาว'
  if (phase.value === 'ending' && ending.value === 'failed-supernova')
    return 'เป็นอีกความเป็นไปได้ที่ยังศึกษากันอยู่ ดาวบางดวงหายไปโดยไม่ระเบิด (ผู้สมัคร: N6946-BH1) ยังไม่รู้ว่าดาวแบบไหนจะระเบิดหรือยุบเงียบ'
  if (phase.value === 'ending') return 'ช่วงนี้เล่นที่ 1× เสมอ และค่อย ๆ สว่างขึ้น เพื่อความปลอดภัยของผู้ที่ไวต่อแสง'
  if (remnant === 'neutron-star')
    return `ภาพหมุนช้ากว่าจริงราว ${CRAB_REV_PER_S / PULSAR_DISPLAY_REV_PER_S} เท่า (พัลซาร์ปูหมุน ~${CRAB_REV_PER_S} รอบ/วินาที) แกนแม่เหล็กเอียงจากแกนหมุน ~${PULSAR_DISPLAY_TILT_DEG}° ลำรังสีจึงกวาดเป็นกรวยเหมือนไฟประภาคาร ลำรังสีจริงเป็นคลื่นวิทยุและรังสีเอกซ์ที่ตามองไม่เห็น สีฟ้าของลำรังสีและเส้นสนามแม่เหล็กวาดเพื่อให้เห็นทิศทาง`
  if (remnant === 'black-hole')
    return `ภาพสมมติหลุมดำมวล ~${BH_VISUAL_MASS} M☉ (มวลซากจริงไม่แน่นอน) เลนส์ความโน้มถ่วงคำนวณแบบประมาณ หลุมดำเดี่ยวไม่มีจานแก๊สให้เห็น`
  return ''
})

// Numbers only where they are known: main sequence from the model, remnants from
// well-established values; the giant and ending phases are described in words.
const NEBULA_SHAPE_TH = {
  round: 'เกือบกลม พบบ่อยในดาวมวลน้อย',
  elliptical: 'วงรี พบบ่อยในดาวมวลปานกลาง',
  ring: 'วงแหวน: จริง ๆ เป็นทรงถังเปิดปลายที่เรามองจากด้านปลาย (เช่น เนบิวลาวงแหวน M57) หมุนกล้องดูด้านข้างได้',
  bipolar: 'สองขั้วแบบผีเสื้อ มักมาจากดาวมวลมากกว่า (แนวโน้มทางสถิติ ดาวคู่ก็มีผล)',
  multipolar: 'หลายขั้ว: มีพูหลายคู่ชี้ต่างทิศ เชื่อว่าเกิดจากเจ็ตที่เปลี่ยนทิศหรือดาวคู่',
  'point-symmetric': 'สมมาตรแบบจุด (รูปตัว S): พูบนกับล่างโค้งไปคนละทาง เกิดจากเจ็ตที่ส่ายเปลี่ยนทิศ',
  nested: "มีวงซ้อนรอบนอก: ดาวพ่นมวลออกเป็นระลอก ๆ (เช่น วงรอบเนบิวลาตาแมว)",
} as const
type Fact = { term: string; value: string; swatch?: string }
const SUN_RADIUS_KM = 695700
const facts = computed<Fact[]>(() => {
  const s = star.value
  const massive = s.mass >= 8
  const remnant = remnantKind(s.mass)
  switch (phase.value) {
    case 'main':
      return [
        { term: 'ความสว่าง', value: `${nf(s.luminance, 3)} L☉` },
        { term: 'รัศมี', value: `${nf(s.radius, 3)} R☉` },
        { term: 'อุณหภูมิผิว', value: `${nf(s.temperature, 3)} K`, swatch: s.colorHex },
        { term: 'อายุบนลำดับหลัก', value: formatYears(s.lifetimeYears) },
      ]
    case 'giant':
      return [
        { term: 'ความสว่าง', value: massive ? 'สูงมาก ระดับหมื่นถึงแสนเท่าดวงอาทิตย์' : 'เพิ่มขึ้นเป็นหลายร้อยถึงหลายพันเท่าดวงอาทิตย์' },
        { term: 'รัศมี', value: massive ? 'พองเป็นหลายร้อยถึงราวพันเท่าดวงอาทิตย์' : 'พองเป็นหลายสิบถึงหลายร้อยเท่าดวงอาทิตย์' },
        { term: 'อุณหภูมิผิว', value: 'เย็นลงเหลือราว 3,000–4,000 K', swatch: blackbodyHex(GIANT_TEMP) },
        { term: 'ระยะเวลาช่วงนี้', value: 'สั้นกว่าลำดับหลักมาก ราวหนึ่งในสิบหรือน้อยกว่า' },
      ]
    case 'ending':
      if (ending.value === 'failed-supernova')
        return [
          { term: 'ความสว่าง', value: 'สว่างขึ้นเล็กน้อยช่วงสั้น ๆ แล้วหายไป' },
          { term: 'ซากรอบ ๆ', value: 'แทบไม่มีเปลือกแก๊ส เพราะไม่ได้ระเบิด' },
          { term: 'ตัวอย่าง', value: 'N6946-BH1 (ผู้สมัคร ยังถกเถียงกันอยู่)' },
        ]
      return massive
        ? [
            { term: 'ความสว่างสูงสุด', value: 'ราวพันล้านเท่าดวงอาทิตย์' },
            { term: 'สว่างอยู่นาน', value: 'หลายสัปดาห์ถึงหลายเดือน' },
            { term: 'ความเร็วของเศษดาว', value: 'หลายพันถึงหมื่นกว่า กม./วินาที' },
          ]
        : [
            { term: 'ขนาดเนบิวลา', value: 'กว้างราว 1 ปีแสง' },
            { term: 'เรืองแสงอยู่นาน', value: 'ราวหมื่นปี แล้วจางหายไปในอวกาศ' },
            { term: 'สีของแก๊ส', value: 'ฟ้าจากฮีเลียม เขียวอมฟ้าจากออกซิเจน แดงจากไฮโดรเจน' },
            { term: 'รูปร่าง', value: NEBULA_SHAPE_TH[nebula.value.kind] },
            { term: 'ความร้อนของแกน', value: nebula.value.excite > 0.6 ? 'สูง: ฟ้าเขียวจากฮีเลียมและออกซิเจนเด่น' : nebula.value.excite > 0.35 ? 'ปานกลาง' : 'ต่ำ: สีแดงจากไฮโดรเจนเด่น' },
          ]
    default:
      if (remnant === 'white-dwarf')
        return [
          { term: 'รัศมี', value: `≈ ${nf(WHITE_DWARF_RADIUS * SUN_RADIUS_KM, 2)} กม. (ราวโลก)` },
          { term: 'มวล', value: 'ไม่เกิน ~1.4 M☉ (ขีดจำกัดจันทรเศขร)' },
          { term: 'อุณหภูมิผิว', value: 'เริ่มที่หลายหมื่น K แล้วค่อย ๆ เย็นลง', swatch: blackbodyHex(WD_TEMP) },
          { term: 'ความหนาแน่น', value: 'เนื้อดาวหนึ่งช้อนชาหนักหลายตัน' },
        ]
      if (remnant === 'neutron-star')
        return [
          { term: 'รัศมี', value: `≈ ${nf(NEUTRON_STAR_RADIUS * SUN_RADIUS_KM, 2)} กม.` },
          { term: 'มวล', value: 'ราว 1.4–2 M☉' },
          { term: 'การหมุน', value: `เกิดใหม่หมุนหลายสิบรอบ/วินาที (พัลซาร์ปู ~${CRAB_REV_PER_S})` },
          { term: 'ความหนาแน่น', value: 'เนื้อดาวหนึ่งช้อนชาหนักราวพันล้านตัน' },
        ]
      return [
        { term: 'รัศมีชวาร์ซชิลด์', value: `${SCHWARZSCHILD_KM_PER_MSUN} กม. × มวล (M☉)` },
        { term: `ที่ ${BH_VISUAL_MASS} M☉`, value: `≈ ${nf(SCHWARZSCHILD_KM_PER_MSUN * BH_VISUAL_MASS, 2)} กม.` },
        { term: 'มวล', value: 'ส่วนใหญ่ราว 5–15 M☉ ขึ้นไป (ยังไม่แน่นอน)' },
        { term: 'ความสว่าง', value: 'ตัวหลุมดำไม่ปล่อยแสง' },
      ]
  }
})

const showNebulaView = computed(
  () => endingKind(star.value.mass) === 'planetary-nebula' && (phase.value === 'ending' || phase.value === 'remnant'),
)

const label = computed(() => `${phaseNames.value[phase.value]}: ${description.value}`)
</script>

<template>
  <section class="star-scene">
    <div class="viewport" role="img" :aria-label="label">
      <TresCanvas v-if="hasWebGL" clear-color="#02030a" :dpr="[1, 2]" @loop="onLoop">
        <TresPerspectiveCamera :position="[0, 0.6, 6]" :near="0.01" :far="1000" />
        <OrbitControls
          :enable-pan="false"
          :min-distance="0.3"
          :max-distance="80"
          enable-damping
          :auto-rotate="!reducedMotion"
          :auto-rotate-speed="0.25"
        />
        <TresMesh :render-order="-1">
          <TresSphereGeometry :args="[400, 32, 32]" />
          <TresShaderMaterial
            :vertex-shader="skyVertex"
            :fragment-shader="skyFragment"
            :uniforms="skyUniforms"
            :side="BackSide"
            :depth-write="false"
          />
        </TresMesh>
        <TresGroup ref="spinRef">
          <TresMesh ref="bodyRef">
            <TresSphereGeometry :args="[1, 96, 96]" />
            <TresShaderMaterial :vertex-shader="starVertex" :fragment-shader="starFragment" :uniforms="bodyUniforms" />
          </TresMesh>
          <TresGroup ref="beamsRef" :rotation="[0, 0, (PULSAR_DISPLAY_TILT_DEG * Math.PI) / 180]" :visible="false">
            <template v-for="layer in BEAM_LAYERS" :key="layer.key">
              <TresMesh
                v-for="dir in BEAM_DIRS"
                :key="dir"
                :scale="BEAM_LENGTH"
                :position="[0, (dir * BEAM_LENGTH) / 2, 0]"
                :rotation="[dir > 0 ? Math.PI : 0, 0, 0]"
              >
                <TresConeGeometry :args="[layer.radius, 1, 64, 64, true]" />
                <TresShaderMaterial
                  :vertex-shader="beamVertex"
                  :fragment-shader="beamFragment"
                  :uniforms="layer.uniforms"
                  :side="DoubleSide"
                  :blending="AdditiveBlending"
                  :depth-write="false"
                  transparent
                />
              </TresMesh>
            </template>
            <TresLineSegments :geometry="fieldGeometry">
              <TresShaderMaterial
                :vertex-shader="fieldVertex"
                :fragment-shader="fieldFragment"
                :uniforms="fieldUniforms"
                :blending="AdditiveBlending"
                :depth-write="false"
                transparent
              />
            </TresLineSegments>
          </TresGroup>
        </TresGroup>
        <TresMesh ref="haloRef">
          <TresSphereGeometry :args="[1, 48, 48]" />
          <TresShaderMaterial
            :vertex-shader="starVertex"
            :fragment-shader="haloFragment"
            :uniforms="bodyUniforms"
            :side="BackSide"
            :blending="AdditiveBlending"
            :depth-write="false"
            transparent
          />
        </TresMesh>
        <!-- Nebula axis tilted so the bipolar lobes read clearly from the default view. -->
        <TresGroup :rotation="nebulaRotation">
          <TresMesh ref="shellRef" :visible="false">
            <TresSphereGeometry :args="[1, 96, 96]" />
            <TresShaderMaterial
              :vertex-shader="shellVertex"
              :fragment-shader="shellFragment"
              :uniforms="shellUniforms"
              :side="DoubleSide"
              :blending="AdditiveBlending"
              :depth-write="false"
              transparent
            />
          </TresMesh>
          <TresGroup ref="arcGroupRef" :visible="false">
            <TresMesh v-for="l in ARC_LAYERS" :key="l.r" :scale="l.r">
              <TresSphereGeometry :args="[1, 64, 64]" />
              <TresShaderMaterial
                :vertex-shader="shellVertex"
                :fragment-shader="shellFragment"
                :uniforms="l.uniforms"
                :side="DoubleSide"
                :blending="AdditiveBlending"
                :depth-write="false"
                transparent
              />
            </TresMesh>
          </TresGroup>
          <TresGroup ref="cloudGroupRef" :visible="false">
            <TresMesh v-for="l in CLOUD_LAYERS" :key="l.r" :scale="l.r">
              <TresSphereGeometry :args="[1, 48, 48]" />
              <TresShaderMaterial
                :vertex-shader="shellVertex"
                :fragment-shader="cloudFragment"
                :uniforms="l.uniforms"
                :blending="AdditiveBlending"
                :depth-write="false"
                transparent
              />
            </TresMesh>
          </TresGroup>
          <TresMesh ref="innerShellRef" :visible="false">
            <TresSphereGeometry :args="[1, 64, 64]" />
            <TresShaderMaterial
              :vertex-shader="shellVertex"
              :fragment-shader="cloudFragment"
              :uniforms="innerShellUniforms"
              :blending="AdditiveBlending"
              :depth-write="false"
              transparent
            />
          </TresMesh>
        </TresGroup>
        <EffectComposerPmndrs>
          <BloomPmndrs mipmap-blur :intensity="1.0" :luminance-threshold="0.6" :luminance-smoothing="0.3" />
        </EffectComposerPmndrs>
      </TresCanvas>
      <div v-else class="fallback">
        <div
          class="fallback-star"
          :style="{ '--star-color': star.colorHex, '--star-scale': star.displayRadius }"
        />
        <p>เบราว์เซอร์นี้ไม่รองรับ WebGL จึงแสดงภาพนิ่งแทน</p>
      </div>
    </div>

    <p v-if="hasWebGL" class="fps" aria-hidden="true">{{ fps }} fps</p>
    <div class="panel">
      <div class="block">
        <ol class="phases" aria-label="ช่วงชีวิตของดาว">
          <li v-for="p in PHASES" :key="p" :aria-current="p === phase ? 'step' : undefined">{{ phaseNames[p] }}</li>
        </ol>
        <h1>{{ phaseNames[phase] }}</h1>
        <p class="desc" aria-live="polite">{{ description }}</p>
        <p v-if="phaseNote" class="note">{{ phaseNote }}</p>
      </div>

      <div class="block controls">
        <button v-if="!reducedMotion" type="button" class="primary" @click="togglePlay">
          <span aria-hidden="true">{{ playing ? '❚❚' : '▶' }}</span> {{ playing ? 'หยุด' : 'เล่นชีวิตดาว' }}
        </button>
        <div v-if="!reducedMotion" class="speeds" role="group" aria-label="เร่งเวลา">
          <button
            v-for="s in SPEEDS"
            :key="s"
            type="button"
            :aria-pressed="speed === s"
            @click="speed = s"
          >{{ s }}×</button>
        </div>
        <button type="button" class="icon" aria-label="ช่วงถัดไป" title="ช่วงถัดไป" :disabled="phase === 'remnant'" @click="nextPhase">
          <span aria-hidden="true">⏭</span>
        </button>
        <button type="button" class="icon" aria-label="เริ่มใหม่" title="เริ่มใหม่" @click="reset">
          <span aria-hidden="true">↺</span>
        </button>
      </div>

      <div class="block settings">
        <label class="mass">
          <span>มวลตั้งต้น <output>{{ nf(star.mass, 3) }} M☉</output></span>
          <input v-model.number="slider" type="range" min="0" :max="SLIDER_STEPS" step="1" @input="presetMass = null" />
        </label>
        <div class="field">
          <span class="field-label" id="presets-label">ตัวอย่าง</span>
          <div class="seg" role="group" aria-labelledby="presets-label">
            <button
              v-for="p in PRESETS"
              :key="p.mass"
              type="button"
              :aria-pressed="presetMass === p.mass"
              @click="choosePreset(p.mass)"
            >{{ p.label }}<small>{{ p.mass }} M☉</small></button>
          </div>
        </div>
        <div v-if="isBlackHole" class="field">
          <span class="field-label" id="ending-label">จุดจบของดาวที่จะเป็นหลุมดำ</span>
          <div class="seg" role="group" aria-labelledby="ending-label">
            <button type="button" :aria-pressed="!quietCollapse" @click="quietCollapse = false">ระเบิดเป็นซูเปอร์โนวา</button>
            <button type="button" :aria-pressed="quietCollapse" @click="quietCollapse = true">ยุบตัวเงียบ</button>
          </div>
        </div>
        <template v-if="showNebulaView">
          <div class="field">
            <span class="field-label" id="view-label">มุมมองเนบิวลา</span>
            <div class="seg" role="group" aria-labelledby="view-label">
              <button type="button" :aria-pressed="!infrared" @click="infrared = false">ตามองเห็น</button>
              <button type="button" :aria-pressed="infrared" @click="infrared = true">กล้องอินฟราเรด</button>
            </div>
            <p v-if="infrared" class="note">
              สีสมมติแบบภาพจากกล้อง JWST: ฟ้า = แก๊สร้อนที่แตกตัวเป็นไอออนด้านใน ส้ม = โมเลกุลไฮโดรเจนที่เย็นกว่าด้านนอก
            </p>
          </div>
          <div class="field">
            <span class="field-label" id="shape-label">รูปร่างเนบิวลา</span>
            <div class="seg" role="group" aria-labelledby="shape-label">
              <button type="button" @click="nebulaVariantIndex++"><span aria-hidden="true">↻</span> แบบอื่น</button>
              <button type="button" :aria-pressed="nebulaVariantIndex === 0" @click="nebulaVariantIndex = 0">แบบทั่วไปของมวลนี้</button>
            </div>
            <p v-if="nebulaVariantIndex > 0" class="note">
              ดาวมวลเท่ากันให้เนบิวลาต่างกันได้ เพราะรูปร่างขึ้นกับดาวคู่ เจ็ต สนามแม่เหล็ก และมุมที่เรามอง
            </p>
          </div>
        </template>
      </div>

      <div class="block">
        <h2 class="facts-title">ข้อมูลช่วง{{ phaseNames[phase] }}</h2>
        <dl>
          <template v-for="f in facts" :key="f.term">
            <dt>{{ f.term }}</dt>
            <dd><span v-if="f.swatch" class="swatch" :style="{ background: f.swatch }" aria-hidden="true" />{{ f.value }}</dd>
          </template>
        </dl>
      </div>

      <p class="block footnote">
        ภาพไม่ตามสเกล: ขนาดในภาพบีบช่วงแบบลอการิทึม เวลาในภาพเร่งมาก แสงฟุ้ง แสงเรือง ผิวเดือด และการหมุนกล้องทำเพื่อความสวย
        สีดาวคำนวณจากรังสีวัตถุดำ สีเนบิวลาจากเส้น He II, [O III] และ Hα
      </p>
    </div>
  </section>
</template>
