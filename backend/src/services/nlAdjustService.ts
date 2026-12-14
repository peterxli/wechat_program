import { z } from 'zod';
import type { AppDeps, FamilyCtx } from '../context';
import { signJwt, verifyJwt } from '../lib/jwt';
import { DINER_TARGETS, FLAVOR_TAGS, MEAL_TYPES, type DinerTarget, type MealType } from '../domain/constants';
import { computeGrocery } from '../domain/groceryCore';
import { loadInventory, loadPlanContext, type PlanContext } from '../domain/menu/context';
import { computeShared, snapshotOf, type PlannedDish } from '../domain/menu/model';
import { scoreRecipe, safePool, Usage } from '../domain/menu/planner';
import { parseInstruction, type NlOp } from '../domain/nlParser';
import { toRecipeModel, audienceOk, type RecipeModel } from '../domain/recipe';
import { buildRestriction } from '../domain/safety';
import { E } from '../errors';
import { addDays, fromDbDate, monthDay, weekdayLabel, type DateStr } from '../lib/date';
import { applyDishChanges, modelFromDish } from './menuEdit';
import { fetchMealRows, mealPlanDto, type DishRow, type MealRow } from './menuDto';
import { needsFromMeals } from './groceryService';
import { mealDto, usageFromRows } from './menuService';

interface DraftDish {
  dishId: bigint | null; // 已存在菜品 id；新增为 null
  recipe: RecipeModel;
  target: DinerTarget;
  sortOrder: number;
  hiddenMatched: string[];
  row?: DishRow;
}

interface DraftMeal {
  row: MealRow;
  date: DateStr;
  mealType: MealType;
  dishes: DraftDish[];
  removed: bigint[];
  adultIncludeStaple: boolean;
  touched: boolean;
}

const LlmOpsSchema = z.object({
  ops: z.array(
    z.discriminatedUnion('kind', [
      z.object({ kind: z.literal('STAPLE'), date: z.string(), on: z.boolean() }),
      z.object({ kind: z.literal('ADD_DISH'), date: z.string(), meal: z.enum(MEAL_TYPES), target: z.enum(DINER_TARGETS), keyword: z.string().min(1) }),
      z.object({ kind: z.literal('REPLACE'), date: z.string(), meal: z.enum(MEAL_TYPES).nullable(), target: z.enum(DINER_TARGETS).nullable(), from: z.string().min(1), to: z.string().nullable() }),
      z.object({ kind: z.literal('FLAVOR'), date: z.string(), meal: z.enum(MEAL_TYPES), tag: z.enum(FLAVOR_TAGS) }),
    ]),
  ),
  summary: z.string().optional(),
});

function previewSecret(deps: AppDeps): string {
  const s = deps.config.PREVIEW_TOKEN_SECRET || deps.config.JWT_SECRET;
  if (s) return s;
  // 未配置密钥：进程级随机密钥（单实例有效；多实例生产部署请配置 PREVIEW_TOKEN_SECRET 或 JWT_SECRET）
  return (globalThis as { __previewSecret?: string }).__previewSecret ??= `${Math.random().toString(36)}${Date.now()}${Math.random().toString(36)}`.padEnd(32, 'x');
}

const sumDish = (ds: DraftDish[]) => ds.map((d) => d.recipe.name).join('、');

function summarize(dishes: Array<{ target: DinerTarget; name: string }>, meal: MealType, staple: boolean): string {
  const b = dishes.filter((d) => d.target === 'BABY').map((d) => d.name).join('、');
  const a = dishes.filter((d) => d.target === 'ADULT').map((d) => d.name).join('、');
  const parts = [] as string[];
  if (b) parts.push(`宝宝：${b}`);
  if (meal === 'DINNER') parts.push(`大人：${a || '（无）'}${staple ? '' : '（不用做主食）'}`);
  return parts.join('；');
}

