import { describe, expect, it } from 'vitest';
import { addDays } from '../src/lib/date';
import { createFamily, makeApp, TODAY, type Client } from './helpers/app';
import type { BuiltApp } from '../src/app';

const TOMORROW = addDays(TODAY, 1);
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=', 'base64');
const base = { targetAudience: 'BABY_ONLY', mealTypes: ['LUNCH'] };

async function curatedId(c: Client, name: string) {
  const r = await c.get(`/recipes?scope=CURATED&keyword=${encodeURIComponent(name)}&pageSize=50`);
  return r.body.data.items.find((x: any) => x.name === name).id as number;
}

describe('v1.0.1 ① 菜谱草稿条件校验（POST/PUT/batch-import）', () => {
  it('isDraft=false 严格校验；isDraft=true 允许 ingredients=[] 且 steps=""；草稿转正需补全', async () => {
    const built = await makeApp();
    const fx = await createFamily(built);
    // 正式菜谱：缺食材 / 缺做法 / 默认值均被拒绝
    const noIng = await fx.mom.post('/recipes', { ...base, name: '正式缺食材', steps: '打散鸡蛋蒸熟即可' });
    expect(noIng.status).toBe(400);
    expect(noIng.body.fieldErrors).toEqual([{ field: 'ingredients', message: '请至少添加 1 项食材' }]);
    const noSteps = await fx.mom.post('/recipes', { ...base, name: '正式缺做法', ingredients: [{ name: '鸡蛋' }] });
    expect(noSteps.status).toBe(400);
    expect(noSteps.body.fieldErrors[0]).toEqual({ field: 'steps', message: '请填写简易做法（至少 5 字）' });
    expect((await fx.mom.post('/recipes', { ...base, name: '正式短做法', ingredients: [{ name: '鸡蛋' }], steps: '短', isDraft: false })).status).toBe(400);
    expect((await fx.mom.post('/recipes', { ...base, name: '太长', ingredients: [{ name: '鸡蛋' }], steps: '长'.repeat(501), isDraft: true })).status).toBe(400);
    // 草稿：可只有菜名
    const d1 = await fx.mom.post('/recipes', { ...base, name: '外婆秘制红烧肉', isDraft: true });
    expect(d1.status, d1.raw).toBe(201);
    expect(d1.body.data).toMatchObject({ isDraft: true, ingredients: [], steps: '', name: '外婆秘制红烧肉' });
    expect((await fx.mom.get(`/recipes/${d1.body.data.id}`)).body.data.isDraft).toBe(true);
    // 草稿内部重名食材仍校验
    const dupIng = await fx.mom.post('/recipes', { ...base, name: '草稿重名食材', isDraft: true, ingredients: [{ name: '排骨' }, { name: '排骨' }] });
    expect(dupIng.status).toBe(400);
    // PUT：草稿继续放宽；转正式必须补全
    const put = await fx.mom.put(`/recipes/${d1.body.data.id}`, { ...base, name: '外婆秘制红烧肉', isDraft: true, ingredients: [{ name: '五花肉' }], steps: '' });
    expect(put.status).toBe(200);
    expect(put.body.data.ingredients).toHaveLength(1);
    const promoteBad = await fx.mom.put(`/recipes/${d1.body.data.id}`, { ...base, name: '外婆秘制红烧肉', isDraft: false, ingredients: [{ name: '五花肉' }], steps: '' });
    expect(promoteBad.status).toBe(400);
    const promote = await fx.mom.put(`/recipes/${d1.body.data.id}`, { ...base, name: '外婆秘制红烧肉', isDraft: false, ingredients: [{ name: '五花肉' }], steps: '五花肉焯水后加调料慢炖四十分钟' });
    expect(promote.status).toBe(200);
    expect(promote.body.data.isDraft).toBe(false);
    // batch-import：正式与草稿混合；正式缺项整体 400
    const mixed = await fx.mom.post('/recipes/batch-import', {
      items: [
        { ...base, name: '批量草稿A', isDraft: true },
        { ...base, name: '批量正式B', ingredients: [{ name: '鸡蛋' }], steps: '打散鸡蛋蒸熟即可' },
      ],
    });
    expect(mixed.status, mixed.raw).toBe(201);
    expect(mixed.body.data).toMatchObject({ importedCount: 2, createdCount: 2 });
    expect(mixed.body.data.recipes.find((r: any) => r.name === '批量草稿A')).toMatchObject({ isDraft: true, steps: '', ingredients: [] });
    const badBatch = await fx.mom.post('/recipes/batch-import', { items: [{ ...base, name: '批量正式C' }] });
    expect(badBatch.status).toBe(400);
    expect(badBatch.body.fieldErrors.map((f: any) => f.field)).toEqual(expect.arrayContaining(['items.0.ingredients', 'items.0.steps']));
  });

  it('草稿（含「看似完整」的草稿）不参与自动排餐、换一换、清冰箱采纳与加入菜单', async () => {
    const built = await makeApp();
    const fx = await createFamily(built);
    await fx.mom.post('/inventory/batch', { rawNames: '三文鱼', category: 'MEAT_EGG_SEAFOOD', status: 'LOW' });
    // 食材/做法齐全但标记为草稿，且命中「快没了」库存与自家菜谱加分，仍不得被排入
    const full = await fx.mom.post('/recipes', { ...base, name: '三文鱼草稿菜', mealTypes: ['LUNCH', 'DINNER'], ingredients: [{ name: '三文鱼' }], steps: '三文鱼蒸熟即可食用', isDraft: true });
    const empty = await fx.mom.post('/recipes', { ...base, name: '空草稿菜', isDraft: true });
    const g = await fx.mom.post('/menus/generate', { startDate: TODAY, days: 14 });
    expect(g.status).toBe(200);
    const dishes = g.body.data.days.flatMap((d: any) => d.meals).flatMap((m: any) => [...m.babyDishes, ...m.adultDishes]);
    expect(dishes.some((d: any) => d.recipeId === full.body.data.id || d.recipeId === empty.body.data.id)).toBe(false);
    // 换一换候选不含草稿
    const lunch = g.body.data.days[2].meals[2];
    const cands = (await fx.mom.get(`/menus/dishes/${lunch.babyDishes[1].id}/swap-candidates`)).body.data;
    expect(cands.some((c: any) => c.recipe.isDraft)).toBe(false);
    // 直接采纳/加入/换菜均 400/404，不写库
    const adopt = await fx.mom.post('/menus/fridge-clear/adopt', { planDate: TOMORROW, mealType: 'LUNCH', babyRecipeIds: [full.body.data.id] });
    expect(adopt.status).toBe(400);
    expect(adopt.body.code).toBe('RECIPE_DRAFT');
    const add = await fx.mom.post('/menus/add-recipe', { recipeId: full.body.data.id, planDate: addDays(TODAY, 30), mealType: 'LUNCH', dinerTarget: 'BABY' });
    expect(add.status).toBe(400);
    expect(add.body.code).toBe('RECIPE_DRAFT');
    expect((await fx.mom.get(`/menus/range?startDate=${addDays(TODAY, 30)}&endDate=${addDays(TODAY, 30)}`)).body.data.days[0].hasPlan).toBe(false);
    const swap = await fx.mom.post(`/menus/dishes/${lunch.babyDishes[1].id}/swap`, { newRecipeId: full.body.data.id, expectedVersion: lunch.version });
    expect(swap.status).toBe(404);
    // 草稿对象可在菜谱库列表中看到
    const list = await fx.mom.get('/recipes?scope=FAMILY');
    expect(list.body.data.items.filter((r: any) => r.isDraft)).toHaveLength(2);
  });
});

