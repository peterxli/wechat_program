#!/bin/sh
# 启动前：应用 Prisma 迁移（= contracts/schema.sql）并幂等写入平台公共种子数据。
# 可用 RUN_MIGRATIONS=false / RUN_SEED=false 关闭（例如多实例滚动发布时仅由一个实例执行）。
set -e
if [ "${RUN_MIGRATIONS:-true}" = "true" ]; then
  echo "[entrypoint] prisma migrate deploy"
  ./node_modules/.bin/prisma migrate deploy
fi
if [ "${RUN_SEED:-true}" = "true" ]; then
  echo "[entrypoint] seed platform data (idempotent)"
  node dist/prisma/seed.js
fi
exec "$@"
