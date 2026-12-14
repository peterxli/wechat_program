<script setup lang="ts">
import FoodImage from "../../components/FoodImage.vue";
import StateBlock from "../../components/StateBlock.vue";
import LineIcon from "../../components/LineIcon.vue";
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
import { cached, cacheWrite, confirm, copy, present, renew, shareFallback, toast, cacheRead } from '../../services';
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
const tomorrow = computed(() => addDays(dateKey(), 1));
const tomorrowBanner = computed(
  () =>
    new Date().getHours() >= 20 &&
    (range.value?.days.find((x) => x.planDate === tomorrow.value)?.hasPlan || tomorrowExists.value),
);
const hasRuleFallback = computed(() => dayMeals.value.some((m) => m.planSource === 'RULE_FALLBACK'));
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
    session.useCached,
  );
}
let loadSeq = 0;
async function load() {
  const seq = ++loadSeq;
  const start = week.value;
  try {
    const data = await getRange(start, addDays(start, 6));
    if (seq !== loadSeq) return;
    if (week.value === start) range.value = data;
  } catch (error) {
    if (seq !== loadSeq) return;
    if (!(error instanceof OfflineError)) throw error;
    const stored = cacheRead<Schemas['MenuRangeResponse']>(
      session.familyKey + 'menu:day:' + selected.value,
    );
    if (!stored) throw error;
    range.value = stored;
    session.useCached(cacheRead<number>(session.familyKey + 'menu:day:' + selected.value + ':cached-at'));
  }
  if (!session.offline && range.value) {
    for (const item of range.value.days) {
      cacheWrite(session.familyKey + 'menu:day:' + item.planDate, { ...range.value, days: [item] });
      for (const meal of item.meals)
        for (const dish of [...meal.babyDishes, ...meal.adultDishes])
          cacheWrite(session.familyKey + 'dish:' + dish.id, dish);
    }
  }
  if (new Date().getHours() >= 20 && !session.offline && !dates.value.includes(tomorrow.value)) {
    const t = tomorrow.value;
    tomorrowExists.value = (await getRange(t, t)).days.some((x) => x.hasPlan);
  }
}
const reload = openTab(load);
const compactMeals = { BREAKFAST: '早', AM_SNACK: '加', LUNCH: '午', PM_SNACK: '加', DINNER: '晚' };
const mealClocks: Record<Schemas['MealType'], string> = {
  BREAKFAST: '08:00',
  AM_SNACK: '10:30',
  LUNCH: '12:00',
  PM_SNACK: '15:30',
  DINNER: '18:00',
};
const babyName = computed(() => session.family?.baby.nickname || '小宝');
const ageLabel = computed(() => range.value?.babyAgeLabel || session.family?.baby.ageLabel || '');
const dinnerMeal = computed(() => dayMeals.value.find((m) => m.mealType === 'DINNER'));
const heroShared = computed(() => dinnerMeal.value?.sharedIngredients || []);
const frozenTipNames = computed(() =>
  Array.from(
    new Set(
      dayMeals.value
        .flatMap((m) => [...m.babyDishes, ...m.adultDishes])
        .filter((d) => d.isFrozenSemi)
        .map((d) => d.name),
    ),
  ).slice(0, 2),
);
const mealTone = (kind: Schemas['MealType']) =>
  kind === 'BREAKFAST'
    ? 'mc-breakfast'
    : kind === 'LUNCH'
      ? 'mc-lunch'
      : kind === 'DINNER'
        ? 'mc-dinner'
        : 'mc-snack';
const dotTone = (kind: Schemas['MealType']) =>
  kind === 'BREAKFAST'
    ? 'dot-breakfast'
    : kind === 'LUNCH'
      ? 'dot-lunch'
      : kind === 'DINNER'
        ? 'dot-dinner'
        : 'dot-snack';
