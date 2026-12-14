import { computed, ref } from 'vue'
import { defineStore } from 'pinia'
import { api, type Schemas } from '../api/client'
import { cached, cacheRead, present, renew } from '../services'
export const tabs = [
  { key: 'menu', label: '菜单', icon: '日' },
  { key: 'groceries', label: '买菜', icon: '采' },
  { key: 'inventory', label: '库存', icon: '仓', admin: true },
  { key: 'recipes', label: '菜谱库', icon: '谱' },
  { key: 'family', label: '我的与家庭', icon: '家', admin: true },
]
export const visibleTabs = (elder: boolean) => tabs.filter((tab) => !elder || !tab.admin)
export const canEdit = (user?: Pick<Schemas['CurrentUserDto'], 'activeRole' | 'elderReadonlyMode'>) =>
  user?.activeRole === 'ADMIN' && !user.elderReadonlyMode
export const useSession = defineStore('session', () => {
  const user = ref<Schemas['CurrentUserDto'] | undefined>(cacheRead('session:user'))
  const family = ref<Schemas['FamilyDetailDto']>()
  const inviteToken = ref('')
  const pendingPanel = ref('')
  const offline = ref(false)
  const cacheTimestamp = ref<number>()
  function useCached(timestamp?: number) {
    offline.value = true
    cacheTimestamp.value = timestamp
  }
  const pending = ref(false)
  const ready = ref(false)
  const elder = computed(() => user.value?.elderReadonlyMode || user.value?.activeRole === 'READONLY')
  const writable = computed(() => ready.value && canEdit(user.value) && !offline.value)
  const familyKey = computed(
    () => 'user:' + user.value?.id + ':family:' + user.value?.activeFamilyId + ':',
  )
  let inFlight: Promise<boolean> | undefined
  async function refresh() {
    if (inFlight) return inFlight
    pending.value = true
    inFlight = (async () => {
      try {
        offline.value = false
        cacheTimestamp.value = undefined
        user.value = await cached(
          'session:user',
          () => api('/auth/me', 'GET'),
          useCached,
        )
        if (user.value.hasFamily)
          family.value = await cached(
            familyKey.value + 'detail',
            () => api('/families/current', 'GET'),
            useCached,
          )
        else family.value = undefined
        ready.value = true
        return true
      } catch (error) {
        ready.value = false
        present(error)
        return false
      }
    })().finally(() => {
      pending.value = false
      inFlight = undefined
    })
    return inFlight
  }
  function subscribe() {
    if (!writable.value || !user.value) return
    void renew(user.value.reminderTemplates).catch(present)
  }
  return {
    user,
    family,
    inviteToken,
    pendingPanel,
    elder,
    writable,
    offline,
    cacheTimestamp,
    useCached,
    pending,
    ready,
    familyKey,
    refresh,
    subscribe,
  }
})
