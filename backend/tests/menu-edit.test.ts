import { beforeAll, describe, expect, it } from 'vitest';
import { addDays } from '../src/lib/date';
import { client, createFamily, makeApp, TODAY, type Client, type FamilyFixture } from './helpers/app';
import type { BuiltApp } from '../src/app';

const TOMORROW = addDays(TODAY, 1); // 周二
const WED = addDays(TODAY, 2);

async function recipeIds(c: Client, names: string[]): Promise<Record<string, number>> {
  const out: Record<string, number> = {};
  for (const n of names) {
    const r = await c.get(`/recipes?scope=CURATED&keyword=${encodeURIComponent(n)}&pageSize=50`);
    const hit = r.body.data.items.find((x: any) => x.name === n);
    if (!hit) throw new Error(`curated recipe not found: ${n}`);
    out[n] = hit.id;
  }
  return out;
}

const ADULT_STAPLES = ['白米饭', '杂粮饭', '糙米饭', '红薯饭', '蛋炒饭', '清汤面', '玉米饭'];

describe('单菜换一换 / 换整餐 / 乐观锁', () => {
  let built: BuiltApp;
  let fx: FamilyFixture;
  let meals: any[];

  beforeAll(async () => {
    built = await makeApp();
    fx = await createFamily(built, { allergens: ['芒果'], bannedIngredients: ['苦瓜'] });
    const g = await fx.mom.post('/menus/generate', { startDate: TODAY, days: 7 });
    meals = g.body.data.days.flatMap((d: any) => d.meals);
  });

  it('swap-candidates：<150ms 返回 3 道安全、不重样、同类型候选，晚餐优先保留一锅出', async () => {
    const dinner = meals.find((m) => m.mealType === 'DINNER' && m.planDate === WED);
    const dish = dinner.babyDishes[1];
    const t0 = performance.now();
    const raw = await built.app.inject({ method: 'GET', url: `/api/v1/menus/dishes/${dish.id}/swap-candidates`, headers: { 'x-dev-openid': fx.mom.openid } });
    const ms = performance.now() - t0;
    expect(raw.statusCode).toBe(200);
    expect(ms).toBeLessThan(150);
    const r = await fx.mom.get(`/menus/dishes/${dish.id}/swap-candidates`);
    const list = r.body.data;
    expect(list).toHaveLength(3);
    const sameDayNames = new Set(meals.filter((m) => m.planDate === WED).flatMap((m) => [...m.babyDishes, ...m.adultDishes]).map((d: any) => d.name));
    for (const c of list) {
      expect(c.recipe.id).not.toBe(dish.recipeId);
      expect(sameDayNames.has(c.recipe.name)).toBe(false);
      expect(JSON.stringify(c.recipe.ingredients)).not.toMatch(/芒果|苦瓜/);
      expect(c.recipe.mealTypes).toContain('DINNER');
      expect(c.reasonTags.length).toBeGreaterThan(0);
      expect(typeof c.preservesOnePot).toBe('boolean');
    }
    // 若当前一锅出依赖该菜，候选首位应能保留一锅出（至少有一个 preservesOnePot=true）
    expect(list.some((c: any) => c.preservesOnePot)).toBe(true);
  });

  it('swap：确认替换并 version+1，菜单/买菜/转发文案三端联动；旧 version → 409 CONFLICT_REFRESHED + latestData', async () => {
    const lunch = meals.find((m) => m.mealType === 'LUNCH' && m.planDate === WED);
    const dish = lunch.babyDishes[1];
    const cands = (await fx.mom.get(`/menus/dishes/${dish.id}/swap-candidates`)).body.data;
    const pick = cands[0].recipe;
    const ok = await fx.mom.post(`/menus/dishes/${dish.id}/swap`, { newRecipeId: pick.id, expectedVersion: lunch.version });
    expect(ok.status, ok.raw).toBe(200);
    expect(ok.body.data.version).toBe(lunch.version + 1);
    expect(ok.body.data.planSource).toBe('MANUAL');
    expect(ok.body.data.babyDishes.map((d: any) => d.name)).toContain(pick.name);
    expect(ok.body.data.babyDishes.map((d: any) => d.name)).not.toContain(dish.name);
    // 联动：转发文案已含新菜
    const share = await fx.mom.get(`/menus/meals/${lunch.id}/share-text`);
    expect(share.body.data.text).toContain(pick.name);
    expect(share.body.data.text).not.toContain(dish.name);
    // 联动：买菜清单已含新菜食材来源
    const gro = await fx.mom.get(`/groceries?startDate=${WED}&endDate=${WED}`);
    const sources = [...gro.body.data.toBuyGroups.flatMap((g: any) => g.items), ...gro.body.data.inStockItems].flatMap((i: any) => i.sources).join('|');
    expect(sources).toContain(pick.name);
    // 并发：夫妻另一方拿着旧版本再改 → 409 并附带最新数据
    const stale = await fx.dad.post(`/menus/dishes/${ok.body.data.babyDishes[0].id}/swap`, { newRecipeId: pick.id, expectedVersion: lunch.version });
    expect(stale.status).toBe(409);
    expect(stale.body.code).toBe('CONFLICT_REFRESHED');
    expect(stale.body.data.latestData.version).toBe(lunch.version + 1);
    expect(stale.body.latestData.id).toBe(lunch.id);
    expect(stale.body.data.latestData.babyDishes.map((d: any) => d.name)).toContain(pick.name);
  });

  it('swap 拒绝命中红线的菜谱 / 不适用的菜谱 / 不存在的菜谱', async () => {
    const mango = await fx.mom.post('/recipes', { name: '芒果测试菜', targetAudience: 'BABY_ONLY', mealTypes: ['AM_SNACK'], ingredients: [{ name: '芒果' }], steps: '芒果切丁直接食用即可' });
    const snack = meals.find((m) => m.mealType === 'AM_SNACK' && m.planDate === addDays(TODAY, 3));
    const r = await fx.mom.post(`/menus/dishes/${snack.babyDishes[0].id}/swap`, { newRecipeId: mango.body.data.id, expectedVersion: snack.version });
    expect(r.status).toBe(422);
    expect(r.body.code).toBe('RECIPE_REDLINE');
    const nf = await fx.mom.post(`/menus/dishes/${snack.babyDishes[0].id}/swap`, { newRecipeId: 99999999, expectedVersion: snack.version });
    expect(nf.status).toBe(404);
    const adultOnly = (await recipeIds(fx.mom, ['红烧排骨']))['红烧排骨']!;
    const bad = await fx.mom.post(`/menus/dishes/${snack.babyDishes[0].id}/swap`, { newRecipeId: adultOnly, expectedVersion: snack.version });
    expect(bad.status).toBe(400);
    expect(bad.body.code).toBe('RECIPE_NOT_APPLICABLE');
  });

  it('swap-whole：整餐重排、version+1、红线仍 0 命中；旧 version 409', async () => {
    const d = meals.find((m) => m.mealType === 'DINNER' && m.planDate === addDays(TODAY, 4));
    const r = await fx.mom.post(`/menus/meals/${d.id}/swap-whole`, { expectedVersion: d.version });
    expect(r.status, r.raw).toBe(200);
    expect(r.body.data.version).toBe(d.version + 1);
    const before = new Set(d.babyDishes.map((x: any) => x.name));
    const after = r.body.data.babyDishes.map((x: any) => x.name);
    expect(after.some((n: string) => !before.has(n))).toBe(true);
    expect(r.body.data.sharedIngredients.length).toBeGreaterThanOrEqual(1);
    const stale = await fx.mom.post(`/menus/meals/${d.id}/swap-whole`, { expectedVersion: d.version });
    expect(stale.status).toBe(409);
    expect(stale.body.data.latestData.id).toBe(d.id);
  });
});