export async function previewNlAdjust(deps: AppDeps, fam: FamilyCtx, instruction: string, contextDate: DateStr | null | undefined, today: DateStr) {
  await deps.secCheck.checkText(fam.openid, instruction);
  // 1) 意图解析：LLM 优先，失败/未配置 → 确定性中文规则兜底
  let ops: NlOp[] = [];
  let summaryLines: string[] = [];
  let llmUsed = false;
  if (deps.ai.llm.configured) {
    const raw = await deps.ai.llm.completeJson({
      system:
        '把家庭用户对菜单的大白话调整解析成结构化操作。操作类型：STAPLE(大人是否做主食，on:true/false)、ADD_DISH(加一道菜 keyword)、REPLACE(把 from 食材/菜换成 to，to 可为空表示自动选择替代)、FLAVOR(大人口味 tag: HOME_LIGHT|MILD_SPICY|SOUR_SPICY|BRAISED|WARM_SOUP)。日期用 YYYY-MM-DD。输出 {"ops":[...],"summary":"一句话"}。',
      user: JSON.stringify({ instruction, today, contextDate: contextDate ?? null }),
    });
    const parsed = raw ? LlmOpsSchema.safeParse(raw) : null;
    if (parsed?.success && parsed.data.ops.length > 0 && parsed.data.ops.every((o) => /^\d{4}-\d{2}-\d{2}$/.test(o.date))) {
      ops = parsed.data.ops as NlOp[];
      summaryLines = [parsed.data.summary ?? '已按你的要求解析调整内容'];
      llmUsed = true;
    }
  }
  if (!llmUsed) {
    const r = parseInstruction(instruction, today, contextDate);
    ops = r.ops;
    summaryLines = r.summary;
  }

  const ctx = await loadPlanContext(deps, fam.familyId, today);
  const dates = [...new Set(ops.map((o) => o.date))].sort();
  const notes: string[] = [];
  const empty = { previewToken: '', parsedIntentSummary: '', fallbackUsed: !llmUsed, diffs: [] as unknown[] };
  if (dates.length === 0) {
    return { ...empty, previewToken: signToken(deps, fam, []), parsedIntentSummary: `没有识别出可调整的内容。${summaryLines.join('；')}` };
  }
  const rows = await fetchMealRows(deps.db, fam.familyId, dates[0]!, dates[dates.length - 1]!);
  const around = await fetchMealRows(deps.db, fam.familyId, addDays(dates[0]!, -3), addDays(dates[dates.length - 1]!, 3));
  const inv = await loadInventory(deps, fam.familyId);
  const drafts = new Map<string, DraftMeal>();
  const draftOf = (date: DateStr, meal: MealType): DraftMeal | null => {
    const key = `${date}|${meal}`;
    if (drafts.has(key)) return drafts.get(key)!;
    const row = rows.find((r) => fromDbDate(r.planDate) === date && r.mealType === meal);
    if (!row) return null;
    const d: DraftMeal = {
      row,
      date,
      mealType: meal,
      removed: [],
      adultIncludeStaple: row.adultIncludeStaple,
      touched: false,
      dishes: row.dishes.map((x) => ({ dishId: x.id, recipe: modelFromDish(deps, x, meal), target: x.dinerTarget as DinerTarget, sortOrder: x.sortOrder, hiddenMatched: Array.isArray(x.hiddenMatchedJson) ? (x.hiddenMatchedJson as string[]) : [], row: x })),
    };
    drafts.set(key, d);
    return d;
  };
  const usageFor = (d: DraftMeal) => {
    const u = usageFromRows(around, { skip: (date, meal) => date === d.date && meal === d.mealType });
    for (const x of d.dishes) if (x.recipe.id > 0) u.add({ date: d.date, mealType: d.mealType, recipeId: x.recipe.id, target: x.target, frozen: x.recipe.isFrozenSemi, groups: [...x.recipe.groups] });
    return u;
  };

  const seqChanges: Array<{ date: DateStr; meal: MealType; before: string; touchedAfter: () => string }> = [];
  const touchOrder: string[] = [];
  const beforeSummary = new Map<string, string>();
  const markTouched = (d: DraftMeal) => {
    const key = `${d.date}|${d.mealType}`;
    if (!beforeSummary.has(key)) {
      beforeSummary.set(key, summarize(d.row.dishes.map((x) => ({ target: x.dinerTarget as DinerTarget, name: modelFromDish(deps, x, d.mealType).name })), d.mealType, d.row.adultIncludeStaple));
      touchOrder.push(key);
    }
    d.touched = true;
  };
  void seqChanges;

  const pickNew = (d: DraftMeal, target: DinerTarget, filter: (r: RecipeModel) => boolean, preferShare: boolean, exclude: Set<number>, replacing?: DraftDish): RecipeModel | null => {
    const usage = usageFor(d);
    const taken = new Set<number>([...exclude, ...d.dishes.map((x) => x.recipe.id)]);
    const pool = safePool(ctx, d.mealType, target, d.date, (r) => !taken.has(r.id) && filter(r));
    const others = d.dishes.filter((x) => x !== replacing);
    let best: RecipeModel | null = null;
    let bestScore = -Infinity;
    for (const level of [3, 2, 1]) {
      for (const r of pool) {
        if (!usage.available(r, d.date, level)) continue;
        let s = scoreRecipe(ctx, r, target, d.mealType, d.date, { preferInventory: true, seed: `nl|${d.date}`, usage });
        if (preferShare && d.mealType === 'DINNER') {
          const baby = [...others.filter((x) => x.target === 'BABY').map((x) => x.recipe), ...(target === 'BABY' ? [r] : [])];
          const adult = [...others.filter((x) => x.target === 'ADULT').map((x) => x.recipe), ...(target === 'ADULT' ? [r] : [])];
          s += computeShared(baby, adult, deps.dict).length > 0 ? 40 : -40;
        }
        if (s > bestScore) {
          best = r;
          bestScore = s;
        }
      }
      if (best) break;
    }
    return best;
  };

  const addDish = (d: DraftMeal, r: RecipeModel, target: DinerTarget, replaceAt?: DraftDish) => {
    const v = ctx.verdict(r, target, d.date);
    const nd: DraftDish = { dishId: null, recipe: r, target, sortOrder: replaceAt?.sortOrder ?? Math.max(-1, ...d.dishes.filter((x) => x.target === target).map((x) => x.sortOrder)) + 1, hiddenMatched: target === 'BABY' ? v.hiddenMatched : [] };
    if (replaceAt) {
      if (replaceAt.dishId) d.removed.push(replaceAt.dishId);
      d.dishes = d.dishes.filter((x) => x !== replaceAt);
    }
    d.dishes.push(nd);
  };

  for (const op of ops) {
    if (op.kind === 'STAPLE') {
      const d = draftOf(op.date, 'DINNER');
      if (!d) {
        notes.push(`${monthDay(op.date)}还没有晚餐菜单，已忽略主食调整`);
        continue;
      }
      if (!op.on) {
        const hasAdultStaple = d.dishes.some((x) => x.target === 'ADULT' && x.recipe.role === 'STAPLE');
        if (!d.adultIncludeStaple && !hasAdultStaple) {
          notes.push(`${monthDay(op.date)}晚餐大人本就不用做主食，未做变更`);
          continue;
        }
        markTouched(d);
        for (const x of [...d.dishes]) {
          if (x.target === 'ADULT' && x.recipe.role === 'STAPLE') {
            if (x.dishId) d.removed.push(x.dishId);
            d.dishes = d.dishes.filter((y) => y !== x);
          }
        }
        d.adultIncludeStaple = false;
      } else {
        const hasAdultStaple = d.dishes.some((x) => x.target === 'ADULT' && x.recipe.role === 'STAPLE');
        if (d.adultIncludeStaple && hasAdultStaple) {
          notes.push(`${monthDay(op.date)}晚餐大人本就含主食，未做变更`);
          continue;
        }
        markTouched(d);
        d.adultIncludeStaple = true;
        if (!hasAdultStaple) {
          const s = pickNew(d, 'ADULT', (r) => r.role === 'STAPLE', false, new Set());
          if (s) addDish(d, s, 'ADULT');
        }
      }
    } else if (op.kind === 'ADD_DISH') {
      const d = draftOf(op.date, op.meal);
      if (!d) {
        notes.push(`${monthDay(op.date)}还没有${op.meal === 'DINNER' ? '晚餐' : '该餐'}菜单，已忽略加菜`);
        continue;
      }
      if (op.target === 'ADULT' && d.mealType !== 'DINNER') {
        notes.push('大人菜仅可加入晚餐');
        continue;
      }
      const kw = op.keyword.trim();
      const kwStd = deps.dict.findInText(kw);
      const match = (r: RecipeModel): number => {
        if (r.name === kw) return 4;
        if (r.name.includes(kw) || (kw.length >= 3 && kw.includes(r.name))) return 3;
        if (kwStd.length > 0 && kwStd.every((s) => r.stdSet.has(s))) return 2;
        if (/时蔬|蔬菜|青菜|素菜/.test(kw) && r.role === 'VEG_EGG' && r.coreStd.length > 0) return 1;
        return 0;
      };
      const all = ctx.recipes.filter((r) => audienceOk(r, op.target) && r.mealTypes.includes(d.mealType) && match(r) > 0 && !d.dishes.some((x) => x.recipe.id === r.id));
      const safe = all.filter((r) => ctx.verdict(r, op.target, d.date).ok);
      if (safe.length === 0) {
        notes.push(all.length > 0 ? `「${kw}」命中饮食红线，未加入` : `菜谱库中没有找到「${kw}」，未加入`);
        continue;
      }
      markTouched(d);
      const usage = usageFor(d);
      const best = safe.sort((a, b) => match(b) - match(a) || scoreRecipe(ctx, b, op.target, d.mealType, d.date, { preferInventory: true, seed: 'nl', usage }) - scoreRecipe(ctx, a, op.target, d.mealType, d.date, { preferInventory: true, seed: 'nl', usage }))[0]!;
      addDish(d, best, op.target);
    } else if (op.kind === 'REPLACE') {
      const fromR = op.from ? buildRestriction(op.from, deps.dict) : null;
      const toStd = op.to ? deps.dict.resolve(op.to).stdName : null;
      const targets: Array<DraftMeal> = [];
      const mealsToCheck = op.meal ? [op.meal] : [...MEAL_TYPES];
      for (const m of mealsToCheck) {
        const d = draftOf(op.date, m);
        if (d) targets.push(d);
      }
      let hit = 0;
      const hasTo = (r: RecipeModel) => !toStd || r.stdSet.has(toStd) || r.ingredients.some((i) => (op.to ? i.name.includes(op.to) : false)) || (op.to ? r.name.includes(op.to) : false);
      for (const d of targets) {
        const scoped = d.dishes.filter((y) => (op.target ? y.target === op.target : true));
        const candidatesToReplace = fromR
          ? scoped.filter((x) => x.recipe.ingredients.some((i) => fromR.matchIngredient(i)) || x.recipe.name.includes(op.from))
          : scoped.length
            ? [scoped.find((x) => x.recipe.role === 'PROTEIN') ?? scoped.find((x) => x.recipe.role !== 'STAPLE' && x.recipe.role !== 'FRUIT') ?? scoped[0]!]
            : [];
        for (const x of candidatesToReplace) {
          hit++;
          const notFrom = (r: RecipeModel) => !fromR || (!r.ingredients.some((i) => fromR.matchIngredient(i)) && !r.name.includes(op.from));
          let rep = pickNew(d, x.target, (r) => r.role === x.recipe.role && hasTo(r) && notFrom(r), true, new Set(), x);
          if (!rep && op.to) rep = pickNew(d, x.target, (r) => hasTo(r) && notFrom(r) && r.role !== 'STAPLE' && r.role !== 'FRUIT', true, new Set(), x);
          if (!rep && op.to) rep = pickNew(d, x.target, (r) => hasTo(r) && notFrom(r), true, new Set(), x);
          if (!rep && !op.to) rep = pickNew(d, x.target, (r) => notFrom(r) && r.role === x.recipe.role, true, new Set(), x);
          if (!rep) {
            notes.push(`没有找到同时满足「${op.to ?? '安全替代'}」且合规的菜替换「${x.recipe.name}」`);
            continue;
          }
          markTouched(d);
          addDish(d, rep, x.target, x);
        }
      }
      if (hit === 0) notes.push(op.from ? `${monthDay(op.date)}的菜单里没有找到含「${op.from}」的菜` : `${monthDay(op.date)}还没有对应餐次的菜单`);
    } else if (op.kind === 'FLAVOR') {
      const d = draftOf(op.date, op.meal);
      if (!d || d.mealType !== 'DINNER') {
        notes.push(`${monthDay(op.date)}还没有晚餐菜单，已忽略口味调整`);
        continue;
      }
      const adultDishes = d.dishes.filter((x) => x.target === 'ADULT' && x.recipe.role !== 'STAPLE');
      if (adultDishes.some((x) => x.recipe.flavorTags.includes(op.tag))) {
        continue; // 已满足
      }
      let bestPair: { x: DraftDish; r: RecipeModel; s: number } | null = null;
      for (const x of adultDishes) {
        const rep = pickNew(d, 'ADULT', (r) => r.flavorTags.includes(op.tag) && r.role !== 'STAPLE' && (r.role === x.recipe.role || r.role === 'VEG_EGG' || r.role === 'PROTEIN'), true, new Set(), x);
        if (!rep) continue;
        const baby = d.dishes.filter((y) => y.target === 'BABY').map((y) => y.recipe);
        const adult = d.dishes.filter((y) => y.target === 'ADULT' && y !== x).map((y) => y.recipe).concat(rep);
        const s = (computeShared(baby, adult, deps.dict).length > 0 ? 100 : 0) + (rep.role === x.recipe.role ? 10 : 0);
        if (!bestPair || s > bestPair.s) bestPair = { x, r: rep, s };
      }
      if (!bestPair) {
        notes.push('没有找到符合该口味且合规的大人菜，保持原菜单');
        continue;
      }
      markTouched(d);
      addDish(d, bestPair.r, 'ADULT', bestPair.x);
    }
  }

  // 2) 产出 Diff（含买菜增减，按日期顺序累计）
  const touched = touchOrder.map((k) => drafts.get(k)!);
  const dayNeeds = (date: DateStr, override?: DraftMeal[]) => {
    const rowsOfDay = rows.filter((r) => fromDbDate(r.planDate) === date);
    const fake = rowsOfDay.map((r) => {
      const dm = override?.find((o) => o.row.id === r.id);
      return dm ? fakeRow(dm) : r;
    });
    return needsFromMeals(fake, deps);
  };
  const toBuySet = (date: DateStr, override?: DraftMeal[]) => new Set(computeGrocery(dayNeeds(date, override), inv, deps.dict).toBuy.map((i) => i.stdName));
  const diffs = [];
  const applied: DraftMeal[] = [];
  const changesForToken: ChangeToken[] = [];
  for (const d of touched) {
    const before = toBuySet(d.date, applied);
    applied.push(d);
    const after = toBuySet(d.date, applied);
    const fake = fakeRow(d);
    const afterShared = d.mealType === 'DINNER' ? computeShared(d.dishes.filter((x) => x.target === 'BABY').map((x) => x.recipe), d.dishes.filter((x) => x.target === 'ADULT').map((x) => x.recipe), deps.dict) : [];
    fake.sharedIngredientsJson = afterShared;
    const afterMeal = mealPlanDto(fake, new Map([...inv.entries()].map(([k, v]) => [k, { status: v.status }])), deps.dict);
    diffs.push({
      planDate: d.date,
      mealType: d.mealType,
      beforeSummary: beforeSummary.get(`${d.date}|${d.mealType}`)!,
      afterSummary: summarize(d.dishes.map((x) => ({ target: x.target, name: x.recipe.name })), d.mealType, d.adultIncludeStaple),
      afterMeal,
      addedGroceries: [...after].filter((s) => !before.has(s)),
      removedGroceries: [...before].filter((s) => !after.has(s)),
    });
    changesForToken.push({
      mealPlanId: Number(d.row.id),
      expectedVersion: d.row.version,
      remove: d.removed.map(Number),
      add: d.dishes.filter((x) => x.dishId === null).map((x) => ({ recipeId: x.recipe.id, target: x.target, sortOrder: x.sortOrder })),
      staple: d.mealType === 'DINNER' ? d.adultIncludeStaple : null,
    });
  }
  const parsed = [...summaryLines, ...notes].filter(Boolean).join('；');
  void sumDish;
  return {
    previewToken: signToken(deps, fam, changesForToken),
    parsedIntentSummary: parsed || '已解析调整意图',
    fallbackUsed: !llmUsed,
    diffs,
  };
}

