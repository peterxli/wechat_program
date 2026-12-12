import type { AppDeps, FamilyCtx } from '../context';
import {
  GROCERY_ORDER,
  MEAL_LABEL,
  STORAGE_LABEL,
  type MealType,
  type StorageCategory,
} from '../domain/constants';
import { computeGrocery, type NeedItem, type RawNeed } from '../domain/groceryCore';
import { loadInventory } from '../domain/menu/context';
import { addDays, fromDbDate, mondayOf, weekdayLabel, type DateStr } from '../lib/date';
import { E } from '../errors';
import { fetchMealRows, snapshotOfRow, type MealRow } from './menuDto';

export function needsFromMeals(rows: MealRow[], deps: Pick<AppDeps, 'dict'>): RawNeed[] {
  const out: RawNeed[] = [];
  for (const m of rows) {
    const date = fromDbDate(m.planDate);
    const label = `${weekdayLabel(date)}${MEAL_LABEL[m.mealType as MealType]}`;
    // 来源展示顺序：宝宝菜在前、大人菜在后（PRD A.2 示例「宝宝清蒸排骨 / 大人炖排骨」）
    const ordered = [...m.dishes.filter((d) => d.dinerTarget === 'BABY'), ...m.dishes.filter((d) => d.dinerTarget !== 'BABY')];
    for (const d of ordered) {
      const snap = snapshotOfRow(d);
      for (const ing of snap.ingredients) {
        const r = deps.dict.resolve(ing.name);
        const std = ing.stdName || r.stdName;
        out.push({
          stdName: std,
          name: ing.name,
          category: ing.storageCategory as StorageCategory,
          sourceKey: `${date}|${m.mealType}`,
          sourceLabel: label,
          who: d.dinerTarget === 'BABY' ? '宝宝' : '大人',
          dish: snap.name,
        });
      }
    }
  }
  return out;
}

export function resolveScope(scope: string | undefined, startDate: DateStr | undefined, endDate: DateStr | undefined, today: DateStr): { start: DateStr; end: DateStr } {
  if (startDate && endDate) {
    if (endDate < startDate) throw E.validation('结束日期不能早于开始日期', [{ field: 'endDate', message: '结束日期不能早于开始日期' }]);
    if (addDays(startDate, 60) < endDate) throw E.validation('自定义范围最多 60 天', [{ field: 'endDate', message: '自定义范围最多 60 天' }]);
    return { start: startDate, end: endDate };
  }
  switch (scope ?? 'TOMORROW') {
    case 'TOMORROW':
      return { start: addDays(today, 1), end: addDays(today, 1) };
    case 'NEXT_3_DAYS':
      return { start: addDays(today, 1), end: addDays(today, 3) };
    case 'THIS_WEEK': {
      const mon = mondayOf(today);
      return { start: mon, end: addDays(mon, 6) };
    }
    case 'CUSTOM':
      throw E.validation('自定义范围需提供 startDate 与 endDate', [{ field: 'startDate', message: '自定义范围需提供 startDate 与 endDate' }]);
    default:
      throw E.validation('scope 不合法', [{ field: 'scope', message: 'scope 不合法' }]);
  }
}

export async function groceryList(deps: AppDeps, fam: FamilyCtx, range: { start: DateStr; end: DateStr }) {
  const [rows, inv, manual] = await Promise.all([
    fetchMealRows(deps.db, fam.familyId, range.start, range.end),
    loadInventory(deps, fam.familyId),
    deps.db.groceryManualItem.findMany({ where: { familyId: fam.familyId }, orderBy: { id: 'asc' } }),
  ]);
  const comp = computeGrocery(needsFromMeals(rows, deps), inv, deps.dict);
  type Entry = NeedItem & { isLowStock: boolean; isManual: boolean; manualItemId: number | null; checked: boolean };
  const toBuy: Entry[] = comp.toBuy.map((i) => ({ ...i, isManual: false, manualItemId: null, checked: false }));
  let inStock: Entry[] = comp.inStock.map((i) => ({ ...i, isLowStock: false, isManual: false, manualItemId: null, checked: false }));

  for (const mi of manual) {
    const std = deps.dict.resolve(mi.name).stdName || mi.name;
    if (mi.isOverride) {
      const idx = inStock.findIndex((i) => i.stdName === std);
      if (idx >= 0) {
        const [moved] = inStock.splice(idx, 1);
        toBuy.push({ ...moved!, isManual: true, manualItemId: Number(mi.id), checked: mi.checked });
        continue;
      }
    }
    const exist = toBuy.find((i) => i.stdName === std);
    if (exist) {
      exist.isManual = true;
      exist.manualItemId = Number(mi.id);
      if (!exist.sources.includes('手动添加')) exist.sources.push('手动添加');
      continue;
    }
    // 手动项：库存若显示「有」且非「仍要买」则仍显示（用户主动添加即需要购买）
    toBuy.push({
      stdName: std,
      name: mi.name,
      category: mi.category as StorageCategory,
      sources: ['手动添加'],
      isLowStock: inv.get(std)?.status === 'LOW',
      isManual: true,
      manualItemId: Number(mi.id),
      checked: mi.checked,
    });
  }
  inStock = inStock.filter((i) => !toBuy.some((t) => t.stdName === i.stdName));

  const toDto = (i: Entry) => ({
    key: i.manualItemId !== null && i.sources.every((s) => s === '手动添加') ? `manual:${i.manualItemId}` : `std:${i.stdName}`,
    name: i.name,
    stdName: i.stdName,
    category: i.category,
    isManual: i.isManual,
    manualItemId: i.manualItemId,
    isLowStock: i.isLowStock,
    sources: i.sources,
    checked: i.checked,
  });
  const groups = GROCERY_ORDER.map((category) => ({
    category,
    categoryLabel: STORAGE_LABEL[category],
    items: toBuy.filter((i) => i.category === category).map(toDto),
  })).filter((g) => g.items.length > 0);

  const copyText = buildCopyText(range, groups);
  return {
    startDate: range.start,
    endDate: range.end,
    toBuyCount: toBuy.length,
    inStockCount: inStock.length,
    toBuyGroups: groups,
    inStockItems: inStock.map(toDto),
    copyText,
  };
}

export function buildCopyText(range: { start: DateStr; end: DateStr }, groups: Array<{ categoryLabel: string; items: Array<{ name: string; isLowStock: boolean }> }>): string {
  const title = range.start === range.end ? `买菜清单（${range.start}）` : `买菜清单（${range.start} ~ ${range.end}）`;
  if (groups.length === 0) return `${title}\n家里食材都很充足，目前无需额外买菜`;
  const lines = [title];
  for (const g of groups) {
    lines.push('', `【${g.categoryLabel}】`);
    for (const i of g.items) lines.push(`□ ${i.name}${i.isLowStock ? '（快没了）' : ''}`);
  }
  return lines.join('\n');
}
