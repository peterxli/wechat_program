import { describe, expect, it } from 'vitest';
import { createPrisma } from '../src/db';
import { createFamily, makeApp, TODAY } from './helpers/app';

const db = createPrisma(process.env.DATABASE_URL!);

describe('6~11 月龄无盐辅食', () => {
  it('种子：至少 8 道 minAgeMonths 6~10 的无盐宝宝菜谱，覆盖五个餐次，食材不含盐/酱油类调味', async () => {
    const rows = await db.recipe.findMany({ where: { familyId: null, deletedAt: null, minAgeMonths: { gte: 6, lte: 10 } } });
    expect(rows.length).toBeGreaterThanOrEqual(8);
    expect(new Set(rows.flatMap((r) => r.mealTypesJson as string[]))).toEqual(new Set(['BREAKFAST', 'AM_SNACK', 'LUNCH', 'PM_SNACK', 'DINNER']));
    for (const r of rows) {
      expect(r.targetAudience, r.name).toBe('BABY_ONLY');
      const std = (r.ingredientsJson as Array<{ stdName: string }>).map((i) => i.stdName);
      expect(std.filter((s) => ['盐', '酱油', '宝宝酱油', '白糖', '醋', '蚝油', '豆瓣酱'].includes(s)), r.name).toEqual([]);
    }
  });

  it('8 月龄宝宝（NO_SALT）一键排餐成功，不返回 422 NO_SAFE_RECIPES；所有宝宝菜 minAge ≤ 8 且无盐类食材', async () => {
    const built = await makeApp();
    const fx = await createFamily(built, { babyBirthDate: '2026-04-10', seasoningStage: 'NO_SALT' });
    const g = await fx.mom.post('/menus/generate', { startDate: TODAY, days: 7, overwriteMode: 'ASK' });
    expect(g.status, g.raw).toBe(200);
    expect(g.body.data.generatedDays).toBe(7);
    const meals = g.body.data.days.flatMap((d: any) => d.meals);
    expect(new Set(meals.map((m: any) => m.mealType))).toEqual(new Set(['BREAKFAST', 'AM_SNACK', 'LUNCH', 'PM_SNACK', 'DINNER']));
    const babyDishes = meals.flatMap((m: any) => m.babyDishes);
    expect(babyDishes.length).toBeGreaterThan(7 * 5);
    const ids = [...new Set<number>(babyDishes.map((d: any) => d.recipeId))];
    const rows = await db.recipe.findMany({ where: { id: { in: ids.map(BigInt) } } });
    for (const r of rows) expect(r.minAgeMonths, r.name).toBeLessThanOrEqual(8);
    for (const d of babyDishes) {
      expect(d.ingredients.map((i: any) => i.stdName).filter((s: string) => ['盐', '酱油', '宝宝酱油'].includes(s)), d.name).toEqual([]);
    }
  });
});
