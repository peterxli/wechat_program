import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { addDays } from '../src/lib/date';
import { createFamily, makeApp, TODAY, type Client } from './helpers/app';
import type { BuiltApp } from '../src/app';

const REAL_DINNER = `宝宝饭：奶香黑芝麻馒头、清蒸排骨、时蔬鸡蛋饼（菠菜 + 西兰花焯水切碎，胡萝卜擦丝焯水，再放点脱皮玉米粒）、黄瓜鸡蛋汤
大人饭：不用做主食；排骨南瓜土豆炖豆角；蒜蓉西兰花炒虾仁`;

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=', 'base64');
const JPG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(32, 1)]);

function multipart(parts: Array<{ name: string; value?: string; filename?: string; buf?: Buffer; type?: string }>) {
  const boundary = '----bmtest';
  const chunks: Buffer[] = [];
  for (const p of parts) {
    if (p.buf) chunks.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${p.name}"; filename="${p.filename}"\r\nContent-Type: ${p.type ?? 'application/octet-stream'}\r\n\r\n`), p.buf, Buffer.from('\r\n'));
    else chunks.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${p.name}"\r\n\r\n${p.value}\r\n`));
  }
  chunks.push(Buffer.from(`--${boundary}--\r\n`));
  return { payload: Buffer.concat(chunks), contentType: `multipart/form-data; boundary=${boundary}` };
}

async function upload(built: BuiltApp, c: Client, file: { name: string; buf: Buffer }, bizType = 'RECIPE_PHOTO') {
  const m = multipart([{ name: 'bizType', value: bizType }, { name: 'file', filename: file.name, buf: file.buf }]);
  const res = await built.app.inject({ method: 'POST', url: '/api/v1/assets/upload', headers: { 'x-dev-openid': c.openid, 'content-type': m.contentType }, payload: m.payload });
  return { status: res.statusCode, body: JSON.parse(res.body) };
}

