import type { AppDeps, FamilyCtx } from '../context';
import { MEAL_TYPES, type DinerTarget, type MealType } from '../domain/constants';
import { loadPlanContext } from '../domain/menu/context';
import { computeShared, type PlannedDish, type PlannedMeal } from '../domain/menu/model';
import { planDeterministic, Usage } from '../domain/menu/planner';
import { audienceOk, type RecipeModel } from '../domain/recipe';
import { E } from '../errors';
import { addDays, fromDbDate, toDbDate, type DateStr } from '../lib/date';
import { hash32 } from '../lib/text';
import { MAKER_LABEL } from '../domain/constants';
import { fetchMealRows } from './menuDto';
import { mealDto, usageFromRows, writeMeal } from './menuService';
import { recipeDtoBuilder } from './recipeService';

export interface FridgeRecommendInput {
  ingredientNames: string[];
  scope: 'SINGLE_MEAL' | 'TOMORROW_FULL_DAY' | 'TONIGHT_DINNER_WITH_ADULT';
  targetMealType?: MealType | null;
}

export async function recommendFridgeClear(deps: AppDeps, fam: FamilyCtx, input: FridgeRecommendInput, today: DateStr) {
  const selected = [...new Set(input.ingredientNames.map((n) => deps.dict.resolve(n).stdName).filter(Boolean))];
  if (selected.length === 0) throw E.validation('请至少选择一种想清掉的食材', [{ field: 'ingredientNames', message: '请至少选择一种想清掉的食材' }]);
  const ctx = await loadPlanContext(deps, fam.familyId, today);
  const date = input.scope === 'TOMORROW_FULL_DAY' ? addDays(today, 1) : today;
  const meal: MealType = input.scope === 'TONIGHT_DINNER_WITH_ADULT' ? 'DINNER' : input.scope === 'SINGLE_MEAL' ? (input.targetMealType ?? 'DINNER') : 'DINNER';
  const only = new Set(
    input.scope === 'TOMORROW_FULL_DAY' ? MEAL_TYPES.map((m) => `${date}|${m}`) : [`${date}|${meal}`],
  );
  const around = await fetchMealRows(deps.db, fam.familyId, addDays(date, -3), addDays(date, 3));
  const base = usageFromRows(around, { skip: (d, m) => only.has(`${d}|${m}`) });
  const lowSet = new Set(selected.filter((s) => ctx.inventory.get(s)?.status === 'LOW'));
  const build = await recipeDtoBuilder(deps, fam.familyId);

  const options: Array<ReturnType<typeof optionOf>> = [];
  const seenSig = new Set<string>();
  const used = new Set<number>();
  const optionOf = (k: number, planned: ReturnType<typeof planDeterministic>) => {
    const baby: RecipeModel[] = [];
    const adult: RecipeModel[] = [];
    for (const m of planned) {
      for (const d of m.baby) if (!baby.includes(d.recipe)) baby.push(d.recipe);
      if (input.scope !== 'SINGLE_MEAL') for (const d of m.adult) if (!adult.includes(d.recipe)) adult.push(d.recipe);
    }
    const all = [...baby, ...adult];
    const matched = selected.filter((s) => all.some((r) => r.stdSet.has(s)));
    const shared = planned.flatMap((m) => m.sharedIngredients);
    // 按餐次映射：单餐/今晚晚餐 1 个 slot，明日全天 = 当日 5 餐
    const mealSlots = planned.map((m) => ({
      mealType: m.mealType,
      adultIncludeStaple: m.adultIncludeStaple,
      sharedIngredients: m.sharedIngredients,
      babyRecipes: m.baby.map((d) => build(d.recipe)),
      adultRecipes: input.scope === 'SINGLE_MEAL' ? [] : m.adult.map((d) => build(d.recipe)),
    }));
    return {
      matched,
      all,
      dto: {
        optionId: `opt_${k + 1}_${hash32(all.map((r) => r.id).join('-')).toString(36)}`,
        title: `清掉${matched.join('、') || selected.join('、')}：${baby.slice(0, 2).map((r) => r.name).join(' + ')}${adult.length ? `；大人 ${adult.slice(0, 2).map((r) => r.name).join(' + ')}` : ''}`,
        scope: input.scope,
        matchedInventory: matched,
        sharedIngredients: [...new Set(shared)],
        babyRecipes: baby.map((r) => build(r)),
        adultRecipes: adult.map((r) => build(r)),
        mealSlots,
      },
    };
  };

  for (let k = 0; k < 4 && options.length < 3; k++) {
    const anchor = [...lowSet, ...selected.filter((s) => !lowSet.has(s))][k % selected.length]!;
    const usage = new Usage([...base.placed]);
    // 已出现在前面方案里的菜在本方案视作当天已用，保证方案之间有差异
    for (const id of used) usage.add({ date, mealType: meal, recipeId: id, target: 'BABY', frozen: false, groups: [] });
    const planned = planDeterministic(ctx, {
      dates: [date],
      preferInventory: true,
      usage,
      only,
      seed: `fridge|${fam.familyId}|${k}`,
      adultOverride: { includeStaple: input.scope === 'TONIGHT_DINNER_WITH_ADULT' ? ctx.adult.includeStaple : undefined },
      extraBonus: (r) => {
        let b = 0;
        for (const s of selected) if (r.stdSet.has(s)) b += (s === anchor ? 90 : 40) + (lowSet.has(s) ? 25 : 0);
        return b;
      },
    });
    const opt = optionOf(k, planned);
    if (opt.matched.length === 0) continue;
    const sig = opt.all.map((r) => r.id).sort().join(',');
    if (seenSig.has(sig)) continue;
    seenSig.add(sig);
    for (const r of opt.all.slice(0, 2)) used.add(r.id);
    options.push(opt);
  }
  return options.map((o) => o.dto);
}

