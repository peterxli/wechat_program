<script setup lang="ts">
import { reactive } from 'vue';
import { groups, moveTag, sameName, split, type TagGroup, type Tags } from '../domain';
import { confirm, toast } from '../services';
const props = defineProps<{ modelValue: Tags }>();
const emit = defineEmits<{ 'update:modelValue': [Tags] }>();
const keys = Object.keys(groups) as TagGroup[];
const input = reactive({ allergens: '', bannedIngredients: '', hiddenIngredients: '' });
async function add(group: TagGroup) {
  let next = props.modelValue;
  for (const name of split(input[group])) {
    if (name.length > 15) {
      toast('食材名不能超过 15 字');
      return;
    }
    const previous = keys.find((key) => key !== group && next[key].some((x) => sameName(x, name)));
    if (
      previous &&
      !(await confirm('「' + name + '」已在「' + groups[previous] + '」中，是否移动至当前分组？'))
    )
      continue;
    next = moveTag(next, group, name);
  }
  input[group] = '';
  emit('update:modelValue', next);
}
</script>
<template>
  <view v-for="group in keys" :key="group">
    <label>{{ groups[group] }}</label>
    <view v-if="group === 'allergens' && !modelValue.allergens.length" class="muted"
      >当前暂无过敏原；如宝宝出现新过敏食材，可随时添加，排餐会自动 100% 避开</view
    >
    <view v-if="group === 'hiddenIngredients'" class="muted"
      >这里的食材不会单独做主菜，但允许切碎藏进鸡蛋饼、肉丸、馄饨等做法里</view
    >
    <view class="row"
      ><button
        v-for="name in modelValue[group]"
        :key="name"
        @tap="
          $emit('update:modelValue', {
            ...modelValue,
            [group]: modelValue[group].filter((x) => x !== name),
          })
        "
      >
        {{ name }} ×
      </button></view
    >
    <view class="row"
      ><input v-model="input[group]" class="grow" placeholder="添加食材" @confirm="add(group)" /><button
        @tap="add(group)"
      >
        添加
      </button></view
    >
  </view>
</template>