describe('菜谱库', () => {
  it('新增/编辑/逻辑删除自家菜谱；校验（菜名必填且库内唯一、食材重复、做法≥5字）；食材标准化与自动配图', async () => {
    const built = await makeApp();
    const fx = await createFamily(built);
    const good = {
      name: '奶奶拿手排骨汤',
      targetAudience: 'ONE_POT_BOTH',
      mealTypes: ['LUNCH', 'DINNER'],
      ingredients: [{ name: '猪肋排', amount: '300g' }, { name: '有机西兰花' }, { name: '脱皮玉米粒', amount: '少许' }],
      steps: '排骨焯水后小火慢炖四十分钟',
      babyPrepNotes: '捞出排骨去骨撕小块',
      supportsHiddenVeg: true,
    };
    const c = await fx.mom.post('/recipes', good);
    expect(c.status, c.raw).toBe(201);
    const r = c.body.data;
    expect(r.isFamilyCustom).toBe(true);
    expect(r.imageSource).toBe('CURATED');
    expect(r.imageUrl).toMatch(/^\/api\/v1\/assets\/curated\/.+\.svg$/);
    expect(r.ingredients.map((i: any) => [i.name, i.stdName])).toEqual([['猪肋排', '排骨'], ['有机西兰花', '西兰花'], ['脱皮玉米粒', '玉米粒']]);
    expect(r.ingredients[0]).toMatchObject({ storageCategory: 'MEAT_EGG_SEAFOOD', nutritionGroup: 'RED_MEAT' });
    expect(r.minAgeMonths).toBe(12);
    expect(r.cookMinutes).toBe(20);
    expect(r.makerStyles).toEqual(['GRANDMA_HOME', 'AUNTIE_DINNER']);
    // 校验
    const bad = await fx.mom.post('/recipes', { ...good, name: '', ingredients: [{ name: '排骨' }, { name: '排骨' }], steps: '短' });
    expect(bad.status).toBe(400);
    expect(bad.body.code).toBe('VALIDATION_ERROR');
    const msgs = bad.body.fieldErrors.map((f: any) => f.message);
    expect(msgs).toEqual(expect.arrayContaining(['请填写菜名', '请填写简易做法（至少 5 字）']));
    const dupIng = await fx.mom.post('/recipes', { ...good, name: '重复食材菜', ingredients: [{ name: '排骨' }, { name: ' 排骨 ' }] });
    expect(dupIng.status).toBe(400);
    expect(dupIng.body.fieldErrors[0]).toEqual({ field: 'ingredients.1.name', message: '食材「排骨」重复，请合并为一行' });
    const dupName = await fx.mom.post('/recipes', good);
    expect(dupName.status).toBe(400);
    expect(dupName.body.fieldErrors[0].message).toBe('我家菜谱库已有「奶奶拿手排骨汤」，请修改菜名或直接编辑原菜谱');
    const longIng = await fx.mom.post('/recipes', { ...good, name: '长食材名', ingredients: [{ name: '一二三四五六七八九十一二三四五六' }] });
    expect(longIng.body.fieldErrors[0].message).toBe('食材名不能超过 15 字');
    const noIng = await fx.mom.post('/recipes', { ...good, name: '无食材', ingredients: [] });
    expect(noIng.body.fieldErrors[0].message).toBe('请至少添加 1 项食材');
    // 编辑
    const up = await fx.mom.put(`/recipes/${r.id}`, { ...good, steps: '排骨焯水后小火慢炖一小时更软烂', imageUrl: '/api/v1/assets/curated/ribs.svg', imageSource: 'USER_PHOTO' });
    expect(up.status).toBe(200);
    expect(up.body.data.steps).toContain('一小时');
    expect(up.body.data.imageSource).toBe('USER_PHOTO');
    // 精选库菜谱不可编辑/删除
    const curated = (await fx.mom.get('/recipes?scope=CURATED&keyword=清蒸排骨')).body.data.items[0];
    expect(curated.isFamilyCustom).toBe(false);
    expect((await fx.mom.put(`/recipes/${curated.id}`, good)).status).toBe(403);
    expect((await fx.mom.del(`/recipes/${curated.id}`)).status).toBe(403);
    // 逻辑删除不影响历史排餐快照/周回顾
    await fx.mom.post('/menus/fridge-clear/adopt', { planDate: TODAY, mealType: 'LUNCH', babyRecipeIds: [r.id] });
    const del = await fx.mom.del(`/recipes/${r.id}`);
    expect(del.status).toBe(200);
    expect((await fx.mom.get(`/recipes/${r.id}`)).status).toBe(404);
    expect((await fx.mom.get('/recipes?scope=FAMILY')).body.data.items).toEqual([]);
    const day = (await fx.mom.get(`/menus/range?startDate=${TODAY}&endDate=${TODAY}`)).body.data.days[0];
    expect(day.meals[0].babyDishes[0].name).toBe('奶奶拿手排骨汤');
    expect(day.meals[0].babyDishes[0].ingredients.length).toBe(3);
    // 删除后可重新使用同名
    expect((await fx.mom.post('/recipes', good)).status).toBe(201);
    expect((await fx.mom.del('/recipes/99999999')).status).toBe(404);
  });

  it('双库浏览：自家库/精选库、关键字、餐次/对象/制作人筛选、分页 20 条、爱吃优先排序', async () => {
    const built = await makeApp();
    const fx = await createFamily(built);
    const cur = await fx.mom.get('/recipes?scope=CURATED');
    expect(cur.body.data.pageSize).toBe(20);
    expect(cur.body.data.items).toHaveLength(20);
    expect(cur.body.data.total).toBeGreaterThanOrEqual(100);
    expect(cur.body.data.hasMore).toBe(true);
    const p2 = await fx.mom.get('/recipes?scope=CURATED&page=2');
    expect(p2.body.data.page).toBe(2);
    expect(p2.body.data.items[0].id).not.toBe(cur.body.data.items[0].id);
    const last = await fx.mom.get(`/recipes?scope=CURATED&page=${Math.ceil(cur.body.data.total / 20)}`);
    expect(last.body.data.hasMore).toBe(false);
    const kw = await fx.mom.get('/recipes?scope=CURATED&keyword=西兰花');
    expect(kw.body.data.items.length).toBeGreaterThan(2);
    expect(kw.body.data.items.every((x: any) => x.name.includes('西兰花') || x.ingredients.some((i: any) => i.stdName.includes('西兰花')))).toBe(true);
    const adult = await fx.mom.get('/recipes?scope=CURATED&targetAudience=ADULT_ONLY&mealType=DINNER&pageSize=50');
    expect(adult.body.data.items.every((x: any) => x.targetAudience === 'ADULT_ONLY')).toBe(true);
    const quick = await fx.mom.get('/recipes?scope=CURATED&makerStyle=COUPLE_QUICK&mealType=BREAKFAST&pageSize=50');
    expect(quick.body.data.items.length).toBeGreaterThan(3);
    expect((await fx.mom.get('/recipes?mealType=BAD')).status).toBe(400);
    expect((await fx.mom.get('/recipes')).body.data.total).toBe(0); // 默认自家库为空
    // 爱吃反馈优先 + 计数
    const g = await fx.mom.post('/menus/generate', { startDate: TODAY, days: 1 });
    const dinner = g.body.data.days[0].meals[4];
    const lovedDish = dinner.babyDishes[1];
    await fx.mom.put(`/menus/meals/${dinner.id}/feedback`, { items: [{ dishId: lovedDish.id, dinerTarget: 'BABY', rating: 'LOVED' }, { dishId: dinner.adultDishes[0].id, dinerTarget: 'ADULT', rating: 'LOVED' }] });
    const loved = await fx.mom.get('/recipes?scope=CURATED&lovedBy=BABY');
    expect(loved.body.data.items.map((x: any) => x.id)).toEqual([lovedDish.recipeId]);
    expect(loved.body.data.items[0].babyLovedCount).toBe(1);
    expect(loved.body.data.items[0].adultLovedCount).toBe(0);
    const top = await fx.mom.get('/recipes?scope=CURATED');
    expect([lovedDish.recipeId, dinner.adultDishes[0].recipeId]).toContain(top.body.data.items[0].id);
  });

  it('菜谱详情含库存状态与藏菜标；精选菜一键加入我家（幂等）', async () => {
    const built = await makeApp();
    const fx = await createFamily(built, { hiddenIngredients: ['胡萝卜'] });
    await fx.mom.post('/inventory/batch', { rawNames: '菠菜', category: 'FRESH_VEG', status: 'LOW' });
    const cur = (await fx.mom.get('/recipes?scope=CURATED&keyword=时蔬鸡蛋饼')).body.data.items[0];
    const detail = (await fx.mom.get(`/recipes/${cur.id}`)).body.data;
    expect(detail.supportsHiddenVeg).toBe(true);
    expect(detail.hiddenMatchedIngredients).toEqual(['胡萝卜']);
    expect(detail.ingredients.find((i: any) => i.stdName === '菠菜').inventoryStatus).toBe('LOW');
    expect(detail.ingredients.find((i: any) => i.stdName === '鸡蛋').inventoryStatus).toBeNull();
    const copy = await fx.mom.post(`/recipes/${cur.id}/copy-to-family`);
    expect(copy.status).toBe(201);
    expect(copy.body.data.isFamilyCustom).toBe(true);
    expect(copy.body.data.name).toBe('时蔬鸡蛋饼');
    const again = await fx.mom.post(`/recipes/${cur.id}/copy-to-family`);
    expect(again.body.data.id).toBe(copy.body.data.id);
    expect((await fx.mom.get('/recipes?scope=FAMILY')).body.data.total).toBe(1);
    expect((await fx.mom.post(`/recipes/${copy.body.data.id}/copy-to-family`)).status).toBe(400);
    // 自家菜谱被优先排餐（+20 权重）：生成 1 周，时蔬鸡蛋饼应出现
    const g = await fx.mom.post('/menus/generate', { startDate: TODAY, days: 7 });
    const names = g.body.data.days.flatMap((d: any) => d.meals).flatMap((m: any) => m.babyDishes).map((x: any) => x.name);
    expect(names).toContain('时蔬鸡蛋饼');
  });

  it('match-image：按菜名/主料匹配预置成品图，稳定、无外链', async () => {
    const built = await makeApp();
    const fx = await createFamily(built);
    const a = await fx.mom.post('/recipes/match-image', { name: '清蒸排骨' });
    expect(a.body.data).toEqual({ imageUrl: '/api/v1/assets/curated/ribs.svg', imageSource: 'CURATED', matchedKeyword: '清蒸排骨' });
    expect((await fx.mom.post('/recipes/match-image', { name: '清蒸排骨' })).body.data).toEqual(a.body.data);
    const b = await fx.mom.post('/recipes/match-image', { name: '外婆特制', ingredients: ['鳕鱼'] });
    expect(b.body.data.imageUrl).toBe('/api/v1/assets/curated/fish.svg');
    expect(b.body.data.imageUrl.startsWith('http')).toBe(false);
    expect((await fx.mom.post('/recipes/match-image', { name: '' })).status).toBe(400);
  });
});

