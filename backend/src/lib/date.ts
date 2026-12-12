// 日期工具：业务日期统一为 'YYYY-MM-DD' 字符串，按 APP_TIMEZONE（默认 Asia/Shanghai）计算「今天」。
export type DateStr = string;

const WEEKDAY_ZH = ['日', '一', '二', '三', '四', '五', '六'];

export function isDateStr(s: unknown): s is DateStr {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(`${s}T00:00:00.000Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

export function toDbDate(s: DateStr): Date {
  return new Date(`${s}T00:00:00.000Z`);
}

export function fromDbDate(d: Date): DateStr {
  return d.toISOString().slice(0, 10);
}

export function todayIn(tz: string, now: Date): DateStr {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: tz,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
  return parts; // en-CA => YYYY-MM-DD
}

export function hhmmIn(tz: string, now: Date): string {
  const fmt = new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', minute: '2-digit', hour12: false });
  return fmt.format(now).replace(/^24:/, '00:');
}

export function addDays(s: DateStr, days: number): DateStr {
  const d = new Date(`${s}T00:00:00.000Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export function diffDays(a: DateStr, b: DateStr): number {
  return Math.round((Date.parse(`${a}T00:00:00.000Z`) - Date.parse(`${b}T00:00:00.000Z`)) / 86400000);
}

/** 1=周一 … 7=周日 */
export function isoWeekday(s: DateStr): number {
  const d = new Date(`${s}T00:00:00.000Z`).getUTCDay();
  return d === 0 ? 7 : d;
}

export function weekdayLabel(s: DateStr): string {
  return `周${WEEKDAY_ZH[new Date(`${s}T00:00:00.000Z`).getUTCDay()]}`;
}

export function mondayOf(s: DateStr): DateStr {
  return addDays(s, -(isoWeekday(s) - 1));
}

export function dateRange(start: DateStr, end: DateStr): DateStr[] {
  const out: DateStr[] = [];
  for (let d = start; d <= end; d = addDays(d, 1)) out.push(d);
  return out;
}

export function monthDay(s: DateStr): string {
  const [, m, d] = s.split('-');
  return `${Number(m)}月${Number(d)}日`;
}

/** 完整月龄：出生日期到指定日期 */
export function ageInMonths(birth: DateStr, at: DateStr): number {
  const [by, bm, bd] = birth.split('-').map(Number) as [number, number, number];
  const [ay, am, ad] = at.split('-').map(Number) as [number, number, number];
  let months = (ay - by) * 12 + (am - bm);
  if (ad < bd) months -= 1;
  return Math.max(0, months);
}

export function ageLabel(months: number): string {
  const y = Math.floor(months / 12);
  const m = months % 12;
  return y > 0 ? `${y}岁${m}个月` : `${m}个月`;
}