describe('v1.0.1 ② 清冰箱多餐：mealSlots / scope / 全天原子采纳', () => {
  it('recommend 返回 scope 与 mealSlots（单餐/今晚晚餐 1 个，明日全天 5 个）；全天采纳单事务写入 5 餐', async () => {
    const built = await makeApp();
    const fx = await createFamily(built);
    await fx.mom.post('/inventory/batch', { rawNames: '西兰花，土豆，排骨', category: 'FRESH_VEG', status: 'PLENTY' });
    const single = await fx.mom.post('/menus/fridge-clear/recommend', { ingredientNames: ['土豆'], scope: 'SINGLE_MEAL', targetMealType: 'LUNCH' });
    expect(single.status, single.raw).toBe(200);
    for (const o of single.body.data) {
      expect(o.scope).toBe('SINGLE_MEAL');
      expect(o.mealSlots).toHaveLength(1);
      expect(o.mealSlots[0].mealType).toBe('LUNCH');
      expect(o.mealSlots[0].babyRecipes.map((r: any) => r.id)).toEqual(o.babyRecipes.map((r: any) => r.id));
      expect(o.mealSlots[0].adultRecipes).toEqual([]);
    }
    const tonight = await fx.mom.post('/menus/fridge-clear/recommend', { ingredientNames: ['排骨', '西兰花'], scope: 'TONIGHT_DINNER_WITH_ADULT' });
    for (const o of tonight.body.data) {
      expect(o.scope).toBe('TONIGHT_DINNER_WITH_ADULT');
      expect(o.mealSlots).toHaveLength(1);
      expect(o.mealSlots[0].mealType).toBe('DINNER');
      expect(o.mealSlots[0].adultRecipes.length).toBeGreaterThan(0);
      expect(o.mealSlots[0].sharedIngredients.length).toBeGreaterThanOrEqual(1);
    }
    const full = await fx.mom.post('/menus/fridge-clear/recommend', { ingredientNames: ['西兰花', '排骨', '土豆'], scope: 'TOMORROW_FULL_DAY' });
    expect(full.status).toBe(200);
    expect(full.body.data.length).toBeGreaterThanOrEqual(1);
    const opt = full.body.data[0];
    expect(opt.scope).toBe('TOMORROW_FULL_DAY');
    expect(opt.mealSlots.map((s: any) => s.mealType)).toEqual(['BREAKFAST', 'AM_SNACK', 'LUNCH', 'PM_SNACK', 'DINNER']);
    expect(opt.mealSlots.every((s: any) => s.babyRecipes.length > 0)).toBe(true);
    expect(opt.mealSlots[4].adultRecipes.length).toBeGreaterThan(0);
    expect(opt.mealSlots.slice(0, 4).every((s: any) => s.adultRecipes.length === 0)).toBe(true);
    // 全天采纳
    const adopt = await fx.mom.post('/menus/fridge-clear/adopt', {
      planDate: TOMORROW,
      mealSlots: opt.mealSlots.map((s: any) => ({ mealType: s.mealType, babyRecipeIds: s.babyRecipes.map((r: any) => r.id), adultRecipeIds: s.adultRecipes.map((r: any) => r.id), adultIncludeStaple: s.adultIncludeStaple })),
    });
    expect(adopt.status, adopt.raw).toBe(200);
    expect(adopt.body.data.adoptedMeals).toHaveLength(5);
    expect(adopt.body.data.adoptedMeals.every((m: any) => m.planSource === 'FRIDGE_CLEAR' && m.planDate === TOMORROW)).toBe(true);
    expect(adopt.body.data.adoptedMeals[4].sharedIngredients).toEqual(opt.mealSlots[4].sharedIngredients);
    const day = (await fx.mom.get(`/menus/range?startDate=${TOMORROW}&endDate=${TOMORROW}`)).body.data.days[0];
    expect(day.meals).toHaveLength(5);
    // 再次采纳：整餐覆盖，version+1
    const again = await fx.mom.post('/menus/fridge-clear/adopt', { planDate: TOMORROW, mealSlots: [{ mealType: 'LUNCH', babyRecipeIds: [opt.mealSlots[2].babyRecipes[0].id] }] });
    expect(again.body.data.adoptedMeals).toHaveLength(1);
    expect(again.body.data.adoptedMeals[0].version).toBe(day.meals[2].version + 1);
  });

  it('原子性：全天采纳中任一餐不合规（红线/对象/重复餐次/缺参）→ 整体拒绝且一餐都不写入', async () => {
    const built = await makeApp();
    const fx = await createFamily(built, { allergens: ['鸡蛋'] });
    const d = addDays(TODAY, 5);
    const ok = await curatedId(fx.mom, '清蒸鳕鱼');
    const egg = await curatedId(fx.mom, '番茄炒蛋');
    const adultOnly = await curatedId(fx.mom, '红烧排骨');
    const bad = await fx.mom.post('/menus/fridge-clear/adopt', { planDate: d, mealSlots: [{ mealType: 'LUNCH', babyRecipeIds: [ok] }, { mealType: 'DINNER', babyRecipeIds: [egg] }] });
    expect(bad.status).toBe(422);
    expect(bad.body.code).toBe('RECIPE_REDLINE');
    const babyOnly = await curatedId(fx.mom, '清蒸三文鱼');
    const bad2 = await fx.mom.post('/menus/fridge-clear/adopt', { planDate: d, mealSlots: [{ mealType: 'LUNCH', babyRecipeIds: [ok] }, { mealType: 'DINNER', babyRecipeIds: [ok], adultRecipeIds: [babyOnly] }] });
    expect(bad2.status).toBe(400); // 大人位放入仅宝宝菜
    const bad3 = await fx.mom.post('/menus/fridge-clear/adopt', { planDate: d, mealSlots: [{ mealType: 'LUNCH', babyRecipeIds: [ok] }, { mealType: 'LUNCH', babyRecipeIds: [ok] }] });
    expect(bad3.status).toBe(400);
    const bad4 = await fx.mom.post('/menus/fridge-clear/adopt', { planDate: d, mealSlots: [{ mealType: 'LUNCH', babyRecipeIds: [adultOnly] }] });
    expect(bad4.status).toBe(400);
    const bad5 = await fx.mom.post('/menus/fridge-clear/adopt', { planDate: d });
    expect(bad5.status).toBe(400);
    expect(bad5.body.fieldErrors.map((f: any) => f.field)).toEqual(expect.arrayContaining(['mealType', 'babyRecipeIds']));
    expect((await fx.mom.get(`/menus/range?startDate=${d}&endDate=${d}`)).body.data.days[0].hasPlan).toBe(false);
    expect(await built.deps.db.mealPlan.count({ where: { familyId: BigInt(fx.familyId), planDate: new Date(`${d}T00:00:00Z`) } })).toBe(0);
  });
});

