export const MEAL_TYPES = ['BREAKFAST', 'AM_SNACK', 'LUNCH', 'PM_SNACK', 'DINNER'] as const;
export type MealType = (typeof MEAL_TYPES)[number];
export const STORAGE_CATEGORIES = ['MEAT_EGG_SEAFOOD', 'FRESH_VEG', 'FRUIT_DAIRY', 'FROZEN_SEMI', 'GRAIN_DRY'] as const;
export type StorageCategory = (typeof STORAGE_CATEGORIES)[number];
export const NUTRITION_GROUPS = ['RED_MEAT', 'WHITE_MEAT', 'FISH_SHRIMP', 'EGG_DAIRY_BEAN', 'VEG_FRUIT', 'SEASONING'] as const;
export type NutritionGroup = (typeof NUTRITION_GROUPS)[number];
export const FIVE_GROUPS = ['RED_MEAT', 'WHITE_MEAT', 'FISH_SHRIMP', 'EGG_DAIRY_BEAN', 'VEG_FRUIT'] as const;
export const INVENTORY_STATUSES = ['PLENTY', 'LOW', 'OUT'] as const;
export type InventoryStatus = (typeof INVENTORY_STATUSES)[number];
export const TARGET_AUDIENCES = ['BABY_ONLY', 'ADULT_ONLY', 'ONE_POT_BOTH'] as const;
export type TargetAudience = (typeof TARGET_AUDIENCES)[number];
export const MAKER_STYLES = ['COUPLE_QUICK', 'GRANDMA_HOME', 'AUNTIE_DINNER'] as const;
export type MakerStyle = (typeof MAKER_STYLES)[number];
export const FLAVOR_TAGS = ['HOME_LIGHT', 'MILD_SPICY', 'SOUR_SPICY', 'BRAISED', 'WARM_SOUP'] as const;
export type FlavorTag = (typeof FLAVOR_TAGS)[number];
export const DINER_TARGETS = ['BABY', 'ADULT'] as const;
export type DinerTarget = (typeof DINER_TARGETS)[number];
export const FEEDBACK_RATINGS = ['LOVED', 'NORMAL', 'REJECTED'] as const;
export type FeedbackRating = (typeof FEEDBACK_RATINGS)[number];
export const IMAGE_SOURCES = ['CURATED', 'USER_PHOTO', 'AI_CACHED'] as const;
export type ImageSource = (typeof IMAGE_SOURCES)[number];
export const PLAN_SOURCES = ['HYBRID_AI', 'RULE_FALLBACK', 'FRIDGE_CLEAR', 'MANUAL'] as const;
export type PlanSource = (typeof PLAN_SOURCES)[number];
export const SEASONING_STAGES = ['NO_SALT', 'LIGHT_SALT', 'FAMILY_LIGHT'] as const;
export type SeasoningStage = (typeof SEASONING_STAGES)[number];
export const DISH_COUNT_RULES = ['1', '2', '2_3', '3', '4'] as const;
export type DishCountRule = (typeof DISH_COUNT_RULES)[number];
export const FAMILY_ROLES = ['ADMIN', 'READONLY'] as const;
export type FamilyRole = (typeof FAMILY_ROLES)[number];

export const MEAL_LABEL: Record<MealType, string> = {
  BREAKFAST: '早餐',
  AM_SNACK: '上午加餐',
  LUNCH: '午餐',
  PM_SNACK: '下午加餐',
  DINNER: '晚餐',
};
export const MAKER_LABEL: Record<MealType, string> = {
  BREAKFAST: '夫妻快手',
  AM_SNACK: '随手准备',
  LUNCH: '奶奶制作',
  PM_SNACK: '随手准备',
  DINNER: '阿姨制作',
};
export const MAKER_CALL: Record<string, string> = {
  夫妻快手: '家人',
  随手准备: '家人',
  奶奶制作: '奶奶',
  阿姨制作: '阿姨',
};
export const STORAGE_LABEL: Record<StorageCategory, string> = {
  MEAT_EGG_SEAFOOD: '肉蛋水产',
  FRESH_VEG: '新鲜蔬菜',
  FRUIT_DAIRY: '水果奶品',
  FROZEN_SEMI: '冷冻半成品',
  GRAIN_DRY: '粮油干货',
};
/** 买菜动线分组顺序 */
export const GROCERY_ORDER: StorageCategory[] = ['FRESH_VEG', 'MEAT_EGG_SEAFOOD', 'FRUIT_DAIRY', 'FROZEN_SEMI', 'GRAIN_DRY'];
export const NUTRITION_LABEL: Record<(typeof FIVE_GROUPS)[number], string> = {
  RED_MEAT: '红肉',
  WHITE_MEAT: '白肉',
  FISH_SHRIMP: '鱼虾水产',
  EGG_DAIRY_BEAN: '蛋奶豆制品',
  VEG_FRUIT: '蔬菜水果',
};
export const STATUS_LABEL: Record<InventoryStatus, string> = { PLENTY: '有', LOW: '快没了', OUT: '用完了' };
export const AI_DISCLAIMER = '菜谱由系统结合宝宝月龄与饮食红线智能推荐，仅供参考，请根据宝宝实际情况调整。';
export const SEASONING_STAGE_BY_AGE = (months: number): SeasoningStage =>
  months < 12 ? 'NO_SALT' : months < 24 ? 'LIGHT_SALT' : 'FAMILY_LIGHT';
const STAGE_ORDER: SeasoningStage[] = ['NO_SALT', 'LIGHT_SALT', 'FAMILY_LIGHT'];
export const stageRank = (s: SeasoningStage) => STAGE_ORDER.indexOf(s);
