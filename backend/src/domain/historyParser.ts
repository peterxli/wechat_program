import { z } from 'zod';
import type { DinerTarget, MakerStyle, MealType, TargetAudience } from './constants';
import { matchCuratedImage } from './curatedImages';
import type { IngredientDictionary, RecipeIngredientItem } from './ingredients';
import type { RecipeModel } from './recipe';

export interface ParsedDraft {
  tempId: string;
  name: string;
  imageUrl: string;
  targetAudience: TargetAudience;
  mealTypes: MealType[];
  makerStyles: MakerStyle[];
  isFrozenSemi: boolean;
  ingredients: RecipeIngredientItem[];
  steps: string;
  babyPrepNotes: string;
  uncertainFields: string[];
  isIncompleteDraft: boolean;
  duplicateExistingId: number | null;
}

export const STEPS_PLACEHOLDER = '待补全做法';

interface RawItem {
  name: string;
  audience: DinerTarget | null;
  meal: MealType | null;
  detail: string;
  ingredientNames: string[];
  stepsText: string;
  frozen: boolean;
}

const STAPLE_DIRECTIVE = /^(?:大人)?(?:不用|不需要|不要|无需|不做|免)(?:做|煮)?(?:主食|饭)?$|^不用做主食|^(?:不|无)主食|^主食[:：]?(?:不用|不做)/;
const NOISE = /^(?:备注|提醒|注意|温馨提示|tips?|小贴士|实用小贴士|食材复用|提前解冻|顺路采购|谢谢|麻烦|辛苦)/i;
const HEADER = /^\s*[【\[]?\s*(宝宝|大人)(?:的)?\s*(早饭|早餐|午饭|午餐|晚饭|晚餐|加餐|饭|餐)?\s*[】\]]?\s*[：:]?\s*(.*)$/;

function mealOf(s: string | undefined): MealType | null {
  if (!s) return null;
  if (/早/.test(s)) return 'BREAKFAST';
  if (/午/.test(s)) return 'LUNCH';
  if (/晚/.test(s)) return 'DINNER';
  if (/加餐/.test(s)) return 'PM_SNACK';
  return null;
}

