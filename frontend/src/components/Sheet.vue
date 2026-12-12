<script setup lang="ts">
defineProps<{ title: string; scrollTarget?: string }>();
defineEmits<{ close: [] }>();
</script>
<template>
  <view class="scrim" @tap.self="$emit('close')">
    <scroll-view scroll-y :scroll-into-view="scrollTarget" class="sheet">
      <view class="row between header"
        ><text class="subtitle">{{ title }}</text
        ><button @tap="$emit('close')">关闭</button></view
      >
      <slot />
    </scroll-view>
  </view>
</template>
<style scoped>
.scrim {
  position: fixed;
  inset: 0;
  background: #17261777;
  z-index: 100;
  display: flex;
  align-items: flex-end;
}
.sheet {
  max-width: 780px;
  margin: 0 auto;
  width: 100%;
  max-height: 78vh;
  background: #fffdf8;
  border-radius: 32rpx 32rpx 0 0;
  padding: 24rpx 26rpx calc(24rpx + env(safe-area-inset-bottom));
}
.header {
  margin-bottom: 16rpx;
}
</style>
