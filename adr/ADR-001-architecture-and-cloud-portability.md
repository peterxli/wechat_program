# ADR-001 · 宝宝每日食谱微信小程序 V1.0 正式架构与云托管可迁移决策

- **状态**：已批准（2026-12-12 主人正式拍板 D1–D7）
- **交付单**：`DO-2026-0004`
- **关联文档**：`docs/宝宝每日食谱微信小程序产品需求文档V1.0.md`、`docs/宝宝每日食谱微信小程序技术架构设计方案V1.1.md`

---

## 1. D1–D7 最终拍板汇总

| 编号 | 决策项 | 正式拍板方案 | 架构落地约束 |
| :--- | :--- | :--- | :--- |
| **D1** | 主体与起步 | 个人主体体验版（`wx7b5802c75d69d5df`，15 人上限）起步，底层多租户 | 全表 `family_id` 隔离，预留 `family_subscriptions` 与多宝宝支持 |
| **D2** | 前端框架 | `uni-app`（Vue 3 + TypeScript + Pinia + Vite CLI） | 脱离 HBuilderX，支持 `npm run build:mp-weixin` 输出微信开发者工具产物 |
| **D3** | 后端部署与演进 | 前期微信云托管（`prod-d6gewrkh984537197`），后期迁自建轻量服务器+HTTPS 域名 | 强制抽象 `TransportAdapter`、`AuthAdapter`、`StorageAdapter` 实现**迁移零业务代码修改** |
| **D4** | AI 供应商 | 主人自有 OpenAI 兼容 API（环境变量驱动） | 统一 `LLMProvider` / `VLMProvider`，支持无 Key/超时确定性安全降级 |
| **D5** | 菜品成品配图 | 一期预置高频精选图库匹配 + 家长自拍覆盖（不做 AI 生图） | 预置 200+ 标准化成品图映射（含轻量 SVG/WebP 静态资源），保留 `AI_CACHED` 枚举扩展位 |
| **D6** | 红线冲突与长辈端 | 均选方案 A：新增红线标红未来冲突菜一键替换 + 只读成员自动大字极简视图 | 后端提供冲突扫描与一键替换端点；前端 `READONLY` 自动激活 `elder-mode` 大字主题 |
| **D7** | 微信定时提醒 | 一次性订阅消息 + 高频打卡顺手无感续订 | 模板 ID 环境变量化，未配置时前端不报错、后端安全跳过外部调用 |

---

## 2. D3 零代码改造迁移设计（微信云托管 → 自建轻量服务器）

### 2.1 前端双传输层 (`TransportAdapter`)
- `VITE_TRANSPORT_MODE=cloudContainer`（一期云托管默认）：调用 `wx.cloud.callContainer({ config: { env }, path, method, header, data })`，无需公网域名与 HTTPS 证书，且自动携带微信可信身份头。
- `VITE_TRANSPORT_MODE=httpsRequest`（二期自建服务器 / 本地调试）：调用 `uni.request({ url: VITE_API_BASE_URL + path, header: { Authorization: Bearer <jwt> } })`，自动处理 `401` 重登 `wx.login` → `POST /api/v1/auth/wx-login` 换取 JWT。

### 2.2 后端双鉴权层 (`AuthAdapter`)
- `AUTH_MODE=wechatCloudHeader`：直接信任并解析云托管内网透传的 `x-wx-openid`（可选 `x-wx-unionid`），自动幂等建档 `users` 记录。
- `AUTH_MODE=jwt`：启用 `POST /api/v1/auth/wx-login`（服务端以 `WECHAT_APP_ID` + `WECHAT_APP_SECRET` 调微信 `sns/jscode2session` 换取 OpenID，签发 HS256 JWT），业务请求校验 `Authorization: Bearer <token>`。
- `AUTH_MODE=devMock`：仅在 `NODE_ENV=test` 或本地无微信环境开启，允许通过 `X-Dev-OpenId` 模拟夫妻/奶奶/阿姨多账号联调与自动化测试，生产环境启动时若设为 `devMock` 则强制拒绝启动以防安全隐患。

### 2.3 存储与数据库可移植性
- 数据库采用标准 MySQL 8.0 + Prisma Migrations（零专有云数据库扩展），无论云托管 MySQL 还是自建 MySQL/云 RDS 仅需修改 `DATABASE_URL`；
- 附件存储抽象 `StorageAdapter`（一期 `local` 挂载容器卷/本地目录 + `/api/v1/assets/*` 访问，二期填 `COS_*` 环境变量切 `cos` 对象存储，业务代码零改动）。