/** 按顶层分隔符拆分（括号内的逗号/顿号不拆） */
export function splitTopLevel(text: string, seps = '、，,；;\n'): string[] {
  const out: string[] = [];
  let depth = 0;
  let cur = '';
  for (const ch of text) {
    if ('（(【['.includes(ch)) depth++;
    else if ('）)】]'.includes(ch)) depth = Math.max(0, depth - 1);
    if (depth === 0 && seps.includes(ch)) {
      if (cur.trim()) out.push(cur.trim());
      cur = '';
    } else cur += ch;
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}

function extractParen(item: string): { name: string; detail: string } {
  const m = item.match(/^([^（(]*)[（(]([\s\S]*)[）)]\s*$/);
  if (m) return { name: m[1]!.trim(), detail: m[2]!.trim() };
  const m2 = item.match(/^([^（(]*)[（(]([\s\S]*)$/); // 缺右括号容错
  if (m2) return { name: m2[1]!.trim(), detail: m2[2]!.trim() };
  return { name: item.trim(), detail: '' };
}

function cleanName(raw: string): string {
  return raw
    .replace(/^[\s\-·•*\d]+[.、)）]?\s*/, '')
    .replace(/^[①②③④⑤⑥⑦⑧⑨⑩]\s*/, '')
    .replace(/[：:。.!！~]+$/g, '')
    .trim();
}

function scanRawItems(raw: string): RawItem[] {
  const lines = raw.replace(/\r/g, '').split('\n');
  const items: RawItem[] = [];
  let audience: DinerTarget | null = null;
  let meal: MealType | null = null;
  let last = null as RawItem | null;

  const pushInline = (text: string) => {
    for (const piece of splitTopLevel(text)) {
      const t = piece.trim();
      if (!t) continue;
      const pn = extractParen(cleanName(t) || t);
      const name = cleanName(pn.name);
      if (!name || [...name].length > 30 || [...name].length < 1) continue;
      if (STAPLE_DIRECTIVE.test(name) || /^不用做主食|^大人不用做主食/.test(name)) continue;
      if (NOISE.test(name) || /菜单来啦|如下|安排如下/.test(name)) continue;
      const it: RawItem = {
        name,
        audience,
        meal,
        detail: pn.detail,
        ingredientNames: [],
        stepsText: '',
        frozen: /(常备|冷冻|半成品|速冻)/.test(pn.detail) || /(常备|冷冻|半成品|速冻)/.test(t),
      };
      items.push(it);
      last = it;
    }
  };

  for (const line0 of lines) {
    let line = line0.trim();
    if (!line) continue;
    // 剥离前置日期/星期修饰（如「周四宝宝午饭：…」「明天晚餐：…」）
    line = line.replace(/^(?:今天|今日|明天|明日|后天|下?周[一二三四五六日天]|星期[一二三四五六日天]|\d{1,2}月\d{1,2}[日号])\s*[，,：:]?\s*/, '').trim();
    if (!line) continue;
    // 「晚餐 宝宝饭：…」「午餐：A、B」：先吸收餐次前缀
    const mealPrefix = line.match(/^(早餐|早饭|午餐|午饭|中午|晚餐|晚饭|晚上|加餐)\s*[：:，,]?\s*(.*)$/);
    if (mealPrefix && !/^(菜单|来啦)/.test(mealPrefix[2] ?? '')) {
      const m = mealOf(mealPrefix[1]);
      if (m) meal = m;
      if (!mealPrefix[2]) continue;
      line = mealPrefix[2].trim();
      if (!/^[【\[]?\s*(宝宝|大人)/.test(line)) {
        pushInline(line);
        continue;
      }
    }
    // 子弹行（A.5 完整版格式）：- 食材：… / - 做法…
    const bullet = line.match(/^[-·•*]\s*(食材|做法与宝宝细节|做法|宝宝细节|处理)\s*[：:]\s*(.+)$/);
    if (bullet && last) {
      if (bullet[1] === '食材') last.ingredientNames.push(...splitTopLevel(bullet[2]!).map((s) => s.replace(/^(少许|少量|适量)/, '').replace(/\s*\d+.*$/, '').trim()).filter(Boolean));
      else last.stepsText = last.stepsText ? `${last.stepsText}；${bullet[2]!.trim()}` : bullet[2]!.trim();
      continue;
    }
    const h = line.match(HEADER);
    if (h && (h[3] !== undefined) && (line.includes('：') || line.includes(':') || /^[【\[]/.test(line) || h[1] === '宝宝' || h[1] === '大人')) {
      const who = h[1] === '宝宝' ? 'BABY' : 'ADULT';
      // 仅当确是分区标题：以 宝宝/大人 开头且后面紧跟 饭/餐/冒号/括号标题
      const isHeader = /^[【\[]?\s*(宝宝|大人)(?:的)?\s*(早饭|早餐|午饭|午餐|晚饭|晚餐|加餐|饭|餐)?\s*[】\]]?\s*[：:]/.test(line) || /^[【\[]\s*(宝宝|大人)/.test(line);
      if (isHeader) {
        audience = who;
        const m = mealOf(h[2]);
        if (m) meal = m;
        const rest = h[3]!.trim();
        if (rest) pushInline(rest);
        else last = null;
        continue;
      }
    }
    // 上下文行：含餐次但不是菜品列表（如「明天（周三）晚餐菜单来啦：」「阿姨，今天晚饭：」）
    const ctxMeal = line.match(/(早餐|早饭|午餐|午饭|晚餐|晚饭|加餐)/);
    if (ctxMeal && /(菜单|来啦|安排|：|:)$/.test(line) && !/、/.test(line)) {
      meal = mealOf(ctxMeal[1]);
      continue;
    }
    if (/^[\d]+[.、)）]\s*/.test(line) || /^[①-⑩]/.test(line) || !audience) {
      pushInline(line);
      continue;
    }
    pushInline(line);
  }
  return items;
}

export interface ParseDeps {
  dict: IngredientDictionary;
  curated: Map<string, RecipeModel>;
  family: Map<string, number>;
}

function targetOf(set: Set<DinerTarget | null>): TargetAudience {
  const hasB = set.has('BABY');
  const hasA = set.has('ADULT');
  if (hasB && hasA) return 'ONE_POT_BOTH';
  if (hasA) return 'ADULT_ONLY';
  return 'BABY_ONLY';
}

const makerOf = (meals: MealType[]): MakerStyle[] => {
  const out: MakerStyle[] = [];
  if (meals.includes('BREAKFAST')) out.push('COUPLE_QUICK');
  if (meals.includes('LUNCH')) out.push('GRANDMA_HOME');
  if (meals.includes('DINNER')) out.push('AUNTIE_DINNER');
  return out;
};

/** 同一道菜内应视为同一项的标准食材（词典里分列为两条，但解析时不应重复出现） */
const SAME_ITEM_GROUP = new Map<string, string>([
  ['豆腐', '豆腐'],
  ['嫩豆腐', '豆腐'],
]);

export function buildDrafts(items: RawItem[], deps: ParseDeps, textHasMeal: MealType | null): ParsedDraft[] {
  const merged = new Map<string, { raw: RawItem; who: Set<DinerTarget | null>; explicitMeal: boolean; meals: Set<MealType> }>();
  for (const it of items) {
    const e = merged.get(it.name);
    if (!e) merged.set(it.name, { raw: it, who: new Set([it.audience]), explicitMeal: !!it.meal, meals: new Set(it.meal ? [it.meal] : []) });
    else {
      e.who.add(it.audience);
      if (it.meal) {
        e.explicitMeal = true;
        e.meals.add(it.meal);
      }
      if (!e.raw.detail && it.detail) e.raw.detail = it.detail;
    }
  }
  const drafts: ParsedDraft[] = [];
  let idx = 0;
  for (const { raw, who, explicitMeal, meals } of merged.values()) {
    const dict = deps.dict;
    const cur = deps.curated.get(raw.name);
    const nameStd = dict.findInText(raw.name);
    const detailStd = dict.findInText(raw.detail + raw.stepsText);
    const explicit = raw.ingredientNames.map((n) => dict.describe(n));
    const stdList: string[] = [];
    const ings: RecipeIngredientItem[] = [];
    const addStd = (std: string, display?: string) => {
      // 「嫩豆腐/豆腐」等同类标准食材在同一道菜里只保留先出现的一项（显式食材优先）
      const key = SAME_ITEM_GROUP.get(std) ?? std;
      if (stdList.some((x) => (SAME_ITEM_GROUP.get(x) ?? x) === key)) return;
      stdList.push(std);
      ings.push(display ? dict.describe(display) : dict.describe(std));
    };
    for (const e of explicit) addStd(e.stdName, e.name);
    for (const s of nameStd) addStd(s);
    for (const s of detailStd) addStd(s);
    if (cur) for (const i of cur.ingredients) addStd(i.stdName, i.name);

    const uncertain: string[] = [];
    const audience = targetOf(who);
    if (who.has(null) && who.size === 1) uncertain.push('targetAudience');
    const mealTypes: MealType[] = meals.size ? [...meals] : [textHasMeal ?? 'DINNER'];
    if (!explicitMeal && !textHasMeal) uncertain.push('mealTypes');
    const isBaby = audience !== 'ADULT_ONLY';
    const stepsOwn = raw.stepsText || '';
    const steps = stepsOwn || cur?.steps || (isBaby && raw.detail ? raw.detail : '');
    const prep = isBaby ? raw.detail || (raw.stepsText && !cur ? raw.stepsText : '') || cur?.babyPrepNotes || '' : '';
    if (!steps) uncertain.push('steps');
    if (ings.length === 0) uncertain.push('ingredients');
    if (isBaby && !prep) uncertain.push('babyPrepNotes');
    const frozen = raw.frozen || !!cur?.isFrozenSemi || ings.some((i) => dict.isFrozenDefault(i.stdName) && i.stdName === raw.name);
    const img = matchCuratedImage(raw.name, ings.map((i) => i.stdName), audience === 'ADULT_ONLY' ? 'ADULT' : 'BABY');
    drafts.push({
      tempId: `tmp_${++idx}`,
      name: raw.name,
      imageUrl: cur?.imageUrl || img.imageUrl,
      targetAudience: audience,
      mealTypes,
      makerStyles: makerOf(mealTypes),
      isFrozenSemi: frozen,
      ingredients: ings.map((i) => ({ name: i.name, stdName: i.stdName, amount: i.amount, storageCategory: i.storageCategory, nutritionGroup: i.nutritionGroup })),
      steps: steps || STEPS_PLACEHOLDER,
      babyPrepNotes: prep,
      uncertainFields: uncertain,
      isIncompleteDraft: !steps || ings.length === 0,
      duplicateExistingId: deps.family.get(raw.name) ?? null,
    });
  }
  return drafts;
}

export function parseHistoryRules(rawText: string, deps: ParseDeps): ParsedDraft[] {
  const items = scanRawItems(rawText);
  const m = rawText.match(/(早餐|早饭|午餐|午饭|晚餐|晚饭)/);
  const textMeal = m ? mealOf(m[1]) : null;
  return buildDrafts(items, deps, textMeal);
}

export const LlmHistorySchema = z.object({
  items: z
    .array(
      z.object({
        name: z.string().min(1).max(30),
        audience: z.enum(['BABY', 'ADULT', 'BOTH']).optional(),
        mealType: z.enum(['BREAKFAST', 'AM_SNACK', 'LUNCH', 'PM_SNACK', 'DINNER']).optional(),
        ingredients: z.array(z.string().max(15)).optional(),
        steps: z.string().max(500).optional(),
        babyPrepNotes: z.string().max(200).optional(),
        isFrozenSemi: z.boolean().optional(),
      }),
    )
    .min(1)
    .max(60),
});

export function draftsFromLlm(data: z.infer<typeof LlmHistorySchema>, deps: ParseDeps): ParsedDraft[] {
  const items: RawItem[] = [];
  for (const it of data.items) {
    const base = {
      name: it.name.trim(),
      meal: (it.mealType ?? null) as MealType | null,
      detail: it.babyPrepNotes ?? '',
      ingredientNames: it.ingredients ?? [],
      stepsText: it.steps ?? '',
      frozen: !!it.isFrozenSemi,
    };
    if (it.audience === 'BOTH') {
      items.push({ ...base, audience: 'BABY' }, { ...base, audience: 'ADULT' });
    } else items.push({ ...base, audience: (it.audience ?? null) as DinerTarget | null });
  }
  return buildDrafts(items, deps, null);
}
