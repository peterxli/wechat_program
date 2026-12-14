<script setup lang="ts">
import FoodImage from "../../components/FoodImage.vue";
import StateBlock from "../../components/StateBlock.vue";
import { changedValue } from '../../events';
import { computed, ref } from 'vue';
import { onShareAppMessage } from '@dcloudio/uni-app';
import { api, type Schemas } from '../../api/client';
import { addDays, meals, monday, familyInvitePath, SEASONING_STAGE_LABELS, validateAdult, validateBaby, weekdays } from '../../domain';
import { confirm, copy, renew, toast } from '../../services';
import { openTab, useAction } from '../../page';
import { useSession } from '../../stores/session';
import TabPage from '../../components/TabPage.vue';
import Sheet from '../../components/Sheet.vue';
import Choice from '../../components/Choice.vue';
import BabyForm from '../../components/BabyForm.vue';
import AdultForm from '../../components/AdultForm.vue';
import AddRecipe from '../../components/AddRecipe.vue';
type Role = Schemas['FamilyRole'];
const roles = { ADMIN: '共同管理', READONLY: '只读' };
const session = useSession(),
  { busy, run } = useAction();
const panel = ref('');
const baby = ref<Schemas['BabyProfileUpdateRequest']>();
const adult = ref<Schemas['AdultPreferenceDto']>();
const name = ref('');
const babyErrors = ref<Record<string, string>>({});
const countError = ref('');
const invite = ref<Schemas['FamilyInviteDto']>();
const relation = ref('配偶'),
  role = ref<Role>('ADMIN');
