<script setup lang="ts">
import { computed } from 'vue'
import { useSession } from '../stores/session'
const session = useSession()
defineEmits<{ retry: [] }>()
const time = computed(() => session.cacheTimestamp ? new Date(session.cacheTimestamp).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false }) : '')
</script>
<template>
  <view v-if="session.offline" class="banner offline row between" role="status">
    <text class="grow">{{ time ? '网络不太好，显示的是 ' + time + ' 的缓存' : '网络不太好，暂未取得最新数据' }}</text>
    <button class="small" @tap="$emit('retry')">重试</button>
  </view>
</template>
<style scoped>.offline { background: var(--c-bg-sunken); color: var(--c-ink); }</style>
