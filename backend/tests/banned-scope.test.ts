import { describe, expect, it } from 'vitest';
import { IngredientDictionary } from '../src/domain/ingredients';
import { buildRestrictions, evaluateSafety } from '../src/domain/safety';
import { createPrisma } from '../src/db';
import { addDays } from '../src/lib/date';
import { loadPlanContext } from '../src/domain/menu/context';
import { postValidateMeal, safePool } from '../src/domain/menu/planner';
import { createFamily, makeApp, TODAY } from './helpers/app';

const db = createPrisma(process.env.DATABASE_URL!);

const bitter = (targetAudience: 'BABY_ONLY' | 'ADULT_ONLY' | 'ONE_POT_BOTH' | undefined) => ({
  name: '凉拌苦瓜',
  ingredients: [{ name: '苦瓜', stdName: '苦瓜' }],
  supportsHiddenVeg: false,
  minAgeMonths: 0,
  targetAudience,
});

describe('M1 单元：宝宝绝对不吃只约束宝宝菜与一锅出菜，不约束大人专属菜', () => {
  it('evaluateSafety：苦瓜绝对不吃 → 大人专属菜放行，宝宝菜/一锅出/未知受众 100% 拦截；过敏原仍全餐次拦截', async () => {
    const dict = await IngredientDictionary.fromDb(db);
    const mk = (over: Partial<{ allergens: string[]; banned: string[]; adultTaboo: string[] }>) =>
      buildRestrictions(dict, { allergens: [], banned: ['苦瓜'], hidden: [], adultTaboo: [], ageMonths: 20, ...over });
    const r = mk({});
    // 大人专属菜 + 大人餐次：放行
    expect(evaluateSafety(bitter('ADULT_ONLY'), r, 'ADULT')).toMatchObject({ ok: true, redlines: [] });
    // 宝宝菜 / 一锅出菜 / 宝宝餐次：拦截
    expect(evaluateSafety(bitter('BABY_ONLY'), r, 'BABY').redlines).toEqual(['绝对不吃:苦瓜']);
    expect(evaluateSafety(bitter('BABY_ONLY'), r, 'ADULT').redlines).toEqual(['绝对不吃:苦瓜']);
    expect(evaluateSafety(bitter('ONE_POT_BOTH'), r, 'ADULT').redlines).toEqual(['绝对不吃:苦瓜']);
    expect(evaluateSafety(bitter('ONE_POT_BOTH'), r, 'BABY').redlines).toEqual(['绝对不吃:苦瓜']);
    expect(evaluateSafety(bitter('ADULT_ONLY'), r, 'BABY').redlines).toEqual(['绝对不吃:苦瓜']);
    // 未知受众按保守口径拦截
    expect(evaluateSafety(bitter(undefined), r, 'ADULT').ok).toBe(false);
    // 过敏原：大人专属菜同样拦截（防同桌交叉污染）
    const allergic = mk({ banned: [], allergens: ['苦瓜'] });
    expect(evaluateSafety(bitter('ADULT_ONLY'), allergic, 'ADULT').redlines).toEqual(['过敏原:苦瓜']);
    // 大人忌口：仍只对大人餐生效
    const taboo = mk({ banned: [], adultTaboo: ['苦瓜'] });
    expect(evaluateSafety(bitter('ADULT_ONLY'), taboo, 'ADULT').redlines).toEqual(['大人忌口:苦瓜']);
    expect(evaluateSafety(bitter('BABY_ONLY'), taboo, 'BABY').ok).toBe(true);
  });
});

