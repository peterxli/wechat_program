import { onShow } from '@dcloudio/uni-app'
import { ref } from 'vue'
import { ApiError } from './api/client'
import { present } from './services'
import { useSession } from './stores/session'
export function openTab(load: () => Promise<void>, admin = false) {
  const session = useSession()
  async function show() {
    // #ifdef H5
    uni.hideTabBar({ animation: false, fail: () => {} })
    // #endif
    if (!(await session.refresh())) return
    if (session.inviteToken || !session.user?.hasFamily) {
      uni.navigateTo({ url: '/pages/onboarding/index' })
      return
    }
    if (admin && session.elder) {
      uni.switchTab({ url: '/pages/menu/index' })
      return
    }
    try {
      await load()
    } catch (error) {
      present(error)
    }
  }
  onShow(show)
  return show
}
export function useAction() {
  const busy = ref(false)
  async function run<T>(
    action: () => Promise<T>,
    refresh?: (latest: unknown) => Promise<void>,
  ): Promise<T | undefined> {
    if (busy.value) return
    busy.value = true
    try {
      return await action()
    } catch (error) {
      present(error)
      if (error instanceof ApiError && error.status === 409 && error.code === 'CONFLICT_REFRESHED') {
        const data = error.data as { latestData?: unknown } | undefined
        try {
          await refresh?.(data?.latestData)
        } catch (refreshError) {
          present(refreshError)
        }
      }
    } finally {
      busy.value = false
    }
  }
  return { busy, run }
}
