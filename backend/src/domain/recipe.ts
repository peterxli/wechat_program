import type {
  DinerTarget,
  FlavorTag,
  ImageSource,
  MakerStyle,
  MealType,
  NutritionGroup,
  StorageCategory,
  TargetAudience,
} from './constants';
import { IngredientDictionary, STAPLE_STD, type RecipeIngredientItem } from './ingredients';

export type DishRole = 'STAPLE' | 'SOUP' | 'PROTEIN' | 'VEG_EGG' | 'FRUIT' | 'DAIRY_SNACK' | 'SNACK';

export interface RecipeModel {
  id: number;
  familyId: number | null;
  name: string;
  imageUrl: string;
  imageSource: ImageSource;
  targetAudience: TargetAudience;
  mealTypes: MealType[];
  makerStyles: MakerStyle[];
  flavorTags: FlavorTag[];
  minAgeMonths: number;
  isFrozenSemi: boolean;
  supportsHiddenVeg: boolean;
  cookMinutes: number;
  ingredients: RecipeIngredientItem[];
  steps: string;
  babyPrepNotes: string;
  isDraft: boolean;
  updatedAt: Date;
  // 派生
  role: DishRole;
  /** 非调味标准食材集合 */
  stdSet: Set<string>;
  /** 核心复用食材（肉、鱼虾、主蔬菜），按菜谱出现顺序 */
  coreStd: string[];
  /** 出现的五大营养类 */
  groups: Set<NutritionGroup>;
}

export interface RecipeRowLike {
  id: bigint;
  familyId: bigint | null;
  name: string;
  imageUrl: string;
  imageSource: string;
  targetAudience: string;
  mealTypesJson: unknown;
  makerStylesJson: unknown;
  flavorTagsJson: unknown;
  minAgeMonths: number;
  isFrozenSemi: boolean;
  supportsHiddenVeg: boolean;
  cookMinutes: number;
  ingredientsJson: unknown;
  steps: string;
  babyPrepNotes: string;
  isDraft: boolean;
  updatedAt: Date;
}

const arr = <T>(v: unknown): T[] => (Array.isArray(v) ? (v as T[]) : []);
const DAIRY_RE = /奶|酪/;

export function classifyRole(r: Pick<RecipeModel, 'name' | 'mealTypes' | 'ingredients' | 'stdSet' | 'groups'>): DishRole {
  const names = [...r.stdSet];
  const allStaple = names.length > 0 && names.every((s) => STAPLE_STD.has(s));
  const onlySnackMeals = r.mealTypes.every((m) => m === 'AM_SNACK' || m === 'PM_SNACK');
  const hasProtein = r.groups.has('RED_MEAT') || r.groups.has('WHITE_MEAT') || r.groups.has('FISH_SHRIMP');
  if (allStaple) return 'STAPLE';
  if (/馄饨|水饺/.test(r.name)) return 'STAPLE';
  if (/鸡蛋羹|蒸蛋羹/.test(r.name) && r.mealTypes.includes('BREAKFAST')) return 'VEG_EGG';
  if (/汤|羹/.test(r.name)) return 'SOUP';
  if (!hasProtein && /粥|饭|小面|面条|馒头|花卷|吐司|包子|糊/.test(r.name)) return 'STAPLE';
  if (hasProtein) return 'PROTEIN';
  const fruitOnly =
    r.ingredients.length > 0 &&
    r.ingredients.every((i) => i.storageCategory === 'FRUIT_DAIRY' && i.nutritionGroup === 'VEG_FRUIT');
  if (fruitOnly) return 'FRUIT';
  if (names.some((s) => DAIRY_RE.test(s)) && !names.some((s) => /蛋/.test(s) && !DAIRY_RE.test(s)) && onlySnackMeals) return 'DAIRY_SNACK';
  if (names.some((s) => DAIRY_RE.test(s)) && r.mealTypes.some((m) => m === 'BREAKFAST' || m === 'AM_SNACK' || m === 'PM_SNACK') && !names.some((s) => ['鸡蛋', '鹌鹑蛋'].includes(s)) ) return 'DAIRY_SNACK';
  if (onlySnackMeals) return 'SNACK';
  return 'VEG_EGG';
}

export function toRecipeModel(row: RecipeRowLike, dict: IngredientDictionary): RecipeModel {
  const rawIng = arr<Partial<RecipeIngredientItem>>(row.ingredientsJson);
  const ingredients = rawIng
    .filter((i) => i && typeof i.name === 'string' && i.name)
    .map((i) => dict.describe(i.name!, i.amount ?? '适量'));
  const nonSeasoning = ingredients.filter((i) => !dict.isSeasoningLike(i.stdName));
  const stdSet = new Set(nonSeasoning.map((i) => i.stdName));
  const groups = new Set<NutritionGroup>();
  for (const i of nonSeasoning) if (i.nutritionGroup !== 'SEASONING') groups.add(i.nutritionGroup);
  const coreStd: string[] = [];
  for (const i of nonSeasoning) {
    if (dict.isCoreShared(i.stdName) && !coreStd.includes(i.stdName)) coreStd.push(i.stdName);
  }
  const base = {
    id: Number(row.id),
    familyId: row.familyId === null ? null : Number(row.familyId),
    name: row.name,
    imageUrl: row.imageUrl,
    imageSource: row.imageSource as ImageSource,
    targetAudience: row.targetAudience as TargetAudience,
    mealTypes: arr<MealType>(row.mealTypesJson),
    makerStyles: arr<MakerStyle>(row.makerStylesJson),
    flavorTags: arr<FlavorTag>(row.flavorTagsJson),
    minAgeMonths: row.minAgeMonths,
    isFrozenSemi: row.isFrozenSemi,
    supportsHiddenVeg: row.supportsHiddenVeg,
    cookMinutes: row.cookMinutes,
    ingredients,
    steps: row.steps,
    babyPrepNotes: row.babyPrepNotes,
    isDraft: row.isDraft,
    updatedAt: row.updatedAt,
    stdSet,
    coreStd,
    groups,
  };
  return { ...base, role: classifyRole(base) };
}

/** 该菜谱可用于哪些就餐对象 */
export function audienceOk(r: Pick<RecipeModel, 'targetAudience'>, target: DinerTarget): boolean {
  if (r.targetAudience === 'ONE_POT_BOTH') return true;
  return target === 'BABY' ? r.targetAudience === 'BABY_ONLY' : r.targetAudience === 'ADULT_ONLY';
}

export function isStapleRecipe(r: Pick<RecipeModel, 'role'>): boolean {
  return r.role === 'STAPLE';
}

export type { StorageCategory };
