import type { AppDeps, FamilyCtx } from '../context';
import type { Db } from '../db';
import { MEAL_TYPES, type DinerTarget, type DishCountRule, type MealType, type PlanSource } from '../domain/constants';
import { loadInventory, loadPlanContext, type PlanContext } from '../domain/menu/context';
import { planWithLlm } from '../domain/menu/llmPlanner';
import { computeShared, snapshotOf, type PlannedDish, type PlannedMeal } from '../domain/menu/model';
import { planDeterministic, postValidateMeal, Usage, type PlacedDish } from '../domain/menu/planner';
import { E } from '../errors';
import { addDays, dateRange, fromDbDate, toDbDate, type DateStr } from '../lib/date';
import { hash32 } from '../lib/text';
import { dayMenus, fetchMealRow, fetchMealRows, mealPlanDto, snapshotOfRow, type MealPlanDtoT, type MealRow } from './menuDto';

export const MAX_RANGE_DAYS = 31;

type Tx = Parameters<Parameters<Db['$transaction']>[0]>[0];

export async function invLite(deps: AppDeps, familyId: bigint) {
  const inv = await loadInventory(deps, familyId);
  return new Map([...inv.entries()].map(([k, v]) => [k, { status: v.status }]));
}

export async function reminderLowQuota(deps: AppDeps, fam: FamilyCtx): Promise<boolean> {
  const hasDaily = !!deps.config.WECHAT_SUB_TEMPLATE_DAILY_SYNC;
  const hasWeekly = !!deps.config.WECHAT_SUB_TEMPLATE_WEEKLY_PLAN;
  if (!hasDaily && !hasWeekly) return false;
  const r = await deps.db.reminderSetting.findUnique({ where: { familyId_userId: { familyId: fam.familyId, userId: fam.userId } } });
  if (!r) return true;
  return (hasDaily && r.dailyEnabled && r.dailyQuota <= 1) || (hasWeekly && r.weeklyEnabled && r.weeklyQuota <= 1);
}

export async function mealDto(deps: AppDeps, familyId: bigint, mealId: bigint): Promise<MealPlanDtoT> {
  const row = await fetchMealRow(deps.db, familyId, mealId);
  if (!row) throw E.notFound('餐次不存在');
  return mealPlanDto(row, await invLite(deps, familyId), deps.dict);
}

export function usageFromRows(rows: MealRow[], opts: { skip?: (date: DateStr, meal: string) => boolean; skipDish?: (d: MealRow['dishes'][number]) => boolean } = {}): Usage {
  const placed: PlacedDish[] = [];
  for (const m of rows) {
    const date = fromDbDate(m.planDate);
    if (opts.skip?.(date, m.mealType)) continue;
    const seen = new Set<string>();
    for (const d of m.dishes) {
      if (d.recipeId === null || opts.skipDish?.(d)) continue;
      const key = String(d.recipeId);
      if (seen.has(key)) continue;
      seen.add(key);
      const snap = snapshotOfRow(d);
      placed.push({
        date,
        mealType: m.mealType as MealType,
        recipeId: Number(d.recipeId),
        target: d.dinerTarget as DinerTarget,
        frozen: snap.isFrozenSemi,
        groups: [...new Set(snap.ingredients.map((i) => i.nutritionGroup).filter((g) => g !== 'SEASONING'))],
      });
    }
  }
  return new Usage(placed);
}

export function dishCreateData(familyId: bigint, mealPlanId: bigint, pd: PlannedDish, sortOrder: number) {
  return {
    familyId,
    mealPlanId,
    recipeId: BigInt(pd.recipe.id),
    dinerTarget: pd.target,
    sortOrder,
    dishSnapshotJson: snapshotOf(pd.recipe) as unknown as object,
    hiddenMatchedJson: pd.hiddenMatched,
    conflictReasonsJson: [] as string[],
  };
}

/** 写入（新建或整体覆盖）单个餐次及全部菜品 */
export async function writeMeal(tx: Tx, fam: FamilyCtx, m: PlannedMeal, source: PlanSource): Promise<bigint> {
  const existing = await tx.mealPlan.findUnique({
    where: { familyId_planDate_mealType: { familyId: fam.familyId, planDate: toDbDate(m.date), mealType: m.mealType } },
  });
  let id: bigint;
  const common = {
    makerLabel: m.makerLabel,
    adultIncludeStaple: m.adultIncludeStaple,
    sharedIngredientsJson: m.sharedIngredients,
    planSource: source,
    updatedBy: fam.userId,
  };
  if (existing) {
    id = existing.id;
    await tx.mealPlanDish.deleteMany({ where: { mealPlanId: id } });
    await tx.mealPlan.update({ where: { id }, data: { ...common, version: { increment: 1 } } });
  } else {
    const created = await tx.mealPlan.create({ data: { familyId: fam.familyId, planDate: toDbDate(m.date), mealType: m.mealType, ...common } });
    id = created.id;
  }
  const data = [...m.baby.map((d, i) => dishCreateData(fam.familyId, id, d, i)), ...m.adult.map((d, i) => dishCreateData(fam.familyId, id, d, i))];
  if (data.length) await tx.mealPlanDish.createMany({ data });
  return id;
}

