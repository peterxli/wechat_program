# AGENTS.md · 宝宝每日食谱微信小程序工程契约（V1.0）

所有参与本仓库开发、审查、测试与发布的 Agent 与工程师必须严格遵守本文件。

## 1. 全局唯一事实来源（Single Source of Truth）
- **权威产品需求文档（只读禁改）**：`docs/宝宝每日食谱微信小程序产品需求文档V1.0.md`
- **正式定稿架构方案**：`docs/宝宝每日食谱微信小程序技术架构设计方案V1.1.md`（V1.0 保留作历史评审归档）
- **正式定稿 UI 视觉规范（A 白瓷暖陶 + 宋体标题）**：`docs/ui/README.md`、`docs/ui/design-tokens.md`、`docs/ui/preview.html`、`docs/ui/tokens/tokens.uni.css`
- **本轮交付规格与任务 DAG**：`docs/do-2026-0004/spec.yaml`、`docs/do-2026-0004/DAG.md`
- **架构决策记录**：`adr/ADR-001-architecture-and-cloud-portability.md`
- **REST API 契约**：`contracts/openapi.yaml`（`v1.0.2`，所有路径、枚举、DTO、状态码与错误码必须 100% 对齐；库存状态更新微信端统一走 `PUT /api/v1/inventory/{id}`，后端兼容 `PATCH`）
- **数据库 Schema 契约**：`contracts/schema.sql`（标准 MySQL 8.0 DDL，后端 Prisma 迁移必须 100% 等价）

## 2. 安全与防泄密绝对红线
- **严禁读取、打印、记录、硬编码或提交 `.env.local` 中的 `WECHAT_APP_SECRET`、`AI_*_API_KEY`、`COS_SECRET_*`、`JWT_SECRET` 或任何真实凭据**！
- 前端构建产物与源码中**严禁出现** `WECHAT_APP_SECRET`、`AI_LLM_API_KEY`、`AI_VLM_API_KEY`、`COS_SECRET_KEY`、`JWT_SECRET`；前端仅允许使用 `VITE_*` 公开配置。
- 严禁向 Git 提交 `.env` / `.env.local` / 私钥文件。

## 3. D3 云托管 ↔ 自建服务器「零业务代码改造」强制解耦规范
- **前端网络传输层 (`frontend/src/transport/`)**：必须抽象 `TransportAdapter` 接口，提供 `cloudContainer`（微信云托管 `wx.cloud.callContainer`）与 `httpsRequest`（标准 `uni.request` 直连 HTTPS/本地开发）两套实现，通过 `VITE_TRANSPORT_MODE` 一键切换，所有业务页面/Store 严禁直接写死 `wx.cloud.callContainer` 或 `uni.request`。
- **后端鉴权层 (`backend/src/adapters/auth/`)**：必须抽象 `AuthAdapter` 接口，提供 `wechatCloudHeader`（读取云托管网关 `X-WX-OPENID` / `X-WX-UNIONID`）、`jwt`（标准 `POST /api/v1/auth/wx-login` 调微信 `jscode2session` 签发 Bearer JWT）及 `devMock`（仅限 `NODE_ENV=test` 或本地无微信环境联调，生产默认禁用）三套实现，通过 `AUTH_MODE` 切换。
- **存储与 AI 适配层 (`backend/src/adapters/storage/`, `backend/src/adapters/ai/`)**：
  - 存储抽象 `StorageAdapter`（支持 `local` 本地卷 与 `cos` 对象存储配置扩展）；
  - AI 抽象 `LLMProvider` 与 `VLMProvider`（标准 OpenAI 兼容协议，全部由 `AI_*` 环境变量驱动；无 Key 或超时 >12s 自动执行确定性规则引擎安全降级）。