export interface AdoptSlotInput {
  mealType: MealType;
  babyRecipeIds: number[];
  adultRecipeIds?: number[];
  adultIncludeStaple?: boolean;
}

export interface AdoptInput {
  planDate: DateStr;
  mealType?: MealType | null;
  babyRecipeIds?: number[];
  adultRecipeIds?: number[];
  adultIncludeStaple?: boolean;
  mealSlots?: AdoptSlotInput[];
}

/**
 * 采纳清冰箱方案：单餐（mealType + babyRecipeIds）或全天多餐（mealSlots 非空）。
 * 全部餐次先校验（红线/月龄/对象），再在**单事务**内原子写入；任一餐不合规则整体不写入。
 */
export async function adoptFridgeClear(deps: AppDeps, fam: FamilyCtx, input: AdoptInput, today: DateStr) {
  const ctx = await loadPlanContext(deps, fam.familyId, today);
  const slots: AdoptSlotInput[] =
    input.mealSlots && input.mealSlots.length > 0
      ? input.mealSlots
      : [{ mealType: input.mealType!, babyRecipeIds: input.babyRecipeIds ?? [], adultRecipeIds: input.adultRecipeIds, adultIncludeStaple: input.adultIncludeStaple }];

  const pick = async (ids: number[], target: DinerTarget): Promise<PlannedDish[]> => {
    const out: PlannedDish[] = [];
    for (const id of [...new Set(ids)]) {
      const r = ctx.recipeById.get(id);
      if (!r) {
        const other = await deps.db.recipe.findFirst({ where: { id: BigInt(id), deletedAt: null }, select: { familyId: true, isDraft: true } });
        if (other && other.familyId !== null && other.familyId !== fam.familyId) throw E.forbiddenFamily();
        if (other?.isDraft) throw E.bad('RECIPE_DRAFT', `菜谱 ${id} 是待补全草稿，补全后才能加入菜单`);
        throw E.notFound(`菜谱 ${id} 不存在`);
      }
      if (!audienceOk(r, target)) throw E.bad('RECIPE_NOT_APPLICABLE', `「${r.name}」不适用于${target === 'BABY' ? '宝宝' : '大人'}`);
      const v = ctx.verdict(r, target, input.planDate);
      if (!v.ok) throw E.bad('RECIPE_REDLINE', `「${r.name}」命中宝宝饮食红线或月龄限制：${[...v.redlines, ...v.blockers].join('、')}`, 422);
      out.push({ recipe: r, target, hiddenMatched: target === 'BABY' ? v.hiddenMatched : [] });
    }
    return out;
  };

  const prepared: Array<{ meal: PlannedMeal; existingId: bigint | null }> = [];
  for (const slot of slots) {
    if ((slot.adultRecipeIds?.length ?? 0) > 0 && slot.mealType !== 'DINNER') {
      throw E.validation('大人菜仅可加入晚餐', [{ field: 'adultRecipeIds', message: '大人菜仅可加入晚餐' }]);
    }
    const baby = await pick(slot.babyRecipeIds, 'BABY');
    const adult = await pick(slot.adultRecipeIds ?? [], 'ADULT');
    const shared = slot.mealType === 'DINNER' ? computeShared(baby.map((d) => d.recipe), adult.map((d) => d.recipe), deps.dict) : [];
    const includeStaple = slot.mealType === 'DINNER' ? (slot.adultIncludeStaple ?? ctx.adult.includeStaple) : false;
    const existing = await deps.db.mealPlan.findUnique({
      where: { familyId_planDate_mealType: { familyId: fam.familyId, planDate: toDbDate(input.planDate), mealType: slot.mealType } },
      select: { id: true },
    });
    prepared.push({
      existingId: existing?.id ?? null,
      meal: { date: input.planDate, mealType: slot.mealType, makerLabel: MAKER_LABEL[slot.mealType], adultIncludeStaple: includeStaple, sharedIngredients: shared, baby, adult },
    });
  }

  const ids = await deps.db.$transaction(async (tx) => {
    const out: bigint[] = [];
    // writeMeal：已存在则整餐覆盖并 version+1，不存在则初始化
    for (const p of prepared) out.push(await writeMeal(tx, fam, p.meal, 'FRIDGE_CLEAR'));
    return out;
  });
  const adoptedMeals = [];
  for (const id of ids) adoptedMeals.push(await mealDto(deps, fam.familyId, id));
  return { adoptedMeals };
}

export { MEAL_TYPES, fromDbDate };
