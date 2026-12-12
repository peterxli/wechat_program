import { PrismaMariaDb } from '@prisma/adapter-mariadb';
import { PrismaClient } from './generated/prisma/client';

export type Db = PrismaClient;

/** 由 DATABASE_URL（标准 MySQL 8.0 连接串）创建 Prisma 客户端；云托管/自建仅需改该变量。 */
export function createPrisma(databaseUrl: string): PrismaClient {
  if (!databaseUrl) throw new Error('DATABASE_URL 未配置');
  const u = new URL(databaseUrl);
  const adapter = new PrismaMariaDb({
    host: u.hostname,
    port: u.port ? Number(u.port) : 3306,
    user: decodeURIComponent(u.username),
    password: decodeURIComponent(u.password),
    database: u.pathname.replace(/^\//, ''),
    connectionLimit: Number(u.searchParams.get('connection_limit') ?? 10),
    timezone: 'Z',
    allowPublicKeyRetrieval: true,
    charset: 'utf8mb4',
  });
  return new PrismaClient({ adapter });
}
