# 宝宝每日食谱前端

T4-FE 的 uni-app CLI 工程使用 Vue 3、TypeScript、Pinia 和 Vite。目标微信 AppID 为 `wx7b5802c75d69d5df`。REST DTO 由总控锁定的 OpenAPI v1.0.3（`959f89376bc593c74d47dee6f5a04888b866b4ad`）生成。运行 `npm run types:api` 从工作树中的 `../contracts/openapi.yaml` 重新生成。分支交付以 `959f89376bc593c74d47dee6f5a04888b866b4ad` 为差异基线，库存三态及备注更新使用 `PUT /inventory/{id}` 与 `expectedVersion`。

## 本地运行与验收

在 `frontend/` 使用 Node.js 22 或更新版本执行。

```sh
npm ci
npm run type-check
npm test
npm run build:mp-weixin
npm run build:h5
npm audit --audit-level=high
node scripts/check-artifacts.mjs
```

微信开发者工具导入 `dist/build/mp-weixin`。H5 构建输出 `dist/build/h5`，本地预览用 `npm run dev:h5`。运行服务端联调时使用隔离后端。H5 可通过本地反代或跨域配置访问该后端。DCloud 插件将 Vite 的 peer 固定在 5.2.8，此处锁定 Vite 6.4.6 和已修复的传递依赖以通过高危审计，`.npmrc` 用于允许安装这个组合。

| 公开构建变量 | 用途 |
| --- | --- |
| `VITE_TRANSPORT_MODE` | `cloudContainer` 或 `httpsRequest`，默认分别用于微信和 H5 |
| `VITE_CLOUD_ENV` | 微信云托管环境 ID，默认 `prod-d6gewrkh984537197` |
| `VITE_CLOUD_SERVICE` | 云托管服务名，部署时填写 |
| `VITE_API_BASE_URL` | HTTPS API 根路径，含 `/api/v1`，H5 同源时可省略 |
| `VITE_DEV_OPEN_ID` | 可选，仅开发模式下随 HTTPS 请求发送，需后端开发鉴权配合 |

HTTPS 适配器在 401 时合并并发微信登录，只重试一次。409 读取服务返回的最新版本并刷新页面，不重放写操作。云托管与 HTTPS 统一调用 `/assets/upload-base64`。成品照、山姆图片和头像均从压缩后的字节确定文件名及 MIME，长边不超过 1200px，并按传输限制校验大小。服务端上传及识图失败会显示原始错误，成功返回零食材时才显示识别空态。云网关对整包大小的限制会影响可上传图像质量，阶段二需用真实订单截图验证裁剪、压缩及 OCR。 [云托管调用服务常见问题](https://www.xbcit.com/docs/59o895ck5hj0.html)

## 页面、共享组件与 API

一期使用 A「白瓷暖陶」和宋体标题。`styles/tokens.uni.css` 保持与定稿原件一致，布局扩展位于 `styles/layout.tokens.css`。`useTheme` 管理根级 `tk-root` 和角色切换下的 `mode-elder`。`FoodImage` 统一占位、调色和比例，管理员可在详情换成自家照片。长辈直接在菜名下阅读做法。

| 路由 | 交互与 API |
| --- | --- |
| `pages/menu/index` | 自然周日历、日/周视图、五餐宝宝与大人菜单、一键排餐、清冰箱、换菜及整餐、大白话预览应用、反馈、转发、未来冲突替换。使用 `/menus/*` 与 `/families/current/baby/resolve-conflicts` |
| `pages/groceries/index` | 自定义时间范围、用途与库存标签、家里已有、手动待购、采购多选批量同步、复制。使用 `/groceries/*` |
| `pages/inventory/index` | 分组筛选、三态盘点、手工批录、隐私授权后选图及识别校对、清冰箱。使用 `/inventory/*` 与 `/assets/*` |
| `pages/recipes/index` | 家庭和精选双库、筛选分页、参考配图、历史菜单草稿、批量覆盖或跳过、自家菜编辑删除。使用 `/recipes/*` 与 `/assets/*` |
| `pages/family/index` | 成员邀请角色、宝宝标签与冲突、大人晚餐、周回顾及下周菜单、微信提醒。使用 `/families/*`、`/review/weekly`、`/menus/add-recipe`、`/reminders/*` |
| `pages/onboarding/index` | 家庭建档及微信邀请口令加入。使用 `/families` 与 `/families/join` |
| `pages/detail/index` | 菜谱与菜单快照做法、库存、宝宝处理与藏菜，管理员可加入菜单。使用 `/recipes/{id}` 与 `/menus/add-recipe` |

`TabPage` 和 `TabNav` 在原生五 Tab 路由之上按角色呈现五个或三个导航。只有管理员可发起写入，服务端仍须执行角色授权。`BabyForm`、`AdultForm`、`RecipeForm` 共享表单规则，`FridgeClear` 按餐次映射提交原子全天采纳。`PrivacyAuthModal` 仅在用户主动选图前出现。`stores/session.ts` 提供会话与家庭作用域，用本地存储保存已读菜单、做法和采购清单，离线使用菜品快照拼出可复制的菜单。晚间库存保存、反馈、复制和排餐在用户操作时触发模板订阅，未配置模板直接跳过。

## 阶段一验收范围

Vitest 使用平台和契约 fixture 验证双模式选择、云上传协议和限制、并发登录及二次 401、409 不重写、开发身份隔离、长辈导航与写入权限裁剪、标签互斥、A.4 校验、全天原子采纳、离线缓存和转发、模板缺省等。微信构建检查 AppID、五 Tab、原生自定义 Tab 壳、隐私和按需加载配置。扫描前端源码及双端产物中的禁止凭据字段和常见凭据格式，整个流程无需访问本地真实凭据文件。

Orca 浏览器以 375×812 对照八屏定稿，使用本地 HTTP fixture 截图检查菜单及晚餐卡、大白话改前改后、买菜勾选底栏、库存三态、详情来源胶囊、周回顾、长辈内联做法和空态。库存 PUT 仅写入 fixture 内存。另用模拟断网与服务拒绝检查缓存时间、重试入口、失败 toast 和勾选保留。Vitest 静态扫描业务样式中的裸色值和裸字号，覆盖 CSS 和内联表达式。

本次上传回归利用 Vitest 的 H5 Canvas 与接口 fixture，覆盖三类用途的 201、类型与字节一致性、原始错误以及相对资源地址处理。真实服务三类上传及资源读取仍待联调。

阶段二安排隔离的真实后端与 MySQL 8、PRD 附录 C 端到端项目、微信开发者工具和真机。真机需验证云托管上传和资源展示、隐私授权、微信订阅、邀请与复制，以及两种适配器的库存 PUT。
