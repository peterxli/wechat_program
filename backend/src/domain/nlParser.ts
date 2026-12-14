// 大白话调餐：确定性中文规则解析器（LLM 不可用/失败时的兜底，亦是 LLM 输出的对照基线）。
import { addDays, isoWeekday, mondayOf, type DateStr } from '../lib/date';
import type { DinerTarget, FlavorTag, MealType } from './constants';

export type NlOp =
  | { kind: 'STAPLE'; date: DateStr; on: boolean }
  | { kind: 'ADD_DISH'; date: DateStr; meal: MealType; target: DinerTarget; keyword: string }
  | { kind: 'REPLACE'; date: DateStr; meal: MealType | null; target: DinerTarget | null; from: string; to: string | null }
  | { kind: 'FLAVOR'; date: DateStr; meal: MealType; tag: FlavorTag };

export interface NlParseResult {
  ops: NlOp[];
  summary: string[];
}

const CN_NUM: Record<string, number> = { 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 日: 7, 天: 7, 末: 7 };

export function parseDateWord(text: string, today: DateStr): { date: DateStr; meal?: MealType } | null {
  const m1 = text.match(/(今晚|今天晚上|今晚上)/);
  if (m1) return { date: today, meal: 'DINNER' };
  if (/(明晚|明天晚上|明晚上)/.test(text)) return { date: addDays(today, 1), meal: 'DINNER' };
  if (/(后天晚上|后晚)/.test(text)) return { date: addDays(today, 2), meal: 'DINNER' };
  if (/(今天|今日|今早|今中午)/.test(text)) return { date: today };
  if (/(明天|明日|明早|明中午)/.test(text)) return { date: addDays(today, 1) };
  if (/后天/.test(text)) return { date: addDays(today, 2) };
  const wk = text.match(/(下)?(?:周|星期|礼拜)([一二三四五六日天末])/);
  if (wk) {
    const idx = CN_NUM[wk[2]!]!;
    const mon = mondayOf(today);
    let d = addDays(mon, idx - 1 + (wk[1] ? 7 : 0));
    if (!wk[1] && d < today) d = addDays(d, 7);
    return { date: d };
  }
  const md = text.match(/(\d{1,2})月(\d{1,2})[日号]/);
  if (md) {
    const y = today.slice(0, 4);
    let d = `${y}-${md[1]!.padStart(2, '0')}-${md[2]!.padStart(2, '0')}`;
    if (d < today) d = `${Number(y) + 1}-${d.slice(5)}`;
    return { date: d };
  }
  return null;
}

export function parseMealWord(text: string): MealType | null {
  if (/(上午加餐|早加餐|上午的加餐|上午茶)/.test(text)) return 'AM_SNACK';
  if (/(下午加餐|下午茶|下午的加餐|加餐)/.test(text)) return 'PM_SNACK';
  if (/(早饭|早餐|早上|早点)/.test(text)) return 'BREAKFAST';
  if (/(午饭|午餐|中午|中饭)/.test(text)) return 'LUNCH';
  if (/(晚饭|晚餐|晚上|今晚|明晚|夜宵|那顿)/.test(text) && !/那顿/.test(text)) return 'DINNER';
  if (/晚/.test(text)) return 'DINNER';
  return null;
}

export function parseWho(text: string): DinerTarget | null {
  const b = /(宝宝|孩子|娃|小朋友|宝贝)/.test(text);
  const a = /(大人|爸妈|爸爸妈妈|我们俩|夫妻|我们)/.test(text);
  if (b && !a) return 'BABY';
  if (a && !b) return 'ADULT';
  return null;
}

function flavorOf(text: string): FlavorTag | null {
  if (/酸辣/.test(text)) return 'SOUR_SPICY';
  if (/(微辣|麻辣|香辣|辣一点|辣的|辣口)/.test(text)) return 'MILD_SPICY';
  if (/(红烧|下饭|酱香)/.test(text)) return 'BRAISED';
  if (/(清淡|家常清淡)/.test(text)) return 'HOME_LIGHT';
  if (/(汤羹|暖胃|喝汤)/.test(text)) return 'WARM_SOUP';
  return null;
}

const SCOPE_WORDS = /(今晚上|今晚|明晚上|明晚|后晚|今天|明天|后天|今日|明日|下周[一二三四五六日天]|周[一二三四五六日天]|星期[一二三四五六日天]|\d{1,2}月\d{1,2}[日号]|早饭|早餐|午饭|午餐|中午|中饭|晚饭|晚餐|晚上|加餐|宝宝|孩子|小朋友|宝贝|大人|爸妈|那顿|这顿|那餐|这餐|里面|里的|当天)/g;

function cleanFragment(s: string): string {
  return s
    .replace(SCOPE_WORDS, '')
    .replace(/(别吃|不要吃|不吃|不要|不想吃|去掉|别放|不放|少放|把|将|的)/g, '')
    .replace(/[吧呀啊啦了哦嘛，。,\s]/g, '')
    .trim();
}

