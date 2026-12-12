# DO-2026-0004 · 宝宝每日食谱微信小程序 V1.0 任务编排 DAG

- **交付单**：`DO-2026-0004`
- **风险等级**：`R1`（可控全自动 L3；新建个人项目首版，本地与隔离 Docker 验证全自动，云托管正式发布与远端 Git 推送按主人确认执行）
- **目标仓库**：`/Users/lixingyu/hualai/code/personal/mini_program`

---

## 1. 任务依赖图（DAG）

```mermaid
flowchart LR
    T4_ARCH["T4-ARCH（阶段0）\n初始化Git·定稿V1.1架构\nOpenAPI v1.0.0·DDL·Spec\n总控架构师"]
    T4_BE["T4-BE（阶段1）\nNode22 TS Fastify+Prisma+MySQL8\n双适配层·三层安全排餐·种子库·Docker\n后端与数据开发工程师"]
    T4_FE["T4-FE（阶段1）\nuni-app Vue3+TS CLI\n5Tab·双传输层·长辈大字端·mp-weixin\n前端与端侧开发工程师"]
    T4_QA["T4-QA（阶段2）\n6道硬门禁·MySQL8全栈联调\n附录C.1~C.5与D3双模式验收\n审查与自动化验收守门员"]
    T4_REL["T4-REL（阶段3）\n验签合码·v1.0.0打签\n云托管Docker验证与部署联调手册\n发布与SRE运维官"]

    T4_ARCH --> T4_BE
    T4_ARCH --> T4_FE
    T4_BE --> T4_QA
    T4_FE --> T4_QA
    T4_QA -- "REJECTED（最多3轮自愈）" --> T4_BE
    T4_QA -- "REJECTED（最多3轮自愈）" --> T4_FE
    T4_QA -- "APPROVED_FOR_RELEASE" --> T4_REL
```

---

## 2. 严格目录所有权边界（防止并行合并冲突）

| 任务 ID | 负责 Bot | 分支名 | 允许修改的目录/文件 | 严禁修改 |
|---|---|---|---|---|
| `T4-ARCH` | 研发总控与架构师 | `main`（阶段 0 落盘契约基线） | `.gitignore`、`.env.example`、`AGENTS.md`、`adr/*`、`contracts/*`、`docs/宝宝每日食谱微信小程序技术架构设计方案V1.1.md`、`docs/do-2026-0004/*` | `docs/宝宝每日食谱微信小程序产品需求文档V1.0.md`、`.env.local` |
| `T4-BE` | 后端与数据开发工程师 | `feat/do-2026-0004-backend` | `backend/**`、`docker-compose.yml` | `frontend/**`、`contracts/**`、`AGENTS.md`、`docs/**`、`adr/**`、`deploy/**`、`.env.local` |
| `T4-FE` | 前端与端侧开发工程师 | `feat/do-2026-0004-frontend` | `frontend/**` | `backend/**`、`docker-compose.yml`、`contracts/**`、`AGENTS.md`、`docs/**`、`adr/**`、`deploy/**`、`.env.local` |
| `T4-QA` | 审查与自动化验收守门员 | `verify/do-2026-0004-r{N}`（隔离分支，只审不改业务） | 仅本地隔离验证分支执行构建/单测/Docker 隔离全栈(`28080/23306`)/H5+API 实景验收，验收结束清理隔离栈 | 不得改动 `main` 或业务源码或读取 `.env.local` |
| `T4-REL` | 发布与 SRE 运维官 | `main` + Tag `v1.0.0-do-2026-0004` | `deploy/**`（微信云托管部署脚本、容器验证、开发者工具导入联调手册）、验签合入锁定 SHA、构建验证不可变镜像 | 不得修改业务代码、不得泄露任何密钥、未经主人确认不向远端推含敏感信息内容 |

---

## 3. 6 道机器硬门禁签章清单（`T4-QA` 必验）

1. **`CONTRACT`（契约与目录隔离门禁）**：双分支 Diff 边界 100% 合规、`PRD V1.0` 0 改动、Prisma Schema 与 `contracts/schema.sql` 等价、所有 API 路径与字段 100% 对齐 `contracts/openapi.yaml` (`v1.0.0`)。
2. **`BUILD_UNIT`（构建与单测门禁）**：
   - 后端：`npm ci && npm run type-check && npm test && npm run build`（连接真实 Colima MySQL 8 容器执行迁移+种子+全部集成测试 0 失败 0 跳过）；
   - 前端：`npm ci && npm run type-check && npm test && npm run build:mp-weixin && npm run build:h5` 全部 0 错误通过（生成可导入微信开发者工具的 `dist/build/mp-weixin`）；
   - `docker compose config --quiet` 与后端 Docker 镜像构建通过。
3. **`SECURITY_COMPLIANCE`（安全与合规门禁）**：
   - 仓库与 Diff 中 0 密钥/Token/AppSecret、0 `.env.local` 跟踪；`npm audit --audit-level=high` 0 高危漏洞；
   - 实测跨家庭 `403 FORBIDDEN_FAMILY`、只读成员写操作 `403 FORBIDDEN_ROLE`、未鉴权 `401 UNAUTHORIZED`、`NODE_ENV=production` 启动 `AUTH_MODE=devMock` 被硬拒绝；内容安全与隐私钩子代码齐备。
4. **`CODE_REVIEW`（独立代码与 D3 解耦审查）**：
   - 核查 `TransportAdapter`（`cloudContainer` / `httpsRequest`）、`AuthAdapter`（`wechatCloudHeader` / `jwt` / `devMock`）、`StorageAdapter` 解耦完整度；核查排餐三层安全三明治硬过滤与后置校验、乐观锁 `409 CONFLICT_REFRESHED`、无 Key 确定性降级；0 Blocker / 0 Major。
5. **`E2E_VERIFICATION`（隔离 MySQL 8 + 后端 + H5 Chromium 实景验收）**：
   - 在隔离端口启动 MySQL 8 + 后端容器 + 前端 H5（通过 `httpsRequest` + `devMock`/`jwt` 实测双模式），完整跑通 **PRD 附录 C.1 ~ C.5 + D6 红线冲突一键替换与长辈大字极简只读视图** 全部验收项（含 6 食材 3 待购 3 已有算例、20 种食材与 20/10/10/30/30% 算例、6 道真实晚餐历史文本解析、过敏原 2 周 0 出现、完整版转发文案 A.5 核验），0 Console Error / 0 Page Error / 0 5xx。
6. **`RELEASE_READY`（清理与可发布确认）**：销毁隔离栈释放端口，确认 `main` 未改动，给出精确可合入 Commit SHA 与合并后 Tree SHA。
