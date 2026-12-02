<script setup lang="ts">
import { ref } from 'vue'
import StarScene from './scenes/StarScene.vue'
import SolarScene from './scenes/SolarScene.vue'
import GalaxyScene from './scenes/GalaxyScene.vue'

const LESSONS = [
  { id: 'galaxy', label: 'ทางช้างเผือก', component: GalaxyScene },
  { id: 'solar', label: 'ระบบสุริยะ', component: SolarScene },
  { id: 'life', label: 'ชีวิตของดาว', component: StarScene },
] as const
type LessonId = (typeof LESSONS)[number]['id']
const current = ref<LessonId>('galaxy')
const panelOpen = ref(true)

// Arrow keys move between tabs (WAI-ARIA tabs pattern).
const onKey = (e: KeyboardEvent, i: number) => {
  const d = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0
  if (!d) return
  const next = LESSONS[(i + d + LESSONS.length) % LESSONS.length]
  current.value = next.id
  document.getElementById(`tab-${next.id}`)?.focus()
}
</script>

<template>
  <main :class="{ 'panel-hidden': !panelOpen }">
    <div class="top-bar">
      <nav class="lesson-tabs" role="tablist" aria-label="บทเรียน">
        <button
          v-for="(l, i) in LESSONS"
          :id="`tab-${l.id}`"
          :key="l.id"
          type="button"
          role="tab"
          :aria-selected="current === l.id"
          :aria-controls="`panel-${l.id}`"
          :tabindex="current === l.id ? 0 : -1"
          @click="current = l.id"
          @keydown="onKey($event, i)"
        >{{ l.label }}</button>
      </nav>
      <button
        type="button"
        class="panel-toggle"
        :aria-expanded="panelOpen"
        @click="panelOpen = !panelOpen"
      >
        {{ panelOpen ? 'ซ่อนแถบควบคุม' : 'แสดงแถบควบคุม' }}
      </button>
    </div>
    <!-- One lesson mounted at a time, so the hidden one's WebGL context and render loop are freed. -->
    <div
      v-for="l in LESSONS"
      v-show="current === l.id"
      :id="`panel-${l.id}`"
      :key="l.id"
      class="lesson"
      role="tabpanel"
      :aria-labelledby="`tab-${l.id}`"
    >
      <component :is="l.component" v-if="current === l.id" />
    </div>
  </main>
</template>
