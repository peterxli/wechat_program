import type { Db } from '../db';
import type { InventoryStatus, NutritionGroup, StorageCategory } from './constants';

export interface RecipeIngredientItem {
  name: string;
  stdName: string;
  amount: string;
  storageCategory: StorageCategory;
  nutritionGroup: NutritionGroup;
  inventoryStatus?: InventoryStatus | null;
}

export interface IngredientRow {
  id: number;
  stdName: string;
  storageCategory: StorageCategory;
  nutritionGroup: NutritionGroup;
  isBasicSeasoning: boolean;
  isCoreShared: boolean;
  defaultFrozen: boolean;
}

/** 主食类标准食材（计入多样性，不计入五大类营养分布，不作为「核心复用」） */
export const STAPLE_STD = new Set([
  '大米', '小米', '糯米', '燕麦', '面粉', '面条', '吐司', '馒头', '藜麦', '奶香黑芝麻馒头', '奶香小花卷', '高铁米粉',
]);

export function cleanName(raw: string): string {
  return raw
    .replace(/[（(][^）)]*[）)]/g, '')
    .replace(/\s+/g, '')
    .replace(/^[\d.]+[、.．)]/, '')
    .trim();
}

/** 标准食材词典 + 同义词表（内存索引，启动加载，可 reload） */
export class IngredientDictionary {
  private byStd = new Map<string, IngredientRow>();
  private aliasToStd = new Map<string, string>();
  private keysDesc: string[] = [];

  static fromRows(
    rows: IngredientRow[],
    aliases: Array<{ alias: string; std: string }>,
  ): IngredientDictionary {
    const d = new IngredientDictionary();
    d.load(rows, aliases);
    return d;
  }

  static async fromDb(db: Db): Promise<IngredientDictionary> {
    const d = new IngredientDictionary();
    await d.reload(db);
    return d;
  }

  async reload(db: Db): Promise<void> {
    const ings = await db.ingredient.findMany();
    const als = await db.ingredientAlias.findMany();
    const byId = new Map(ings.map((i) => [i.id, i.stdName]));
    this.load(
      ings.map((i) => ({
        id: Number(i.id),
        stdName: i.stdName,
        storageCategory: i.storageCategory as StorageCategory,
        nutritionGroup: i.nutritionGroup as NutritionGroup,
        isBasicSeasoning: i.isBasicSeasoning,
        isCoreShared: i.isCoreShared,
        defaultFrozen: i.defaultFrozen,
      })),
      als.map((a) => ({ alias: a.aliasName, std: byId.get(a.ingredientId) ?? '' })).filter((a) => a.std),
    );
  }

  private load(rows: IngredientRow[], aliases: Array<{ alias: string; std: string }>) {
    this.byStd = new Map(rows.map((r) => [r.stdName, r]));
    this.aliasToStd = new Map(aliases.map((a) => [a.alias, a.std]));
    this.keysDesc = [...new Set([...this.byStd.keys(), ...this.aliasToStd.keys()])].sort((a, b) => b.length - a.length);
  }

  get size() {
    return this.byStd.size;
  }
  get aliasSize() {
    return this.aliasToStd.size;
  }
  rows(): IngredientRow[] {
    return [...this.byStd.values()];
  }
  get(std: string): IngredientRow | undefined {
    return this.byStd.get(std);
  }

  /** 名称 -> 标准名；未知食材返回清洗后的原名（known=false） */
  resolve(raw: string): { stdName: string; known: boolean } {
    const name = cleanName(raw);
    if (!name) return { stdName: '', known: false };
    if (this.byStd.has(name)) return { stdName: name, known: true };
    const al = this.aliasToStd.get(name);
    if (al) return { stdName: al, known: true };
    for (const key of this.keysDesc) {
      if (key.length >= 2 && name.includes(key)) {
        const std = this.byStd.has(key) ? key : this.aliasToStd.get(key)!;
        return { stdName: std, known: true };
      }
    }
    return { stdName: name, known: false };
  }

  isBasicSeasoning(std: string): boolean {
    return this.byStd.get(std)?.isBasicSeasoning ?? false;
  }
  /** 调味类（基础调味 + 其他 SEASONING 组非主食）：不计入买菜待购与食材多样性 */
  isSeasoningLike(std: string): boolean {
    const r = this.byStd.get(std);
    if (!r) return false;
    return r.isBasicSeasoning || (r.nutritionGroup === 'SEASONING' && !STAPLE_STD.has(std));
  }
  isCoreShared(std: string): boolean {
    return this.byStd.get(std)?.isCoreShared ?? false;
  }
  isFrozenDefault(std: string): boolean {
    const r = this.byStd.get(std);
    return !!r && (r.defaultFrozen || r.storageCategory === 'FROZEN_SEMI');
  }

