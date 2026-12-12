import type { AppDeps, FamilyCtx } from '../context';
import { FIVE_GROUPS, NUTRITION_LABEL, type DinerTarget, type NutritionGroup } from '../domain/constants';
import { addDays, fromDbDate, mondayOf, toDbDate, type DateStr } from '../lib/date';
import { fetchMealRows, snapshotOfRow, type MealRow } from './menuDto';

/** 最大余数法：把各项原始百分比（保留 1 位）微调到总和精确为 100.0 */
export function normalizePercentages(counts: number[]): Array<number | null> {
  const total = counts.reduce((a, b) => a + b, 0);
  if (total === 0) return counts.map(() => null);
  const raw = counts.map((c) => (c / total) * 1000); // 以 0.1% 为单位
  const floors = raw.map(Math.floor);
  let remain = 1000 - floors.reduce((a, b) => a + b, 0);
  const order = raw.map((r, i) => ({ i, frac: r - Math.floor(r) })).sort((a, b) => b.frac - a.frac || a.i - b.i);
  for (const o of order) {
    if (remain <= 0) break;
    floors[o.i]! += 1;
    remain--;
  }
  return floors.map((f) => f / 10);
}

function weekStats(rows: MealRow[], deps: Pick<AppDeps, 'dict'>) {
  const std = new Set<string>();
  const occ: Record<string, number> = Object.fromEntries(FIVE_GROUPS.map((g) => [g, 0]));
  for (const m of rows) {
    const groups = new Set<NutritionGroup>();
    for (const d of m.dishes) {
      for (const ing of snapshotOfRow(d).ingredients) {
        const s = ing.stdName || deps.dict.resolve(ing.name).stdName;
        if (deps.dict.isSeasoningLike(s)) continue;
        std.add(s);
        const g = (deps.dict.get(s)?.nutritionGroup ?? ing.nutritionGroup) as NutritionGroup;
        if ((FIVE_GROUPS as readonly string[]).includes(g)) groups.add(g);
      }
    }
    for (const g of groups) occ[g]!++;
  }
  return { std, occ, hasMeals: rows.length > 0 && rows.some((m) => m.dishes.length > 0) };
}

export async function weeklyReview(deps: AppDeps, fam: FamilyCtx, weekStartInput: DateStr | undefined, today: DateStr) {
  const weekStart = mondayOf(weekStartInput ?? today);
  const weekEnd = addDays(weekStart, 6);
  const [rows, lastRows] = await Promise.all([
    fetchMealRows(deps.db, fam.familyId, weekStart, weekEnd),
    fetchMealRows(deps.db, fam.familyId, addDays(weekStart, -7), addDays(weekStart, -1)),
  ]);
  const cur = weekStats(rows, deps);
  const last = weekStats(lastRows, deps);
  const pct = normalizePercentages(FIVE_GROUPS.map((g) => cur.occ[g]!));
  const nutritionStats = FIVE_GROUPS.map((g, i) => ({
    group: g,
    groupLabel: NUTRITION_LABEL[g],
    occurrences: cur.occ[g]!,
    percentage: cur.hasMeals ? pct[i]! : null,
    zeroWarning: cur.hasMeals && cur.occ[g] === 0 ? `本周未安排${NUTRITION_LABEL[g]}，下周排餐将自动补足` : null,
  }));
  const freq = new Map<string, number>();
  for (const m of rows) for (const d of m.dishes) for (const ing of snapshotOfRow(d).ingredients) {
    const s = ing.stdName;
    if (!deps.dict.isSeasoningLike(s)) freq.set(s, (freq.get(s) ?? 0) + 1);
  }
  const tags = [...cur.std].sort((a, b) => (freq.get(b) ?? 0) - (freq.get(a) ?? 0) || a.localeCompare(b, 'zh-Hans-CN'));

  const top3 = async (target: DinerTarget) => {
    const fbs = await deps.db.mealFeedback.findMany({
      where: { familyId: fam.familyId, dinerTarget: target, rating: 'LOVED', dish: { plan: { planDate: { gte: toDbDate(weekStart), lte: toDbDate(weekEnd) } } } },
      include: { dish: { include: { plan: true } } },
    });
    const g = new Map<string, { recipeId: number | null; dishName: string; imageUrl: string; count: number; latest: DateStr }>();
    for (const f of fbs) {
      const key = f.recipeId ? `r${f.recipeId}` : `n${f.dishName}`;
      const date = fromDbDate(f.dish.plan.planDate);
      const snap = f.dish.dishSnapshotJson as { imageUrl?: string } | null;
      const e = g.get(key);
      if (!e) g.set(key, { recipeId: f.recipeId ? Number(f.recipeId) : null, dishName: f.dishName, imageUrl: snap?.imageUrl ?? '', count: 1, latest: date });
      else {
        e.count++;
        if (date > e.latest) e.latest = date;
      }
    }
    return [...g.values()]
      .sort((a, b) => b.count - a.count || (a.latest < b.latest ? 1 : a.latest > b.latest ? -1 : 0))
      .slice(0, 3)
      .map((e) => ({ recipeId: e.recipeId, dishName: e.dishName, imageUrl: e.imageUrl, lovedCount: e.count, latestDate: e.latest }));
  };

  return {
    weekStartDate: weekStart,
    weekEndDate: weekEnd,
    hasMeals: cur.hasMeals,
    ingredientDiversityCount: cur.hasMeals ? cur.std.size : null,
    diversityDeltaFromLastWeek: cur.hasMeals && last.hasMeals ? cur.std.size - last.std.size : null,
    ingredientTags: tags,
    nutritionStats,
    babyTop3: await top3('BABY'),
    adultTop3: await top3('ADULT'),
  };
}
