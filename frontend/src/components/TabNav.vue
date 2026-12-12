<script setup lang="ts">
import { computed } from 'vue';
import { useSession, visibleTabs } from '../stores/session';
defineProps<{ current: string }>();
const session = useSession();
const tabs = computed(() => visibleTabs(!!session.elder));
function navigate(key: string) {
  uni.switchTab({ url: '/pages/' + key + '/index' });
}
</script>
<template>
  <view v-if="session.ready && session.user?.hasFamily" class="tabs">
    <button
      v-for="tab in tabs"
      :key="tab.key"
      :class="{ active: tab.key === current }"
      @tap="navigate(tab.key)"
    >
      <text class="tabmark">{{ tab.icon }}</text
      ><text>{{ tab.label }}</text>
    </button>
  </view>
</template>
<style scoped>
.tabs {
  position: fixed;
  bottom: 0;
  left: 0;
  right: 0;
  padding: 8rpx 12rpx calc(8rpx + env(safe-area-inset-bottom));
  display: flex;
  justify-content: space-evenly;
  background: #fffdf7;
  border-top: 1px solid #e7e1d7;
  z-index: 60;
}
.tabs button {
  flex: 1;
  flex-direction: column;
  background: transparent;
  color: #485249;
  font-size: 24rpx;
  padding: 4rpx;
  line-height: 1.35;
}
.tabs .active {
  background: #e2f4e8;
  color: #185732;
  font-weight: 800;
}
.elder .tabs button {
  font-size: max(36rpx, 18px);
}
.tabmark {
  font-size: 30rpx;
}
</style>
