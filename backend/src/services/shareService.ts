import type { AppDeps, FamilyCtx } from '../context';
import { MAKER_CALL, MEAL_LABEL, type MealType } from '../domain/constants';
import { loadInventory } from '../domain/menu/context';
import type { IngredientDictionary, RecipeIngredientItem } from '../domain/ingredients';
import { computeShared } from '../domain/menu/model';
import { E } from '../errors';
import { addDays, diffDays, fromDbDate, monthDay, weekdayLabel, type DateStr } from '../lib/date';
import { fetchMealRow, snapshotOfRow, type DishRow, type MealRow } from './menuDto';

const MEASURE: Record<string, string> = {
  菠菜: '一把', 青菜: '一把', 空心菜: '一把', 油麦菜: '一把', 豆角: '一把', 生菜: '一颗',
  黄瓜: '一根', 胡萝卜: '一根', 茄子: '一根', 丝瓜: '一根', 莴笋: '一根', 山药: '一根', 白萝卜: '一根', 芦笋: '一把',
  西兰花: '一颗', 菜花: '一颗', 白菜: '一颗', 圆白菜: '一颗', 娃娃菜: '一颗', 西葫芦: '一个',
  西红柿: '几个', 土豆: '几个', 青椒: '几个', 洋葱: '一个', 红薯: '几个', 紫薯: '几个',
  南瓜: '一块', 冬瓜: '一块', 豆腐: '一块', 嫩豆腐: '一盒', 香菇: '一盒', 口蘑: '一盒', 金针菇: '一包', 莲藕: '一节', 彩椒: '一个',
};
export const measureOf = (std: string): string => `${MEASURE[std] ?? '一份'}${std}`;

export function dayWord(date: DateStr, today: DateStr): string {
  const d = diffDays(date, today);
  if (d === 0) return '今天';
  if (d === 1) return '明天';
  if (d === 2) return '后天';
  return monthDay(date);
}

export function joinAnd(items: string[], sep = '、', last = '和'): string {
  if (items.length <= 1) return items.join('');
  if (items.length === 2) return `${items[0]}${last}${items[1]}`;
  return `${items.slice(0, -1).join(sep)}${last}${items[items.length - 1]}`;
}

export function formatIngredient(i: Pick<RecipeIngredientItem, 'name' | 'amount'>): string {
  const a = (i.amount ?? '').trim();
  if (!a || a === '适量') return i.name;
  if (/^(少许|少量|几滴|适量)/.test(a)) return `${a.replace(/^适量$/, '')}${i.name}`;
  return `${i.name} ${a}`;
}

function ingredientLine(ings: RecipeIngredientItem[]): string {
  return ings.map(formatIngredient).join('、').replace('葱、姜、蒜', '葱姜蒜');
}

const THAW_WHEN: Record<MealType, string> = {
  BREAKFAST: '前一晚',
  AM_SNACK: '前一晚',
  LUNCH: '上午',
  PM_SNACK: '中午',
  DINNER: '下午',
};

function babyText(steps: string, notes: string): string {
  const s = steps.trim();
  const n = notes.trim();
  if (!n || s.includes(n)) return s;
  if (!s) return n;
  return `${s}；${n}`;
}

