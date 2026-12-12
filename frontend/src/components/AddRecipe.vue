<script setup lang="ts">
import { ref } from 'vue';
import Sheet from './Sheet.vue';
import Choice from './Choice.vue';
import { dateKey, diners, meals } from '../domain';
import { api, type Schemas } from '../api/client';
import { useAction } from '../page';
import { useSession } from '../stores/session';
const props = withDefaults(
  defineProps<{ recipeId: number; defaultDiner?: Schemas['DinerTarget']; defaultDate?: string }>(),
  { defaultDiner: 'BABY' },
);
const emit = defineEmits<{ close: []; saved: [] }>();
const date = ref(props.defaultDate || dateKey());
const diner = ref(props.defaultDiner);
const meal = ref<Schemas['MealType']>('DINNER');
const session = useSession();
const { busy, run } = useAction();
function save() {
  void run(async () => {
    if (!session.writable) return;
    await api('/menus/add-recipe', 'POST', {
      body: {
        recipeId: props.recipeId,
        planDate: date.value,
        mealType: diner.value === 'ADULT' ? 'DINNER' : meal.value,
        dinerTarget: diner.value,
      },
    });
    emit('saved');
  });
}
</script>
<template>
  <Sheet title="加入菜单" @close="$emit('close')">
    <label
      >日期<picker
        mode="date"
        :value="date"
        :start="dateKey()"
        @change="date = String($event.detail.value)"
        ><view class="field">{{ date }}</view></picker
      ></label
    >
    <Choice
      label="用餐对象"
      :options="diners"
      :model-value="diner"
      @update:model-value="diner = $event as Schemas['DinerTarget']"
    />
    <Choice
      v-if="diner === 'BABY'"
      label="餐次"
      :options="meals"
      :model-value="meal"
      @update:model-value="meal = $event as Schemas['MealType']"
    />
    <view v-else>大人仅安排晚餐</view>
    <button class="primary" :disabled="busy" @tap="save">确认加入</button>
  </Sheet>
</template>
