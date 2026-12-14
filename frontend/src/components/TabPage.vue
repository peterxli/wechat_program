<script setup lang="ts">
import TabNav from './TabNav.vue'
import OfflineBar from './OfflineBar.vue'
import StateBlock from './StateBlock.vue'
import { useSession } from '../stores/session'
import { useTheme } from '../useTheme'
defineProps<{ current: string; admin?: boolean; dock?: boolean }>()
defineEmits<{ retry: [] }>()
const session = useSession()
const { themeClass, elder } = useTheme()
</script>
<template>
  <view class="page" :class="[themeClass, { 'has-dock': dock }]">
    <view v-if="!elder" class="j-blob j-blob-1" aria-hidden="true" />
    <view v-if="!elder" class="j-blob j-blob-2" aria-hidden="true" />
    <view class="page-inner">
      <OfflineBar @retry="$emit('retry')" />
      <template v-if="session.ready && session.user?.hasFamily && (!admin || !elder)">
        <slot />
      </template>
      <StateBlock v-else-if="session.pending" loading />
      <StateBlock v-else-if="!session.ready" title="家庭信息暂未加载">
        <button class="primary" @tap="$emit('retry')">重试</button>
      </StateBlock>
      <TabNav v-if="session.user?.hasFamily" :current="current" />
    </view>
  </view>
</template>
