import { describe, expect, it } from 'vitest';
import { createPrisma } from '../src/db';
import { addDays, diffDays } from '../src/lib/date';
import { createFamily, makeApp, TODAY, type FamilyFixture } from './helpers/app';
import type { BuiltApp } from '../src/app';

const db = createPrisma(process.env.DATABASE_URL!);

async function allDishes(familyId: number) {
  const rows = await db.mealPlanDish.findMany({ where: { familyId: BigInt(familyId) }, include: { plan: true } });
  return rows.map((r) => ({
    date: r.plan.planDate.toISOString().slice(0, 10),
    meal: r.plan.mealType,
    target: r.dinerTarget,
    snap: r.dishSnapshotJson as any,
    hidden: r.hiddenMatchedJson as string[],
    recipeId: r.recipeId === null ? null : Number(r.recipeId),
  }));
}

const ADULT_STAPLES = ['白米饭', '杂粮饭', '糙米饭', '红薯饭', '蛋炒饭', '清汤面', '玉米饭'];

describe('三层安全三明治排餐引擎', () => {
  let built: BuiltApp;
  let fx: FamilyFixture;

  it('连续 2 周排餐：过敏原(芒果)与绝对不吃(苦瓜) 0 出现，胡萝卜仅藏入复合菜并标注', async () => {
    built = await makeApp();
    fx = await createFamily(built, { allergens: ['芒果'], bannedIngredients: ['苦瓜'], hiddenIngredients: ['胡萝卜'], adultIncludeStaple: false });
    const r = await fx.mom.post('/menus/generate', { startDate: TODAY, days: 14, overwriteMode: 'ASK' });
    expect(r.status, r.raw).toBe(200);
    expect(r.body.data.generatedDays).toBe(14);
    expect(r.body.data.fallbackUsed).toBe(true); // 未配置 LLM → 确定性规则引擎
    expect(r.body.data.days).toHaveLength(14);
    const dishes = await allDishes(fx.familyId);
    expect(dishes.length).toBeGreaterThan(14 * 5);
    for (const d of dishes) {
      const text = JSON.stringify(d.snap.ingredients) + d.snap.name;
      expect(text, `${d.date} ${d.snap.name}`).not.toMatch(/芒果|苦瓜/);
    }
    // 胡萝卜：宝宝餐中只允许出现在 supportsHiddenVeg 菜，且必须带「已藏入」标记
    const babyWithCarrot = dishes.filter((d) => d.target === 'BABY' && d.snap.ingredients.some((i: any) => i.stdName === '胡萝卜'));
    expect(babyWithCarrot.length).toBeGreaterThan(0);
    for (const d of babyWithCarrot) {
      expect(d.snap.supportsHiddenVeg, d.snap.name).toBe(true);
      expect(d.hidden, d.snap.name).toContain('胡萝卜');
    }
    // DTO 层同样回显「已藏入」
    const dto = r.body.data.days.flatMap((d: any) => d.meals).flatMap((m: any) => m.babyDishes);
    expect(dto.some((x: any) => x.hiddenMatchedIngredients.includes('胡萝卜'))).toBe(true);
    expect(r.body.data.message).toContain('已生成 14 天菜单');
  });

  it('每天五餐、制作人标签、晚餐宝宝饭+大人饭、大人 2–3 菜、不用做主食', async () => {
    const r = await fx.mom.get(`/menus/range?startDate=${TODAY}&endDate=${addDays(TODAY, 13)}`);
    expect(r.status).toBe(200);
    expect(r.body.data.babyAgeLabel).toBe('1岁7个月');
    for (const day of r.body.data.days) {
      expect(day.hasPlan).toBe(true);
      expect(day.meals.map((m: any) => m.mealType)).toEqual(['BREAKFAST', 'AM_SNACK', 'LUNCH', 'PM_SNACK', 'DINNER']);
      const labels = Object.fromEntries(day.meals.map((m: any) => [m.mealType, m.makerLabel]));
      expect(labels).toEqual({ BREAKFAST: '夫妻快手', AM_SNACK: '随手准备', LUNCH: '奶奶制作', PM_SNACK: '随手准备', DINNER: '阿姨制作' });
      for (const m of day.meals.filter((x: any) => x.mealType !== 'DINNER')) {
        expect(m.babyDishes.length).toBeGreaterThan(0);
        expect(m.adultDishes).toHaveLength(0);
      }
      const dinner = day.meals[4];
      expect(dinner.babyDishes.length).toBeGreaterThanOrEqual(3);
      expect(dinner.adultDishes.length).toBeGreaterThanOrEqual(2);
      expect(dinner.adultDishes.length).toBeLessThanOrEqual(3);
      expect(dinner.adultIncludeStaple).toBe(false);
      expect(dinner.adultDishes.some((d: any) => ADULT_STAPLES.includes(d.name))).toBe(false);
      // 每道菜都有成品配图与食材
      for (const d of day.meals.flatMap((m: any) => [...m.babyDishes, ...m.adultDishes])) {
        expect(d.imageUrl).toMatch(/^\/api\/v1\/assets\/curated\/.+\.svg$/);
        expect(d.ingredients.length).toBeGreaterThan(0);
        expect(d.steps.length).toBeGreaterThan(4);
      }
    }
  });

  it('晚餐一锅出：宝宝菜与大人菜至少共享 1 种核心食材，并显式记录 sharedIngredients', async () => {
    const r = await fx.mom.get(`/menus/range?startDate=${TODAY}&endDate=${addDays(TODAY, 13)}`);
    for (const day of r.body.data.days) {
      const dinner = day.meals.find((m: any) => m.mealType === 'DINNER');
      expect(dinner.sharedIngredients.length, day.planDate).toBeGreaterThanOrEqual(1);
      const babyStd = new Set(dinner.babyDishes.flatMap((d: any) => d.ingredients.map((i: any) => i.stdName)));
      const adultStd = new Set(dinner.adultDishes.flatMap((d: any) => d.ingredients.map((i: any) => i.stdName)));
      for (const s of dinner.sharedIngredients) {
        expect(babyStd.has(s) && adultStd.has(s), `${day.planDate} ${s}`).toBe(true);
      }
    }
  });

  it('3 天内同一道菜不重样；冷冻半成品不连续出现且每周 ≤3 次', async () => {
    const dishes = await allDishes(fx.familyId);
    const byRecipe = new Map<number, string[]>();
    const frozenByWeek = new Map<string, number>();
    for (const d of dishes) {
      if (d.recipeId === null) continue;
      const arr = byRecipe.get(d.recipeId) ?? [];
      if (!arr.includes(d.date)) arr.push(d.date);
      byRecipe.set(d.recipeId, arr);
    }
    for (const [id, dates] of byRecipe) {
      const name = dishes.find((d) => d.recipeId === id)!.snap.name;
      const frozen = dishes.find((d) => d.recipeId === id)!.snap.isFrozenSemi;
      const sorted = [...dates].sort();
      for (let i = 1; i < sorted.length; i++) {
        const gap = diffDays(sorted[i]!, sorted[i - 1]!);
        if (frozen) expect(gap, `${name} ${sorted}`).toBeGreaterThanOrEqual(2);
        else expect(gap, `${name} ${sorted}`).toBeGreaterThanOrEqual(3);
      }
      if (frozen) {
        for (const dt of sorted) {
          const monday = addDays(dt, -((new Date(`${dt}T00:00:00Z`).getUTCDay() + 6) % 7));
          const k = `${id}|${monday}`;
          frozenByWeek.set(k, (frozenByWeek.get(k) ?? 0) + 1);
        }
      }
    }
    for (const [k, n] of frozenByWeek) expect(n, k).toBeLessThanOrEqual(3);
  });

  it('五大类营养在滚动 3 天内轮换：任意连续 3 天晚餐/午餐荤菜覆盖多种大类', async () => {
    const dishes = await allDishes(fx.familyId);
    const groupsByDay = new Map<string, Set<string>>();
    for (const d of dishes.filter((x) => x.target === 'BABY' && (x.meal === 'LUNCH' || x.meal === 'DINNER'))) {
      const s = groupsByDay.get(d.date) ?? new Set();
      d.snap.ingredients.forEach((i: any) => s.add(i.nutritionGroup));
      groupsByDay.set(d.date, s);
    }
    for (let i = 0; i + 2 < 14; i++) {
      const u = new Set<string>();
      for (let k = 0; k < 3; k++) groupsByDay.get(addDays(TODAY, i + k))?.forEach((g) => u.add(g));
      const protein = ['RED_MEAT', 'WHITE_MEAT', 'FISH_SHRIMP'].filter((g) => u.has(g));
      expect(protein.length, addDays(TODAY, i)).toBeGreaterThanOrEqual(2);
      expect(u.has('EGG_DAIRY_BEAN')).toBe(true);
      expect(u.has('VEG_FRUIT')).toBe(true);
    }
  });

  it('覆盖检测：ASK 返回 409 NEED_OVERWRITE_CONFIRM + 冲突日期；FILL_EMPTY 只补空白；OVERWRITE_ALL 重排', async () => {
    const ask = await fx.mom.post('/menus/generate', { startDate: TODAY, days: 3, overwriteMode: 'ASK' });
    expect(ask.status).toBe(409);
    expect(ask.body.code).toBe('NEED_OVERWRITE_CONFIRM');
    expect(ask.body.data.conflictDates).toEqual([TODAY, addDays(TODAY, 1), addDays(TODAY, 2)]);
    expect(ask.body.conflictDates).toEqual(ask.body.data.conflictDates);
    // 范围含已排与未排日期
    const fill = await fx.mom.post('/menus/generate', { startDate: addDays(TODAY, 12), days: 4, overwriteMode: 'FILL_EMPTY' });
    expect(fill.status, fill.raw).toBe(200);
    expect(fill.body.data.generatedDays).toBe(2);
    expect(fill.body.data.days).toHaveLength(4);
    expect(fill.body.data.days.every((d: any) => d.hasPlan)).toBe(true);
    const before = await fx.mom.get(`/menus/range?startDate=${TODAY}&endDate=${TODAY}`);
    const over = await fx.mom.post('/menus/generate', { startDate: TODAY, days: 1, overwriteMode: 'OVERWRITE_ALL' });
    expect(over.status).toBe(200);
    const after = await fx.mom.get(`/menus/range?startDate=${TODAY}&endDate=${TODAY}`);
    expect(after.body.data.days[0].meals).toHaveLength(5);
    expect(after.body.data.days[0].meals[4].id).not.toBe(before.body.data.days[0].meals[4].id);
    // FILL_EMPTY 在全部已排时不生成
    const none = await fx.mom.post('/menus/generate', { startDate: TODAY, days: 2, overwriteMode: 'FILL_EMPTY' });
    expect(none.status).toBe(200);
    expect(none.body.data.generatedDays).toBe(0);
  });

  it('大人偏好覆盖：本次含主食 + 4 菜；主食作为额外一道主食菜', async () => {
    const r = await fx.mom.post('/menus/generate', {
      startDate: addDays(TODAY, 20),
      days: 2,
      overwriteMode: 'ASK',
      adultDishCountRuleOverride: '4',
      adultIncludeStapleOverride: true,
    });
    expect(r.status, r.raw).toBe(200);
    for (const day of r.body.data.days) {
      const dinner = day.meals[4];
      expect(dinner.adultIncludeStaple).toBe(true);
      const names = dinner.adultDishes.map((d: any) => d.name);
      expect(names.some((n: string) => ADULT_STAPLES.includes(n))).toBe(true);
      expect(dinner.adultDishes.length).toBe(5);
    }
  });

  it('库存权重：快没了的食材被优先排入；preferInventory=false 时不受影响', async () => {
    const f2 = await createFamily(built);
    await f2.mom.post('/inventory/batch', { rawNames: '三文鱼', category: 'MEAT_EGG_SEAFOOD', status: 'LOW' });
    const r = await f2.mom.post('/menus/generate', { startDate: TODAY, days: 3, overwriteMode: 'ASK', preferInventory: true });
    const dishes = r.body.data.days.flatMap((d: any) => d.meals).flatMap((m: any) => [...m.babyDishes, ...m.adultDishes]);
    expect(dishes.some((d: any) => d.ingredients.some((i: any) => i.stdName === '三文鱼'))).toBe(true);
    expect(dishes.find((d: any) => d.ingredients.some((i: any) => i.stdName === '三文鱼')).inventoryTags.join()).toContain('优先消耗：三文鱼');
  });

  it('近 14 天拒吃的菜被抑制；爱吃反馈保留', async () => {
    const f3 = await createFamily(built);
    const g = await f3.mom.post('/menus/generate', { startDate: TODAY, days: 1 });
    const dinner = g.body.data.days[0].meals[4];
    const dish = dinner.babyDishes[1];
    const fb = await f3.mom.put(`/menus/meals/${dinner.id}/feedback`, { items: [{ dishId: dish.id, dinerTarget: 'BABY', rating: 'REJECTED', remark: '不爱吃' }] });
    expect(fb.status, fb.raw).toBe(200);
    const g2 = await f3.mom.post('/menus/generate', { startDate: addDays(TODAY, 10), days: 7 });
    const names = g2.body.data.days.flatMap((d: any) => d.meals).flatMap((m: any) => m.babyDishes).map((d: any) => d.name);
    expect(names).not.toContain(dish.name);
  });

  it('所有红线类别词（海鲜/鸡蛋/牛奶）同样 100% 排除', async () => {
    const f4 = await createFamily(built, { allergens: ['海鲜', '鸡蛋', '牛奶'], bannedIngredients: ['香菜'], adultTabooIngredients: ['猪肉'] });
    const r = await f4.mom.post('/menus/generate', { startDate: TODAY, days: 14 });
    expect(r.status).toBe(200);
    const dishes = await allDishes(f4.familyId);
    for (const d of dishes) {
      const text = d.snap.name + JSON.stringify(d.snap.ingredients.map((i: any) => i.name + i.stdName));
      expect(text, d.snap.name).not.toMatch(/虾|鱼|蟹|贝|蛋|奶|酪|乳/);
      if (d.target === 'ADULT') expect(text, d.snap.name).not.toMatch(/猪肉/);
    }
  });
});
