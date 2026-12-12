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
@import "@/styles/tokens.uni.css";
@import "@/styles/layout.tokens.css";
@import "@/styles/app.css";
</style>
