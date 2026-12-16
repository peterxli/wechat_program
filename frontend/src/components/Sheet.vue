<script setup lang="ts">
defineProps<{ title: string; scrollTarget?: string; elevated?: boolean }>();
defineEmits<{ close: [] }>();
</script>
<template>
  <view class="scrim" :class="{ elevated }">
    <view class="scrim-mask" @tap="$emit('close')" />
    <view class="sheet-shell" @tap.stop>
      <view class="grab" />
      <view class="row between header"
        ><text class="subtitle">{{ title }}</text
        ><button @tap="$emit('close')">关闭</button></view
      >
      <scroll-view scroll-y :scroll-into-view="scrollTarget" class="sheet-body">
        <slot />
      </scroll-view>
    </view>
  </view>
</template>
<style scoped>
.scrim {
  position: fixed;
  inset: 0;
  z-index: 100;
  display: flex;
  align-items: flex-end;
  justify-content: center;
}
.scrim.elevated {
  z-index: 200;
}
.scrim-mask {
  position: absolute;
  inset: 0;
  background: var(--color-scrim);
}
.sheet-shell {
  position: relative;
  z-index: 1;
  max-width: var(--layout-max);
  width: 100%;
  max-height: 82vh;
  display: flex;
  flex-direction: column;
  background: var(--c-surface);
  border-radius: var(--r-lg) var(--r-lg) 0 0;
  padding: var(--sp-3) var(--page-x) calc(var(--sp-5) + env(safe-area-inset-bottom));
}
.sheet-body {
  flex: 1;
  min-height: 0;
  max-height: 66vh;
  width: 100%;
}
.header {
  margin-bottom: var(--sp-2);
  flex-shrink: 0;
}
.grab {
  width: var(--sheet-handle);
  height: var(--sp-1);
  border-radius: var(--r-pill);
  background: var(--c-line-strong);
  margin: 0 auto var(--sp-2);
  flex-shrink: 0;
}
</style>
