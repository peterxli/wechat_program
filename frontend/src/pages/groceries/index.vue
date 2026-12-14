<script setup lang="ts">
import StateBlock from "../../components/StateBlock.vue";
import LineIcon from "../../components/LineIcon.vue";
import { computed, ref } from 'vue';
import { api, type Schemas } from '../../api/client';
import { addDays, dateKey, storage } from '../../domain';
import { cached, copy, present, toast } from '../../services';
import { openTab, useAction } from '../../page';
import { useSession } from '../../stores/session';
import TabPage from '../../components/TabPage.vue';
import Choice from '../../components/Choice.vue';
const session = useSession();
const { busy, run } = useAction();
const scopes = { TOMORROW: '明日', NEXT_3_DAYS: '近 3 天', THIS_WEEK: '本周', CUSTOM: '自定义' };
const scope = ref<Schemas['GroceryScope']>('TOMORROW');
const startDate = ref(addDays(dateKey(), 1)),
  endDate = ref(startDate.value);
const list = ref<Schemas['GroceryListResponse']>();
const checked = ref<Schemas['GroceryItemDto'][]>([]);
const picked = ref<Schemas['GroceryItemDto'][]>([]);
const stockExpanded = ref(false);
const manual = ref(false);
const name = ref('');
const category = ref<Schemas['StorageCategory']>('GRAIN_DRY');
const remaining = computed(
  () =>
    list.value?.toBuyGroups
      .flatMap((x) => x.items)
      .filter(
        (x) =>
          !x.checked &&
          !checked.value.some((i) => i.key === x.key) &&
          !picked.value.some((i) => i.key === x.key),
      ).length || 0,
);
let loadSeq = 0;
async function load() {
  const seq = ++loadSeq;
  const query =
    scope.value === 'CUSTOM'
      ? { scope: scope.value, startDate: startDate.value, endDate: endDate.value }
      : { scope: scope.value };
  if (query.startDate && query.endDate < query.startDate) return toast('结束日期不能早于开始日期');
  const key =
    session.familyKey +
    'groceries:' +
    (scope.value === 'CUSTOM' ? '' : dateKey() + ':') +
    JSON.stringify(query);
  const next = await cached(
    key,
    () => api('/groceries', 'GET', { query }),
    (timestamp) => {
      session.useCached(timestamp);
    },
  );
  if (seq === loadSeq) list.value = next;
}
const reload = openTab(load);
function change(value: string) {
  scope.value = value as Schemas['GroceryScope'];
  checked.value = [];
  picked.value = [];
  void load().catch(present);
}
function pick(item: Schemas['GroceryItemDto']) {
  if (!session.writable || busy.value) return;
  picked.value = picked.value.some((i) => i.key === item.key)
    ? picked.value.filter((i) => i.key !== item.key)
    : [...picked.value, item];
}
function mark() {
  void run(async () => {
    if (!session.writable || !picked.value.length) return;
    const items = picked.value.map(({ stdName, name: displayName, category, manualItemId }) => ({
      stdName,
      displayName,
      category,
      manualItemId,
    }));
    const result = await api('/groceries/mark-purchased', 'POST', { body: { items } });
    checked.value = [...checked.value, ...picked.value.map((x) => ({ ...x, checked: true }))];
    picked.value = [];
    toast('已将 ' + result.updatedCount + ' 项食材更新为库存「有」');
    await load();
  });
}
function add(item?: Schemas['GroceryItemDto']) {
  void run(async () => {
    if (!session.writable) return;
    if (!item && !name.value.trim()) return toast('请输入 1–30 字食材名称');
    await api('/groceries/manual-items', 'POST', {
      body: {
        name: item?.name || name.value.trim(),
        category: item?.category || category.value,
        isOverride: !!item,
      },
    });
    checked.value = checked.value.filter((x) => x.name !== (item?.name || name.value.trim()));
    if (!item) {
      manual.value = false;
      name.value = '';
    }
    await load();
  });
}
function remove(id: number) {
  void run(async () => {
    if (!session.writable) return;
    await api('/groceries/manual-items/{id}', 'DELETE', { params: { id } });
    await load();
  });
}
</script>
<template>
  <TabPage current="groceries" :dock="picked.length > 0 && session.writable" @retry="reload">
    <StateBlock v-if="!list && !session.offline" loading />
    <view v-if="list" class="eyebrow numeric">{{ list.startDate }}<text v-if="list.endDate !== list.startDate"> 至 {{ list.endDate }}</text></view>
    <view class="title">买菜</view>
    <Choice label="" :options="scopes" :model-value="scope" @update:model-value="change" />
    <view v-if="scope === 'CUSTOM'" class="card row">
      <picker
        mode="date"
        :value="startDate"
        @change="
          startDate = String($event.detail.value);
          if (endDate < startDate) endDate = startDate;
          checked = [];
          picked = [];
          load().catch(present);
        "
        ><view class="field">{{ startDate }}</view></picker
      >
      <text>至</text
      ><picker
        mode="date"
        :value="endDate"
        :start="startDate"
        @change="
          endDate = String($event.detail.value);
          checked = [];
          picked = [];
          load().catch(present);
        "
        ><view class="field">{{ endDate }}</view></picker
      >
    </view>
    <view v-if="list" class="row between banner"
      ><text><text class="numeric">{{ remaining }}</text> 项仍要买</text
      ><button class="strong" @tap="copy(list.copyText, '已复制买菜清单，可直接粘贴发微信')">复制清单</button></view
    >
    <button v-if="session.writable" @tap="manual = !manual">临时加一项</button>
    <view v-if="manual && session.writable" class="card">
      <input v-model="name" maxlength="30" placeholder="食材名称" />
      <Choice
        label="分类"
        :options="storage"
        :model-value="category"
        @update:model-value="category = $event as Schemas['StorageCategory']"
      />
      <button :disabled="busy" @tap="add()">添加待购</button>
    </view>
    <view v-if="list && !remaining && !picked.length" class="card">
      <view class="subtitle">家里食材都很充足，目前无需额外买菜</view>
      <view v-if="session.writable">可展开下方「家里已有」核对，或手动补充临时采购项</view>
    </view>
    <template v-for="group in list?.toBuyGroups" :key="group.category">
      <view
        v-if="
          group.items.some(
            (x) =>
              !x.checked &&
              !checked.some((i) => i.key === x.key) &&
              !picked.some((i) => i.key === x.key),
          )
        "
        class="card"
      >
        <view class="subtitle">{{ group.categoryLabel }}</view>
        <view
          v-for="item in group.items.filter(
            (x) =>
              !x.checked &&
              !checked.some((i) => i.key === x.key) &&
              !picked.some((i) => i.key === x.key),
          )"
          :key="item.key"
          class="divider row between"
        >
          <view class="grow"
            ><view
              >{{ item.name }} <text v-if="item.isManual" class="chip">手动添加</text>
              <text v-if="item.isLowStock" class="chip warn">库存快没了</text></view
            ><view v-if="item.sources.length" class="muted">{{ item.sources.join('、') }}</view></view
          >
          <template v-if="session.writable"
            ><button :disabled="busy" @tap="pick(item)" aria-label="勾选食材"><LineIcon name="check" /> 勾选</button
            ><button v-if="item.manualItemId" :disabled="busy" @tap="remove(item.manualItemId)">
              删除
            </button></template
          >
        </view>
      </view>
    </template>

    <view v-if="picked.length && session.writable" class="card purchase-selection">
      <view v-for="item in picked" :key="item.key" class="row between"
        ><text class="checked">{{ item.name }}</text
        ><button :disabled="busy" @tap="pick(item)">取消勾选</button></view
      >

    </view>
    <view
      v-if="checked.length || list?.toBuyGroups.some((g) => g.items.some((x) => x.checked))"
      class="card"
    >
      <view class="subtitle">已买</view>
      <view
        v-for="item in [
          ...checked,
          ...(list?.toBuyGroups
            .flatMap((g) => g.items)
            .filter(
              (x) =>
                x.checked &&
                !checked.some((i) => i.key === x.key) &&
                !picked.some((i) => i.key === x.key),
            ) || []),
        ]"
        :key="item.key"
        class="checked muted"
        >{{ item.name }}</view
      >
    </view>
    <view v-if="list" class="card">
      <button @tap="stockExpanded = !stockExpanded">
        家里已有（{{ list.inStockCount }}）{{ stockExpanded ? '收起' : '展开' }}
      </button>
      <view
        v-for="item in stockExpanded ? list.inStockItems : []"
        :key="item.key"
        class="divider row between"
        ><text>{{ item.name }}</text
        ><button v-if="session.writable" :disabled="busy" @tap="add(item)">仍要买</button></view
      >
    </view>
    <view v-if="picked.length && session.writable" class="purchase-dock dock strong row between">
      <text>已买 <text class="numeric">{{ picked.length }}</text> 项</text>
      <button class="small" :disabled="busy" @tap="mark">同步更新库存为「有」</button>
    </view>
  </TabPage>
</template>
<style scoped>
.purchase-dock { color: var(--c-on-strong); }
.purchase-dock button { background: var(--c-surface); color: var(--c-ink); }
.purchase-selection { padding-bottom: var(--sp-4); }
</style>
