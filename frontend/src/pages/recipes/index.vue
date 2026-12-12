<script setup lang="ts">
import { changedValue } from '../../events';
import { computed, ref } from 'vue';
import { onReachBottom, onPullDownRefresh } from '@dcloudio/uni-app';
import { api, type Schemas } from '../../api/client';
import { audience, diners, meals, styles, validateRecipe } from '../../domain';
import { cacheWrite, cached, confirm, toast } from '../../services';
import { openTab, useAction } from '../../page';
import { useSession } from '../../stores/session';
import { chooseAndUpload } from '../../media';
import TabPage from '../../components/TabPage.vue';
import Choice from '../../components/Choice.vue';
import Sheet from '../../components/Sheet.vue';
import PrivacyAuthModal from '../../components/PrivacyAuthModal.vue';
import RecipeForm from '../../components/RecipeForm.vue';
type Recipe = Schemas['RecipeDto'];
type Form = Schemas['RecipeUpsertRequest'];
const session = useSession(),
  { busy, run } = useAction();
const scope = ref('FAMILY'),
  keyword = ref(''),
  mealType = ref(''),
  targetAudience = ref(''),
  makerStyle = ref(''),
  lovedBy = ref('');
const recipes = ref<Recipe[]>([]),
  page = ref(1),
  more = ref(false),
  loading = ref(false);
const filtersOpen = ref(false);
const panel = ref(''),
  editId = ref<number>(),
  errors = ref(false),
  privacy = ref(false);
const empty = (): Form => ({
  name: '',
  imageUrl: '',
  imageSource: 'CURATED',
  targetAudience: 'BABY_ONLY',
  mealTypes: [],
  makerStyles: [],
  flavorTags: [],
  minAgeMonths: Math.min(72, Math.max(6, session.family?.baby.ageMonths || 12)),
  cookMinutes: 20,
  ingredients: [],
  steps: '',
  babyPrepNotes: '',
  isFrozenSemi: false,
  supportsHiddenVeg: false,
  isDraft: false,
});
const form = ref<Form>(empty());
const scrollTarget = computed(() =>
  errors.value ? Object.keys(validateRecipe(form.value)).map((key) => 'recipe-' + key)[0] : undefined,
);
const history = ref('');
const drafts = ref<
  {
    tempId: string;
    uncertainFields: string[];
    duplicateExistingId: number | null;
    form: Form;
    selected: boolean;
  }[]
>([]);
const draftIndex = ref(-1);
const strategy = ref<'OVERWRITE' | 'SKIP'>('OVERWRITE');
const placeholder =
  '直接粘贴以前发给奶奶或阿姨的微信菜单即可，例如：「宝宝饭：奶香黑芝麻馒头、清蒸排骨、时蔬鸡蛋饼…」';