interface ChangeToken {
  mealPlanId: number;
  expectedVersion: number;
  remove: number[];
  add: Array<{ recipeId: number; target: DinerTarget; sortOrder: number }>;
  staple: boolean | null;
}

function signToken(deps: AppDeps, fam: FamilyCtx, changes: ChangeToken[]): string {
  return signJwt({ sub: `nl:${fam.familyId}:${fam.userId}`, changes }, previewSecret(deps), 15 * 60, deps.clock().getTime()).token;
}

/** 用于 Diff 展示的临时 MealRow（草稿菜品不落库，新菜 id=0） */
function fakeRow(d: DraftMeal): MealRow {
  const dishes = d.dishes.map((x, i) => {
    if (x.row) return x.row;
    return {
      id: 0n,
      familyId: d.row.familyId,
      mealPlanId: d.row.id,
      recipeId: BigInt(x.recipe.id),
      dinerTarget: x.target,
      sortOrder: x.sortOrder ?? i,
      dishSnapshotJson: snapshotOf(x.recipe) as unknown as object,
      hiddenMatchedJson: x.hiddenMatched,
      conflictReasonsJson: [] as string[],
      createdAt: new Date(0),
      feedbacks: [],
    };
  });
  return { ...d.row, adultIncludeStaple: d.adultIncludeStaple, dishes: dishes as unknown as MealRow['dishes'] };
}

