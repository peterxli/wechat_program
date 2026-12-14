<script setup lang="ts">
import { computed } from 'vue'
const props = defineProps<{ name: string; tone?: 'default' | 'brand' | 'light' | 'muted' }>()
const icons: Record<string, string> = {
  menu: 'M5 3v6a3 3 0 0 0 6 0V3M8 3v18M18 21V3c-2.5 1-4 3.5-4 7v4h4',
  groceries: 'M5 8h14l-1.2 12H6.2L5 8zM9 8V7a3 3 0 0 1 6 0v1',
  inventory: 'M6 5q0-2 2-2h8q2 0 2 2v14q0 2-2 2H8q-2 0-2-2zM6 10h12M9 6.5v1.5M9 13v3',
  recipes: 'M5 19V5q0-2 2-2h12v15H7q-2 0-2 1.5T7 21h12M8 7h8M8 11h6',
  family: 'M16 8a4 4 0 1 1-8 0 4 4 0 0 1 8 0M4 21a8 8 0 0 1 16 0',
  copy: 'M9 11q0-2 2-2h7q2 0 2 2v7q0 2-2 2h-7q-2 0-2-2zM5 15H4.5Q3 15 3 13.5v-9Q3 3 4.5 3h9Q15 3 15 4.5V5',
  mic: 'M9 12V6a3 3 0 0 1 6 0v6a3 3 0 0 1-6 0zM5 11a7 7 0 0 0 14 0M12 18v3',
  arrow: 'M9 6l6 6-6 6',
  camera: 'M4 8h3l2-3h6l2 3h3v11H4zM15.5 13a3.5 3.5 0 1 1-7 0 3.5 3.5 0 0 1 7 0',
  alert: 'M12 3.5l9 16H3zM12 10v4M12 17h.01',
  check: 'M5 12.5l4.5 4.5L19 7.5',
}
const src = computed(() => 'data:image/svg+xml,' + encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="' +
  (icons[props.name] || icons.recipes) + '"/></svg>',
))
</script>
<template>
  <image
    class="line-icon"
    :class="'tone-' + (tone || 'default')"
    :src="src"
    mode="aspectFit"
    aria-hidden="true"
  />
</template>
<style scoped>
.line-icon { width: var(--icon-size); height: var(--icon-size); flex: none; }
.tone-light { filter: brightness(0) invert(1); }
.tone-muted { opacity: 0.65; }
.tone-brand { filter: invert(32%) sepia(56%) saturate(720%) hue-rotate(346deg) brightness(92%) contrast(88%); }
</style>