/** 乐观锁替换餐次菜品：version 不匹配 → 409 CONFLICT_REFRESHED + 最新实体 */
export async function replaceMealDishes(
  deps: AppDeps,
  fam: FamilyCtx,
  mealPlanId: bigint,
  next: { baby: PlannedDish[]; adult: PlannedDish[]; shared: string[]; adultIncludeStaple?: boolean; source: PlanSource | null },
  expectedVersion: number | null,
): Promise<void> {
  await deps.db.$transaction(async (tx) => {
    const res = await tx.mealPlan.updateMany({
      where: { id: mealPlanId, familyId: fam.familyId, ...(expectedVersion !== null ? { version: expectedVersion } : {}) },
      data: {
        version: { increment: 1 },
        sharedIngredientsJson: next.shared,
        updatedBy: fam.userId,
        ...(next.source ? { planSource: next.source } : {}),
        ...(next.adultIncludeStaple !== undefined ? { adultIncludeStaple: next.adultIncludeStaple } : {}),
      },
    });
    if (res.count === 0) throw new VersionMismatch();
    await tx.mealPlanDish.deleteMany({ where: { mealPlanId } });
    const data = [
      ...next.baby.map((d, i) => dishCreateData(fam.familyId, mealPlanId, d, i)),
      ...next.adult.map((d, i) => dishCreateData(fam.familyId, mealPlanId, d, i)),
    ];
    if (data.length) await tx.mealPlanDish.createMany({ data });
  }).catch(async (e) => {
    if (e instanceof VersionMismatch) throw E.conflictRefreshed(await mealDto(deps, fam.familyId, mealPlanId));
    throw e;
  });
}

export class VersionMismatch extends Error {}

export async function getRange(deps: AppDeps, fam: FamilyCtx, start: DateStr, end: DateStr, today: DateStr) {
  if (end < start) throw E.validation('结束日期不能早于开始日期', [{ field: 'endDate', message: '结束日期不能早于开始日期' }]);
  const span = dateRange(start, end).length;
  if (span > MAX_RANGE_DAYS) throw E.validation(`单次最多查询 ${MAX_RANGE_DAYS} 天`, [{ field: 'endDate', message: `单次最多查询 ${MAX_RANGE_DAYS} 天` }]);
  const [rows, inv, babyRow, low] = await Promise.all([
    fetchMealRows(deps.db, fam.familyId, start, end),
    invLite(deps, fam.familyId),
    deps.db.baby.findFirst({ where: { familyId: fam.familyId, isPrimary: true } }),
    reminderLowQuota(deps, fam),
  ]);
  const { ageInMonths, ageLabel } = await import('../lib/date');
  const age = babyRow ? ageLabel(ageInMonths(fromDbDate(babyRow.birthDate), today)) : '';
  const days = dayMenus(rows, start, end, inv, deps.dict);
  const conflictCount = days.reduce(
    (n, d) => n + d.meals.reduce((k, m) => k + [...m.babyDishes, ...m.adultDishes].filter((x) => x.conflictReasons.length > 0).length, 0),
    0,
  );
  return { startDate: start, endDate: end, babyAgeLabel: age, days, conflictCount, lowReminderQuota: low };
}

export interface GenerateInput {
  startDate: DateStr;
  days: number;
  preferInventory: boolean;
  overwriteMode: 'ASK' | 'FILL_EMPTY' | 'OVERWRITE_ALL';
  adultDinerCountOverride?: number | null;
  adultDishCountRuleOverride?: DishCountRule | null;
  adultIncludeStapleOverride?: boolean | null;
}

