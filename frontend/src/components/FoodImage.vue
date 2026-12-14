<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { assetUrl } from '../api/client'
const props = withDefaults(defineProps<{ src?: string; name: string; variant?: 'thumb' | 'small' | 'detail' | 'dinner' }>(), { variant: 'thumb' })
const loaded = ref(false)
const failed = ref(false)
watch(() => props.src, () => { loaded.value = false; failed.value = false })
const initial = computed(() => Array.from(props.name.trim())[0] || '')
</script>

<template>
  <view class="food" :class="variant">
    <text v-if="!src || failed" class="initial">{{ initial }}</text>
    <image v-if="src && !failed" :src="assetUrl(src)" :alt="name" class="picture" :class="{ loaded }" lazy-load mode="aspectFill" @load="loaded = true" @error="failed = true" />
    <slot />
  </view>
</template>

<style scoped>
.food {
  position: relative; display: flex; align-items: center; justify-content: center;
  overflow: hidden; background: var(--img-placeholder); border-radius: var(--r-sm);
  flex: none; width: var(--img-thumb); height: var(--img-thumb); aspect-ratio: var(--img-ratio-card);
}
.food.small { width: var(--img-thumb-small); height: var(--img-thumb-small); }
.food.detail { width: 100%; height: var(--img-detail-height); aspect-ratio: var(--img-ratio-hero); border-radius: var(--r-lg); }
.food.dinner { width: 100%; height: var(--img-dinner-height); aspect-ratio: var(--img-ratio-dinner); border-radius: var(--r-md); }
.picture { position: absolute; inset: 0; width: 100%; height: 100%; opacity: 0; filter: var(--img-filter); }
.picture.loaded { opacity: 1; }
.initial { font-family: var(--font-display); font-size: var(--fs-h1); color: var(--c-ink-2); }
.detail .initial, .dinner .initial { font-size: var(--fs-hero); }
</style>
