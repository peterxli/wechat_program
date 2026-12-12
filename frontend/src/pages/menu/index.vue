<script setup lang="ts">
import { changedValue } from '../../events';
import { computed, ref } from 'vue';
import { api, type Schemas } from '../../api/client';
import {
  addDays,
  dateKey,
  makers,
  meals,
  mealTypes,
  monday,
  ratings,
  weekdays,
  dateAt,
} from '../../domain';
import { cached, cacheWrite, confirm, copy, shareFallback, toast, cacheRead } from '../../services';
import { OfflineError } from '../../transport';
import { openTab, useAction } from '../../page';
import { useSession } from '../../stores/session';
import TabPage from '../../components/TabPage.vue';
import Sheet from '../../components/Sheet.vue';
import Choice from '../../components/Choice.vue';
import AdultForm from '../../components/AdultForm.vue';
import FridgeClear from '../../components/FridgeClear.vue';
type Meal = Schemas['MealPlanDto'];
type Dish = Schemas['MealPlanDishDto'];
const session = useSession();
const { busy, run } = useAction();
const selected = ref(dateKey());
const week = ref(monday());
const dates = computed(() => Array.from({ length: 7 }, (_, i) => addDays(week.value, i)));
const range = ref<Schemas['MenuRangeResponse']>();
const view = ref('DAY');
const day = computed(() => range.value?.days.find((x) => x.planDate === selected.value));
const dayMeals = computed(() => day.value?.meals || []);
const tomorrow = addDays(dateKey(), 1);
const tomorrowBanner = computed(
  () =>
    new Date().getHours() >= 20 &&
    (range.value?.days.find((x) => x.planDate === tomorrow)?.hasPlan || tomorrowExists.value),
);
const tomorrowExists = ref(false);
const panel = ref('');
const activeMeal = ref<Meal>();
const activeDish = ref<Dish>();
const candidates = ref<Schemas['SwapCandidateDto'][]>([]);
const recipient = ref('');
const share = ref('');
const allDay = ref(false);
const instruction = ref('');
const preview = ref<Schemas['NlAdjustPreviewResponse']>();
const feedback = ref<(Schemas['MealFeedbackSaveRequest']['items'][number] & { selected: boolean })[]>(
  [],
);
const generation = ref('WEEK');
const generateDate = ref(addDays(monday(), 7));
const generateEnd = ref(addDays(generateDate.value, 6));
const prefer = ref(true);
const adult = ref<Schemas['AdultPreferenceDto']>({
  dinerCount: 2,
  dishCountRule: '2_3',
  includeStaple: false,
  flavorTags: [],
  tabooIngredients: [],
});
async function getRange(startDate: string, endDate: string) {
  return cached(
    session.familyKey + 'menu:' + startDate + ':' + endDate,
    () => api('/menus/range', 'GET', { query: { startDate, endDate } }),
    () => {
      session.offline = true;
    },
  );
}
async function load() {
  const start = week.value;
  try {
    const data = await getRange(start, addDays(start, 6));
    if (week.value === start) range.value = data;
  } catch (error) {
    if (!(error instanceof OfflineError)) throw error;
    const stored = cacheRead<Schemas['MenuRangeResponse']>(
      session.familyKey + 'menu:day:' + selected.value,
    );
    if (!stored) throw error;
    range.value = stored;
    session.offline = true;
  }
  if (!session.offline && range.value) {
    for (const item of range.value.days) {
      cacheWrite(session.familyKey + 'menu:day:' + item.planDate, { ...range.value, days: [item] });
      for (const meal of item.meals)
        for (const dish of [...meal.babyDishes, ...meal.adultDishes])
          cacheWrite(session.familyKey + 'dish:' + dish.id, dish);
    }
  }
  if (new Date().getHours() >= 20 && !session.offline && !dates.value.includes(tomorrow)) {
    tomorrowExists.value = (await getRange(tomorrow, tomorrow)).days.some((x) => x.hasPlan);
  }
}
const reload = openTab(load);
function go(date: string) {
  selected.value = date;
  const start = monday(date);
  if (week.value !== start) {
    week.value = start;
    range.value = undefined;
    void run(load);
  }
}
function jump(offset: number) {
  go(addDays(selected.value, offset * 7));
}
function detail(dish: Dish) {
  cacheWrite(session.familyKey + 'dish:' + dish.id, dish);
  uni.navigateTo({ url: '/pages/detail/index?dish=1&id=' + dish.id });
}
function close() {
  panel.value = '';
}
async function changed() {
  close();
  await load();
}
async function refreshConflict(latest: unknown) {
  const next = latest as Meal | undefined;
  if (next?.id && next.planDate && range.value) {
    range.value.days = range.value.days.map((d) =>
      d.planDate === next.planDate
        ? { ...d, meals: d.meals.map((m) => (m.id === next.id ? next : m)) }
        : d,
    );
  }
  close();
  await load();
}
function openGeneration() {
  generation.value = 'WEEK';
  generateDate.value = addDays(monday(), 7);
  generateEnd.value = addDays(generateDate.value, 6);
  prefer.value = true;
  if (session.family) adult.value = { ...session.family.adultPreference };
  panel.value = 'generate';
}
function generationScope(value: string) {
  generation.value = value;
  generateDate.value =
    value === 'TOMORROW' ? tomorrow : value === 'WEEK' ? addDays(monday(), 7) : selected.value;
  generateEnd.value = value === 'WEEK' ? addDays(generateDate.value, 6) : generateDate.value;
}
async function generate(mode: 'FILL_EMPTY' | 'OVERWRITE_ALL') {
  const days =
    Math.round((dateAt(generateEnd.value).getTime() - dateAt(generateDate.value).getTime()) / 86400000) +
    1;
  if (!session.writable || busy.value) return;
  if (!Number.isInteger(days) || days < 1 || days > 14 || generateDate.value < dateKey())
    return toast('请选择今天起连续 1–14 天');
  if (
    !Number.isInteger(adult.value.dinerCount) ||
    adult.value.dinerCount < 1 ||
    adult.value.dinerCount > 8
  )
    return toast('晚餐人数须为 1–8');
  session.subscribe();
  void run(async () => {
    const result = await api('/menus/generate', 'POST', {
      body: {
        startDate: generateDate.value,
        days,
        preferInventory: prefer.value,
        overwriteMode: mode,
        adultDinerCountOverride: adult.value.dinerCount,
        adultDishCountRuleOverride: adult.value.dishCountRule,
        adultIncludeStapleOverride: adult.value.includeStaple,
      },
    });
    toast('已生成 ' + result.generatedDays + ' 天菜单，晚餐已优先匹配一锅出并同步更新买菜清单');
    selected.value = generateDate.value;
    week.value = monday(selected.value);
    await changed();
  }, refreshConflict);
}
function checkGenerate() {
  void run(async () => {
    if (generateEnd.value < generateDate.value) return toast('结束日期不能早于开始日期');
    const existing = await getRange(generateDate.value, generateEnd.value);
    panel.value = existing.days.some((x) => x.hasPlan) ? 'overwrite' : 'confirmGenerate';
  });
}
function swap(meal: Meal, dish: Dish) {
  void run(async () => {
    activeMeal.value = meal;
    activeDish.value = dish;
    candidates.value = await api('/menus/dishes/{dishId}/swap-candidates', 'GET', {
      params: { dishId: dish.id },
    });
    panel.value = 'swap';
  });
}
function choose(recipeId: number) {
  void run(async () => {
    if (!session.writable || !activeDish.value || !activeMeal.value) return;
    await api('/menus/dishes/{dishId}/swap', 'POST', {
      params: { dishId: activeDish.value.id },
      body: { newRecipeId: recipeId, expectedVersion: activeMeal.value.version },
    });
    await changed();
  }, refreshConflict);
}
function whole(meal: Meal) {
  void run(async () => {
    if (!session.writable || !(await confirm('确定换整餐？'))) return;
    await api('/menus/meals/{mealPlanId}/swap-whole', 'POST', {
      params: { mealPlanId: meal.id },
      body: { expectedVersion: meal.version },
    });
    await changed();
  }, refreshConflict);
}
function adjust() {
  void run(async () => {
    if (!session.writable) return;
    if (instruction.value.trim().length < 2)
      return toast('请输入想调整的内容，例如「明晚大人不想吃主食，宝宝鱼换成牛肉」');
    preview.value = await api('/menus/nl-adjust/preview', 'POST', {
      body: { instruction: instruction.value.trim(), contextDate: selected.value },
    });
    panel.value = 'adjust';
  });
}
function apply() {
  void run(async () => {
    if (!session.writable || !preview.value) return;
    await api('/menus/nl-adjust/apply', 'POST', { body: { previewToken: preview.value.previewToken } });
    instruction.value = '';
    toast('已按你的要求调整菜单，买菜清单与转发文案已同步更新');
    await changed();
  }, refreshConflict);
}
function resolve() {
  void run(async () => {
    if (!session.writable || !(await confirm('一键替换本周未来菜单中有冲突的菜？'))) return;
    await api('/families/current/baby/resolve-conflicts', 'POST', { body: {} });
    await changed();
  }, refreshConflict);
}
const recipientFor = (meal: Meal) =>
  meal.mealType === 'LUNCH' ? '奶奶' : meal.mealType === 'DINNER' ? '阿姨' : '家人';
