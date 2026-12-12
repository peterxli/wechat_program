import type { InventoryStatus, StorageCategory } from './constants';
import type { IngredientDictionary } from './ingredients';

export interface NeedItem {
  stdName: string;
  name: string;
  category: StorageCategory;
  /** 例如「周二晚餐 · 宝宝清蒸排骨 / 大人炖排骨」，同一餐次合并为一条 */
  sources: string[];
}

export interface GroceryComputation {
  toBuy: Array<NeedItem & { isLowStock: boolean }>;
  inStock: NeedItem[];
}

export interface RawNeed {
  stdName: string;
  name: string;
  category: StorageCategory;
  sourceKey: string; // 例：2026-12-15|DINNER
  sourceLabel: string; // 例：周二晚餐
  who: '宝宝' | '大人';
  dish: string;
}

/**
 * 买菜清单核心公式（PRD A.2 / spec grocery_dedup_and_filter）：
 *   toBuy = dedup(菜单非基础调味) − 库存 PLENTY
 * - LOW 保留待购并标「快没了」；OUT/未入库 保留待购；
 * - 基础调味（含其他调味类）仅在库存被显式标为 LOW/OUT 时入待购。
 */
export function computeGrocery(needs: RawNeed[], inventory: Map<string, { status: InventoryStatus }>, dict: IngredientDictionary): GroceryComputation {
  const merged = new Map<string, { item: NeedItem; order: number }>();
  let order = 0;
  for (const n of needs) {
    let e = merged.get(n.stdName);
    if (!e) {
      e = { item: { stdName: n.stdName, name: n.stdName, category: n.category, sources: [] }, order: order++ };
      merged.set(n.stdName, e);
    }
    // 同餐次来源聚合：「周二晚餐 · 宝宝清蒸排骨 / 大人炖排骨」
    const prefix = `${n.sourceLabel} · `;
    const idx = e.item.sources.findIndex((s) => s.startsWith(prefix));
    const piece = `${n.who}${n.dish}`;
    if (idx < 0) e.item.sources.push(`${prefix}${piece}`);
    else if (!e.item.sources[idx]!.slice(prefix.length).split(' / ').includes(piece)) e.item.sources[idx] += ` / ${piece}`;
  }
  const toBuy: GroceryComputation['toBuy'] = [];
  const inStock: NeedItem[] = [];
  for (const { item } of [...merged.values()].sort((a, b) => a.order - b.order)) {
    const st = inventory.get(item.stdName)?.status;
    const seasoning = dict.isSeasoningLike(item.stdName);
    if (seasoning) {
      if (st === 'LOW' || st === 'OUT') toBuy.push({ ...item, isLowStock: st === 'LOW' });
      continue;
    }
    if (st === 'PLENTY') inStock.push(item);
    else toBuy.push({ ...item, isLowStock: st === 'LOW' });
  }
  return { toBuy, inStock };
}
