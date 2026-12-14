import type { AppDeps, FamilyCtx } from '../context';
import type { DinerTarget, MealType, PlanSource } from '../domain/constants';
import { loadPlanContext, type PlanContext } from '../domain/menu/context';
import { computeShared, snapshotOf, type DishSnapshot, type PlannedDish } from '../domain/menu/model';
import { audienceOk, toRecipeModel, type RecipeModel } from '../domain/recipe';
import { planDeterministic, safePool, scoreRecipe, Usage } from '../domain/menu/planner';
import { evaluateSafety } from '../domain/safety';
import { E } from '../errors';
import { addDays, fromDbDate, toDbDate, type DateStr } from '../lib/date';
import { fetchMealRow, fetchMealRows, snapshotOfRow, type DishRow, type MealRow } from './menuDto';
import { dishCreateData, finalizeMeals, mealDto, usageFromRows, VersionMismatch } from './menuService';
import { recipeDtoBuilder } from './recipeService';

/** 以菜单快照还原 RecipeModel（保证删除/改名后的历史菜仍可参与校验与共用食材计算） */
export function modelFromDish(deps: AppDeps, d: DishRow, mealType: MealType): RecipeModel {
  const snap = snapshotOfRow(d);
  return toRecipeModel(
    {
      id: d.recipeId ?? 0n,
      familyId: null,
      name: snap.name,
      imageUrl: snap.imageUrl,
      imageSource: 'CURATED',
      targetAudience: d.dinerTarget === 'BABY' ? 'BABY_ONLY' : 'ADULT_ONLY',
      mealTypesJson: [mealType],
      makerStylesJson: [],
      flavorTagsJson: [],
      minAgeMonths: 0,
      isFrozenSemi: snap.isFrozenSemi,
      supportsHiddenVeg: snap.supportsHiddenVeg,
      cookMinutes: 20,
      ingredientsJson: snap.ingredients,
      steps: snap.steps,
      babyPrepNotes: snap.babyPrepNotes,
      isDraft: false,
      updatedAt: d.createdAt,
    },
    deps.dict,
  );
}

export async function loadDishWithPlan(deps: AppDeps, fam: FamilyCtx, dishId: bigint) {
  const dish = await deps.db.mealPlanDish.findUnique({ where: { id: dishId }, select: { id: true, familyId: true, mealPlanId: true } });
  if (!dish) throw E.notFound('菜品不存在');
  if (dish.familyId !== fam.familyId) throw E.forbiddenFamily();
  const meal = await fetchMealRow(deps.db, fam.familyId, dish.mealPlanId);
  if (!meal) throw E.notFound('餐次不存在');
  const row = meal.dishes.find((d) => d.id === dishId)!;
  return { meal, dish: row };
}

export interface Replacement {
  recipe: RecipeModel;
  score: number;
  preservesOnePot: boolean;
  sharedAfter: string[];
}

