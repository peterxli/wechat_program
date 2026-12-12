<script setup lang="ts">
defineProps<{ label: string; options: Record<string, string>; modelValue: string }>();
defineEmits<{ 'update:modelValue': [string] }>();
</script>
<template>
  <view class="choice">
    <text v-if="label">{{ label }}</text>
    <view class="row">
      <button
        v-for="(name, key) in options"
        :key="key"
        :class="{ selected: key === modelValue }"
        @tap="$emit('update:modelValue', key)"
      >
        {{ name }}
      </button>
    </view>
  </view>
</template>
<style scoped>
.choice {
  margin: 12rpx 0;
}
.row {
  margin: 8rpx 0;
}
</style>
