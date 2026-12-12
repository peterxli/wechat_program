<script setup lang="ts">
import { ref } from 'vue';
import { onLoad } from '@dcloudio/uni-app';
import { api, type Schemas } from '../../api/client';
import { useSession } from '../../stores/session';
import { cached, cacheRead, present, toast } from '../../services';
import DishDetail from '../../components/DishDetail.vue';
import AddRecipe from '../../components/AddRecipe.vue';
const session = useSession();
const dish = ref<Schemas['RecipeDto'] | Schemas['MealPlanDishDto']>();
const schedule = ref(false);
onLoad(async (options) => {
  try {
    if (!(await session.refresh()) || !session.user?.hasFamily) return;
    const id = Number(options?.id);
    if (options?.dish) dish.value = cacheRead(session.familyKey + 'dish:' + id);
    else
      dish.value = await cached(
        session.familyKey + 'recipe:' + id,
        () => api('/recipes/{id}', 'GET', { params: { id } }),
        () => {
          session.offline = true;
        },
      );
  } catch (error) {
    present(error);
  }
});
</script>
<template>
  <view class="page" :class="{ elder: session.elder }">
    <DishDetail v-if="dish" :dish="dish" />
    <view v-else class="card">暂无可查看的做法</view>
    <button
      v-if="session.writable && dish && 'isDraft' in dish && !dish.isDraft"
      class="primary"
      @tap="schedule = true"
    >
      加入菜单
    </button>
    <AddRecipe
      v-if="schedule && dish && 'isDraft' in dish"
      :recipe-id="dish.id"
      :default-diner="dish.targetAudience === 'ADULT_ONLY' ? 'ADULT' : 'BABY'"
      @close="schedule = false"
      @saved="
        schedule = false;
        toast('已加入菜单');
      "
    />
  </view>
</template>
