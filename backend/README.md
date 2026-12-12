# 宝宝每日食谱 · 后端（backend）

Node.js 22 + TypeScript 5 + Fastify 5 + Prisma 7（MySQL 8.0）+ Zod + Vitest。
100% 对齐 `contracts/openapi.yaml`（v1.0.3 @ 959f893，45 条路径）与 `contracts/schema.sql`（16 张表）。

## 快速开始

```bash
# 1. 本地依赖：MySQL 8.0（任选其一）
docker compose up -d mysql                 # 仓库根目录 docker-compose.yml（默认 3306）
# 或 npm run test:db:up                     # 临时测试库（23307），打印 DATABASE_URL

# 2. 安装 / 迁移 / 种子 / 启动
npm ci
export DATABASE_URL='mysql://baby_menu:<password>@127.0.0.1:3306/baby_menu'
npx prisma migrate deploy                   # 迁移 SQL == contracts/schema.sql 原文
npm run db:seed                             # 幂等：131 食材 / 153 别名 / 142 道精选菜谱（含 15 道 6~11 月龄无盐辅食）（纯平台公共数据）
AUTH_MODE=devMock npm run dev               # 本地联调：X-Dev-OpenId 模拟多账号

# 3. 自检
npm run type-check && npm test && npm run build
```

整套服务（MySQL + 后端）：`docker compose up -d --build`（仓库根目录；`BACKEND_PORT` / `MYSQL_PORT` 可覆盖）。
镜像：`docker build ./backend`，监听 `PORT=8080`，启动前自动 `prisma migrate deploy` + 幂等种子（`RUN_MIGRATIONS` / `RUN_SEED` 可关闭）。

## D3 零业务代码改造（只改环境变量）

| 适配层 | 目录 | 开关 | 实现 |
| --- | --- | --- | --- |
| AuthAdapter | `src/adapters/auth/` | `AUTH_MODE` | `wechatCloudHeader`（读 `x-wx-openid`/`x-wx-unionid`，自动建档）· `jwt`（`POST /auth/wx-login` → `jscode2session` → HS256 Bearer）· `devMock`（`X-Dev-OpenId`，**`NODE_ENV=production` 时启动硬报错退出**） |
| StorageAdapter | `src/adapters/storage/` | `STORAGE_MODE` | `local`（`UPLOAD_DIR`，UUID 文件名、jpg/jpeg/png/webp/gif、魔数校验、≤10MB、防路径穿越）· `cos`（`COS_*`，q-sign 签名，经 `/assets/{key}` 代理输出） |
| LLM/VLMProvider | `src/adapters/ai/` | `AI_*` | OpenAI 兼容 `/chat/completions`；无 Key / 超时(`AI_TIMEOUT_MS`，默认 12s) / 异常 → 确定性规则引擎降级 |
| WechatSecCheckService | `src/adapters/wechat/secCheck.ts` | `WECHAT_SEC_CHECK_ENABLED` | `msgSecCheck` / `mediaCheckAsync` |

## 排餐「三层安全三明治」（`src/domain/menu/`）

1. **L1 前置硬过滤**（`safety.ts` + `planner.ts#safePool`）：标准食材 + 同义词 + 类别词（海鲜/坚果/乳制品…）逐食材比对；过敏原**全餐次**排除（防同桌交叉污染）；宝宝绝对不吃只排除宝宝菜与一锅出菜，不限制大人专属菜；大人忌口排除大人菜，超月龄菜与「不太爱吃」独立主菜排除（仅 `supports_hidden_veg` 菜可藏入并标「已藏入」）。
2. **L2 编排**：`llmPlanner.ts`（LLM 只能从候选池按 id 选菜，结果严格校验，不合规整体作废）→ 失败/无 Key 降级 `planner.ts` 确定性引擎：快没了 +50 > 有 +25 > 自家库 +20 > 近 30 天爱吃 +15；近 14 天拒吃抑制；3 天不重样；冷冻主食不连续且每周 ≤3 次；五大类 3 天轮换；**晚餐宝宝菜与大人菜至少共享 1 种核心食材**（`sharedIngredients`）。
3. **L3 后置二次硬校验**（`postValidateMeal`）：对排好的每道菜重新解析别名并逐食材复验，漏网即剔除，并重算 `hiddenMatchedIngredients` / 共用食材。

D6：`PUT /families/current/baby` 保存后扫描 `>= 今日` 菜单，冲突菜写入 `conflict_reasons_json`；`POST …/resolve-conflicts` 一键替换并保持晚餐一锅出。

## 错误码（契约未列出，现约定）

`VALIDATION_ERROR 400`（含 `fieldErrors`）· `UNAUTHORIZED 401` · `FORBIDDEN_ROLE 403` · `FORBIDDEN_FAMILY 403` · `NOT_FOUND 404` ·
`CONFLICT_REFRESHED 409`（`data.latestData`，同时在顶层提供 `latestData`）· `NEED_OVERWRITE_CONFIRM 409`（`data.conflictDates`，同时在顶层提供 `conflictDates`）·
`INVITE_INVALID 400` / `INVITE_EXPIRED 410` · `RECIPE_REDLINE 422` / `RECIPE_NOT_APPLICABLE 400` · `NO_SAFE_RECIPES 422` · `CONTENT_RISKY 422` ·
`RECIPE_DRAFT 400`（草稿菜谱不能加入菜单）· `INVALID_FILE 400` · `INVALID_FILE_TYPE 400` / `FILE_TOO_LARGE 413` · `PREVIEW_TOKEN_INVALID 400` · `INTERNAL_ERROR 500`。

## 环境变量

见仓库根 `.env.example`。后端仅从进程环境读取，**不读取 `.env.local`**；任何真实密钥只通过环境变量 / 云托管控制台注入，日志已对 `Authorization`、`x-wx-openid` 等头脱敏。
`PREVIEW_TOKEN_SECRET`（可选）：大白话调餐预览令牌签名密钥，缺省回落 `JWT_SECRET`；多实例部署请显式配置。

## 契约 v1.0.1 / v1.0.2 增量

- `POST /menus/add-recipe`：单事务（行锁）把菜谱加入指定日期餐次，餐次不存在则初始化，晚餐重算 `sharedIngredients`，重复加入幂等。
- 清冰箱：`FridgeClearOptionDto` 返回 `scope` 与 `mealSlots`（单餐/今晚晚餐 1 个，明日全天 5 个）；`adopt` 支持单餐与 `mealSlots` 全天，单事务写入，响应 `{ adoptedMeals }`。
- 菜谱草稿：`isDraft=false` 严格校验；`isDraft=true` 允许 `ingredients=[]`、`steps=""`，且不参与自动排餐/换一换/采纳。
- `POST /assets/upload-base64`：JSON Base64 上传（可带 `data:` 前缀，路由级 15MB 请求体，解码后 ≤10MB），与 multipart 共用存储与内容安全。
- `PUT /inventory/{id}` 与 `PATCH /inventory/{id}` 共用同一处理函数（小程序方法白名单不含 PATCH）。
