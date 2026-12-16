import { api, ApiError, type Schemas } from './api/client'
import { OfflineError } from './transport'
import { addDays, dateAt, dateKey, meals, weekdays } from './domain'
export function toast(title: string) {
  uni.showToast({ title, icon: 'none', duration: 2600 })
}
export function confirm(content: string, title = '请确认') {
  return new Promise<boolean>((resolve) =>
    uni.showModal({ title, content, success: (x) => resolve(x.confirm), fail: () => resolve(false) }),
  )
}
export function copy(text: string, success: string) {
  const data = String(text ?? '')
  if (!data.trim()) {
    toast('暂无可复制的内容')
    return
  }
  uni.setClipboardData({
    data,
    showToast: false,
    success: () => {
      try {
        uni.hideToast()
      } catch {
        /* Ignore hideToast errors on runtimes without a native clipboard toast. */
      }
      toast(success)
    },
    fail: (err) => {
      console.warn('[copy] setClipboardData failed', err)
      const errno = (err as { errno?: number } | undefined)?.errno
      const errMsg = String((err as { errMsg?: string } | undefined)?.errMsg || '')
      if (errno === 112 || /not declared in the privacy agreement/i.test(errMsg)) {
        toast('请先在小程序后台隐私指引中补充「剪贴板」权限')
      } else if (errno === 104 || errno === 103 || /privacy permission/i.test(errMsg)) {
        toast('请先同意小程序隐私保护指引后再复制')
      } else {
        toast('复制失败，请重试')
      }
    },
  })
}
export function cacheRead<T>(key: string): T | undefined {
  try {
    return uni.getStorageSync(key) || undefined
  } catch {
    return undefined
  }
}
export function cacheWrite(key: string, value: unknown) {
  try {
    uni.setStorageSync(key, value)
    uni.setStorageSync(key + ':cached-at', Date.now())
  } catch {
    /* Storage quotas must not block online reads. */
  }
}
export async function cached<T>(key: string, fetch: () => Promise<T>, offline?: (timestamp?: number) => void): Promise<T> {
  try {
    const data = await fetch()
    cacheWrite(key, data)
    return data
  } catch (error) {
    if (!(error instanceof OfflineError)) throw error
    const data = cacheRead<T>(key)
    if (data === undefined) throw error
    offline?.(cacheRead<number>(key + ':cached-at'))
    return data
  }
}
export function present(error: unknown) {
  if (error instanceof ApiError && error.fieldErrors?.length) {
    toast(error.fieldErrors.map((item) => item.message).join('；'))
    return
  }
  toast(error instanceof Error ? error.message : '这次未能完成，内容已保留，请重试')
}
export async function renew(templates: Schemas['CurrentUserDto']['reminderTemplates']) {
  const types = ['DAILY_SYNC', 'WEEKLY_PLAN'] as const
  const ids = [templates.dailySyncTemplateId, templates.weeklyPlanTemplateId]
  if (!ids.some(Boolean) || typeof wx === 'undefined' || !wx.requestSubscribeMessage) return false
  const result = await new Promise<Record<string, unknown>>((resolve) =>
    wx.requestSubscribeMessage({
      tmplIds: [...new Set(ids.filter(Boolean))],
      success: resolve,
      fail: () => resolve({}),
    }),
  )
  const accepted = types.filter((_, i) => ids[i] && result[ids[i]] === 'accept')
  if (accepted.length) await api('/reminders/subscribe-ack', 'POST', { body: { types: accepted } })
  return accepted.length > 0
}
export function shareFallback(meal: Schemas['MealPlanDto'], recipient: string) {
  const date =
    meal.planDate === addDays(dateKey(), 1)
      ? '明天'
      : meal.planDate === dateKey()
        ? '今天'
        : meal.planDate
  const lines = [
    recipient +
      '，' +
      date +
      '（' +
      weekdays[dateAt(meal.planDate).getDay()] +
      '）' +
      meals[meal.mealType] +
      '菜单来啦：',
    '',
    '【宝宝饭】',
  ]
  const describe = (dishes: Schemas['MealPlanDishDto'][], baby: boolean) =>
    dishes.flatMap((dish, index) => [
      index + 1 + '. ' + dish.name + (dish.isFrozenSemi ? '（常备冷冻半成品）' : ''),
      '- 食材：' + dish.ingredients.map((x) => [x.name, x.amount].filter(Boolean).join(' ')).join('、'),
      (baby ? '- 做法与宝宝细节：' : '- 做法：') +
        [dish.steps, baby ? dish.babyPrepNotes : ''].filter(Boolean).join('；'),
    ])
  lines.push(...describe(meal.babyDishes, true))
  if (meal.mealType === 'DINNER')
    lines.push(
      '',
      '【大人饭】',
      meal.adultIncludeStaple ? '大人含主食' : '大人不用做主食',
      ...describe(meal.adultDishes, false),
    )
  lines.push('', '【实用小贴士】')
  if (meal.sharedIngredients.length)
    lines.push('- 食材复用：' + meal.sharedIngredients.join('、') + '宝宝和大人共用，一起备料更省事')
  const dishes = [...meal.babyDishes, ...meal.adultDishes]
  const prep = dishes.filter((x) => x.isFrozenSemi || /泡发|焯水/.test(x.steps + ' ' + x.babyPrepNotes))
  if (prep.length)
    lines.push(
      '- 提前备料/解冻：' +
        prep
          .map((x) => x.name + (x.isFrozenSemi ? '按做法提前解冻或蒸热' : '按做法提前泡发或焯水'))
          .join('、'),
    )
  const buy = [
    ...new Set(
      dishes.flatMap((x) =>
        x.ingredients
          .filter((i) => i.storageCategory === 'FRESH_VEG' && i.inventoryStatus !== 'PLENTY')
          .map((i) => i.name),
      ),
    ),
  ]
  if (buy.length) lines.push('- 顺路采购：' + buy.join('、'))
  return lines.join('\n')
}
