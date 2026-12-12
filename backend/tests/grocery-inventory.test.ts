import { describe, expect, it } from 'vitest';
import { addDays } from '../src/lib/date';
import { createFamily, makeApp, TODAY, type Client } from './helpers/app';

const TOMORROW = addDays(TODAY, 1);

const flat = (g: any) => g.toBuyGroups.flatMap((x: any) => x.items);

async function mkRecipe(c: Client, name: string, target: string, ingredients: string[], meals = ['DINNER']) {
  const r = await c.post('/recipes', { name, targetAudience: target, mealTypes: meals, ingredients: ingredients.map((n) => ({ name: n })), steps: `${name}的做法：处理后烹饪即可` });
  if (r.status !== 201) throw new Error(r.raw);
  return r.body.data.id as number;
}

describe('买菜清单（PRD A.2 / C.2 算例）', () => {
  it('明日 6 种食材：待购 3 项（西兰花合并宝宝/大人用途、菠菜快没了、黄瓜），家里已有 3 项；勾选回写库存后变空态；复制文案与待购一致', async () => {
    const built = await makeApp();
    const fx = await createFamily(built);
    const b1 = await mkRecipe(fx.mom, '测试馒头', 'BABY_ONLY', ['奶香黑芝麻馒头']);
    const b2 = await mkRecipe(fx.mom, '测试清蒸排骨', 'BABY_ONLY', ['排骨', '鸡蛋']);
    const b3 = await mkRecipe(fx.mom, '测试菠菜西兰花饼', 'BABY_ONLY', ['菠菜', '西兰花', '鸡蛋']);
    const b4 = await mkRecipe(fx.mom, '测试黄瓜汤', 'BABY_ONLY', ['黄瓜', '鸡蛋', '盐']);
    const a1 = await mkRecipe(fx.mom, '测试大人炖排骨', 'ADULT_ONLY', ['排骨', '葱']);
    const a2 = await mkRecipe(fx.mom, '测试大人炒西兰花', 'ADULT_ONLY', ['西兰花', '蒜']);
    const adopt = await fx.mom.post('/menus/fridge-clear/adopt', { planDate: TOMORROW, mealType: 'DINNER', babyRecipeIds: [b1, b2, b3, b4], adultRecipeIds: [a1, a2] });
    expect(adopt.status, adopt.raw).toBe(200);

    // 库存：馒头/鸡蛋/排骨「有」，菠菜「快没了」，黄瓜「用完了」，西兰花未入库
    await fx.mom.post('/inventory/batch', { rawNames: '奶香黑芝麻馒头，鸡蛋，排骨', category: 'MEAT_EGG_SEAFOOD', status: 'PLENTY' });
    await fx.mom.post('/inventory/batch', { rawNames: '菠菜', category: 'FRESH_VEG', status: 'LOW' });
    await fx.mom.post('/inventory/batch', { rawNames: '黄瓜', category: 'FRESH_VEG', status: 'OUT' });

    const g = await fx.mom.get('/groceries?scope=TOMORROW');
    expect(g.status, g.raw).toBe(200);
    const d = g.body.data;
    expect(d.startDate).toBe(TOMORROW);
    expect(d.endDate).toBe(TOMORROW);
    expect(d.toBuyCount).toBe(3);
    expect(d.inStockCount).toBe(3);
    const buy = flat(d);
    expect(buy.map((i: any) => i.stdName).sort()).toEqual(['菠菜', '西兰花', '黄瓜'].sort());
    const broc = buy.find((i: any) => i.stdName === '西兰花');
    expect(broc.sources).toEqual([expect.stringMatching(/^周二晚餐 · 宝宝测试菠菜西兰花饼 \/ 大人测试大人炒西兰花$/)]);
    expect(broc.isLowStock).toBe(false);
    expect(buy.find((i: any) => i.stdName === '菠菜').isLowStock).toBe(true);
    expect(buy.find((i: any) => i.stdName === '黄瓜').isLowStock).toBe(false);
    expect(d.inStockItems.map((i: any) => i.stdName).sort()).toEqual(['奶香黑芝麻馒头', '排骨', '鸡蛋'].sort());
    // 基础调味（盐/葱/蒜）不入待购也不进「家里已有」
    expect(buy.map((i: any) => i.stdName)).not.toEqual(expect.arrayContaining(['盐']));
    // 分组按买菜动线：新鲜蔬菜 → ...
    expect(d.toBuyGroups[0].categoryLabel).toBe('新鲜蔬菜');
    expect(d.toBuyGroups[0].items.map((i: any) => i.stdName)).toEqual(expect.arrayContaining(['菠菜', '西兰花', '黄瓜']));
    // 复制文案：按分类纯文本，与待购区一致
    expect(d.copyText).toContain('【新鲜蔬菜】');
    expect(d.copyText).toContain('□ 菠菜（快没了）');
    expect(d.copyText).toContain('□ 西兰花');
    expect(d.copyText).toContain('□ 黄瓜');
    expect(d.copyText).not.toContain('排骨');
    expect((d.copyText.match(/□/g) ?? []).length).toBe(3);

    // 勾选全部并同步 → 库存全部为「有」，待购变空态
    const mp = await fx.mom.post('/groceries/mark-purchased', { items: buy.map((i: any) => ({ stdName: i.stdName, displayName: i.name, category: i.category })) });
    expect(mp.status).toBe(200);
    expect(mp.body.data.updatedCount).toBe(3);
    const inv = await fx.mom.get('/inventory');
    for (const n of ['西兰花', '菠菜', '黄瓜']) expect(inv.body.data.find((i: any) => i.stdName === n).status).toBe('PLENTY');
    const after = await fx.mom.get('/groceries?scope=TOMORROW');
    expect(after.body.data.toBuyCount).toBe(0);
    expect(after.body.data.inStockCount).toBe(6);
    expect(after.body.data.copyText).toContain('家里食材都很充足');
  });

  it('基础调味仅在库存被标 LOW/OUT 时入待购；手动待购项与「仍要买」移回；删除手动项', async () => {
    const built = await makeApp();
    const fx = await createFamily(built);
    const r = await mkRecipe(fx.mom, '盐测试菜', 'BABY_ONLY', ['鸡蛋', '盐', '宝宝酱油']);
    await fx.mom.post('/menus/fridge-clear/adopt', { planDate: TOMORROW, mealType: 'LUNCH', babyRecipeIds: [r] });
    let g = (await fx.mom.get('/groceries')).body.data;
    expect(flat(g).map((i: any) => i.stdName)).toEqual(['鸡蛋']);
    await fx.mom.post('/inventory/batch', { rawNames: '盐', category: 'GRAIN_DRY', status: 'LOW' });
    await fx.mom.post('/inventory/batch', { rawNames: '宝宝酱油', category: 'GRAIN_DRY', status: 'PLENTY' });
    g = (await fx.mom.get('/groceries')).body.data;
    const buy = flat(g);
    expect(buy.map((i: any) => i.stdName).sort()).toEqual(['盐', '鸡蛋'].sort());
    expect(buy.find((i: any) => i.stdName === '盐').isLowStock).toBe(true);
    expect(g.inStockItems).toEqual([]);

    // 鸡蛋库存「有」→ 已有；用户「仍要买」→ 移回待购
    await fx.mom.post('/inventory/batch', { rawNames: '鸡蛋', category: 'MEAT_EGG_SEAFOOD', status: 'PLENTY' });
    g = (await fx.mom.get('/groceries')).body.data;
    expect(g.inStockItems.map((i: any) => i.stdName)).toEqual(['鸡蛋']);
    const ov = await fx.mom.post('/groceries/manual-items', { name: '鸡蛋', category: 'MEAT_EGG_SEAFOOD', isOverride: true });
    expect(ov.status).toBe(201);
    expect(ov.body.data.isManual).toBe(true);
    g = (await fx.mom.get('/groceries')).body.data;
    expect(g.inStockItems).toEqual([]);
    const egg = flat(g).find((i: any) => i.stdName === '鸡蛋');
    expect(egg.isManual).toBe(true);
    expect(egg.sources[0]).toContain('宝宝盐测试菜');

    // 临时加一项（纸巾）
    const tissue = await fx.mom.post('/groceries/manual-items', { name: '纸巾' });
    expect(tissue.status).toBe(201);
    expect(tissue.body.data.key).toBe(`manual:${tissue.body.data.manualItemId}`);
    g = (await fx.mom.get('/groceries')).body.data;
    expect(flat(g).map((i: any) => i.name)).toContain('纸巾');
    expect(g.copyText).toContain('□ 纸巾');
    const del = await fx.mom.del(`/groceries/manual-items/${tissue.body.data.manualItemId}`);
    expect(del.status).toBe(200);
    expect(flat((await fx.mom.get('/groceries')).body.data).map((i: any) => i.name)).not.toContain('纸巾');
    expect((await fx.mom.del('/groceries/manual-items/99999999')).status).toBe(404);
    // 勾选「仍要买」的鸡蛋 → 回写库存为有并移除手动项
    const mp = await fx.mom.post('/groceries/mark-purchased', { items: [{ stdName: '鸡蛋', displayName: '鸡蛋', category: 'MEAT_EGG_SEAFOOD', manualItemId: ov.body.data.manualItemId }] });
    expect(mp.body.data.updatedCount).toBe(1);
    expect(await built.deps.db.groceryManualItem.count({ where: { familyId: BigInt(fx.familyId) } })).toBe(0);
  });

  it('范围：明日/未来3天/本周/自定义；参数校验', async () => {
    const built = await makeApp();
    const fx = await createFamily(built);
    await fx.mom.post('/menus/generate', { startDate: TODAY, days: 7 });
    const t = (await fx.mom.get('/groceries?scope=TOMORROW')).body.data;
    expect([t.startDate, t.endDate]).toEqual([TOMORROW, TOMORROW]);
    const n3 = (await fx.mom.get('/groceries?scope=NEXT_3_DAYS')).body.data;
    expect([n3.startDate, n3.endDate]).toEqual([TOMORROW, addDays(TODAY, 3)]);
    const wk = (await fx.mom.get('/groceries?scope=THIS_WEEK')).body.data;
    expect([wk.startDate, wk.endDate]).toEqual([TODAY, addDays(TODAY, 6)]);
    expect(wk.toBuyCount).toBeGreaterThan(t.toBuyCount);
    // 同一食材跨多餐合并为 1 条
    const names = flat(wk).map((i: any) => i.stdName);
    expect(new Set(names).size).toBe(names.length);
    const custom = (await fx.mom.get(`/groceries?startDate=${TODAY}&endDate=${TODAY}`)).body.data;
    expect([custom.startDate, custom.endDate]).toEqual([TODAY, TODAY]);
    expect((await fx.mom.get('/groceries?scope=CUSTOM')).status).toBe(400);
    expect((await fx.mom.get('/groceries?scope=NOPE')).status).toBe(400);
    expect((await fx.mom.get(`/groceries?startDate=${TOMORROW}&endDate=${TODAY}`)).status).toBe(400);
  });
});

