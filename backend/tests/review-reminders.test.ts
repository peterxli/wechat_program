import { describe, expect, it } from 'vitest';
import { runDueReminders } from '../src/services/reminderService';
import { normalizePercentages } from '../src/services/reviewService';
import { addDays } from '../src/lib/date';
import { createFamily, makeApp, TODAY, type Client } from './helpers/app';
import type { WechatApi } from '../src/adapters/wechat/api';

async function mk(c: Client, name: string, ingredients: string[]) {
  const r = await c.post('/recipes', { name, targetAudience: 'BABY_ONLY', mealTypes: ['LUNCH', 'DINNER'], ingredients: ingredients.map((n) => ({ name: n })), steps: `${name}：处理后蒸熟即可食用` });
  if (r.status !== 201) throw new Error(r.raw);
  return r.body.data.id as number;
}

describe('周回顾（PRD A.3 / C.5 算例）', () => {
  it('20 种食材、五大类出现餐次 4/2/2/6/6 → 20.0%/10.0%/10.0%/30.0%/30.0%（分母为餐次出现次数之和）', async () => {
    const built = await makeApp();
    const fx = await createFamily(built);
    const sets: string[][] = [
      ['排骨', '鸡蛋', '西兰花'],
      ['牛肉', '牛奶', '菠菜'],
      ['猪肉', '豆腐', '胡萝卜'],
      ['羊肉', '酸奶', '南瓜'],
      ['鸡肉', '鸡蛋', '土豆', '黄瓜'],
      ['鸭肉', '牛奶', '西红柿', '香菇'],
      ['虾仁'],
      ['鳕鱼'],
    ];
    const days = [0, 1, 2, 3, 4, 5, 6, 0];
    const meals = ['LUNCH', 'LUNCH', 'LUNCH', 'LUNCH', 'LUNCH', 'LUNCH', 'LUNCH', 'DINNER'];
    for (let i = 0; i < sets.length; i++) {
      const id = await mk(fx.mom, `周回顾菜${i}`, [...sets[i]!, '盐', '食用油']); // 调味料不计入多样性
      const a = await fx.mom.post('/menus/fridge-clear/adopt', { planDate: addDays(TODAY, days[i]!), mealType: meals[i], babyRecipeIds: [id] });
      expect(a.status, a.raw).toBe(200);
    }
    const r = await fx.mom.get(`/review/weekly?weekStartDate=${TODAY}`);
    expect(r.status, r.raw).toBe(200);
    const d = r.body.data;
    expect(d.weekStartDate).toBe('2026-12-14');
    expect(d.weekEndDate).toBe('2026-12-20');
    expect(d.hasMeals).toBe(true);
    expect(d.ingredientDiversityCount).toBe(20);
    expect(d.ingredientTags).toHaveLength(20);
    expect(d.ingredientTags).not.toContain('盐');
    expect(d.nutritionStats.map((s: any) => [s.group, s.occurrences, s.percentage, s.zeroWarning])).toEqual([
      ['RED_MEAT', 4, 20.0, null],
      ['WHITE_MEAT', 2, 10.0, null],
      ['FISH_SHRIMP', 2, 10.0, null],
      ['EGG_DAIRY_BEAN', 6, 30.0, null],
      ['VEG_FRUIT', 6, 30.0, null],
    ]);
    expect(d.nutritionStats.map((s: any) => s.groupLabel)).toEqual(['红肉', '白肉', '鱼虾水产', '蛋奶豆制品', '蔬菜水果']);
    expect(d.diversityDeltaFromLastWeek).toBeNull(); // 上周无排餐
    expect(d.babyTop3).toEqual([]);
    // 默认本周（今天所在周）；非周一日期归一到当周周一
    expect((await fx.mom.get('/review/weekly')).body.data.weekStartDate).toBe('2026-12-14');
    expect((await fx.mom.get('/review/weekly?weekStartDate=2026-12-18')).body.data.weekStartDate).toBe('2026-12-14');

    // 某大类 0 次：去掉鱼虾（删除两餐）→ 标橙提示
    const range = (await fx.mom.get(`/menus/range?startDate=${TODAY}&endDate=${addDays(TODAY, 6)}`)).body.data.days;
    // 用另一家庭构造「无鱼虾」周
    const f2 = await createFamily(built);
    const id1 = await mk(f2.mom, '无鱼虾菜', ['排骨', '鸡蛋', '西兰花']);
    await f2.mom.post('/menus/fridge-clear/adopt', { planDate: TODAY, mealType: 'LUNCH', babyRecipeIds: [id1] });
    const z = (await f2.mom.get('/review/weekly')).body.data;
    const fish = z.nutritionStats.find((s: any) => s.group === 'FISH_SHRIMP');
    expect(fish).toMatchObject({ occurrences: 0, percentage: 0, zeroWarning: '本周未安排鱼虾水产，下周排餐将自动补足' });
    expect(z.nutritionStats.find((s: any) => s.group === 'WHITE_MEAT').zeroWarning).toBe('本周未安排白肉，下周排餐将自动补足');
    expect(z.nutritionStats.reduce((a: number, s: any) => a + s.percentage, 0)).toBeCloseTo(100, 5);
    void range;
  });

  it('无排餐数据：多样性 null，占比 null，无提示；较上周增减；宝宝/大人最爱 TOP3 排序（次数降序，同次数按最近日期）', async () => {
    const built = await makeApp();
    const fx = await createFamily(built);
    const empty = (await fx.mom.get('/review/weekly')).body.data;
    expect(empty).toMatchObject({ hasMeals: false, ingredientDiversityCount: null, diversityDeltaFromLastWeek: null, ingredientTags: [], babyTop3: [], adultTop3: [] });
    expect(empty.nutritionStats.every((s: any) => s.percentage === null && s.zeroWarning === null)).toBe(true);

    const a = await mk(fx.mom, '最爱A', ['鸡蛋', '西兰花']);
    const b = await mk(fx.mom, '最爱B', ['排骨', '土豆']);
    const c = await mk(fx.mom, '最爱C', ['豆腐', '青菜']);
    const dd = await mk(fx.mom, '最爱D', ['鳕鱼', '南瓜']);
    // 上周 1 餐（3 种食材），本周 4 餐 → 增减 = 本周 - 上周
    const lastWeekDay = addDays(TODAY, -7);
    await fx.mom.post('/menus/fridge-clear/adopt', { planDate: lastWeekDay, mealType: 'LUNCH', babyRecipeIds: [a] });
    const mealIds: number[] = [];
    const dishIds: Record<string, number> = {};
    const plan: Array<[number, string, number]> = [[0, 'LUNCH', a], [1, 'LUNCH', b], [2, 'LUNCH', c], [3, 'LUNCH', dd], [4, 'LUNCH', a]];
    for (const [off, mt, rid] of plan) {
      const m = await fx.mom.post('/menus/fridge-clear/adopt', { planDate: addDays(TODAY, off), mealType: mt, babyRecipeIds: [rid] });
      mealIds.push(m.body.data.adoptedMeals[0].id);
      dishIds[`${off}`] = m.body.data.adoptedMeals[0].babyDishes[0].id;
    }
    const love = async (off: number, mealId: number, rating: string, target = 'BABY') => {
      const r = await fx.mom.put(`/menus/meals/${mealId}/feedback`, { items: [{ dishId: dishIds[`${off}`], dinerTarget: target, rating }] });
      expect(r.status, r.raw).toBe(200);
    };
    await love(0, mealIds[0]!, 'LOVED'); // A 周一
    await love(4, mealIds[4]!, 'LOVED'); // A 周五 → A 共 2 次
    await love(1, mealIds[1]!, 'LOVED'); // B 周二 1 次
    await love(3, mealIds[3]!, 'LOVED'); // D 周四 1 次（更晚）
    await love(2, mealIds[2]!, 'NORMAL'); // C 一般，不计入
    const r = (await fx.mom.get('/review/weekly')).body.data;
    expect(r.ingredientDiversityCount).toBe(8);
    expect(r.diversityDeltaFromLastWeek).toBe(8 - 2);
    expect(r.babyTop3.map((x: any) => [x.dishName, x.lovedCount, x.latestDate])).toEqual([
      ['最爱A', 2, addDays(TODAY, 4)],
      ['最爱D', 1, addDays(TODAY, 3)],
      ['最爱B', 1, addDays(TODAY, 1)],
    ]);
    expect(r.babyTop3[0].imageUrl).toMatch(/curated/);
    expect(r.adultTop3).toEqual([]);
    // 上周查询不含本周数据
    const lw = (await fx.mom.get(`/review/weekly?weekStartDate=${lastWeekDay}`)).body.data;
    expect(lw.ingredientDiversityCount).toBe(2);
    expect(lw.babyTop3).toEqual([]);
  });

  it('百分比归一化：保留 1 位，微调后之和精确 100.0', () => {
    for (const counts of [[1, 1, 1, 1, 1], [1, 1, 1, 0, 0], [3, 3, 3, 3, 4], [7, 0, 0, 0, 0], [1, 2, 4, 8, 16]]) {
      const p = normalizePercentages(counts) as number[];
      expect(Math.round(p.reduce((a, b) => a + b, 0) * 10)).toBe(1000);
      for (const v of p) expect(Math.round(v * 10)).toBeCloseTo(v * 10, 6);
    }
    expect(normalizePercentages([4, 2, 2, 6, 6])).toEqual([20, 10, 10, 30, 30]);
    expect(normalizePercentages([1, 1, 1, 0, 0])).toEqual([33.4, 33.3, 33.3, 0, 0]);
    expect(normalizePercentages([0, 0, 0, 0, 0])).toEqual([null, null, null, null, null]);
  });
});

