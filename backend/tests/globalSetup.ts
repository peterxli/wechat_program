import { execSync } from 'node:child_process';
import { createPrisma } from '../src/db';
import { runSeed } from '../prisma/seed';

/**
 * 集成测试必须连接真实 MySQL 8.0（DATABASE_URL）；缺失时直接失败，绝不跳过。
 * 先执行 Prisma 迁移（= contracts/schema.sql），再执行幂等种子。
 */
export default async function setup() {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('集成测试需要 DATABASE_URL 指向 MySQL 8.0 测试库（例如 npm run test:db 启动的临时容器）');
  execSync('npx prisma migrate deploy', { stdio: 'inherit', env: { ...process.env, DATABASE_URL: url } });
  const db = createPrisma(url);
  try {
    const s = await runSeed(db);
    console.log(`[globalSetup] seed ok: ingredients=${s.ingredients} aliases=${s.aliases} curatedRecipes=${s.curatedRecipes}`);
  } finally {
    await db.$disconnect();
  }
}
