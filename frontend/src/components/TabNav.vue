<script setup lang="ts">
import { computed } from 'vue'
import { useSession, visibleTabs } from '../stores/session'
import LineIcon from './LineIcon.vue'
defineProps<{ current: string }>()
const session = useSession()
const tabs = computed(() => visibleTabs(!!session.elder))
function navigate(key: string) { uni.switchTab({ url: '/pages/' + key + '/index' }) }
</script>
<template>
  <view v-if="session.user?.hasFamily" class="tabs">
    <button v-for="tab in tabs" :key="tab.key" :class="{ active: tab.key === current }"
      :aria-label="tab.label" @tap="navigate(tab.key)">
      <view class="tab-pill"><LineIcon :name="tab.key" :tone="tab.key === current ? 'brand' : 'muted'" /></view>
      <text>{{ tab.label }}</text>
    </button>
  </view>
</template>
<style scoped>
.tabs {
  position: fixed; bottom: 0; left: 0; right: 0; max-width: var(--layout-max); margin: auto;
  padding: var(--sp-1) var(--sp-2) calc(var(--sp-1) + env(safe-area-inset-bottom));
  display: flex; background: var(--j-week-bg); border-top: var(--bd-hair);
  box-shadow: var(--sh-2); z-index: 60;
}
.tabs button {
  flex: 1; min-width: 0; flex-direction: column; border: none; border-radius: var(--r-sm);
  padding: var(--sp-1) 0; color: var(--c-ink-2); font-size: var(--fs-micro); gap: var(--sp-1);
}
.tab-pill {
  display: inline-flex; align-items: center; justify-content: center;
  padding: var(--sp-1) var(--sp-3); border-radius: var(--r-pill);
  transition: background var(--dur-fast) var(--ease-out);
}
.tabs .active { color: var(--c-brand); font-weight: var(--fw-semibold); }
.tabs .active .tab-pill { background: var(--c-brand-soft); }
</style>