describe('微信定时提醒（D7）', () => {
  it('默认配置、保存持久化、一次性订阅额度累加、模板配置标识', async () => {
    const built = await makeApp({ env: { WECHAT_SUB_TEMPLATE_DAILY_SYNC: 'tpl_daily_x', WECHAT_SUB_TEMPLATE_WEEKLY_PLAN: '' } });
    const fx = await createFamily(built);
    const def = await fx.mom.get('/reminders/settings');
    expect(def.body.data).toEqual({ dailyEnabled: true, dailyTime: '20:30', dailyQuota: 0, weeklyEnabled: true, weeklyDayOfWeek: 7, weeklyTime: '19:00', weeklyQuota: 0, dailyTemplateConfigured: true, weeklyTemplateConfigured: false });
    const me = await fx.mom.get('/auth/me');
    expect(me.body.data.reminderTemplates).toEqual({ dailySyncTemplateId: 'tpl_daily_x', weeklyPlanTemplateId: '' });
    const upd = await fx.mom.put('/reminders/settings', { dailyEnabled: true, dailyTime: '21:00', weeklyEnabled: false, weeklyDayOfWeek: 6, weeklyTime: '18:30' });
    expect(upd.body.data).toMatchObject({ dailyTime: '21:00', weeklyEnabled: false, weeklyDayOfWeek: 6, weeklyTime: '18:30' });
    // 刷新后仍生效
    expect((await fx.mom.get('/reminders/settings')).body.data).toMatchObject({ dailyTime: '21:00', weeklyEnabled: false });
    expect((await fx.mom.put('/reminders/settings', { dailyEnabled: true, dailyTime: '25:00', weeklyEnabled: true, weeklyDayOfWeek: 7, weeklyTime: '19:00' })).status).toBe(400);
    expect((await fx.mom.put('/reminders/settings', { dailyEnabled: true, dailyTime: '20:30', weeklyEnabled: true, weeklyDayOfWeek: 8, weeklyTime: '19:00' })).status).toBe(400);
    // 额度累加（模板未配置的周提醒同样不报错）
    const a1 = await fx.mom.post('/reminders/subscribe-ack', { types: ['DAILY_SYNC'] });
    expect(a1.body.data.dailyQuota).toBe(1);
    const a2 = await fx.mom.post('/reminders/subscribe-ack', { types: ['DAILY_SYNC', 'WEEKLY_PLAN'] });
    expect(a2.body.data).toMatchObject({ dailyQuota: 2, weeklyQuota: 1 });
    // 额度按「家庭成员」独立记账
    expect((await fx.dad.get('/reminders/settings')).body.data.dailyQuota).toBe(0);
    expect((await fx.mom.post('/reminders/subscribe-ack', { types: [] })).status).toBe(400);
    expect((await fx.mom.post('/reminders/subscribe-ack', { types: ['BAD'] })).status).toBe(400);
    // 菜单页提示续订：额度 ≤1 时 lowReminderQuota=true
    const g = await fx.dad.get(`/menus/range?startDate=${TODAY}&endDate=${TODAY}`);
    expect(g.body.data.lowReminderQuota).toBe(true);
    const mom = await fx.mom.get(`/menus/range?startDate=${TODAY}&endDate=${TODAY}`);
    expect(mom.body.data.lowReminderQuota).toBe(false); // 周提醒已关闭，晚间提醒剩余 2 次（>1）
  });

  it('调度器：到点且有额度则推送并扣减、同日不重复；模板未配置时优雅跳过且不扣额度', async () => {
    const sent: Array<{ openid: string; templateId: string }> = [];
    const wechat: WechatApi = {
      jscode2session: async () => ({ openid: 'x' }),
      msgSecCheck: async () => ({ risky: false }),
      mediaCheckAsync: async () => {},
      sendSubscribeMessage: async (i) => (sent.push({ openid: i.openid, templateId: i.templateId }), { ok: true }),
    };
    const built = await makeApp({ env: { WECHAT_SUB_TEMPLATE_DAILY_SYNC: 'tpl_d', WECHAT_SUB_TEMPLATE_WEEKLY_PLAN: 'tpl_w' }, overrides: { wechat } });
    const fx = await createFamily(built);
    await fx.mom.put('/reminders/settings', { dailyEnabled: true, dailyTime: '20:30', weeklyEnabled: true, weeklyDayOfWeek: 1, weeklyTime: '10:00' });
    await fx.mom.post('/reminders/subscribe-ack', { types: ['DAILY_SYNC', 'WEEKLY_PLAN'] });
    await fx.mom.post('/reminders/subscribe-ack', { types: ['DAILY_SYNC'] });
    // 10:00 周一（FIXED_NOW = 2026-12-14 10:00 +08:00）：仅周提醒到点
    const r1 = await runDueReminders(built.deps);
    expect(sent.filter((s) => s.openid === fx.mom.openid).map((s) => s.templateId)).toEqual(['tpl_w']);
    expect(r1.sent).toBeGreaterThanOrEqual(1);
    const s1 = (await fx.mom.get('/reminders/settings')).body.data;
    expect(s1).toMatchObject({ weeklyQuota: 0, dailyQuota: 2 });
    // 同一天不重复发送
    await runDueReminders(built.deps);
    expect(sent.filter((s) => s.openid === fx.mom.openid && s.templateId === 'tpl_w')).toHaveLength(1);
    // 20:30 晚间提醒
    await runDueReminders(built.deps, new Date('2026-12-14T12:30:00.000Z'));
    expect(sent.filter((s) => s.openid === fx.mom.openid).map((s) => s.templateId)).toEqual(['tpl_w', 'tpl_d']);
    expect((await fx.mom.get('/reminders/settings')).body.data.dailyQuota).toBe(1);
    // 模板未配置：静默跳过，不报错也不扣额度
    const b2 = await makeApp({ overrides: { wechat } });
    const f2 = await createFamily(b2);
    await f2.mom.post('/reminders/subscribe-ack', { types: ['DAILY_SYNC'] });
    await f2.mom.put('/reminders/settings', { dailyEnabled: true, dailyTime: '10:00', weeklyEnabled: true, weeklyDayOfWeek: 1, weeklyTime: '10:00' });
    const before = sent.length;
    const res = await runDueReminders(b2.deps);
    expect(res.sent).toBe(0);
    expect(sent.length).toBe(before);
    expect((await f2.mom.get('/reminders/settings')).body.data.dailyQuota).toBe(1);
  });
});
