import { addDays, diffDays, mondayOf, type DateStr } from '../../lib/date';
import { hash32 } from '../../lib/text';
import {
  MAKER_LABEL,
  MEAL_TYPES,
  type DinerTarget,
  type DishCountRule,
  type MealType,
  type NutritionGroup,
} from '../constants';
import { evaluateSafety } from '../safety';
import { STAPLE_STD } from '../ingredients';
import { audienceOk, type DishRole, type RecipeModel } from '../recipe';
import type { PlanContext } from './context';
import { computeShared, type PlannedDish, type PlannedMeal } from './model';

// ============ 权重（PRD A.1 / 架构方案 L1 排序） ============
export const W = {
  LOW: 50,
  PLENTY: 25,
  FAMILY_CUSTOM: 20,
  LOVED: 15,
  REJECTED: -999,
  HIDDEN_BONUS: 8,
  STYLE: 8,
  QUICK_BREAKFAST: 8,
  FLAVOR: 8,
  NEW_PROTEIN_GROUP: 15,
  SHARE_CORE: 35,
  PAIR_SHARE: 120,
} as const;

export interface PlacedDish {
  date: DateStr;
  mealType: MealType;
  recipeId: number;
  target: DinerTarget;
  frozen: boolean;
  groups: NutritionGroup[];
}

/** 已排/新排菜品占用记录：支撑 3 天不重样、冷冻主食隔天且每周 ≤3 次、五大类轮换 */
export class Usage {
  constructor(public placed: PlacedDish[] = []) {}

  add(p: PlacedDish) {
    this.placed.push(p);
  }

  /** level: 3=近3天不重样 2=近2天 1=仅当天不重 0=不限 */
  available(r: RecipeModel, date: DateStr, level: number): boolean {
    for (const p of this.placed) {
      if (p.recipeId !== r.id) continue;
      const d = Math.abs(diffDays(p.date, date));
      if (r.isFrozenSemi) {
        if (d === 0) return false;
        if (d <= 1 && level >= 2) return false;
      } else if (d <= level - 1) return false;
    }
    if (r.isFrozenSemi) {
      const wk = mondayOf(date);
      const cnt = new Set(this.placed.filter((p) => p.recipeId === r.id && mondayOf(p.date) === wk).map((p) => p.date)).size;
      if (cnt >= 3) return false;
    }
    return true;
  }

  recentGroups(date: DateStr): Set<NutritionGroup> {
    const out = new Set<NutritionGroup>();
    for (const p of this.placed) {
      const d = diffDays(date, p.date);
      if (d >= 0 && d <= 2) p.groups.forEach((g) => out.add(g));
    }
    return out;
  }
}

export interface PlanParams {
  dates: DateStr[];
  preferInventory: boolean;
  adultOverride?: { dinerCount?: number | null; rule?: DishCountRule | null; includeStaple?: boolean | null };
  usage: Usage;
  /** 仅填充这些 date|meal；null 表示全部生成 */
  only?: Set<string> | null;
  seed: string;
  /** 额外加权（清冰箱模式：偏好命中所选食材） */
  extraBonus?: (r: RecipeModel, target: DinerTarget, meal: MealType) => number;
}

export interface SlotSpec {
  roles: DishRole[];
}

export const BABY_SLOTS: Record<MealType, SlotSpec[]> = {
  BREAKFAST: [{ roles: ['STAPLE', 'PROTEIN'] }, { roles: ['VEG_EGG', 'DAIRY_SNACK', 'FRUIT', 'SOUP'] }],
  AM_SNACK: [{ roles: ['FRUIT', 'DAIRY_SNACK'] }],
  LUNCH: [{ roles: ['STAPLE'] }, { roles: ['PROTEIN'] }, { roles: ['VEG_EGG'] }],
  PM_SNACK: [{ roles: ['DAIRY_SNACK', 'SNACK'] }, { roles: ['FRUIT'] }],
  DINNER: [{ roles: ['STAPLE'] }, { roles: ['PROTEIN'] }, { roles: ['VEG_EGG'] }, { roles: ['SOUP'] }],
};

export function adultDishCount(rule: DishCountRule, date: DateStr): number {
  switch (rule) {
    case '1':
      return 1;
    case '2':
      return 2;
    case '3':
      return 3;
    case '4':
      return 4;
    case '2_3':
      return hash32(date) % 2 === 0 ? 2 : 3;
  }
}

