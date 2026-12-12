import { beforeAll, describe, expect, it } from 'vitest';
import { client, createFamily, makeApp, TODAY, uid, type FamilyFixture } from './helpers/app';
import type { BuiltApp } from '../src/app';

describe('多租户隔离与只读角色', () => {
  let built: BuiltApp;
  let A: FamilyFixture;
  let B: FamilyFixture;
  let meal: any;
  let dish: any;
  let inv: any;
  let recipe: any;
  let manual: any;

  beforeAll(async () => {
    built = await makeApp();
    A = await createFamily(built);
    B = await createFamily(built);
    const g = await A.mom.post('/menus/generate', { startDate: TODAY, days: 2 });
    meal = g.body.data.days[0].meals[4];
    dish = meal.babyDishes[0];
    const i = await A.mom.post('/inventory/batch', { rawNames: '菠菜', category: 'FRESH_VEG', status: 'PLENTY' });
    inv = i.body.data.items[0];
    const r = await A.mom.post('/recipes', { name: 'A家私房菜', targetAudience: 'BABY_ONLY', mealTypes: ['LUNCH'], ingredients: [{ name: '鸡蛋' }], steps: '打散鸡蛋蒸熟即可食用' });
    recipe = r.body.data;
    const m = await A.mom.post('/groceries/manual-items', { name: '纸巾' });
    manual = m.body.data;
    // B 家也有数据，用于验证范围查询互不可见
    await B.mom.post('/menus/generate', { startDate: TODAY, days: 1 });
  });

  it('未登录 401；未加入家庭访问家庭数据 403 FORBIDDEN_FAMILY；/auth/me 正常', async () => {
    const r = await built.app.inject({ method: 'GET', url: '/api/v1/menus/range?startDate=2026-12-14&endDate=2026-12-14' });
    expect(r.statusCode).toBe(401);
    const lone = client(built, uid('lone'));
    const me = await lone.get('/auth/me');
    expect(me.status).toBe(200);
    expect(me.body.data.hasFamily).toBe(false);
    expect(me.body.data.activeFamilyId).toBeNull();
    expect(me.body.data.activeRole).toBeNull();
    const rng = await lone.get('/menus/range?startDate=2026-12-14&endDate=2026-12-14');
    expect(rng.status).toBe(403);
    expect(rng.body.code).toBe('FORBIDDEN_FAMILY');
  });

  it('跨家庭访问他家资源一律 403 FORBIDDEN_FAMILY（菜品/餐次/库存/菜谱/成员/待购项）', async () => {
    const cases: Array<[string, string, unknown?]> = [
      ['GET', `/menus/dishes/${dish.id}/swap-candidates`],
      ['POST', `/menus/dishes/${dish.id}/swap`, { newRecipeId: recipe.id, expectedVersion: 1 }],
      ['POST', `/menus/meals/${meal.id}/swap-whole`, { expectedVersion: 1 }],
      ['GET', `/menus/meals/${meal.id}/share-text`],
      ['PUT', `/menus/meals/${meal.id}/feedback`, { items: [{ dishId: dish.id, dinerTarget: 'BABY', rating: 'LOVED' }] }],
      ['PATCH', `/inventory/${inv.id}`, { status: 'LOW', expectedVersion: 1 }],
      ['DELETE', `/inventory/${inv.id}`],
      ['GET', `/recipes/${recipe.id}`],
      ['PUT', `/recipes/${recipe.id}`, { name: 'x', targetAudience: 'BABY_ONLY', mealTypes: ['LUNCH'], ingredients: [{ name: '鸡蛋' }], steps: '打散鸡蛋蒸熟即可' }],
      ['DELETE', `/recipes/${recipe.id}`],
      ['POST', `/recipes/${recipe.id}/copy-to-family`],
      ['PUT', `/families/current/members/${A.detail.members[0].id}`, { relationLabel: '偷改' }],
      ['DELETE', `/families/current/members/${A.detail.members[1].id}`],
      ['DELETE', `/groceries/manual-items/${manual.manualItemId}`],
      ['POST', '/menus/fridge-clear/adopt', { planDate: TODAY, mealType: 'DINNER', babyRecipeIds: [recipe.id] }],
    ];
    for (const [method, url, body] of cases) {
      const r = await (B.mom as any)[method === 'DELETE' ? 'del' : method.toLowerCase()](url, body);
      expect(r.status, `${method} ${url} → ${r.raw}`).toBe(403);
      expect(r.body.code, `${method} ${url}`).toBe('FORBIDDEN_FAMILY');
    }
    // 数据未被篡改
    const still = await A.mom.get(`/recipes/${recipe.id}`);
    expect(still.body.data.name).toBe('A家私房菜');
    const list = await A.mom.get('/inventory');
    expect(list.body.data.map((x: any) => x.stdName)).toContain('菠菜');
  });

  it('范围查询只返回本家数据；X-Family-Id 指向非成员家庭 403', async () => {
    const a = await A.mom.get(`/menus/range?startDate=${TODAY}&endDate=${TODAY}`);
    const b = await B.mom.get(`/menus/range?startDate=${TODAY}&endDate=${TODAY}`);
    const idsA = a.body.data.days[0].meals.map((m: any) => m.id);
    const idsB = b.body.data.days[0].meals.map((m: any) => m.id);
    expect(idsA.some((i: number) => idsB.includes(i))).toBe(false);
    const sneaky = await B.mom.get(`/menus/range?startDate=${TODAY}&endDate=${TODAY}`, { 'x-family-id': String(A.familyId) });
    expect(sneaky.status).toBe(403);
    expect(sneaky.body.code).toBe('FORBIDDEN_FAMILY');
    const own = await B.mom.get(`/menus/range?startDate=${TODAY}&endDate=${TODAY}`, { 'x-family-id': String(B.familyId) });
    expect(own.status).toBe(200);
    // 他家库存/菜谱列表互不可见
    const bi = await B.mom.get('/inventory');
    expect(bi.body.data).toEqual([]);
    const br = await B.mom.get('/recipes?scope=FAMILY');
    expect(br.body.data.items.map((x: any) => x.name)).not.toContain('A家私房菜');
  });

  it('夫妻双方同为管理员：看到同一份家庭数据', async () => {
    const m = await A.mom.get(`/menus/range?startDate=${TODAY}&endDate=${TODAY}`);
    const d = await A.dad.get(`/menus/range?startDate=${TODAY}&endDate=${TODAY}`);
    expect(d.body.data).toEqual(m.body.data);
    const me = await A.dad.get('/auth/me');
    expect(me.body.data.activeRole).toBe('ADMIN');
    expect(me.body.data.elderReadonlyMode).toBe(false);
  });

  it('只读成员(奶奶)：所有写接口 403 FORBIDDEN_ROLE，只读接口可用，elderReadonlyMode=true', async () => {
    const me = await A.grandma.get('/auth/me');
    expect(me.body.data.activeRole).toBe('READONLY');
    expect(me.body.data.elderReadonlyMode).toBe(true);
    const fam = await A.grandma.get('/families/current');
    expect(fam.status).toBe(200);
    expect(fam.body.data.myRole).toBe('READONLY');
    expect(fam.body.data.elderReadonlyMode).toBe(true);

    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=', 'base64');
    const writes: Array<[string, string, unknown?]> = [
      ['POST', '/menus/generate', { startDate: TODAY, days: 1, overwriteMode: 'OVERWRITE_ALL' }],
      ['POST', '/menus/fridge-clear/recommend', { ingredientNames: ['菠菜'], scope: 'SINGLE_MEAL' }],
      ['POST', '/menus/fridge-clear/adopt', { planDate: TODAY, mealType: 'DINNER', babyRecipeIds: [recipe.id] }],
      ['GET', `/menus/dishes/${dish.id}/swap-candidates`],
      ['POST', `/menus/dishes/${dish.id}/swap`, { newRecipeId: recipe.id, expectedVersion: meal.version }],
      ['POST', `/menus/meals/${meal.id}/swap-whole`, { expectedVersion: meal.version }],
      ['POST', '/menus/nl-adjust/preview', { instruction: '明晚大人不想吃主食' }],
      ['POST', '/menus/nl-adjust/apply', { previewToken: 'x'.repeat(20) }],
      ['PUT', `/menus/meals/${meal.id}/feedback`, { items: [{ dishId: dish.id, dinerTarget: 'BABY', rating: 'LOVED' }] }],
      ['POST', '/groceries/manual-items', { name: '牙签' }],
      ['DELETE', `/groceries/manual-items/${manual.manualItemId}`],
      ['POST', '/groceries/mark-purchased', { items: [{ stdName: '菠菜', displayName: '菠菜', category: 'FRESH_VEG' }] }],
      ['POST', '/inventory/batch', { rawNames: '黄瓜', category: 'FRESH_VEG' }],
      ['PATCH', `/inventory/${inv.id}`, { status: 'LOW', expectedVersion: inv.version }],
      ['DELETE', `/inventory/${inv.id}`],
      ['POST', '/inventory/recognize-image', { imageUrls: ['a.png'] }],
      ['POST', '/inventory/confirm-recognized', { items: [{ displayName: '菠菜', category: 'FRESH_VEG' }] }],
      ['POST', '/recipes', { name: '奶奶菜', targetAudience: 'BABY_ONLY', mealTypes: ['LUNCH'], ingredients: [{ name: '鸡蛋' }], steps: '打散鸡蛋蒸熟即可' }],
      ['PUT', `/recipes/${recipe.id}`, { name: 'x', targetAudience: 'BABY_ONLY', mealTypes: ['LUNCH'], ingredients: [{ name: '鸡蛋' }], steps: '打散鸡蛋蒸熟即可' }],
      ['DELETE', `/recipes/${recipe.id}`],
      ['POST', `/recipes/${recipe.id}/copy-to-family`],
      ['POST', '/recipes/match-image', { name: '清蒸排骨' }],
      ['POST', '/recipes/parse-history-text', { rawText: '宝宝饭：清蒸排骨、鸡蛋羹' }],
      ['POST', '/recipes/batch-import', { items: [{ name: 'x', targetAudience: 'BABY_ONLY', mealTypes: ['LUNCH'], ingredients: [{ name: '鸡蛋' }], steps: '打散鸡蛋蒸熟即可' }] }],
      ['PUT', '/reminders/settings', { dailyEnabled: true, dailyTime: '20:30', weeklyEnabled: true, weeklyDayOfWeek: 7, weeklyTime: '19:00' }],
      ['POST', '/reminders/subscribe-ack', { types: ['DAILY_SYNC'] }],
      ['PUT', '/families/current', { name: '奶奶改名' }],
      ['POST', '/families/current/invites', { targetRole: 'ADMIN', relationLabel: '外人' }],
      ['PUT', `/families/current/members/${A.detail.members[0].id}`, { relationLabel: 'x' }],
      ['DELETE', `/families/current/members/${A.detail.members[1].id}`],
      ['PUT', '/families/current/baby', { nickname: 'x', birthDate: '2025-05-10', seasoningStage: 'LIGHT_SALT', allergens: ['花生'], bannedIngredients: [], hiddenIngredients: [] }],
      ['POST', '/families/current/baby/resolve-conflicts', {}],
      ['PUT', '/families/current/adult-preference', { dinerCount: 2, dishCountRule: '2_3', includeStaple: false, flavorTags: [], tabooIngredients: [] }],
    ];
    for (const [method, url, body] of writes) {
      const r = await (A.grandma as any)[method === 'DELETE' ? 'del' : method.toLowerCase()](url, body);
      expect(r.status, `${method} ${url} → ${r.raw}`).toBe(403);
      expect(r.body.code, `${method} ${url}`).toBe('FORBIDDEN_ROLE');
    }
    // 上传接口（multipart）同样 403
    const boundary = '----bm';
    const payload = Buffer.concat([
      Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="bizType"\r\n\r\nRECIPE_PHOTO\r\n--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="a.png"\r\nContent-Type: image/png\r\n\r\n`),
      png,
      Buffer.from(`\r\n--${boundary}--\r\n`),
    ]);
    const up = await built.app.inject({ method: 'POST', url: '/api/v1/assets/upload', headers: { 'x-dev-openid': A.grandma.openid, 'content-type': `multipart/form-data; boundary=${boundary}` }, payload });
    expect(up.statusCode).toBe(403);
    expect(JSON.parse(up.body).code).toBe('FORBIDDEN_ROLE');
    // 数据完好
    const fam2 = await A.mom.get('/families/current');
    expect(fam2.body.data.name).not.toBe('奶奶改名');

    // 只读接口全部可用，并保留一键复制文案能力
    for (const url of [
      `/menus/range?startDate=${TODAY}&endDate=${TODAY}`,
      `/menus/meals/${meal.id}/share-text`,
      '/groceries?scope=TOMORROW',
      '/recipes?scope=CURATED',
      `/recipes/${recipe.id}`,
      '/review/weekly',
    ]) {
      const r = await A.grandma.get(url);
      expect(r.status, `${url} → ${r.raw}`).toBe(200);
    }
    const share = await A.grandma.get(`/menus/meals/${meal.id}/share-text`);
    expect(share.body.data.text).toContain('菜单来啦');
  });

  it('邀请：一次性、过期/无效凭证拒绝；已是成员重复加入幂等；仅创建者可调整角色/移除成员', async () => {
    const inv = await A.mom.post('/families/current/invites', { targetRole: 'READONLY', relationLabel: '阿姨' });
    expect(inv.body.data.sharePath).toBe(`/pages/onboarding/index?inviteToken=${inv.body.data.token}`);
    const aunt = client(built, uid('aunt'));
    const j = await aunt.post('/families/join', { token: inv.body.data.token });
    expect(j.status).toBe(200);
    expect(j.body.data.myRole).toBe('READONLY');
    const again = await aunt.post('/families/join', { token: inv.body.data.token });
    expect(again.status).toBe(200);
    const other = client(built, uid('other'));
    const used = await other.post('/families/join', { token: inv.body.data.token });
    expect(used.status).toBe(410);
    expect(used.body.code).toBe('INVITE_EXPIRED');
    const bogus = await other.post('/families/join', { token: 'does-not-exist' });
    expect(bogus.status).toBe(400);
    expect(bogus.body.code).toBe('INVITE_INVALID');
    // 过期邀请
    const exp = await A.mom.post('/families/current/invites', { targetRole: 'READONLY', relationLabel: '过期' });
    await built.deps.db.familyInvite.update({ where: { token: exp.body.data.token }, data: { expiresAt: new Date('2020-01-01T00:00:00Z') } });
    const e = await other.post('/families/join', { token: exp.body.data.token });
    expect(e.status).toBe(410);

    const fam = await A.mom.get('/families/current');
    const dadMember = fam.body.data.members.find((m: any) => m.relationLabel === '爸爸');
    // 非创建者(爸爸)不能改角色
    const dadTry = await A.dad.put(`/families/current/members/${dadMember.id}`, { role: 'READONLY' });
    expect(dadTry.status).toBe(403);
    // 爸爸可改称呼；创建者可改角色，且不能移除自己
    expect((await A.dad.put(`/families/current/members/${dadMember.id}`, { relationLabel: '老公' })).status).toBe(200);
    const creator = fam.body.data.members.find((m: any) => m.isCreator);
    expect((await A.mom.put(`/families/current/members/${creator.id}`, { role: 'READONLY' })).status).toBe(400);
    expect((await A.mom.del(`/families/current/members/${creator.id}`)).status).toBe(400);
    expect((await A.dad.del(`/families/current/members/${creator.id}`)).status).toBe(403);
    const auntMember = (await A.mom.get('/families/current')).body.data.members.find((m: any) => m.relationLabel === '阿姨');
    expect((await A.mom.del(`/families/current/members/${auntMember.id}`)).status).toBe(200);
    expect((await aunt.get('/menus/range?startDate=2026-12-14&endDate=2026-12-14')).status).toBe(403);
  });

  it('统一响应封装与错误码：404 路由、非法 JSON、参数校验返回 fieldErrors 与 requestId', async () => {
    const nf = await A.mom.get('/no/such/route');
    expect(nf.status).toBe(404);
    expect(nf.body.code).toBe('NOT_FOUND');
    expect(nf.body.requestId).toBeTruthy();
    const bad = await built.app.inject({ method: 'POST', url: '/api/v1/menus/generate', headers: { 'x-dev-openid': A.mom.openid, 'content-type': 'application/json' }, payload: '{bad json' });
    expect(bad.statusCode).toBe(400);
    const v = await A.mom.post('/menus/generate', { startDate: 'abc', days: 99 });
    expect(v.status).toBe(400);
    expect(v.body.code).toBe('VALIDATION_ERROR');
    expect(v.body.fieldErrors!.map((f: any) => f.field)).toEqual(expect.arrayContaining(['startDate', 'days']));
    const withReqId = await built.app.inject({ method: 'GET', url: '/api/v1/auth/me', headers: { 'x-dev-openid': A.mom.openid, 'x-request-id': 'trace-123' } });
    expect(JSON.parse(withReqId.body).requestId).toBe('trace-123');
    expect(withReqId.headers['x-request-id']).toBe('trace-123');
  });
});
