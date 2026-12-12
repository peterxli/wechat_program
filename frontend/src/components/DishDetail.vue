<script setup lang="ts">
import { stock } from '../domain';
import type { Schemas } from '../api/client';
defineProps<{ dish: Schemas['RecipeDto'] | Schemas['MealPlanDishDto'] }>();
</script>
<template>
  <view class="card">
    <image v-if="dish.imageUrl" class="hero" :src="dish.imageUrl" mode="aspectFill" />
    <view class="title dish-title">{{ dish.name }}</view>
    <view v-if="'isDraft' in dish && dish.isDraft" class="chip warn">待补全</view>
    <view v-if="'imageSource' in dish && dish.imageSource === 'AI_CACHED' && !dish.imageUrl" class="chip"
      >成品图生成中</view
    >
    <view v-if="dish.hiddenMatchedIngredients.length" class="chip"
      >已藏入：{{ dish.hiddenMatchedIngredients.join('、') }}</view
    >
    <view v-if="dish.isFrozenSemi" class="chip">冷冻半成品</view>
  </view>
  <view class="card">
    <view class="subtitle">食材</view>
    <view v-for="item in dish.ingredients" :key="item.name" class="row between">
      <text>{{ item.name }} {{ item.amount }}</text
      ><text
        v-if="item.inventoryStatus"
        class="chip"
        :class="{ warn: item.inventoryStatus === 'LOW' }"
        >{{ stock[item.inventoryStatus] }}</text
      >
    </view>
  </view>
  <view class="card"
    ><view class="subtitle">做法</view><view class="pre">{{ dish.steps || '待补全' }}</view></view
  >
  <view v-if="dish.babyPrepNotes" class="card warn"
    ><view class="subtitle">宝宝处理细节</view><view class="pre">{{ dish.babyPrepNotes }}</view></view
  >
</template>
