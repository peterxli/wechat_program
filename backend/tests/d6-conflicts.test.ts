import { describe, expect, it } from 'vitest';
import { addDays } from '../src/lib/date';
import { createFamily, makeApp, TODAY } from './helpers/app';

const babyBody = (over: Record<string, unknown> = {}) => ({
  nickname: '小满',
  birthDate: '2025-05-10',
  seasoningStage: 'LIGHT_SALT',
  allergens: [],
  bannedIngredients: [],
  hiddenIngredients: [],
  ...over,
});

describe('D6：红线变更冲突扫描与一键替换', () => {
  it('新增过敏原后返回未来冲突菜（含 >= 今日），一键替换后 0 冲突且晚餐仍一锅出、买菜清单同步', async () => {
    const built = await makeApp();
    const fx = await createFamily(built);
    const start = addDays(TODAY, -2);
    const gen = await fx.mom.post('/menus/generate', { startDate: start, days: 9, overwriteMode: 'ASK' });
    expect(gen.status, gen.raw).toBe(200);
    const range = await fx.mom.get(`/menus/range?startDate=${start}&endDate=${addDays(start, 8)}`);
    const dishes = range.body.data.days.flatMap((d: any) => d.meals.flatMap((m: any) => [...m.babyDishes, ...m.adultDishes].map((x: any) => ({ ...x, date: d.planDate, meal: m.mealType, mealId: m.id }))));
    // 选一种在今日及以后、且被多道菜使用的非调味食材作为新过敏原
    const count = new Map<string, number>();
    for (const d of dishes.filter((x: any) => x.date >= TODAY)) for (const i of d.ingredients) {
      if (['盐', '酱油', '宝宝酱油', '食用油', '葱', '姜', '蒜', '料酒'].includes(i.stdName)) continue;
      count.set(i.stdName, (count.get(i.stdName) ?? 0) + 1);
    }
    const target = [...count.entries()].filter(([, n]) => n >= 2 && n <= 8).sort((a, b) => b[1] - a[1])[0]![0];
    const pastHit = dishes.filter((x: any) => x.date < TODAY && x.ingredients.some((i: any) => i.stdName === target));
    const futureHit = dishes.filter((x: any) => x.date >= TODAY && x.ingredients.some((i: any) => i.stdName === target));
    expect(futureHit.length).toBeGreaterThanOrEqual(2);

    const put = await fx.mom.put('/families/current/baby', babyBody({ allergens: [target] }));
    expect(put.status, put.raw).toBe(200);
    const conf = put.body.data.conflictingDishes;
    // 冲突集合 ⊇ 直接含该食材的未来菜（保守匹配还会覆盖同名/类别词命中的菜，如「奶香」馒头之于牛奶过敏）
    const confIds: number[] = conf.map((c: any) => c.dishId);
    expect(confIds).toEqual(expect.arrayContaining(futureHit.map((d: any) => d.id)));
    const nConf = conf.length;
    for (const c of conf) {
      expect(c.planDate >= TODAY).toBe(true);
      expect(c.conflictReasons).toContain(`过敏原:${target}`);
    }
    // 过去的菜不被标红
    const after = await fx.mom.get(`/menus/range?startDate=${start}&endDate=${addDays(start, 8)}`);
    expect(after.body.data.conflictCount).toBe(nConf);
    const flagged = after.body.data.days.flatMap((d: any) => d.meals.flatMap((m: any) => [...m.babyDishes, ...m.adultDishes])).filter((x: any) => x.conflictReasons.length);
    expect(flagged).toHaveLength(nConf);
    expect(after.body.data.days.filter((d: any) => d.hasConflict).length).toBeGreaterThan(0);
    for (const d of after.body.data.days.filter((x: any) => x.planDate < TODAY)) expect(d.hasConflict).toBe(false);
    void pastHit;

    // 一键替换（仅指定 1 道）
    const one = await fx.mom.post('/families/current/baby/resolve-conflicts', { dishIds: [conf[0].dishId] });
    expect(one.status, one.raw).toBe(200);
    expect(one.body.data.replacedCount).toBe(1);
    expect(one.body.data.replacedDetails[0].oldDishName).toBe(conf[0].dishName);
    expect(one.body.data.replacedDetails[0].newDishName).not.toBe(conf[0].dishName);

    // 一键替换全部
    const all = await fx.mom.post('/families/current/baby/resolve-conflicts', {});
    expect(all.status).toBe(200);
    expect(all.body.data.replacedCount).toBeGreaterThanOrEqual(nConf - 1);
    expect(all.body.data.replacedCount).toBe(all.body.data.replacedDetails.length);
    const done = await fx.mom.get(`/menus/range?startDate=${start}&endDate=${addDays(start, 8)}`);
    expect(done.body.data.conflictCount).toBe(0);
    for (const day of done.body.data.days.filter((d: any) => d.planDate >= TODAY)) {
      for (const m of day.meals) {
        for (const d of [...m.babyDishes, ...m.adultDishes]) {
          expect(d.ingredients.map((i: any) => i.stdName), `${day.planDate} ${d.name}`).not.toContain(target);
          expect(d.conflictReasons).toEqual([]);
        }
        if (m.mealType === 'DINNER') expect(m.sharedIngredients.length, day.planDate).toBeGreaterThanOrEqual(1);
      }
    }
    // 再次扫描：幂等，无新冲突
    const again = await fx.mom.put('/families/current/baby', babyBody({ allergens: [target] }));
    expect(again.body.data.conflictingDishes).toEqual([]);
    // 买菜清单同步：不再包含该食材（今日以后范围）
    const g = await fx.mom.get(`/groceries?startDate=${TODAY}&endDate=${addDays(TODAY, 6)}`);
    const names = [...g.body.data.toBuyGroups.flatMap((x: any) => x.items), ...g.body.data.inStockItems].map((x: any) => x.stdName);
    expect(names).not.toContain(target);
  });

  it('绝对不吃同样触发冲突；解除红线后清除标红', async () => {
    const built = await makeApp();
    const fx = await createFamily(built);
    await fx.mom.post('/menus/generate', { startDate: TODAY, days: 7 });
    const r = await fx.mom.get(`/menus/range?startDate=${TODAY}&endDate=${addDays(TODAY, 6)}`);
    const some = r.body.data.days[2].meals[2].babyDishes.map((d: any) => d.ingredients.find((i: any) => !['盐', '酱油', '宝宝酱油', '食用油', '葱', '姜', '蒜'].includes(i.stdName)).stdName)[0] as string;
    const put = await fx.mom.put('/families/current/baby', babyBody({ bannedIngredients: [some] }));
    expect(put.body.data.conflictingDishes.length).toBeGreaterThan(0);
    expect(put.body.data.conflictingDishes[0].conflictReasons[0]).toBe(`绝对不吃:${some}`);
    const clear = await fx.mom.put('/families/current/baby', babyBody());
    expect(clear.body.data.conflictingDishes).toEqual([]);
    const r2 = await fx.mom.get(`/menus/range?startDate=${TODAY}&endDate=${addDays(TODAY, 6)}`);
    expect(r2.body.data.conflictCount).toBe(0);
  });

  it('过敏原/绝对不吃/不太爱吃三组互斥校验（含同义词），并返回「是否移动至当前分组」提示', async () => {
    const built = await makeApp();
    const fx = await createFamily(built, { hiddenIngredients: ['胡萝卜'] });
    const r = await fx.mom.put('/families/current/baby', babyBody({ bannedIngredients: ['胡萝卜'], hiddenIngredients: ['胡萝卜'] }));
    expect(r.status).toBe(400);
    expect(r.body.code).toBe('VALIDATION_ERROR');
    expect(r.body.fieldErrors[0].message).toBe('「胡萝卜」已在「绝对不吃」中，是否移动至当前分组？');
    // 同义词：有机西兰花 与 西兰花 视为同一食材
    const r2 = await fx.mom.put('/families/current/baby', babyBody({ allergens: ['西兰花'], hiddenIngredients: ['有机西兰花'] }));
    expect(r2.status).toBe(400);
    expect(r2.body.fieldErrors[0].field).toBe('hiddenIngredients');
    // 创建家庭时同样校验
    const c = await createFamily(built).catch(() => null);
    expect(c).not.toBeNull();
    const bad = await fx.mom.post('/families', { babyNickname: '乐乐', babyBirthDate: '2025-01-01', seasoningStage: 'LIGHT_SALT', allergens: ['花生'], bannedIngredients: ['花生'] });
    expect(bad.status).toBe(400);
    // 用户确认「移动」后（客户端把它从原分组移除再提交）成功，且标准化为标准名
    const ok = await fx.mom.put('/families/current/baby', babyBody({ bannedIngredients: ['胡萝卜'], hiddenIngredients: [], allergens: ['有机西兰花'] }));
    expect(ok.status).toBe(200);
    expect(ok.body.data.baby.allergens).toEqual(['西兰花']);
    expect(ok.body.data.baby.bannedIngredients).toEqual(['胡萝卜']);
  });

  it('宝宝档案：1岁7个月、少盐阶段、阶段升级提示、字段校验', async () => {
    const built = await makeApp();
    const fx = await createFamily(built);
    expect(fx.detail.baby.ageMonths).toBe(19);
    expect(fx.detail.baby.ageLabel).toBe('1岁7个月');
    expect(fx.detail.baby.seasoningStage).toBe('LIGHT_SALT');
    expect(fx.detail.baby.shouldPromptStageUpgrade).toBe(false);
    const up = await fx.mom.put('/families/current/baby', babyBody({ seasoningStage: 'NO_SALT' }));
    expect(up.body.data.baby.recommendedStage).toBe('LIGHT_SALT');
    expect(up.body.data.baby.shouldPromptStageUpgrade).toBe(true);
    const future = await fx.mom.put('/families/current/baby', babyBody({ birthDate: '2030-01-01' }));
    expect(future.status).toBe(400);
    expect(future.body.fieldErrors[0].message).toBe('请选择正确的宝宝出生日期');
    const longName = await fx.mom.put('/families/current/baby', babyBody({ nickname: '一二三四五六七八九十一二三' }));
    expect(longName.status).toBe(400);
    expect(longName.body.fieldErrors[0].message).toBe('请填写宝宝昵称（最多 12 字）');
    const longTag = await fx.mom.put('/families/current/baby', babyBody({ allergens: ['一二三四五六七八九十一二三四五六'] }));
    expect(longTag.status).toBe(400);
    expect(longTag.body.fieldErrors[0].message).toBe('食材名不能超过 15 字');
    const staple = await fx.mom.put('/families/current/adult-preference', { dinerCount: 9, dishCountRule: '2_3', includeStaple: false, flavorTags: [], tabooIngredients: [] });
    expect(staple.status).toBe(400);
    expect(staple.body.fieldErrors[0].message).toBe('请选择 1–8 人之间的晚餐人数');
    const okPref = await fx.mom.put('/families/current/adult-preference', { dinerCount: 3, dishCountRule: '3', includeStaple: true, flavorTags: ['SOUR_SPICY'], tabooIngredients: ['香菜'] });
    expect(okPref.body.data).toEqual({ dinerCount: 3, dishCountRule: '3', includeStaple: true, flavorTags: ['SOUR_SPICY'], tabooIngredients: ['香菜'] });
  });

  it('大人忌口：大人晚餐 100% 避开；不影响宝宝餐', async () => {
    const built = await makeApp();
    const fx = await createFamily(built, { adultTabooIngredients: ['香菜', '茄子'] });
    await fx.mom.post('/menus/generate', { startDate: TODAY, days: 14 });
    const r = await fx.mom.get(`/menus/range?startDate=${TODAY}&endDate=${addDays(TODAY, 13)}`);
    for (const d of r.body.data.days) for (const m of d.meals) for (const dish of m.adultDishes) {
      expect(dish.ingredients.map((i: any) => i.stdName)).not.toContain('茄子');
      expect(dish.ingredients.map((i: any) => i.stdName)).not.toContain('香菜');
    }
  });
});
