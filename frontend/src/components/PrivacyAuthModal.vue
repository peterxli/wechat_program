<script setup lang="ts">
import Sheet from './Sheet.vue';
import { toast } from '../services';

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
  <Sheet title="图片使用与隐私" @close="$emit('close')">
    <view class="card"
      >仅将你选中的图片用于食材识别或菜谱配图。请避免选入含姓名、地址等个人信息的图片。</view
    >
    <!-- #ifdef MP-WEIXIN -->
    <button @tap="privacyContract">查看小程序隐私保护指引</button>
    <button
      class="primary"
      open-type="agreePrivacyAuthorization"
      @agreeprivacyauthorization="onAgree"
    >
      同意并选择图片
    </button>
    <!-- #endif -->
    <!-- #ifndef MP-WEIXIN -->
    <button class="primary" @tap="onAgree">同意并选择图片</button>
    <!-- #endif -->
  </Sheet>
</template>
