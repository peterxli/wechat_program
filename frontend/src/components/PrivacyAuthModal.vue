<script setup lang="ts">
import Sheet from './Sheet.vue';
import { toast } from '../services';
import { PRIVACY_AGREE_BUTTON_ID } from '../stores/privacy';

withDefaults(
  defineProps<{
    title?: string;
    description?: string;
    confirmText?: string;
    buttonId?: string;
  }>(),
  {
    title: '图片使用与隐私',
    description: '仅将你选中的图片用于食材识别或菜谱配图。请避免选入含姓名、地址等个人信息的图片。',
    confirmText: '同意并选择图片',
    buttonId: PRIVACY_AGREE_BUTTON_ID,
  },
);

const emit = defineEmits<{ close: []; agreed: [] }>();

function privacyContract() {
  if (typeof wx !== 'undefined' && typeof wx.openPrivacyContract === 'function') {
    wx.openPrivacyContract({
      fail: () => toast('暂无法打开隐私保护指引，请稍后重试'),
    });
  } else {
    toast('请在微信客户端查看小程序隐私保护指引');
  }
}

function onAgree() {
  emit('agreed');
}
</script>
<template>
  <Sheet :title="title" elevated @close="$emit('close')">
    <view class="card">{{ description }}</view>
    <!-- #ifdef MP-WEIXIN -->
    <button @tap="privacyContract">查看小程序隐私保护指引</button>
    <button
      :id="buttonId"
      class="primary"
      open-type="agreePrivacyAuthorization"
      @agreeprivacyauthorization="onAgree"
    >
      {{ confirmText }}
    </button>
    <!-- #endif -->
    <!-- #ifndef MP-WEIXIN -->
    <button class="primary" @tap="onAgree">{{ confirmText }}</button>
    <!-- #endif -->
  </Sheet>
</template>
