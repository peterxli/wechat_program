import { defineConfig } from 'prisma/config';

// DATABASE_URL 仅由环境变量注入；禁止在此硬编码任何连接串。
export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: {
    path: 'prisma/migrations',
    seed: 'tsx prisma/seed.ts',
  },
  datasource: {
    url: process.env.DATABASE_URL ?? 'mysql://placeholder:placeholder@127.0.0.1:3306/placeholder',
  },
});