/** 在满足 L1 红线、月龄、不重样的前提下，为某餐某道菜排序候选替换（优先保留一锅出与消耗库存）。 */
export function rankReplacements(
  deps: AppDeps,
  ctx: PlanContext,
  usage: Usage,
  meal: MealRow,
  dish: DishRow,
  opts: { excludeRecipeIds?: Set<number> } = {},
): Replacement[] {
  const date = fromDbDate(meal.planDate);
  const mealType = meal.mealType as MealType;
  const target = dish.dinerTarget as DinerTarget;
  const current = modelFromDish(deps, dish, mealType);
  const role = current.role;
  const inMeal = new Set<number>(meal.dishes.map((d) => (d.recipeId === null ? -1 : Number(d.recipeId))));
  const others = meal.dishes.filter((d) => d.id !== dish.id);
  const otherModels = others.map((d) => ({ target: d.dinerTarget as DinerTarget, m: modelFromDish(deps, d, mealType) }));
  const sameRolePool = safePool(ctx, mealType, target, date, (r) => r.role === role && !inMeal.has(r.id) && !(opts.excludeRecipeIds?.has(r.id)));
  const widePool = safePool(ctx, mealType, target, date, (r) => !inMeal.has(r.id) && !(opts.excludeRecipeIds?.has(r.id)));
  const scored: Replacement[] = [];
  const scoreFrom = (pool: RecipeModel[], sameRoleBonus: number) => {
    for (const level of [3, 2, 1, 0]) {
      for (const r of pool) {
        if (!usage.available(r, date, level)) continue;
        const baby = [...otherModels.filter((o) => o.target === 'BABY').map((o) => o.m), ...(target === 'BABY' ? [r] : [])];
        const adult = [...otherModels.filter((o) => o.target === 'ADULT').map((o) => o.m), ...(target === 'ADULT' ? [r] : [])];
        const sharedAfter = mealType === 'DINNER' ? computeShared(baby, adult, deps.dict) : [];
        const preserves = mealType === 'DINNER' && sharedAfter.length > 0;
        let s = scoreRecipe(ctx, r, target, mealType, date, { preferInventory: true, seed: `swap|${dish.id}`, usage });
        if (r.role === role) s += sameRoleBonus;
        if (mealType === 'DINNER') s += preserves ? W_PRESERVE : -W_PRESERVE;
        scored.push({ recipe: r, score: s, preservesOnePot: preserves, sharedAfter });
      }
      if (new Set(scored.map((x) => x.recipe.id)).size >= 3) break;
    }
  };
  scoreFrom(sameRolePool, 30);
  if (new Set(scored.map((x) => x.recipe.id)).size < 3) {
    scoreFrom(widePool, 30);
  }
  const seen = new Set<number>();
  return scored
    .sort((a, b) => b.score - a.score || a.recipe.id - b.recipe.id)
    .filter((x) => (seen.has(x.recipe.id) ? false : (seen.add(x.recipe.id), true)));
}
const W_PRESERVE = 40;

export async function swapCandidates(deps: AppDeps, fam: FamilyCtx, dishId: bigint, today: DateStr) {
  const { meal, dish } = await loadDishWithPlan(deps, fam, dishId);
  const date = fromDbDate(meal.planDate);
  const [ctx, around, build] = await Promise.all([
    loadPlanContext(deps, fam.familyId, today),
    fetchMealRows(deps.db, fam.familyId, addDays(date, -3), addDays(date, 3)),
    recipeDtoBuilder(deps, fam.familyId),
  ]);
  const usage = usageFromRows(around, { skipDish: (d) => d.id === dish.id });
  const top = rankReplacements(deps, ctx, usage, meal, dish).slice(0, 3);
  const target = dish.dinerTarget as DinerTarget;
  return top.map((c) => {
    const low: string[] = [];
    const plenty: string[] = [];
    for (const std of c.recipe.stdSet) {
      const st = ctx.inventory.get(std)?.status;
      if (st === 'LOW') low.push(std);
      else if (st === 'PLENTY') plenty.push(std);
    }
    const tags: string[] = [];
    if (low.length) tags.push('优先消耗快没了食材');
    else if (plenty.length) tags.push('消耗家里库存');
    if (c.preservesOnePot) tags.push('保留一锅出');
    if (c.recipe.familyId !== null) tags.push('自家菜谱');
    if (ctx.feedback.lovedRecent.has(`${c.recipe.id}|${target}`)) tags.push(target === 'BABY' ? '宝宝爱吃' : '大人爱吃');
    if (target === 'BABY' && ctx.verdict(c.recipe, 'BABY', date).hiddenMatched.length) tags.push(`已藏入：${ctx.verdict(c.recipe, 'BABY', date).hiddenMatched.join('、')}`);
    if (c.recipe.isFrozenSemi) tags.push('冷冻半成品');
    return { recipe: build(c.recipe), reasonTags: tags, preservesOnePot: c.preservesOnePot, consumesInventory: [...low, ...plenty] };
  });
}

