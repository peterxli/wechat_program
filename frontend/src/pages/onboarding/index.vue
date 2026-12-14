<script setup lang="ts">
import { useTheme } from "../../useTheme";
const { themeClass } = useTheme();
import { ref } from 'vue';
import { onLoad } from '@dcloudio/uni-app';
import { api, type Schemas } from '../../api/client';
import BabyForm from '../../components/BabyForm.vue';
import AdultForm from '../../components/AdultForm.vue';
import { dateAt, dateKey, validateAdult, validateBaby } from '../../domain';
import { confirm, toast } from '../../services';
import { useAction } from '../../page';
import { useSession } from '../../stores/session';
const session = useSession();
const { busy, run } = useAction();
const token = ref(session.inviteToken);
const name = ref('');
const relation = ref('妈妈');
const baby = ref<Schemas['BabyProfileUpdateRequest']>({
  nickname: '',
  birthDate: '',
  seasoningStage: 'LIGHT_SALT',
  allergens: [],
  bannedIngredients: [],
  hiddenIngredients: [],
});
const adult = ref<Schemas['AdultPreferenceDto']>({
  dinerCount: 2,
  dishCountRule: '2_3',
  includeStaple: false,
  flavorTags: [],
  tabooIngredients: [],
});
const errors = ref<Record<string, string>>({});
const countError = ref('');
const joining = ref(!!token.value);
onLoad((query) => {
  if (query?.inviteToken) {
    token.value = query.inviteToken;
    joining.value = true;
  }
});
async function finish() {
  session.inviteToken = '';
  await session.refresh();
  uni.switchTab({ url: '/pages/menu/index' });
}
function submit() {
  void run(async () => {
    if (joining.value) {
      if (!token.value.trim()) return toast('请输入家庭邀请口令');
      await api('/families/join', 'POST', { body: { token: token.value.trim() } });
    } else {
      const b = baby.value,
        a = adult.value;
      errors.value = validateBaby(b);
      countError.value = validateAdult(a.dinerCount);
      const first = Object.keys(errors.value)[0];
      if (first || countError.value) {
        toast(first ? errors.value[first] : countError.value);
        uni.pageScrollTo({ selector: first ? '#baby-' + first : '#adult-count' });
        return;
      }
      const ageDays = Math.floor((dateAt(dateKey()).getTime() - dateAt(b.birthDate).getTime()) / 86400000);
      if (ageDays < 180) {
        const ok = await confirm('当前宝宝不足 6 月龄，系统精选食谱从 6 月龄辅食起步，确定先建家吗？');
        if (!ok) return;
      }
      await api('/families', 'POST', {
        body: {
          familyName: name.value.trim() || undefined,
          creatorRelationLabel: relation.value.trim() || '妈妈',
          babyNickname: b.nickname.trim(),
          babyBirthDate: b.birthDate,
          seasoningStage: b.seasoningStage,
          allergens: b.allergens,
          bannedIngredients: b.bannedIngredients,
          hiddenIngredients: b.hiddenIngredients,
          adultDinerCount: a.dinerCount,
          adultDishCountRule: a.dishCountRule,
          adultIncludeStaple: a.includeStaple,
          adultFlavorTags: a.flavorTags,
          adultTabooIngredients: a.tabooIngredients,
        },
      });
    }
    await finish();
  });
}
</script>
<template>
  <view class="page" :class="themeClass">
    <view class="title">一起安排宝宝的饭</view>
    <view class="row"
      ><button :class="{ selected: !joining }" @tap="joining = false">创建家庭</button
      ><button :class="{ selected: joining }" @tap="joining = true">接受邀请</button></view
    >
    <view v-if="joining" class="card"
      ><label>家庭邀请口令<input v-model="token" /></label
    ></view>
    <template v-else>
      <view class="card"
        ><label>家庭名称<input v-model="name" maxlength="32" /></label
        ><label>你的家庭称呼<input v-model="relation" maxlength="16" /></label
        ><BabyForm v-model="baby" :errors="errors"
      /></view>
      <view class="card"
        ><view class="subtitle">大人晚餐</view><AdultForm v-model="adult" :count-error="countError"
      /></view>
    </template>
    <button class="primary" :disabled="busy" @tap="submit">
      {{ joining ? '加入家庭' : '创建家庭' }}
    </button>
  </view>
</template>
