<script setup lang="ts">
// Adds the black-hole lens pass to the surrounding <EffectComposerPmndrs>. The pass reads the
// same uniforms as the sky, so both bend light the same way.
import { reactive } from 'vue'
import { useEffectPmndrs } from '@tresjs/post-processing'
import { BlackHoleLensEffect } from './blackHole'
import type { HoleUniforms } from './blackHole'

const props = defineProps<{ hole: HoleUniforms }>()
const { effect } = useEffectPmndrs(() => new BlackHoleLensEffect(props.hole), reactive({}))
defineExpose({ effect })
</script>

<template>
  <slot />
</template>
