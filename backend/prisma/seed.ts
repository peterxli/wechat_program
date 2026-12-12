// 幂等种子脚本：仅写入平台公共数据（食材词典、同义词、精选基础菜谱），不伪造任何私人家庭数据。
import { createPrisma, type Db } from '../src/db';
import { IngredientDictionary } from '../src/domain/ingredients';
import { matchCuratedImage } from '../src/domain/curatedImages';
import { ALIASES, INGREDIENTS } from './seed-data/ingredients';
import { RECIPES } from './seed-data/recipes';

export interface SeedStats {
  ingredients: number;
  aliases: number;
  curatedRecipes: number;
}

export async function runSeed(db: Db): Promise<SeedStats> {
  // 1) 标准食材词典
  for (const i of INGREDIENTS) {
    await db.ingredient.upsert({
      where: { stdName: i.stdName },
      create: { ...i },
      update: {
        storageCategory: i.storageCategory,
        nutritionGroup: i.nutritionGroup,
        isBasicSeasoning: i.isBasicSeasoning,
        isCoreShared: i.isCoreShared,
        defaultFrozen: i.defaultFrozen,
      },
    });
  }
  const ingRows = await db.ingredient.findMany();
  const idByStd = new Map(ingRows.map((r) => [r.stdName, r.id]));

  // 2) 同义词表
  for (const a of ALIASES) {
    const ingredientId = idByStd.get(a.std);
    if (!ingredientId) throw new Error(`别名「${a.alias}」指向未知标准食材「${a.std}」`);
    await db.ingredientAlias.upsert({
      where: { aliasName: a.alias },
      create: { aliasName: a.alias, ingredientId },
      update: { ingredientId },
    });
  }

  // 3) 精选基础菜谱（family_id = NULL）
  const dict = await IngredientDictionary.fromDb(db);
  for (const r of RECIPES) {
    const items = r.ing.map((i) => {
      const d = dict.describe(i.name, i.amount);
      if (!dict.get(d.stdName)) throw new Error(`菜谱「${r.name}」含未收录食材「${i.name}」`);
      return { name: d.name, stdName: d.stdName, amount: d.amount, nutritionGroup: d.nutritionGroup, storageCategory: d.storageCategory };
    });
    const img = matchCuratedImage(r.name, items.map((i) => i.stdName), r.aud === 'ADULT_ONLY' ? 'ADULT' : 'BABY');
    const data = {
      name: r.name,
      imageUrl: img.imageUrl,
      imageSource: 'CURATED',
      targetAudience: r.aud,
      mealTypesJson: r.meals,
      makerStylesJson: r.makers,
      flavorTagsJson: r.flavors,
      minAgeMonths: r.minAge,
      isFrozenSemi: r.frozen,
      supportsHiddenVeg: r.hidden,
      cookMinutes: r.mins,
      ingredientsJson: items,
      steps: r.steps,
      babyPrepNotes: r.prep,
      isDraft: false,
      deletedAt: null,
    };
    const existing = await db.recipe.findFirst({ where: { familyId: null, name: r.name }, select: { id: true } });
    if (existing) await db.recipe.update({ where: { id: existing.id }, data });
    else await db.recipe.create({ data: { ...data, familyId: null } });
  }

  return {
    ingredients: await db.ingredient.count(),
    aliases: await db.ingredientAlias.count(),
    curatedRecipes: await db.recipe.count({ where: { familyId: null, deletedAt: null } }),
  };
}

async function main() {
  const db = createPrisma(process.env.DATABASE_URL ?? '');
  try {
    const stats = await runSeed(db);
    console.log(`[seed] 完成：食材 ${stats.ingredients}、别名 ${stats.aliases}、精选菜谱 ${stats.curatedRecipes}`);
  } finally {
    await db.$disconnect();
  }
}

if (require.main === module) {
  main().catch((e) => {
    console.error('[seed] 失败：', e instanceof Error ? e.message : e);
    process.exit(1);
  });
}
