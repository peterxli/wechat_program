#!/usr/bin/env bash
# 启动/销毁用于集成测试的临时 MySQL 8.0 容器（仅测试口令，非真实凭据）。
#   scripts/test-db.sh up    # 启动并等待就绪，打印 DATABASE_URL
#   scripts/test-db.sh down  # 删除容器
set -euo pipefail
NAME="${TEST_DB_NAME:-babymenu-be-test-mysql}"
PORT="${TEST_DB_PORT:-23307}"
PASS="${TEST_DB_PASSWORD:-test_root_pw}"
case "${1:-up}" in
  up)
    docker rm -f "$NAME" >/dev/null 2>&1 || true
    docker run -d --name "$NAME" -e MYSQL_ROOT_PASSWORD="$PASS" -e MYSQL_DATABASE=baby_menu_test -p "$PORT:3306" \
      mysql:8.0 --character-set-server=utf8mb4 --collation-server=utf8mb4_0900_ai_ci >/dev/null
    until docker exec "$NAME" mysqladmin ping -uroot -p"$PASS" --silent >/dev/null 2>&1; do sleep 2; done
    echo "export DATABASE_URL='mysql://root:${PASS}@127.0.0.1:${PORT}/baby_menu_test'"
    ;;
  down)
    docker rm -f "$NAME" >/dev/null 2>&1 || true
    ;;
  *) echo "usage: $0 up|down" >&2; exit 2 ;;
esac
