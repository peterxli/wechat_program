import type { RouteRegistrar } from '../app';
import type { AppDeps } from '../context';
import { E } from '../errors';
import { parseId, parseWith } from '../http';
import { ConfirmRecognizedSchema, GroceryQuerySchema, InventoryBatchSchema, InventoryPatchSchema, ManualItemSchema, MarkPurchasedSchema, RecognizeSchema } from '../schemas/inventory';
import { groceryList, resolveScope } from '../services/groceryService';
import { batchUpsert, deleteInventory, listInventory, patchInventory, recognizeImages, upsertInventoryItems } from '../services/inventoryService';
import { storageCategoryEnum, inventoryStatusEnum } from '../schemas/common';

const param = (req: { params: unknown }, name: string) => (req.params as Record<string, string>)[name];

export function registerGroceries(reg: RouteRegistrar, deps: AppDeps) {
  reg('get', '/groceries', { auth: 'member' }, async (c) => {
    const q = parseWith(GroceryQuerySchema, c.req.query);
    return groceryList(deps, c.family, resolveScope(q.scope, q.startDate, q.endDate, c.today));
  });

  reg('post', '/groceries/manual-items', { auth: 'admin', status: 201 }, async (c) => {
    const b = parseWith(ManualItemSchema, c.req.body);
    await deps.secCheck.checkText(c.user.openid, b.name);
    const std = deps.dict.resolve(b.name).stdName || b.name;
    const category = b.category ?? (deps.dict.get(std)?.storageCategory ?? 'GRAIN_DRY');
    const row = await deps.db.groceryManualItem.create({ data: { familyId: c.family.familyId, name: b.name, category, isOverride: b.isOverride ?? false, createdBy: c.user.userId } });
    const inv = await deps.db.familyInventory.findUnique({ where: { familyId_stdName: { familyId: c.family.familyId, stdName: std } } });
    return {
      key: `manual:${row.id}`,
      name: row.name,
      stdName: std,
      category: row.category,
      isManual: true,
      manualItemId: Number(row.id),
      isLowStock: inv?.status === 'LOW',
      sources: ['手动添加'],
      checked: row.checked,
    };
  });

  reg('delete', '/groceries/manual-items/{id}', { auth: 'admin' }, async (c) => {
    const id = parseId(param(c.req, 'id'));
    const row = await deps.db.groceryManualItem.findUnique({ where: { id } });
    if (!row) throw E.notFound('待购项不存在');
    if (row.familyId !== c.family.familyId) throw E.forbiddenFamily();
    await deps.db.groceryManualItem.delete({ where: { id } });
    return null;
  });

  reg('post', '/groceries/mark-purchased', { auth: 'admin' }, async (c) => {
    const b = parseWith(MarkPurchasedSchema, c.req.body);
    const r = await upsertInventoryItems(
      deps,
      c.family,
      b.items.map((i) => ({ displayName: i.displayName, category: i.category, status: 'PLENTY' as const })),
    );
    const manualIds = b.items.map((i) => i.manualItemId).filter((x): x is number => typeof x === 'number').map((x) => BigInt(x));
    if (manualIds.length) await deps.db.groceryManualItem.deleteMany({ where: { id: { in: manualIds }, familyId: c.family.familyId } });
    return { updatedCount: r.createdCount + r.updatedCount };
  });
}

export function registerInventory(reg: RouteRegistrar, deps: AppDeps) {
  reg('get', '/inventory', { auth: 'member' }, async (c) => {
    const q = c.req.query as { category?: string; status?: string; keyword?: string };
    const category = q.category ? parseWith(storageCategoryEnum, q.category) : undefined;
    const status = q.status ? parseWith(inventoryStatusEnum, q.status) : undefined;
    return listInventory(deps, c.family, { category, status, keyword: q.keyword });
  });

  reg('post', '/inventory/batch', { auth: 'admin', status: 201 }, async (c) => {
    const b = parseWith(InventoryBatchSchema, c.req.body);
    return batchUpsert(deps, c.family, b);
  });

  // 微信小程序 wx.request / wx.cloud.callContainer 方法白名单不含 PATCH：PUT 与 PATCH 共用同一处理函数
  for (const method of ['put', 'patch'] as const) {
    reg(method, '/inventory/{id}', { auth: 'admin' }, async (c) => {
      const b = parseWith(InventoryPatchSchema, c.req.body);
      return patchInventory(deps, c.family, parseId(param(c.req, 'id')), b);
    });
  }

  reg('delete', '/inventory/{id}', { auth: 'admin' }, async (c) => {
    await deleteInventory(deps, c.family, parseId(param(c.req, 'id')));
    return null;
  });

  reg('post', '/inventory/recognize-image', { auth: 'admin' }, async (c) => {
    const b = parseWith(RecognizeSchema, c.req.body);
    return recognizeImages(deps, b.imageUrls);
  });

  reg('post', '/inventory/confirm-recognized', { auth: 'admin' }, async (c) => {
    const b = parseWith(ConfirmRecognizedSchema, c.req.body);
    return upsertInventoryItems(
      deps,
      c.family,
      b.items.map((i) => ({ displayName: i.displayName, category: i.category, status: 'PLENTY' as const, noteTag: i.noteTag })),
    );
  });
}
