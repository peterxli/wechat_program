import type { AppDeps, FamilyCtx } from '../context';
import { E } from '../errors';
import { fetchMealRow, snapshotOfRow } from './menuDto';
import { mealDto } from './menuService';

export interface FeedbackItem {
  dishId: number;
  dinerTarget: 'BABY' | 'ADULT';
  rating: 'LOVED' | 'NORMAL' | 'REJECTED';
  remark?: string;
}

export async function saveMealFeedback(deps: AppDeps, fam: FamilyCtx, mealPlanId: bigint, items: FeedbackItem[]) {
  const meal = await fetchMealRow(deps.db, fam.familyId, mealPlanId);
  if (!meal) {
    const other = await deps.db.mealPlan.findUnique({ where: { id: mealPlanId }, select: { familyId: true } });
    if (other) throw E.forbiddenFamily();
    throw E.notFound('餐次不存在');
  }
  await deps.secCheck.checkText(fam.openid, ...items.map((i) => i.remark));
  const byId = new Map(meal.dishes.map((d) => [Number(d.id), d]));
  for (const it of items) {
    const d = byId.get(it.dishId);
    if (!d) throw E.validation(`菜品 ${it.dishId} 不属于该餐次`, [{ field: 'items.dishId', message: `菜品 ${it.dishId} 不属于该餐次` }]);
    if (d.dinerTarget !== it.dinerTarget) throw E.validation('评价对象与菜品所属对象不一致', [{ field: 'items.dinerTarget', message: '评价对象与菜品所属对象不一致' }]);
  }
  await deps.db.$transaction(async (tx) => {
    for (const it of items) {
      const d = byId.get(it.dishId)!;
      const name = snapshotOfRow(d).name;
      await tx.mealFeedback.upsert({
        where: { mealPlanDishId_dinerTarget: { mealPlanDishId: d.id, dinerTarget: it.dinerTarget } },
        create: { familyId: fam.familyId, mealPlanDishId: d.id, recipeId: d.recipeId, dishName: name, dinerTarget: it.dinerTarget, rating: it.rating, remark: it.remark ?? '', createdBy: fam.userId },
        update: { rating: it.rating, remark: it.remark ?? '', createdBy: fam.userId },
      });
    }
  });
  return mealDto(deps, fam.familyId, mealPlanId);
}