describe('完整版转发文案（PRD 附录 A.5）', () => {
  it('晚餐发阿姨：与 A.5 基准样例逐字一致（含冷冻半成品、不用做主食、食材复用、提前解冻、顺路采购）', async () => {
    const built = await makeApp();
    const fx = await createFamily(built);
    const ids = await recipeIds(fx.mom, ['奶香黑芝麻馒头', '清蒸排骨', '时蔬鸡蛋饼', '黄瓜鸡蛋汤', '排骨南瓜土豆炖豆角', '蒜蓉西兰花炒虾仁']);
    // 库存：菠菜快没了、黄瓜用完了，其余蔬菜充足
    await fx.mom.post('/inventory/batch', { rawNames: '西兰花，胡萝卜，南瓜，土豆，豆角', category: 'FRESH_VEG', status: 'PLENTY' });
    await fx.mom.post('/inventory/batch', { rawNames: '菠菜', category: 'FRESH_VEG', status: 'LOW' });
    await fx.mom.post('/inventory/batch', { rawNames: '黄瓜', category: 'FRESH_VEG', status: 'OUT' });
    const adopt = await fx.mom.post('/menus/fridge-clear/adopt', {
      planDate: TOMORROW,
      mealType: 'DINNER',
      babyRecipeIds: [ids['奶香黑芝麻馒头'], ids['清蒸排骨'], ids['时蔬鸡蛋饼'], ids['黄瓜鸡蛋汤']],
      adultRecipeIds: [ids['排骨南瓜土豆炖豆角'], ids['蒜蓉西兰花炒虾仁']],
      adultIncludeStaple: false,
    });
    expect(adopt.status, adopt.raw).toBe(200);
    expect(adopt.body.data.adoptedMeals[0].sharedIngredients).toEqual(['排骨', '西兰花']);
    expect(adopt.body.data.adoptedMeals[0].planSource).toBe('FRIDGE_CLEAR');
    const share = await fx.mom.get(`/menus/meals/${adopt.body.data.adoptedMeals[0].id}/share-text`);
    expect(share.status).toBe(200);
    expect(share.body.data.recipientLabel).toBe('阿姨');
    expect(share.body.data.mealType).toBe('晚餐');
    const expected = [
      '阿姨，明天（周二）晚餐菜单来啦：',
      '',
      '【宝宝饭】',
      '1. 奶香黑芝麻馒头（常备冷冻半成品）',
      '- 食材：奶香黑芝麻馒头 1 个',
      '- 做法与宝宝细节：从冷冻室取出直接上锅蒸热至松软即可',
      '2. 清蒸排骨',
      '- 食材：排骨、姜片、少许宝宝酱油',
      '- 做法与宝宝细节：排骨冷水焯水去沫后，加姜片和极少许盐/宝宝酱油，上锅蒸至软烂脱骨',
      '3. 时蔬鸡蛋饼',
      '- 食材：鸡蛋、菠菜、西兰花、胡萝卜、脱皮玉米粒、少许面粉',
      '- 做法与宝宝细节：菠菜+西兰花焯水切碎，胡萝卜擦丝焯水，再放点脱皮玉米粒，与蛋液、少许面粉拌匀小火煎熟切小块',
      '4. 黄瓜鸡蛋汤',
      '- 食材：黄瓜、鸡蛋、少许盐',
      '- 做法与宝宝细节：黄瓜去皮切薄片煮软，淋入蛋液勾薄蛋花，出锅微调少许盐',
      '',
      '【大人饭】不用做主食',
      '1. 排骨南瓜土豆炖豆角',
      '- 食材：排骨、南瓜、土豆、豆角、葱姜蒜',
      '- 做法：排骨焯水后与豆角炒香焖炖，再下土豆、南瓜炖至软糯收汁',
      '2. 蒜蓉西兰花炒虾仁',
      '- 食材：西兰花、虾仁、蒜末',
      '- 做法：西兰花焯水，蒜蓉爆香后滑炒虾仁与西兰花调味出锅',
      '',
      '【实用小贴士】',
      '- 食材复用：排骨、西兰花宝宝饭和大人饭共用，可以一起焯水切配更省事',
      '- 提前解冻：奶香黑芝麻馒头与虾仁记得下午提前从冷冻层拿出解冻',
      '- 顺路采购：家里菠菜快没了、黄瓜已用完，明天顺路买一把菠菜和一根黄瓜',
    ].join('\n');
    expect(share.body.data.text).toBe(expected);

    // 称呼覆盖 + 大人含主食时不再声明不用做主食；其余菜品库存充足时省略顺路采购
    const custom = await fx.mom.get(`/menus/meals/${adopt.body.data.adoptedMeals[0].id}/share-text?recipientLabel=${encodeURIComponent('王阿姨')}`);
    expect(custom.body.data.text.startsWith('王阿姨，明天（周二）晚餐菜单来啦：')).toBe(true);
    // 对照库存「未入库」也会提示顺路采购
    await fx.mom.post('/inventory/batch', { rawNames: '菠菜，黄瓜', category: 'FRESH_VEG', status: 'PLENTY' });
    const full = await fx.mom.get(`/menus/meals/${adopt.body.data.adoptedMeals[0].id}/share-text`);
    expect(full.body.data.text).not.toContain('顺路采购');
    const inv = await fx.mom.get('/inventory?keyword=西兰花');
    await fx.mom.del(`/inventory/${inv.body.data[0].id}`);
    const missing = await fx.mom.get(`/menus/meals/${adopt.body.data.adoptedMeals[0].id}/share-text`);
    expect(missing.body.data.text).toContain('- 顺路采购：家里西兰花还没有库存，明天顺路买一颗西兰花');
  });

  it('非晚餐餐次（午餐发奶奶）：无大人饭区；含主食的大人饭不写「不用做主食」', async () => {
    const built = await makeApp();
    const fx = await createFamily(built, { adultIncludeStaple: true });
    const g = await fx.mom.post('/menus/generate', { startDate: TODAY, days: 1 });
    const meals = g.body.data.days[0].meals;
    const lunch = (await fx.mom.get(`/menus/meals/${meals[2].id}/share-text`)).body.data;
    expect(lunch.recipientLabel).toBe('奶奶');
    expect(lunch.text.startsWith('奶奶，今天（周一）午餐菜单来啦：')).toBe(true);
    expect(lunch.text).not.toContain('【大人饭】');
    const dinner = (await fx.mom.get(`/menus/meals/${meals[4].id}/share-text`)).body.data;
    expect(dinner.text).toContain('【大人饭】\n');
    expect(dinner.text).not.toContain('不用做主食');
    expect(dinner.text).toMatch(new RegExp(ADULT_STAPLES.join('|')));
  });
});