function goTab(key: string) {
  uni.switchTab({ url: '/pages/' + key + '/index' });
}
function openWeeklyReview() {
  session.pendingPanel = 'review';
  uni.switchTab({ url: '/pages/family/index' });
}
function tapReminderBanner() {
  if (!session.writable || !session.user) return;
  const tpl = session.user.reminderTemplates;
  if (!tpl.dailySyncTemplateId && !tpl.weeklyPlanTemplateId) {
    toast('当前尚未配置微信提醒模板');
    return;
  }
  void run(async () => {
    const ok = await renew(tpl);
    if (ok) {
      toast('已续订微信提醒');
      await load();
    } else {
      toast('请在微信小程序内完成订阅授权');
    }
  });
}
function weekMeal(date: string, kind: Schemas['MealType']) {
  return range.value?.days.find(day => day.planDate === date)?.meals.find(meal => meal.mealType === kind);
}
function weekMark(date: string, kind: Schemas['MealType']) {
  const meal = weekMeal(date, kind);
  if (!meal) return 'week-empty';
  const dishes = [...meal.babyDishes, ...meal.adultDishes];
  if (dishes.some(dish => dish.conflictReasons.length)) return 'week-conflict';
  const names = new Set(dishes.filter(dish => !dish.isFrozenSemi).map(dish => dish.name));
  const nearby = [-2, -1, 1, 2].map(offset => weekMeal(addDays(date, offset), kind));
  if (nearby.some(other => other?.babyDishes.concat(other.adultDishes).some(dish => names.has(dish.name)))) return 'week-duplicate';
  return '';
}
function go(date: string) {
  selected.value = date;
  const start = monday(date);
  if (week.value !== start) {
    week.value = start;
    range.value = undefined;
    void load().catch(present);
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
    value === 'TOMORROW' ? tomorrow.value : value === 'WEEK' ? addDays(monday(), 7) : selected.value;
  generateEnd.value = value === 'WEEK' ? addDays(generateDate.value, 6) : generateDate.value;
}
function validateGenerationParams() {
  if (generateEnd.value < generateDate.value) {
    toast('结束日期不能早于开始日期');
    return null;
  }
  const days =
    Math.round((dateAt(generateEnd.value).getTime() - dateAt(generateDate.value).getTime()) / 86400000) +
    1;
  if (!Number.isInteger(days) || days < 1 || days > 14 || generateDate.value < dateKey()) {
    toast('请选择今天起连续 1–14 天');
    return null;
  }
  if (
    !Number.isInteger(adult.value.dinerCount) ||
    adult.value.dinerCount < 1 ||
    adult.value.dinerCount > 8
  ) {
    toast('晚餐人数须为 1–8');
    return null;
  }
  return days;
}
async function generate(mode: 'FILL_EMPTY' | 'OVERWRITE_ALL') {
  if (!session.writable || busy.value) return;
  const days = validateGenerationParams();
  if (!days) return;
  session.subscribe();
  void run(async () => {
    try {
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
    } catch (error) {
      close();
      throw error;
    }
  }, refreshConflict);
}
function checkGenerate() {
  if (!validateGenerationParams()) return;
  void run(async () => {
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
  <TabPage current="menu" :dock="session.writable" @retry="reload">
    <view class="hero-greet row between">
      <view class="grow">
        <view class="eyebrow">BABY DAILY MENU · {{ session.family?.name }}</view>
        <view class="title hero-hello">{{ session.elder ? '今日做法' : '今天，给' }}<text v-if="!session.elder" class="hero-accent">{{ babyName }}</text>{{ session.elder ? '' : '吃点什么' }}</view>
        <view class="muted">宝宝 {{ ageLabel }} · {{ weekdays[dateAt(selected).getDay()] }} · {{ selected.slice(5) }}</view>
      </view>
      <view v-if="!session.elder" class="hero-stamp" aria-hidden="true">
        <text class="stamp-char">食</text>
        <text class="stamp-sub">{{ ageLabel.slice(0, 5) || '食谱' }}</text>
      </view>
    </view>

    <view class="today-hero" :class="{ 'is-elder': session.elder }">
      <view class="today-hero-top row between">
        <view class="today-date-wrap">
          <text class="today-day-num numeric">{{ selected.slice(-2) }}</text>
          <view class="today-date-meta">
            <text>{{ Number(selected.slice(5, 7)) }}月 · {{ weekdays[dateAt(selected).getDay()] }}</text>
            <text>{{ dayMeals.length ? '已排 ' + dayMeals.length + ' 餐' : '今日待排餐' }}</text>
          </view>
        </view>
        <view
          class="today-hero-pill"
          @tap="!dinnerMeal && session.writable && openGeneration()"
        >
          <text class="hero-pill-k">{{ heroShared.length ? '今晚一锅出共用' : '宝宝每日食谱' }}</text>
          <text class="hero-pill-v">{{
            heroShared.length
              ? heroShared.join(' · ')
              : dinnerMeal?.babyDishes[0]?.name || (session.writable ? '点击一键排餐' : '暂未排餐')
          }}</text>
        </view>
      </view>
      <view class="today-hero-tip">
        <text>✦</text>
        <text class="grow">{{
          frozenTipNames.length
            ? '备料小贴士：' + frozenTipNames.join('、') + '为冷冻半成品，记得提前取出回温'
            : heroShared.length
              ? '一锅出省心备菜：宝宝与大人晚餐已自动共用核心食材'
              : '支持一键排好一周五餐，或按冰箱现有食材清冰箱搭配'
        }}</text>
      </view>
      <view v-if="session.writable" class="today-hero-actions row">
        <button class="hero-btn-solid" @tap="openGeneration">✦ 一键排餐</button>
        <button class="hero-btn-ghost" @tap="panel = 'fridge'">清冰箱</button>
      </view>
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
      @tap="tapReminderBanner"
      >晚间提醒次数即将用完，点此一键续订以保持每日 20:30 准时提醒</view
    >
    <view class="card calendar" :class="{ 'is-elder': session.elder }">
      <view class="row between"
        ><button aria-label="上一周" @tap="jump(-1)">‹</button
        ><text>{{ dates[0] }} 至 {{ dates[6] }}</text
        ><button aria-label="下一周" @tap="jump(1)">›</button></view
      >
      <view class="days">
        <button
          v-for="date in dates"
          :key="date"
          :class="{ 'day-selected': selected === date }"
          @tap="go(date)"
        >
          <text>{{ weekdays[dateAt(date).getDay()].slice(1) }}</text
          ><text class="numeric">{{ date.slice(-2) }}</text>
          <text
            class="dot"
            :class="{ red: range?.days.find((x) => x.planDate === date)?.hasConflict }"
            v-if="range?.days.find((x) => x.planDate === date)?.hasPlan"
            ></text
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
          >{{ weekdays[dateAt(date).getDay()].slice(1) }}</view
        >
        <template v-for="kind in mealTypes" :key="kind">
          <view :aria-label="meals[kind]">{{ compactMeals[kind] }}</view>
          <view
            v-for="date in dates"
            :key="date"
            :class="weekMark(date, kind)"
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
      <view class="row"><text class="chip warn">3 天内重样</text><text class="chip danger">红线冲突</text><text class="chip plain">未排餐</text></view>
    </scroll-view>
    <template v-else>
      <view v-if="dayMeals.length" class="row"><button @tap="openShare()">复制全天菜单</button></view>
      <view v-if="hasRuleFallback" class="banner info">智能排餐暂时不可用，已按家里的规则排好，可以照常使用</view>
      <StateBlock v-else-if="!range" loading />
      <StateBlock v-else title="这一天还没有安排菜单" icon="menu"
        :description="session.writable ? '点上方「一键排餐」排好一周，或试试「清冰箱」' : undefined" />
      <view v-for="kind in mealTypes" :key="kind" class="meal-layout" :class="{ 'is-elder': session.elder }">
        <view v-if="!session.elder" class="meal-time">
          <text class="numeric meal-clock">{{ mealClocks[kind] }}</text>
          <text class="meal-kind-short">{{ meals[kind] }}</text>
        </view>
        <view v-if="!session.elder" class="meal-axis" aria-hidden="true">
          <view class="axis-dot" :class="dotTone(kind)" />
          <view class="axis-line" />
        </view>
        <view class="card meal-card" :class="mealTone(kind)">
        <view class="row between"
          ><text class="subtitle">{{ meals[kind] }}</text
          ><text class="chip plain">{{
            dayMeals.find((m) => m.mealType === kind)?.makerLabel || makers[kind]
          }}</text></view
        >
        <template v-for="meal in dayMeals.filter((m) => m.mealType === kind)" :key="meal.id">
          <FoodImage v-if="kind === 'DINNER' && !session.elder" :src="[...meal.babyDishes, ...meal.adultDishes].find(item => item.imageUrl)?.imageUrl" :name="meal.babyDishes[0]?.name || '晚餐'" variant="dinner">
            <view v-if="meal.sharedIngredients.length" class="dinner-caption"><text class="chip reuse">一锅出 · 共用 {{ meal.sharedIngredients.join(' · ') }}</text></view>
          </FoodImage>
          <view v-else-if="meal.sharedIngredients.length" class="chip reuse"
            >一锅出 / 共用食材：{{ meal.sharedIngredients.join('、') }}</view
          >
          <template v-for="target in kind === 'DINNER' ? ['BABY', 'ADULT'] : ['BABY']" :key="target">
            <view v-if="kind === 'DINNER'" class="subtitle dinner">{{
              target === 'BABY'
                ? '宝宝饭'
                : '大人饭'
            }}</view>
            <view v-if="kind === 'DINNER' && target === 'ADULT'" :class="session.elder && !meal.adultIncludeStaple ? 'strong banner' : 'chip warn'">{{ meal.adultIncludeStaple ? '含主食' : '大人不用做主食' }}</view>
            <view
              v-for="dish in target === 'BABY' ? meal.babyDishes : meal.adultDishes"
              :key="dish.id"
              class="dish"
              :class="{ danger: dish.conflictReasons.length }"
            >
              <view class="row" @tap="!session.elder && detail(dish)">
                <FoodImage v-if="!session.elder" :src="dish.imageUrl" :name="dish.name" :variant="kind === 'DINNER' ? 'small' : 'thumb'" />
                <view class="grow"
                  ><view class="dish-title">{{ dish.name }}</view
                  ><view>{{
                    dish.ingredients
                      .map((i) => i.name)
                      .slice(0, 3)
                      .join('、')
                  }}</view></view
                >
                <text v-if="!session.elder" class="chip plain">做法 ›</text>
              </view>
              <view v-if="session.elder" class="how pre">{{ [dish.steps, dish.babyPrepNotes].filter(Boolean).join('\n') || '暂无做法' }}</view>
              <view class="row"
                ><text v-if="dish.isFrozenSemi" class="chip info">冷冻半成品</text
                ><text v-for="tag in dish.inventoryTags.filter((t) => t !== '冷冻半成品')" :key="tag" class="chip">{{ tag }}</text
                ><text v-if="dish.hiddenMatchedIngredients.length" class="chip"
                  >已藏入：{{ dish.hiddenMatchedIngredients.join('、') }}</text
                ><text v-if="dish.feedback" class="chip">{{ ratings[dish.feedback.rating] }}</text></view
              >
              <view v-if="dish.conflictReasons.length">{{ dish.conflictReasons.join('、') }}</view>
              <button v-if="session.writable" :disabled="busy" @tap="swap(meal, dish)">换一换</button>
            </view>
          </template>
          <view v-if="meal.planSource !== 'RULE_FALLBACK' && meal.aiDisclaimer" class="muted">{{ meal.aiDisclaimer }}</view>
          <view class="row">
            <button class="strong" @tap="openShare(meal)"><LineIcon name="copy" tone="light" />
              {{ kind === 'LUNCH' ? '复制发奶奶' : kind === 'DINNER' ? '复制发阿姨' : '复制菜单' }}
            </button>
            <template v-if="session.writable"
              ><button :disabled="busy" @tap="whole(meal)">换整餐</button
              ><button :disabled="busy" @tap="openFeedback(meal)">记反馈</button></template
            >
          </view>
        </template>
        <view v-if="!dayMeals.some((m) => m.mealType === kind)" class="muted">待排餐</view>
        </view>
      </view>

      <view v-if="session.writable" class="quick-grid">
        <view class="quick-card qc-shop" @tap="goTab('groceries')">
          <view class="row between">
            <text class="eyebrow">GROCERY</text>
            <text class="muted">↗</text>
          </view>
          <view class="quick-title">买菜清单</view>
          <view class="muted">自动合并去重 · 扣除已有库存</view>
        </view>
        <view class="quick-card qc-stock" @tap="goTab('inventory')">
          <view class="row between">
            <text class="eyebrow">PANTRY</text>
            <text class="muted">↗</text>
          </view>
          <view class="quick-title">山姆与库存</view>
          <view class="muted">拍单识图入库 · 晚间快速盘点</view>
        </view>
      </view>

      <view v-if="session.writable" class="report-anchor row between" @tap="openWeeklyReview">
        <view class="grow">
          <text class="report-kicker">WEEKLY NUTRITION</text>
          <view class="report-title">一周营养与最爱周报</view>
          <view class="report-note">查看本周食材多样性、五大类均衡与光盘 TOP3 ›</view>
        </view>
        <view class="report-tiles" aria-hidden="true">
          <view class="report-tile">肉</view>
          <view class="report-tile">鱼</view>
          <view class="report-tile">蛋</view>
          <view class="report-tile">蔬</view>
        </view>
      </view>
    </template>
    <view v-if="session.writable" class="adjust dock row">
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
        <LineIcon name="mic" />
      </button>
      <button class="strong" :disabled="busy" @tap="adjust">预览</button>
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
    <Sheet v-if="panel === 'adjust' && preview" title="这样改，可以吗？" @close="close">
      <view class="eyebrow">你说的</view>
      <view>「{{ instruction }}」</view>
      <view class="muted">{{ preview.parsedIntentSummary }}</view>
      <view v-for="diff in preview.diffs" :key="diff.planDate + diff.mealType" class="card">
        <view class="eyebrow">{{ diff.planDate }} · {{ meals[diff.mealType] }}</view>
        <view class="compare divider"><view class="checked muted">{{ diff.beforeSummary }}</view><LineIcon name="arrow" /><view>{{ diff.afterSummary }}</view></view>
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
      <button class="strong" :disabled="!share.trim()" @tap="copyShare">一键复制</button>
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
.hero-greet { align-items: center; margin-bottom: var(--sp-3); }
.hero-hello { margin: var(--sp-1) 0; }
.hero-accent { color: var(--j-accent); }
.hero-stamp {
  width: var(--stamp-size); height: var(--stamp-size); flex-shrink: 0;
  border-radius: var(--r-organic-stamp); background: var(--j-stamp-bg); border: var(--bd-stamp);
  box-shadow: var(--sh-1); display: flex; flex-direction: column; align-items: center; justify-content: center;
  transform: rotate(-3deg); color: var(--j-accent);
}
.stamp-char { font-family: var(--font-display); font-size: var(--fs-h2); font-weight: var(--fw-semibold); line-height: var(--lh-hero); }
.stamp-sub { font-size: var(--fs-micro); color: var(--c-ink-2); }

.today-hero {
  position: relative; overflow: hidden; margin: var(--sp-2) 0 var(--sp-3);
  padding: var(--sp-4) var(--sp-4) var(--sp-3); border-radius: var(--r-organic-hero);
  background: var(--j-hero-grad); box-shadow: var(--j-hero-shadow); color: var(--j-on-color);
  transform: rotate(-0.3deg);
}
.today-hero.is-elder { transform: none; }
.today-hero-top { align-items: flex-start; gap: var(--sp-2); }
.today-date-wrap { display: flex; align-items: baseline; gap: var(--sp-2); }
.today-day-num { font-size: var(--hero-date-size); font-weight: var(--fw-semibold); line-height: var(--lh-hero); }
.today-date-meta { display: flex; flex-direction: column; font-size: max(var(--fs-caption), var(--reading-min)); line-height: var(--lh-caption); }
.today-hero-pill {
  background: var(--j-hero-pill); border: var(--bd-hero-edge); border-radius: var(--r-sm);
  padding: var(--sp-1) var(--sp-2); display: flex; flex-direction: column; align-items: flex-end; max-width: 58%;
}
.hero-pill-k { font-size: max(var(--fs-micro), var(--reading-min)); opacity: .9; }
.hero-pill-v { font-family: var(--font-display); font-size: max(var(--fs-sub), var(--reading-min)); font-weight: var(--fw-semibold); }
.today-hero-tip {
  margin-top: var(--sp-3); padding-top: var(--sp-2); border-top: var(--bd-hero-edge);
  display: flex; align-items: flex-start; gap: var(--sp-1); font-size: max(var(--fs-caption), var(--reading-min));
}
.today-hero-actions { margin-top: var(--sp-3); }
.hero-btn-solid {
  background: var(--j-on-color); color: var(--c-brand); border-color: var(--j-on-color);
  font-weight: var(--fw-semibold);
}
.hero-btn-ghost {
  background: var(--j-hero-pill); color: var(--j-on-color); border: var(--bd-hero-edge);
}

.calendar { padding: var(--sp-2); background: var(--j-week-bg); }
.days { display: grid; grid-template-columns: repeat(7, minmax(0, 1fr)); gap: var(--sp-1); margin-top: var(--sp-2); }
.days button { flex-direction: column; padding: var(--sp-1) 0; position: relative; min-width: 0; border: none; border-radius: var(--r-sm); background: transparent; }
.days button.day-selected { background: var(--c-brand); color: var(--j-on-color); box-shadow: var(--j-hero-shadow); transform: translateY(calc(var(--sp-1) * -0.5)); }
.calendar.is-elder .days button.day-selected { background: var(--c-ink); box-shadow: none; transform: none; }
.dot { width: var(--calendar-dot); height: var(--calendar-dot); background: var(--c-brand); border-radius: var(--r-pill); }
.day-selected .dot { background: var(--j-on-color); }
.dot.red { background: var(--c-danger); }

.weekgrid { display: grid; grid-template-columns: var(--sp-6) repeat(7, minmax(0, 1fr)); gap: var(--sp-1); }
.weekgrid view { background: var(--c-surface); padding: var(--sp-1); font-size: max(var(--fs-caption), var(--reading-min)); overflow-wrap: anywhere; }
.weekgrid .week-empty { background: transparent; border: var(--bd-hair); border-style: dashed; }
.weekgrid .week-conflict { background: var(--c-danger-soft); color: var(--c-danger); }
.weekgrid .week-duplicate { background: var(--c-warn-soft); color: var(--c-warn); }

.meal-layout { display: grid; grid-template-columns: var(--meal-time-col) var(--axis-col) minmax(0, 1fr); gap: var(--sp-1); align-items: stretch; }
.meal-time { padding-top: var(--sp-4); display: flex; flex-direction: column; color: var(--c-ink-2); }
.meal-clock { font-size: var(--fs-caption); font-weight: var(--fw-semibold); }
.meal-kind-short { font-size: var(--fs-micro); }
.meal-axis { display: flex; flex-direction: column; align-items: center; }
.axis-dot { width: var(--axis-dot); height: var(--axis-dot); border-radius: var(--r-pill); margin-top: var(--sp-5); flex-shrink: 0; }
.axis-line { width: var(--axis-line); flex: 1; background: var(--c-line); margin-top: var(--sp-1); }
.dot-breakfast { background: var(--j-dot-breakfast); }
.dot-lunch { background: var(--j-dot-lunch); }
.dot-dinner { background: var(--j-dot-dinner); }
.dot-snack { background: var(--j-dot-snack); }

.meal-card { padding: var(--sp-3); border-radius: var(--r-organic-meal); margin: var(--sp-2) 0; }
.mc-breakfast { background: var(--j-mc-breakfast); }
.mc-lunch { background: var(--j-mc-lunch); }
.mc-dinner { background: var(--j-mc-dinner); }
.mc-snack { background: var(--j-mc-snack); }

.meal-layout.is-elder { display: block; }
.dish { border-top: var(--bd-hair); padding: var(--sp-3) 0; }
.dish.danger { border: var(--bd-danger); border-radius: var(--r-sm); padding: var(--sp-2); margin: var(--sp-2) 0; }
.dinner { margin: var(--sp-3) 0 var(--sp-1); }
.dinner-caption { position: absolute; inset: 0; display: flex; align-items: flex-end; padding: var(--sp-2); background: var(--img-overlay); }

.quick-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: var(--sp-3); margin: var(--sp-4) 0; }
.quick-card {
  padding: var(--sp-3); border-radius: var(--r-organic-quick); border: var(--bd-hair);
  display: flex; flex-direction: column; gap: var(--sp-1);
}
.qc-shop { background: var(--j-quick-shop-grad); box-shadow: var(--j-quick-shop-shadow); }
.qc-stock { background: var(--j-quick-stock-grad); box-shadow: var(--j-quick-stock-shadow); transform: rotate(0.5deg); }
.quick-title { font-family: var(--font-display); font-size: var(--fs-h2); font-weight: var(--fw-semibold); color: var(--c-ink); }

.report-anchor {
  margin: var(--sp-4) 0 var(--sp-2); padding: var(--sp-4); border-radius: var(--r-organic-quick);
  background: var(--j-report); box-shadow: var(--j-report-shadow); color: var(--j-on-color);
  align-items: center; gap: var(--sp-3);
}
.report-kicker {
  display: inline-block; padding: var(--sp-1) var(--sp-2); border: var(--bd-hero-edge); border-radius: var(--r-pill);
  color: var(--j-report-accent); font-family: var(--font-num); font-size: var(--fs-micro); letter-spacing: var(--ls-overline);
}
.report-title { margin-top: var(--sp-2); font-family: var(--font-display); font-size: var(--fs-h2); font-weight: var(--fw-semibold); }
.report-note { margin-top: var(--sp-1); font-size: var(--fs-caption); color: var(--j-report-muted); }
.report-tiles { display: grid; grid-template-columns: repeat(2, var(--tile-size)); gap: var(--sp-1); transform: rotate(4deg); flex-shrink: 0; }
.report-tile {
  width: var(--tile-size); height: var(--tile-size); border-radius: var(--r-xs);
  background: var(--j-report-tile); color: var(--j-report); box-shadow: var(--j-tile-shadow);
  display: flex; align-items: center; justify-content: center; font-weight: var(--fw-semibold); font-size: var(--fs-caption);
}

.adjust { background: var(--c-surface-raised); flex-wrap: nowrap; }
.adjust input { margin: 0; }
.share { height: 45vh; }
.compare { display: grid; grid-template-columns: 1fr auto 1fr; gap: var(--sp-2); align-items: center; }
</style>