export async function applyNlAdjust(deps: AppDeps, fam: FamilyCtx, token: string, today: DateStr) {
  const payload = verifyJwt(token, previewSecret(deps), deps.clock().getTime());
  if (!payload || payload.sub !== `nl:${fam.familyId}:${fam.userId}`) throw E.bad('PREVIEW_TOKEN_INVALID', '预览已失效，请重新输入调整内容', 400);
  const changes = (payload.changes as ChangeToken[]) ?? [];
  const ctx = await loadPlanContext(deps, fam.familyId, today);
  // 先全部校验再落库：任一道新菜不合规则整体拒绝
  const prepared: Array<{ ch: ChangeToken; add: Array<{ pd: PlannedDish; sortOrder: number }>; date: DateStr }> = [];
  for (const ch of changes) {
    const meal = await deps.db.mealPlan.findUnique({ where: { id: BigInt(ch.mealPlanId) } });
    if (!meal) throw E.notFound('餐次不存在');
    if (meal.familyId !== fam.familyId) throw E.forbiddenFamily();
    const date = fromDbDate(meal.planDate);
    const add: Array<{ pd: PlannedDish; sortOrder: number }> = [];
    for (const a of ch.add) {
      const r = ctx.recipeById.get(a.recipeId);
      if (!r) throw E.bad('RECIPE_NOT_AVAILABLE', '预览中的菜谱已不可用，请重新调整', 409);
      const v = ctx.verdict(r, a.target, date);
      if (!v.ok) throw E.bad('RECIPE_REDLINE', `「${r.name}」命中饮食红线，不能应用`, 422);
      add.push({ pd: { recipe: r, target: a.target, hiddenMatched: a.target === 'BABY' ? v.hiddenMatched : [] }, sortOrder: a.sortOrder });
    }
    prepared.push({ ch, add, date });
  }
  const out = [];
  for (const p of prepared) {
    await applyDishChanges(
      deps,
      fam,
      BigInt(p.ch.mealPlanId),
      { removeDishIds: p.ch.remove.map((x) => BigInt(x)), add: p.add, ...(p.ch.staple !== null ? { adultIncludeStaple: p.ch.staple } : {}), source: 'MANUAL' },
      p.ch.expectedVersion,
    );
    out.push(await mealDto(deps, fam.familyId, BigInt(p.ch.mealPlanId)));
  }
  return out;
}

export { toRecipeModel, weekdayLabel };