let requestId = 0;
async function load(reset = true) {
  const id = ++requestId;
  const nextPage = reset ? 1 : page.value + 1;
  const query = {
    scope: scope.value,
    keyword: keyword.value.trim(),
    mealType: mealType.value,
    targetAudience: targetAudience.value,
    makerStyle: makerStyle.value,
    lovedBy: lovedBy.value,
    page: nextPage,
    pageSize: 20,
  };
  loading.value = true;
  try {
    const result = await cached(
      session.familyKey + 'recipes:' + JSON.stringify(query),
      () => api('/recipes', 'GET', { query }),
      () => {
        session.offline = true;
      },
    );
    if (id !== requestId) return;
    recipes.value = reset ? result.items : [...recipes.value, ...result.items];
    page.value = nextPage;
    more.value = nextPage * 20 < result.total;
  } finally {
    if (id === requestId) loading.value = false;
  }
}
const reload = openTab(load);
onReachBottom(() => {
  if (more.value && !loading.value) void run(() => load(false));
});
onPullDownRefresh(async () => {
  await run(load);
  uni.stopPullDownRefresh();
});
function filter(field: 'meal' | 'target' | 'style' | 'loved', value: string) {
  const refs = { meal: mealType, target: targetAudience, style: makerStyle, loved: lovedBy };
  refs[field].value = value === 'ALL' ? '' : value;
  void load().catch((error) => toast(error.message));
}
function details(recipe: Recipe) {
  cacheWrite(session.familyKey + 'recipe:' + recipe.id, recipe);
  uni.navigateTo({ url: '/pages/detail/index?id=' + recipe.id });
}
function start(recipe?: Recipe) {
  draftIndex.value = -1;
  editId.value = recipe?.id;
  errors.value = false;
  form.value = recipe
    ? {
        ...recipe,
        ingredients: recipe.ingredients.map((x) => ({ name: x.name, amount: x.amount })),
        mealTypes: [...recipe.mealTypes],
        makerStyles: [...recipe.makerStyles],
        flavorTags: [...recipe.flavorTags],
      }
    : empty();
  panel.value = 'edit';
}
function toBody(value: Form): Form {
  const {
    name,
    imageUrl,
    imageSource,
    targetAudience,
    mealTypes,
    makerStyles,
    flavorTags,
    minAgeMonths,
    isFrozenSemi,
    supportsHiddenVeg,
    cookMinutes,
    ingredients,
    steps,
    babyPrepNotes,
    isDraft,
  } = value;
  return {
    name: name.trim(),
    imageUrl,
    imageSource,
    targetAudience,
    mealTypes,
    makerStyles,
    flavorTags,
    minAgeMonths,
    isFrozenSemi,
    supportsHiddenVeg,
    cookMinutes,
    ingredients: ingredients?.map((x) => ({ name: x.name.trim(), amount: x.amount?.trim() })),
    steps: steps?.trim(),
    babyPrepNotes: babyPrepNotes?.trim(),
    isDraft,
  };
}
function save() {
  void run(async () => {
    if (!session.writable) return;
    errors.value = true;
    if (Object.keys(validateRecipe(form.value)).length) return toast('请检查标红的字段');
    const body = toBody(form.value);
    if (draftIndex.value >= 0) {
      drafts.value[draftIndex.value].form = body;
      panel.value = 'preview';
      return;
    }
    if (editId.value) await api('/recipes/{id}', 'PUT', { params: { id: editId.value }, body });
    else await api('/recipes', 'POST', { body });
    panel.value = '';
    await load();
    toast('菜谱已保存');
  });
}
function photo() {
  privacy.value = false;
  void run(async () => {
    if (!session.writable) return;
    form.value.imageUrl = (await chooseAndUpload(1, 'RECIPE_PHOTO'))[0];
    form.value.imageSource = 'USER_PHOTO';
  });
}
function match() {
  void run(async () => {
    if (!form.value.name.trim()) return toast('请先填写菜名');
    const x = await api('/recipes/match-image', 'POST', {
      body: {
        name: form.value.name.trim(),
        ingredients: form.value.ingredients?.map((x) => x.name.trim()).filter(Boolean),
      },
    });
    if (!x.imageUrl) return toast('暂未匹配到参考成品图，请拍照或选图');
    form.value.imageUrl = x.imageUrl;
    form.value.imageSource = x.imageSource;
  });
}
function remove(recipe: Recipe) {
  void run(async () => {
    if (
      !session.writable ||
      !(await confirm('确定删除「' + recipe.name + '」？删除后不可恢复，但不影响历史周回顾记录。'))
    )
      return;
    await api('/recipes/{id}', 'DELETE', { params: { id: recipe.id } });
    await load();
    toast('已删除');
  });
}
function copyRecipe(recipe: Recipe) {
  void run(async () => {
    if (!session.writable) return;
    await api('/recipes/{id}/copy-to-family', 'POST', { params: { id: recipe.id } });
    toast('已加入我家菜谱库');
  });
}
function parse() {
  void run(async () => {
    if (!session.writable) return;
    const rawText = history.value.trim();
    if (rawText.length < 10) return toast('请粘贴至少 10 字的历史菜单文本');
    if (rawText.length > 3000) return toast('单次粘贴最多支持 3000 字，请分段导入');
    const result = await api('/recipes/parse-history-text', 'POST', { body: { rawText } });
    drafts.value = result.items.map((x) => ({
      tempId: x.tempId,
      uncertainFields: x.uncertainFields,
      duplicateExistingId: x.duplicateExistingId,
      selected: true,
      form: {
        ...empty(),
        name: x.name,
        imageUrl: x.imageUrl,
        targetAudience: x.targetAudience,
        mealTypes: x.mealTypes,
        makerStyles: x.makerStyles,
        isFrozenSemi: x.isFrozenSemi,
        ingredients: x.ingredients,
        steps: x.steps,
        babyPrepNotes: x.babyPrepNotes,
        isDraft: x.isIncompleteDraft,
      },
    }));
    panel.value = 'preview';
  });
}
function editDraft(index: number) {
  draftIndex.value = index;
  form.value = JSON.parse(JSON.stringify(drafts.value[index].form));
  errors.value = false;
  panel.value = 'edit';
}
function batch() {
  void run(async () => {
    if (!session.writable) return;
    const selected = drafts.value.filter((x) => x.selected);
    if (!selected.length) return toast('请至少选择一道菜');
    const invalid = selected.find((x) => Object.keys(validateRecipe(x.form)).length);
    if (invalid) {
      editDraft(drafts.value.indexOf(invalid));
      errors.value = true;
      return toast('请检查标红的字段');
    }
    const result = await api('/recipes/batch-import', 'POST', {
      body: { conflictStrategy: strategy.value, items: selected.map((x) => toBody(x.form)) },
    });
    toast('已成功导入 ' + result.importedCount + ' 道菜品到「我家菜谱库」');
    history.value = '';
    drafts.value = [];
    panel.value = '';
    scope.value = 'FAMILY';
    await load();
  });
}
</script>
<template>
  <TabPage current="recipes" @retry="reload">
    <view class="title">菜谱库</view>
    <Choice
      label=""
      :options="{ FAMILY: '我家菜谱库', CURATED: '精选基础库' }"
      :model-value="scope"
      @update:model-value="
        scope = $event;
        run(load);
      "
    />
    <view v-if="session.writable" class="row"
      ><button class="primary" @tap="start()">新增自家菜谱</button
      ><button @tap="panel = 'history'">粘贴历史菜单</button></view
    >
    <view class="row"
      ><input v-model="keyword" class="grow" placeholder="搜索菜名或食材" @confirm="run(load)" /><button
        @tap="run(load)"
      >
        搜索
      </button></view
    >
    <view class="card">
      <button @tap="filtersOpen = !filtersOpen">筛选菜谱</button
      ><view v-if="filtersOpen">
        <Choice
          label="餐次"
          :options="{ ALL: '全部', ...meals }"
          :model-value="mealType || 'ALL'"
          @update:model-value="filter('meal', $event)"
        />
        <Choice
          label="适用对象"
          :options="{ ALL: '全部', ...audience }"
          :model-value="targetAudience || 'ALL'"
          @update:model-value="filter('target', $event)"
        />
        <Choice
          label="制作人风格"
          :options="{ ALL: '全部', ...styles }"
          :model-value="makerStyle || 'ALL'"
          @update:model-value="filter('style', $event)"
        />
        <Choice
          label="谁爱吃"
          :options="{ ALL: '不限', ...diners }"
          :model-value="lovedBy || 'ALL'"
          @update:model-value="filter('loved', $event)"
        /> </view
    ></view>
    <view v-if="!recipes.length && !loading" class="card">
      <view class="subtitle">{{
        scope === 'FAMILY' && !keyword && !mealType && !targetAudience && !makerStyle && !lovedBy
          ? '还没有保存自家拿手菜'
          : '没有符合条件的菜谱'
      }}</view>
      <view v-if="scope === 'FAMILY' && session.writable"
        >可直接粘贴以前发给阿姨的微信菜单，一键批量建库</view
      >
    </view>
    <view v-for="recipe in recipes" :key="recipe.id" class="card">
      <view class="row" @tap="details(recipe)">
        <image v-if="recipe.imageUrl" class="thumbnail" :src="recipe.imageUrl" mode="aspectFill" />
        <view class="grow"
          ><view class="dish-title">{{ recipe.name }}</view
          ><text>{{ audience[recipe.targetAudience] }} · {{ recipe.cookMinutes }} 分钟</text
          ><view v-if="recipe.isDraft" class="chip warn">待补全</view></view
        >
        <text class="chip">做法 ›</text>
      </view>
      <view v-if="session.writable" class="row">
        <template v-if="recipe.isFamilyCustom"
          ><button @tap="start(recipe)">编辑</button
          ><button :disabled="busy" class="danger" @tap="remove(recipe)">删除</button></template
        >
        <button v-else :disabled="busy" @tap="copyRecipe(recipe)">加入我家菜谱库</button>
      </view>
    </view>
    <view v-if="loading">正在加载菜谱…</view
    ><button v-else-if="more" @tap="run(() => load(false))">加载更多</button>
    <Sheet
      v-if="panel === 'edit'"
      :scroll-target="scrollTarget"
      :title="draftIndex >= 0 ? '修改导入草稿' : editId ? '编辑自家菜谱' : '新增自家菜谱'"
      @close="panel = draftIndex >= 0 ? 'preview' : ''"
    >
      <RecipeForm
        v-model="form"
        :show-errors="errors"
        :busy="busy"
        @image="privacy = true"
        @match="match"
      />
      <button class="primary" :disabled="busy" @tap="save">保存</button>
    </Sheet>
    <PrivacyAuthModal v-if="privacy" @close="privacy = false" @agreed="photo" />
    <Sheet v-if="panel === 'history'" title="粘贴历史菜单" @close="panel = ''">
      <textarea v-model="history" maxlength="3000" :placeholder="placeholder" /><view
        >{{ history.length }} / 3000</view
      >
      <button class="primary" :disabled="busy" @tap="parse">解析预览</button>
    </Sheet>
    <Sheet v-if="panel === 'preview'" title="导入预览" @close="panel = 'history'">
      <view v-if="!drafts.length" class="card">未找到可导入的菜品</view>
      <view v-for="(draft, index) in drafts" :key="draft.tempId" class="card">
        <view class="row between"
          ><text class="dish-title">{{ draft.form.name }}</text
          ><switch :checked="draft.selected" @change="draft.selected = changedValue($event)"
        /></view>
        <image
          v-if="draft.form.imageUrl"
          class="thumbnail"
          :src="draft.form.imageUrl"
          mode="aspectFill"
        />
        <view v-if="draft.uncertainFields.length" class="chip warn"
          >待核对：{{ draft.uncertainFields.join('、') }}</view
        >
        <view v-if="draft.form.isDraft" class="chip warn">待补全</view
        ><view v-if="draft.duplicateExistingId">与自家菜谱重名</view>
        <view>{{ draft.form.ingredients?.map((x) => x.name).join('、') }}</view
        ><view>{{ draft.form.babyPrepNotes }}</view>
        <button @tap="editDraft(index)">核对 / 修改</button>
      </view>
      <Choice
        v-if="drafts.some((x) => x.duplicateExistingId)"
        label="重名处理"
        :options="{ OVERWRITE: '覆盖', SKIP: '跳过' }"
        :model-value="strategy"
        @update:model-value="strategy = $event as typeof strategy"
      />
      <button v-if="drafts.length" class="primary" :disabled="busy" @tap="batch">
        批量存入我家菜谱库（共 {{ drafts.filter((x) => x.selected).length }} 道）
      </button>
    </Sheet>
  </TabPage>
</template>
