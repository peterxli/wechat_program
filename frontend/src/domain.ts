import type { Schemas } from './api/client'
export const meals = {
  BREAKFAST: '早餐',
  AM_SNACK: '上午加餐',
  LUNCH: '午餐',
  PM_SNACK: '下午加餐',
  DINNER: '晚餐',
} as const
export const makers = {
  BREAKFAST: '夫妻快手',
  AM_SNACK: '随手准备',
  LUNCH: '奶奶制作',
  PM_SNACK: '随手准备',
  DINNER: '阿姨制作',
}
export const storage = {
  MEAT_EGG_SEAFOOD: '肉蛋鱼虾',
  FRESH_VEG: '新鲜蔬菜',
  FRUIT_DAIRY: '水果奶制品',
  FROZEN_SEMI: '冷冻半成品',
  GRAIN_DRY: '主食干货',
} as const
export const stock = { PLENTY: '有', LOW: '快没了', OUT: '用完了' } as const
export const SEASONING_STAGE_LABELS = {
  NO_SALT: '无盐无调味（<12月）',
  LIGHT_SALT: '少盐少酱油·逐步大人同吃',
  FAMILY_LIGHT: '家庭清淡同吃（24月+）',
} satisfies Record<Schemas['SeasoningStage'], string>

export function familyInvitePath(invite?: Pick<Schemas['FamilyInviteDto'], 'token' | 'sharePath'>) {
  if (!invite) return '/pages/menu/index'
  return invite.sharePath || '/pages/onboarding/index?inviteToken=' + encodeURIComponent(invite.token)
}

const uncertainFieldLabels: Record<string, string> = {
  name: '菜名',
  targetAudience: '适用对象',
  ingredients: '食材',
  steps: '做法',
  mealTypes: '适用餐次',
  babyPrepNotes: '宝宝处理细节',
  makerStyles: '制作人风格',
  isFrozenSemi: '是否为冷冻半成品',
  imageUrl: '成品配图',
  isIncompleteDraft: '草稿完整度',
  flavorTags: '口味',
  minAgeMonths: '适用月龄',
  cookMinutes: '耗时',
  supportsHiddenVeg: '是否支持藏菜',
}
export function uncertainRecipeLabels(fields: string[]) {
  return [
    ...new Set(
      fields.map((field) =>
        Object.prototype.hasOwnProperty.call(uncertainFieldLabels, field) ? uncertainFieldLabels[field] : '其他内容',
      ),
    ),
  ]
}
export const counts = { '1': '1 道', '2': '2 道', '2_3': '2–3 道', '3': '3 道', '4': '4 道' } as const
export const countOptions: ReadonlyArray<readonly [Schemas['DishCountRule'], string]> = [
  ['1', '1 道'],
  ['2', '2 道'],
  ['2_3', '2–3 道'],
  ['3', '3 道'],
  ['4', '4 道'],
]
export const flavors = {
  HOME_LIGHT: '家常清淡',
  MILD_SPICY: '微辣',
  SOUR_SPICY: '酸辣',
  BRAISED: '红烧',
  WARM_SOUP: '温热汤羹',
} as const
export const audience = {
  BABY_ONLY: '宝宝专属',
  ADULT_ONLY: '大人专属',
  ONE_POT_BOTH: '一锅出',
} as const
export const styles = {
  COUPLE_QUICK: '夫妻快手',
  GRANDMA_HOME: '奶奶家常',
  AUNTIE_DINNER: '阿姨晚餐',
} as const
export const diners = { BABY: '宝宝', ADULT: '大人' } as const
export const ratings = { LOVED: '爱吃', NORMAL: '一般', REJECTED: '拒吃' } as const
export const mealTypes = Object.keys(meals) as Schemas['MealType'][]
export const categories = Object.keys(storage) as Schemas['StorageCategory'][]
export const weekdays = ['周日', '周一', '周二', '周三', '周四', '周五', '周六']
export function dateKey(date = new Date()) {
  return [
    date.getFullYear(),
    String(date.getMonth() + 1).padStart(2, '0'),
    String(date.getDate()).padStart(2, '0'),
  ].join('-')
}
export function dateAt(key: string) {
  return new Date(key + 'T12:00:00')
}
export function addDays(key: string, days: number) {
  const date = dateAt(key)
  date.setDate(date.getDate() + days)
  return dateKey(date)
}
export function monday(key = dateKey()) {
  return addDays(key, -((dateAt(key).getDay() + 6) % 7))
}
export const split = (value: string) => [
  ...new Set(
    value
      .split(/[，,、\s]+/u)
      .map((x) => x.trim())
      .filter(Boolean),
  ),
]
export const sameName = (a: string, b: string) =>
  a.trim().normalize('NFKC').toLowerCase() === b.trim().normalize('NFKC').toLowerCase()
