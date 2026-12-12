<script setup lang="ts">
import FoodImage from "./FoodImage.vue";
import { changedValue } from '../events';
import { computed } from 'vue';
import { audience, flavors, meals, styles, sameName, validateRecipe } from '../domain';
import type { Schemas } from '../api/client';
import Choice from './Choice.vue';
const recipe = defineModel<Schemas['RecipeUpsertRequest']>({ required: true });
const props = defineProps<{ showErrors?: boolean; busy?: boolean }>();
defineEmits<{ image: []; match: [] }>();
const errors = computed(() => (props.showErrors ? validateRecipe(recipe.value) : {}));
function toggle(key: 'mealTypes' | 'makerStyles' | 'flavorTags', value: string) {
  const before = (recipe.value[key] || []) as string[];
  const after = before.includes(value) ? before.filter((x) => x !== value) : [...before, value];
  Object.assign(recipe.value, { [key]: after });
}
function addIngredient() {
  recipe.value.ingredients = [...(recipe.value.ingredients || []), { name: '', amount: '' }];
}
</script>
<template>
  <view>
    <label id="recipe-name"
      >菜名 *<input v-model="recipe.name" maxlength="30" :class="{ danger: errors.name }" /></label
    ><view v-if="errors.name" class="danger">{{ errors.name }}</view>
    <label id="recipe-imageUrl">成品配图 *</label
    ><FoodImage v-if="recipe.imageUrl" :name="recipe.name" :src="recipe.imageUrl" />
    <view class="row"
      ><button :disabled="busy" @tap="$emit('image')">拍照 / 选图</button
      ><button :disabled="busy" @tap="$emit('match')">匹配参考成品图</button></view
    >
    <view v-if="errors.imageUrl" class="danger">{{ errors.imageUrl }}</view>
    <Choice
      id="recipe-targetAudience"
      label="适用对象 *"
      :options="audience"
      :model-value="recipe.targetAudience"
      @update:model-value="recipe.targetAudience = $event as Schemas['TargetAudience']"
    />
    <view v-if="errors.targetAudience" class="danger">{{ errors.targetAudience }}</view>
    <label id="recipe-mealTypes">适用餐次 *</label
    ><view class="row"
      ><button
        v-for="(label, key) in meals"
        :key="key"
        :class="{ selected: recipe.mealTypes.includes(key) }"
        @tap="toggle('mealTypes', key)"
      >
        {{ label }}
      </button></view
    >
    <view v-if="errors.mealTypes" class="danger">{{ errors.mealTypes }}</view>
    <label>制作人风格</label
    ><view class="row"
      ><button
        v-for="(label, key) in styles"
        :key="key"
        :class="{ selected: recipe.makerStyles?.includes(key) }"
        @tap="toggle('makerStyles', key)"
      >
        {{ label }}
      </button></view
    >
    <label>口味</label
    ><view class="row"
      ><button
        v-for="(label, key) in flavors"
        :key="key"
        :class="{ selected: recipe.flavorTags?.includes(key) }"
        @tap="toggle('flavorTags', key)"
      >
        {{ label }}
      </button></view
    >
    <view class="row"
      ><label id="recipe-minAgeMonths" class="grow"
        >最低月龄<input v-model.number="recipe.minAgeMonths" type="number" /></label
      ><label id="recipe-cookMinutes" class="grow"
        >耗时（分钟）<input v-model.number="recipe.cookMinutes" type="number" /></label
    ></view>
    <view v-if="errors.minAgeMonths || errors.cookMinutes" class="danger">{{
      errors.minAgeMonths || errors.cookMinutes
    }}</view>
    <view class="row between"
      ><text>冷冻半成品</text
      ><switch :checked="recipe.isFrozenSemi" @change="recipe.isFrozenSemi = changedValue($event)"
    /></view>
    <view class="row between"
      ><text>支持藏菜</text
      ><switch
        :checked="recipe.supportsHiddenVeg"
        @change="recipe.supportsHiddenVeg = changedValue($event)"
    /></view>
    <label id="recipe-ingredients">食材 {{ recipe.isDraft ? '' : '*' }}</label>
    <view v-for="(item, index) in recipe.ingredients" :key="index" class="row">
      <input
        v-model="item.name"
        class="grow"
        maxlength="15"
        placeholder="食材名称"
        :class="{
          danger:
            !!item.name &&
            recipe.ingredients?.some((x, i) => i !== index && sameName(x.name, item.name)),
        }"
      />
      <input v-model="item.amount" class="grow" maxlength="32" placeholder="用量" />
      <button @tap="recipe.ingredients?.splice(index, 1)">移除</button>
    </view>
    <button @tap="addIngredient">添加食材</button
    ><view v-if="errors.ingredients" class="danger">{{ errors.ingredients }}</view>
    <label id="recipe-steps"
      >做法 {{ recipe.isDraft ? '' : '*'
      }}<textarea v-model="recipe.steps" maxlength="500" :class="{ danger: errors.steps }" /></label
    ><view v-if="errors.steps" class="danger">{{ errors.steps }}</view>
    <label id="recipe-babyPrepNotes"
      >宝宝处理细节<textarea
        v-model="recipe.babyPrepNotes"
        maxlength="200"
        placeholder="例如：去刺、切碎、少盐"
      /></label
    ><view v-if="errors.babyPrepNotes" class="danger">{{ errors.babyPrepNotes }}</view>
    <view class="row between"
      ><text>保存为待补全草稿</text
      ><switch :checked="recipe.isDraft" @change="recipe.isDraft = changedValue($event)"
    /></view>
  </view>
</template>
