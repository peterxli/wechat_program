import type { RouteRegistrar } from '../app';
import type { AppDeps } from '../context';
import { parseId, parseWith } from '../http';
import {
  FridgeAdoptSchema,
  FridgeRecommendSchema,
  MenuGenerateSchema,
  NlApplySchema,
  NlPreviewSchema,
  RangeQuerySchema,
  SwapDishSchema,
  SwapWholeSchema,
} from '../schemas/inventory';
import { FeedbackSaveSchema, MenuAddRecipeSchema } from '../schemas/recipe';
import { saveMealFeedback } from '../services/feedbackService';
import { adoptFridgeClear, recommendFridgeClear } from '../services/fridgeService';
import { addRecipeToMeal, swapCandidates, swapDish, swapWhole } from '../services/menuEdit';
import { generateMenus, getRange } from '../services/menuService';
import { applyNlAdjust, previewNlAdjust } from '../services/nlAdjustService';
import { shareTextFor } from '../services/shareService';

const param = (req: { params: unknown }, name: string) => (req.params as Record<string, string>)[name];

export function registerMenus(reg: RouteRegistrar, deps: AppDeps) {
  reg('get', '/menus/range', { auth: 'member' }, async (c) => {
    const q = parseWith(RangeQuerySchema, c.req.query);
    return getRange(deps, c.family, q.startDate, q.endDate, c.today);
  });

  reg('post', '/menus/generate', { auth: 'admin' }, async (c) => {
    const b = parseWith(MenuGenerateSchema, c.req.body);
    return generateMenus(
      deps,
      c.family,
      {
        startDate: b.startDate,
        days: b.days,
        preferInventory: b.preferInventory ?? true,
        overwriteMode: b.overwriteMode ?? 'ASK',
        adultDinerCountOverride: b.adultDinerCountOverride,
        adultDishCountRuleOverride: b.adultDishCountRuleOverride,
        adultIncludeStapleOverride: b.adultIncludeStapleOverride,
      },
      c.today,
    );
  });

  reg('post', '/menus/fridge-clear/recommend', { auth: 'admin' }, async (c) => {
    const b = parseWith(FridgeRecommendSchema, c.req.body);
    return recommendFridgeClear(deps, c.family, b, c.today);
  });

  reg('post', '/menus/fridge-clear/adopt', { auth: 'admin' }, async (c) => {
    const b = parseWith(FridgeAdoptSchema, c.req.body);
    return adoptFridgeClear(deps, c.family, b, c.today);
  });

  reg('post', '/menus/add-recipe', { auth: 'admin' }, async (c) => {
    const b = parseWith(MenuAddRecipeSchema, c.req.body);
    return addRecipeToMeal(deps, c.family, b, c.today);
  });

  reg('get', '/menus/dishes/{dishId}/swap-candidates', { auth: 'admin' }, async (c) =>
    swapCandidates(deps, c.family, parseId(param(c.req, 'dishId'), 'dishId'), c.today),
  );

  reg('post', '/menus/dishes/{dishId}/swap', { auth: 'admin' }, async (c) => {
    const b = parseWith(SwapDishSchema, c.req.body);
    return swapDish(deps, c.family, parseId(param(c.req, 'dishId'), 'dishId'), BigInt(b.newRecipeId), b.expectedVersion, c.today);
  });

  reg('post', '/menus/meals/{mealPlanId}/swap-whole', { auth: 'admin' }, async (c) => {
    const b = parseWith(SwapWholeSchema, c.req.body);
    return swapWhole(deps, c.family, parseId(param(c.req, 'mealPlanId'), 'mealPlanId'), b.expectedVersion, c.today);
  });

  reg('post', '/menus/nl-adjust/preview', { auth: 'admin' }, async (c) => {
    const b = parseWith(NlPreviewSchema, c.req.body);
    return previewNlAdjust(deps, c.family, b.instruction, b.contextDate, c.today);
  });

  reg('post', '/menus/nl-adjust/apply', { auth: 'admin' }, async (c) => {
    const b = parseWith(NlApplySchema, c.req.body);
    return applyNlAdjust(deps, c.family, b.previewToken, c.today);
  });

  reg('get', '/menus/meals/{mealPlanId}/share-text', { auth: 'member' }, async (c) => {
    const q = c.req.query as { recipientLabel?: string };
    return shareTextFor(deps, c.family, parseId(param(c.req, 'mealPlanId'), 'mealPlanId'), q.recipientLabel, c.today);
  });

  reg('put', '/menus/meals/{mealPlanId}/feedback', { auth: 'admin' }, async (c) => {
    const b = parseWith(FeedbackSaveSchema, c.req.body);
    return saveMealFeedback(deps, c.family, parseId(param(c.req, 'mealPlanId'), 'mealPlanId'), b.items);
  });
}