const member = ref<Schemas['FamilyMemberDto']>();
const conflicts = ref<Schemas['ConflictDishDto'][]>([]);
const reminder = ref<Schemas['ReminderSettingsDto']>();
const review = ref<Schemas['WeeklyReviewResponse']>();
const week = ref(monday());
const schedule = ref<{ recipeId: number; diner: Schemas['DinerTarget'] }>();
const creator = computed(() =>
  session.family?.members.some((m) => m.isCreator && m.userId === session.user?.id),
);
function sync() {
  if (!session.family) return;
  const f = session.family;
  name.value = f.name;
  const b = f.baby;
  baby.value = {
    nickname: b.nickname,
    birthDate: b.birthDate,
    seasoningStage: b.seasoningStage,
    allergens: [...b.allergens],
    bannedIngredients: [...b.bannedIngredients],
    hiddenIngredients: [...b.hiddenIngredients],
  };
  adult.value = {
    ...f.adultPreference,
    flavorTags: [...f.adultPreference.flavorTags],
    tabooIngredients: [...f.adultPreference.tabooIngredients],
  };
}
const reload = openTab(async () => {
  if (!panel.value) sync();
  if (session.pendingPanel === 'review') {
    session.pendingPanel = '';
    openReview();
  }
}, true);
function formatLocalTime(iso: string) {
  const d = new Date(iso);
  if (!Number.isFinite(d.getTime())) return iso.slice(0, 16).replace('T', ' ');
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}
async function changed(message: string) {
  await session.refresh();
  sync();
  toast(message);
}
function saveName() {
  void run(async () => {
    if (!session.writable) return;
    if (!name.value.trim()) return toast('请填写家庭名称');
    await api('/families/current', 'PUT', { body: { name: name.value.trim() } });
    await changed('家庭名称已保存');
  });
}
function saveBaby() {
  void run(async () => {
    if (!session.writable || !baby.value) return;
    babyErrors.value = validateBaby(baby.value);
    const first = Object.keys(babyErrors.value)[0];
    if (first) {
      toast(babyErrors.value[first]);
      uni.pageScrollTo({ selector: '#baby-' + first });
      return;
    }
    const result = await api('/families/current/baby', 'PUT', {
      body: { ...baby.value, nickname: baby.value.nickname.trim() },
    });
    conflicts.value = result.conflictingDishes;
    if (conflicts.value.length) panel.value = 'conflicts';
    await changed('宝宝档案已保存');
  });
}
function resolve() {
  void run(async () => {
    if (!session.writable) return;
    const result = await api('/families/current/baby/resolve-conflicts', 'POST', {
      body: { dishIds: conflicts.value.map((x) => x.dishId) },
    });
    conflicts.value = [];
    panel.value = '';
    toast('已替换 ' + result.replacedCount + ' 道冲突菜');
  });
}
function saveAdult() {
  void run(async () => {
    if (!session.writable || !adult.value) return;
    countError.value = validateAdult(adult.value.dinerCount);
    if (countError.value) {
      toast(countError.value);
      uni.pageScrollTo({ selector: '#adult-count' });
      return;
    }
    await api('/families/current/adult-preference', 'PUT', { body: adult.value });
    await changed('大人晚餐偏好已保存');
  });
}
function openInvite(value: Role, label: string) {
  role.value = value;
  relation.value = label;
  member.value = undefined;
  invite.value = undefined;
  panel.value = 'invite';
}
function makeInvite() {
  void run(async () => {
    if (!session.writable) return;
    if (!relation.value.trim()) return toast('请填写家庭称呼');
    invite.value = await api('/families/current/invites', 'POST', {
      body: { targetRole: role.value, relationLabel: relation.value.trim() },
    });
  });
}
onShareAppMessage(() => ({
  title: invite.value ? '邀请你加入「' + invite.value.familyName + '」' : '宝宝每日食谱',
  path: familyInvitePath(invite.value),
}));
function editMember(value: Schemas['FamilyMemberDto']) {
  member.value = value;
  role.value = value.role;
  relation.value = value.relationLabel;
  panel.value = 'member';
}
function saveMember() {
  void run(async () => {
    if (!session.writable || !member.value) return;
    if (!relation.value.trim()) return toast('请填写家庭称呼');
    await api('/families/current/members/{memberId}', 'PUT', {
      params: { memberId: member.value.id },
      body: {
        ...(creator.value ? { role: role.value } : {}),
        relationLabel: relation.value.trim(),
      },
    });
    panel.value = '';
    await changed('成员已更新');
  });
}
function remove(value: Schemas['FamilyMemberDto']) {
  void run(async () => {
    if (
      !session.writable ||
      !creator.value ||
      !(await confirm('确定移除「' + value.relationLabel + '」？'))
    )
      return;
    await api('/families/current/members/{memberId}', 'DELETE', { params: { memberId: value.id } });
    await changed('已删除');
  });
}
async function getReview() {
  review.value = await api('/review/weekly', 'GET', { query: { weekStartDate: week.value } });
}
function openReview() {
  void run(async () => {
    await getReview();
    panel.value = 'review';
  });
}
function moveWeek(offset: number) {
  void run(async () => {
    week.value = addDays(week.value, offset * 7);
    await getReview();
  });
}
function openReminders() {
  void run(async () => {
    reminder.value = await api('/reminders/settings', 'GET');
    panel.value = 'reminders';
  });
}
function saveReminders() {
  void run(async () => {
    if (!session.writable || !reminder.value) return;
    const { dailyEnabled, dailyTime, weeklyEnabled, weeklyDayOfWeek, weeklyTime } = reminder.value;
    reminder.value = await api('/reminders/settings', 'PUT', {
      body: { dailyEnabled, dailyTime, weeklyEnabled, weeklyDayOfWeek, weeklyTime },
    });
    toast('提醒设置已保存');
  });
}
async function subscribe() {
  if (
    !session.user?.reminderTemplates.dailySyncTemplateId &&
    !session.user?.reminderTemplates.weeklyPlanTemplateId
  )
    return toast('当前尚未配置微信提醒模板');
  // Capture the user gesture before awaiting any network work.
  void run(async () => {
    if (!session.writable || !session.user) return;
    if (await renew(session.user.reminderTemplates))
      reminder.value = await api('/reminders/settings', 'GET');
  });
}
</script>
<template>
  <TabPage current="family" admin @retry="reload">
    <view class="title">我的与家庭</view>
    <view class="card">
      <view class="subtitle">{{ session.family?.name }}</view>
      <view class="row between" v-for="m in session.family?.members" :key="m.id">
        <text>{{ m.nickname || m.relationLabel }} · {{ m.relationLabel }} · {{ roles[m.role] }}</text>
        <view v-if="session.writable && !m.isCreator && m.userId !== session.user?.id" class="row">
          <button @tap="editMember(m)">调整</button
          ><button v-if="creator" class="danger" :disabled="busy" @tap="remove(m)">移除</button>
        </view>
      </view>
      <template v-if="session.writable">
        <view class="divider" />
        <view class="row"
          ><button @tap="openInvite('ADMIN', '配偶')">邀请配偶</button
          ><button @tap="openInvite('READONLY', '奶奶')">邀请奶奶</button
          ><button @tap="openInvite('READONLY', '阿姨')">邀请阿姨</button></view
        >
        <label>家庭名称<input v-model="name" maxlength="32" /></label
        ><button :disabled="busy" @tap="saveName">保存名称</button>
      </template>
    </view>
    <view v-if="baby" class="card">
      <view class="subtitle">宝宝档案 · {{ session.family?.baby.ageLabel }}</view>
      <view v-if="session.family?.baby.shouldPromptStageUpgrade" class="banner warn">
        <view>按当前月龄建议切换到{{ SEASONING_STAGE_LABELS[session.family.baby.recommendedStage] }}</view>
        <button
          v-if="session.writable"
          @tap="
            baby.seasoningStage = session.family.baby.recommendedStage;
            toast('已选中建议阶段，请点下方「保存宝宝档案」生效');
          "
        >
          选用建议阶段
        </button>
      </view>
      <template v-if="session.writable"
        ><BabyForm v-model="baby" :errors="babyErrors" /><button
          :class="{ primary: !panel }"
          :disabled="busy"
          @tap="saveBaby"
        >
          保存宝宝档案
        </button></template
      >
    </view>
    <view v-if="adult && session.writable" class="card">
      <view class="subtitle">大人晚餐偏好</view
      ><AdultForm v-model="adult" :count-error="countError" /><button
        class="strong"
        :disabled="busy"
        @tap="saveAdult"
      >
        保存大人偏好
      </button>
    </view>
    <view class="row"
      ><button :disabled="busy || session.offline" @tap="openReview">周回顾</button
      ><button v-if="session.writable" :disabled="busy" @tap="openReminders">微信定时提醒</button></view
    >
    <Sheet
      v-if="panel === 'invite' || panel === 'member'"
      :title="panel === 'invite' ? '邀请家庭成员' : '调整家庭成员'"
      @close="panel = ''"
    >
      <Choice
        v-if="panel === 'invite' || creator"
        label="角色"
        :options="roles"
        :model-value="role"
        @update:model-value="
          role = $event as Role;
          invite = undefined;
        "
      />
      <label>家庭称呼<input v-model="relation" maxlength="16" @input="invite = undefined" /></label>
      <button v-if="panel === 'member'" class="primary" :disabled="busy" @tap="saveMember">
        保存成员
      </button>
      <template v-else>
        <button v-if="!invite" class="primary" :disabled="busy" @tap="makeInvite">生成邀请</button>
        <view v-if="invite" class="card"
          ><view>有效至 {{ formatLocalTime(invite.expiresAt) }}</view
          ><view class="row">
            <!-- #ifdef MP-WEIXIN -->
            <button class="primary" open-type="share">发给微信好友</button>
            <!-- #endif -->
            <button @tap="copy(invite.token, '已复制家庭邀请口令')">复制邀请口令</button>
          </view></view
        >
      </template>
    </Sheet>
    <Sheet v-if="panel === 'conflicts'" title="未来菜单有冲突" @close="panel = ''">
      <view v-for="dish in conflicts" :key="dish.dishId" class="card danger"
        >{{ dish.planDate }} {{ meals[dish.mealType] }} · {{ dish.dishName
        }}<view>{{ dish.conflictReasons.join('、') }}</view></view
      >
      <button class="primary" :disabled="busy" @tap="resolve">一键替换</button>
    </Sheet>
    <Sheet v-if="panel === 'review' && review && !schedule" title="一周营养回顾" @close="panel = ''">
      <view class="row between"
        ><button :disabled="busy" @tap="moveWeek(-1)">上一周</button
        ><text>{{ review.weekStartDate }} 至 {{ review.weekEndDate }}</text
        ><button :disabled="busy || week >= monday()" @tap="moveWeek(1)">下一周</button></view
      >
      <StateBlock v-if="!review.hasMeals" title="本周还没有排餐记录，排好菜单后这里会自动生成营养均衡与最爱榜单" />
      <view class="card review-hero">
        <view class="review-eyebrow">WEEKLY NUTRITION · 宝宝本周吃了</view>
        <view class="row"><text class="hero-num numeric">{{ review.ingredientDiversityCount ?? '—' }}</text><text class="review-unit">种食材</text></view>
        <view class="review-delta"
          >较上周
          {{
            review.diversityDeltaFromLastWeek === null
              ? '—'
              : (review.diversityDeltaFromLastWeek > 0 ? '+' : '') + review.diversityDeltaFromLastWeek
          }}</view
        >
        <view class="row"
          ><text v-for="tag in review.ingredientTags" :key="tag" class="chip review-tag">{{ tag }}</text></view
        >
      </view>
      <view class="card">
        <view class="subtitle">五大类分布</view>
        <view class="nutrition-track">
          <view v-for="stat in review.nutritionStats" :key="stat.group" :class="'nutrition-' + stat.group" :style="{ width: (stat.percentage ?? 0) + '%' }" />
        </view>
        <view v-for="stat in review.nutritionStats" :key="stat.group" class="divider">
          <view class="row between"
            ><text>{{ stat.groupLabel }} · {{ stat.occurrences }} 次</text
            ><text>{{ stat.percentage === null ? '—' : stat.percentage.toFixed(1) + '%' }}</text></view
          >
          <view v-if="stat.percentage !== null" class="nutrition-track">
            <view :class="'nutrition-' + stat.group" :style="{ width: stat.percentage + '%' }" />
          </view>
          <view v-if="stat.zeroWarning" class="warn">{{ stat.zeroWarning }}</view>
        </view>
      </view>
      <view class="ranks">
        <view
          v-for="column in [
            { title: '宝宝最爱 TOP3', diner: 'BABY', items: review.babyTop3 },
            { title: '大人最爱 TOP3', diner: 'ADULT', items: review.adultTop3 },
          ]"
          :key="column.title"
          class="card"
        >
          <view class="subtitle">{{ column.title }}</view>
          <view v-if="!column.items.length">本周还没有标记「爱吃」的菜品，吃完记得随手点一下反馈哦</view>
          <view v-for="(item, rank) in column.items" :key="item.dishName" class="divider">
            <view class="row"><text class="numeric">{{ rank + 1 }}</text><FoodImage :name="item.dishName" :src="item.imageUrl" variant="small" /></view>
            <view>{{ item.dishName }} · {{ item.lovedCount }} 次</view
            ><button
              v-if="session.writable && item.recipeId"
              @tap="
                schedule = { recipeId: item.recipeId, diner: column.diner as Schemas['DinerTarget'] }
              "
            >
              加入下周菜单
            </button>
          </view>
        </view>
      </view>
    </Sheet>
    <AddRecipe
      v-if="schedule"
      :recipe-id="schedule.recipeId"
      :default-diner="schedule.diner"
      :default-date="addDays(monday(), 7)"
      @close="schedule = undefined"
      @saved="
        schedule = undefined;
        toast('已加入下周菜单');
      "
    />
    <Sheet v-if="panel === 'reminders' && reminder" title="微信定时提醒" @close="panel = ''">
      <view class="row between"
        ><text>晚间库存盘点</text
        ><switch :checked="reminder.dailyEnabled" @change="reminder.dailyEnabled = changedValue($event)"
      /></view>
      <picker
        mode="time"
        :value="reminder.dailyTime"
        @change="reminder.dailyTime = String($event.detail.value)"
        ><view class="field">{{ reminder.dailyTime }}</view></picker
      >
      <view
        >剩余 {{ reminder.dailyQuota }} 次{{
          reminder.dailyTemplateConfigured ? '' : ' · 模板未配置'
        }}</view
      >
      <view class="divider" />
      <view class="row between"
        ><text>每周排餐提醒</text
        ><switch
          :checked="reminder.weeklyEnabled"
          @change="reminder.weeklyEnabled = changedValue($event)"
      /></view>
      <picker
        :range="[...weekdays.slice(1), weekdays[0]]"
        :value="reminder.weeklyDayOfWeek - 1"
        @change="reminder.weeklyDayOfWeek = Number($event.detail.value) + 1"
        ><view class="field">{{ weekdays[reminder.weeklyDayOfWeek % 7] }}</view></picker
      >
      <picker
        mode="time"
        :value="reminder.weeklyTime"
        @change="reminder.weeklyTime = String($event.detail.value)"
        ><view class="field">{{ reminder.weeklyTime }}</view></picker
      >
      <view
        >剩余 {{ reminder.weeklyQuota }} 次{{
          reminder.weeklyTemplateConfigured ? '' : ' · 模板未配置'
        }}</view
      >
      <view class="row"
        ><button class="primary" :disabled="busy" @tap="saveReminders">保存提醒设置</button
        ><button :disabled="busy" @tap="subscribe">一键续订</button></view
      >
    </Sheet>
  </TabPage>
