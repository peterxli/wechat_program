/** 批量分隔：中英文逗号、顿号、分号、空白、换行 */
export function splitNames(raw: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const part of raw.split(/[,，、;；\s\n\r]+/)) {
    const t = part.trim();
    if (t && !seen.has(t)) {
      seen.add(t);
      out.push(t);
    }
  }
  return out;
}

export function uniq<T>(arr: T[]): T[] {
  return [...new Set(arr)];
}

export function chineseLen(s: string): number {
  return [...s].length;
}

/** 稳定的字符串哈希（FNV-1a），用于确定性打散排序 */
export function hash32(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}
