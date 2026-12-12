import { describe, expect, it } from 'vitest';
import { loadPlanContext } from '../src/domain/menu/context';
import { postValidateMeal } from '../src/domain/menu/planner';
import type { PlannedMeal } from '../src/domain/menu/model';
import { addDays } from '../src/lib/date';
import { createFamily, makeApp, TODAY } from './helpers/app';

type Pools = Record<string, { baby: any[]; adult?: any[] }>;

/** 模拟「大模型」：只从 L1 候选池里按 id 挑菜，可选择性注入违规/不合规结果 */
function fakeLlm(mode: 'valid' | 'mango' | 'noShare' | 'repeat' | 'null' | 'garbage') {
  const calls: any[] = [];
  const llm = {
    configured: true,
    calls,
    async completeJson(req: { user: string }) {
      const input = JSON.parse(req.user);
      calls.push(input);
      if (mode === 'null') return null;
      if (mode === 'garbage') return { foo: 'bar' };
      const pools: Pools = input.pools;
      const dates = [...new Set(input.wanted.map((w: any) => w.date))] as string[];
      const days = dates.map((date, di) => {
        const used = new Set<number>();
        const take = (list: any[], n: number, pred: (x: any) => boolean = () => true) => {
          const out: any[] = [];
          for (const x of list) if (out.length < n && !used.has(x.id) && pred(x)) (out.push(x), used.add(x.id));
          return out;
        };
        const meals = ['BREAKFAST', 'AM_SNACK', 'LUNCH', 'PM_SNACK', 'DINNER'].map((mealType) => {
          const pool = pools[mealType]!;
          if (mealType !== 'DINNER') return { mealType, babyRecipeIds: take(pool.baby, 2).map((x) => x.id), adultRecipeIds: [] };
          let b: any;
          let a: any;
          if (mode === 'noShare') {
            b = pool.baby.find((x: any) => x.core.length > 0 && !used.has(x.id))!;
            a = pool.adult!.find((x: any) => !used.has(x.id) && !x.core.some((c: string) => b.core.includes(c)))!;
          } else {
            outer: for (const bb of pool.baby) {
              if (used.has(bb.id)) continue;
              for (const aa of pool.adult!) {
                if (!used.has(aa.id) && aa.id !== bb.id && aa.core.some((c: string) => bb.core.includes(c))) {
                  b = bb;
                  a = aa;
                  break outer;
                }
              }
            }
          }
          used.add(b.id);
          used.add(a.id);
          return { mealType, babyRecipeIds: mode === 'noShare' ? [b.id] : [b.id, ...take(pool.baby, 2, (x) => x.id !== b.id).map((x) => x.id)], adultRecipeIds: [a.id] };
        });
        if (mode === 'mango' && di === 0) meals[1] = { mealType: 'AM_SNACK', babyRecipeIds: [input.__mango], adultRecipeIds: [] } as any;
        return { date, meals };
      });
      if (mode === 'repeat' && days.length > 1) days[1]!.meals[0] = { ...days[1]!.meals[0]!, babyRecipeIds: days[0]!.meals[0]!.babyRecipeIds };
      return { days };
    },
  };
  return llm;
}

