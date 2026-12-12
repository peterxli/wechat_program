import { z } from 'zod';
import type { RouteRegistrar } from '../app';
import type { AppDeps } from '../context';
import { matchCuratedImage } from '../domain/curatedImages';
import { draftsFromLlm, LlmHistorySchema, parseHistoryRules, type ParseDeps } from '../domain/historyParser';
import { loadAccessibleRecipes } from '../domain/menu/context';
import { E } from '../errors';
import { parseId, parseWith } from '../http';
import { dinerTargetEnum, makerStyleEnum, mealTypeEnum, targetAudienceEnum } from '../schemas/common';
import { BatchImportSchema, ImageMatchSchema, ParseHistorySchema, RecipeUpsertSchema } from '../schemas/recipe';
import { assertNameUnique, getAccessibleRecipe, getOwnRecipe, modelFromRow, recipeData, recipeDtoBuilder } from '../services/recipeService';

const param = (req: { params: unknown }, name: string) => (req.params as Record<string, string>)[name];

const ListQuery = z.object({
  scope: z.enum(['FAMILY', 'CURATED']).optional(),
  keyword: z.string().max(30).optional(),
  mealType: mealTypeEnum.optional(),
  targetAudience: targetAudienceEnum.optional(),
  makerStyle: makerStyleEnum.optional(),
  lovedBy: dinerTargetEnum.optional(),
  page: z.coerce.number().int().min(1).optional(),
  pageSize: z.coerce.number().int().min(1).max(50).optional(),
});