export function buildShareText(
  m: MealRow,
  dict: IngredientDictionary,
  inv: Map<string, { status: string }>,
  today: DateStr,
  recipientLabel?: string,
): { recipientLabel: string; mealType: string; text: string } {
  const date = fromDbDate(m.planDate);
  const mealType = m.mealType as MealType;
  const label = recipientLabel?.trim() || MAKER_CALL[m.makerLabel] || '家人';
  const baby = m.dishes.filter((d) => d.dinerTarget === 'BABY');
  const adult = m.dishes.filter((d) => d.dinerTarget === 'ADULT');
  const snaps = (ds: DishRow[]) => ds.map((d) => ({ d, s: snapshotOfRow(d) }));
  const babyS = snaps(baby);
  const adultS = snaps(adult);
  const lines: string[] = [];
  lines.push(`${label}，${dayWord(date, today)}（${weekdayLabel(date)}）${MEAL_LABEL[mealType]}菜单来啦：`, '');

  lines.push(mealType === 'AM_SNACK' || mealType === 'PM_SNACK' ? '【宝宝加餐】' : '【宝宝饭】');
  babyS.forEach(({ s }, i) => {
    lines.push(`${i + 1}. ${s.name}${s.isFrozenSemi ? '（常备冷冻半成品）' : ''}`);
    lines.push(`- 食材：${ingredientLine(s.ingredients)}`);
    lines.push(`- 做法与宝宝细节：${babyText(s.steps, s.babyPrepNotes)}`);
  });

  if (mealType === 'DINNER' && adultS.length > 0) {
    lines.push('', m.adultIncludeStaple ? '【大人饭】' : '【大人饭】不用做主食');
    adultS.forEach(({ s }, i) => {
      lines.push(`${i + 1}. ${s.name}${s.isFrozenSemi ? '（常备冷冻半成品）' : ''}`);
      lines.push(`- 食材：${ingredientLine(s.ingredients)}`);
      lines.push(`- 做法：${s.steps.trim()}`);
    });
  }

  // ---- 实用小贴士 ----
  const tips: string[] = [];
  const shared =
    mealType === 'DINNER'
      ? computeShared(babyS.map((x) => x.s), adultS.map((x) => x.s), dict)
      : [];
  if (shared.length > 0) tips.push(`- 食材复用：${shared.join('、')}宝宝饭和大人饭共用，可以一起焯水切配更省事`);

  const allIngs = [...babyS, ...adultS].flatMap((x) => x.s.ingredients);
  const frozen: string[] = [];
  for (const x of [...babyS, ...adultS]) {
    for (const i of x.s.ingredients) {
      if (dict.isSeasoningLike(i.stdName)) continue;
      if ((dict.isFrozenDefault(i.stdName) || i.storageCategory === 'FROZEN_SEMI') && i.stdName !== '玉米粒' && !frozen.includes(i.stdName)) frozen.push(i.stdName);
    }
  }
  if (frozen.length > 0) tips.push(`- 提前解冻：${joinAnd(frozen, '、', '与')}记得${THAW_WHEN[mealType]}提前从冷冻层拿出解冻`);

  const veg: string[] = [];
  for (const i of allIngs) {
    if (i.storageCategory === 'FRESH_VEG' && !dict.isSeasoningLike(i.stdName) && !dict.isBasicSeasoning(i.stdName) && !veg.includes(i.stdName)) veg.push(i.stdName);
  }
  const need: Array<{ std: string; phrase: string }> = [];
  for (const std of veg) {
    const st = inv.get(std)?.status;
    if (st === 'PLENTY') continue;
    need.push({ std, phrase: st === 'LOW' ? `${std}快没了` : st === 'OUT' ? `${std}已用完` : `${std}还没有库存` });
  }
  if (need.length > 0) {
    tips.push(`- 顺路采购：家里${need.map((n) => n.phrase).join('、')}，${dayWord(date, today)}顺路买${joinAnd(need.map((n) => measureOf(n.std)))}`);
  }
  if (tips.length > 0) lines.push('', '【实用小贴士】', ...tips);

  return { recipientLabel: label, mealType: MEAL_LABEL[mealType], text: lines.join('\n') };
}

export async function shareTextFor(deps: AppDeps, fam: FamilyCtx, mealPlanId: bigint, recipientLabel: string | undefined, today: DateStr) {
  const row = await fetchMealRow(deps.db, fam.familyId, mealPlanId);
  if (!row) {
    const other = await deps.db.mealPlan.findUnique({ where: { id: mealPlanId }, select: { familyId: true } });
    if (other) throw E.forbiddenFamily();
    throw E.notFound('餐次不存在');
  }
  const inv = await loadInventory(deps, fam.familyId);
  return buildShareText(row, deps.dict, inv, today, recipientLabel);
}

export { addDays };
