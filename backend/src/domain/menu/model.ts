import type { DinerTarget, MealType } from '../constants';
import type { IngredientDictionary, RecipeIngredientItem } from '../ingredients';
import type { RecipeModel } from '../recipe';

/** meal_plan_dishes.dish_snapshot_json：保证删自家菜谱不影响历史回顾 */
export interface DishSnapshot {
  name: string;
  imageUrl: string;
  isFrozenSemi: boolean;
  supportsHiddenVeg: boolean;
  ingredients: RecipeIngredientItem[];
  steps: string;
  babyPrepNotes: string;
}

export function snapshotOf(r: RecipeModel): DishSnapshot {
  return {
    name: r.name,
    imageUrl: r.imageUrl,
    isFrozenSemi: r.isFrozenSemi,
    supportsHiddenVeg: r.supportsHiddenVeg,
    ingredients: r.ingredients.map(({ name, stdName, amount, storageCategory, nutritionGroup }) => ({
      name,
      stdName,
      amount,
      storageCategory,
      nutritionGroup,
    })),
    steps: r.steps,
    babyPrepNotes: r.babyPrepNotes,
  };
}

export interface PlannedDish {
  recipe: RecipeModel;
  target: DinerTarget;
  hiddenMatched: string[];
}

export interface PlannedMeal {
  date: string;
  mealType: MealType;
  makerLabel: string;
  adultIncludeStaple: boolean;
  sharedIngredients: string[];
  baby: PlannedDish[];
  adult: PlannedDish[];
}

/** 晚餐「一锅出」共用核心食材：宝宝菜与大人菜共有的核心食材（肉/鱼虾优先，其次主蔬菜）。 */
export function computeShared(
  baby: Array<{ ingredients: Array<Pick<RecipeIngredientItem, 'stdName'>> }>,
  adult: Array<{ ingredients: Array<Pick<RecipeIngredientItem, 'stdName'>> }>,
  dict: IngredientDictionary,
): string[] {
  const core = (ds: typeof baby) => {
    const out: string[] = [];
    for (const d of ds) for (const i of d.ingredients) if (dict.isCoreShared(i.stdName) && !out.includes(i.stdName)) out.push(i.stdName);
    return out;
  };
  const b = core(baby);
  const a = new Set(core(adult));
  const shared = b.filter((s) => a.has(s));
  const rank = (s: string) => (dict.get(s)?.nutritionGroup === 'VEG_FRUIT' ? 1 : 0);
  return shared.sort((x, y) => rank(x) - rank(y));
}