export function adultSlots(n: number): SlotSpec[] {
  const base: SlotSpec[] = [{ roles: ['PROTEIN'] }, { roles: ['VEG_EGG'] }, { roles: ['SOUP', 'VEG_EGG', 'PROTEIN'] }, { roles: ['SOUP', 'VEG_EGG'] }];
  if (n === 4) return [{ roles: ['PROTEIN'] }, { roles: ['VEG_EGG'] }, { roles: ['PROTEIN', 'VEG_EGG'] }, { roles: ['SOUP', 'VEG_EGG'] }];
  return base.slice(0, n);
}

const STYLE_BY_MEAL: Partial<Record<MealType, 'COUPLE_QUICK' | 'GRANDMA_HOME' | 'AUNTIE_DINNER'>> = {
  BREAKFAST: 'COUPLE_QUICK',
  LUNCH: 'GRANDMA_HOME',
  DINNER: 'AUNTIE_DINNER',
};

export function scoreRecipe(
  ctx: PlanContext,
  r: RecipeModel,
  target: DinerTarget,
  meal: MealType,
  date: DateStr,
  opts: { preferInventory: boolean; seed: string; usage?: Usage },
): number {
  let s = 0;
  if (opts.preferInventory) {
    let low = 0;
    let plenty = 0;
    for (const std of r.stdSet) {
      const inv = ctx.inventory.get(std);
      if (inv?.status === 'LOW') low++;
      else if (inv?.status === 'PLENTY') plenty++;
    }
    s += low > 0 ? W.LOW : plenty > 0 ? W.PLENTY : 0;
    const matched = low + plenty;
    if (matched > 1) s += Math.min(10, 2 * (matched - 1));
  }
  if (r.familyId !== null) s += W.FAMILY_CUSTOM;
  if (ctx.feedback.lovedRecent.has(`${r.id}|${target}`)) s += W.LOVED;
  if (ctx.feedback.rejectedRecent.has(`${r.id}|${target}`)) s += W.REJECTED;
  const v = ctx.verdict(r, target, date);
  if (v.hiddenMatched.length > 0) s += W.HIDDEN_BONUS;
  const style = STYLE_BY_MEAL[meal];
  if (style && r.makerStyles.includes(style)) s += W.STYLE;
  if (meal === 'BREAKFAST' && r.cookMinutes <= 15) s += W.QUICK_BREAKFAST;
  if (target === 'ADULT' && meal === 'DINNER') {
    const overlap = r.flavorTags.filter((t) => ctx.adult.flavorTags.includes(t)).length;
    s += Math.min(2, overlap) * W.FLAVOR;
  }
  if (r.role === 'PROTEIN' && opts.usage) {
    const recent = opts.usage.recentGroups(date);
    for (const g of r.groups) if ((g === 'RED_MEAT' || g === 'WHITE_MEAT' || g === 'FISH_SHRIMP') && !recent.has(g)) s += W.NEW_PROTEIN_GROUP;
  }
  if (target === 'BABY' && ctx.restrictionsAt(date).ageMonths >= 12 && r.minAgeMonths <= 8 && /泥|糊/.test(r.name)) {
    s -= 45;
  }
  s += hash32(`${opts.seed}|${r.id}|${date}|${meal}|${target}`) % 7;
  return s;
}

/** L1 前置纯代码硬过滤：过敏原/绝对不吃/大人忌口/超月龄/不太爱吃不可单做 */
export function safePool(ctx: PlanContext, meal: MealType, target: DinerTarget, date: DateStr, extra?: (r: RecipeModel) => boolean): RecipeModel[] {
  return ctx.recipes.filter(
    (r) => r.mealTypes.includes(meal) && audienceOk(r, target) && ctx.verdict(r, target, date).ok && (!extra || extra(r)),
  );
}

export function sharedCore(a: RecipeModel, b: RecipeModel): string[] {
  return a.coreStd.filter((s) => b.coreStd.includes(s));
}

function rotateGroups(r: RecipeModel): NutritionGroup[] {
  return [...r.groups];
}

/** 谷物主食类菜谱（白米饭/清汤面/蛋炒饭等）：只在「大人做主食」时由主食位选入，不占菜位 */
const isGrainDish = (r: RecipeModel): boolean => [...r.stdSet].some((x) => STAPLE_STD.has(x));

