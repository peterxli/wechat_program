import type { AppDeps, FamilyCtx } from '../context';
import { MAKER_STYLES, type DinerTarget, type MakerStyle } from '../domain/constants';
import { matchCuratedImage } from '../domain/curatedImages';
import type { RecipeIngredientItem } from '../domain/ingredients';
import { loadBabyAndAdult } from '../domain/menu/context';
import { toRecipeModel, type RecipeModel, type RecipeRowLike } from '../domain/recipe';
import { buildRestriction } from '../domain/safety';
import { E, type FieldErrorItem } from '../errors';
import type { RecipeUpsertInput } from '../schemas/recipe';

export type RecipeDtoBuilder = (m: RecipeModel) => ReturnType<typeof baseDto>;

function baseDto(m: RecipeModel, extra: { inv: Map<string, string>; loved: Map<number, { baby: number; adult: number }>; hidden: Array<(i: { name: string; stdName: string }) => boolean> & { labels?: string[] } }) {
  const ingredients = m.ingredients.map((i) => ({
    name: i.name,
    stdName: i.stdName,
    amount: i.amount,
    storageCategory: i.storageCategory,
    nutritionGroup: i.nutritionGroup,
    inventoryStatus: (extra.inv.get(i.stdName) ?? null) as RecipeIngredientItem['inventoryStatus'],
  }));
  const lv = extra.loved.get(m.id) ?? { baby: 0, adult: 0 };
  return {
    id: m.id,
    isFamilyCustom: m.familyId !== null,
    name: m.name,
    imageUrl: m.imageUrl,
    imageSource: m.imageSource,
    targetAudience: m.targetAudience,
    mealTypes: m.mealTypes,
    makerStyles: m.makerStyles,
    flavorTags: m.flavorTags,
    minAgeMonths: m.minAgeMonths,
    isFrozenSemi: m.isFrozenSemi,
    supportsHiddenVeg: m.supportsHiddenVeg,
    cookMinutes: m.cookMinutes,
    ingredients,
    steps: m.steps,
    babyPrepNotes: m.babyPrepNotes,
    isDraft: m.isDraft,
    babyLovedCount: lv.baby,
    adultLovedCount: lv.adult,
    hiddenMatchedIngredients: m.supportsHiddenVeg ? (extra.hidden.labels ?? []).filter((_l, idx) => m.ingredients.some((i) => extra.hidden[idx]!(i))) : [],
    updatedAt: m.updatedAt.toISOString(),
  };
}

export async function recipeDtoBuilder(deps: AppDeps, familyId: bigint): Promise<RecipeDtoBuilder & { loved: Map<number, { baby: number; adult: number }> }> {
  const [invRows, lovedRows, { baby }] = await Promise.all([
    deps.db.familyInventory.findMany({ where: { familyId }, select: { stdName: true, status: true } }),
    deps.db.mealFeedback.groupBy({ by: ['recipeId', 'dinerTarget'], where: { familyId, rating: 'LOVED', recipeId: { not: null } }, _count: { _all: true } }),
    loadBabyAndAdult(deps, familyId),
  ]);
  const inv = new Map(invRows.map((r) => [r.stdName, r.status]));
  const loved = new Map<number, { baby: number; adult: number }>();
  for (const r of lovedRows) {
    const id = Number(r.recipeId);
    const cur = loved.get(id) ?? { baby: 0, adult: 0 };
    if (r.dinerTarget === 'BABY') cur.baby += r._count._all;
    else cur.adult += r._count._all;
    loved.set(id, cur);
  }
  const restr = baby.hidden.map((h) => buildRestriction(h, deps.dict));
  const hidden = Object.assign(restr.map((r) => (i: { name: string; stdName: string }) => r.matchIngredient(i)), { labels: baby.hidden });
  const fn = ((m: RecipeModel) => baseDto(m, { inv, loved, hidden })) as RecipeDtoBuilder & { loved: typeof loved };
  fn.loved = loved;
  return fn;
}

export function modelFromRow(deps: AppDeps, row: RecipeRowLike): RecipeModel {
  return toRecipeModel(row, deps.dict);
}

