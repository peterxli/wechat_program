<script setup lang="ts">
import Sheet from './Sheet.vue';
function privacyContract() {
  wx.openPrivacyContract({});
}
defineEmits<{ close: []; agreed: [] }>();
</script>
<template>
  <Sheet title="图片使用与隐私" @close="$emit('close')">
    <view class="card"
      >仅将你选中的图片用于食材识别或菜谱配图。请避免选入含姓名、地址等个人信息的图片。</view
    >
    <!-- #ifdef MP-WEIXIN -->
    <button @tap="privacyContract">查看小程序隐私保护指引</button>
    <!-- #endif -->
    <button class="primary" @tap="$emit('agreed')">同意并选择图片</button>
  </Sheet>
</template>
