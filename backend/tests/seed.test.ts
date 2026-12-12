import { afterAll, describe, expect, it } from 'vitest';
import { createPrisma } from '../src/db';
import { runSeed } from '../prisma/seed';
import { IngredientDictionary } from '../src/domain/ingredients';
import { toRecipeModel } from '../src/domain/recipe';
import { CURATED_KEYWORD_COUNT, matchCuratedImage } from '../src/domain/curatedImages';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';

const db = createPrisma(process.env.DATABASE_URL!);
afterAll(() => db.$disconnect());

describe('种子数据（纯平台公共数据）', () => {
  it('幂等：重复执行数量不变', async () => {
    const a = await runSeed(db);
    const b = await runSeed(db);
    expect(b).toEqual(a);
  });

  it('100+ 食材 / 80+ 别名 / 45+ 精选菜谱，五大存储分类与营养分组完整覆盖', async () => {
    const ing = await db.ingredient.findMany();
    expect(ing.length).toBeGreaterThanOrEqual(100);
    expect(await db.ingredientAlias.count()).toBeGreaterThanOrEqual(80);
    const recipes = await db.recipe.findMany({ where: { familyId: null } });
    expect(recipes.length).toBeGreaterThanOrEqual(45);
    expect(new Set(ing.map((i) => i.storageCategory))).toEqual(new Set(['MEAT_EGG_SEAFOOD', 'FRESH_VEG', 'FRUIT_DAIRY', 'FROZEN_SEMI', 'GRAIN_DRY']));
    expect(new Set(ing.map((i) => i.nutritionGroup))).toEqual(new Set(['RED_MEAT', 'WHITE_MEAT', 'FISH_SHRIMP', 'EGG_DAIRY_BEAN', 'VEG_FRUIT', 'SEASONING']));
    // 不含任何私人家庭数据
    expect(await db.recipe.count({ where: { familyId: null, createdBy: { not: null } } })).toBe(0);
  });

  it('基础调味料精确标记；核心一锅出食材；默认冷冻', async () => {
    const basic = (await db.ingredient.findMany({ where: { isBasicSeasoning: true } })).map((i) => i.stdName).sort();
    expect(basic).toEqual(['盐', '酱油', '宝宝酱油', '食用油', '葱', '姜', '蒜', '料酒'].sort());
    const core = (await db.ingredient.findMany({ where: { isCoreShared: true } })).map((i) => i.stdName);
    expect(core).toEqual(expect.arrayContaining(['排骨', '西兰花', '虾仁', '牛肉', '鸡肉']));
    const frozen = (await db.ingredient.findMany({ where: { defaultFrozen: true } })).map((i) => i.stdName);
    expect(frozen).toEqual(expect.arrayContaining(['奶香黑芝麻馒头', '手工鲜肉小馄饨', '虾仁']));
  });

  it('同义词映射：有机西兰花→西兰花、猪肋排→排骨、黑芝麻馒头→奶香黑芝麻馒头', async () => {
    const dict = await IngredientDictionary.fromDb(db);
    expect(dict.resolve('有机西兰花').stdName).toBe('西兰花');
    expect(dict.resolve('猪肋排').stdName).toBe('排骨');
    expect(dict.resolve('黑芝麻馒头').stdName).toBe('奶香黑芝麻馒头');
    expect(dict.resolve('脱皮玉米粒').stdName).toBe('玉米粒');
    expect(dict.resolve('鲜鸡蛋').stdName).toBe('鸡蛋');
    // 未收录别名但含已知食材名：最长匹配
    expect(dict.resolve('有机胡萝卜段').stdName).toBe('胡萝卜');
  });

  it('PRD 基准样例菜、藏菜形态、冷冻半成品齐备', async () => {
    const dict = await IngredientDictionary.fromDb(db);
    const rows = await db.recipe.findMany({ where: { familyId: null } });
    const byName = new Map(rows.map((r) => [r.name, toRecipeModel(r, dict)]));
    for (const n of ['清蒸排骨', '时蔬鸡蛋饼', '黄瓜鸡蛋汤', '排骨南瓜土豆炖豆角', '蒜蓉西兰花炒虾仁', '奶香黑芝麻馒头', '手工鲜肉小馄饨', '清炒时蔬']) {
      expect(byName.has(n), n).toBe(true);
    }
    const hidden = [...byName.values()].filter((r) => r.supportsHiddenVeg).map((r) => r.name);
    expect(hidden.length).toBeGreaterThanOrEqual(8);
    expect(hidden).toEqual(expect.arrayContaining(['时蔬鸡蛋饼', '手工鲜肉小馄饨', '鸡肉丸子', '蔬菜小包子']));
    expect(byName.get('奶香黑芝麻馒头')!.isFrozenSemi).toBe(true);
    // 覆盖早餐/加餐/午餐/晚餐与三类制作人
    const meals = new Set(rows.flatMap((r) => r.mealTypesJson as string[]));
    expect(meals).toEqual(new Set(['BREAKFAST', 'AM_SNACK', 'LUNCH', 'PM_SNACK', 'DINNER']));
    const makers = new Set(rows.flatMap((r) => r.makerStylesJson as string[]));
    expect(makers).toEqual(new Set(['COUPLE_QUICK', 'GRANDMA_HOME', 'AUNTIE_DINNER']));
    expect(rows.filter((r) => r.targetAudience === 'ONE_POT_BOTH').length).toBeGreaterThanOrEqual(5);
    // 食材 JSON 满足 RecipeIngredientItem 约定
    for (const r of rows) for (const i of r.ingredientsJson as any[]) expect(Object.keys(i).sort()).toEqual(['amount', 'name', 'nutritionGroup', 'stdName', 'storageCategory']);
  });

  it('D5 预置图库：本地 SVG、无外链；按菜名/主料稳定匹配', async () => {
    const rows = await db.recipe.findMany({ where: { familyId: null } });
    for (const r of rows) {
      expect(r.imageUrl.startsWith('/api/v1/assets/curated/'), r.name).toBe(true);
      expect(existsSync(resolve(__dirname, '../assets/curated', r.imageUrl.split('/').pop()!)), r.imageUrl).toBe(true);
      expect(r.imageUrl).not.toMatch(/^https?:/);
    }
    expect(CURATED_KEYWORD_COUNT).toBeGreaterThanOrEqual(200);
    const a = matchCuratedImage('清蒸排骨');
    expect(a).toEqual(matchCuratedImage('清蒸排骨'));
    expect(a.file).toBe('ribs.svg');
    expect(matchCuratedImage('神秘料理', ['西兰花']).file).toBe('veg-green.svg');
    expect(matchCuratedImage('神秘料理', []).matchedKeyword).toBe('默认');
  });
});