describe('v1.0.1 ③ POST /menus/add-recipe', () => {
  it('餐次不存在则初始化；晚餐重算一锅出；幂等；版本递增；买菜与转发文案同步', async () => {
    const built = await makeApp();
    const fx = await createFamily(built);
    const ribs = await curatedId(fx.mom, '清蒸排骨');
    const stew = await curatedId(fx.mom, '排骨南瓜土豆炖豆角');
    const d = addDays(TODAY, 7);
    const a = await fx.mom.post('/menus/add-recipe', { recipeId: ribs, planDate: d, mealType: 'DINNER', dinerTarget: 'BABY' });
    expect(a.status, a.raw).toBe(200);
    expect(a.body.data).toMatchObject({ planDate: d, mealType: 'DINNER', makerLabel: '阿姨制作', version: 1, planSource: 'MANUAL', sharedIngredients: [] });
    expect(a.body.data.babyDishes.map((x: any) => x.name)).toEqual(['清蒸排骨']);
    const b = await fx.mom.post('/menus/add-recipe', { recipeId: stew, planDate: d, mealType: 'DINNER', dinerTarget: 'ADULT' });
    expect(b.status, b.raw).toBe(200);
    expect(b.body.data.id).toBe(a.body.data.id);
    expect(b.body.data.version).toBe(2);
    expect(b.body.data.sharedIngredients).toEqual(['排骨']);
    expect(b.body.data.adultDishes.map((x: any) => x.name)).toEqual(['排骨南瓜土豆炖豆角']);
    // 幂等：同一菜同一对象重复加入不产生重复菜品，也不升版本
    const dup = await fx.mom.post('/menus/add-recipe', { recipeId: stew, planDate: d, mealType: 'DINNER', dinerTarget: 'ADULT' });
    expect(dup.body.data.adultDishes).toHaveLength(1);
    expect(dup.body.data.version).toBe(2);
    // 同一菜品的宝宝位与大人位是两条
    const both = await fx.mom.post('/menus/add-recipe', { recipeId: await curatedId(fx.mom, '番茄炒蛋'), planDate: d, mealType: 'DINNER', dinerTarget: 'BABY' });
    expect(both.body.data.babyDishes.map((x: any) => x.sortOrder)).toEqual([0, 1]);
    // 三端联动
    const gro = await fx.mom.get(`/groceries?startDate=${d}&endDate=${d}`);
    expect([...gro.body.data.toBuyGroups.flatMap((g: any) => g.items)].map((i: any) => i.stdName)).toEqual(expect.arrayContaining(['排骨', '南瓜']));
    const share = await fx.mom.get(`/menus/meals/${a.body.data.id}/share-text`);
    expect(share.body.data.text).toContain('食材复用：排骨宝宝饭和大人饭共用');
    // 非晚餐：早餐加宝宝菜；校验
    const br = await fx.mom.post('/menus/add-recipe', { recipeId: await curatedId(fx.mom, '牛奶燕麦粥'), planDate: d, mealType: 'BREAKFAST', dinerTarget: 'BABY' });
    expect(br.body.data).toMatchObject({ mealType: 'BREAKFAST', makerLabel: '夫妻快手', sharedIngredients: [] });
    expect((await fx.mom.post('/menus/add-recipe', { recipeId: stew, planDate: d, mealType: 'LUNCH', dinerTarget: 'ADULT' })).status).toBe(400);
    expect((await fx.mom.post('/menus/add-recipe', { recipeId: ribs, planDate: d, mealType: 'DINNER', dinerTarget: 'ADULT' })).body.code).toBe('RECIPE_NOT_APPLICABLE');
    expect((await fx.mom.post('/menus/add-recipe', { recipeId: 99999999, planDate: d, mealType: 'DINNER', dinerTarget: 'BABY' })).status).toBe(404);
    expect((await fx.mom.post('/menus/add-recipe', { recipeId: ribs, planDate: '2026-02-30', mealType: 'DINNER', dinerTarget: 'BABY' })).status).toBe(400);
    expect((await fx.mom.post('/menus/add-recipe', { recipeId: ribs, planDate: d, mealType: 'DINNER' })).status).toBe(400);
  });

  it('红线 422、他家菜谱 403、只读成员 403、并发加入不丢菜', async () => {
    const built = await makeApp();
    const A = await createFamily(built, { allergens: ['鸡蛋'] });
    const B = await createFamily(built);
    const egg = await curatedId(A.mom, '番茄炒蛋');
    const d = addDays(TODAY, 8);
    const r = await A.mom.post('/menus/add-recipe', { recipeId: egg, planDate: d, mealType: 'LUNCH', dinerTarget: 'BABY' });
    expect(r.status).toBe(422);
    expect(r.body.code).toBe('RECIPE_REDLINE');
    const priv = await B.mom.post('/recipes', { ...base, name: 'B家私房', ingredients: [{ name: '鸡肉' }], steps: '鸡肉蒸熟撕碎即可' });
    const cross = await A.mom.post('/menus/add-recipe', { recipeId: priv.body.data.id, planDate: d, mealType: 'LUNCH', dinerTarget: 'BABY' });
    expect(cross.status).toBe(403);
    expect(cross.body.code).toBe('FORBIDDEN_FAMILY');
    const ro = await A.grandma.post('/menus/add-recipe', { recipeId: await curatedId(A.mom, '清蒸鳕鱼'), planDate: d, mealType: 'LUNCH', dinerTarget: 'BABY' });
    expect(ro.status).toBe(403);
    expect(ro.body.code).toBe('FORBIDDEN_ROLE');
    // 并发
    const ids = [await curatedId(A.mom, '清蒸鳕鱼'), await curatedId(A.mom, '南瓜土豆泥'), await curatedId(A.mom, '软米饭')];
    const res = await Promise.all(ids.map((id, i) => (i % 2 ? A.dad : A.mom).post('/menus/add-recipe', { recipeId: id, planDate: addDays(TODAY, 9), mealType: 'LUNCH', dinerTarget: 'BABY' })));
    expect(res.every((x) => x.status === 200)).toBe(true);
    const lunch = (await A.mom.get(`/menus/range?startDate=${addDays(TODAY, 9)}&endDate=${addDays(TODAY, 9)}`)).body.data.days[0].meals;
    expect(lunch).toHaveLength(1);
    expect(lunch[0].babyDishes).toHaveLength(3);
  });
});

