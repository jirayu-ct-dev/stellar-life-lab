<script setup lang="ts">
import { computed, ref, watchEffect } from 'vue'
import { AdditiveBlending, BackSide, Color } from 'three'
import { TresCanvas } from '@tresjs/core'
import type { TresContextWithClock } from '@tresjs/core'
import { OrbitControls, Stars } from '@tresjs/cientos'
import { EffectComposerPmndrs, BloomPmndrs } from '@tresjs/post-processing'
import { describeStar, MIN_MASS, MAX_MASS } from '../models/star.js'
import { starVertex, starFragment, haloFragment } from './starShader'

const SLIDER_STEPS = 1000
const massToSlider = (m: number) => Math.round((SLIDER_STEPS * Math.log(m / MIN_MASS)) / Math.log(MAX_MASS / MIN_MASS))
const sliderToMass = (v: number) => MIN_MASS * (MAX_MASS / MIN_MASS) ** (v / SLIDER_STEPS)

const slider = ref(massToSlider(1))
const star = computed(() => describeStar(sliderToMass(slider.value)))

const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches
const hasWebGL = !!document.createElement('canvas').getContext('webgl2')

const uniforms = {
  uTime: { value: 0 },
  uColor: { value: new Color() },
  uGlow: { value: 1 },
}
watchEffect(() => {
  uniforms.uColor.value.setRGB(...star.value.color)
  uniforms.uGlow.value = star.value.displayGlow
})

const fps = ref(0)
let frames = 0
let since = 0
const onLoop = ({ elapsed, delta }: TresContextWithClock) => {
  if (!reducedMotion) uniforms.uTime.value = elapsed
  frames++
  since += delta
  if (since >= 1) {
    fps.value = Math.round(frames / since)
    frames = 0
    since = 0
  }
}

const FATE_TH = {
  'brown-dwarf': 'ดาวแคระน้ำตาล',
  'white-dwarf': 'ดาวแคระขาว',
  'neutron-star': 'ดาวนิวตรอน',
  'black-hole': 'หลุมดำ',
} as const

const nf = (n: number, digits = 2) => n.toLocaleString('th-TH', { maximumSignificantDigits: digits })
const formatYears = (y: number) =>
  y >= 1e9 ? `${nf(y / 1e9, 3)} พันล้านปี` : y >= 1e6 ? `${nf(y / 1e6, 3)} ล้านปี` : `${nf(y, 3)} ปี`

const label = computed(
  () =>
    `ดาวลำดับหลักมวล ${nf(star.value.mass, 3)} เท่าดวงอาทิตย์ อุณหภูมิผิวประมาณ ${nf(star.value.temperature, 2)} เคลวิน`,
)
</script>

<template>
  <section class="star-scene">
    <div class="viewport" role="img" :aria-label="label">
      <TresCanvas v-if="hasWebGL" clear-color="#02030a" :dpr="[1, 2]" @loop="onLoop">
        <TresPerspectiveCamera :position="[0, 0.6, 6]" />
        <OrbitControls
          :enable-pan="false"
          :min-distance="2.5"
          :max-distance="14"
          enable-damping
          :auto-rotate="!reducedMotion"
          :auto-rotate-speed="0.25"
        />
        <Stars :radius="60" :depth="40" :count="2500" :size="0.12" />
        <TresMesh :scale="star.displayRadius">
          <TresSphereGeometry :args="[1, 96, 96]" />
          <TresShaderMaterial :vertex-shader="starVertex" :fragment-shader="starFragment" :uniforms="uniforms" />
        </TresMesh>
        <TresMesh :scale="star.displayRadius * 1.8">
          <TresSphereGeometry :args="[1, 48, 48]" />
          <TresShaderMaterial
            :vertex-shader="starVertex"
            :fragment-shader="haloFragment"
            :uniforms="uniforms"
            :side="BackSide"
            :blending="AdditiveBlending"
            :depth-write="false"
            transparent
          />
        </TresMesh>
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

    <div class="panel">
      <h1>ดาวลำดับหลัก</h1>
      <label class="mass">
        <span>มวล <output>{{ nf(star.mass, 3) }} M☉</output></span>
        <input v-model.number="slider" type="range" min="0" :max="SLIDER_STEPS" step="1" />
      </label>
      <dl>
        <dt>ความสว่าง</dt>
        <dd>{{ nf(star.luminance, 3) }} L☉</dd>
        <dt>รัศมี</dt>
        <dd>{{ nf(star.radius, 3) }} R☉</dd>
        <dt>อุณหภูมิผิว</dt>
        <dd><span class="swatch" :style="{ background: star.colorHex }" aria-hidden="true" />{{ nf(star.temperature, 3) }} K</dd>
        <dt>อายุบนลำดับหลัก</dt>
        <dd>{{ formatYears(star.lifetimeYears) }}</dd>
        <dt>จุดจบที่น่าจะเป็น</dt>
        <dd>{{ FATE_TH[star.fate] }}</dd>
      </dl>
      <p class="note">
        ภาพไม่ตามสเกล: ขนาดในภาพใช้สเกลลอการิทึม แสงฟุ้ง (bloom) แสงเรืองรอบดาว ผิวเดือด และการหมุนทำเพื่อความสวย
        สีคำนวณจากรังสีวัตถุดำ ตัวเลขเป็นค่าประมาณจากความสัมพันธ์มวล–ความสว่างและมวล–รัศมี
      </p>
      <p v-if="hasWebGL" class="fps" aria-hidden="true">{{ fps }} fps</p>
    </div>
  </section>
</template>
