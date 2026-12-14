<script setup lang="ts">
import { computed } from 'vue'
import FoodImage from './FoodImage.vue'
import LineIcon from './LineIcon.vue'
import { stock } from '../domain'
import type { Schemas } from '../api/client'
const props = defineProps<{
  dish: Schemas['RecipeDto'] | Schemas['MealPlanDishDto']
  source?: Schemas['ImageSource']
  editablePhoto?: boolean
}>()
defineEmits<{ photo: [] }>()
const label = computed(() => props.source === 'USER_PHOTO' ? '自家照片' :
  props.source === 'AI_CACHED' ? '成品配图' : props.source === 'CURATED' ? '精选图库' : '')
const steps = computed(() => props.dish.steps.split(/\n+/).map(step => step.trim()).filter(Boolean))
</script>

<template>
  <FoodImage :src="dish.imageUrl" :name="dish.name" variant="detail">
    <button v-if="editablePhoto" class="image-source small" @tap="$emit('photo')">
      <LineIcon name="camera" tone="light" /> {{ label ? label + ' · ' : '' }}{{ source === 'USER_PHOTO' ? '重新拍' : '换成自家照片' }}
    </button>
    <text v-else-if="label && dish.imageUrl" class="image-source">{{ label }}</text>
  </FoodImage>
  <view class="detail-heading">
    <view class="title">{{ dish.name }}</view>
    <view class="row">
      <text v-if="'cookMinutes' in dish" class="chip plain">{{ dish.cookMinutes }} 分钟</text>
      <text v-if="'isDraft' in dish && dish.isDraft" class="chip warn">待补全</text>
      <text v-if="source === 'AI_CACHED' && !dish.imageUrl" class="chip info">成品图生成中</text>
      <text v-if="dish.hiddenMatchedIngredients.length" class="chip">已藏入：{{ dish.hiddenMatchedIngredients.join('、') }}</text>
      <text v-if="dish.isFrozenSemi" class="chip info">冷冻半成品</text>
    </view>
  </view>
  <view v-if="dish.babyPrepNotes" class="card preparation">
    <view class="subtitle">宝宝处理细节</view>
    <view class="pre">{{ dish.babyPrepNotes }}</view>
  </view>
  <view class="card">
    <view class="subtitle">食材</view>
    <view v-for="item in dish.ingredients" :key="item.name" class="row between divider">
      <text>{{ item.name }} {{ item.amount }}</text>
      <text class="chip" :class="{ ok: item.inventoryStatus === 'PLENTY', warn: item.inventoryStatus === 'LOW', gone: item.inventoryStatus === 'OUT' }">
        {{ item.inventoryStatus ? stock[item.inventoryStatus] : '待买' }}
      </text>
    </view>
  </view>
  <view class="card">
    <view class="subtitle">做法</view>
    <view v-for="(step, index) in steps" :key="index" class="row divider">
      <text class="numeric step">{{ index + 1 }}</text><text class="grow">{{ step }}</text>
    </view>
    <view v-if="!steps.length">待补全</view>
  </view>
</template>

<style scoped>
.image-source { position: absolute; right: var(--sp-2); bottom: var(--sp-2); display: flex;
  align-items: center; gap: var(--sp-1); background: var(--color-image-label); color: var(--c-on-strong);
  padding: var(--sp-1) var(--sp-2); border-radius: var(--r-pill); font-size: max(var(--fs-caption), var(--reading-min)); }
.detail-heading { margin-top: var(--sp-5); }
.preparation { background: var(--c-brand-soft); }
.step { color: var(--c-brand-ink); font-size: var(--fs-h2); }
</style>
