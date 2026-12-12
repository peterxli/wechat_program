import { describe, expect, it } from 'vitest';
import { createPrisma } from '../src/db';
import { addDays, diffDays } from '../src/lib/date';
import { createFamily, makeApp, TODAY } from './helpers/app';

const db = createPrisma(process.env.DATABASE_URL!);

const SCENARIOS: Array<{ name: string; body: Record<string, unknown>; forbid: RegExp; adultForbid?: RegExp; babyScopedForbid?: boolean }> = [
  { name: '无红线', body: {}, forbid: /^$/ },
  { name: '蛋/奶/海鲜过敏', body: { allergens: ['鸡蛋', '牛奶', '海鲜'] }, forbid: /蛋|奶|酪|乳|虾|鱼|蟹|贝/ },
  { name: '花生坚果+大豆+小麦过敏', body: { allergens: ['坚果', '大豆', '小麦'] }, forbid: /花生|核桃|杏仁|豆腐|豆浆|腐竹|面粉|面条|馒头|吐司|饺|包子|花卷|馄饨/ },
  { name: '拉黑四种常见蔬菜', body: { bannedIngredients: ['西兰花', '菠菜', '青菜', '胡萝卜'] }, forbid: /西兰花|菠菜|青菜|胡萝卜/, babyScopedForbid: true },
  { name: '五种不太爱吃（藏菜）', body: { hiddenIngredients: ['胡萝卜', '菠菜', '西兰花', '香菇', '洋葱'] }, forbid: /^$/ },
  { name: '大人忌口+酸辣+4菜+主食', body: { adultTabooIngredients: ['猪肉', '牛肉'], adultFlavorTags: ['SOUR_SPICY'], adultDishCountRule: '4', adultIncludeStaple: true }, forbid: /^$/, adultForbid: /猪肉|牛肉/ },
  { name: '1 菜 + 1 人', body: { adultDinerCount: 1, adultDishCountRule: '1' }, forbid: /^$/ },
];

describe('排餐引擎稳健性：多种红线组合 × 14 天', () => {
  it.each(SCENARIOS)('$name', async ({ body, forbid, adultForbid, babyScopedForbid }) => {
    const built = await makeApp();
    const fx = await createFamily(built, body);
    const r = await fx.mom.post('/menus/generate', { startDate: TODAY, days: 14 });
    expect(r.status, r.raw).toBe(200);
    expect(r.body.data.generatedDays).toBe(14);
    const hidden: string[] = (body.hiddenIngredients as string[]) ?? [];
    const rows = await db.mealPlanDish.findMany({ where: { familyId: BigInt(fx.familyId) }, include: { plan: true } });
    const byRecipe = new Map<number, string[]>();
    for (const row of rows) {
      const snap = row.dishSnapshotJson as any;
      const text = snap.name + snap.ingredients.map((i: any) => i.name + i.stdName).join('');
      // 宝宝绝对不吃只约束宝宝菜与一锅出菜；大人专属菜（ADULT_ONLY 且大人餐次）不受限（PRD A.1.1）
      const exempt = babyScopedForbid && row.dinerTarget === 'ADULT' && snap.targetAudience === 'ADULT_ONLY';
      if (forbid.source !== '^$' && !exempt) expect(text, snap.name).not.toMatch(forbid);
      if (adultForbid && row.dinerTarget === 'ADULT') expect(text, snap.name).not.toMatch(adultForbid);
      for (const h of hidden) {
        if (row.dinerTarget === 'BABY' && snap.ingredients.some((i: any) => i.stdName === h)) {
          expect(snap.supportsHiddenVeg, `${snap.name} 含不太爱吃「${h}」却不是藏菜形态`).toBe(true);
          expect(row.hiddenMatchedJson as string[], snap.name).toContain(h);
        }
      }
      if (row.recipeId !== null) {
        const arr = byRecipe.get(Number(row.recipeId)) ?? [];
        const d = row.plan.planDate.toISOString().slice(0, 10);
        if (!arr.includes(d)) arr.push(d);
        byRecipe.set(Number(row.recipeId), arr);
      }
    }
    // 每餐至少 1 道宝宝菜；晚餐有大人菜且一锅出
    for (const day of r.body.data.days) {
      expect(day.meals).toHaveLength(5);
      for (const m of day.meals) expect(m.babyDishes.length, `${day.planDate} ${m.mealType}`).toBeGreaterThan(0);
      const dn = day.meals[4];
      expect(dn.adultDishes.length).toBeGreaterThan(0);
      expect(dn.sharedIngredients.length, day.planDate).toBeGreaterThanOrEqual(1);
    }
    // 同一道菜 3 天内不重样（冷冻半成品：不连续）
    let violations = 0;
    for (const [id, dates] of byRecipe) {
      const frozen = (rows.find((x) => Number(x.recipeId) === id)!.dishSnapshotJson as any).isFrozenSemi;
      const sorted = [...dates].sort();
      for (let i = 1; i < sorted.length; i++) {
        const gap = diffDays(sorted[i]!, sorted[i - 1]!);
        if (frozen ? gap < 2 : gap < 3) violations++;
      }
    }
    expect(violations).toBe(0);
    void addDays;
  });

  it('宝宝月龄不足（4 个月，无任何月龄适配菜谱）→ 422 NO_SAFE_RECIPES，不写入空菜单', async () => {
    const built = await makeApp();
    const fx = await createFamily(built, { babyBirthDate: '2026-08-14', seasoningStage: 'NO_SALT' });
    expect(fx.detail.baby.ageMonths).toBe(4);
    const r = await fx.mom.post('/menus/generate', { startDate: TODAY, days: 3 });
    expect(r.status).toBe(422);
    expect(r.body.code).toBe('NO_SAFE_RECIPES');
    expect((await fx.mom.get(`/menus/range?startDate=${TODAY}&endDate=${TODAY}`)).body.data.days[0].hasPlan).toBe(false);
  });
});