export interface DishChange {
  removeDishIds: bigint[];
  add: Array<{ pd: PlannedDish; sortOrder: number }>;
  adultIncludeStaple?: boolean;
  source: PlanSource | null;
}

/** 精确增删菜品（保留其余菜品及其反馈），乐观锁校验 + 重算一锅出共用食材。 */
export async function applyDishChanges(deps: AppDeps, fam: FamilyCtx, mealPlanId: bigint, change: DishChange, expectedVersion: number | null): Promise<void> {
  try {
    await deps.db.$transaction(async (tx) => {
      const res = await tx.mealPlan.updateMany({
        where: { id: mealPlanId, familyId: fam.familyId, ...(expectedVersion !== null ? { version: expectedVersion } : {}) },
        data: {
          version: { increment: 1 },
          updatedBy: fam.userId,
          ...(change.source ? { planSource: change.source } : {}),
          ...(change.adultIncludeStaple !== undefined ? { adultIncludeStaple: change.adultIncludeStaple } : {}),
        },
      });
      if (res.count === 0) throw new VersionMismatch();
      if (change.removeDishIds.length) await tx.mealPlanDish.deleteMany({ where: { id: { in: change.removeDishIds }, mealPlanId, familyId: fam.familyId } });
      if (change.add.length) {
        await tx.mealPlanDish.createMany({ data: change.add.map((a) => dishCreateData(fam.familyId, mealPlanId, a.pd, a.sortOrder)) });
      }
      const plan = await tx.mealPlan.findUnique({ where: { id: mealPlanId } });
      const dishes = await tx.mealPlanDish.findMany({ where: { mealPlanId } });
      const toIng = (d: (typeof dishes)[number]) => ({ ingredients: ((d.dishSnapshotJson as unknown as DishSnapshot).ingredients ?? []) });
      const shared =
        plan!.mealType === 'DINNER'
          ? computeShared(dishes.filter((d) => d.dinerTarget === 'BABY').map(toIng), dishes.filter((d) => d.dinerTarget === 'ADULT').map(toIng), deps.dict)
          : [];
      await tx.mealPlan.update({ where: { id: mealPlanId }, data: { sharedIngredientsJson: shared } });
    });
  } catch (e) {
    if (e instanceof VersionMismatch) throw E.conflictRefreshed(await mealDto(deps, fam.familyId, mealPlanId));
    throw e;
  }
}

export async function swapDish(deps: AppDeps, fam: FamilyCtx, dishId: bigint, newRecipeId: bigint, expectedVersion: number, today: DateStr) {
  const { meal, dish } = await loadDishWithPlan(deps, fam, dishId);
  if (meal.version !== expectedVersion) throw E.conflictRefreshed(await mealDto(deps, fam.familyId, meal.id));
  const ctx = await loadPlanContext(deps, fam.familyId, today);
  const recipe = ctx.recipeById.get(Number(newRecipeId));
  if (!recipe) {
    const exists = await deps.db.recipe.findFirst({ where: { id: newRecipeId, deletedAt: null }, select: { familyId: true } });
    if (exists && exists.familyId !== null && exists.familyId !== fam.familyId) throw E.forbiddenFamily();
    throw E.notFound('菜谱不存在');
  }
  const date = fromDbDate(meal.planDate);
  const target = dish.dinerTarget as DinerTarget;
  if (!audienceOk(recipe, target) || !recipe.mealTypes.includes(meal.mealType as MealType)) {
    throw E.bad('RECIPE_NOT_APPLICABLE', '该菜谱不适用于当前餐次或就餐对象');
  }
  const v = ctx.verdict(recipe, target, date);
  if (!v.ok) throw E.bad('RECIPE_REDLINE', `该菜谱命中宝宝饮食红线或月龄限制：${[...v.redlines, ...v.blockers].join('、')}`, 422);
  await applyDishChanges(
    deps,
    fam,
    meal.id,
    {
      removeDishIds: [dish.id],
      add: [{ pd: { recipe, target, hiddenMatched: target === 'BABY' ? v.hiddenMatched : [] }, sortOrder: dish.sortOrder }],
      source: 'MANUAL',
    },
    expectedVersion,
  );
  return mealDto(deps, fam.familyId, meal.id);
}

