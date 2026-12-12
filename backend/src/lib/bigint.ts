// Prisma 的 BIGINT 主键映射为 bigint；统一序列化为 JSON number（id 远小于 2^53）。
(BigInt.prototype as unknown as { toJSON: () => number }).toJSON = function toJSON(this: bigint) {
  return Number(this);
};

export const n = (v: bigint | number): number => Number(v);
export const bi = (v: number | string | bigint): bigint => BigInt(v);

export {};
