import { describe, expect, it } from 'vitest';
import { createFamily, makeApp, client, uid } from './helpers/app';

describe('smoke', () => {
  it('health + family + generate', async () => {
    const built = await makeApp();
    const anon = await built.app.inject({ method: 'GET', url: '/api/v1/health' });
    expect(anon.statusCode).toBe(200);
    const fx = await createFamily(built, { allergens: ['芒果'], bannedIngredients: ['苦瓜'], hiddenIngredients: ['胡萝卜'] });
    const gen = await fx.mom.post('/menus/generate', { startDate: '2026-12-14', days: 7, overwriteMode: 'ASK' });
    expect(gen.status, gen.raw).toBe(200);
    expect(gen.body.data.days).toHaveLength(7);
    const dinner = gen.body.data.days[0].meals.find((m: any) => m.mealType === 'DINNER');
    console.log(dinner.babyDishes.map((d: any) => d.name), dinner.adultDishes.map((d: any) => d.name), dinner.sharedIngredients);
    const again = await fx.mom.post('/menus/generate', { startDate: '2026-12-14', days: 7 });
    expect(again.status).toBe(409);
    expect(again.body.code).toBe('NEED_OVERWRITE_CONFIRM');
    expect(client(built, uid()).get).toBeDefined();
  });
});