describe('v1.0.1 ④ POST /assets/upload-base64（云托管 callContainer 专用）', () => {
  const body = (over: Record<string, unknown> = {}) => ({ bizType: 'RECIPE_PHOTO', filename: 'photo.png', contentType: 'image/png', base64Data: PNG.toString('base64'), ...over });

  it('JSON Base64 上传：可带/不带 data URL 前缀；与 multipart 同一存储；公开读取；≤10MB', async () => {
    const built = await makeApp();
    const fx = await createFamily(built);
    const a = await fx.mom.post('/assets/upload-base64', body());
    expect(a.status, a.raw).toBe(201);
    expect(a.body.data).toMatchObject({ contentType: 'image/png', fileSize: PNG.length });
    expect(a.body.data.key).toMatch(/^[0-9a-f-]{36}\.png$/);
    const get = await built.app.inject({ method: 'GET', url: `/api/v1/assets/${a.body.data.key}` });
    expect(get.statusCode).toBe(200);
    expect(Buffer.compare(get.rawPayload, PNG)).toBe(0);
    const b = await fx.mom.post('/assets/upload-base64', body({ base64Data: `data:image/png;base64,${PNG.toString('base64')}` }));
    expect(b.status).toBe(201);
    expect(b.body.data.key).not.toBe(a.body.data.key);
    const wrapped = PNG.toString('base64').replace(/(.{20})/g, '$1\n');
    expect((await fx.mom.post('/assets/upload-base64', body({ base64Data: wrapped }))).status).toBe(201);
    // 大于默认 2MB JSON 上限的合法图片（路由级 bodyLimit）
    const big = Buffer.concat([PNG, Buffer.alloc(4 * 1024 * 1024, 1)]);
    const bigRes = await fx.mom.post('/assets/upload-base64', body({ base64Data: big.toString('base64') }));
    expect(bigRes.status, bigRes.raw.slice(0, 200)).toBe(201);
    expect(bigRes.body.data.fileSize).toBe(big.length);
    // 上传的图片可直接用于识图（经同一 StorageAdapter）
    const rec = await fx.mom.post('/inventory/recognize-image', { imageUrls: [a.body.data.url] });
    expect(rec.status).toBe(200);
    // JPEG
    const jpg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(64, 2)]);
    const j = await fx.mom.post('/assets/upload-base64', body({ filename: 'a.jpeg', contentType: 'image/jpeg', base64Data: jpg.toString('base64'), bizType: 'AVATAR' }));
    expect(j.status).toBe(201);
    expect(j.body.data.key.endsWith('.jpg')).toBe(true);
  });

  it('校验：非法 Base64 / 类型不一致 / 非图片内容 / 非白名单扩展 / 超 10MB / 缺字段 / 只读 403 / 未登录 401', async () => {
    const built = await makeApp();
    const fx = await createFamily(built);
    expect((await fx.mom.post('/assets/upload-base64', body({ base64Data: '@@@not-base64@@@' }))).body.code).toBe('INVALID_FILE');
    const mismatch = await fx.mom.post('/assets/upload-base64', body({ contentType: 'image/jpeg' }));
    expect(mismatch.status).toBe(400);
    expect(mismatch.body.code).toBe('INVALID_FILE_TYPE');
    expect((await fx.mom.post('/assets/upload-base64', body({ base64Data: Buffer.from('<?php echo 1;').toString('base64') }))).body.code).toBe('INVALID_FILE_TYPE');
    expect((await fx.mom.post('/assets/upload-base64', body({ filename: 'a.svg' }))).body.code).toBe('INVALID_FILE_TYPE');
    expect((await fx.mom.post('/assets/upload-base64', body({ filename: '../../etc/passwd.png' }))).status).toBe(201); // 文件名仅用于扩展名校验，落盘为随机 UUID
    expect((await fx.mom.post('/assets/upload-base64', body({ contentType: 'image/svg+xml' }))).status).toBe(400);
    expect((await fx.mom.post('/assets/upload-base64', body({ bizType: 'OTHER' }))).status).toBe(400);
    const missing = await fx.mom.post('/assets/upload-base64', { bizType: 'AVATAR' });
    expect(missing.status).toBe(400);
    expect(missing.body.fieldErrors.map((f: any) => f.field)).toEqual(expect.arrayContaining(['filename', 'contentType', 'base64Data']));
    const huge = Buffer.concat([PNG, Buffer.alloc(10 * 1024 * 1024 + 16, 3)]);
    const tooBig = await fx.mom.post('/assets/upload-base64', body({ base64Data: huge.toString('base64') }));
    expect(tooBig.status).toBe(413);
    expect(tooBig.body.code).toBe('FILE_TOO_LARGE');
    const ro = await fx.grandma.post('/assets/upload-base64', body());
    expect(ro.status).toBe(403);
    expect(ro.body.code).toBe('FORBIDDEN_ROLE');
    const anon = await built.app.inject({ method: 'POST', url: '/api/v1/assets/upload-base64', headers: { 'content-type': 'application/json' }, payload: JSON.stringify(body()) });
    expect(anon.statusCode).toBe(401);
  });

  it('内容安全：开启后上传成功即提交 mediaCheckAsync', async () => {
    const seen: string[] = [];
    const wechat: any = { jscode2session: async () => ({ openid: 'x' }), msgSecCheck: async () => ({ risky: false }), mediaCheckAsync: async (_o: string, u: string) => void seen.push(u), sendSubscribeMessage: async () => ({ ok: true }) };
    const built = await makeApp({ env: { WECHAT_SEC_CHECK_ENABLED: 'true', PUBLIC_ASSET_BASE_URL: 'https://api.example.com' }, overrides: { wechat } });
    const fx = await createFamily(built);
    const r = await fx.mom.post('/assets/upload-base64', body());
    expect(r.status).toBe(201);
    await new Promise((res) => setTimeout(res, 50));
    expect(seen).toEqual([`https://api.example.com/api/v1/assets/${r.body.data.key}`]);
  });
});

