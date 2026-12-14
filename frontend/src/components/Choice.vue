<script setup lang="ts">
import { computed } from 'vue';

const props = defineProps<{
  label: string;
  options: Record<string, string> | ReadonlyArray<readonly [string, string]>;
  modelValue: string;
}>();
defineEmits<{ 'update:modelValue': [string] }>();

const entries = computed(() =>
  Array.isArray(props.options)
    ? (props.options as ReadonlyArray<readonly [string, string]>)
    : Object.entries(props.options),
);
</script>
<template>
  <view class="choice" :class="{ segmented: !label }">
    <text v-if="label">{{ label }}</text>
    <view class="row">
      <button
        v-for="[key, name] in entries"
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
  margin: var(--sp-2) 0;
}
.row {
  margin: var(--sp-1) 0;
}
.segmented .row { background: var(--c-bg-sunken); border-radius: var(--r-lg); padding: var(--sp-1); gap: 0; }
.segmented button { flex: 1; border: none; color: var(--c-ink-2); padding: var(--sp-1); font-size: max(var(--fs-sub), var(--reading-min)); }
.segmented button.selected { background: var(--c-surface); color: var(--c-ink); box-shadow: var(--sh-1); }
</style>
