import type { AppDeps, FamilyCtx } from '../context';
import { STATUS_LABEL, type InventoryStatus, type StorageCategory } from '../domain/constants';
import { isNonFood } from '../domain/ingredients';
import { E } from '../errors';
import { splitNames } from '../lib/text';
import { sniffImageExt } from '../adapters/storage/validate';
import { CONTENT_TYPE_BY_EXT, STORAGE_KEY_RE } from '../adapters/storage/types';

export function invDto(r: { id: bigint; stdName: string; displayName: string; category: string; status: string; noteTag: string; version: number; updatedAt: Date }) {
  return {
    id: Number(r.id),
    stdName: r.stdName,
    displayName: r.displayName,
    category: r.category as StorageCategory,
    status: r.status as InventoryStatus,
    noteTag: r.noteTag,
    version: r.version,
    updatedAt: r.updatedAt.toISOString(),
  };
}

const STATUS_RANK: Record<string, number> = { LOW: 0, PLENTY: 1, OUT: 2 };

export async function listInventory(deps: AppDeps, fam: FamilyCtx, q: { category?: string; status?: string; keyword?: string }) {
  const rows = await deps.db.familyInventory.findMany({
    where: { familyId: fam.familyId, ...(q.category ? { category: q.category } : {}), ...(q.status ? { status: q.status } : {}) },
  });
  const kw = q.keyword?.trim();
  return rows
    .filter((r) => !kw || r.displayName.includes(kw) || r.stdName.includes(kw))
    .sort((a, b) => (STATUS_RANK[a.status] ?? 9) - (STATUS_RANK[b.status] ?? 9) || b.updatedAt.getTime() - a.updatedAt.getTime() || Number(b.id - a.id))
    .map(invDto);
}

/** 同名（标准名）合并更新：存在则更新状态/备注并 version+1，否则新增 */
export async function upsertInventoryItems(
  deps: AppDeps,
  fam: FamilyCtx,
  items: Array<{ displayName: string; category: StorageCategory; status: InventoryStatus; noteTag?: string }>,
) {
  let created = 0;
  let updated = 0;
  const out: ReturnType<typeof invDto>[] = [];
  await deps.db.$transaction(async (tx) => {
    for (const it of items) {
      const { stdName, known } = deps.dict.resolve(it.displayName);
      const std = stdName || it.displayName.trim();
      const ing = known ? deps.dict.get(std) : undefined;
      const existing = await tx.familyInventory.findUnique({ where: { familyId_stdName: { familyId: fam.familyId, stdName: std } } });
      if (existing) {
        const row = await tx.familyInventory.update({
          where: { id: existing.id },
          data: {
            status: it.status,
            category: it.category,
            ...(it.noteTag !== undefined ? { noteTag: it.noteTag } : {}),
            version: { increment: 1 },
            updatedBy: fam.userId,
          },
        });
        updated++;
        out.push(invDto(row));
      } else {
        const row = await tx.familyInventory.create({
          data: {
            familyId: fam.familyId,
            ingredientId: ing ? BigInt(ing.id) : null,
            stdName: std,
            displayName: it.displayName.trim(),
            category: it.category,
            status: it.status,
            noteTag: it.noteTag ?? '',
            updatedBy: fam.userId,
          },
        });
        created++;
        out.push(invDto(row));
      }
    }
  });
  return { createdCount: created, updatedCount: updated, items: out };
}

export async function batchUpsert(deps: AppDeps, fam: FamilyCtx, input: { rawNames: string; category: StorageCategory; status?: InventoryStatus; noteTag?: string }) {
  const names = splitNames(input.rawNames);
  if (names.length === 0) throw E.validation('请输入至少一个食材名称', [{ field: 'rawNames', message: '请输入至少一个食材名称' }]);
  const tooLong = names.find((n) => [...n].length > 20);
  if (tooLong) throw E.validation(`食材名「${tooLong}」不能超过 20 字`, [{ field: 'rawNames', message: `食材名「${tooLong}」不能超过 20 字` }]);
  await deps.secCheck.checkText(fam.openid, input.rawNames, input.noteTag);
  return upsertInventoryItems(
    deps,
    fam,
    names.map((n) => ({ displayName: n, category: input.category, status: input.status ?? 'PLENTY', noteTag: input.noteTag })),
  );
}

