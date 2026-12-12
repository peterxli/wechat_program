<script setup lang="ts">
defineProps<{ title: string; scrollTarget?: string }>();
defineEmits<{ close: [] }>();
</script>
<template>
  <view class="scrim" @tap.self="$emit('close')">
    <scroll-view scroll-y :scroll-into-view="scrollTarget" class="sheet">
      <view class="grab" />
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
  background: var(--color-scrim);
  z-index: 100;
  display: flex;
  align-items: flex-end;
}
.sheet {
  max-width: var(--layout-max);
  margin: 0 auto;
  width: 100%;
  max-height: 78vh;
  background: var(--c-surface);
  border-radius: var(--r-lg) var(--r-lg) 0 0;
  padding: var(--sp-3) var(--page-x) calc(var(--sp-5) + env(safe-area-inset-bottom));
}
.header {
  margin-bottom: var(--sp-2);
}
 .grab { width: var(--sheet-handle); height: var(--sp-1); border-radius: var(--r-pill); background: var(--c-line-strong); margin: 0 auto var(--sp-2); }
</style>
