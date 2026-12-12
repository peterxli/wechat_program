import { execSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { createPrisma } from '../src/db';
import { expectSchema, OPERATIONS, doc } from './helpers/contract';
import { makeApp } from './helpers/app';

describe('契约：OpenAPI v1.0.0 / schema.sql', () => {
  it('openapi 共 43 条路径，全部 method+path 均已实现', async () => {
    expect(Object.keys(doc.paths)).toHaveLength(43);
    expect(doc.info.version).toBe('1.0.0');
    const built = await makeApp();
    const have = new Set(built.routes.map((r) => `${r.method} ${r.path.replace(/^\/api\/v1/, '')}`));
    const missing = OPERATIONS.filter((o) => !have.has(`${o.method} ${o.path}`));
    expect(missing).toEqual([]);
    // 反向：没有契约外的接口
    const want = new Set(OPERATIONS.map((o) => `${o.method} ${o.path}`));
    const extra = [...have].filter((h) => !want.has(h));
    expect(extra).toEqual([]);
    expect(OPERATIONS.length).toBe(have.size);
  });

  it('校验器能识别契约外字段与类型错误（防止校验形同虚设）', () => {
    expect(expectSchema('RecipeDto', {}).length).toBeGreaterThan(0);
    expect(expectSchema('InventoryItemDto', { id: 1, stdName: 'a', displayName: 'a', category: 'FRESH_VEG', status: 'PLENTY', noteTag: '', version: 1, updatedAt: '2026-01-01T00:00:00.000Z', extra: 1 })).not.toEqual([]);
    expect(expectSchema('InventoryItemDto', { id: 1, stdName: 'a', displayName: 'a', category: 'BAD', status: 'PLENTY', noteTag: '', version: 1, updatedAt: '2026-01-01T00:00:00.000Z' })).not.toEqual([]);
    expect(expectSchema('InventoryItemDto', { id: 1, stdName: 'a', displayName: 'a', category: 'FRESH_VEG', status: 'PLENTY', noteTag: '', version: 1, updatedAt: '2026-01-01T00:00:00.000Z' })).toEqual([]);
  });

  it('Prisma 迁移 SQL 与 contracts/schema.sql 逐字一致，且 Prisma Schema 与真实库零差异', () => {
    const sql = readFileSync(resolve(__dirname, '../prisma/migrations/0001_init/migration.sql'), 'utf8');
    const contract = readFileSync(resolve(__dirname, '../../contracts/schema.sql'), 'utf8');
    expect(sql).toBe(contract);
    expect((contract.match(/CREATE TABLE/g) ?? []).length).toBe(16);
    const out = execSync('npx prisma migrate diff --from-config-datasource --to-schema prisma/schema.prisma --script', {
      cwd: resolve(__dirname, '..'),
      env: { ...process.env },
      encoding: 'utf8',
    });
    expect(out).toContain('-- This is an empty migration.');
    expect(out).not.toMatch(/ALTER TABLE|CREATE TABLE|DROP/);
  });

  it('数据库实际存在 16 张契约表', async () => {
    const db = createPrisma(process.env.DATABASE_URL!);
    const rows = await db.$queryRaw<Array<{ TABLE_NAME: string }>>`SELECT TABLE_NAME FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME <> '_prisma_migrations'`;
    await db.$disconnect();
    expect(rows.map((r) => r.TABLE_NAME).sort()).toEqual(
      ['adult_preferences', 'babies', 'families', 'family_inventory', 'family_invites', 'family_members', 'family_subscriptions', 'grocery_manual_items', 'ingredient_aliases', 'ingredients', 'meal_feedbacks', 'meal_plan_dishes', 'meal_plans', 'recipes', 'reminder_settings', 'users'].sort(),
    );
  });
});