describe('库存（三档 / 快录 / 乐观锁 / 山姆识图）', () => {
  it('批量快录：多分隔符、同名合并更新而非重复、「快没了」排最前、校验', async () => {
    const built = await makeApp();
    const fx = await createFamily(built);
    const r = await fx.mom.post('/inventory/batch', { rawNames: '菠菜，黄瓜、胡萝卜 西红柿,\n洋葱', category: 'FRESH_VEG', status: 'PLENTY', noteTag: '今日现买' });
    expect(r.status, r.raw).toBe(201);
    expect(r.body.data.createdCount).toBe(5);
    expect(r.body.data.updatedCount).toBe(0);
    const again = await fx.mom.post('/inventory/batch', { rawNames: '菠菜', category: 'FRESH_VEG', status: 'LOW' });
    expect(again.body.data.createdCount).toBe(0);
    expect(again.body.data.updatedCount).toBe(1);
    expect(again.body.data.items[0].version).toBe(2);
    expect(again.body.data.items[0].noteTag).toBe('今日现买'); // 未传备注则保留
    const list = await fx.mom.get('/inventory');
    expect(list.body.data).toHaveLength(5);
    expect(list.body.data[0].stdName).toBe('菠菜');
    expect(list.body.data[0].status).toBe('LOW');
    // 同义词合并：猪肋排 与 排骨 是同一条
    await fx.mom.post('/inventory/batch', { rawNames: '猪肋排', category: 'MEAT_EGG_SEAFOOD', status: 'PLENTY' });
    const merged = await fx.mom.post('/inventory/batch', { rawNames: '排骨', category: 'MEAT_EGG_SEAFOOD', status: 'OUT' });
    expect(merged.body.data.updatedCount).toBe(1);
    const sorted = (await fx.mom.get('/inventory')).body.data;
    expect(sorted[sorted.length - 1].status).toBe('OUT'); // 用完了沉底
    expect((await fx.mom.get('/inventory?category=MEAT_EGG_SEAFOOD')).body.data).toHaveLength(1);
    expect((await fx.mom.get('/inventory?status=LOW')).body.data).toHaveLength(1);
    expect((await fx.mom.get('/inventory?keyword=黄')).body.data.map((x: any) => x.stdName)).toEqual(['黄瓜']);
    expect((await fx.mom.get('/inventory?category=BAD')).status).toBe(400);
    const empty = await fx.mom.post('/inventory/batch', { rawNames: '  ，， ', category: 'FRESH_VEG' });
    expect(empty.status).toBe(400);
    const long = await fx.mom.post('/inventory/batch', { rawNames: '一二三四五六七八九十一二三四五六七八九十一', category: 'FRESH_VEG' });
    expect(long.status).toBe(400);
  });

  it('PATCH 乐观锁：version 冲突 409 CONFLICT_REFRESHED 并附带 latestData；删除', async () => {
    const built = await makeApp();
    const fx = await createFamily(built);
    const created = (await fx.mom.post('/inventory/batch', { rawNames: '西兰花', category: 'FRESH_VEG' })).body.data.items[0];
    const a = await fx.mom.patch(`/inventory/${created.id}`, { status: 'LOW', expectedVersion: created.version });
    expect(a.status, a.raw).toBe(200);
    expect(a.body.data.status).toBe('LOW');
    expect(a.body.data.version).toBe(created.version + 1);
    // 夫妻另一方拿旧版本
    const b = await fx.dad.patch(`/inventory/${created.id}`, { status: 'OUT', expectedVersion: created.version });
    expect(b.status).toBe(409);
    expect(b.body.code).toBe('CONFLICT_REFRESHED');
    expect(b.body.data.latestData.status).toBe('LOW');
    expect(b.body.data.latestData.version).toBe(created.version + 1);
    expect(b.body.latestData.id).toBe(created.id);
    const stillLow = (await fx.dad.get('/inventory')).body.data[0];
    expect(stillLow.status).toBe('LOW'); // 未被静默覆盖
    const ok = await fx.dad.patch(`/inventory/${created.id}`, { status: 'OUT', noteTag: '冷冻层', expectedVersion: a.body.data.version });
    expect(ok.body.data.noteTag).toBe('冷冻层');
    expect((await fx.dad.patch(`/inventory/${created.id}`, { status: 'OUT' })).status).toBe(400); // 缺 expectedVersion
    expect((await fx.mom.patch('/inventory/9999999', { status: 'LOW', expectedVersion: 1 })).status).toBe(404);
    expect((await fx.mom.del(`/inventory/${created.id}`)).status).toBe(200);
    expect((await fx.mom.get('/inventory')).body.data).toEqual([]);
  });

  it('并发：两个同时 PATCH 同一版本，仅一个成功，另一个 409', async () => {
    const built = await makeApp();
    const fx = await createFamily(built);
    const it = (await fx.mom.post('/inventory/batch', { rawNames: '土豆', category: 'FRESH_VEG' })).body.data.items[0];
    const [r1, r2] = await Promise.all([
      fx.mom.patch(`/inventory/${it.id}`, { status: 'LOW', expectedVersion: it.version }),
      fx.dad.patch(`/inventory/${it.id}`, { status: 'OUT', expectedVersion: it.version }),
    ]);
    expect([r1.status, r2.status].sort()).toEqual([200, 409]);
  });

  it('山姆截图识图：猪肋排/鲜鸡蛋/西兰花/抽纸 → 抽纸非食材默认不勾选；确认入库 3 项；模糊图降级提示', async () => {
    let labels: string[] | null = ['猪肋排', '鲜鸡蛋', '西兰花', '抽纸'];
    const calls: number[] = [];
    const fakeVlm = { configured: true, extractProductLabels: async (imgs: any[]) => (calls.push(imgs.length), labels) };
    const built = await makeApp({ overrides: { ai: { llm: { configured: false, completeJson: async () => null }, vlm: fakeVlm } as any } });
    const fx = await createFamily(built);
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=', 'base64');
    const upload = async (c: Client, buf: Buffer, name = 'sam.png') => {
      const boundary = '----x1';
      const payload = Buffer.concat([
        Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="bizType"\r\n\r\nSAM_ORDER_IMAGE\r\n--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${name}"\r\nContent-Type: image/png\r\n\r\n`),
        buf,
        Buffer.from(`\r\n--${boundary}--\r\n`),
      ]);
      const res = await built.app.inject({ method: 'POST', url: '/api/v1/assets/upload', headers: { 'x-dev-openid': c.openid, 'content-type': `multipart/form-data; boundary=${boundary}` }, payload });
      return { status: res.statusCode, body: JSON.parse(res.body) };
    };
    const up = await upload(fx.mom, png);
    expect(up.status, JSON.stringify(up.body)).toBe(201);
    const rec = await fx.mom.post('/inventory/recognize-image', { imageUrls: [up.body.data.url] });
    expect(rec.status, rec.raw).toBe(200);
    expect(rec.body.data.aiUsed).toBe(true);
    const byRaw = Object.fromEntries(rec.body.data.candidates.map((c: any) => [c.rawLabel, c]));
    expect(byRaw['猪肋排']).toMatchObject({ stdName: '排骨', category: 'MEAT_EGG_SEAFOOD', isFood: true, selectedByDefault: true });
    expect(byRaw['鲜鸡蛋']).toMatchObject({ stdName: '鸡蛋', isFood: true });
    expect(byRaw['西兰花']).toMatchObject({ category: 'FRESH_VEG', isFood: true });
    expect(byRaw['抽纸']).toMatchObject({ isFood: false, selectedByDefault: false });
    expect(rec.body.data.emptyWarning).toBeNull();
    // 用户取消「抽纸」后确认入库 3 项
    const chosen = rec.body.data.candidates.filter((c: any) => c.selectedByDefault).map((c: any) => ({ displayName: c.displayName, category: c.category }));
    expect(chosen).toHaveLength(3);
    const conf = await fx.mom.post('/inventory/confirm-recognized', { items: chosen });
    expect(conf.status, conf.raw).toBe(200);
    expect(conf.body.data.createdCount).toBe(3);
    expect((await fx.mom.get('/inventory')).body.data.every((i: any) => i.status === 'PLENTY')).toBe(true);
    // 再次确认：已存在 → 刷新为有（更新）
    await fx.mom.post('/inventory/batch', { rawNames: '排骨', category: 'MEAT_EGG_SEAFOOD', status: 'OUT' });
    const re = await fx.mom.post('/inventory/confirm-recognized', { items: chosen });
    expect(re.body.data.updatedCount).toBe(3);
    expect((await fx.mom.get('/inventory?keyword=排骨')).body.data[0].status).toBe('PLENTY');
    // 模糊图：识别为空 → 友好降级提示
    labels = [];
    const blur = await fx.mom.post('/inventory/recognize-image', { imageUrls: [up.body.data.url] });
    expect(blur.status).toBe(200);
    expect(blur.body.data.candidates).toEqual([]);
    expect(blur.body.data.aiUsed).toBe(false);
    expect(blur.body.data.emptyWarning).toBe('图片较模糊或未识别到食材，请重拍上传或改用手动快速录入');
    // VLM 超时/异常（返回 null）同样降级
    labels = null;
    expect((await fx.mom.post('/inventory/recognize-image', { imageUrls: [up.body.data.url] })).body.data.emptyWarning).toContain('重拍');
    // 非本服务图片地址 / 不存在的图片 / 空确认
    expect((await fx.mom.post('/inventory/recognize-image', { imageUrls: ['https://evil.example.com/a.png'] })).status).toBe(400);
    expect((await fx.mom.post('/inventory/recognize-image', { imageUrls: ['/api/v1/assets/00000000-0000-4000-8000-000000000000.png'] })).status).toBe(400);
    expect((await fx.mom.post('/inventory/recognize-image', { imageUrls: [] })).status).toBe(400);
    const none = await fx.mom.post('/inventory/confirm-recognized', { items: [] });
    expect(none.status).toBe(400);
    expect(none.body.fieldErrors[0].message).toBe('请至少勾选一项食材后再确认入库');
  });

  it('未配置 VLM Key：识图不报错，返回降级提示（aiUsed=false）', async () => {
    const built = await makeApp();
    const fx = await createFamily(built);
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=', 'base64');
    const boundary = '----x2';
    const payload = Buffer.concat([Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="bizType"\r\n\r\nSAM_ORDER_IMAGE\r\n--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="a.png"\r\nContent-Type: image/png\r\n\r\n`), png, Buffer.from(`\r\n--${boundary}--\r\n`)]);
    const res = await built.app.inject({ method: 'POST', url: '/api/v1/assets/upload', headers: { 'x-dev-openid': fx.mom.openid, 'content-type': `multipart/form-data; boundary=${boundary}` }, payload });
    const url = JSON.parse(res.body).data.url;
    const rec = await fx.mom.post('/inventory/recognize-image', { imageUrls: [url] });
    expect(rec.status).toBe(200);
    expect(rec.body.data).toMatchObject({ candidates: [], aiUsed: false });
    expect(rec.body.data.emptyWarning).toContain('手动快速录入');
  });
});
