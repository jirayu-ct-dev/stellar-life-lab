<script setup lang="ts">
// The star and everything it throws off, as drawn in the star-life lesson: surface, halo,
// pulsar beams and field lines, planetary nebula or supernova remnant. The parent runs the
// life (lifeView) and calls update() every frame; scales let another scene fit it in.
import { computed, onUnmounted, shallowRef, watch } from 'vue'
import { AdditiveBlending, BackSide, BufferGeometry, Color, DoubleSide, Float32BufferAttribute, Vector3 } from 'three'
import type { Group, Mesh } from 'three'
import { displaySize } from '../models/star.js'
import { kerrMinShadow, horizonRadius, PICTURE_SPIN } from '../models/kerr.js'
import { lifeView, nebulaVariant, NEBULA_COLORS, NEBULA_INFRARED_COLORS, NEUTRON_STAR_RADIUS, PULSAR_DISPLAY_TILT_DEG } from '../models/life.js'
import {
  starVertex, starFragment, haloFragment, shellVertex, shellFragment, cloudFragment, beamVertex, beamFragment, fieldVertex, fieldFragment,
} from './starShader'

const props = withDefaults(defineProps<{ mass: number; variant?: number; infrared?: boolean }>(), { variant: 0, infrared: false })
const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches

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

const nebula = computed(() => nebulaVariant(props.mass, props.variant))
watch(
  () => [props.infrared, nebula.value.excite] as const,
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

const BEAM_LENGTH = 2.6
const spinRef = shallowRef<Group>()
const bodyRef = shallowRef<Mesh>()
// The black hole's shadow as a solid black ball of the capture radius (3√3/2 r_s): the sky shader
// paints the shadow on the distant sky, and this hides anything nearer that lies behind the hole.
// For a straight sight line, "passes within the capture radius" is the same test both use.
const shadowRef = shallowRef<Mesh>()
// A spinning hole's shadow is not round, so the ball is the smallest it gets (seen edge-on, on
// the side turning towards us), in units of r_s; the sky and lens pass draw the exact edge.
const HOLE_CORE = kerrMinShadow(PICTURE_SPIN) / 2
// With a gas disk (drawn by the lens pass) the ball shrinks to the event horizon, the hole's real
// size: the disk's inner edge sits inside the shadow's outline, which the passes draw.
const HORIZON = horizonRadius(PICTURE_SPIN) / 2
const haloRef = shallowRef<Mesh>()
const shellRef = shallowRef<Mesh>()
const innerShellRef = shallowRef<Mesh>()
const beamsRef = shallowRef<Group>()
const starGroupRef = shallowRef<Group>()
const shellGroupRef = shallowRef<Group>()

/**
 * @param v this moment of the life
 * @param cameraDistance camera distance from the star, scene units (fades a shell the camera is inside)
 * @param starScale scale of the star, halo and beams; @param shellScale scale of the nebula / remnant
 * @param bodySize drawn radius of the star before starScale (defaults to the life lesson's)
 */
const update = (
  v: ReturnType<typeof lifeView>,
  elapsed: number,
  cameraDistance: number,
  starScale = 1,
  shellScale = 1,
  bodySize = v.body.size,
  disk = 0,
) => {
  if (!reducedMotion) {
    bodyUniforms.uTime.value = elapsed
    shellUniforms.uTime.value = elapsed
  }
  if (starGroupRef.value) {
    starGroupRef.value.visible = true
    starGroupRef.value.scale.setScalar(starScale)
  }
  if (shellGroupRef.value) {
    shellGroupRef.value.visible = true
    shellGroupRef.value.scale.setScalar(shellScale)
  }
  bodyUniforms.uColor.value.setRGB(...v.body.color)
  bodyUniforms.uGlow.value = v.body.glow
  bodyUniforms.uCellScale.value = v.body.cellScale
  // Fade a shell the camera has ended up inside, so it doesn't fog the whole view.
  const isNebula = v.ending === 'planetary-nebula'
  const inside = Math.min(1, Math.max(0, (cameraDistance / shellScale / Math.max(v.shell.size, 1e-3) - 0.7) / 0.5))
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

  bodyRef.value?.scale.setScalar(bodySize)
  if (shadowRef.value) {
    shadowRef.value.visible = v.rs > 0
    shadowRef.value.scale.setScalar(Math.max((disk > 0 ? HORIZON : HOLE_CORE) * v.rs, 1e-6))
  }
  haloRef.value?.scale.setScalar(bodySize * 1.8)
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
}
/** Hide everything (the parent draws the star itself until it needs this). */
const hide = () => {
  if (starGroupRef.value) starGroupRef.value.visible = false
  if (shellGroupRef.value) shellGroupRef.value.visible = false
}
defineExpose({ update, hide })
</script>

<template>
  <TresGroup ref="starGroupRef">
    <TresMesh ref="shadowRef" :visible="false">
      <TresSphereGeometry :args="[1, 48, 48]" />
      <TresMeshBasicMaterial color="#000000" />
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

  </TresGroup>
  <TresGroup ref="shellGroupRef">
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
  </TresGroup>
</template>
