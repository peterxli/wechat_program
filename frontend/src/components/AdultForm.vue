<script setup lang="ts">
import { changedValue, inputValue } from '../events';
import Choice from './Choice.vue';
import { counts, flavors, split } from '../domain';
import type { Schemas } from '../api/client';
const adult = defineModel<Schemas['AdultPreferenceDto']>({ required: true });
defineProps<{ compact?: boolean; countError?: string }>();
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
    <label id="adult-count"
      >晚餐人数（1–8）<input
        v-model.number="adult.dinerCount"
        type="number"
        :class="{ danger: countError }"
    /></label>
    <view v-if="countError" class="danger">{{ countError }}</view>
    <Choice
      label="大人菜数"
      :options="counts"
      :model-value="adult.dishCountRule"
      @update:model-value="adult.dishCountRule = $event as Schemas['DishCountRule']"
    />
    <view class="row between"
      ><text>包含主食</text
      ><switch
        :checked="adult.includeStaple"
        color="#2f9e66"
        @change="adult.includeStaple = changedValue($event)"
    /></view>
    <template v-if="!compact">
      <label>口味</label
      ><view class="row"
        ><button
          v-for="(name, key) in flavors"
          :key="key"
          :class="{ selected: adult.flavorTags.includes(key) }"
          @tap="toggleFlavor(key)"
        >
          {{ name }}
        </button></view
      >
      <label
        >大人忌口<input
          :value="adult.tabooIngredients.join('、')"
          placeholder="用顿号、逗号或空格分隔"
          @blur="adult.tabooIngredients = split(inputValue($event))"
      /></label>
    </template>
  </view>
</template>