describe('L2 大模型编排 + L3 后置二次硬校验 + 确定性降级', () => {
  const vlm = { configured: false, extractProductLabels: async () => null };

  it('LLM 返回合规方案：采纳（fallbackUsed=false，plan_source=HYBRID_AI），且晚餐一锅出', async () => {
    const llm = fakeLlm('valid');
    const built = await makeApp({ overrides: { ai: { llm, vlm } as any } });
    const fx = await createFamily(built, { allergens: ['芒果'], bannedIngredients: ['苦瓜'] });
    const r = await fx.mom.post('/menus/generate', { startDate: TODAY, days: 1 });
    expect(r.status, r.raw).toBe(200);
    expect(r.body.data.fallbackUsed).toBe(false);
    expect(r.body.data.message).toContain('已生成 1 天菜单');
    expect(llm.calls).toHaveLength(1);
    // 提示词里只含候选池，不含红线食材的菜
    expect(JSON.stringify(llm.calls[0].pools)).not.toMatch(/芒果块|苦瓜/);
    const meals = r.body.data.days[0].meals;
    expect(meals.every((m: any) => m.planSource === 'HYBRID_AI')).toBe(true);
    expect(meals[4].sharedIngredients.length).toBeGreaterThanOrEqual(1);
  });

  it.each(['mango', 'noShare', 'repeat', 'null', 'garbage'] as const)('LLM 输出不合规/超时/无效（%s）→ 整体作废，降级确定性规则引擎，红线 0 漏网', async (mode) => {
    const llm = fakeLlm(mode);
    const built = await makeApp({ overrides: { ai: { llm, vlm } as any } });
    const fx = await createFamily(built, { allergens: ['芒果'], bannedIngredients: ['苦瓜'] });
    const mango = (await fx.mom.get('/recipes?scope=CURATED&keyword=芒果块')).body.data.items[0].id;
    const orig = llm.completeJson;
    llm.completeJson = async (req: any) => orig.call(llm, { user: JSON.stringify({ ...JSON.parse(req.user), __mango: mango }) });
    const days = mode === 'repeat' ? 2 : 1;
    const r = await fx.mom.post('/menus/generate', { startDate: TODAY, days });
    expect(r.status, r.raw).toBe(200);
    expect(r.body.data.fallbackUsed).toBe(true);
    expect(r.body.data.message).toBe('已为你用精选与自家菜谱完成排餐，可随时手动换一换');
    const all = r.body.data.days.flatMap((d: any) => d.meals);
    expect(all.every((m: any) => m.planSource === 'RULE_FALLBACK')).toBe(true);
    expect(JSON.stringify(all)).not.toMatch(/芒果|苦瓜/);
    for (const d of r.body.data.days) expect(d.meals[4].sharedIngredients.length).toBeGreaterThanOrEqual(1);
  });

  it('L3：对排好的菜逐食材（含别名）复验，命中过敏原/宝宝绝对不吃的菜被剔除（大人专属菜不受宝宝绝对不吃约束）并重算共用食材', async () => {
    const built = await makeApp();
    const fx = await createFamily(built, { allergens: ['鸡蛋'], bannedIngredients: ['西兰花'] });
    const ctx = await loadPlanContext(built.deps, BigInt(fx.familyId), TODAY);
    const byName = (n: string) => {
      // 不经过 L1 候选池：直接从全库取（含违规菜）
      return [...ctx.recipeById.values()].find((r) => r.name === n) ?? built.deps.db.recipe.findFirstOrThrow({ where: { name: n, familyId: null } });
    };
    void byName;
    // 违规菜不在 L1 候选池，需从数据库直取并建模
    const { toRecipeModel } = await import('../src/domain/recipe');
    const raw = async (n: string) => toRecipeModel(await built.deps.db.recipe.findFirstOrThrow({ where: { name: n, familyId: null } }), built.deps.dict);
    const pancake = await raw('时蔬鸡蛋饼'); // 含鸡蛋（过敏原）+ 西兰花（拉黑）
    const ribs = await raw('清蒸排骨');
    const adult = await raw('蒜蓉西兰花炒虾仁'); // 大人专属菜含西兰花（宝宝绝对不吃不约束大人专属菜）
    const fish = await raw('清蒸鳕鱼');
    const meal: PlannedMeal = {
      date: TODAY,
      mealType: 'DINNER',
      makerLabel: '阿姨制作',
      adultIncludeStaple: false,
      sharedIngredients: ['排骨', '西兰花'],
      baby: [pancake, ribs, fish].map((recipe) => ({ recipe, target: 'BABY' as const, hiddenMatched: [] })),
      adult: [{ recipe: adult, target: 'ADULT', hiddenMatched: [] }],
    };
    const { meal: out, removed } = postValidateMeal(ctx, meal);
    expect(removed.map((r) => r.name)).toEqual(['时蔬鸡蛋饼']);
    expect(removed.find((r) => r.name === '时蔬鸡蛋饼')!.reasons).toEqual(expect.arrayContaining(['过敏原:鸡蛋', '绝对不吃:西兰花']));
    expect(out.baby.map((d) => d.recipe.name)).toEqual(['清蒸排骨', '清蒸鳕鱼']);
    expect(out.adult.map((d) => d.recipe.name)).toEqual(['蒜蓉西兰花炒虾仁']);
    // 一锅出菜（ONE_POT_BOTH）出现在大人侧仍受宝宝绝对不吃约束
    const onePotAdult = { ...adult, targetAudience: 'ONE_POT_BOTH' as const };
    expect(postValidateMeal(ctx, { ...meal, baby: [], adult: [{ recipe: onePotAdult, target: 'ADULT', hiddenMatched: [] }] }).removed).toHaveLength(1);
    // 别名也被识别：「有机西兰花」「西蓝花」解析为西兰花后同样命中（宝宝菜/一锅出菜）
    const alias = { ...onePotAdult, ingredients: [{ ...adult.ingredients[0]!, name: '有机西蓝花', stdName: '有机西蓝花' }], name: '改名菜' };
    expect(postValidateMeal(ctx, { ...meal, baby: [], adult: [{ recipe: alias as any, target: 'ADULT', hiddenMatched: [] }] }).removed).toHaveLength(1);
    const aliasBaby = { ...adult, targetAudience: 'BABY_ONLY' as const, ingredients: alias.ingredients, name: '改名菜' };
    expect(postValidateMeal(ctx, { ...meal, baby: [{ recipe: aliasBaby as any, target: 'BABY', hiddenMatched: [] }], adult: [] }).removed).toHaveLength(1);
    // 过敏原仍覆盖大人专属菜：「鲜鸡蛋」经别名解析为鸡蛋
    const eggAdult = { ...adult, ingredients: [{ ...adult.ingredients[0]!, name: '鲜鸡蛋', stdName: '鲜鸡蛋' }], name: '大人蛋菜' };
    expect(postValidateMeal(ctx, { ...meal, baby: [], adult: [{ recipe: eggAdult as any, target: 'ADULT', hiddenMatched: [] }] }).removed).toHaveLength(1);
    void addDays;
  });
});