</template>
<style scoped>
.review-hero { background: var(--j-report); color: var(--j-on-color); border-color: var(--j-report); box-shadow: var(--j-report-shadow); border-radius: var(--r-organic-quick); }
.review-eyebrow { color: var(--j-report-accent); font-family: var(--font-num); font-size: var(--fs-caption); letter-spacing: var(--ls-overline); }
.review-unit, .review-delta { color: var(--j-report-muted); }
.review-tag { background: var(--j-hero-pill); color: var(--j-on-color); border: var(--bd-hero-edge); }
.hero-num { font-size: var(--fs-hero); line-height: var(--lh-hero); color: var(--j-report-accent); }
.ranks { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: var(--sp-2); }
@media (max-width: 360px) { .ranks { grid-template-columns: 1fr; } }
.ranks .card { padding: var(--sp-3); }
.ranks .subtitle { font-size: var(--fs-h3); }
.nutrition-track { display: flex; height: var(--sp-2); overflow: hidden; border-radius: var(--r-pill); background: var(--c-bg-sunken); }
.nutrition-RED_MEAT { background: var(--c-nutri-red); }
.nutrition-WHITE_MEAT { background: var(--c-nutri-white); }
.nutrition-FISH_SHRIMP { background: var(--c-nutri-sea); }
.nutrition-EGG_DAIRY_BEAN { background: var(--c-nutri-egg); }
.nutrition-VEG_FRUIT { background: var(--c-nutri-veg); }
</style>
