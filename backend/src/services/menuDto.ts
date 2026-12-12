import type { Db } from '../db';
import {
  AI_DISCLAIMER,
  MEAL_TYPES,
  type DinerTarget,
  type FeedbackRating,
  type InventoryStatus,
  type MealType,
  type PlanSource,
} from '../domain/constants';
import type { IngredientDictionary, RecipeIngredientItem } from '../domain/ingredients';
import type { DishSnapshot } from '../domain/menu/model';
import { addDays, fromDbDate, toDbDate, weekdayLabel, type DateStr } from '../lib/date';

export async function fetchMealRows(db: Db, familyId: bigint, start: DateStr, end: DateStr) {
  return db.mealPlan.findMany({
    where: { familyId, planDate: { gte: toDbDate(start), lte: toDbDate(end) } },
    include: { dishes: { include: { feedbacks: true }, orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }] } },
    orderBy: [{ planDate: 'asc' }, { id: 'asc' }],
  });
}
export type MealRow = Awaited<ReturnType<typeof fetchMealRows>>[number];
export type DishRow = MealRow['dishes'][number];

export async function fetchMealRow(db: Db, familyId: bigint, id: bigint): Promise<MealRow | null> {
  return db.mealPlan.findFirst({
    where: { id, familyId },
    include: { dishes: { include: { feedbacks: true }, orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }] } },
  });
}

export interface InvLite {
  status: InventoryStatus;
}

const mealOrder = (m: string) => MEAL_TYPES.indexOf(m as MealType);

export function snapshotOfRow(d: DishRow): DishSnapshot {
  const s = d.dishSnapshotJson as Partial<DishSnapshot> | null;
  return {
    name: s?.name ?? '',
    imageUrl: s?.imageUrl ?? '',
    isFrozenSemi: !!s?.isFrozenSemi,
    supportsHiddenVeg: !!s?.supportsHiddenVeg,
    ingredients: Array.isArray(s?.ingredients) ? (s!.ingredients as RecipeIngredientItem[]) : [],
    steps: s?.steps ?? '',
    babyPrepNotes: s?.babyPrepNotes ?? '',
    targetAudience: s?.targetAudience,
  };
}

const strArr = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);

export function dishDto(d: DishRow, inv: Map<string, InvLite>, dict: IngredientDictionary) {
  const snap = snapshotOfRow(d);
  const ingredients = snap.ingredients.map((i) => ({
    name: i.name,
    stdName: i.stdName,
    amount: i.amount,
    storageCategory: i.storageCategory,
    nutritionGroup: i.nutritionGroup,
    inventoryStatus: (inv.get(i.stdName)?.status ?? null) as InventoryStatus | null,
  }));
  const tags: string[] = [];
  const nonSeasoning = ingredients.filter((i) => !dict.isSeasoningLike(i.stdName));
  const low = [...new Set(nonSeasoning.filter((i) => i.inventoryStatus === 'LOW').map((i) => i.stdName))];
  const plenty = [...new Set(nonSeasoning.filter((i) => i.inventoryStatus === 'PLENTY').map((i) => i.stdName))];
  if (low.length) tags.push(`优先消耗：${low.join('、')}`);
  if (plenty.length) tags.push(`消耗库存：${plenty.slice(0, 3).join('、')}`);
  if (snap.isFrozenSemi) tags.push('冷冻半成品');
  const fb = d.feedbacks.find((f) => f.dinerTarget === d.dinerTarget) ?? null;
  return {
    id: Number(d.id),
    recipeId: d.recipeId === null ? null : Number(d.recipeId),
    dinerTarget: d.dinerTarget as DinerTarget,
    sortOrder: d.sortOrder,
    name: snap.name,
    imageUrl: snap.imageUrl,
    isFrozenSemi: snap.isFrozenSemi,
    supportsHiddenVeg: snap.supportsHiddenVeg,
    ingredients,
    steps: snap.steps,
    babyPrepNotes: snap.babyPrepNotes,
    hiddenMatchedIngredients: strArr(d.hiddenMatchedJson),
    conflictReasons: strArr(d.conflictReasonsJson),
    inventoryTags: tags,
    feedback: fb
      ? { dinerTarget: fb.dinerTarget as DinerTarget, rating: fb.rating as FeedbackRating, remark: fb.remark }
      : null,
  };
}

export function mealPlanDto(m: MealRow, inv: Map<string, InvLite>, dict: IngredientDictionary) {
  const dishes = m.dishes.map((d) => dishDto(d, inv, dict));
  return {
    id: Number(m.id),
    planDate: fromDbDate(m.planDate),
    mealType: m.mealType as MealType,
    makerLabel: m.makerLabel,
    adultIncludeStaple: m.adultIncludeStaple,
    sharedIngredients: strArr(m.sharedIngredientsJson),
    planSource: m.planSource as PlanSource,
    version: m.version,
    babyDishes: dishes.filter((d) => d.dinerTarget === 'BABY'),
    adultDishes: dishes.filter((d) => d.dinerTarget === 'ADULT'),
    aiDisclaimer: AI_DISCLAIMER,
  };
}
export type MealPlanDtoT = ReturnType<typeof mealPlanDto>;

export function dayMenus(rows: MealRow[], start: DateStr, end: DateStr, inv: Map<string, InvLite>, dict: IngredientDictionary) {
  const byDate = new Map<DateStr, MealRow[]>();
  for (const r of rows) {
    const d = fromDbDate(r.planDate);
    (byDate.get(d) ?? byDate.set(d, []).get(d)!).push(r);
  }
  const days = [];
  for (let d = start; d <= end; d = addDays(d, 1)) {
    const meals = (byDate.get(d) ?? []).sort((a, b) => mealOrder(a.mealType) - mealOrder(b.mealType)).map((m) => mealPlanDto(m, inv, dict));
    days.push({
      planDate: d,
      weekdayLabel: weekdayLabel(d),
      hasPlan: meals.length > 0,
      hasConflict: meals.some((m) => [...m.babyDishes, ...m.adultDishes].some((x) => x.conflictReasons.length > 0)),
      meals,
    });
  }
  return days;
}
