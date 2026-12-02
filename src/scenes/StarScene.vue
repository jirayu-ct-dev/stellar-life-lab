<script setup lang="ts">
import { computed, ref, shallowRef, watch } from 'vue'
import { BackSide } from 'three'
import { TresCanvas } from '@tresjs/core'
import type { TresContextWithClock } from '@tresjs/core'
import { OrbitControls } from '@tresjs/cientos'
import { EffectComposerPmndrs, BloomPmndrs } from '@tresjs/post-processing'
import StarBody from './StarBody.vue'
import { createHoleUniforms, updateHole } from './blackHole'
import { describeStar, blackbodyHex, MIN_MASS, MAX_MASS } from '../models/star.js'
import {
  createLife, advance, skipPhase, lifeView, endingKind, remnantKind, nebulaVariant, DURATION, STEP, SPEEDS, PHASES,
  NEUTRON_STAR_RADIUS, WHITE_DWARF_RADIUS, GIANT_TEMP, WD_TEMP, PULSAR_DISPLAY_REV_PER_S, PULSAR_DISPLAY_TILT_DEG, CRAB_REV_PER_S, SCHWARZSCHILD_KM_PER_MSUN, BH_VISUAL_MASS,
} from '../models/life.js'
import {
  skyVertex, skyFragment,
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

const skyUniforms = createHoleUniforms()
// Nebula colours (visible or infrared) and shape choice; the drawing lives in StarBody.
const infrared = ref(false)
const nebulaVariantIndex = ref(0)
const nebula = computed(() => nebulaVariant(star.value.mass, nebulaVariantIndex.value))
const starBodyRef = shallowRef<InstanceType<typeof StarBody>>()

const cameraDistance = (frame: number) => 6 * frame ** 0.6
let lastCameraTarget = cameraDistance(star.value.displayRadius)

const fps = ref(0)
let frames = 0
let since = 0

const onLoop = ({ elapsed, delta, camera }: TresContextWithClock) => {
  if (playing.value && !reducedMotion) advance(life, delta, speed.value)
  if (life.phase !== phase.value) phase.value = life.phase
  const v = lifeView(life)

  starBodyRef.value?.update(v, elapsed, camera.activeCamera.value.position.length())
  updateHole(skyUniforms, v.rs, camera.activeCamera.value.position)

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
    return `ภาพสมมติหลุมดำมวล ~${BH_VISUAL_MASS} M☉ (มวลซากจริงไม่แน่นอน) หมุนที่ a = 0.7 เงามืดจึงแบนลงด้านที่หมุนเข้าหาเรา (Bardeen 1973) การดัดแสงคำนวณแบบประมาณ หลุมดำเดี่ยวไม่มีจานแก๊สให้เห็น จึงมองไม่เห็นว่ามันหมุน เห็นได้แค่รูปเงาที่เบี้ยว`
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
        <StarBody ref="starBodyRef" :mass="star.mass" :variant="nebulaVariantIndex" :infrared="infrared" />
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
    <!-- Numbers for the current phase: small text in the top-left corner of the picture. -->
    <div class="hud">
      <p class="hud-star"><strong>ข้อมูลช่วง{{ phaseNames[phase] }}</strong></p>
      <dl class="hud-facts">
        <template v-for="f in facts" :key="f.term">
          <dt>{{ f.term }}</dt>
          <dd><span v-if="f.swatch" class="swatch" :style="{ background: f.swatch }" aria-hidden="true" />{{ f.value }}</dd>
        </template>
      </dl>
    </div>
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
        <div v-if="!reducedMotion" class="speeds" role="group" aria-label="ความเร็วเวลา">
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

      <p class="block footnote">
        ภาพไม่ตามสเกล: ขนาดในภาพบีบช่วงแบบลอการิทึม เวลาในภาพเร่งมาก แสงฟุ้ง แสงเรือง ผิวเดือด และการหมุนกล้องทำเพื่อความสวย
        สีดาวคำนวณจากรังสีวัตถุดำ สีเนบิวลาจากเส้น He II, [O III] และ Hα
      </p>
    </div>
  </section>
</template>
