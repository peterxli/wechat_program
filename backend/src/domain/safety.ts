import type { IngredientDictionary, RecipeIngredientItem } from './ingredients';

/** 过敏原/忌口「类别词」展开：用户常写「海鲜」「坚果」等泛称，需覆盖全部成员（宁可多排除，不可漏网）。 */
export const TERM_GROUPS: Record<string, string[]> = {
  海鲜: ['虾', '蟹', '鱼', '贝', '蛤', '蚌', '鱿', '墨鱼', '章鱼', '海参', '扇贝'],
  水产: ['虾', '蟹', '鱼', '贝', '蛤', '蚌', '鱿', '墨鱼', '章鱼', '海参', '扇贝'],
  鱼虾: ['虾', '蟹', '鱼', '贝', '蛤', '鱿', '墨鱼'],
  鱼类: ['鱼'],
  虾: ['虾'],
  蛋: ['蛋'],
  蛋类: ['蛋'],
  鸡蛋: ['鸡蛋', '蛋糕', '蛋液', '蛋黄', '蛋白', '蛋羹', '蛋饼', '蛋花'],
  牛奶: ['奶', '酪', '乳', '黄油'],
  奶: ['奶', '酪', '乳', '黄油'],
  奶制品: ['奶', '酪', '乳', '黄油'],
  乳制品: ['奶', '酪', '乳', '黄油'],
  乳糖: ['奶', '酪', '乳'],
  坚果: ['花生', '核桃', '杏仁', '腰果', '榛子', '开心果', '松子', '巴旦木', '夏威夷果', '板栗'],
  大豆: ['豆腐', '豆浆', '腐竹', '豆皮', '黄豆', '大豆', '豆干', '豆瓣'],
  豆制品: ['豆腐', '豆浆', '腐竹', '豆皮', '豆干', '豆瓣'],
  小麦: ['面粉', '面条', '馒头', '面包', '吐司', '饺', '包子', '花卷', '馄饨', '面筋', '蛋糕'],
  麸质: ['面粉', '面条', '馒头', '面包', '吐司', '饺', '包子', '花卷', '馄饨', '面筋', '燕麦', '蛋糕'],
  面粉: ['面粉', '面条', '馒头', '吐司', '饺', '包子', '花卷', '馄饨'],
};

export interface Restriction {
  label: string;
  matchIngredient(ing: { name: string; stdName: string }): boolean;
  matchName(recipeName: string): boolean;
}

export function buildRestriction(term: string, dict: IngredientDictionary): Restriction {
  const label = term.trim();
  const std = dict.resolve(label).stdName || label;
  const extra = [...new Set([...(TERM_GROUPS[label] ?? []), ...(TERM_GROUPS[std] ?? [])])];
  const needles = [...new Set([label, std, ...extra].filter((x) => x.length > 0))];
  return {
    label,
    matchIngredient(ing) {
      if (ing.stdName === std) return true;
      return needles.some((n) => ing.name.includes(n) || ing.stdName.includes(n));
    },
    matchName(recipeName) {
      return needles.some((n) => recipeName.includes(n));
    },
  };
}

export interface RestrictionSet {
  allergens: Restriction[];
  banned: Restriction[];
  hidden: Restriction[];
  adultTaboo: Restriction[];
  ageMonths: number;
}

export function buildRestrictions(
  dict: IngredientDictionary,
  input: { allergens: string[]; banned: string[]; hidden: string[]; adultTaboo: string[]; ageMonths: number },
): RestrictionSet {
  const mk = (xs: string[]) => xs.filter((x) => x.trim()).map((x) => buildRestriction(x, dict));
  return {
    allergens: mk(input.allergens),
    banned: mk(input.banned),
    hidden: mk(input.hidden),
    adultTaboo: mk(input.adultTaboo),
    ageMonths: input.ageMonths,
  };
}

export interface SafetySubject {
  name: string;
  /**
   * 菜谱受众。宝宝「绝对不吃」只约束宝宝菜与一锅出菜；大人专属菜（ADULT_ONLY 且按大人餐判定）不受其限制。
   * 缺省（未知）时按保守口径视为会与宝宝同桌，继续拦截。
   */
  targetAudience?: 'BABY_ONLY' | 'ADULT_ONLY' | 'ONE_POT_BOTH';
  ingredients: Array<Pick<RecipeIngredientItem, 'name' | 'stdName'>>;
  supportsHiddenVeg: boolean;
  minAgeMonths: number;
}

export interface SafetyVerdict {
  ok: boolean;
  /** 红线命中原因（过敏原:X / 绝对不吃:X / 大人忌口:X） */
  redlines: string[];
  /** 其他不适用原因（月龄、不太爱吃不可单做等） */
  blockers: string[];
  /** 命中「不太爱吃」并可藏入的食材 */
  hiddenMatched: string[];
}

/** 宝宝绝对不吃是否适用：大人专属菜（ADULT_ONLY 且大人餐次）豁免，其余一律适用。 */
export function bannedApplies(subject: Pick<SafetySubject, 'targetAudience'>, audience: 'BABY' | 'ADULT'): boolean {
  return !(audience === 'ADULT' && subject.targetAudience === 'ADULT_ONLY');
}

/**
 * L1/L3 共用的逐食材硬校验。
 * - 过敏原：宝宝餐与大人餐一律排除（同桌共用厨具/食材，防交叉污染，宁严勿漏）。
 * - 宝宝绝对不吃：只约束宝宝菜与一锅出菜（BABY_ONLY / ONE_POT_BOTH / 宝宝餐次）；大人专属菜（ADULT_ONLY 且大人餐次）不受限。
 * - 大人忌口：仅对大人餐生效；月龄与「不太爱吃」规则仅对宝宝餐生效。
 */
export function evaluateSafety(subject: SafetySubject, r: RestrictionSet, audience: 'BABY' | 'ADULT'): SafetyVerdict {
  const redlines: string[] = [];
  const blockers: string[] = [];
  const hiddenMatched: string[] = [];
  const hit = (rs: Restriction, includeName = true) =>
    subject.ingredients.some((i) => rs.matchIngredient(i)) || (includeName && rs.matchName(subject.name));
  for (const a of r.allergens) if (hit(a)) redlines.push(`过敏原:${a.label}`);
  if (bannedApplies(subject, audience)) for (const b of r.banned) if (hit(b)) redlines.push(`绝对不吃:${b.label}`);
  if (audience === 'ADULT') {
    for (const t of r.adultTaboo) if (hit(t)) redlines.push(`大人忌口:${t.label}`);
  } else {
    if (subject.minAgeMonths > r.ageMonths) blockers.push(`月龄不适合:需${subject.minAgeMonths}个月以上`);
    for (const h of r.hidden) {
      if (subject.ingredients.some((i) => h.matchIngredient(i)) || h.matchName(subject.name)) {
        const isCompositeHidden = subject.supportsHiddenVeg && subject.ingredients.length >= 3 && !h.matchName(subject.name);
        if (isCompositeHidden) hiddenMatched.push(h.label);
        else blockers.push(`不太爱吃:${h.label}（仅可藏入复合菜）`);
      }
    }
  }
  return { ok: redlines.length === 0 && blockers.length === 0, redlines, blockers, hiddenMatched };
}
