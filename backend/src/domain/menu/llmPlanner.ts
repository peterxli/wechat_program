import { z } from 'zod';
import type { LLMProvider } from '../../adapters/ai';
import type { DateStr } from '../../lib/date';
import { MAKER_LABEL, MEAL_TYPES, type MealType } from '../constants';
import type { PlanContext } from './context';
import { computeShared, type PlannedDish, type PlannedMeal } from './model';
import { safePool, scoreRecipe, type PlanParams, Usage } from './planner';

const LlmPlanSchema = z.object({
  days: z.array(
    z.object({
      date: z.string(),
      meals: z.array(
        z.object({
          mealType: z.enum(MEAL_TYPES),
          babyRecipeIds: z.array(z.number().int()),
          adultRecipeIds: z.array(z.number().int()).optional().default([]),
        }),
      ),
    }),
  ),
});

/**
 * L2 大模型编排：LLM 只能从 L1 过滤后的「安全候选池」中按 ID 选菜；
 * 返回结果经严格校验（候选池成员、餐次、3 天不重样、晚餐一锅出），任何一项不满足整体作废，由调用方降级到确定性引擎。
 */
export async function planWithLlm(
  ctx: PlanContext,
  llm: LLMProvider,
  params: PlanParams,
): Promise<PlannedMeal[] | null> {
  if (!llm.configured) return null;
  const first = params.dates[0]!;
  const brief = (m: MealType, target: 'BABY' | 'ADULT') =>
    safePool(ctx, m, target, first)
      .map((r) => ({ r, s: scoreRecipe(ctx, r, target, m, first, { preferInventory: params.preferInventory, seed: params.seed }) }))
      .sort((a, b) => b.s - a.s)
      .slice(0, 36)
      .map(({ r }) => ({ id: r.id, name: r.name, role: r.role, core: r.coreStd }));
  const pools: Record<string, unknown> = {};
  for (const m of MEAL_TYPES) {
    pools[m] = { baby: brief(m, 'BABY'), ...(m === 'DINNER' ? { adult: brief(m, 'ADULT') } : {}) };
  }
  const wanted = params.dates.flatMap((d) => MEAL_TYPES.filter((m) => !params.only || params.only.has(`${d}|${m}`)).map((m) => ({ date: d, mealType: m })));
  let raw: unknown | null = null;
  try {
    raw = await llm.completeJson({
    system:
      '你是宝宝每日食谱编排助手。只能从给定候选池（按 id）中选菜，不得编造 id；同一道菜 3 天内不重复；每天晚餐宝宝菜与大人菜必须至少共享 1 种 core 核心食材；五大类（红肉/白肉/鱼虾/蛋奶豆/蔬果）3 天内轮换。输出格式：{"days":[{"date":"YYYY-MM-DD","meals":[{"mealType":"BREAKFAST","babyRecipeIds":[1,2],"adultRecipeIds":[]}]}]}',
    user: JSON.stringify({
      wanted,
      adultDishCountRule: params.adultOverride?.rule ?? ctx.adult.dishCountRule,
      adultIncludeStaple: params.adultOverride?.includeStaple ?? ctx.adult.includeStaple,
      pools,
    }),
    });
  } catch {
    return null; // 供应商实现抛错同样视为不可用 → 降级
  }
  if (!raw) return null;
  const parsed = LlmPlanSchema.safeParse(raw);
  if (!parsed.success) return null;
  return validateLlmPlan(ctx, parsed.data, params);
}

export function validateLlmPlan(
  ctx: PlanContext,
  plan: z.infer<typeof LlmPlanSchema>,
  params: PlanParams,
): PlannedMeal[] | null {
  const usage = new Usage([...params.usage.placed]);
  const byKey = new Map<string, { baby: number[]; adult: number[] }>();
  for (const d of plan.days) for (const m of d.meals) byKey.set(`${d.date}|${m.mealType}`, { baby: m.babyRecipeIds, adult: m.adultRecipeIds });
  const out: PlannedMeal[] = [];
  const includeStaple = params.adultOverride?.includeStaple ?? ctx.adult.includeStaple;
  for (const date of params.dates) {
    for (const meal of MEAL_TYPES) {
      if (params.only && !params.only.has(`${date}|${meal}`)) continue;
      const entry = byKey.get(`${date}|${meal}`);
      if (!entry || entry.baby.length === 0) return null;
      const seen = new Set<number>();
      const build = (ids: number[], target: 'BABY' | 'ADULT'): PlannedDish[] | null => {
        const ds: PlannedDish[] = [];
        for (const id of ids) {
          const r = ctx.recipeById.get(id);
          if (!r || seen.has(id) && !(r.targetAudience === 'ONE_POT_BOTH')) return null;
          if (!r.mealTypes.includes(meal)) return null;
          const v = ctx.verdict(r, target, date);
          if (!v.ok) return null;
          if (target === 'BABY' ? r.targetAudience === 'ADULT_ONLY' : r.targetAudience === 'BABY_ONLY') return null;
          if (!usage.available(r, date, 3) && !seen.has(id)) return null;
          seen.add(id);
          ds.push({ recipe: r, target, hiddenMatched: target === 'BABY' ? v.hiddenMatched : [] });
        }
        return ds;
      };
      const baby = build(entry.baby, 'BABY');
      const adult = meal === 'DINNER' ? build(entry.adult, 'ADULT') : [];
      if (!baby || !adult) return null;
      if (meal === 'DINNER' && adult.length === 0) return null;
      const shared = meal === 'DINNER' ? computeShared(baby.map((d) => d.recipe), adult.map((d) => d.recipe), ctx.dict) : [];
      if (meal === 'DINNER' && shared.length === 0) return null;
      const recorded = new Set<number>();
      for (const d of [...baby, ...adult]) {
        if (recorded.has(d.recipe.id)) continue;
        recorded.add(d.recipe.id);
        usage.add({ date, mealType: meal, recipeId: d.recipe.id, target: d.target, frozen: d.recipe.isFrozenSemi, groups: [...d.recipe.groups] });
      }
      out.push({ date, mealType: meal, makerLabel: MAKER_LABEL[meal], adultIncludeStaple: meal === 'DINNER' ? includeStaple : false, sharedIngredients: shared, baby, adult });
    }
  }
  params.usage.placed = usage.placed;
  return out;
}

export type { DateStr };