export function registerRecipes(reg: RouteRegistrar, deps: AppDeps) {
  reg('get', '/recipes', { auth: 'member' }, async (c) => {
    const q = parseWith(ListQuery, c.req.query);
    const scope = q.scope ?? 'FAMILY';
    const page = q.page ?? 1;
    const pageSize = q.pageSize ?? 20;
    const rows = await deps.db.recipe.findMany({
      where: { deletedAt: null, ...(scope === 'FAMILY' ? { familyId: c.family.familyId } : { familyId: null }) },
      orderBy: [{ id: 'desc' }],
    });
    const build = await recipeDtoBuilder(deps, c.family.familyId);
    const kw = q.keyword?.trim();
    let models = rows.map((r) => modelFromRow(deps, r));
    if (q.mealType) models = models.filter((m) => m.mealTypes.includes(q.mealType!));
    if (q.targetAudience) models = models.filter((m) => m.targetAudience === q.targetAudience);
    if (q.makerStyle) models = models.filter((m) => m.makerStyles.includes(q.makerStyle!));
    if (kw) models = models.filter((m) => m.name.includes(kw) || m.ingredients.some((i) => i.name.includes(kw) || i.stdName.includes(kw)));
    if (q.lovedBy) models = models.filter((m) => {
      const l = build.loved.get(m.id);
      return (q.lovedBy === 'BABY' ? l?.baby : l?.adult) ? true : false;
    });
    // 默认排序：爱吃反馈多优先 → 最近添加倒序
    models.sort((a, b) => {
      const la = build.loved.get(a.id);
      const lb = build.loved.get(b.id);
      const sa = (la?.baby ?? 0) + (la?.adult ?? 0);
      const sb = (lb?.baby ?? 0) + (lb?.adult ?? 0);
      return sb - sa || b.id - a.id;
    });
    const total = models.length;
    const items = models.slice((page - 1) * pageSize, page * pageSize).map((m) => build(m));
    return { total, page, pageSize, hasMore: page * pageSize < total, items };
  });

  reg('post', '/recipes', { auth: 'admin', status: 201 }, async (c) => {
    const b = parseWith(RecipeUpsertSchema, c.req.body);
    const data = recipeData(deps, b);
    await assertNameUnique(deps, c.family.familyId, data.name);
    await deps.secCheck.checkText(c.user.openid, data.name, data.steps, data.babyPrepNotes);
    const row = await deps.db.recipe.create({ data: { ...data, familyId: c.family.familyId, createdBy: c.user.userId } });
    return (await recipeDtoBuilder(deps, c.family.familyId))(modelFromRow(deps, row));
  });

  reg('get', '/recipes/{id}', { auth: 'member' }, async (c) => {
    const row = await getAccessibleRecipe(deps, c.family, parseId(param(c.req, 'id')));
    return (await recipeDtoBuilder(deps, c.family.familyId))(modelFromRow(deps, row));
  });

  reg('put', '/recipes/{id}', { auth: 'admin' }, async (c) => {
    const id = parseId(param(c.req, 'id'));
    const cur = await getOwnRecipe(deps, c.family, id);
    const b = parseWith(RecipeUpsertSchema, c.req.body);
    const data = recipeData(deps, b);
    await assertNameUnique(deps, c.family.familyId, data.name, cur.id);
    await deps.secCheck.checkText(c.user.openid, data.name, data.steps, data.babyPrepNotes);
    const row = await deps.db.recipe.update({ where: { id: cur.id }, data });
    return (await recipeDtoBuilder(deps, c.family.familyId))(modelFromRow(deps, row));
  });

  reg('delete', '/recipes/{id}', { auth: 'admin' }, async (c) => {
    const cur = await getOwnRecipe(deps, c.family, parseId(param(c.req, 'id')));
    // 逻辑删除：历史菜单保留 dish_snapshot_json，不影响周回顾
    await deps.db.recipe.update({ where: { id: cur.id }, data: { deletedAt: deps.clock() } });
    return null;
  });

  reg('post', '/recipes/{id}/copy-to-family', { auth: 'admin', status: 201 }, async (c) => {
    const src = await getAccessibleRecipe(deps, c.family, parseId(param(c.req, 'id')));
    const build = await recipeDtoBuilder(deps, c.family.familyId);
    if (src.familyId !== null) throw E.bad('ALREADY_FAMILY_RECIPE', '该菜谱已在我家菜谱库', 400);
    const dup = await deps.db.recipe.findFirst({ where: { familyId: c.family.familyId, name: src.name, deletedAt: null } });
    if (dup) return build(modelFromRow(deps, dup)); // 幂等：同名已存在则直接返回
    const row = await deps.db.recipe.create({
      data: {
        familyId: c.family.familyId,
        name: src.name,
        imageUrl: src.imageUrl,
        imageSource: src.imageSource,
        targetAudience: src.targetAudience,
        mealTypesJson: src.mealTypesJson as object,
        makerStylesJson: src.makerStylesJson as object,
        flavorTagsJson: src.flavorTagsJson as object,
        minAgeMonths: src.minAgeMonths,
        isFrozenSemi: src.isFrozenSemi,
        supportsHiddenVeg: src.supportsHiddenVeg,
        cookMinutes: src.cookMinutes,
        ingredientsJson: src.ingredientsJson as object,
        steps: src.steps,
        babyPrepNotes: src.babyPrepNotes,
        isDraft: false,
        createdBy: c.user.userId,
      },
    });
    return build(modelFromRow(deps, row));
  });

  reg('post', '/recipes/match-image', { auth: 'admin' }, async (c) => {
    const b = parseWith(ImageMatchSchema, c.req.body);
    const stds = (b.ingredients ?? []).map((n) => deps.dict.resolve(n).stdName);
    const m = matchCuratedImage(b.name, stds);
    return { imageUrl: m.imageUrl, imageSource: 'CURATED' as const, matchedKeyword: m.matchedKeyword };
  });

  reg('post', '/recipes/parse-history-text', { auth: 'admin' }, async (c) => {
    const b = parseWith(ParseHistorySchema, c.req.body);
    await deps.secCheck.checkText(c.user.openid, b.rawText);
    const [curatedRows, familyRows] = await Promise.all([
      deps.db.recipe.findMany({ where: { familyId: null, deletedAt: null } }),
      deps.db.recipe.findMany({ where: { familyId: c.family.familyId, deletedAt: null }, select: { id: true, name: true } }),
    ]);
    const pdeps: ParseDeps = {
      dict: deps.dict,
      curated: new Map(curatedRows.map((r) => [r.name, modelFromRow(deps, r)])),
      family: new Map(familyRows.map((r) => [r.name, Number(r.id)])),
    };
    let items = null as ReturnType<typeof parseHistoryRules> | null;
    let aiUsed = false;
    if (deps.ai.llm.configured) {
      const raw = await deps.ai.llm.completeJson({
        system:
          '把家庭发给奶奶/阿姨的微信菜单文本拆成逐道菜。输出 {"items":[{"name":"菜名","audience":"BABY|ADULT|BOTH","mealType":"BREAKFAST|AM_SNACK|LUNCH|PM_SNACK|DINNER","ingredients":["食材"],"steps":"做法","babyPrepNotes":"括号内宝宝处理细节","isFrozenSemi":false}]}。「不用做主食」之类不是菜，不要输出。',
        user: b.rawText,
      });
      const parsed = raw ? LlmHistorySchema.safeParse(raw) : null;
      if (parsed?.success) {
        items = draftsFromLlm(parsed.data, pdeps);
        aiUsed = items.length > 0;
      }
    }
    if (!items || items.length === 0) {
      items = parseHistoryRules(b.rawText, pdeps);
      aiUsed = false;
    }
    return { items, aiUsed };
  });

  reg('post', '/recipes/batch-import', { auth: 'admin', status: 201 }, async (c) => {
    const b = parseWith(BatchImportSchema, c.req.body);
    const strategy = b.conflictStrategy ?? 'OVERWRITE';
    await deps.secCheck.checkText(c.user.openid, ...b.items.flatMap((i) => [i.name, i.steps, i.babyPrepNotes]));
    // 批内重名：后者覆盖前者（以最后一次为准）
    const byName = new Map<string, (typeof b.items)[number]>();
    for (const it of b.items) byName.set(it.name.trim(), it);
    let created = 0;
    let updated = 0;
    let skipped = b.items.length - byName.size;
    const out = [];
    for (const [name, item] of byName) {
      const data = recipeData(deps, item);
      const exist = await deps.db.recipe.findFirst({ where: { familyId: c.family.familyId, name, deletedAt: null } });
      if (exist) {
        if (strategy === 'SKIP') {
          skipped++;
          continue;
        }
        out.push(await deps.db.recipe.update({ where: { id: exist.id }, data }));
        updated++;
      } else {
        out.push(await deps.db.recipe.create({ data: { ...data, familyId: c.family.familyId, createdBy: c.user.userId } }));
        created++;
      }
    }
    const build = await recipeDtoBuilder(deps, c.family.familyId);
    return { importedCount: created + updated, createdCount: created, updatedCount: updated, skippedCount: skipped, recipes: out.map((r) => build(modelFromRow(deps, r))) };
  });
}

export { loadAccessibleRecipes };