export function planDeterministic(ctx: PlanContext, params: PlanParams): PlannedMeal[] {
  const out: PlannedMeal[] = [];
  const { usage } = params;
  const sc = (r: RecipeModel, t: DinerTarget, m: MealType, d: DateStr) =>
    scoreRecipe(ctx, r, t, m, d, { preferInventory: params.preferInventory, seed: params.seed, usage }) + (params.extraBonus ? params.extraBonus(r, t, m) : 0);

  const pickBest = (cands: RecipeModel[], date: DateStr, taken: Set<number>, target: DinerTarget, meal: MealType, bonus?: (r: RecipeModel) => number): RecipeModel | null => {
    // 先排除近 14 天被拒吃的菜；仅当没有任何其他可选项时才放宽（仍可手动选用）
    for (const allowRejected of [false, true]) {
      for (const level of [3, 2, 1]) {
        let best: RecipeModel | null = null;
        let bestScore = -Infinity;
        for (const r of cands) {
          if (taken.has(r.id) || !usage.available(r, date, level)) continue;
          if (!allowRejected && ctx.feedback.rejectedRecent.has(`${r.id}|${target}`)) continue;
          const s = sc(r, target, meal, date) + (bonus ? bonus(r) : 0);
          if (s > bestScore) {
            best = r;
            bestScore = s;
          }
        }
        if (best) return best;
      }
    }
    return null;
  };

  const record = (date: DateStr, meal: MealType, dishes: RecipeModel[], target: DinerTarget) => {
    for (const r of dishes) usage.add({ date, mealType: meal, recipeId: r.id, target, frozen: r.isFrozenSemi, groups: rotateGroups(r) });
  };

  for (const date of params.dates) {
    for (const meal of MEAL_TYPES) {
      if (params.only && !params.only.has(`${date}|${meal}`)) continue;
      const taken = new Set<number>();
      // 同日其他餐次已排菜品不重复（含已存在的占用记录）
      const baby: RecipeModel[] = [];
      const adult: RecipeModel[] = [];

      if (meal !== 'DINNER') {
        for (const slot of BABY_SLOTS[meal]) {
          const cands = safePool(ctx, meal, 'BABY', date, (r) => slot.roles.includes(r.role));
          const pick = pickBest(cands, date, taken, 'BABY', meal);
          if (pick) {
            baby.push(pick);
            taken.add(pick.id);
          }
        }
        record(date, meal, baby, 'BABY');
        out.push({
          date,
          mealType: meal,
          makerLabel: MAKER_LABEL[meal],
          adultIncludeStaple: false,
          sharedIngredients: [],
          baby: baby.map((recipe) => ({ recipe, target: 'BABY', hiddenMatched: ctx.verdict(recipe, 'BABY', date).hiddenMatched })),
          adult: [],
        });
        continue;
      }

      // ================= 晚餐：宝宝饭 + 大人饭一锅出 =================
      const includeStaple = params.adultOverride?.includeStaple ?? ctx.adult.includeStaple;
      const rule = params.adultOverride?.rule ?? ctx.adult.dishCountRule;
      const n = adultDishCount(rule, date);
      const poolB = (roles: DishRole[]) => safePool(ctx, 'DINNER', 'BABY', date, (r) => roles.includes(r.role));
      const poolA = (roles: DishRole[]) => safePool(ctx, 'DINNER', 'ADULT', date, (r) => roles.includes(r.role));

      // 1) 先配「宝宝荤菜 + 大人荤菜」使其至少共享 1 种核心食材
      let pair = null as { b: RecipeModel; a: RecipeModel } | null;
      for (const level of [3, 2, 1]) {
        const bs = poolB(['PROTEIN'])
          .filter((r) => usage.available(r, date, level))
          .map((r) => ({ r, s: sc(r, 'BABY', 'DINNER', date) }))
          .sort((x, y) => y.s - x.s)
          .slice(0, 12);
        const as = poolA(['PROTEIN'])
          .filter((r) => usage.available(r, date, level))
          .map((r) => ({ r, s: sc(r, 'ADULT', 'DINNER', date) }))
          .sort((x, y) => y.s - x.s)
          .slice(0, 16);
        let bestVal = -Infinity;
        for (const b of bs) {
          for (const a of as) {
            const sh = sharedCore(b.r, a.r);
            if (sh.length === 0) continue;
            const val = b.s + a.s + W.PAIR_SHARE + sh.length * 10 - (b.r.id === a.r.id ? 40 : 0);
            if (val > bestVal) {
              bestVal = val;
              pair = { b: b.r, a: a.r };
            }
          }
        }
        if (pair) break;
      }
      if (pair) {
        baby.push(pair.b);
        taken.add(pair.b.id);
        if (!taken.has(pair.a.id) || pair.a.id === pair.b.id) adult.push(pair.a);
        taken.add(pair.a.id);
      }

      const babyCore = () => new Set(baby.flatMap((r) => r.coreStd));
      const adultCore = () => new Set(adult.flatMap((r) => r.coreStd));

      // 2) 宝宝其余菜：主食 / 蔬蛋 / 汤（优先与大人菜共用核心食材）
      for (const slot of BABY_SLOTS.DINNER) {
        if (slot.roles.includes('PROTEIN') && baby.length > 0) continue;
        const ac = adultCore();
        const cands = poolB(slot.roles);
        const pick = pickBest(cands, date, taken, 'BABY', 'DINNER', (r) => (r.coreStd.some((s) => ac.has(s)) ? W.SHARE_CORE : 0));
        if (pick) {
          baby.push(pick);
          taken.add(pick.id);
        }
      }
      // 若未能配到荤菜（极端：全部被红线排除），保证安全优先，不强塞

      // 3) 大人其余菜（跳过已选首道荤菜）
      const slots = adultSlots(n);
      for (let i = adult.length > 0 ? 1 : 0; i < slots.length; i++) {
        const bc = babyCore();
        const shared = new Set(computeShared(baby.map(toIng), adult.map(toIng), ctx.dict));
        const cands = poolA(slots[i]!.roles).filter((r) => !isGrainDish(r));
        const pick = pickBest(cands, date, taken, 'ADULT', 'DINNER', (r) => {
          const hit = r.coreStd.filter((s) => bc.has(s));
          if (hit.length === 0) return 0;
          return W.SHARE_CORE + (hit.some((h) => !shared.has(h)) ? 10 : 0);
        });
        if (pick) {
          adult.push(pick);
          taken.add(pick.id);
        }
      }
      // 4) 大人主食
      if (includeStaple) {
        const pick = pickBest(poolA(['STAPLE', 'VEG_EGG', 'SOUP']).filter(isGrainDish), date, taken, 'ADULT', 'DINNER');
        if (pick) {
          adult.push(pick);
          taken.add(pick.id);
        }
      }

      // 去重记录：一锅出菜（ONE_POT）在宝宝/大人侧同时出现只记一次
      const recorded = new Set<number>();
      for (const r of [...baby, ...adult]) {
        if (recorded.has(r.id)) continue;
        recorded.add(r.id);
        usage.add({ date, mealType: meal, recipeId: r.id, target: baby.includes(r) ? 'BABY' : 'ADULT', frozen: r.isFrozenSemi, groups: rotateGroups(r) });
      }

      out.push({
        date,
        mealType: meal,
        makerLabel: MAKER_LABEL[meal],
        adultIncludeStaple: includeStaple,
        sharedIngredients: computeShared(baby.map(toIng), adult.map(toIng), ctx.dict),
        baby: baby.map((recipe) => ({ recipe, target: 'BABY', hiddenMatched: ctx.verdict(recipe, 'BABY', date).hiddenMatched })),
        adult: adult.map((recipe) => ({ recipe, target: 'ADULT', hiddenMatched: [] })),
      });
    }
  }
  return out;
}