## 4. 后端工程规范 (`backend/`)
- **技术栈**：`Node.js 22+` + `TypeScript 5.x` + `Fastify 5` + `Prisma ORM` + `MySQL 8.0` + `Zod` + `Vitest`。
- **统一响应封装**：`{ code, message, data, fieldErrors?, requestId }`，全部 DTO 使用 `camelCase`。
- **强多租户隔离**：全部家庭业务数据必须强制按 `familyId` 过滤；只读成员（`READONLY`）执行写操作一律返回 `403 FORBIDDEN_ROLE`；跨家庭访问返回 `403 FORBIDDEN_FAMILY`。
- **三层安全三明治排餐铁律**：
  1. 前置纯代码硬过滤：基于标准食材 ID + 同义词表 100% 剔除过敏原、绝对不吃、大人忌口、超月龄菜，禁止「不太爱吃」作独立主菜；
  2. 中层大模型编排（无 Key 或超时降级规则引擎）：实现 7 天不重样、五大类轮换、**晚餐宝宝与大人至少共享 1 种核心食材一锅出**；
  3. 后置纯代码二次逐食材硬校验：严防过敏原与拉黑食材漏网，标出「已藏入：{食材}」与共用食材。
- **D6 冲突扫描**：更新宝宝过敏原或绝对不吃后，立即扫描本周未来未吃（`>= 今日`）菜单返回冲突菜列表，并提供一键替换接口。
- **乐观锁防并发覆盖**：更新菜单或库存校验 `version`，冲突时返回 `409 CONFLICT_REFRESHED` 并附带最新数据 `latestData`。
- **内容安全中间件**：封装微信 `msgSecCheck` / `mediaCheckAsync` 服务端调用模块（受 `WECHAT_SEC_CHECK_ENABLED` 控制）。

## 5. 前端工程规范 (`frontend/`)
- **技术栈**：`uni-app`（Vue 3 + TypeScript + Pinia + Vite CLI，**不绑定 HBuilderX**），支持编译 `mp-weixin`（目标 AppID `wx7b5802c75d69d5df`）及 H5 预览与 Vitest 单元/组件测试。
- **5 大底部 Tab 完整对齐 PRD V1.0**：菜单、买菜、库存、菜谱库、我的与家庭。
- **UI 视觉规范（强制落地 A 白瓷暖陶 + 宋体标题）**：
  - 将 `docs/ui/tokens/tokens.uni.css` 复制到 `frontend/src/styles/tokens.uni.css` 并在 `App.vue` 全局引入；
  - 每个页面根 `<view>` 必须带 `tk-root`，`READONLY`（长辈大字模式）追加 `mode-elder`；一期不添加 `theme-forest`；
  - 所有组件与页面样式**仅使用 `var(--xxx)` Token 变量，严禁写裸 `#` 色值与裸 `px`/`rpx` 字号**；
  - 视觉层次、留白、细线边框、宋体标题、自定义 tabBar、成品图调色（`--img-filter`）与详情页「精选图库 · 换成自家照片 / 自家照片 · 重新拍」胶囊、长辈模式直接展开做法与墨色「大人不用做主食」横幅严格对照 `docs/ui/preview.html` A 方案与 `docs/ui/design-tokens.md`。
- **D6 长辈大字极简只读视图**：当当前用户在家庭中的角色为 `READONLY` 时，根元素追加 `mode-elder`，底部自定义 tabBar 仅显示 3 项（菜单/买菜/菜谱库），隐藏「库存」「我的与家庭」与全部写操作按钮，做法直接在菜名下方展开，放大按钮至 56px。
- **D5 成品配图**：一期采用预置精选图库匹配 + 家长拍照/选图自拍覆盖（上传前 `compressImage`），不做 AI 生图；预留异步生图字段显示。
- **D7 微信定时提醒**：在晚间库存盘点、记反馈、复制转发、一键排餐等高频动作顺手调用 `requestSubscribeMessage` 无感续订（未配置模板 ID 时不报错并优雅降级）。
- **隐私与弱网**：严格遵循微信按需隐私弹窗（禁止冷启动静默读剪贴板）；当日菜单、做法与买菜清单写入本地缓存支持断网查看与复制；预留 V1.1 底部大白话输入条右侧语音麦克风扩展插槽。
- **100% 对齐 PRD 附录 B 提示与空态文案**。

## 6. 目录隔离与协作边界
- `backend/**`、`docker-compose.yml` 归属后端开发分支 `feat/do-2026-0004-backend`；
- `frontend/**` 归属前端开发分支 `feat/do-2026-0004-frontend`；
- `deploy/**` 归属发布阶段 `T4-REL`；
- 任何需要变更 `contracts/openapi.yaml` 或 `contracts/schema.sql` 的诉求，必须先报回 **研发总控与架构师** 统一升版。