describe('v1.0.2 PUT /inventory/{id}（与 PATCH 等价，含乐观锁）', () => {
  it('PUT 切换三档状态/备注；旧 version → 409 CONFLICT_REFRESHED + latestData；PUT 与 PATCH 互相可见', async () => {
    const built = await makeApp();
    const fx = await createFamily(built);
    const it = (await fx.mom.post('/inventory/batch', { rawNames: '西兰花', category: 'FRESH_VEG' })).body.data.items[0];
    const a = await fx.mom.put(`/inventory/${it.id}`, { status: 'LOW', noteTag: '只剩半颗', expectedVersion: it.version });
    expect(a.status, a.raw).toBe(200);
    expect(a.body.data).toMatchObject({ status: 'LOW', noteTag: '只剩半颗', version: it.version + 1 });
    // 夫妻另一方用旧版本 PUT
    const stale = await fx.dad.put(`/inventory/${it.id}`, { status: 'OUT', expectedVersion: it.version });
    expect(stale.status).toBe(409);
    expect(stale.body.code).toBe('CONFLICT_REFRESHED');
    expect(stale.body.data.latestData).toMatchObject({ id: it.id, status: 'LOW', version: it.version + 1 });
    // PATCH 仍可用并与 PUT 共享版本
    const p = await fx.dad.patch(`/inventory/${it.id}`, { status: 'OUT', expectedVersion: a.body.data.version });
    expect(p.status).toBe(200);
    const stale2 = await fx.mom.put(`/inventory/${it.id}`, { status: 'PLENTY', expectedVersion: a.body.data.version });
    expect(stale2.status).toBe(409);
    expect(stale2.body.data.latestData.status).toBe('OUT');
    // 校验 / 权限 / 跨家庭
    expect((await fx.mom.put(`/inventory/${it.id}`, { status: 'LOW' })).status).toBe(400);
    expect((await fx.mom.put('/inventory/99999999', { status: 'LOW', expectedVersion: 1 })).status).toBe(404);
    const ro = await fx.grandma.put(`/inventory/${it.id}`, { status: 'LOW', expectedVersion: 3 });
    expect(ro.body.code).toBe('FORBIDDEN_ROLE');
    const other = await createFamily(built);
    const cross = await other.mom.put(`/inventory/${it.id}`, { status: 'LOW', expectedVersion: 3 });
    expect(cross.status).toBe(403);
    expect(cross.body.code).toBe('FORBIDDEN_FAMILY');
    // 并发 PUT 同一版本：仅一个成功
    const latest = (await fx.mom.get('/inventory')).body.data[0];
    const [r1, r2] = await Promise.all([
      fx.mom.put(`/inventory/${latest.id}`, { status: 'LOW', expectedVersion: latest.version }),
      fx.dad.put(`/inventory/${latest.id}`, { status: 'PLENTY', expectedVersion: latest.version }),
    ]);
    expect([r1.status, r2.status].sort()).toEqual([200, 409]);
  });
});