/** 解析一句大白话 → 结构化操作。无法识别的片段会写入 summary 提示。 */
export function parseInstruction(text: string, today: DateStr, contextDate?: DateStr | null): NlParseResult {
  const clauses = text
    .replace(/并且|同时|然后|另外|还有/g, '，')
    .split(/[，,；;。！!\n]+/)
    .map((c) => c.trim())
    .filter(Boolean);
  const ops: NlOp[] = [];
  const summary: string[] = [];
  let ctxDate: DateStr | null = contextDate ?? null;
  let ctxMeal: MealType | null = null;
  const fullDate = parseDateWord(text, today);
  if (!ctxDate && fullDate) ctxDate = fullDate.date;

  for (const clause of clauses) {
    const dw = parseDateWord(clause, today);
    if (dw) {
      ctxDate = dw.date;
      if (dw.meal) ctxMeal = dw.meal;
    }
    const mw = parseMealWord(clause);
    if (mw) ctxMeal = mw;
    const who = parseWho(clause);
    const date = ctxDate ?? addDays(today, 1);

    // 1) 主食开关
    const noStaple = /(不要|不用|不想吃|不吃|别|无需|不需要|不做|免)\s*(做|煮|蒸)?\s*(主食|米饭|饭)/.test(clause) || /主食(都)?(不要|不用|不做|不吃)/.test(clause);
    const wantStaple = !noStaple && /(要|加|想吃|需要|做|来点|配)\s*(一?个|一份)?\s*(主食|米饭)/.test(clause);
    if (noStaple) {
      ops.push({ kind: 'STAPLE', date, on: false });
      summary.push(`${date} 晚餐大人不做主食`);
      continue;
    }
    if (wantStaple) {
      ops.push({ kind: 'STAPLE', date, on: true });
      summary.push(`${date} 晚餐大人加主食`);
      continue;
    }

    // 2) A 换成 B（也支持「宝宝午餐换成牛肉」这类省略原菜名的餐次替换）
    const rep = clause.match(/^(.*?)(?:换成|换为|改成|改为|替换成|替换为|换)(.+)$/);
    const repFrom = rep ? cleanFragment(rep[1]!) : '';
    const repTo = rep ? cleanFragment(rep[2]!).replace(/(吧|吃|做)$/g, '') : '';
    if (rep && repTo.length > 0 && (repFrom.length > 0 || ctxMeal || who)) {
      ops.push({ kind: 'REPLACE', date, meal: ctxMeal, target: who, from: repFrom, to: repTo });
      summary.push(
        repFrom.length > 0
          ? `${date} ${who === 'ADULT' ? '大人' : who === 'BABY' ? '宝宝' : ''}「${repFrom}」换成「${repTo}」`
          : `${date} ${who === 'ADULT' ? '大人' : who === 'BABY' ? '宝宝' : ''}该餐换成含「${repTo}」的菜`,
      );
      continue;
    }

    // 3) 加一道 XX
    const add = clause.match(/(?:加|添|来|多做|再做|再加|想加)(?:一|两|1|2)?(?:道|个|份|盘)?([^，。,]{2,12})$/);
    if (add && !/(主食|米饭)/.test(add[1]!)) {
      const keyword = cleanFragment(add[1]!).replace(/(菜|吧)$/g, '') || cleanFragment(add[1]!);
      if (keyword) {
        ops.push({ kind: 'ADD_DISH', date, meal: ctxMeal ?? 'DINNER', target: who ?? 'ADULT', keyword });
        summary.push(`${date} ${who === 'BABY' ? '宝宝' : '大人'}加一道「${keyword}」`);
        continue;
      }
    }

    // 4) 别吃 XX（自动选替代）
    const avoid = clause.match(/(?:别吃|不吃|不要吃|不想吃|去掉|不要)([^，。,]{1,10})/);
    if (avoid) {
      const from = cleanFragment(avoid[1]!);
      if (from && !/(主食|米饭)/.test(from)) {
        ops.push({ kind: 'REPLACE', date, meal: ctxMeal, target: who, from, to: null });
        summary.push(`${date} 不吃「${from}」，自动换成安全替代`);
        continue;
      }
    }

    // 5) 口味
    const tag = flavorOf(clause);
    if (tag && /(想吃|来点|要|换|口味|口的|口|吃)/.test(clause) && (who === 'ADULT' || who === null)) {
      ops.push({ kind: 'FLAVOR', date, meal: ctxMeal ?? 'DINNER', tag });
      summary.push(`${date} 大人晚餐调整为口味偏好`);
      continue;
    }
    summary.push(`未能识别：「${clause}」`);
  }
  return { ops, summary };
}

export { isoWeekday };
