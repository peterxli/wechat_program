import type { AppDeps } from '../../context';
import { ageInMonths, addDays, fromDbDate, type DateStr } from '../../lib/date';
import type { DinerTarget, DishCountRule, FlavorTag, InventoryStatus, SeasoningStage, StorageCategory } from '../constants';
import type { IngredientDictionary } from '../ingredients';
import { toRecipeModel, type RecipeModel } from '../recipe';
import { buildRestrictions, evaluateSafety, type RestrictionSet, type SafetyVerdict } from '../safety';

export interface BabyInfo {
  id: bigint;
  nickname: string;
  birthDate: DateStr;
  seasoningStage: SeasoningStage;
  allergens: string[];
  banned: string[];
  hidden: string[];
}

export interface AdultInfo {
  dinerCount: number;
  dishCountRule: DishCountRule;
  includeStaple: boolean;
  flavorTags: FlavorTag[];
  taboo: string[];
}

export interface InventoryEntry {
  id: bigint;
  stdName: string;
  displayName: string;
  category: StorageCategory;
  status: InventoryStatus;
  noteTag: string;
  version: number;
  updatedAt: Date;
}

export interface FeedbackStats {
  /** key = `${recipeId}|${target}` */
  lovedRecent: Set<string>;
  rejectedRecent: Set<string>;
}

export interface PlanContext {
  familyId: bigint;
  today: DateStr;
  dict: IngredientDictionary;
  baby: BabyInfo;
  adult: AdultInfo;
  recipes: RecipeModel[];
  recipeById: Map<number, RecipeModel>;
  inventory: Map<string, InventoryEntry>;
  feedback: FeedbackStats;
  restrictionsAt(date: DateStr): RestrictionSet;
  /** 带缓存的安全判定 */
  verdict(recipe: Pick<RecipeModel, 'id' | 'name' | 'ingredients' | 'supportsHiddenVeg' | 'minAgeMonths' | 'targetAudience'>, audience: DinerTarget, date: DateStr): SafetyVerdict;
}

const arrStr = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);

export async function loadBabyAndAdult(deps: AppDeps, familyId: bigint): Promise<{ baby: BabyInfo; adult: AdultInfo }> {
  const [b, a] = await Promise.all([
    deps.db.baby.findFirst({ where: { familyId, isPrimary: true }, orderBy: { id: 'asc' } }),
    deps.db.adultPreference.findUnique({ where: { familyId } }),
  ]);
  if (!b) throw new Error('家庭缺少宝宝档案');
  return {
    baby: {
      id: b.id,
      nickname: b.nickname,
      birthDate: fromDbDate(b.birthDate),
      seasoningStage: b.seasoningStage as SeasoningStage,
      allergens: arrStr(b.allergensJson),
      banned: arrStr(b.bannedIngredientsJson),
      hidden: arrStr(b.hiddenIngredientsJson),
    },
    adult: {
      dinerCount: a?.dinerCount ?? 2,
      dishCountRule: (a?.dishCountRule ?? '2_3') as DishCountRule,
      includeStaple: a?.includeStaple ?? false,
      flavorTags: arrStr(a?.flavorTagsJson) as FlavorTag[],
      taboo: arrStr(a?.tabooIngredientsJson),
    },
  };
}

export async function loadInventory(deps: AppDeps, familyId: bigint): Promise<Map<string, InventoryEntry>> {
  const rows = await deps.db.familyInventory.findMany({ where: { familyId } });
  return new Map(
    rows.map((r) => [
      r.stdName,
      {
        id: r.id,
        stdName: r.stdName,
        displayName: r.displayName,
        category: r.category as StorageCategory,
        status: r.status as InventoryStatus,
        noteTag: r.noteTag,
        version: r.version,
        updatedAt: r.updatedAt,
      },
    ]),
  );
}

export async function loadAccessibleRecipes(deps: AppDeps, familyId: bigint): Promise<RecipeModel[]> {
  const rows = await deps.db.recipe.findMany({
    where: { deletedAt: null, isDraft: false, OR: [{ familyId: null }, { familyId }] },
    orderBy: { id: 'asc' },
  });
  return rows.map((r) => toRecipeModel(r, deps.dict));
}

export async function loadPlanContext(deps: AppDeps, familyId: bigint, today: DateStr): Promise<PlanContext> {
  const [{ baby, adult }, recipes, inventory] = await Promise.all([
    loadBabyAndAdult(deps, familyId),
    loadAccessibleRecipes(deps, familyId),
    loadInventory(deps, familyId),
  ]);
  const since30 = addDays(today, -30);
  const since14 = addDays(today, -14);
  const fbs = await deps.db.mealFeedback.findMany({
    where: { familyId, createdAt: { gte: new Date(`${since30}T00:00:00.000Z`) } },
    select: { recipeId: true, dinerTarget: true, rating: true, createdAt: true },
  });
  const lovedRecent = new Set<string>();
  const rejectedRecent = new Set<string>();
  for (const f of fbs) {
    if (f.recipeId === null) continue;
    const key = `${f.recipeId}|${f.dinerTarget}`;
    if (f.rating === 'LOVED') lovedRecent.add(key);
    if (f.rating === 'REJECTED' && f.createdAt >= new Date(`${since14}T00:00:00.000Z`)) rejectedRecent.add(key);
  }
  const restrCache = new Map<number, RestrictionSet>();
  const restrictionsAt = (date: DateStr) => {
    const age = ageInMonths(baby.birthDate, date);
    let r = restrCache.get(age);
    if (!r) {
      r = buildRestrictions(deps.dict, { allergens: baby.allergens, banned: baby.banned, hidden: baby.hidden, adultTaboo: adult.taboo, ageMonths: age });
      restrCache.set(age, r);
    }
    return r;
  };
  const vCache = new Map<string, SafetyVerdict>();
  return {
    familyId,
    today,
    dict: deps.dict,
    baby,
    adult,
    recipes,
    recipeById: new Map(recipes.map((r) => [r.id, r])),
    inventory,
    feedback: { lovedRecent, rejectedRecent },
    restrictionsAt,
    verdict(recipe, audience, date) {
      const age = ageInMonths(baby.birthDate, date);
      const key = `${recipe.id}|${recipe.targetAudience}|${audience}|${age}|${recipe.name}|${recipe.ingredients.length}`;
      let v = vCache.get(key);
      if (!v) {
        v = evaluateSafety(recipe, restrictionsAt(date), audience);
        vCache.set(key, v);
      }
      return v;
    },
  };
}
