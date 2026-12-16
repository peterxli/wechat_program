<script setup lang="ts">
import { onLaunch, onShow } from '@dcloudio/uni-app';
import { usePrivacy } from './stores/privacy';
import { useSession } from './stores/session';
const session = useSession();
const privacy = usePrivacy();
function captureInvite(options?: { query?: Record<string, string> }) {
  const token = options?.query?.inviteToken;
  if (token) session.inviteToken = token;
}
onLaunch((options) => {
  privacy.init();
  captureInvite(options);
});
onShow(captureInvite);
</script>
<style>
@import "@/styles/tokens.uni.css";
@import "@/styles/layout.tokens.css";
@import "@/styles/app.css";
</style>