export async function patchInventory(deps: AppDeps, fam: FamilyCtx, id: bigint, input: { status?: InventoryStatus; category?: StorageCategory; noteTag?: string; expectedVersion: number }) {
  const cur = await deps.db.familyInventory.findUnique({ where: { id } });
  if (!cur) throw E.notFound('库存条目不存在');
  if (cur.familyId !== fam.familyId) throw E.forbiddenFamily();
  await deps.secCheck.checkText(fam.openid, input.noteTag);
  const res = await deps.db.familyInventory.updateMany({
    where: { id, familyId: fam.familyId, version: input.expectedVersion },
    data: {
      ...(input.status ? { status: input.status } : {}),
      ...(input.category ? { category: input.category } : {}),
      ...(input.noteTag !== undefined ? { noteTag: input.noteTag } : {}),
      version: { increment: 1 },
      updatedBy: fam.userId,
    },
  });
  const latest = await deps.db.familyInventory.findUniqueOrThrow({ where: { id } });
  if (res.count === 0) throw E.conflictRefreshed(invDto(latest), '家人刚刚更新了这条库存，已为你刷新到最新版本');
  return invDto(latest);
}

export async function deleteInventory(deps: AppDeps, fam: FamilyCtx, id: bigint) {
  const cur = await deps.db.familyInventory.findUnique({ where: { id } });
  if (!cur) throw E.notFound('库存条目不存在');
  if (cur.familyId !== fam.familyId) throw E.forbiddenFamily();
  await deps.db.familyInventory.delete({ where: { id } });
}

/** 从图片地址解析本服务 assets key（仅接受 /api/v1/assets/{uuid}.ext，可带域名） */
export function assetKeyFromUrl(u: string): string | null {
  const m = u.match(/\/assets\/([^/?#]+)(?:[?#].*)?$/);
  const key = m?.[1] ?? (STORAGE_KEY_RE.test(u) ? u : null);
  return key && STORAGE_KEY_RE.test(key) ? key : null;
}

const BLUR_WARNING = '图片较模糊或未识别到食材，请重拍上传或改用手动快速录入';

export async function recognizeImages(deps: AppDeps, imageUrls: string[]) {
  const images: Array<{ mime: string; base64: string }> = [];
  for (const u of imageUrls) {
    const key = assetKeyFromUrl(u);
    if (!key) throw E.validation('图片地址不合法，请先通过上传接口上传图片', [{ field: 'imageUrls', message: '图片地址不合法' }]);
    const obj = await deps.storage.read(key);
    if (!obj) throw E.validation('图片不存在或已过期，请重新上传', [{ field: 'imageUrls', message: '图片不存在或已过期' }]);
    const ext = sniffImageExt(obj.buffer);
    images.push({ mime: ext ? CONTENT_TYPE_BY_EXT[ext]! : obj.contentType, base64: obj.buffer.toString('base64') });
  }
  const labels = deps.ai.vlm.configured ? await deps.ai.vlm.extractProductLabels(images) : null;
  if (!labels || labels.length === 0) {
    // 无 Key/超时/识别为空：友好降级，引导重拍或手动录入（不报错）
    return { candidates: [], aiUsed: false, emptyWarning: BLUR_WARNING };
  }
  const seen = new Set<string>();
  const candidates = [];
  let i = 0;
  for (const raw of labels) {
    const label = raw.trim().slice(0, 40);
    if (!label) continue;
    const r = deps.dict.resolve(label);
    const nonFood = isNonFood(label) && !r.known;
    const row = r.known ? deps.dict.get(r.stdName) : undefined;
    const std = r.known ? r.stdName : label;
    if (seen.has(std)) continue;
    seen.add(std);
    candidates.push({
      tempId: `rec_${i++}`,
      displayName: [...std].slice(0, 20).join(''),
      stdName: std,
      category: (row?.storageCategory ?? deps.dict.describe(std).storageCategory) as StorageCategory,
      isFood: !nonFood,
      selectedByDefault: !nonFood,
      rawLabel: label,
    });
  }
  return { candidates, aiUsed: true, emptyWarning: candidates.some((c) => c.isFood) ? null : BLUR_WARNING };
}

export { STATUS_LABEL };