/** 归一化食材清单：解析标准名/分类/营养组；同菜谱内标准名重复则校验失败 */
export function normalizeIngredients(deps: AppDeps, items: Array<{ name: string; amount?: string }>, fieldPrefix = 'ingredients'): RecipeIngredientItem[] {
  const out: RecipeIngredientItem[] = [];
  const errors: FieldErrorItem[] = [];
  const seen = new Map<string, number>();
  items.forEach((it, idx) => {
    const name = it.name.trim();
    const item = deps.dict.describe(name, it.amount?.trim() || '适量');
    const key = name.replace(/\s+/g, '');
    if (seen.has(key)) errors.push({ field: `${fieldPrefix}.${idx}.name`, message: `食材「${name}」重复，请合并为一行` });
    seen.set(key, idx);
    out.push({ name: item.name, stdName: item.stdName, amount: item.amount, storageCategory: item.storageCategory, nutritionGroup: item.nutritionGroup });
  });
  if (errors.length) throw E.validation(errors[0]!.message, errors);
  return out;
}

function defaultMakers(input: RecipeUpsertInput): MakerStyle[] {
  if (input.makerStyles && input.makerStyles.length) return input.makerStyles;
  const out: MakerStyle[] = [];
  if (input.mealTypes.includes('BREAKFAST')) out.push('COUPLE_QUICK');
  if (input.mealTypes.includes('LUNCH')) out.push('GRANDMA_HOME');
  if (input.mealTypes.includes('DINNER')) out.push('AUNTIE_DINNER');
  return out.filter((m) => (MAKER_STYLES as readonly string[]).includes(m));
}

export async function assertNameUnique(deps: AppDeps, familyId: bigint, name: string, exceptId?: bigint) {
  const dup = await deps.db.recipe.findFirst({ where: { familyId, name, deletedAt: null, ...(exceptId ? { id: { not: exceptId } } : {}) }, select: { id: true } });
  if (dup) throw E.validation(`我家菜谱库已有「${name}」，请修改菜名或直接编辑原菜谱`, [{ field: 'name', message: `我家菜谱库已有「${name}」，请修改菜名或直接编辑原菜谱` }]);
}

export function recipeData(deps: AppDeps, input: RecipeUpsertInput) {
  const ingredients = normalizeIngredients(deps, input.ingredients);
  const audience: DinerTarget = input.targetAudience === 'ADULT_ONLY' ? 'ADULT' : 'BABY';
  const matched = matchCuratedImage(input.name, ingredients.map((i) => i.stdName), audience);
  const imageUrl = input.imageUrl && input.imageUrl.trim() ? input.imageUrl.trim() : matched.imageUrl;
  const imageSource = input.imageUrl && input.imageUrl.trim() ? (input.imageSource ?? 'USER_PHOTO') : (input.imageSource ?? 'CURATED');
  return {
    name: input.name.trim(),
    imageUrl,
    imageSource,
    targetAudience: input.targetAudience,
    mealTypesJson: input.mealTypes,
    makerStylesJson: defaultMakers(input),
    flavorTagsJson: input.flavorTags ?? [],
    minAgeMonths: input.minAgeMonths ?? 12,
    isFrozenSemi: input.isFrozenSemi ?? false,
    supportsHiddenVeg: input.supportsHiddenVeg ?? false,
    cookMinutes: input.cookMinutes ?? 20,
    ingredientsJson: ingredients as unknown as object,
    steps: input.steps.trim(),
    babyPrepNotes: (input.babyPrepNotes ?? '').trim(),
    isDraft: input.isDraft ?? false,
  };
}

export async function getAccessibleRecipe(deps: AppDeps, fam: FamilyCtx, id: bigint) {
  const row = await deps.db.recipe.findFirst({ where: { id, deletedAt: null } });
  if (!row) throw E.notFound('菜谱不存在');
  if (row.familyId !== null && row.familyId !== fam.familyId) throw E.forbiddenFamily();
  return row;
}

export async function getOwnRecipe(deps: AppDeps, fam: FamilyCtx, id: bigint) {
  const row = await deps.db.recipe.findFirst({ where: { id, deletedAt: null } });
  if (!row) throw E.notFound('菜谱不存在');
  if (row.familyId !== fam.familyId) throw E.forbiddenFamily('仅自家菜谱可编辑或删除');
  return row;
}
