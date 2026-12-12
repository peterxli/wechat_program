<script setup lang="ts">
import Choice from './Choice.vue';
import TagEditor from './TagEditor.vue';
import { dateKey, SEASONING_STAGE_LABELS } from '../domain';
import type { Schemas } from '../api/client';
defineProps<{ errors?: Record<string, string> }>();
const baby = defineModel<Schemas['BabyProfileUpdateRequest']>({ required: true });
</script>
<template>
  <view>
    <label id="baby-nickname"
      >宝宝昵称<input v-model="baby.nickname" maxlength="12" :class="{ danger: errors?.nickname }"
    /></label>
    <view v-if="errors?.nickname" class="danger">{{ errors.nickname }}</view>
    <label id="baby-birthDate"
      >宝宝生日<picker
        mode="date"
        :end="dateKey()"
        :value="baby.birthDate"
        @change="baby.birthDate = String($event.detail.value)"
        ><view class="field" :class="{ danger: errors?.birthDate }">{{
          baby.birthDate || '选择日期'
        }}</view></picker
      ></label
    >
    <view v-if="errors?.birthDate" class="danger">{{ errors.birthDate }}</view>
    <Choice
      label="调味阶段"
      :options="SEASONING_STAGE_LABELS"
      :model-value="baby.seasoningStage"
      @update:model-value="baby.seasoningStage = $event as Schemas['SeasoningStage']"
    />
    <TagEditor :model-value="baby" @update:model-value="Object.assign(baby, $event)" />
  </view>
</template>