export async function swapWhole(deps: AppDeps, fam: FamilyCtx, mealPlanId: bigint, expectedVersion: number, today: DateStr) {
  const meal = await fetchMealRow(deps.db, fam.familyId, mealPlanId);
  if (!meal) {
    const other = await deps.db.mealPlan.findUnique({ where: { id: mealPlanId }, select: { familyId: true } });
    if (other) throw E.forbiddenFamily();
    throw E.notFound('餐次不存在');
  }
  if (meal.version !== expectedVersion) throw E.conflictRefreshed(await mealDto(deps, fam.familyId, meal.id));
  const date = fromDbDate(meal.planDate);
  const mealType = meal.mealType as MealType;
  const ctx = await loadPlanContext(deps, fam.familyId, today);
  const around = await fetchMealRows(deps.db, fam.familyId, addDays(date, -3), addDays(date, 3));
  const usage = usageFromRows(around, { skip: (d, m) => d === date && m === mealType });
  // 当前菜品视作「当天已用」，保证换出全新的一整餐
  for (const d of meal.dishes) {
    if (d.recipeId !== null) usage.add({ date, mealType, recipeId: Number(d.recipeId), target: d.dinerTarget as DinerTarget, frozen: false, groups: [] });
  }
  const planned = planDeterministic(ctx, {
    dates: [date],
    preferInventory: true,
    adultOverride: { includeStaple: meal.adultIncludeStaple },
    usage,
    only: new Set([`${date}|${mealType}`]),
    seed: `whole|${meal.id}|${meal.version}`,
  });
  const next = finalizeMeals(deps, ctx, planned)[0];
  if (!next || next.baby.length === 0) throw E.bad('NO_ALTERNATIVE', '暂时没有可替换的整餐方案，请稍后再试', 422);
  try {
    await deps.db.$transaction(async (tx) => {
      const res = await tx.mealPlan.updateMany({
        where: { id: meal.id, familyId: fam.familyId, version: expectedVersion },
        data: { version: { increment: 1 }, updatedBy: fam.userId, planSource: 'MANUAL', sharedIngredientsJson: next.sharedIngredients, adultIncludeStaple: next.adultIncludeStaple },
      });
      if (res.count === 0) throw new VersionMismatch();
      await tx.mealPlanDish.deleteMany({ where: { mealPlanId: meal.id } });
      await tx.mealPlanDish.createMany({
        data: [...next.baby.map((d, i) => dishCreateData(fam.familyId, meal.id, d, i)), ...next.adult.map((d, i) => dishCreateData(fam.familyId, meal.id, d, i))],
      });
    });
  } catch (e) {
    if (e instanceof VersionMismatch) throw E.conflictRefreshed(await mealDto(deps, fam.familyId, meal.id));
    throw e;
  }
  return mealDto(deps, fam.familyId, meal.id);
}

// ===================== D6：红线冲突扫描与一键替换 =====================

export interface ConflictDto {
  dishId: number;
  mealPlanId: number;
  planDate: DateStr;
  mealType: MealType;
  dishName: string;
  dinerTarget: DinerTarget;
  conflictReasons: string[];
}