async function shareMeal(meal: Meal, label: string) {
  const local = shareFallback(meal, label);
  if (session.offline) return local;
  try {
    return (
      await api('/menus/meals/{mealPlanId}/share-text', 'GET', {
        params: { mealPlanId: meal.id },
        query: { recipientLabel: label },
      })
    ).text;
  } catch (error) {
    if (error instanceof OfflineError) return local;
    throw error;
  }
}
function openShare(meal?: Meal, label?: string) {
  void run(async () => {
    activeMeal.value = meal;
    allDay.value = !meal;
    recipient.value = label || (meal ? recipientFor(meal) : '家人');
    share.value = meal
      ? await shareMeal(meal, recipient.value)
      : (await Promise.all(dayMeals.value.map((x) => shareMeal(x, recipient.value)))).join('\n\n');
    panel.value = 'share';
  });
}
function copyShare() {
  session.subscribe();
  const meal = activeMeal.value;
  copy(
    share.value,
    '已复制完整版' +
      (allDay.value ? '全天' : meal ? meals[meal.mealType] : '') +
      '菜单，快去微信发给' +
      recipient.value +
      '吧',
  );
}
function openFeedback(meal: Meal) {
  activeMeal.value = meal;
  feedback.value = [...meal.babyDishes, ...meal.adultDishes].map((d) => ({
    dishId: d.id,
    dinerTarget: d.dinerTarget,
    rating: d.feedback?.rating || 'NORMAL',
    remark: d.feedback?.remark || '',
    selected: !!d.feedback,
  }));
  panel.value = 'feedback';
}
function saveFeedback() {
  if (!session.writable || busy.value) return;
  session.subscribe();
  void run(async () => {
    if (!activeMeal.value) return;
    const items = feedback.value
      .filter((x) => x.selected)
      .map(({ dishId, dinerTarget, rating, remark }) => ({ dishId, dinerTarget, rating, remark }));
    if (!items.length) return toast('请至少选择一道菜的反馈');
    await api('/menus/meals/{mealPlanId}/feedback', 'PUT', {
      params: { mealPlanId: activeMeal.value.id },
      body: { items },
    });
    toast('已记录反馈，下次排餐会更懂宝宝和大人的口味');
    await changed();
  }, refreshConflict);
}
</script>
<template>
  <TabPage current="menu" @retry="reload">
    <view class="row between"
      ><view class="title">{{ session.family?.name || '家庭菜单' }}</view
      ><text class="chip">宝宝 {{ range?.babyAgeLabel || session.family?.baby.ageLabel }}</text></view
    >
    <view v-if="session.writable" class="row">
      <button class="primary" @tap="openGeneration">一键排餐</button
      ><button @tap="panel = 'fridge'">清冰箱</button>
    </view>
    <view v-if="tomorrowBanner" class="banner"
      ><button
        @tap="
          go(tomorrow);
          view = 'DAY';
        "
      >
        查看并转发明日菜单
      </button></view
    >
    <view v-if="range?.conflictCount" class="banner danger row between">
      <text>{{ range.conflictCount }} 道菜命中宝宝过敏原或绝对不吃</text
      ><button v-if="session.writable" class="danger" :disabled="busy" @tap="resolve">一键替换</button>
    </view>
    <view
      v-if="range?.lowReminderQuota && session.writable"
      class="banner warn"
      @tap="session.subscribe()"
      >晚间提醒次数即将用完，点此一键续订以保持每日 20:30 准时提醒</view
    >
    <view class="card calendar">
      <view class="row between"
        ><button aria-label="上一周" @tap="jump(-1)">‹</button
        ><text>{{ dates[0] }} 至 {{ dates[6] }}</text
        ><button aria-label="下一周" @tap="jump(1)">›</button></view
      >
      <view class="days">
        <button
          v-for="date in dates"
          :key="date"
          :class="{ selected: selected === date }"
          @tap="go(date)"
        >
          <text>{{ weekdays[dateAt(date).getDay()].slice(1) }}</text
          ><text>{{ date.slice(-2) }}</text>
          <text
            class="dot"
            :class="{ red: range?.days.find((x) => x.planDate === date)?.hasConflict }"
            v-if="range?.days.find((x) => x.planDate === date)?.hasPlan"
            >●</text
          >
        </button>
      </view>
    </view>
    <Choice label="" :options="{ DAY: '日视图', WEEK: '周总览' }" v-model="view" />
    <scroll-view v-if="view === 'WEEK'" scroll-x>
      <view class="weekgrid">
        <view></view
        ><view
          v-for="date in dates"
          :key="date"
          @tap="
            go(date);
            view = 'DAY';
          "
          >{{ date.slice(5) }}</view
        >
        <template v-for="kind in mealTypes" :key="kind">
          <view>{{ meals[kind] }}</view>
          <view
            v-for="date in dates"
            :key="date"
            @tap="
              go(date);
              view = 'DAY';
            "
            >{{
              range?.days
                .find((d) => d.planDate === date)
                ?.meals.find((x) => x.mealType === kind)
                ?.babyDishes.map((x) => x.name)
                .join('、') || '—'
            }}</view
          >
        </template>
      </view>
    </scroll-view>
    <template v-else>
      <view v-if="dayMeals.length" class="row"><button @tap="openShare()">复制全天菜单</button></view>
      <view v-else class="card"
        ><view class="subtitle">这一天还没有安排菜单</view
        ><view v-if="session.writable">点右上角「一键排餐」排好一周，或试试「清冰箱」</view></view
      >
      <view v-for="kind in mealTypes" :key="kind" class="card">
        <view class="row between"
          ><text class="subtitle">{{ meals[kind] }}</text
          ><text class="chip">{{
            dayMeals.find((m) => m.mealType === kind)?.makerLabel || makers[kind]
          }}</text></view
        >
        <template v-for="meal in dayMeals.filter((m) => m.mealType === kind)" :key="meal.id">
          <view v-if="meal.sharedIngredients.length" class="chip"
            >一锅出 / 共用食材：{{ meal.sharedIngredients.join('、') }}</view
          >
          <template v-for="target in kind === 'DINNER' ? ['BABY', 'ADULT'] : ['BABY']" :key="target">
            <view v-if="kind === 'DINNER'" class="subtitle dinner">{{
              target === 'BABY'
                ? '宝宝饭'
                : '大人饭 · ' + (meal.adultIncludeStaple ? '含主食' : '不用做主食')
            }}</view>
            <view
              v-for="dish in target === 'BABY' ? meal.babyDishes : meal.adultDishes"
              :key="dish.id"
              class="dish"
              :class="{ danger: dish.conflictReasons.length }"
            >
              <view class="row" @tap="detail(dish)">
                <image v-if="dish.imageUrl" class="thumbnail" :src="dish.imageUrl" mode="aspectFill" />
                <view class="grow"
                  ><view class="dish-title">{{ dish.name }}</view
                  ><view>{{
                    dish.ingredients
                      .map((i) => i.name)
                      .slice(0, 3)
                      .join('、')
                  }}</view></view
                >
                <text class="chip">做法 ›</text>
              </view>
              <view class="row"
                ><text v-if="dish.isFrozenSemi" class="chip">冷冻半成品</text
                ><text v-for="tag in dish.inventoryTags" :key="tag" class="chip">{{ tag }}</text
                ><text v-if="dish.hiddenMatchedIngredients.length" class="chip"
                  >已藏入：{{ dish.hiddenMatchedIngredients.join('、') }}</text
                ><text v-if="dish.feedback" class="chip">{{ ratings[dish.feedback.rating] }}</text></view
              >
              <view v-if="dish.conflictReasons.length">{{ dish.conflictReasons.join('、') }}</view>
              <button v-if="session.writable" :disabled="busy" @tap="swap(meal, dish)">换一换</button>
            </view>
          </template>
          <view v-if="meal.aiDisclaimer" class="muted">{{ meal.aiDisclaimer }}</view>
          <view class="row">
            <button @tap="openShare(meal)">
              {{ kind === 'LUNCH' ? '复制发奶奶' : kind === 'DINNER' ? '复制发阿姨' : '复制菜单' }}
            </button>
            <template v-if="session.writable"
              ><button @tap="whole(meal)">换整餐</button
              ><button @tap="openFeedback(meal)">记反馈</button></template
            >
          </view>
        </template>
        <view v-if="!dayMeals.some((m) => m.mealType === kind)" class="muted">待排餐</view>
      </view>
    </template>
    <view v-if="session.writable" class="adjust row">
      <input
        v-model="instruction"
        maxlength="200"
        class="grow"
        placeholder="输入一句大白话调整菜单…"
        @confirm="adjust"
      />
      <button
        aria-label="语音录入"
        @tap="toast('语音录入将在V1.1开放，当前可直接打字或使用手机输入法语音转文字')"
      >
        语音
      </button>
      <button class="primary" :disabled="busy" @tap="adjust">预览</button>
    </view>
    <FridgeClear
      v-if="panel === 'fridge' && session.writable"
      :selected-date="selected"
      @close="close"
      @saved="
        panel = '';
        go($event);
        run(load);
      "
    />
    <Sheet v-if="panel === 'generate'" title="一键排餐" @close="close">
      <Choice
        label="排餐范围"
        :options="{ WEEK: '下周一至周日', TOMORROW: '仅明天', CUSTOM: '自定义日期' }"
        :model-value="generation"
        @update:model-value="generationScope"
      />
      <template v-if="generation === 'CUSTOM'">
        <picker
          mode="date"
          :start="dateKey()"
          :value="generateDate"
          @change="
            generateDate = String($event.detail.value);
            if (generateEnd < generateDate) generateEnd = generateDate;
          "
          ><view class="field">开始：{{ generateDate }}</view></picker
        >
        <picker
          mode="date"
          :start="generateDate"
          :value="generateEnd"
          @change="generateEnd = String($event.detail.value)"
          ><view class="field">结束：{{ generateEnd }}</view></picker
        >
      </template>
      <view v-else>{{ generateDate }} 至 {{ generateEnd }}</view>
      <view class="row between"
        ><text>优先消耗现有库存</text><switch :checked="prefer" @change="prefer = changedValue($event)"
      /></view>
      <AdultForm v-model="adult" compact />
      <button class="primary" :disabled="busy" @tap="checkGenerate">开始生成</button>
    </Sheet>
    <Sheet
      v-if="panel === 'overwrite' || panel === 'confirmGenerate'"
      title="确认排餐"
      @close="panel = 'generate'"
    >
      <view v-if="panel === 'overwrite'"
        >{{ generateDate }} 至 {{ generateEnd }} 已有排餐，是否重新生成覆盖？也可仅填充空白日期。</view
      >
      <view class="row"
        ><button class="primary" :disabled="busy" @tap="generate('FILL_EMPTY')">
          {{ panel === 'overwrite' ? '仅填充空白日期' : '生成菜单' }}</button
        ><button
          v-if="panel === 'overwrite'"
          class="danger"
          :disabled="busy"
          @tap="generate('OVERWRITE_ALL')"
        >
          全部重排
        </button></view
      >
    </Sheet>
    <Sheet v-if="panel === 'swap'" title="换一道菜" @close="close">
      <view v-if="!candidates.length">暂无符合条件的替换菜</view>
      <view v-for="item in candidates" :key="item.recipe.id" class="card row between"
        ><view
          ><view class="dish-title">{{ item.recipe.name }}</view
          ><text>{{ item.reasonTags.join('、') }}</text
          ><view v-if="item.preservesOnePot" class="chip">保留一锅出</view></view
        ><button :disabled="busy" @tap="choose(item.recipe.id)">替换</button></view
      >
    </Sheet>
    <Sheet v-if="panel === 'adjust' && preview" title="调整预览" @close="close">
      <view>{{ preview.parsedIntentSummary }}</view>
      <view v-for="diff in preview.diffs" :key="diff.planDate + diff.mealType" class="card">
        <view>{{ diff.planDate }} {{ meals[diff.mealType] }}</view
        ><view>改前：{{ diff.beforeSummary }}</view
        ><view>改后：{{ diff.afterSummary }}</view>
        <view>共用食材：{{ diff.afterMeal.sharedIngredients.join('、') || '无' }}</view>
        <view
          >新增待购：{{ diff.addedGroceries.join('、') || '无' }}；移除待购：{{
            diff.removedGroceries.join('、') || '无'
          }}</view
        >
      </view>
      <button class="primary" :disabled="busy || !preview.diffs.length" @tap="apply">确认应用</button>
    </Sheet>
    <Sheet v-if="panel === 'share'" title="完整版菜单预览" @close="close">
      <view class="row"
        ><button :class="{ selected: recipient === '奶奶' }" @tap="openShare(activeMeal, '奶奶')">
          发奶奶</button
        ><button :class="{ selected: recipient === '阿姨' }" @tap="openShare(activeMeal, '阿姨')">
          发阿姨
        </button></view
      >
      <textarea v-model="share" :maxlength="-1" class="share" />
      <button class="primary" :disabled="!share.trim()" @tap="copyShare">一键复制</button>
    </Sheet>
    <Sheet v-if="panel === 'feedback'" title="记反馈" @close="close">
      <template v-for="target in ['BABY', 'ADULT']" :key="target">
        <view v-if="feedback.some((x) => x.dinerTarget === target)" class="subtitle">{{
          target === 'BABY' ? '宝宝的菜' : '大人的菜'
        }}</view>
        <view
          v-for="item in feedback.filter((x) => x.dinerTarget === target)"
          :key="item.dishId"
          class="card"
        >
          <view>{{
            [...(activeMeal?.babyDishes || []), ...(activeMeal?.adultDishes || [])].find(
              (d) => d.id === item.dishId,
            )?.name
          }}</view>
          <Choice
            label=""
            :options="ratings"
            :model-value="item.selected ? item.rating : ''"
            @update:model-value="
              item.rating = $event as Schemas['FeedbackRating'];
              item.selected = true;
            "
          />
          <input v-model="item.remark" maxlength="120" placeholder="写一句备注（可选）" />
        </view>
      </template>
      <button class="primary" :disabled="busy" @tap="saveFeedback">保存反馈</button>
    </Sheet>
  </TabPage>
</template>
<style scoped>
.calendar {
  margin-top: 20rpx;
}
.days {
  display: grid;
  grid-template-columns: repeat(7, 1fr);
  gap: 6rpx;
  margin-top: 12rpx;
}
.days button {
  flex-direction: column;
  position: relative;
  padding: 4rpx 0 16rpx;
  min-width: 0;
}
.dot {
  position: absolute;
  bottom: 2rpx;
  color: #187043;
  font-size: 15rpx;
}
.dot.red {
  color: #e03131;
}
.weekgrid {
  min-width: 1000rpx;
  display: grid;
  grid-template-columns: repeat(8, 1fr);
  gap: 2rpx;
  background: #e6e3d7;
}
.weekgrid view {
  background: #fffdf8;
  padding: 10rpx;
  font-size: 26rpx;
}
.dish {
  border-top: 1px solid #e8e3d8;
  padding: 18rpx 0;
}
.dinner {
  margin: 12rpx 0;
}
.adjust {
  position: sticky;
  bottom: calc(110rpx + env(safe-area-inset-bottom));
  background: #fffdf8;
  padding: 8rpx 12rpx;
  border-radius: 20rpx;
  z-index: 10;
}
.share {
  height: 45vh;
}
</style>