describe('大白话调餐 Diff 预览 → 确认应用', () => {
  let built: BuiltApp;
  let fx: FamilyFixture;
  let ids: Record<string, number>;

  beforeAll(async () => {
    built = await makeApp();
    fx = await createFamily(built, { adultIncludeStaple: true });
    ids = await recipeIds(fx.mom, ['清蒸鳕鱼', '软米饭', '番茄炒蛋', '清蒸排骨', '蒜蓉西兰花炒虾仁', '排骨南瓜土豆炖豆角', '虾仁蒸蛋', '白米饭', '酸辣土豆丝', '红烧排骨']);
    // 周二午餐：宝宝鱼；周二晚餐：含主食的大人饭 + 宝宝虾；周三晚餐
    await fx.mom.post('/menus/fridge-clear/adopt', { planDate: TOMORROW, mealType: 'LUNCH', babyRecipeIds: [ids['软米饭'], ids['清蒸鳕鱼'], ids['番茄炒蛋']] });
    await fx.mom.post('/menus/fridge-clear/adopt', { planDate: TOMORROW, mealType: 'DINNER', babyRecipeIds: [ids['软米饭'], ids['虾仁蒸蛋']], adultRecipeIds: [ids['蒜蓉西兰花炒虾仁'], ids['白米饭']], adultIncludeStaple: true });
    await fx.mom.post('/menus/fridge-clear/adopt', { planDate: WED, mealType: 'DINNER', babyRecipeIds: [ids['软米饭'], ids['清蒸排骨']], adultRecipeIds: [ids['排骨南瓜土豆炖豆角'], ids['白米饭']], adultIncludeStaple: true });
  });

  it('「周三晚饭大人加一道清炒时蔬，不要主食」→ 预览不落库；确认后三端联动（菜单/买菜/转发文案）', async () => {
    const before = (await fx.mom.get(`/menus/range?startDate=${WED}&endDate=${WED}`)).body.data.days[0].meals.find((m: any) => m.mealType === 'DINNER');
    const prev = await fx.mom.post('/menus/nl-adjust/preview', { instruction: '周三晚饭大人加一道清炒时蔬，不要主食' });
    expect(prev.status, prev.raw).toBe(200);
    expect(prev.body.data.fallbackUsed).toBe(true);
    expect(prev.body.data.diffs).toHaveLength(1);
    const diff = prev.body.data.diffs[0];
    expect(diff.planDate).toBe(WED);
    expect(diff.mealType).toBe('DINNER');
    expect(diff.beforeSummary).toContain('白米饭');
    expect(diff.afterSummary).toContain('清炒时蔬');
    expect(diff.afterSummary).toContain('（不用做主食）');
    expect(diff.afterSummary).not.toContain('白米饭');
    expect(diff.afterMeal.adultIncludeStaple).toBe(false);
    expect(diff.afterMeal.adultDishes.map((d: any) => d.name)).toContain('清炒时蔬');
    expect(diff.addedGroceries).toContain('青菜');
    expect(diff.addedGroceries).not.toContain('大米');
    expect(prev.body.data.parsedIntentSummary).toContain('清炒时蔬');
    // 预览不落库
    const same = (await fx.mom.get(`/menus/range?startDate=${WED}&endDate=${WED}`)).body.data.days[0].meals.find((m: any) => m.mealType === 'DINNER');
    expect(same).toEqual(before);

    const applied = await fx.mom.post('/menus/nl-adjust/apply', { previewToken: prev.body.data.previewToken });
    expect(applied.status, applied.raw).toBe(200);
    expect(applied.body.data).toHaveLength(1);
    const meal = applied.body.data[0];
    expect(meal.adultDishes.map((d: any) => d.name)).toContain('清炒时蔬');
    expect(meal.adultDishes.map((d: any) => d.name)).not.toContain('白米饭');
    expect(meal.adultIncludeStaple).toBe(false);
    expect(meal.version).toBe(before.version + 1);
    expect(meal.planSource).toBe('MANUAL');
    // 买菜清单与转发文案同步
    const gro = await fx.mom.get(`/groceries?startDate=${WED}&endDate=${WED}`);
    const names = [...gro.body.data.toBuyGroups.flatMap((g: any) => g.items), ...gro.body.data.inStockItems].map((i: any) => i.stdName);
    expect(names).toContain('青菜');
    const share = await fx.mom.get(`/menus/meals/${meal.id}/share-text`);
    expect(share.body.data.text).toContain('清炒时蔬');
    expect(share.body.data.text).toContain('【大人饭】不用做主食');
    // 同一个 token 再次应用 → 版本已变，409
    const again = await fx.mom.post('/menus/nl-adjust/apply', { previewToken: prev.body.data.previewToken });
    expect(again.status).toBe(409);
    expect(again.body.code).toBe('CONFLICT_REFRESHED');
  });

  it('「明晚大人想吃酸辣口味，把宝宝午饭的鱼换成牛肉」→ 午餐鱼换牛肉 + 晚餐大人换酸辣菜（保持一锅出）', async () => {
    const prev = await fx.mom.post('/menus/nl-adjust/preview', { instruction: '明晚大人想吃酸辣口味，把宝宝午饭的鱼换成牛肉' });
    expect(prev.status, prev.raw).toBe(200);
    const byMeal = Object.fromEntries(prev.body.data.diffs.map((d: any) => [d.mealType, d]));
    expect(Object.keys(byMeal).sort()).toEqual(['DINNER', 'LUNCH']);
    const lunch = byMeal.LUNCH;
    expect(lunch.planDate).toBe(TOMORROW);
    expect(lunch.beforeSummary).toContain('清蒸鳕鱼');
    expect(lunch.afterMeal.babyDishes.some((d: any) => d.ingredients.some((i: any) => i.stdName.includes('牛肉')))).toBe(true);
    expect(lunch.afterMeal.babyDishes.some((d: any) => d.ingredients.some((i: any) => i.stdName === '鳕鱼'))).toBe(false);
    expect(lunch.addedGroceries.some((g: string) => g.includes('牛肉'))).toBe(true);
    expect(lunch.removedGroceries).toContain('鳕鱼');
    const dinner = byMeal.DINNER;
    const adultAfter = dinner.afterMeal.adultDishes.filter((d: any) => d.name !== '白米饭');
    const flavors: string[] = [];
    for (const d of adultAfter) {
      const detail = (await fx.mom.get(`/recipes/${d.recipeId}`)).body.data;
      flavors.push(...detail.flavorTags);
    }
    expect(flavors).toContain('SOUR_SPICY');
    expect(dinner.afterMeal.sharedIngredients.length).toBeGreaterThanOrEqual(1);
    const applied = await fx.mom.post('/menus/nl-adjust/apply', { previewToken: prev.body.data.previewToken });
    expect(applied.status, applied.raw).toBe(200);
    expect(applied.body.data).toHaveLength(2);
    const range = (await fx.mom.get(`/menus/range?startDate=${TOMORROW}&endDate=${TOMORROW}`)).body.data.days[0];
    expect(range.meals.find((m: any) => m.mealType === 'LUNCH').babyDishes.some((d: any) => d.ingredients.some((i: any) => i.stdName.includes('牛肉')))).toBe(true);
  });

  it('「别吃虾换成牛肉，大人不用做主食」→ 晚餐宝宝虾换牛肉，主食移除', async () => {
    const f2 = await createFamily(built, { adultIncludeStaple: true });
    await f2.mom.post('/menus/fridge-clear/adopt', { planDate: WED, mealType: 'DINNER', babyRecipeIds: [ids['软米饭'], ids['虾仁蒸蛋']], adultRecipeIds: [ids['蒜蓉西兰花炒虾仁'], ids['白米饭']], adultIncludeStaple: true });
    const prev = await f2.mom.post('/menus/nl-adjust/preview', { instruction: '周三晚饭大人想吃酸辣口的，宝宝那顿别吃虾换成牛肉，大人不用做主食' });
    expect(prev.status, prev.raw).toBe(200);
    expect(prev.body.data.diffs).toHaveLength(1);
    const after = prev.body.data.diffs[0].afterMeal;
    expect(after.babyDishes.some((d: any) => d.ingredients.some((i: any) => i.stdName.includes('牛肉')))).toBe(true);
    expect(after.babyDishes.some((d: any) => d.ingredients.some((i: any) => /虾/.test(i.stdName)))).toBe(false);
    expect(after.adultIncludeStaple).toBe(false);
    expect(after.adultDishes.map((d: any) => d.name)).not.toContain('白米饭');
    const ap = await f2.mom.post('/menus/nl-adjust/apply', { previewToken: prev.body.data.previewToken });
    expect(ap.status, ap.raw).toBe(200);
  });

  it('不可识别 / 不合法输入、令牌校验、他人令牌无效、红线不被绕过', async () => {
    const none = await fx.mom.post('/menus/nl-adjust/preview', { instruction: '今天天气真不错啊' });
    expect(none.status).toBe(200);
    expect(none.body.data.diffs).toEqual([]);
    expect(none.body.data.parsedIntentSummary).toContain('没有识别');
    const short = await fx.mom.post('/menus/nl-adjust/preview', { instruction: '好' });
    expect(short.status).toBe(400);
    expect(short.body.fieldErrors[0].message).toContain('请输入想调整的内容');
    const badTok = await fx.mom.post('/menus/nl-adjust/apply', { previewToken: 'not-a-valid-token' });
    expect(badTok.status).toBe(400);
    expect(badTok.body.code).toBe('PREVIEW_TOKEN_INVALID');
    const other = await createFamily(built);
    const p = await fx.mom.post('/menus/nl-adjust/preview', { instruction: '周三晚饭大人加一道酸辣土豆丝' });
    const steal = await other.mom.post('/menus/nl-adjust/apply', { previewToken: p.body.data.previewToken });
    expect(steal.status).toBe(400);
    expect(steal.body.code).toBe('PREVIEW_TOKEN_INVALID');
    // 红线：家里宝宝对牛肉过敏，则「换成牛肉」不会换入牛肉菜
    const f3 = await createFamily(built, { allergens: ['牛肉'] });
    await f3.mom.post('/menus/fridge-clear/adopt', { planDate: TOMORROW, mealType: 'LUNCH', babyRecipeIds: [ids['软米饭'], ids['清蒸鳕鱼']] });
    const guard = await f3.mom.post('/menus/nl-adjust/preview', { instruction: '明天午饭宝宝的鱼换成牛肉' });
    expect(guard.body.data.diffs).toEqual([]);
    expect(guard.body.data.parsedIntentSummary).toContain('没有找到');
  });

  it('LLM 意图解析：可用时采用 LLM 结构化结果（fallbackUsed=false）；输出非法时降级到规则解析', async () => {
    const llmOps = {
      ops: [{ kind: 'STAPLE', date: WED, on: true }],
      summary: '周三晚餐大人加主食',
    };
    let reply: unknown = llmOps;
    const fakeLlm = { configured: true, completeJson: async () => reply };
    const b2 = await makeApp({ overrides: { ai: { llm: fakeLlm, vlm: { configured: false, extractProductLabels: async () => null } } as any } });
    const f = await createFamily(b2, { adultIncludeStaple: false });
    const r = await f.mom.post('/menus/fridge-clear/adopt', { planDate: WED, mealType: 'DINNER', babyRecipeIds: [ids['软米饭']], adultRecipeIds: [ids['蒜蓉西兰花炒虾仁']], adultIncludeStaple: false });
    expect(r.status).toBe(200);
    const p = await f.mom.post('/menus/nl-adjust/preview', { instruction: '周三晚上大人要吃主食' });
    expect(p.body.data.fallbackUsed).toBe(false);
    expect(p.body.data.parsedIntentSummary).toBe('周三晚餐大人加主食');
    expect(p.body.data.diffs[0].afterMeal.adultIncludeStaple).toBe(true);
    expect(p.body.data.diffs[0].afterMeal.adultDishes.some((d: any) => ADULT_STAPLES.includes(d.name))).toBe(true);
    reply = { nonsense: true };
    const p2 = await f.mom.post('/menus/nl-adjust/preview', { instruction: '周三晚饭大人不想吃主食' });
    expect(p2.body.data.fallbackUsed).toBe(true);
  });
});