/** 扫描 >= 今日 的菜单：命中新过敏原/绝对不吃的菜写入 conflict_reasons_json，已解除的清除。 */
export async function scanConflicts(deps: AppDeps, familyId: bigint, today: DateStr): Promise<ConflictDto[]> {
  const { loadBabyAndAdult } = await import('../domain/menu/context');
  const { buildRestrictions } = await import('../domain/safety');
  const { baby, adult } = await loadBabyAndAdult(deps, familyId);
  const rows = await deps.db.mealPlan.findMany({
    where: { familyId, planDate: { gte: toDbDate(today) } },
    include: { dishes: true },
    orderBy: [{ planDate: 'asc' }, { id: 'asc' }],
  });
  const out: ConflictDto[] = [];
  for (const m of rows) {
    const date = fromDbDate(m.planDate);
    const restr = buildRestrictions(deps.dict, { allergens: baby.allergens, banned: baby.banned, hidden: [], adultTaboo: [], ageMonths: 0 });
    for (const d of m.dishes) {
      const snap = d.dishSnapshotJson as unknown as DishSnapshot;
      // 历史快照无 targetAudience：大人菜若同餐存在同名宝宝菜视为一锅出，否则视为大人专属
      const targetAudience =
        snap.targetAudience ?? (d.dinerTarget === 'BABY' ? 'BABY_ONLY' : m.dishes.some((x) => x.dinerTarget === 'BABY' && (x.dishSnapshotJson as unknown as DishSnapshot).name === snap.name) ? 'ONE_POT_BOTH' : 'ADULT_ONLY');
      const v = evaluateSafety({ name: snap.name, ingredients: snap.ingredients ?? [], supportsHiddenVeg: true, minAgeMonths: 0, targetAudience }, restr, d.dinerTarget as DinerTarget);
      const reasons = v.redlines;
      const prev = Array.isArray(d.conflictReasonsJson) ? (d.conflictReasonsJson as string[]) : [];
      if (JSON.stringify(prev) !== JSON.stringify(reasons)) {
        await deps.db.mealPlanDish.update({ where: { id: d.id }, data: { conflictReasonsJson: reasons } });
      }
      if (reasons.length) {
        out.push({ dishId: Number(d.id), mealPlanId: Number(m.id), planDate: date, mealType: m.mealType as MealType, dishName: snap.name, dinerTarget: d.dinerTarget as DinerTarget, conflictReasons: reasons });
      }
    }
  }
  void adult;
  return out;
}

