<script setup lang="ts">
import LineIcon from './LineIcon.vue'
defineProps<{ loading?: boolean; title?: string; description?: string; icon?: string }>()
</script>
<template>
  <view v-if="loading" class="skeleton" aria-label="正在加载" role="status">
    <view v-for="index in 3" :key="index" class="card row">
      <view class="shimmer placeholder" />
      <view class="grow"><view class="shimmer bar" /><view class="shimmer bar short" /></view>
    </view>
  </view>
  <view v-else class="card empty">
    <view class="ring"><LineIcon :name="icon || 'recipes'" /></view>
    <view class="subtitle">{{ title }}</view>
    <view v-if="description" class="muted">{{ description }}</view>
    <slot />
  </view>
</template>
<style scoped>
.empty { text-align: center; padding: var(--sp-8) var(--sp-4); }
.ring { display: grid; place-items: center; width: var(--sp-14); height: var(--sp-14);
  margin: 0 auto var(--sp-4); border: var(--bd-strong); border-radius: var(--r-pill); }
.shimmer { background: var(--skeleton-gradient); background-size: 200% 100%; border-radius: var(--r-sm);
  animation: shimmer var(--skeleton-duration) ease-in-out infinite; }
.placeholder { width: var(--img-thumb); aspect-ratio: 1; }
.bar { width: 65%; height: var(--sp-3); margin-bottom: var(--sp-2); }
.short { width: 38%; }
@keyframes shimmer { from { background-position: 100% 0; } to { background-position: -100% 0; } }
@media (prefers-reduced-motion: reduce) { .shimmer { animation: none; } }
</style>