const toIng = (r: RecipeModel) => ({ ingredients: r.ingredients });

/**
 * L3 后置二次逐食材硬校验：对排好的每一道菜重新逐食材（含别名解析）复验红线，
 * 命中者剔除（不论来自规则引擎还是大模型），并重新计算「已藏入」与一锅出共用食材。
 */
export function postValidateMeal(ctx: PlanContext, meal: PlannedMeal): { meal: PlannedMeal; removed: Array<{ name: string; reasons: string[] }> } {
  const removed: Array<{ name: string; reasons: string[] }> = [];
  const restr = ctx.restrictionsAt(meal.date);
  const keep = (ds: PlannedDish[], target: DinerTarget): PlannedDish[] => {
    const kept: PlannedDish[] = [];
    for (const d of ds) {
      // 不走 L1 的判定缓存：对每道菜重新逐食材（含别名解析）复验
      // 重新做别名/同义词解析：即使入参食材名未标准化（如「有机西蓝花」），也按标准食材复验
      const normalized = { ...d.recipe, ingredients: d.recipe.ingredients.map((i) => ({ ...i, stdName: ctx.dict.resolve(i.name).stdName || i.stdName })) };
      const v = evaluateSafety(normalized, restr, target);
      if (!v.ok) removed.push({ name: d.recipe.name, reasons: [...v.redlines, ...v.blockers] });
      else kept.push({ ...d, hiddenMatched: target === 'BABY' ? v.hiddenMatched : [] });
    }
    return kept;
  };
  const baby = keep(meal.baby, 'BABY');
  const adult = keep(meal.adult, 'ADULT');
  return {
    meal: {
      ...meal,
      baby,
      adult,
      sharedIngredients: meal.mealType === 'DINNER' ? computeShared(baby.map((d) => toIng(d.recipe)), adult.map((d) => toIng(d.recipe)), ctx.dict) : [],
    },
    removed,
  };
}

export { addDays };
