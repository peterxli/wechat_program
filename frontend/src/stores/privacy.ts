import { ref } from 'vue'
import { defineStore } from 'pinia'

type PrivacyResolvePayload = { buttonId?: string; event: 'agree' | 'disagree' }
type PrivacyResolve = (payload: PrivacyResolvePayload) => void
type PrivacyEventInfo = { referrer?: string }
type WxWithPrivacy = {
  onNeedPrivacyAuthorization?: (
    listener: (resolve: PrivacyResolve, eventInfo?: PrivacyEventInfo) => void,
  ) => void
}

export const PRIVACY_AGREE_BUTTON_ID = 'agree-privacy-btn'

let listenerRegistered = false
const pendingResolvers: PrivacyResolve[] = []

function describeReferrer(referrer?: string) {
  if (referrer && /clipboard/i.test(referrer)) {
    return '为了把菜单、买菜清单或做法一键复制到剪贴板，请先阅读并同意小程序隐私保护指引。'
  }
  if (referrer && /choose|camera|image|media/i.test(referrer)) {
    return '为了使用拍照或选图完成食材识别与菜谱配图，请先阅读并同意小程序隐私保护指引。'
  }
  return '使用复制、拍照或选图等功能前，请先阅读并同意小程序隐私保护指引。'
}

export const usePrivacy = defineStore('privacy', () => {
  const open = ref(false)
  const title = ref('小程序隐私保护指引')
  const description = ref(describeReferrer())
  const confirmText = ref('同意并继续')

  function init() {
    if (listenerRegistered || typeof wx === 'undefined') return
    const client = wx as unknown as WxWithPrivacy
    if (typeof client.onNeedPrivacyAuthorization !== 'function') return
    listenerRegistered = true
    client.onNeedPrivacyAuthorization((resolve: PrivacyResolve, eventInfo?: PrivacyEventInfo) => {
      pendingResolvers.push(resolve)
      description.value = describeReferrer(eventInfo?.referrer)
      open.value = true
    })
  }

  function flush(payload: PrivacyResolvePayload) {
    open.value = false
    while (pendingResolvers.length) {
      const resolve = pendingResolvers.shift()
      try {
        resolve?.(payload)
      } catch {
        /* Ignore already-settled privacy callbacks. */
      }
    }
  }

  function agree(buttonId = PRIVACY_AGREE_BUTTON_ID) {
    flush({ buttonId, event: 'agree' })
  }

  function disagree() {
    flush({ event: 'disagree' })
  }

  return {
    open,
    title,
    description,
    confirmText,
    init,
    agree,
    disagree,
  }
})