describe('M1 集成：add-recipe / swap-candidates / 排餐 / D6 冲突扫描 对宝宝绝对不吃的范围一致', () => {
  const D = addDays(TODAY, 3);
  const mkRecipe = (name: string, targetAudience: string, mealTypes: string[]) => ({
    name,
    targetAudience,
    mealTypes,
    ingredients: [{ name: '苦瓜', amount: '1 根' }, { name: '鸡蛋' }],
    steps: '苦瓜切片焯水后与鸡蛋一起处理即可',
    babyPrepNotes: targetAudience === 'ADULT_ONLY' ? '' : '苦瓜焯水切碎',
  });

  it('宝宝绝对不吃「苦瓜」：大人专属「凉拌苦瓜」可加入大人晚餐；宝宝菜与一锅出菜仍 422 RECIPE_REDLINE', async () => {
    const built = await makeApp();
    const fx = await createFamily(built, { bannedIngredients: ['苦瓜'] });
    const adultRecipe = await fx.mom.post('/recipes', mkRecipe('凉拌苦瓜', 'ADULT_ONLY', ['DINNER']));
    expect(adultRecipe.status, adultRecipe.raw).toBe(201);
    const babyRecipe = await fx.mom.post('/recipes', mkRecipe('苦瓜蛋泥', 'BABY_ONLY', ['LUNCH']));
    const onePot = await fx.mom.post('/recipes', mkRecipe('苦瓜蛋羹', 'ONE_POT_BOTH', ['DINNER']));
    expect(babyRecipe.status, babyRecipe.raw).toBe(201);
    expect(onePot.status, onePot.raw).toBe(201);

    const okAdult = await fx.mom.post('/menus/add-recipe', { recipeId: adultRecipe.body.data.id, planDate: D, mealType: 'DINNER', dinerTarget: 'ADULT' });
    expect(okAdult.status, okAdult.raw).toBe(200);
    expect(okAdult.body.data.adultDishes.map((d: any) => d.name)).toContain('凉拌苦瓜');

    const badBaby = await fx.mom.post('/menus/add-recipe', { recipeId: babyRecipe.body.data.id, planDate: D, mealType: 'LUNCH', dinerTarget: 'BABY' });
    expect(badBaby.status).toBe(422);
    expect(badBaby.body.code).toBe('RECIPE_REDLINE');
    for (const target of ['BABY', 'ADULT']) {
      const bad = await fx.mom.post('/menus/add-recipe', { recipeId: onePot.body.data.id, planDate: D, mealType: 'DINNER', dinerTarget: target });
      expect(bad.status, `${target} ${bad.raw}`).toBe(422);
      expect(bad.body.code).toBe('RECIPE_REDLINE');
    }
  });

  it('排餐引擎 L1/L3：14 天排餐中宝宝菜与一锅出菜 0 苦瓜；大人专属苦瓜菜留在大人候选池且不被 L3 剔除', async () => {
    const built = await makeApp();
    const fx = await createFamily(built, { bannedIngredients: ['苦瓜'] });
    // 让大人专属苦瓜菜具备显著优势：自家菜谱 +20 分、只此一道苦瓜菜
    const adultRecipe = await fx.mom.post('/recipes', { ...mkRecipe('凉拌苦瓜', 'ADULT_ONLY', ['DINNER']), ingredients: [{ name: '苦瓜' }, { name: '蒜' }], makerStyles: ['AUNTIE_DINNER'], flavorTags: ['SOUR_SPICY'] });
    expect(adultRecipe.status, adultRecipe.raw).toBe(201);
    await fx.mom.post('/recipes', mkRecipe('苦瓜蛋泥', 'BABY_ONLY', ['LUNCH', 'DINNER']));
    await fx.mom.post('/recipes', mkRecipe('苦瓜蛋羹', 'ONE_POT_BOTH', ['LUNCH', 'DINNER']));
    const g = await fx.mom.post('/menus/generate', { startDate: TODAY, days: 14, overwriteMode: 'ASK' });
    expect(g.status, g.raw).toBe(200);
    const meals = g.body.data.days.flatMap((d: any) => d.meals);
    for (const m of meals) {
      for (const d of m.babyDishes) expect(JSON.stringify(d.ingredients) + d.name, `${m.planDate} 宝宝 ${d.name}`).not.toMatch(/苦瓜/);
      for (const d of m.adultDishes) {
        if (d.name === '凉拌苦瓜') continue;
        expect(JSON.stringify(d.ingredients) + d.name, `${m.planDate} 大人 ${d.name}`).not.toMatch(/苦瓜/);
      }
    }
    // L1 候选池：大人晚餐池保留大人专属苦瓜菜，宝宝池/一锅出菜被剔除
    const ctx = await loadPlanContext(built.deps, BigInt(fx.familyId), TODAY);
    const adultPool = safePool(ctx, 'DINNER', 'ADULT', TODAY).map((r) => r.name);
    expect(adultPool).toContain('凉拌苦瓜');
    expect(adultPool).not.toContain('苦瓜蛋羹');
    expect(safePool(ctx, 'DINNER', 'BABY', TODAY).map((r) => r.name)).not.toContain('苦瓜蛋泥');
    expect(safePool(ctx, 'LUNCH', 'BABY', TODAY).map((r) => r.name)).not.toContain('苦瓜蛋羹');
    // L3 后置校验：大人专属苦瓜菜不被剔除，宝宝侧同名/一锅出苦瓜菜被剔除
    const model = (n: string) => [...ctx.recipeById.values()].find((r) => r.name === n)!;
    const meal = { date: TODAY, mealType: 'DINNER' as const, makerLabel: '阿姨制作', adultIncludeStaple: false, sharedIngredients: [], baby: [], adult: [{ recipe: model('凉拌苦瓜'), target: 'ADULT' as const, hiddenMatched: [] }] };
    expect(postValidateMeal(ctx, meal).removed).toEqual([]);
    expect(postValidateMeal(ctx, { ...meal, adult: [{ recipe: model('苦瓜蛋羹'), target: 'ADULT' as const, hiddenMatched: [] }] }).removed.map((r) => r.reasons)).toEqual([['绝对不吃:苦瓜']]);
    // 晚餐仍一锅出
    for (const m of meals.filter((x: any) => x.mealType === 'DINNER')) expect(m.sharedIngredients.length, m.planDate).toBeGreaterThanOrEqual(1);
  });

  it('swap-candidates / swap：大人晚餐换菜可候选并换入大人专属苦瓜菜；宝宝菜位换入苦瓜菜 422', async () => {
    const built = await makeApp();
    const fx = await createFamily(built, { bannedIngredients: ['苦瓜'] });
    const adultRecipe = await fx.mom.post('/recipes', { ...mkRecipe('凉拌苦瓜', 'ADULT_ONLY', ['DINNER']), ingredients: [{ name: '苦瓜' }, { name: '蒜' }] });
    const babyRecipe = await fx.mom.post('/recipes', mkRecipe('苦瓜蛋泥', 'BABY_ONLY', ['DINNER']));
    await fx.mom.post('/menus/generate', { startDate: TODAY, days: 7, overwriteMode: 'ASK' });
    const day = (await fx.mom.get(`/menus/range?startDate=${D}&endDate=${D}`)).body.data.days[0];
    const dinner = day.meals.find((m: any) => m.mealType === 'DINNER');
    const adultDish = dinner.adultDishes[dinner.adultDishes.length - 1];
    const cands = (await fx.mom.get(`/menus/dishes/${adultDish.id}/swap-candidates`)).body.data;
    expect(cands.some((c: any) => /苦瓜/.test(JSON.stringify(c.recipe.ingredients)) && c.recipe.targetAudience !== 'ADULT_ONLY')).toBe(false);
    const swapOk = await fx.mom.post(`/menus/dishes/${adultDish.id}/swap`, { newRecipeId: adultRecipe.body.data.id, expectedVersion: dinner.version });
    expect(swapOk.status, swapOk.raw).toBe(200);
    expect(swapOk.body.data.adultDishes.map((d: any) => d.name)).toContain('凉拌苦瓜');
    const babyDish = swapOk.body.data.babyDishes[0];
    const swapBad = await fx.mom.post(`/menus/dishes/${babyDish.id}/swap`, { newRecipeId: babyRecipe.body.data.id, expectedVersion: swapOk.body.data.version });
    expect(swapBad.status).toBe(422);
    expect(swapBad.body.code).toBe('RECIPE_REDLINE');
  });

  it('D6 冲突扫描：新增宝宝绝对不吃「苦瓜」后，已排入的大人专属苦瓜菜不算冲突；宝宝菜与一锅出菜算冲突并可一键替换', async () => {
    const built = await makeApp();
    const fx = await createFamily(built);
    const adultRecipe = await fx.mom.post('/recipes', { ...mkRecipe('凉拌苦瓜', 'ADULT_ONLY', ['DINNER']), ingredients: [{ name: '苦瓜' }, { name: '蒜' }] });
    const babyRecipe = await fx.mom.post('/recipes', mkRecipe('苦瓜蛋泥', 'BABY_ONLY', ['LUNCH']));
    const onePot = await fx.mom.post('/recipes', mkRecipe('苦瓜蛋羹', 'ONE_POT_BOTH', ['DINNER']));
    const add = (recipeId: number, mealType: string, dinerTarget: string) => fx.mom.post('/menus/add-recipe', { recipeId, planDate: D, mealType, dinerTarget });
    const D2 = addDays(TODAY, 4); // 仅含大人专属苦瓜菜的另一天：不应被一键替换触碰
    expect((await fx.mom.post('/menus/add-recipe', { recipeId: adultRecipe.body.data.id, planDate: D2, mealType: 'DINNER', dinerTarget: 'ADULT' })).status).toBe(200);
    expect((await add(babyRecipe.body.data.id, 'LUNCH', 'BABY')).status).toBe(200);
    expect((await add(onePot.body.data.id, 'DINNER', 'BABY')).status).toBe(200);
    expect((await add(onePot.body.data.id, 'DINNER', 'ADULT')).status).toBe(200);

    const put = await fx.mom.put('/families/current/baby', { nickname: '小满', birthDate: '2025-05-10', seasoningStage: 'LIGHT_SALT', allergens: [], bannedIngredients: ['苦瓜'], hiddenIngredients: [] });
    expect(put.status, put.raw).toBe(200);
    const conf = put.body.data.conflictingDishes.map((c: any) => `${c.dinerTarget}:${c.dishName}`).sort();
    expect(conf).toEqual(['ADULT:苦瓜蛋羹', 'BABY:苦瓜蛋泥', 'BABY:苦瓜蛋羹']);
    expect(conf.some((c: string) => c.includes('凉拌苦瓜'))).toBe(false);
    const day = (await fx.mom.get(`/menus/range?startDate=${D}&endDate=${D2}`)).body.data;
    expect(day.conflictCount).toBe(3);
    const adultFlag = day.days.flatMap((x: any) => x.meals).flatMap((m: any) => m.adultDishes).find((d: any) => d.name === '凉拌苦瓜');
    expect(adultFlag.conflictReasons).toEqual([]);

    // 一键替换：只替换冲突菜；大人专属苦瓜菜保留
    const fix = await fx.mom.post('/families/current/baby/resolve-conflicts', {});
    expect(fix.status, fix.raw).toBe(200);
    expect(fix.body.data.replacedDetails.map((x: any) => x.oldDishName)).not.toContain('凉拌苦瓜');
    const after = (await fx.mom.get(`/menus/range?startDate=${D}&endDate=${D2}`)).body.data;
    expect(after.conflictCount).toBe(0);
    expect(after.days.flatMap((x: any) => x.meals).flatMap((m: any) => m.adultDishes).map((d: any) => d.name)).toContain('凉拌苦瓜');
  });

  it('大人专属苦瓜菜若同时命中宝宝过敏原仍被拦截（过敏原全餐次）', async () => {
    const built = await makeApp();
    const fx = await createFamily(built, { allergens: ['苦瓜'] });
    const adultRecipe = await fx.mom.post('/recipes', { ...mkRecipe('凉拌苦瓜', 'ADULT_ONLY', ['DINNER']), ingredients: [{ name: '苦瓜' }, { name: '蒜' }] });
    const r = await fx.mom.post('/menus/add-recipe', { recipeId: adultRecipe.body.data.id, planDate: D, mealType: 'DINNER', dinerTarget: 'ADULT' });
    expect(r.status).toBe(422);
    expect(r.body.code).toBe('RECIPE_REDLINE');
  });
});