export async function generateMenus(deps: AppDeps, fam: FamilyCtx, input: GenerateInput, today: DateStr) {
  const dates = dateRange(input.startDate, addDays(input.startDate, input.days - 1));
  const end = dates[dates.length - 1]!;
  const existing = await fetchMealRows(deps.db, fam.familyId, input.startDate, end);
  const existingKeys = new Set(existing.map((m) => `${fromDbDate(m.planDate)}|${m.mealType}`));

  let only: Set<string> | null = null;
  if (input.overwriteMode === 'ASK' && existing.length > 0) {
    throw E.needOverwriteConfirm([...new Set(existing.map((m) => fromDbDate(m.planDate)))].sort());
  }
  if (input.overwriteMode === 'FILL_EMPTY') {
    only = new Set(dates.flatMap((d) => MEAL_TYPES.map((m) => `${d}|${m}`)).filter((k) => !existingKeys.has(k)));
  }

  const ctx = await loadPlanContext(deps, fam.familyId, today);
  // 占用记录：范围前后各 3 天；被覆盖的餐次不计入
  const around = await fetchMealRows(deps.db, fam.familyId, addDays(input.startDate, -3), addDays(end, 3));
  const overwriting = input.overwriteMode === 'OVERWRITE_ALL' || input.overwriteMode === 'ASK';
  const inRange = (d: DateStr) => d >= input.startDate && d <= end;
  const usage = usageFromRows(around, { skip: (d) => overwriting && inRange(d) });
  const params = {
    dates,
    preferInventory: input.preferInventory,
    adultOverride: { dinerCount: input.adultDinerCountOverride, rule: input.adultDishCountRuleOverride, includeStaple: input.adultIncludeStapleOverride },
    usage,
    only,
    seed: `${fam.familyId}|${input.startDate}`,
  };

  if (only && only.size === 0) {
    const rows = await fetchMealRows(deps.db, fam.familyId, input.startDate, end);
    return { generatedDays: 0, fallbackUsed: true, message: '所选日期已全部排好菜单，没有需要填充的空白', days: dayMenus(rows, input.startDate, end, await invLite(deps, fam.familyId), deps.dict) };
  }

  // L2：先尝试大模型编排（带 L1 候选池约束），失败/超时/未配置 → 确定性规则引擎
  let meals: PlannedMeal[] | null = null;
  let llmAttempted = false;
  if (deps.ai.llm.configured) {
    llmAttempted = true;
    const trial = { ...params, usage: new Usage([...usage.placed]) };
    meals = await planWithLlm(ctx, deps.ai.llm, trial);
    if (meals) {
      // L3：任何一道菜命中红线 → 整体作废降级
      const checked = meals.map((m) => postValidateMeal(ctx, m));
      if (checked.some((c) => c.removed.length > 0)) meals = null;
    }
  }
  const llmUsed = meals !== null;
  if (!meals) meals = planDeterministic(ctx, params);
  meals = finalizeMeals(deps, ctx, meals).filter((m) => m.baby.length > 0);
  if (meals.length === 0) {
    throw E.bad('NO_SAFE_RECIPES', '没有符合宝宝月龄与饮食红线的菜谱，请调整宝宝档案或先补充自家菜谱', 422);
  }

  await deps.db.$transaction(async (tx) => {
    if (input.overwriteMode === 'OVERWRITE_ALL' || input.overwriteMode === 'ASK') {
      // ASK 能走到这里说明范围内无既有排餐，无需删除
      if (input.overwriteMode === 'OVERWRITE_ALL') {
        await tx.mealPlan.deleteMany({ where: { familyId: fam.familyId, planDate: { gte: toDbDate(input.startDate), lte: toDbDate(end) } } });
      }
    }
    for (const m of meals!) await writeMeal(tx, fam, m, llmUsed ? 'HYBRID_AI' : 'RULE_FALLBACK');
  });

  const rows = await fetchMealRows(deps.db, fam.familyId, input.startDate, end);
  const days = dayMenus(rows, input.startDate, end, await invLite(deps, fam.familyId), deps.dict);
  const generatedDays = new Set(meals.map((m) => m.date)).size;
  const message = llmAttempted && !llmUsed
    ? '已为你用精选与自家菜谱完成排餐，可随时手动换一换'
    : `已生成 ${generatedDays} 天菜单，晚餐已优先匹配一锅出并同步更新买菜清单`;
  return { generatedDays, fallbackUsed: !llmUsed, message, days };
}

/** L3 收尾：逐菜后置硬校验，剔除任何漏网红线菜并刷新藏菜标/共用食材 */
export function finalizeMeals(deps: AppDeps, ctx: PlanContext, meals: PlannedMeal[]): PlannedMeal[] {
  return meals.map((m) => {
    const { meal, removed } = postValidateMeal(ctx, m);
    if (removed.length > 0) deps.log.warn({ removed }, 'L3 后置校验剔除了违规菜品');
    return meal;
  });
}

export const dishRule = (v: string | null | undefined): DishCountRule | null => (v ? (v as DishCountRule) : null);
export { computeShared, hash32 };
