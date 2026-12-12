<script setup lang="ts">
import { onLaunch, onShow } from '@dcloudio/uni-app';
import { useSession } from './stores/session';
const session = useSession();
function captureInvite(options?: { query?: Record<string, string> }) {
  const token = options?.query?.inviteToken;
  if (token) session.inviteToken = token;
}
onLaunch(captureInvite);
onShow(captureInvite);
</script>
<style>
page {
  background: #fff6e8;
  color: #202d26;
  font-family: system-ui, sans-serif;
}
view,
text,
input,
textarea,
button {
  box-sizing: border-box;
}
.page {
  max-width: 780px;
  margin: auto;
  padding: 28rpx 28rpx calc(150rpx + env(safe-area-inset-bottom));
  font-size: 30rpx;
  line-height: 1.5;
}
.elder {
  font-size: max(36rpx, 18px);
  color: #18231b;
}
.elder .dish-title {
  font-size: max(44rpx, 22px);
}
.elder button {
  font-size: max(36rpx, 18px);
  min-height: 92rpx;
}
.title {
  font-size: 44rpx;
  font-weight: 800;
  margin-bottom: 14rpx;
}
.subtitle {
  font-size: 36rpx;
  font-weight: 750;
  margin-bottom: 12rpx;
}
.dish-title {
  font-size: 34rpx;
  font-weight: 700;
}
.card,
.banner {
  background: #fffdf8;
  border-radius: 26rpx;
  padding: 24rpx;
  margin: 0 0 20rpx;
  box-shadow: 0 4rpx 16rpx #493d1710;
  overflow-wrap: anywhere;
}
.row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 12rpx;
}
.between {
  justify-content: space-between;
}
.grow {
  flex: 1;
  min-width: 0;
}
.chip {
  background: #e9f6ee;
  color: #185732;
  border-radius: 999rpx;
  padding: 4rpx 16rpx;
  display: inline-block;
}
.warn {
  color: #864600;
  background: #ffebce;
}
.danger {
  color: #9f2020;
  background: #ffe6e2;
}
.muted {
  color: #526057;
}
button {
  background: #e9f6ee;
  color: #145231;
  font-size: 28rpx;
  border-radius: 20rpx;
  padding: 6rpx 20rpx;
  margin: 0;
  line-height: 1.6;
  min-height: 64rpx;
  display: inline-flex;
  align-items: center;
  justify-content: center;
}
button::after {
  border: none;
}
button.primary,
button.selected {
  background: #2f9e66;
  color: #0c2517;
  font-weight: 750;
}
button.selected {
  outline: 2px solid #195434;
}
button[disabled] {
  opacity: 0.55;
}
input,
textarea,
.field {
  width: 100%;
  background: #f4f1e8;
  border: 1px solid #dcd8cb;
  border-radius: 14rpx;
  min-height: 72rpx;
  padding: 14rpx;
  margin: 10rpx 0;
  color: #202d26;
}
textarea {
  height: 170rpx;
}
label {
  display: block;
  margin-top: 10rpx;
}
.thumbnail {
  width: 128rpx;
  height: 106rpx;
  border-radius: 16rpx;
  background: #e8ede1;
  flex: none;
}
.hero {
  width: 100%;
  height: 420rpx;
  border-radius: 22rpx;
}
.checked {
  text-decoration: line-through;
}
.divider {
  border-top: 1px solid #e8e3d8;
  margin: 16rpx 0;
}
.pre {
  white-space: pre-wrap;
}
</style>
