<script setup lang="ts">
import { computed, ref } from 'vue';
import { api, type Schemas } from '../api/client';
import { addDays, adoption, dateKey, meals, stock } from '../domain';
import { confirm, toast } from '../services';
import { useAction } from '../page';
import { useSession } from '../stores/session';
import Sheet from './Sheet.vue';
import Choice from './Choice.vue';
const emit = defineEmits<{ close: []; saved: [string] }>();
const props = defineProps<{ selectedDate?: string }>();
const session = useSession();
const { busy, run } = useAction();
const items = ref<Schemas['InventoryItemDto'][]>([]);
const names = ref<string[]>([]);
const options = ref<Schemas['FridgeClearOptionDto'][]>([]);
const searched = ref(false);
const scope = ref<Schemas['FridgeClearOptionDto']['scope']>('TONIGHT_DINNER_WITH_ADULT');
const meal = ref<Schemas['MealType']>('DINNER');
const day = ref(props.selectedDate || dateKey());
const target = computed(() =>
  scope.value === 'SINGLE_MEAL'
    ? day.value
    : scope.value === 'TOMORROW_FULL_DAY'
      ? addDays(dateKey(), 1)
      : dateKey(),
);
void run(async () => {
  items.value = (await api('/inventory', 'GET'))
    .filter((x) => x.status !== 'OUT')
    .sort((a, b) => Number(b.status === 'LOW') - Number(a.status === 'LOW'));
  names.value = items.value.map((x) => x.displayName);
});
function recommend() {
  void run(async () => {
    if (!names.value.length) return toast('请至少选择一种库存食材');
    searched.value = false;
    options.value = await api('/menus/fridge-clear/recommend', 'POST', {
      body: {
        ingredientNames: names.value,
        scope: scope.value,
        targetMealType: scope.value === 'SINGLE_MEAL' ? meal.value : undefined,
      },
    });
    searched.value = true;
  });
}
function adopt(option: Schemas['FridgeClearOptionDto']) {
  void run(async () => {
    const extra =
      option.scope === 'SINGLE_MEAL' && option.mealSlots[0]?.mealType === 'DINNER'
        ? '（单餐模式会覆盖当晚原有晚餐安排）'
        : '';
    if (!session.writable || !(await confirm('将方案加入 ' + target.value + ' 对应餐次？' + extra))) return;
    const result = await api('/menus/fridge-clear/adopt', 'POST', {
      body: adoption(option, target.value),
    });
    toast(
      '已将清冰箱方案加入 ' +
        target.value +
        ' ' +
        result.adoptedMeals.map((x) => meals[x.mealType]).join('、'),
    );
    emit('saved', target.value);
  });
}
</script>
<template>
  <Sheet title="清冰箱" @close="$emit('close')">
    <view class="row"
      ><button
        v-for="item in items"
        :key="item.id"
        :class="{ selected: names.includes(item.displayName), warn: item.status === 'LOW' }"
        @tap="
          names = names.includes(item.displayName)
            ? names.filter((x) => x !== item.displayName)
            : [...names, item.displayName];
          options = [];
          searched = false;
        "
      >
        {{ item.displayName }} · {{ stock[item.status] }}
      </button></view
    >
    <view v-if="!items.length && !busy" class="card">家里库存还是空的</view>
    <Choice
      label="适用范围"
      :options="{
        SINGLE_MEAL: '单餐',
        TOMORROW_FULL_DAY: '明日全天',
        TONIGHT_DINNER_WITH_ADULT: '今晚晚餐含大人',
      }"
      :model-value="scope"
      @update:model-value="
        scope = $event as typeof scope;
        options = [];
        searched = false;
      "
    />
    <template v-if="scope === 'SINGLE_MEAL'"
      ><picker
        mode="date"
        :start="dateKey()"
        :value="day"
        @change="
          day = String($event.detail.value);
          options = [];
        "
        ><view class="field">{{ day }}</view></picker
      ><Choice
        label="餐次"
        :options="meals"
        :model-value="meal"
        @update:model-value="
          meal = $event as Schemas['MealType'];
          options = [];
        "
    /></template>
    <button class="primary" :disabled="busy || !names.length" @tap="recommend">生成清冰箱菜谱</button>
    <view v-if="searched && !busy && !options.length" class="card muted">
      暂未匹配到含所选食材且符合宝宝红线的菜谱，建议多选几种常见食材或补充自家菜谱
    </view>
    <view v-for="option in options" :key="option.optionId" class="card">
      <view class="subtitle">{{ option.title }}</view
      ><view>消耗库存：{{ option.matchedInventory.join('、') }}</view>
      <view v-for="slot in option.mealSlots" :key="slot.mealType" class="divider">
        <view>{{ meals[slot.mealType] }}</view
        ><view>宝宝：{{ slot.babyRecipes.map((x) => x.name).join('、') }}</view>
        <view v-if="slot.adultRecipes.length"
          >大人：{{ slot.adultRecipes.map((x) => x.name).join('、') }}</view
        >
        <view v-if="slot.sharedIngredients.length" class="chip"
          >共用食材：{{ slot.sharedIngredients.join('、') }}</view
        >
      </view>
      <button :disabled="busy" @tap="adopt(option)">采纳到菜单</button>
    </view>
  </Sheet>
</template>
