<script setup lang="ts">
import TabNav from './TabNav.vue';
import { useSession } from '../stores/session';
defineProps<{ current: string; admin?: boolean }>();
defineEmits<{ retry: [] }>();
const session = useSession();
</script>
<template>
  <view class="page" :class="{ elder: session.elder }">
    <view v-if="session.offline" class="banner warn">当前离线，正在显示已缓存的内容</view>
    <template v-if="session.ready && session.user?.hasFamily && (!admin || !session.elder)">
      <slot />
      <TabNav :current="current" />
    </template>
    <view v-else-if="session.pending" class="card">正在加载家庭信息…</view>
    <button v-else-if="!session.ready" @tap="$emit('retry')">重试</button>
  </view>
</template>