describe('清冰箱模式', () => {
  it('优先消耗快没了的食材，返回 2-3 套方案；采纳写入餐次；红线菜谱拒绝', async () => {
    const built = await makeApp();
    const fx = await createFamily(built, { allergens: ['鸡蛋'] });
    await fx.mom.post('/inventory/batch', { rawNames: '三文鱼', category: 'MEAT_EGG_SEAFOOD', status: 'LOW' });
    await fx.mom.post('/inventory/batch', { rawNames: '西兰花，土豆', category: 'FRESH_VEG', status: 'PLENTY' });
    const rec = await fx.mom.post('/menus/fridge-clear/recommend', { ingredientNames: ['三文鱼', '西兰花', '土豆'], scope: 'TONIGHT_DINNER_WITH_ADULT' });
    expect(rec.status, rec.raw).toBe(200);
    const opts = rec.body.data;
    expect(opts.length).toBeGreaterThanOrEqual(2);
    expect(opts.length).toBeLessThanOrEqual(3);
    expect(opts[0].matchedInventory).toContain('三文鱼');
    expect(new Set(opts.map((o: any) => o.optionId)).size).toBe(opts.length);
    for (const o of opts) {
      expect(o.matchedInventory.length).toBeGreaterThan(0);
      expect(o.babyRecipes.length).toBeGreaterThan(0);
      expect(o.adultRecipes.length).toBeGreaterThan(0);
      expect(JSON.stringify(o)).not.toContain('鸡蛋'); // 过敏原不入方案
    }
    // 单餐 / 明日全天
    const single = await fx.mom.post('/menus/fridge-clear/recommend', { ingredientNames: ['土豆'], scope: 'SINGLE_MEAL', targetMealType: 'LUNCH' });
    expect(single.status).toBe(200);
    expect(single.body.data[0].adultRecipes).toEqual([]);
    const day = await fx.mom.post('/menus/fridge-clear/recommend', { ingredientNames: ['西兰花'], scope: 'TOMORROW_FULL_DAY' });
    expect(day.status).toBe(200);
    expect(day.body.data.length).toBeGreaterThan(0);
    const bad = await fx.mom.post('/menus/fridge-clear/recommend', { ingredientNames: [], scope: 'SINGLE_MEAL' });
    expect(bad.status).toBe(400);

    const o = opts[0];
    const adopt = await fx.mom.post('/menus/fridge-clear/adopt', {
      planDate: TOMORROW,
      mealType: 'DINNER',
      babyRecipeIds: o.babyRecipes.map((r: any) => r.id),
      adultRecipeIds: o.adultRecipes.map((r: any) => r.id),
    });
    expect(adopt.status, adopt.raw).toBe(200);
    expect(adopt.body.data.adoptedMeals[0].planSource).toBe('FRIDGE_CLEAR');
    expect(adopt.body.data.adoptedMeals[0].babyDishes.map((d: any) => d.name)).toEqual(o.babyRecipes.map((r: any) => r.name));
    const re = await fx.mom.post('/menus/fridge-clear/adopt', { planDate: TOMORROW, mealType: 'DINNER', babyRecipeIds: [o.babyRecipes[0].id] });
    expect(re.body.data.adoptedMeals[0].id).toBe(adopt.body.data.adoptedMeals[0].id);
    expect(re.body.data.adoptedMeals[0].version).toBe(adopt.body.data.adoptedMeals[0].version + 1);
    const egg = (await fx.mom.get('/recipes?scope=CURATED&keyword=番茄炒蛋')).body.data.items[0];
    const redline = await fx.mom.post('/menus/fridge-clear/adopt', { planDate: TOMORROW, mealType: 'LUNCH', babyRecipeIds: [egg.id] });
    expect(redline.status).toBe(422);
    expect(redline.body.code).toBe('RECIPE_REDLINE');
    const adultLunch = await fx.mom.post('/menus/fridge-clear/adopt', { planDate: TOMORROW, mealType: 'LUNCH', babyRecipeIds: [o.babyRecipes[0].id], adultRecipeIds: [o.adultRecipes[0].id] });
    expect(adultLunch.status).toBe(400);
  });
});

