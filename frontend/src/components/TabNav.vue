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
  <view v-if="session.ready && session.user?.hasFamily" class="tabs">
    <button v-for="tab in tabs" :key="tab.key" :class="{ active: tab.key === current }"
      :aria-label="tab.label" @tap="navigate(tab.key)">
      <LineIcon :name="tab.key" />
      <text>{{ tab.label }}</text>
    </button>
  </view>
</template>
<style scoped>
.tabs {
  position: fixed; bottom: 0; left: 0; right: 0; max-width: var(--layout-max); margin: auto;
  padding: var(--sp-1) var(--sp-2) calc(var(--sp-1) + env(safe-area-inset-bottom));
  display: flex; background: var(--c-surface); border-top: var(--bd-hair); z-index: 60;
}
.tabs button {
  flex: 1; min-width: 0; flex-direction: column; border: none; border-radius: 0;
  padding: var(--sp-1); color: var(--c-ink-2); font-size: var(--fs-micro);
}
.tabs .active { color: var(--c-ink); font-weight: var(--fw-semibold); border-top: var(--bd-hair); border-top-color: var(--c-brand); }
</style>
