<script setup lang="ts">
import StateBlock from "../../components/StateBlock.vue";
import { changedValue } from '../../events';
import { computed, ref } from 'vue';
import { api, type Schemas } from '../../api/client';
import { split, stock, storage } from '../../domain';
import { confirm, toast } from '../../services';
import { openTab, useAction } from '../../page';
import { useSession } from '../../stores/session';
import { chooseAndUpload } from '../../media';
import TabPage from '../../components/TabPage.vue';
import Choice from '../../components/Choice.vue';
import Sheet from '../../components/Sheet.vue';
import FridgeClear from '../../components/FridgeClear.vue';
import PrivacyAuthModal from '../../components/PrivacyAuthModal.vue';
type Item = Schemas['InventoryItemDto'];
type Candidate = Schemas['RecognizedIngredientCandidateDto'] & { selected: boolean };
const session = useSession(),
  { busy, run } = useAction();
const items = ref<Item[]>([]);
const filter = ref(''),
  keyword = ref(''),
  status = ref('');
const panel = ref(''),
  out = ref(false),
  counting = ref(false);
const raw = ref(''),
  note = ref('');
const category = ref<Schemas['StorageCategory']>('FRESH_VEG');
const newStatus = ref<Schemas['InventoryStatus']>('PLENTY');
const candidates = ref<Candidate[]>([]);
const selected = computed(() => candidates.value.filter((x) => x.selected));
const imageWarning = ref('');
const suggestions = computed(() => {
  const words = split(raw.value);
  const keyword = words[words.length - 1];
  return keyword
    ? items.value
        .filter((item) => item.displayName !== keyword && item.displayName.includes(keyword))
        .slice(0, 6)
    : [];
});
function selectSuggestion(item: Item) {
  const words = split(raw.value);
  words[words.length - 1] = item.displayName;
  raw.value = words.join('、');
  category.value = item.category;
}
const visible = computed(() =>
  items.value.filter(
    (x) =>
      (!filter.value || x.category === filter.value) &&
      (!status.value || x.status === status.value) &&
      (!counting.value || x.status !== 'OUT') &&
      (!keyword.value ||
        [x.displayName, x.stdName, x.noteTag].some((y) => y.includes(keyword.value.trim()))),
  ),
);
async function load() {
  if (session.offline) return;
  const order = { LOW: 0, PLENTY: 1, OUT: 2 };
  items.value = (await api('/inventory', 'GET')).sort(
    (a, b) => order[a.status] - order[b.status] || b.updatedAt.localeCompare(a.updatedAt),
  );
}
const reload = openTab(load, true);
async function refreshConflict(latest: unknown) {
  const item = latest as Item | undefined;
  if (item?.id && item.version) items.value = items.value.map((x) => (x.id === item.id ? item : x));
  await load();
}
function mutate(item: Item, next: Schemas['InventoryStatus']) {
  if (busy.value || !session.writable || item.status === next) return;
  session.subscribe();
  void run(async () => {
    await api('/inventory/{id}', 'PUT', {
      params: { id: item.id },
      body: { expectedVersion: item.version, status: next },
    });
    await load();
  }, refreshConflict);
}
function remove(item: Item) {
  void run(async () => {
    if (!session.writable || !(await confirm('确定从库存中移除「' + item.displayName + '」？'))) return;
    await api('/inventory/{id}', 'DELETE', { params: { id: item.id } });
    toast('已删除');
    await load();
  });
}
function batch() {
  if (busy.value || !session.writable) return;
  const names = split(raw.value);
  if (!names.length) return toast('请输入至少一个食材名称');
  if (names.some((name) => name.length > 20)) return toast('单个食材名不能超过 20 字');
  session.subscribe();
  void run(async () => {
    const result = await api('/inventory/batch', 'POST', {
      body: {
        rawNames: raw.value.trim(),
        category: category.value,
        status: newStatus.value,
        noteTag: note.value.trim(),
      },
    });
    toast(
      result.updatedCount === 1 && result.createdCount === 0
        ? '已更新「' + result.items[0]?.displayName + '」状态为『' + stock[newStatus.value] + '』'
        : '已成功入库 ' +
            (result.createdCount + result.updatedCount) +
            ' 项食材（新增 ' +
            result.createdCount +
            ' 项，更新 ' +
            result.updatedCount +
            ' 项）',
    );
    raw.value = '';
    note.value = '';
    panel.value = '';
    await load();
  });
}
const noFood = '图片较模糊或未识别到食材，请重拍上传或改用手动快速录入';
function recognize() {
  panel.value = 'recognize';
  candidates.value = [];
  imageWarning.value = '';
  void run(async () => {
    try {
      const imageUrls = await chooseAndUpload(5, 'SAM_ORDER_IMAGE');
      const result = await api('/inventory/recognize-image', 'POST', { body: { imageUrls } });
      candidates.value = result.candidates.map((x) => ({
        ...x,
        selected: x.selectedByDefault && x.isFood,
      }));
      if (!result.candidates.some((x) => x.isFood)) imageWarning.value = noFood;
      else if (result.emptyWarning) imageWarning.value = result.emptyWarning;
    } catch (error) {
      imageWarning.value = noFood;
      throw error;
    }
  });
}
function fridgeSaved() {
  panel.value = '';
  uni.switchTab({ url: '/pages/menu/index' });
}
function accept() {
  if (!session.writable || busy.value || !selected.value.length) return;
  if (selected.value.some((x) => !x.displayName.trim() || x.displayName.trim().length > 20))
    return toast('请输入 1–20 字食材名称');
  session.subscribe();
  void run(async () => {
    const result = await api('/inventory/confirm-recognized', 'POST', {
      body: {
        items: selected.value.map((x) => ({ displayName: x.displayName.trim(), category: x.category })),
      },
    });
    toast(
      '已成功入库 ' +
        (result.createdCount + result.updatedCount) +
        ' 项食材（新增 ' +
        result.createdCount +
        ' 项，更新 ' +
        result.updatedCount +
        ' 项）',
    );
    panel.value = '';
    await load();
  });
}
</script>
<template>
  <TabPage current="inventory" admin @retry="reload">
    <view class="eyebrow">家庭库存 · <text class="numeric">{{ items.length }}</text> 样</view>
    <view class="title">库存</view>
    <view v-if="session.writable" class="stock-tools">
      <view class="quick-stock"><button class="card"
        @tap="
          counting = !counting;
          status = '';
          filter = '';
          keyword = '';
        "
      >
        {{ counting ? '结束盘点' : '晚间快速盘点' }}</button
      ><button class="card" @tap="panel = 'fridge'">清冰箱推荐</button></view>
      <view class="row"><button :class="{ primary: !panel }" @tap="panel = 'privacy'">山姆识图入库</button><button @tap="panel = 'batch'">手动录入</button></view>
    </view>
    <input v-model="keyword" placeholder="搜索食材或备注" />
    <Choice
      label="分类"
      :options="{ ALL: '全部', ...storage }"
      :model-value="filter || 'ALL'"
      @update:model-value="filter = $event === 'ALL' ? '' : $event"
    />
    <Choice
      label="盘点状态"
      :options="{ ALL: '全部', ...stock }"
      :model-value="status || 'ALL'"
      @update:model-value="status = $event === 'ALL' ? '' : $event"
    />
    <StateBlock v-if="!items.length" title="家里库存还是空的" icon="inventory"
      :description="session.writable ? '上传一张山姆订单截图，或手动记下冰箱里的肉菜和半成品吧' : undefined" />
    <view v-else-if="!visible.length" class="card">没有符合筛选条件的食材</view>
    <button v-if="visible.some((x) => x.status === 'OUT')" @tap="out = !out">
      用完了（{{ visible.filter((x) => x.status === 'OUT').length }}）{{ out ? '收起' : '展开' }}
    </button>
    <view
      v-for="item in visible.filter((x) => out || status === 'OUT' || x.status !== 'OUT')"
      :key="item.id"
      class="card"
    >
      <view class="row between"
        ><text class="dish-title">{{ item.displayName }}</text
        ><text class="chip" :class="{ warn: item.status === 'LOW', ok: item.status === 'PLENTY', gone: item.status === 'OUT' }">{{
          stock[item.status]
        }}</text></view
      >
      <view class="muted">{{ storage[item.category] }} {{ item.noteTag }}</view>
      <view v-if="session.writable" class="row"
        ><button
          v-for="(label, key) in stock"
          :key="key"
          class="small"
          :class="['stock-' + key, { selected: key === item.status }]"
          :disabled="busy"
          @tap="mutate(item, key)"
        >
          {{ label }}</button
        ><button class="danger" :disabled="busy" @tap="remove(item)">删除</button></view
      >
    </view>
    <Sheet v-if="panel === 'batch' && session.writable" title="手动快速录入" @close="panel = ''">
      <textarea v-model="raw" maxlength="300" placeholder="例如：排骨、西兰花 鸡蛋" />
      <view v-if="suggestions.length" class="row"
        ><button v-for="item in suggestions" :key="item.id" @tap="selectSuggestion(item)">
          {{ item.displayName }}
        </button></view
      >
      <Choice
        label="分类"
        :options="storage"
        :model-value="category"
        @update:model-value="category = $event as Schemas['StorageCategory']"
      />
      <Choice
        label="录入状态"
        :options="stock"
        :model-value="newStatus"
        @update:model-value="newStatus = $event as Schemas['InventoryStatus']"
      />
      <input v-model="note" maxlength="30" placeholder="备注（可选）" />
      <button class="primary" :disabled="busy" @tap="batch">保存库存</button>
    </Sheet>
    <PrivacyAuthModal v-if="panel === 'privacy'" @close="panel = ''" @agreed="recognize" />
    <Sheet v-if="panel === 'recognize'" title="核对识图结果" @close="panel = ''">
      <view v-if="busy && !candidates.length">正在压缩上传与识别…</view>
      <view v-if="imageWarning" class="banner warn">{{ imageWarning }}</view>
      <view v-for="item in candidates" :key="item.tempId" class="card">
        <view class="row between"
          ><text>{{ item.rawLabel }}</text
          ><switch :checked="item.selected" @change="item.selected = changedValue($event)"
        /></view>
        <view v-if="!item.isFood" class="chip warn">可能不是食材</view>
        <input v-model="item.displayName" maxlength="20" />
        <picker
          :range="Object.values(storage)"
          :value="Object.keys(storage).indexOf(item.category)"
          @change="
            item.category = Object.keys(storage)[
              Number($event.detail.value)
            ] as Schemas['StorageCategory']
          "
          ><view class="field">{{ storage[item.category] }} ›</view></picker
        >
      </view>
      <view class="row">
        <button v-if="selected.length" class="primary" :disabled="busy" @tap="accept">
          确认入库（共 {{ selected.length }} 项）
        </button>
        <button :disabled="busy" @tap="panel = 'privacy'">重新拍照上传</button
        ><button :disabled="busy" @tap="panel = 'batch'">转为手动快速录入</button>
      </view>
    </Sheet>
    <FridgeClear
      v-if="panel === 'fridge' && session.writable"
      @close="panel = ''"
      @saved="fridgeSaved"
    />
  </TabPage>
</template>
<style scoped>
.quick-stock { display: grid; grid-template-columns: 1fr 1fr; gap: var(--sp-3); }
.quick-stock button { margin: 0 0 var(--sp-3); min-height: var(--sp-14); font-family: var(--font-display); }
.stock-tools { margin-bottom: var(--sp-3); }
</style>
