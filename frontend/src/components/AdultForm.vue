<script setup lang="ts">
import { ref, watch } from 'vue';
import { changedValue, inputValue } from '../events';
import Choice from './Choice.vue';
import { countOptions, flavors, split } from '../domain';
import type { Schemas } from '../api/client';
const adult = defineModel<Schemas['AdultPreferenceDto']>({ required: true });
defineProps<{ compact?: boolean; countError?: string }>();
const tabooDraft = ref(adult.value.tabooIngredients.join('、'));
watch(
  () => adult.value.tabooIngredients.join('、'),
  (joined) => {
    if (split(tabooDraft.value).join('、') !== joined) tabooDraft.value = joined;
  },
);
function onTabooInput(event: unknown) {
  const text = inputValue(event);
  tabooDraft.value = text;
  adult.value.tabooIngredients = split(text);
}
function toggleFlavor(key: Schemas['FlavorTag']) {
  const tags = adult.value.flavorTags;
  adult.value.flavorTags = tags.includes(key) ? tags.filter((x) => x !== key) : [...tags, key];
}
</script>
<template>
  <view>
    <view v-if="!compact" class="muted"
      >大人饭仅安排晚餐（早午饭仅安排宝宝），系统会优先与宝宝晚餐共用核心食材实现一锅出</view
    >
    <view id="adult-count" class="field-group">
      <text class="field-label">晚餐人数（1–8）</text>
      <input
        v-model.number="adult.dinerCount"
        type="number"
        :class="{ danger: countError }"
      />
    </view>
    <view v-if="countError" class="danger">{{ countError }}</view>
    <Choice
      label="大人菜数"
      :options="countOptions"
      :model-value="adult.dishCountRule"
      @update:model-value="adult.dishCountRule = $event as Schemas['DishCountRule']"
    />
    <view class="row between"
      ><text>包含主食</text
      ><switch
        :checked="adult.includeStaple"
        @change="adult.includeStaple = changedValue($event)"
    /></view>
    <template v-if="!compact">
      <text class="field-label">口味</text>
      <view class="row"
        ><button
          v-for="(name, key) in flavors"
          :key="key"
          :class="{ selected: adult.flavorTags.includes(key) }"
          @tap="toggleFlavor(key)"
        >
          {{ name }}
        </button></view
      >
      <view class="field-group">
        <text class="field-label">大人忌口</text>
        <input
          :value="tabooDraft"
          placeholder="用顿号、逗号或空格分隔"
          @input="onTabooInput"
          @blur="onTabooInput"
        />
      </view>
    </template>
  </view>
</template>