  /** 在文本中按最长优先、不重叠扫描已知食材，返回标准名（按出现顺序去重） */
  findInText(text: string): string[] {
    const used: boolean[] = new Array(text.length).fill(false);
    const hits: Array<{ pos: number; std: string }> = [];
    for (const key of this.keysDesc) {
      if (key.length < 2 && !['梨', '葱', '姜', '蒜'].includes(key)) continue;
      let from = 0;
      for (;;) {
        const i = text.indexOf(key, from);
        if (i < 0) break;
        from = i + key.length;
        let overlap = false;
        for (let k = i; k < i + key.length; k++) if (used[k]) overlap = true;
        if (overlap) continue;
        for (let k = i; k < i + key.length; k++) used[k] = true;
        hits.push({ pos: i, std: this.byStd.has(key) ? key : this.aliasToStd.get(key)! });
      }
    }
    hits.sort((a, b) => a.pos - b.pos);
    return [...new Set(hits.map((h) => h.std))];
  }

  /** 构造 RecipeIngredientItem（未知食材按名称启发式推断分类） */
  describe(rawName: string, amount = '适量'): RecipeIngredientItem {
    const name = rawName.trim();
    const { stdName, known } = this.resolve(name);
    const row = this.byStd.get(stdName);
    if (row) {
      return {
        name,
        stdName,
        amount: amount || '适量',
        storageCategory: row.storageCategory,
        nutritionGroup: row.nutritionGroup,
      };
    }
    const g = guessCategory(stdName);
    return { name, stdName, amount: amount || '适量', storageCategory: g.storage, nutritionGroup: g.nutrition };
  }
}

export const NON_FOOD_KEYWORDS = [
  '抽纸', '纸巾', '卫生纸', '厨房纸', '湿巾', '洗洁精', '洗衣液', '洗衣粉', '洗发', '沐浴', '牙膏', '牙刷', '垃圾袋',
  '保鲜膜', '保鲜袋', '餐巾', '一次性', '电池', '洗手液', '消毒', '清洁', '柔顺剂', '漂白', '尿不湿', '纸尿裤', '口罩',
  '塑料袋', '购物袋', '包装费', '配送费', '运费', '优惠', '满减', '小计', '合计', '订单',
];

export function isNonFood(label: string): boolean {
  return NON_FOOD_KEYWORDS.some((k) => label.includes(k));
}

function guessCategory(name: string): { storage: StorageCategory; nutrition: NutritionGroup } {
  if (/酱|油|盐|醋|糖|粉|料|椒面|胡椒/.test(name)) return { storage: 'GRAIN_DRY', nutrition: 'SEASONING' };
  if (/猪|牛|羊|排骨|肉/.test(name)) return { storage: 'MEAT_EGG_SEAFOOD', nutrition: /鸡|鸭|禽/.test(name) ? 'WHITE_MEAT' : 'RED_MEAT' };
  if (/鸡|鸭|鹅/.test(name)) return { storage: 'MEAT_EGG_SEAFOOD', nutrition: 'WHITE_MEAT' };
  if (/鱼|虾|蟹|贝|蛤|鱿|海参/.test(name)) return { storage: 'MEAT_EGG_SEAFOOD', nutrition: 'FISH_SHRIMP' };
  if (/蛋/.test(name)) return { storage: 'MEAT_EGG_SEAFOOD', nutrition: 'EGG_DAIRY_BEAN' };
  if (/奶|酪|豆浆/.test(name)) return { storage: 'FRUIT_DAIRY', nutrition: 'EGG_DAIRY_BEAN' };
  if (/豆腐|豆干|豆皮/.test(name)) return { storage: 'FRESH_VEG', nutrition: 'EGG_DAIRY_BEAN' };
  if (/果|莓|瓜$|桃|梨|橙|柚|蕉|枣|提子|葡萄|柿/.test(name) && !/苦瓜|黄瓜|冬瓜|丝瓜|南瓜|西葫芦/.test(name))
    return { storage: 'FRUIT_DAIRY', nutrition: 'VEG_FRUIT' };
  if (/冷冻|速冻|馄饨|饺|包子|丸|汤圆/.test(name)) return { storage: 'FROZEN_SEMI', nutrition: 'RED_MEAT' };
  if (/米|面|饭|粥|麦|薯条|馒头|吐司|面包|饼|干|粉/.test(name)) return { storage: 'GRAIN_DRY', nutrition: 'SEASONING' };
  return { storage: 'FRESH_VEG', nutrition: 'VEG_FRUIT' };
}