export const groups = {
  allergens: '过敏原',
  bannedIngredients: '绝对不吃',
  hiddenIngredients: '不太爱吃/藏着吃',
} as const
export type TagGroup = keyof typeof groups
export type Tags = Pick<Schemas['BabyProfileUpdateRequest'], TagGroup>
export function moveTag(tags: Tags, group: TagGroup, name: string): Tags {
  const next = { ...tags }
  for (const key of Object.keys(groups) as TagGroup[])
    next[key] = tags[key].filter((tag) => !sameName(tag, name))
  next[group].push(name.trim())
  return next
}
export function validateBaby(profile: Schemas['BabyProfileUpdateRequest']) {
  const errors: Record<string, string> = {}
  if (!profile.nickname.trim() || profile.nickname.trim().length > 12)
    errors.nickname = '请填写宝宝昵称（最多 12 字）'
  if (
    !profile.birthDate ||
    !Number.isFinite(dateAt(profile.birthDate).getTime()) ||
    profile.birthDate > dateKey()
  )
    errors.birthDate = '请选择正确的宝宝出生日期'
  return errors
}
export function validateAdult(dinerCount: number) {
  return Number.isInteger(dinerCount) && dinerCount >= 1 && dinerCount <= 8
    ? ''
    : '请选择 1–8 人之间的晚餐人数'
}
export function validateRecipe(recipe: Schemas['RecipeUpsertRequest']) {
  const errors: Record<string, string> = {}
  if (!recipe.name.trim() || recipe.name.trim().length > 30) errors.name = '请填写菜名'
  if (!recipe.imageUrl) errors.imageUrl = '请上传成品图或匹配参考成品图'
  if (!recipe.targetAudience) errors.targetAudience = '请选择适用对象'
  if (!recipe.mealTypes.length) errors.mealTypes = '请至少选择一个餐次'
  const list = (recipe.ingredients || []).map((item) => item.name)
  if (!recipe.isDraft && !list.length) errors.ingredients = '请至少添加 1 项食材'
  const duplicate = list.find((name, index) =>
    list.slice(0, index).some((previous) => sameName(name, previous)),
  )
  if (duplicate) errors.ingredients = '食材「' + duplicate.trim() + '」重复，请合并为一行'
  else if (list.some((name) => !name.trim() || name.trim().length > 15))
    errors.ingredients = '每项食材须为 1–15 字'
  const steps = recipe.steps?.trim() || ''
  if (steps.length > 500 || (!recipe.isDraft && steps.length < 5))
    errors.steps = recipe.isDraft ? '做法最多 500 字' : '请填写简易做法（至少 5 字）'
  if ((recipe.babyPrepNotes?.length || 0) > 200) errors.babyPrepNotes = '宝宝处理细节最多 200 字'
  if (
    recipe.minAgeMonths !== undefined &&
    (!Number.isInteger(recipe.minAgeMonths) || recipe.minAgeMonths < 6 || recipe.minAgeMonths > 72)
  )
    errors.minAgeMonths = '适用月龄须为 6–72 的整数'
  if (
    recipe.cookMinutes !== undefined &&
    (!Number.isInteger(recipe.cookMinutes) || recipe.cookMinutes < 1 || recipe.cookMinutes > 180)
  )
    errors.cookMinutes = '制作耗时须为 1–180 的整数'
  return errors
}
export function adoption(
  option: Schemas['FridgeClearOptionDto'],
  planDate: string,
): Schemas['FridgeClearAdoptRequest'] {
  const mealSlots = option.mealSlots.map((slot) => ({
    mealType: slot.mealType,
    adultIncludeStaple: slot.adultIncludeStaple,
    babyRecipeIds: slot.babyRecipes.map((recipe) => recipe.id),
    adultRecipeIds: slot.adultRecipes.map((recipe) => recipe.id),
  }))
  if (option.scope === 'TOMORROW_FULL_DAY') {
    if (mealSlots.length !== 5 || new Set(mealSlots.map((slot) => slot.mealType)).size !== 5)
      throw new Error('清冰箱方案缺少餐次，请重新生成')
    return { planDate, mealSlots }
  }
  if (mealSlots.length !== 1) throw new Error('清冰箱方案缺少餐次，请重新生成')
  return { planDate, ...mealSlots[0] }
}

export function recipePayload(value: Schemas['RecipeUpsertRequest']): Schemas['RecipeUpsertRequest'] {
  const {
    name,
    imageUrl,
    imageSource,
    targetAudience,
    mealTypes,
    makerStyles,
    flavorTags,
    minAgeMonths,
    isFrozenSemi,
    supportsHiddenVeg,
    cookMinutes,
    ingredients,
    steps,
    babyPrepNotes,
    isDraft,
  } = value
  return {
    name: name.trim(),
    imageUrl,
    imageSource,
    targetAudience,
    mealTypes,
    makerStyles,
    flavorTags,
    minAgeMonths,
    isFrozenSemi,
    supportsHiddenVeg,
    cookMinutes,
    ingredients: ingredients?.map((x) => ({ name: x.name.trim(), amount: x.amount?.trim() })),
    steps: steps?.trim(),
    babyPrepNotes: babyPrepNotes?.trim(),
    isDraft,
  }
}