describe('双向吃后反馈', () => {
  it('宝宝/大人分别评价并回显；更新覆盖；对象不一致与他餐菜品拒绝', async () => {
    const built = await makeApp();
    const fx = await createFamily(built);
    const g = await fx.mom.post('/menus/generate', { startDate: TODAY, days: 1 });
    const dinner = g.body.data.days[0].meals[4];
    const items = [
      ...dinner.babyDishes.slice(0, 3).map((d: any, i: number) => ({ dishId: d.id, dinerTarget: 'BABY', rating: ['LOVED', 'NORMAL', 'REJECTED'][i], remark: i === 0 ? '玉米粒很喜欢' : '' })),
      ...dinner.adultDishes.slice(0, 2).map((d: any, i: number) => ({ dishId: d.id, dinerTarget: 'ADULT', rating: i === 0 ? 'LOVED' : 'NORMAL' })),
    ];
    const r = await fx.mom.put(`/menus/meals/${dinner.id}/feedback`, { items });
    expect(r.status, r.raw).toBe(200);
    expect(r.body.data.babyDishes[0].feedback).toEqual({ dinerTarget: 'BABY', rating: 'LOVED', remark: '玉米粒很喜欢' });
    expect(r.body.data.babyDishes[2].feedback.rating).toBe('REJECTED');
    expect(r.body.data.adultDishes[0].feedback.rating).toBe('LOVED');
    expect(r.body.data.babyDishes[3].feedback).toBeNull();
    // 夫妻另一方改评价：覆盖而非重复
    const upd = await fx.dad.put(`/menus/meals/${dinner.id}/feedback`, { items: [{ dishId: dinner.babyDishes[2].id, dinerTarget: 'BABY', rating: 'LOVED' }] });
    expect(upd.body.data.babyDishes[2].feedback.rating).toBe('LOVED');
    const count = await built.deps.db.mealFeedback.count({ where: { mealPlanDishId: BigInt(dinner.babyDishes[2].id) } });
    expect(count).toBe(1);
    const mismatch = await fx.mom.put(`/menus/meals/${dinner.id}/feedback`, { items: [{ dishId: dinner.babyDishes[0].id, dinerTarget: 'ADULT', rating: 'LOVED' }] });
    expect(mismatch.status).toBe(400);
    const other = g.body.data.days[0].meals[2];
    const foreign = await fx.mom.put(`/menus/meals/${dinner.id}/feedback`, { items: [{ dishId: other.babyDishes[0].id, dinerTarget: 'BABY', rating: 'LOVED' }] });
    expect(foreign.status).toBe(400);
    const empty = await fx.mom.put(`/menus/meals/${dinner.id}/feedback`, { items: [] });
    expect(empty.status).toBe(400);
    void client;
  });
});