export async function resolveConflicts(deps: AppDeps, fam: FamilyCtx, dishIds: number[] | undefined, today: DateStr) {
  const conflicts = await scanConflicts(deps, fam.familyId, today);
  const want = dishIds && dishIds.length ? new Set(dishIds) : null;
  const targets = conflicts.filter((c) => !want || want.has(c.dishId));
  const ctx = await loadPlanContext(deps, fam.familyId, today);
  const details: Array<{ planDate: DateStr; mealType: MealType; oldDishName: string; newDishName: string }> = [];
  const byMeal = new Map<number, ConflictDto[]>();
  for (const c of targets) (byMeal.get(c.mealPlanId) ?? byMeal.set(c.mealPlanId, []).get(c.mealPlanId)!).push(c);
  for (const [mealId, list] of byMeal) {
    const meal = await fetchMealRow(deps.db, fam.familyId, BigInt(mealId));
    if (!meal) continue;
    const date = fromDbDate(meal.planDate);
    const around = await fetchMealRows(deps.db, fam.familyId, addDays(date, -3), addDays(date, 3));
    const usage = usageFromRows(around, { skipDish: (d) => list.some((c) => c.dishId === Number(d.id)) });
    const removeIds: bigint[] = [];
    const add: DishChange['add'] = [];
    const chosen = new Set<number>();
    for (const c of list) {
      const dish = meal.dishes.find((d) => Number(d.id) === c.dishId);
      if (!dish) continue;
      const cand = rankReplacements(deps, ctx, usage, meal, dish, { excludeRecipeIds: chosen })[0];
      if (!cand) continue;
      chosen.add(cand.recipe.id);
      removeIds.push(dish.id);
      const target = dish.dinerTarget as DinerTarget;
      add.push({ pd: { recipe: cand.recipe, target, hiddenMatched: target === 'BABY' ? ctx.verdict(cand.recipe, 'BABY', date).hiddenMatched : [] }, sortOrder: dish.sortOrder });
      usage.add({ date, mealType: meal.mealType as MealType, recipeId: cand.recipe.id, target, frozen: cand.recipe.isFrozenSemi, groups: [...cand.recipe.groups] });
      details.push({ planDate: date, mealType: meal.mealType as MealType, oldDishName: c.dishName, newDishName: cand.recipe.name });
    }
    if (removeIds.length) await applyDishChanges(deps, fam, meal.id, { removeDishIds: removeIds, add, source: null }, null);
    // 晚餐：若替换后宝宝菜与大人菜不再共享核心食材，再微调一道菜把「一锅出」找回来
    if (removeIds.length && meal.mealType === 'DINNER') {
      const fresh = await fetchMealRow(deps.db, fam.familyId, meal.id);
      const sharedNow = Array.isArray(fresh?.sharedIngredientsJson) ? (fresh!.sharedIngredientsJson as string[]) : [];
      if (fresh && sharedNow.length === 0) {
        const around2 = await fetchMealRows(deps.db, fam.familyId, addDays(date, -3), addDays(date, 3));
        let best: { dish: DishRow; cand: Replacement } | null = null;
        for (const d of fresh.dishes) {
          if (modelFromDish(deps, d, 'DINNER').role === 'STAPLE') continue;
          const u = usageFromRows(around2, { skipDish: (x) => x.id === d.id });
          const top = rankReplacements(deps, ctx, u, fresh, d).find((c) => c.preservesOnePot);
          if (top && (!best || top.score > best.cand.score)) best = { dish: d, cand: top };
        }
        if (best) {
          const target = best.dish.dinerTarget as DinerTarget;
          await applyDishChanges(
            deps,
            fam,
            meal.id,
            { removeDishIds: [best.dish.id], add: [{ pd: { recipe: best.cand.recipe, target, hiddenMatched: target === 'BABY' ? ctx.verdict(best.cand.recipe, 'BABY', date).hiddenMatched : [] }, sortOrder: best.dish.sortOrder }], source: null },
            null,
          );
          details.push({ planDate: date, mealType: 'DINNER', oldDishName: modelFromDish(deps, best.dish, 'DINNER').name, newDishName: best.cand.recipe.name });
        }
      }
    }
  }
  return { replacedCount: details.length, replacedDetails: details };
}

export { snapshotOf };

/**
 * 将指定菜谱加入目标日期餐次（周回顾最爱菜「加入下周菜单」/ 菜谱详情加入）。
 * 单事务：餐次不存在则初始化；同一菜已在该餐同一对象下则幂等返回；晚餐重算 sharedIngredients。
 */