describe('历史微信菜单粘贴导入（冷启动）', () => {
  it('PRD 真实晚餐文本：拆出 6 道结构化菜品（保留括号内处理细节、对象分类、半成品标记），批量入库并带成品配图', async () => {
    const built = await makeApp();
    const fx = await createFamily(built);
    const r = await fx.mom.post('/recipes/parse-history-text', { rawText: REAL_DINNER });
    expect(r.status, r.raw).toBe(200);
    expect(r.body.data.aiUsed).toBe(false);
    const items = r.body.data.items;
    expect(items.map((i: any) => i.name)).toEqual(['奶香黑芝麻馒头', '清蒸排骨', '时蔬鸡蛋饼', '黄瓜鸡蛋汤', '排骨南瓜土豆炖豆角', '蒜蓉西兰花炒虾仁']);
    expect(items.map((i: any) => i.targetAudience)).toEqual(['BABY_ONLY', 'BABY_ONLY', 'BABY_ONLY', 'BABY_ONLY', 'ADULT_ONLY', 'ADULT_ONLY']);
    expect(items[0].isFrozenSemi).toBe(true);
    expect(items.slice(1).every((i: any) => i.isFrozenSemi === false)).toBe(true);
    const pancake = items[2];
    expect(pancake.babyPrepNotes).toBe('菠菜 + 西兰花焯水切碎，胡萝卜擦丝焯水，再放点脱皮玉米粒');
    expect(pancake.ingredients.map((i: any) => i.stdName).slice(0, 5)).toEqual(['鸡蛋', '菠菜', '西兰花', '胡萝卜', '玉米粒']);
    expect(items.map((i: any) => i.name)).not.toContain('不用做主食');
    expect(items[5].ingredients.map((i: any) => i.stdName)).toEqual(expect.arrayContaining(['西兰花', '虾仁', '蒜']));
    for (const it of items) {
      expect(it.imageUrl).toMatch(/^\/api\/v1\/assets\/curated\//);
      expect(it.tempId).toMatch(/^tmp_/);
      expect(it.mealTypes).toEqual(['DINNER']);
      expect(it.uncertainFields).toContain('mealTypes'); // 文本未写餐次 → 标橙提示
      expect(it.duplicateExistingId).toBeNull();
    }
    // 人工核对后批量入库（把解析草稿转为 RecipeUpsertRequest）
    const toUpsert = (d: any) => ({
      name: d.name,
      imageUrl: d.imageUrl,
      targetAudience: d.targetAudience,
      mealTypes: d.mealTypes,
      makerStyles: d.makerStyles,
      isFrozenSemi: d.isFrozenSemi,
      ingredients: d.ingredients.map((i: any) => ({ name: i.name, amount: i.amount })),
      steps: d.steps === '待补全做法' ? `${d.name}：按家常做法制作即可` : d.steps,
      babyPrepNotes: d.babyPrepNotes,
      isDraft: d.isIncompleteDraft,
    });
    const imp = await fx.mom.post('/recipes/batch-import', { items: items.map(toUpsert) });
    expect(imp.status, imp.raw).toBe(201);
    expect(imp.body.data).toMatchObject({ importedCount: 6, createdCount: 6, updatedCount: 0, skippedCount: 0 });
    expect(imp.body.data.recipes).toHaveLength(6);
    const fam = await fx.mom.get('/recipes?scope=FAMILY');
    expect(fam.body.data.total).toBe(6);
    expect(fam.body.data.items.every((x: any) => x.imageUrl.startsWith('/api/v1/assets/curated/'))).toBe(true);
    // 再次解析：同名菜品提示 duplicateExistingId
    const again = await fx.mom.post('/recipes/parse-history-text', { rawText: REAL_DINNER });
    expect(again.body.data.items.every((i: any) => typeof i.duplicateExistingId === 'number')).toBe(true);
    // 覆盖 / 跳过
    const skip = await fx.mom.post('/recipes/batch-import', { conflictStrategy: 'SKIP', items: items.slice(0, 3).map(toUpsert) });
    expect(skip.body.data).toMatchObject({ importedCount: 0, skippedCount: 3, createdCount: 0 });
    const over = await fx.mom.post('/recipes/batch-import', { conflictStrategy: 'OVERWRITE', items: [{ ...toUpsert(items[1]), steps: '全新的做法：冷水下锅焯水再蒸' }] });
    expect(over.body.data).toMatchObject({ importedCount: 1, updatedCount: 1, createdCount: 0 });
    expect(over.body.data.recipes[0].steps).toContain('全新的做法');
    expect((await fx.mom.get('/recipes?scope=FAMILY')).body.data.total).toBe(6);
    // 入库的 6 道菜可在下次排餐被优先选中（自家菜谱 +20）
    const g = await fx.mom.post('/menus/generate', { startDate: TODAY, days: 3 });
    const planned = g.body.data.days.flatMap((d: any) => d.meals).flatMap((m: any) => [...m.babyDishes, ...m.adultDishes]);
    expect(planned.some((d: any) => fam.body.data.items.some((f: any) => f.id === d.recipeId))).toBe(true);
  });

  it('解析兜底：「嫩豆腐/豆腐」归一后不产生重复食材项', async () => {
    const built = await makeApp();
    const fx = await createFamily(built);
    const text = ['【宝宝饭】', '1. 嫩豆腐蒸蛋', '- 食材：豆腐、南豆腐、鸡蛋', '- 做法与宝宝细节：嫩豆腐压碎和蛋液拌匀蒸熟'].join('\n');
    const r = await fx.mom.post('/recipes/parse-history-text', { rawText: text });
    expect(r.status, r.raw).toBe(200);
    const std = r.body.data.items[0].ingredients.map((i: any) => i.stdName);
    expect(std.filter((x: string) => x === '豆腐' || x === '嫩豆腐')).toHaveLength(1);
    expect(new Set(std).size).toBe(std.length);
    expect(std).toContain('鸡蛋');
  });

  it('不完整文本：只有菜名 → 标橙「待补全」草稿，不阻塞整段导入；多段/多餐次/A.5 完整版格式；长度校验', async () => {
    const built = await makeApp();
    const fx = await createFamily(built);
    const r = await fx.mom.post('/recipes/parse-history-text', { rawText: '午餐：外婆红烧肉秘制版、蒜蓉空心菜\n晚餐 宝宝饭：我家神秘汤' });
    expect(r.status).toBe(200);
    const items = r.body.data.items;
    const mystery = items.find((i: any) => i.name === '外婆红烧肉秘制版');
    expect(mystery.isIncompleteDraft).toBe(true);
    expect(mystery.uncertainFields).toEqual(expect.arrayContaining(['steps']));
    expect(mystery.steps).toBe('待补全做法');
    expect(items.length).toBeGreaterThanOrEqual(3);
    // A.5 完整版格式（阿姨微信里的旧消息）
    const full = [
      '阿姨，明天（周三）晚餐菜单来啦：',
      '',
      '【宝宝饭】',
      '1. 清蒸排骨',
      '- 食材：排骨、姜片、少许宝宝酱油',
      '- 做法与宝宝细节：排骨焯水后加姜片蒸至软烂',
      '2. 黄瓜鸡蛋汤',
      '- 食材：黄瓜、鸡蛋、少许盐',
      '- 做法与宝宝细节：黄瓜去皮切薄片煮软淋蛋液',
      '',
      '【大人饭】不用做主食',
      '1. 蒜蓉西兰花炒虾仁',
      '- 食材：西兰花、虾仁、蒜末',
      '- 做法：西兰花焯水后滑炒虾仁',
    ].join('\n');
    const f = await fx.mom.post('/recipes/parse-history-text', { rawText: full });
    expect(f.body.data.items.map((i: any) => [i.name, i.targetAudience])).toEqual([['清蒸排骨', 'BABY_ONLY'], ['黄瓜鸡蛋汤', 'BABY_ONLY'], ['蒜蓉西兰花炒虾仁', 'ADULT_ONLY']]);
    expect(f.body.data.items[0].ingredients.map((i: any) => i.stdName)).toEqual(['排骨', '姜', '宝宝酱油']);
    expect(f.body.data.items.every((i: any) => i.mealTypes[0] === 'DINNER')).toBe(true);
    expect((await fx.mom.post('/recipes/parse-history-text', { rawText: '太短' })).body.fieldErrors[0].message).toBe('请粘贴至少 10 字的历史菜单文本');
    const huge = await fx.mom.post('/recipes/parse-history-text', { rawText: '菜'.repeat(3001) });
    expect(huge.status).toBe(400);
    expect(huge.body.fieldErrors[0].message).toBe('单次粘贴最多支持 3000 字，请分段导入');
  });

  it('LLM 可用时采用 LLM 结构化结果（aiUsed=true）；输出非法/超时降级到规则解析', async () => {
    let reply: unknown = { items: [{ name: '清蒸排骨', audience: 'BOTH', mealType: 'DINNER', ingredients: ['猪肋排', '姜片'], steps: '焯水后蒸软', babyPrepNotes: '去骨', isFrozenSemi: false }] };
    const built = await makeApp({ overrides: { ai: { llm: { configured: true, completeJson: async () => reply }, vlm: { configured: false, extractProductLabels: async () => null } } as any } });
    const fx = await createFamily(built);
    const r = await fx.mom.post('/recipes/parse-history-text', { rawText: REAL_DINNER });
    expect(r.body.data.aiUsed).toBe(true);
    expect(r.body.data.items).toHaveLength(1);
    expect(r.body.data.items[0].targetAudience).toBe('ONE_POT_BOTH');
    expect(r.body.data.items[0].mealTypes).toEqual(['DINNER']);
    expect(r.body.data.items[0].ingredients[0].stdName).toBe('排骨');
    reply = null;
    const fb = await fx.mom.post('/recipes/parse-history-text', { rawText: REAL_DINNER });
    expect(fb.body.data.aiUsed).toBe(false);
    expect(fb.body.data.items).toHaveLength(6);
  });
});

describe('图片上传与资源读取（StorageAdapter local）', () => {
  it('上传：UUID 文件名、白名单、魔数校验、≤10MB；公开读取；路径穿越防护；精选图库可读', async () => {
    const built = await makeApp({ env: { UPLOAD_DIR: mkdtempSync(join(tmpdir(), 'bm-up-')), PUBLIC_ASSET_BASE_URL: 'https://api.example.com' } });
    const fx = await createFamily(built);
    const ok = await upload(built, fx.mom, { name: '成品图.PNG', buf: PNG });
    expect(ok.status, JSON.stringify(ok.body)).toBe(201);
    expect(ok.body.data.key).toMatch(/^[0-9a-f-]{36}\.png$/);
    expect(ok.body.data.url).toBe(`https://api.example.com/api/v1/assets/${ok.body.data.key}`);
    expect(ok.body.data).toMatchObject({ contentType: 'image/png', fileSize: PNG.length });
    const jpg = await upload(built, fx.mom, { name: 'a.jpeg', buf: JPG }, 'AVATAR');
    expect(jpg.status).toBe(201);
    expect(jpg.body.data.key.endsWith('.jpg')).toBe(true);
    // 公开读（无需鉴权）
    const get = await built.app.inject({ method: 'GET', url: `/api/v1/assets/${ok.body.data.key}` });
    expect(get.statusCode).toBe(200);
    expect(get.headers['content-type']).toBe('image/png');
    expect(get.headers['x-content-type-options']).toBe('nosniff');
    expect(Buffer.compare(get.rawPayload, PNG)).toBe(0);
    // 拒绝：非白名单扩展、伪装扩展、空文件、缺 bizType/file、超大
    expect((await upload(built, fx.mom, { name: 'a.svg', buf: Buffer.from('<svg onload=alert(1)>') })).status).toBe(400);
    expect((await upload(built, fx.mom, { name: 'a.php', buf: PNG })).body.code).toBe('INVALID_FILE_TYPE');
    expect((await upload(built, fx.mom, { name: 'evil.png', buf: Buffer.from('<?php echo 1;') })).body.code).toBe('INVALID_FILE_TYPE');
    expect((await upload(built, fx.mom, { name: 'x.jpg', buf: PNG })).body.code).toBe('INVALID_FILE_TYPE'); // 扩展与内容不一致
    expect((await upload(built, fx.mom, { name: 'e.png', buf: Buffer.alloc(0) })).status).toBe(400);
    const noType = multipart([{ name: 'file', filename: 'a.png', buf: PNG }]);
    const nt = await built.app.inject({ method: 'POST', url: '/api/v1/assets/upload', headers: { 'x-dev-openid': fx.mom.openid, 'content-type': noType.contentType }, payload: noType.payload });
    expect(nt.statusCode).toBe(400);
    const big = Buffer.concat([PNG, Buffer.alloc(10 * 1024 * 1024 + 10, 7)]);
    const tooBig = await upload(built, fx.mom, { name: 'big.png', buf: big });
    expect(tooBig.status).toBe(413);
    expect(tooBig.body.code).toBe('FILE_TOO_LARGE');
    // 路径穿越
    for (const bad of ['..%2F..%2Fetc%2Fpasswd', '%2e%2e%2f%2e%2e%2fpackage.json', 'curated%2F..%2F..%2Fpackage.json', 'not-a-uuid.png', '00000000-0000-4000-8000-000000000000.png']) {
      const r = await built.app.inject({ method: 'GET', url: `/api/v1/assets/${bad}` });
      expect(r.statusCode, bad).toBe(404);
    }
    expect((await built.app.inject({ method: 'GET', url: '/api/v1/assets/curated/..%2Fpackage.json' })).statusCode).toBe(404);
    expect((await built.app.inject({ method: 'GET', url: '/api/v1/assets/curated/nope.svg' })).statusCode).toBe(404);
    // 精选图库
    const cur = await built.app.inject({ method: 'GET', url: '/api/v1/assets/curated/ribs.svg' });
    expect(cur.statusCode).toBe(200);
    expect(cur.headers['content-type']).toBe('image/svg+xml');
    expect(cur.body).toContain('<svg');
    expect(String(cur.headers['content-security-policy'])).toContain("default-src 'none'");
    // 上传图作为菜谱成品图（USER_PHOTO）
    const rec = await fx.mom.post('/recipes', { name: '自拍菜', imageUrl: ok.body.data.url, imageSource: 'USER_PHOTO', targetAudience: 'BABY_ONLY', mealTypes: ['LUNCH'], ingredients: [{ name: '鸡蛋' }], steps: '打散鸡蛋蒸熟即可食用' });
    expect(rec.body.data.imageSource).toBe('USER_PHOTO');
    expect(rec.body.data.imageUrl).toBe(ok.body.data.url);
    // 未登录不可上传
    const anon = await built.app.inject({ method: 'POST', url: '/api/v1/assets/upload', headers: { 'content-type': noType.contentType }, payload: noType.payload });
    expect(anon.statusCode).toBe(401);
    void addDays;
  });
});