export async function addRecipeToMeal(
  deps: AppDeps,
  fam: FamilyCtx,
  input: { recipeId: number; planDate: DateStr; mealType: MealType; dinerTarget: DinerTarget },
  today: DateStr,
) {
  if (Number.isNaN(Date.parse(`${input.planDate}T00:00:00Z`)) || new Date(`${input.planDate}T00:00:00Z`).toISOString().slice(0, 10) !== input.planDate) {
    throw E.validation('日期格式应为 YYYY-MM-DD', [{ field: 'planDate', message: '日期格式应为 YYYY-MM-DD' }]);
  }
  if (input.dinerTarget === 'ADULT' && input.mealType !== 'DINNER') {
    throw E.validation('大人菜仅可加入晚餐', [{ field: 'dinerTarget', message: '大人菜仅可加入晚餐' }]);
  }
  const raw = await deps.db.recipe.findFirst({ where: { id: BigInt(input.recipeId), deletedAt: null } });
  if (!raw) throw E.notFound('菜谱不存在');
  if (raw.familyId !== null && raw.familyId !== fam.familyId) throw E.forbiddenFamily();
  if (raw.isDraft) throw E.bad('RECIPE_DRAFT', '该菜谱是待补全草稿，补全后才能加入菜单');
  const ctx = await loadPlanContext(deps, fam.familyId, today);
  const recipe = ctx.recipeById.get(input.recipeId)!;
  if (!audienceOk(recipe, input.dinerTarget)) throw E.bad('RECIPE_NOT_APPLICABLE', `「${recipe.name}」不适用于${input.dinerTarget === 'BABY' ? '宝宝' : '大人'}`);
  const v = ctx.verdict(recipe, input.dinerTarget, input.planDate);
  if (!v.ok) throw E.bad('RECIPE_REDLINE', `「${recipe.name}」命中宝宝饮食红线或月龄限制：${[...v.redlines, ...v.blockers].join('、')}`, 422);

  const { MAKER_LABEL } = await import('../domain/constants');
  const key = { familyId_planDate_mealType: { familyId: fam.familyId, planDate: toDbDate(input.planDate), mealType: input.mealType } };
  // 餐次初始化用 INSERT IGNORE（幂等、并发安全）；真正的写入在行锁保护的事务内串行完成
  const init = await deps.db.mealPlan.createMany({
    data: [
      {
        familyId: fam.familyId,
        planDate: toDbDate(input.planDate),
        mealType: input.mealType,
        makerLabel: MAKER_LABEL[input.mealType],
        adultIncludeStaple: input.mealType === 'DINNER' ? ctx.adult.includeStaple : false,
        sharedIngredientsJson: [],
        planSource: 'MANUAL',
        updatedBy: fam.userId,
      },
    ],
    skipDuplicates: true,
  });
  const created = init.count > 0;
  const planId = await deps.db.$transaction(async (tx) => {
    const found = await tx.mealPlan.findUniqueOrThrow({ where: key, select: { id: true } });
    await tx.$queryRaw`SELECT id FROM meal_plans WHERE id = ${found.id} FOR UPDATE`;
    const plan = await tx.mealPlan.findUniqueOrThrow({ where: key });
    if (!created) {
      const dup = await tx.mealPlanDish.findFirst({ where: { mealPlanId: plan.id, recipeId: BigInt(input.recipeId), dinerTarget: input.dinerTarget }, select: { id: true } });
      if (dup) return plan.id; // 幂等：已在该餐
      await tx.mealPlan.update({ where: { id: plan.id }, data: { version: { increment: 1 }, planSource: 'MANUAL', updatedBy: fam.userId } });
    }
    const last = await tx.mealPlanDish.findFirst({ where: { mealPlanId: plan.id, dinerTarget: input.dinerTarget }, orderBy: { sortOrder: 'desc' }, select: { sortOrder: true } });
    await tx.mealPlanDish.create({
      data: dishCreateData(fam.familyId, plan.id, { recipe, target: input.dinerTarget, hiddenMatched: input.dinerTarget === 'BABY' ? v.hiddenMatched : [] }, (last?.sortOrder ?? -1) + 1),
    });
    const dishes = await tx.mealPlanDish.findMany({ where: { mealPlanId: plan.id } });
    const toIng = (d: (typeof dishes)[number]) => ({ ingredients: ((d.dishSnapshotJson as unknown as DishSnapshot).ingredients ?? []) });
    const shared =
      input.mealType === 'DINNER'
        ? computeShared(dishes.filter((d) => d.dinerTarget === 'BABY').map(toIng), dishes.filter((d) => d.dinerTarget === 'ADULT').map(toIng), deps.dict)
        : [];
    await tx.mealPlan.update({ where: { id: plan.id }, data: { sharedIngredientsJson: shared } });
    return plan.id;
  });
  return mealDto(deps, fam.familyId, planId);
}
