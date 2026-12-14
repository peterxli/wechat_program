# 宝宝每日食谱微信小程序 V1.0 — 全链路深度测试与按键无响应排查 Bug 清单

> **测试基线**：`main @ 192e9bc`（`feat(ui): apply Copper & Steel Blue handjournal theme (Palette D) to frontend`）  
> **测试日期**：2026-12-14  
> **测试范围**：
> 1. **`mp-weixin` 专项源码与编译产物审计**：完整构建 `frontend/dist/build/mp-weixin`，逐一审查 7 个页面、16 个组件、`custom-tab-bar`、`app.json`、`app.wxss`、`transport/index.js` 及 `192e9bc` UI 升级回归；
> 2. **隔离全栈真实 E2E 实测**：拉起独立隔离 Docker 栈（MySQL 8.0 + Fastify/Prisma 后端 + H5 前端），以 Playwright 驱动无头 Chromium 执行全流程点击、表单校验、图片上传、断网模拟、`elementFromPoint` 命中与遮挡检测、多角色 RBAC/跨家庭隔离/乐观锁校验及 `375 / 390 / 320` 三视口布局验收，同时逐项核对 PRD V1.0 与 OpenAPI v1.0.3（53/53 接口）。  
> **测试纪律**：只测不改（零业务源码/配置修改、零 `.env.local` 或凭据文件读取）；隔离 Docker 容器/卷/网络与 H5 进程已全部清理释放。

---

## 一、验收结论与核心摘要

- **验收结论**：**打回（不通过）**
- **缺陷统计**：共发现并实证复现 **30 条 Bug**，其中 **P0 阻塞级 6 条、P1 高优 13 条、P2 中低优 11 条**，另附 **8 项业务合理性与发布防呆风险**。
- **为什么主人在真机点按时感觉「好多按键点过去以后不触发」？**
  本次双线排查定位出 **5 个直接叠加导致「点了没反应 / 弹窗秒关」的根因**：
  1. **【头号元凶 · BUG-P0-01】`Sheet.vue` 的 `@tap.self="$emit('close')` 被 `uni-mp-compiler` 静默丢弃**，编译到 `mp-weixin` 变成无条件 `bindtap` 遮罩——导致全应用 **22 个底部弹窗** 内几乎所有按钮、输入框、开关、选择器点下去都立刻冒泡关闭弹窗（清冰箱、记反馈、手动录入库存、山姆识图、新增/编辑菜谱、粘贴历史菜单、邀请/调整成员、微信定时提醒、加入菜单等全线失灵；且 H5 Vue 3 运行时原生支持 `.self`，所以 H5 联调完全漏检）。
  2. **【`192e9bc` 回归 · BUG-P0-02】长辈模式 `mode-elder` 跨 `<TabPage>` Shadow DOM 样式穿透失效**，新升级的三列时间轴中餐卡掉进 `32rpx`（16px）窄列被压扁，按钮完全不可点。
  3. **【真机隐私拦截 · BUG-P0-03】`PrivacyAuthModal.vue` 缺少微信官方 `open-type="agreePrivacyAuthorization"`**，开启 `__usePrivacyCheck__: true` 后真机拍照/选图必被微信拦截失败。
  4. **【首页死按钮 & 静默拦截 · BUG-P0-04 / P1-01 / P1-04 / P1-08 / P1-09】**：首页「提醒续订横幅」与空日 Hero「点击一键排餐」胶囊为纯死按钮（0 请求 0 提示）；表单校验失败无 Toast 且 `pageScrollTo` 无法穿透子组件 Shadow DOM；调整成员空称呼保存静默返回；清冰箱 0 结果无空态提示。
  5. **【并发静默吞请求 & 云托管误锁只读 · BUG-P1-02 / P1-03】**：`useAction().run` 静默丢弃并发查询导致连续切周卡死骨架屏、筛选切换错位；`callContainer` 无超时设置且将所有异常伪装成 `OfflineError`，触发缓存回退后将 `session.writable` 锁死为 `false`。

---

## 二、需求覆盖矩阵（PRD V1.0 ↔ 测试场景 ↔ 实测结果）

> **OpenAPI v1.0.3 契约核对**：共声明 **53 个接口**，后端 **53/53 全部实现**；仅 `PUT /auth/profile` 缺少前端编辑入口（见 BUG-P2-09）。  
> **前端构建与基线验证**：`npm ci`、`npm run build:mp-weixin`（Vue 3 compiler 5.39）、`npm run type-check`（0 errors）、`npm test`（3 files / 32 tests）均通过，但单测与 H5 均无法覆盖 `mp-weixin` 编译器与 Exparser Shadow DOM 专有缺陷。

| PRD 章节 / 需求项 | 测试场景与验收要点 | 实测结果 | 关联 Bug |
| :--- | :--- | :--- | :--- |
| **2.1 / Onboarding 引导建家** | 零状态建家、空值与错误定位、生日选择器、互斥标签弹窗、邀请口令加入 | **打回** | P1-01, P1-07, P1-11, P1-12, P2-11 |
| **3.1–3.2 菜单总览与五餐卡片** | 日/周视图、切周、制作人/共用食材/冷冻半成品标签、降级提示、续订横幅、Hero 胶囊、周报入口 | **打回** | P0-02, P0-04, P1-02, P1-04, P1-06, P2-01, P2-04, P2-09, P2-11 |
| **3.3 一键排餐与覆盖确认** | 默认周/明天/自定义排餐、覆盖确认、0 月龄排餐、>14 天与 0 人非法参数校验 | **打回** | P0-01, P1-12 |
| **3.3 / 5.1 清冰箱模式** | 自动勾选「快没了+有」、生成 2–3 套方案、采纳回写；弹窗点按；0 匹配空态反馈 | **打回** | P0-01, P1-09（另见风险 #5） |
| **3.4 单菜「换一换」与「换整餐」** | 早餐高频菜（手工鲜肉小馄饨/鸡蛋羹）与午晚餐换一换、换整餐防连点 | **打回** | P0-01, P0-06, P1-02 |
| **3.4 大白话调餐（规则兜底）** | 空输入拦截、预览对比卡、确认应用、无变更重复指令、口语「宝宝午餐换成牛肉」 | **部分缺陷** | P0-01, P1-13 |
| **3.5 一键复制转发（A.5）** | 发奶奶/发阿姨/全天菜单结构对齐、断网降级拼接、深色按钮图标可见性 | **部分缺陷** | P1-06（功能逻辑通过） |
| **3.6 双向吃后反馈** | 弹窗打分/备注、菜卡回显、同步计入周回顾 TOP3 | **打回（`mp-weixin`）** | P0-01（H5 通过，`mp-weixin` 弹窗秒关） |
| **A.1 / C.1.3 过敏原与两档不爱吃** | 14 天排餐：过敏原 0 命中、绝对不吃 0 命中、晚餐 14/14 一锅出；**不太爱吃「胡萝卜」却排出单料「胡萝卜泥」** | **打回（红线违规）** | P0-05 |
| **4 / C.2 买菜清单与库存联动** | 范围切换、合并去重、勾选同步库存、家里已有「仍要买」、手动增删、复制 | **部分缺陷** | P1-02, P1-05, P1-06（另见风险 #2） |
| **5.1–5.3 库存管理与山姆识图** | 分类/状态/搜索、三档切换、用完了折叠、晚间盘点、手动录入、隐私授权、压缩上传与 VLM 降级 | **打回** | P0-01, P0-03, P1-03, P2-02, P2-08, P2-10 |
| **6.1–6.3 菜谱库与历史菜单导入** | 双库切换、搜索筛选、精选入库、历史菜单解析、新增/编辑/删除、下拉刷新、详情页换图 | **打回** | P0-01, P0-03, P1-01, P1-02, P1-03, P2-03, P2-08, P2-11 |
| **7.1 家庭成员与邀请管理** | 邀请配偶/奶奶/阿姨、一次性令牌、角色权限、调整成员、过期时间、昵称展示 | **打回** | P0-01, P1-08, P2-05, P2-09（另见风险 #4） |
| **7.2 / D6 宝宝档案与过敏冲突扫描** | 月龄换算、阶段升级提示、互斥标签、新增过敏原冲突弹窗与菜单标红一键替换 | **部分缺陷** | P0-01, P1-01（另见风险 #3） |
| **7.3 大人晚餐偏好** | 人数 1–8、菜数顺序、主食开关、口味多选、大人忌口保存 | **部分缺陷** | P1-01, P1-07 |
| **7.4 / C.5.2 周回顾与加入下周** | 食材多样性、五大类占比 100.0%、零次告警、最爱 TOP3、一键加入下周、320px 窄屏 | **部分缺陷** | P0-01, P2-01, P2-06（另见风险 #6） |
| **7.5 / D7 微信定时提醒** | 提醒设置页开关与时间、未配置模板提示、首页续订横幅 | **打回** | P0-01, P0-04 |
| **A.6 / D6 长辈大字只读与 RBAC** | `READONLY` 自动 `mode-elder`、3 Tab、写接口 16/16 拦 `403`、跨家庭 10/10 拦 `403`、乐观锁 `409`；`mp-weixin` 餐卡压扁 + 3 个管理页读接口未拦 `READONLY` | **打回** | P0-02, P1-05, P2-07 |
| **A.7 断网缓存体验** | 离线读缓存、离线复制文案、云托管异常误判离线锁写 | **部分缺陷** | P1-03 |
| **多视口与小程序运行兼容** | 375/390/320 遮挡与溢出、`Sheet` `scroll-view` 盒模型、WXSS/基础库兼容 | **部分缺陷** | P1-05, P1-10, P2-06, P2-11 |

---

## 三、分级 Bug 清单（共 30 条：P0 × 6 / P1 × 13 / P2 × 11）

### P0 · 阻塞级（真机按键大面积失效 / 违反核心产品红线，必先修复）

#### BUG-P0-01 · `Sheet.vue` 的 `@tap.self` 在 `mp-weixin` 编译时被静默丢弃，全应用 22 个底部弹窗内所有按键一点就关
- **影响端**：`mp-weixin`（微信小程序独有，H5 正常）
- **复现步骤**：
  1. 在微信开发者工具或微信真机打开任意底部弹窗，例如：菜单页点「清冰箱」→ 点任意食材按钮或「生成清冰箱菜谱」；
  2. 或菜单页点「记反馈」→ 点「爱吃/一般/拒吃」；
  3. 或库存页点「手动录入」→ 点输入框，或点「山姆识图入库」→ 点「同意并选择图片」；
  4. 或菜谱库点「新增自家菜谱 / 粘贴历史菜单」、或我的与家庭点「邀请配偶 / 调整成员 / 微信定时提醒」后点击弹窗内任意控件。
- **实际现象 vs 预期结果**：
  - **实际**：点击弹窗内任何按钮、开关、输入框、选择器或空白区域，点击事件都会冒泡到外层遮罩 `.scrim` 并无条件触发 `$emit('close')`，弹窗**当场关闭**。全站 22 个弹窗（覆盖排餐、换菜、调餐预览、清冰箱、记反馈、库存录入、识图核对、隐私弹窗、新增/编辑菜谱、历史菜单导入、邀请/调整成员、周回顾、提醒设置、加入菜单）几乎 100% 不可用；库存页 `PrivacyAuthModal` 点击「同意并选择图片」后 `@agreed` 刚把 `panel` 设为 `'recognize'`，同一冒泡周期的 `@close` 立即把 `panel` 清空，识别面板根本打不开。
  - **预期**：仅点击弹窗外部半透明遮罩区域才关闭弹窗，弹窗内部任何交互操作不得冒泡触发关闭。
- **代码根因与实证**：
  - 源码 `frontend/src/components/Sheet.vue:6-15`：`<view class="scrim" @tap.self="$emit('close')"><scroll-view ... class="sheet">...<slot /></scroll-view></view>`。
  - 编译产物 `frontend/dist/build/mp-weixin/components/Sheet.wxml:1`：`<view class="scrim data-v-dc3bfc9f" bindtap="{{d}}"><scroll-view ...>`；`Sheet.js:1`：`d:e.o(e=>t.$emit("close"),"b6")`（无 `target === currentTarget` 校验）。
  - 编译器实证：`@dcloudio/uni-mp-compiler/dist/transforms/vOn.js` 未实现 `.self` 修饰符（产物 `common/vendor.js` 亦无 `withModifiers`），编译时静默丢弃 `.self` 且零告警。
- **修复建议**：将遮罩改为独立兄弟层（`<view class="scrim"><view class="scrim-mask" @tap="$emit('close')" /><scroll-view class="sheet">...</scroll-view></view>`），或在 `<scroll-view class="sheet">` 上添加 `@tap.stop`（在 `mp-weixin` 编译为 `catchtap` 阻断冒泡）并移除无效的 `.self`。

---

#### BUG-P0-02 · 长辈大字只读模式（`mode-elder`）跨 Shadow DOM 样式失效，`192e9bc` 升级后餐卡被压扁至 `32rpx`（16px）宽
- **影响端**：`mp-weixin`（`192e9bc` 直接引入的严重回归）
- **复现步骤**：
  1. 使用 `READONLY` 角色（奶奶/阿姨账号）在微信小程序打开「菜单」首页（`pages/menu/index`）。
- **实际现象 vs 预期结果**：
  - **实际**：整张餐卡（菜名、直接展开的做法、「复制发奶奶 / 复制发阿姨」大按钮）被压扁为 **16px（`32rpx`）宽**的极窄竖条，左侧时间文字未隐藏，内容与按钮完全无法阅读或点按；同时顶部 Hero 卡 `transform: none`、日历选中态 `.mode-elder .days button.day-selected` 全部失效。
  - **预期**：长辈模式下隐藏左侧时间列与时间轴，`.meal-layout` 变为 `display: block`，餐卡占满全宽，大字与大按钮清晰可点。
- **代码根因与实证**：
  - `frontend/src/components/TabPage.vue:13` 将 `mode-elder` 挂在自定义组件 `<tab-page>` 内部容器上；
  - `frontend/src/pages/menu/index.vue:498-507, 814, 832-833` 通过 `<slot />` 渲染 `.meal-layout`，并用跨组件后代选择器 `.mode-elder .meal-layout { display: block }` / `.mode-elder .meal-time { display: none }` 控制布局；
  - 微信小程序 Exparser 后代选择器无法穿透 `<tab-page>` Shadow DOM，`dist/build/mp-weixin/pages/menu/index.wxml` 页面树中无 `.mode-elder` 祖先，导致 `.meal-layout` 维持 3 列网格（`88rpx 32rpx 1fr`），而 `v-if="!session.elder"` 移除了第 2 个子节点 `.meal-axis`，于是 `.meal-card` 顺位掉进 `var(--axis-col)` = `32rpx` 列！
- **修复建议**：在 `frontend/src/pages/menu/index.vue` 中直接对 `.meal-time` 加 `v-if="!session.elder"`，对 `.meal-layout`、`.today-hero`、`.day-selected` 绑定本页 `:class="{ 'is-elder': session.elder }"` 并在同页样式中用 `.is-elder` 替代跨组件 `.mode-elder`。

---

#### BUG-P0-03 · `PrivacyAuthModal.vue` 未接入微信官方 `open-type="agreePrivacyAuthorization"`，真机拍照/选图必被拦截失败
- **影响端**：`mp-weixin`
- **复现步骤**：
  1. 在微信真机（未同意过隐私协议的新用户或清除授权后）点击库存页「山姆识图入库」、菜谱编辑页「拍照 / 选图」或菜谱详情页「换成自家照片」；
  2. 在「图片使用与隐私」弹窗点击「同意并选择图片」。
- **实际现象 vs 预期结果**：
  - **实际**：微信内核直接拦截隐私接口 `wx.chooseImage`（`errno: 104, chooseImage:fail privacy permission is not authorized`），提示「无法打开相机或相册，请检查隐私授权」（叠加 BUG-P0-01 弹窗直接秒关）。
  - **预期**：点击「同意并选择图片」正式完成微信官方隐私授权上报，并顺利拉起相机/相册选图。
- **代码根因与实证**：
  - `frontend/src/manifest.json:10`（产物 `app.json:44`）已启用 `"__usePrivacyCheck__": true`；
  - `frontend/src/components/PrivacyAuthModal.vue:16`（产物 `PrivacyAuthModal.wxml:1`）仅渲染普通 `<button class="primary" bindtap="{{b}}">`，未配置 `open-type="agreePrivacyAuthorization"` 与 `@agreeprivacyauthorization`，全项目也未接入 `wx.onNeedPrivacyAuthorization` / `wx.requirePrivacyAuthorize`；
  - `frontend/src/media.ts:117` 使用了微信已标记废弃且受隐私保护的 `uni.chooseImage`；`PrivacyAuthModal.vue:3-5` 中 `wx.openPrivacyContract({})` 未做能力检查和 `fail` 兜底。
- **修复建议**：在 `#ifdef MP-WEIXIN` 使用 `<button class="primary" open-type="agreePrivacyAuthorization" @agreeprivacyauthorization="onAgree">`，配合 `wx.getPrivacySetting` / `wx.onNeedPrivacyAuthorization` 闭环授权；将选图接口升级为 `wx.chooseMedia` 并为 `wx.openPrivacyContract` 增加容错。

---

#### BUG-P0-04 · 首页顶部「晚间提醒次数即将用完，点此一键续订」横幅点击完全无响应（死按钮）
- **影响端**：双端 + 后端
- **复现步骤**：
  1. 新建家庭并进入首页「菜单」（未配置订阅消息模板 ID，或首次使用 `dailyQuota=0`）；
  2. 点击顶部黄色提醒横幅「晚间提醒次数即将用完，点此一键续订以保持每日 20:30 准时提醒」。
- **实际现象 vs 预期结果**：
  - **实际**：Playwright 与源码实证 **0 网络请求、0 Toast、0 弹窗**，呈现完全无反应的死按钮。
  - **预期**：未配置模板 ID 时后端不应返回 `lowReminderQuota: true` 误导展示；展示时点击应唤起微信订阅授权或在未配置模板/非微信环境下弹出明确提示（与家庭页提醒设置一致）。
- **代码根因与实证**：
  - `backend/src/services/menuService.ts:22-26`：`reminderLowQuota()` 未校验 `WECHAT_SUB_TEMPLATE_DAILY_SYNC` / `WEEKLY_PLAN` 是否已配置，无记录时直接 `return true`；
  - `frontend/src/pages/menu/index.vue:428-433` → `frontend/src/stores/session.ts:65-68` → `frontend/src/services.ts:55-58`：`renew()` 在 `!ids.some(Boolean) || typeof wx === 'undefined'` 时直接静默 `return false`，无任何提示。
- **修复建议**：后端仅在模板已配置、提醒开关开启且额度 `<= 1` 时返回 `lowReminderQuota: true`；前端点击横幅参考 `frontend/src/pages/family/index.vue:195-207` 补齐未配置模板/取消/成功提示。

---

#### BUG-P0-05 · 宝宝「不太爱吃 / 藏着吃」分级过滤失效，纯单料「胡萝卜泥」仍高频排餐并误标「已藏入：胡萝卜」
- **影响端**：后端
- **复现步骤**：
  1. 在宝宝档案将「胡萝卜」加入「不太爱吃 / 藏着吃」（`hiddenIngredients: ["胡萝卜"]`）；
  2. 在菜单页执行「一键排餐」（7 天或 14 天）。
- **实际现象 vs 预期结果**：
  - **实际**：实测 14 天排餐中 **13 次** 排出以胡萝卜为唯一或显性主料的菜品，包括 12-15 / 01-05 午餐的纯单料 **`胡萝卜泥`（唯一食材：胡萝卜 80g）** 竟被打标 `已藏入：胡萝卜`，以及 `胡萝卜小米粥`、`鸡肉胡萝卜泥`。
  - **预期**（PRD A.1.2 / C.1.3 核心红线）：严禁将「不太爱吃」食材作为唯一或独立主料排入单炒/泥糊/主料菜，仅允许切碎隐藏于鸡蛋饼、肉丸、馄饨、菜肉包子、疙瘩汤等复合菜中。
- **代码根因与实证**：
  - `backend/prisma/seed-data/recipes.ts:41-43`：`胡萝卜泥`、`鸡肉胡萝卜泥` 等单/双料泥糊被错误打上 `'h'`（`supportsHiddenVeg = true`）；
  - `backend/src/domain/safety.ts:116-121`：`evaluateSafety()` 仅判断 `if (subject.supportsHiddenVeg)` 即放行，未校验「非调味食材数 ≥ 3」及「该食材未作为显性主料出现在菜名中」。
- **修复建议**：清理 `seed-data/recipes.ts` 中单料泥/主料粥的 `'h'` 标记；在 `safety.ts` 增加硬约束：命中食材出现在菜名中或菜谱非调味食材 `< 3` 种时禁止按「藏着吃」放行。

---

#### BUG-P0-06 · 早餐高频菜品「手工鲜肉小馄饨」「鸡蛋羹」点击「换一换」固定返回 0 候选，无法替换
- **影响端**：后端
- **复现步骤**：
  1. 生成一周菜单（19 月龄默认宝宝）；
  2. 在含 `手工鲜肉小馄饨` 或 `鸡蛋羹` 的早餐卡片点击该菜「换一换」。
- **实际现象 vs 预期结果**：
  - **实际**：`GET /api/v1/menus/dishes/{id}/swap-candidates` 返回 `200 {"data":[]}`，弹窗仅显示「暂无符合条件的替换菜」，无法换菜。
  - **预期**（PRD 3.4）：精选库有 36 道早餐菜谱，点击「换一换」应即时提供 3 道符合月龄与红线的安全候选菜。
- **代码根因与实证**：
  - `backend/prisma/seed-data/ingredients.ts:132` 将 `手工鲜肉小馄饨` 营养组设为 `RED_MEAT`，致 `backend/src/domain/recipe.ts:72-76` `classifyRole()` 将其判为全库唯一早餐 `PROTEIN` 菜；第 74 行 `/汤|羹/` 将 `鸡蛋羹` 判为全库唯一早餐 `SOUP` 菜；
  - `backend/src/services/menuEdit.ts:76`：`rankReplacements()` 写死 `r.role === role` 且无候选池放宽回退策略。
- **修复建议**：`rankReplacements()` 改为优先同 `role`，不足 3 道时自动回退至同餐次安全候选池补齐；修正 `classifyRole()` 对 `馄饨|水饺` 优先判 `STAPLE`，避免早餐 `鸡蛋羹` 被孤立归为汤类。

---

### P1 · 高优缺陷（按键假死 / 校验与交互故障 / 多视口遮挡 / 跨组件兼容）

#### BUG-P1-01 · `onboarding` / `family` / `recipes` 表单校验失败无 Toast 且 `pageScrollTo` / `scroll-into-view` 无法穿透子组件 Shadow DOM
- **影响端**：`mp-weixin`
- **复现步骤**：
  1. 进入 `onboarding/index` 保持顶部「宝宝生日」为空，滑到底部点「创建家庭」；
  2. 或在 `family/index` 清空宝宝昵称 / 将晚餐人数改为 `0` 后滑到下方点「保存宝宝档案 / 保存大人偏好」；
  3. 或在菜谱新增/编辑弹窗留空顶部菜名后滑到底部点「保存」。
- **实际现象 vs 预期结果**：
  - **实际**：按钮点下去既不弹 Toast 也不滚动，报错红字停留在屏幕上方不可见，用户体感「点了完全没触发」。
  - **预期**：校验失败立即弹 Toast 提示首个错误原因，并准确滚动定位到报错输入框。
- **代码根因与实证**：
  - `frontend/src/pages/onboarding/index.vue:58-61`、`frontend/src/pages/family/index.vue:80-83, 107-110` 校验失败仅调 `uni.pageScrollTo({ selector: '#baby-...' })` 后 `return`，无 `toast`；
  - `#baby-*`、`#adult-count`、`#recipe-*` 分别位于 `BabyForm.wxml`、`AdultForm.wxml`、`RecipeForm.wxml` 自定义组件 Shadow DOM 内部，`mp-weixin` 的 `pageScrollTo` 与 `Sheet.vue:7` 的 `scroll-into-view` 均无法穿透组件边界，匹配不到节点而静默失败。
- **修复建议**：所有表单校验失败统一先调用 `toast(首个错误信息)`；跨组件滚动改用 `createSelectorQuery().in(comp)` 计算坐标或使用微信跨组件穿透选择器。

---

#### BUG-P1-02 · `useAction().run` 并发互斥锁静默丢弃只读查询请求，导致切周卡死骨架屏、筛选切换数据错位
- **影响端**：双端（`mp-weixin` 弱网与云托管冷启动下高频复现）
- **复现步骤**：
  1. 菜单页连续快速点击两次「上一周 ‹」或「下一周 ›」（或在任意请求未返回时切周）；
  2. 或在买菜页快速连续切换 `明日 → 近 3 天 → 本周`、或在菜谱库快速切换 `我家菜谱库 ↔ 精选基础库`；
  3. 或在 `busy` 期间点击菜单页「换整餐」（未绑 `:disabled="busy"`）。
- **实际现象 vs 预期结果**：
  - **实际**：菜单页第 2 次切周先将 `range.value = undefined` 切出骨架屏，随后 `run(load)` 因 `busy.value === true` 直接静默 `return`，**页面永久卡死骨架屏**；买菜/菜谱页选中态切到新筛选，列表却停留在旧数据，呈现「点了没反应 / 列表错乱」。
  - **预期**：最新一次查询切换始终发出并覆盖旧结果，不丢失请求、不卡死骨架屏；写按钮全部绑定 `:disabled="busy"`。
- **代码根因与实证**：
  - `frontend/src/page.ts:36`：`if (busy.value) return`（无提示、不排队）；
  - `frontend/src/pages/menu/index.vue:157-165, 566`；`frontend/src/pages/groceries/index.vue:56-61`；`frontend/src/pages/recipes/index.vue:112, 258-272`（筛选与搜索走法不一致）。
- **修复建议**：将只读列表/周视图加载与写操作防重锁 `useAction().busy` 解耦，改用递增 `requestId` 竞态丢弃过期响应；为「换整餐」补上 `:disabled="busy"`。

---

#### BUG-P1-03 · 云托管 `CloudContainerTransport` 限图 72 KB 且无超时配置，异常一律伪装为 `OfflineError` 导致误锁只读态
- **影响端**：`mp-weixin`
- **复现步骤**：
  1. 云托管模式下真机拍摄菜谱照片或上传山姆订单长截图；
  2. 或云托管冷启动 / AI 排餐耗时超过 15 秒 / 云托管服务异常时点击业务按钮。
- **实际现象 vs 预期结果**：
  - **实际**：手机高清照/长图即便压缩到最低档 `[800, 35]` 仍易超 72 KB，直接失败提示「压缩后图片仍然过大」；`wx.cloud.callContainer` 未配 `timeout`（默认 15s，撞线后端 12s AI 超时 + 冷启动），且 `fail` 回调将除 `-606001` 外的所有异常统统包装成 `OfflineError`，命中缓存回退后将 `session.offline` 置为 `true` → `session.writable` 变 `false`，导致后续写按钮被隐藏或静默拦截。
  - **预期**：提供多档压缩兜底确保真机图片稳定上传；`callContainer` 配置合理超时并精准区分真实断网与服务端错误/超时，不误进离线只读态。
- **代码根因与实证**：
  - `frontend/src/transport/index.ts:68, 82-95`（产物 `dist/build/mp-weixin/transport/index.js:1`）：`maxImageBytes = 73728`，无 `timeout`，`fail` 除 `-606001` 全转 `networkError()`；
  - `frontend/src/media.ts:95-112`：压缩止步 `[800, 35]`；`frontend/src/stores/session.ts:28`：`writable = ready && canEdit && !offline`。
- **修复建议**：补充 `[640, 30]`、`[480, 25]` 压缩档位（或支持公网直传）；`callContainer` 设置 `timeout: 30000` 并按 `errCode`/`errMsg` 分流网络断连与服务端异常。

---

#### BUG-P1-04 · 首页空菜单日 Hero 胶囊写着「点击一键排餐」却无 `@tap`（死按钮），空态仍写过时文案
- **影响端**：双端（`192e9bc` 回归）
- **复现步骤**：
  1. 菜单首页切换至未排餐日期（如周三），点击顶部棕色主卡右上角显示「点击一键排餐」的胶囊；
  2. 查看下方空态提示文案。
- **实际现象 vs 预期结果**：
  - **实际**：胶囊点击后无任何反应（`sheet` 数仍为 `0`）；空态提示仍写「点右上角『一键排餐』」，而 `192e9bc` 已将该按钮移至主卡左下角。
  - **预期**：写着「点击一键排餐」的胶囊在管理员态应直接打开一键排餐弹层（只读态改非操作文案），空态指引与实际按钮位置一致。
- **代码根因与实证**：`frontend/src/pages/menu/index.vue:394-397`（`.today-hero-pill` 未绑 `@tap`）与 `frontend/src/pages/menu/index.vue:497`。
- **修复建议**：无晚餐且 `session.writable` 时给 `.today-hero-pill` 绑定 `@tap="openGeneration"`，空态文案改为「点上方『一键排餐』」。

---

#### BUG-P1-05 · `app.json` 启用 `"tabBar": { "custom": true }` 搭配空 `custom-tab-bar` 与页面内 `TabNav.vue` 并存，`mp-weixin` 未调用 `uni.hideTabBar`
- **影响端**：`mp-weixin`
- **复现步骤**：
  1. 在微信小程序切换 5 个 Tab，或弱网/接口报错致 `session.refresh()` 失败。
- **实际现象 vs 预期结果**：
  - **实际**：`pages.json:51-52` 启用自定义 TabBar 但 `custom-tab-bar/index.wxml` 仅 `<view hidden></view>`，`page.ts:9-11` 仅在 `#ifdef H5` 调用 `uni.hideTabBar`，`mp-weixin` 从未隐藏系统 `custom-tab-bar` 容器（系统层高于页面内 `fixed` 节点，部分基础库/Skyline 下可能干扰底部安全区与点击热区）；且一旦 `session.ready` 变 `false`，`TabPage.vue:18-25` 会连同 `<TabNav>` 一起卸载，用户被困在重试页无法切换 Tab；长辈模式下 `TabNav` 高约 `156rpx` 超过 `--tab-space: 148rpx`。
  - **预期**：统一由单一导航机制承载，切换无闪烁、异常时不丢失底栏、不遮挡底部内容。
- **代码根因与实证**：`frontend/src/pages.json:51-78`、`frontend/src/custom-tab-bar/index.wxml:2`、`frontend/src/page.ts:9-11`、`frontend/src/components/TabPage.vue:18-25`、`frontend/src/components/TabNav.vue:11-36`。
- **修复建议**：收口至微信官方 `custom-tab-bar/`，或若保留 `TabNav.vue`，则在 `mp-weixin` 显式调用 `uni.hideTabBar({ animation: false })`、把 `<TabNav>` 移出 `session.ready` 条件块并加大长辈模式底部预留（`>= 180rpx`）。

---

#### BUG-P1-06 · `LineIcon.vue` 图标色值恒纯黑且 `.strong .line-icon` 反色规则跨 Shadow DOM 失效
- **影响端**：`mp-weixin`（`currentColor` 失效为双端，反色失效为 `mp-weixin` 独有）
- **复现步骤**：
  1. 在 `mp-weixin` 查看底部 `TabNav` 选中态图标、深钢蓝按钮「复制发奶奶 / 复制发阿姨」内图标；
  2. 打开菜谱详情页查看图片右下角深色胶囊「精选图库 · 换成自家照片」中的相机图标。
- **实际现象 vs 预期结果**：
  - **实际**：`TabNav` 激活图标仍为纯黑（不随文字变烤杏色 `#824C23`）；深色按钮与深色图片胶囊中的图标因 `filter: invert(1)` 无法跨 `<line-icon>` Shadow DOM 生效而呈黑底黑字，几乎不可见。
  - **预期**：激活图标呈品牌色，深色按钮/胶囊内图标呈纯白色。
- **代码根因与实证**：`frontend/src/components/LineIcon.vue:17-22`（`data:image/svg+xml` 独立文档中 `stroke="currentColor"` 恒解析为 `#000`）；`frontend/src/styles/app.css:153`（`.strong .line-icon, .image-source .line-icon, .primary .line-icon` 跨组件选择器在 `mp-weixin` 失效）。
- **修复建议**：为 `LineIcon.vue` 增加 `color` 或 `tone` prop，将目标十六进制颜色直接写入 SVG `stroke`。

---

#### BUG-P1-07 · `AdultForm.vue`「大人忌口」仅绑 `@blur` 真机直点保存丢值；「大人菜数」选项顺序错乱
- **影响端**：双端（`mp-weixin` 真机高频）
- **复现步骤**：
  1. 在建家页或「我的与家庭 → 大人晚餐偏好」查看「大人菜数」按钮组顺序；
  2. 在「大人忌口」输入新食材后不收起键盘，直接点「创建家庭 / 保存大人偏好」。
- **实际现象 vs 预期结果**：
  - **实际**：
    1. 「大人菜数」渲染顺序为 **`1 道`、`2 道`、`3 道`、`4 道`、`2–3 道`**（`2–3 道` 错排到 `4 道` 后）；
    2. 仅靠 `@blur` 更新模型，移动端点击按钮常先触发 `@tap` 后触发 `@blur`，导致新输入的忌口被丢弃。
  - **预期**：选项按 `1 道 / 2 道 / 2–3 道 / 3 道 / 4 道` 递增排列；忌口在提交前实时同步不丢值。
- **代码根因与实证**：
  - `frontend/src/domain.ts:60`：JS 对象遍历将数组索引键 `'1','2','3','4'` 强制排在非数字键 `'2_3'` 之前；
  - `frontend/src/components/AdultForm.vue:50-54`（产物 `AdultForm.wxml:1`）：仅绑 `bindblur`，无 `@input`。
- **修复建议**：`Choice.vue` 支持有序数组选项；`AdultForm.vue` 用本地草稿 `ref` 绑定 `@input` 实时同步。

---

#### BUG-P1-08 · 「我的与家庭 → 调整家庭成员」清空称呼点击「保存成员」静默无响应
- **影响端**：双端
- **复现步骤**：进入「我的与家庭」→ 点击任一已加入成员「调整」→ 清空「家庭称呼」→ 点击「保存成员」。
- **实际现象 vs 预期结果**：
  - **实际**：0 网络请求、0 Toast、弹窗不关，呈现死按钮。
  - **预期**：弹出中文提示「请填写家庭称呼」（与邀请页 `makeInvite:125` 保持一致）。
- **代码根因与实证**：`frontend/src/pages/family/index.vue:141-143` `if (!session.writable || !member.value || !relation.value.trim()) return;` 直接静默返回。
- **修复建议**：拆分判断，`!relation.value.trim()` 时执行 `return toast('请填写家庭称呼')`。

---

#### BUG-P1-09 · 清冰箱模式匹配到 0 套方案时界面一片空白无空态提示，点击「生成清冰箱菜谱」看似无响应
- **影响端**：双端
- **复现步骤**：在库存手动录入未出现在菜谱库的食材（如「奇亚籽」）→ 打开「清冰箱」仅勾选该食材 → 点击「生成清冰箱菜谱」。
- **实际现象 vs 预期结果**：
  - **实际**：后端返回 `200 {"code":"OK","data":[]}`，按钮恢复后下方一片空白，无任何提示文案或 Toast，用户以为按钮没触发。
  - **预期**：显示明确空态提示（如「暂未匹配到含所选食材且符合宝宝红线的菜谱，建议多选几种常见食材或补充自家菜谱」）。
- **代码根因与实证**：`frontend/src/components/FridgeClear.vue:33-44, 112` 未维护 `searched` 状态，也未渲染 `options.length === 0` 空态。
- **修复建议**：新增 `searched` 标志位，空结果时渲染友好空态提示卡片。

---

#### BUG-P1-10 · 多视口底部留白不足致末行按钮/周报卡被固定底栏或 Dock 轻度遮挡；`Sheet.vue` 缺少 `scroll-view` `border-box`
- **影响端**：双端（`mp-weixin` 影响更大）
- **复现步骤**：
  1. 在 `375x812`、`390x844`、`320x568` 视口打开「我的与家庭」滚至最底端；
  2. 在 `320x568` 打开「菜单」滚至最底端；
  3. 打开长表单弹窗（如「新增自家菜谱」）检查 `<scroll-view class="sheet">` 盒尺寸。
- **实际现象 vs 预期结果**：
  - **实际**：
    - `family` 页底端「周回顾」按钮在 375/390/320 视口下底边均超出固定 `.tabs` 顶边 `4–5px`；
    - `320x568` 菜单页底端「一周营养与最爱周报」卡片底边超出 `.dock` 顶边 `7px`；
    - `Sheet.vue` `<scroll-view class="sheet">` 在 375x812 下盒高 `665px` 超出 `max-height: 78vh` (`633px`)，因 `app.css:6` 遗漏 `scroll-view` 的 `box-sizing: border-box`（在 `mp-weixin` 下同时可能导致 `width: 100% + padding` 横向溢出与内部滚动异常）。
  - **预期**：全部页面滚动到底部后末行控件完整位于底栏/Dock 之上并保留呼吸留白；`scroll-view` 受 `border-box` 严格约束。
- **代码根因与实证**：`frontend/src/styles/layout.tokens.css:4-5`（`--tab-space: 148rpx`、 `--action-reserve: 280rpx` 偏小）；`frontend/src/styles/app.css:6` 遗漏 `scroll-view`。
- **修复建议**：调整 `--tab-space` 至 `max(168rpx, 88px)`、`--action-reserve` 至 `max(320rpx, 168px)`；在 `app.css:6` 补充 `scroll-view` `box-sizing: border-box`，并将 `Sheet.vue` 外壳容器与内部 `<scroll-view>` 拆层。

---

#### BUG-P1-11 · 引导建家页清空「你的家庭称呼」提交传空串，后端报原始英文 Zod 错误
- **影响端**：双端 + 后端
- **复现步骤**：首次进入 `/pages/onboarding/index`，清空默认的「你的家庭称呼」（`妈妈`），填写宝宝信息后点「创建家庭」。
- **实际现象 vs 预期结果**：
  - **实际**：前端发送 `creatorRelationLabel: ""`，后端返回 `400 VALIDATION_ERROR`，Toast 弹出英文原句 `Too small: expected string to have >=1 characters`。
  - **预期**：留空时按契约默认「妈妈」建家，或弹出中文校验提示。
- **代码根因与实证**：`frontend/src/pages/onboarding/index.vue:65` 未写 `|| undefined`；`backend/src/schemas/family.ts:21` `z.string().trim().min(1)` 缺少中文错误信息。
- **修复建议**：前端改为 `creatorRelationLabel: relation.value.trim() || undefined`；后端补齐 `.min(1, '请填写家庭称呼')`。

---

#### BUG-P1-12 · 引导页允许 0 月龄建家但排餐必报 422 且不关弹窗；「一键排餐」超 14 天/人数 0 校验时机滞后
- **影响端**：双端
- **复现步骤**：
  1. 引导建家页打开生日选择器直接点「完成」（默认今天 = 0 月龄）提交，随后在菜单页一键排餐；
  2. 在「一键排餐」选自定义跨度 20 天或大人人数填 `0`，点「开始生成」。
- **实际现象 vs 预期结果**：
  - **实际**：0 月龄建家成功但排餐返回 `422 NO_SAFE_RECIPES` 且确认弹层不关闭；自定义 20 天/人数 `0` 点击「开始生成」不拦错反而进入二次确认弹层，点「生成菜单」才报错，用户被困在确认页无法直接改参数。
  - **预期**：<6 月龄建家给出辅食月龄提示；「开始生成」应前置校验天数（1–14）和人数（1–8）通过后再进二次确认。
- **代码根因与实证**：`frontend/src/pages/menu/index.vue:206-244` 将天数与人数校验写在 `generate()` 而非 `checkGenerate()` 中。
- **修复建议**：将天数与人数校验前置到 `checkGenerate()`；对 `<6` 月龄在宝宝档案给出辅食起始月龄说明。

---

#### BUG-P1-13 · 大白话调餐（规则兜底）存在无变更伪 Diff，且高频口语「宝宝午餐换成牛肉」无法识别
- **影响端**：后端
- **复现步骤**：在晚餐已设为「大人不做主食」的日期，底部输入条输入 `晚饭大人不要主食，宝宝午餐换成牛肉` → 点击「预览」。
- **实际现象 vs 预期结果**：
  - **实际**：生成 1 条 `beforeSummary` 与 `afterSummary` 完全相同的无意义 Diff 且可点「确认应用」；后半句返回 `未能识别：「宝宝午餐换成牛肉」`。
  - **预期**：状态无实质变化时提示「当前已是不做主食」而非产出空转 Diff；支持「指定餐次 + 目标食材（未说原菜名）」的口语替换。
- **代码根因与实证**：
  - `backend/src/services/nlAdjustService.ts:177-198`：`STAPLE` 分支第 183 行无条件调用 `markTouched(d)`；
  - `backend/src/domain/nlParser.ts:71-79, 121-127`：`SCOPE_WORDS` 把 `宝宝`/`午餐` 全清洗成空串，致 `cleanFragment(rep[1]).length > 0` 失败。
- **修复建议**：`STAPLE` 无实际状态变化时仅写入 `notes` 不标变更；`nlParser.ts` 支持 `from` 为空但指定 `meal + to` 时默认替换该餐主蛋白菜。

---

### P2 · 中低优缺陷（体验细节 / 权限收敛 / 兼容性边界）

#### BUG-P2-01 · 菜单页底部「一周营养与最爱周报」卡片点击仅跳家庭页顶部，未直达周回顾
- **影响端**：双端（`192e9bc` 回归）
- **位置**：`frontend/src/pages/menu/index.vue:594`（`@tap="goTab('family')"`）
- **实际 vs 预期**：卡片写着「查看本周食材多样性、五大类均衡与光盘 TOP3 ›」，点击仅跳至家庭页顶部，需长滑到底部再点「周回顾」。建议在 store 传一次性意图标志（如 `pendingPanel = 'review'`），`family/index.vue` `onShow` 时自动打开周回顾。

#### BUG-P2-02 · 库存页筛选「用完了」时，折叠按钮「用完了（N）展开/收起」仍显示且点击无列表变化
- **影响端**：双端
- **位置**：`frontend/src/pages/inventory/index.vue:195-199`
- **实际 vs 预期**：`status === 'OUT'` 时列表已全量展示，折叠按钮仍可点击但仅切文案、列表无变化。建议 `status === 'OUT'` 时隐藏该按钮。

#### BUG-P2-03 · 菜谱库注册了 `onPullDownRefresh` 但 `pages.json` 未开启 `enablePullDownRefresh`
- **影响端**：`mp-weixin`
- **位置**：`frontend/src/pages/recipes/index.vue:105-108` vs `frontend/src/pages.json:21-26`（编译产物 `pages/recipes/index.json` 无 `enablePullDownRefresh: true`）
- **修复建议**：在 `pages.json` 的 `pages/recipes/index` `style` 中开启 `"enablePullDownRefresh": true`。

#### BUG-P2-04 · 冷冻半成品菜卡重复展示两个相邻「冷冻半成品」标签
- **影响端**：双端 + 后端
- **位置**：`backend/src/services/menuDto.ts:70` 与 `frontend/src/pages/menu/index.vue:549-550`
- **实际 vs 预期**：后端向 `inventoryTags` 写入 `'冷冻半成品'`，前端又按 `dish.isFrozenSemi` 单独渲染一遍，导致重复展示。建议后端去重或前端过滤 `t !== '冷冻半成品'`。

#### BUG-P2-05 · 家庭邀请卡片「有效至」直接显示 UTC 时间（比北京时间慢 8 小时）
- **影响端**：双端
- **位置**：`frontend/src/pages/family/index.vue:288`（`invite.expiresAt.slice(0, 16).replace('T', ' ')`）
- **修复建议**：用 `new Date(invite.expiresAt)` 格式化为本地时间。

#### BUG-P2-06 · `320px` 窄屏下周回顾双列最爱榜单「加入下周菜单」按钮挤压变形（高达 101px）
- **影响端**：双端
- **位置**：`frontend/src/pages/family/index.vue:433`（`.ranks` 写死双列 `repeat(2, minmax(0, 1fr))`）
- **修复建议**：在 `@media (max-width: 360px)` 切换为单列 `1fr` 并精简按钮样式。

#### BUG-P2-07 · 后端对只读成员（`READONLY`）未拦截库存 / 周回顾 / 提醒设置 3 个管理页读接口
- **影响端**：后端
- **位置**：`backend/src/routes/groceries.ts:61`、`backend/src/routes/misc.ts:44-52`（均配置 `{ auth: 'member' }`）
- **实际 vs 预期**：奶奶账号直调 `GET /api/v1/inventory`、`GET /api/v1/review/weekly`、`GET /api/v1/reminders/settings` 均返回 `200 OK` 吐出数据；PRD A.6 定义这 3 个模块仅对管理员开放。建议收敛为 `{ auth: 'admin' }`。

#### BUG-P2-08 · `upload-base64` 先落盘后校验 `contentType` 可产生孤儿文件；历史菜单规则解析未剥离「星期+餐次」冒号前缀
- **影响端**：后端
- **位置**：`backend/src/routes/misc.ts:99-101`（先 `saveImage` 后校验 `contentType`）；`backend/src/domain/historyParser.ts`（`周四宝宝午饭：秘制外婆红烧神秘肉` 未剥离前缀）
- **修复建议**：先校验扩展名/魔数与 `contentType` 一致再写磁盘；增强头衔前缀正则剥离。

#### BUG-P2-09 · 降级排餐提示在首页 5 张餐卡重复刷屏；缺少个人昵称编辑入口致所有成员均显示「家庭成员」
- **影响端**：双端
- **位置**：`frontend/src/pages/menu/index.vue:559`（每张餐卡循环内重复渲染降级横幅）；前端无 `PUT /auth/profile` 调用入口。
- **修复建议**：降级提示提升至日视图顶部汇总展示一次；在「我的与家庭」补充修改本人昵称入口，或默认昵称不重复拼显。

#### BUG-P2-10 · 库存手动批量重复录入同名食材时，留空备注会覆盖清空原有备注
- **影响端**：双端 + 后端
- **位置**：`frontend/src/pages/inventory/index.vue:103`（发送 `noteTag: note.value.trim()` 空串）与 `backend/src/services/inventoryService.ts:56`（`it.noteTag !== undefined` 即覆写）
- **修复建议**：前端改为 `noteTag: note.value.trim() || undefined`。

#### BUG-P2-11 · `mp-weixin` WXSS 与旧基础库运行时兼容边界隐患汇总
- **影响端**：`mp-weixin`
- **具体位置与问题**：
  1. `frontend/src/components/FoodImage.vue:23,26,27`、`StateBlock.vue:25`：依赖 `aspect-ratio` 无兜底高，iOS < 15 / 旧 X5 下 `.food` 高度塌缩并裁切详情页「换成自家照片」按钮（`DishDetail.vue:20`）；
  2. `frontend/src/styles/app.css:17,59,63,88,98,104,121,122`：在 `font:` 简写与 `min-height` 中大量使用 `max(...)`，旧 X5/Skyline 易令整条字体声明失效；
  3. `frontend/src/styles/app.css:120`：`button[disabled]` 属性选择器在部分旧基础库下失效（违背 `tokens.uni.css:8` 注释规范）；
  4. `frontend/src/domain.ts:55`：`Object.hasOwn(...)` 为 ES2022 API，iOS < 15.4 导入历史菜单预览直接抛 `TypeError`；
  5. `frontend/src/api/client.ts:80-84`：`cloudContainer` 构建若未同时配置 `VITE_API_BASE_URL`，相对图片路径 `/api/v1/assets/...` 在小程序 `<image>` 中被当成包内本地路径致全图裂开；
  6. `frontend/src/pages/menu/index.vue:39`：`const tomorrow = addDays(dateKey(), 1)` 在 setup 固化，跨零点切回小程序不刷新；
  7. `BabyForm.vue` / `AdultForm.vue` / `RecipeForm.vue` / `AddRecipe.vue` 等用 `<label>` 包裹 `<input>`/`<picker>`/`<textarea>`：微信原生 `<label>` 不向这类控件转发点击，点击文字标签无法聚焦或拉起选择器。

---

## 四、业务合理性与发布防呆风险提示

1. **19 月龄大宝宝高频被排 6 月龄无盐泥糊**：实测 14 天排餐（168 道宝宝菜）中出现 **34 次（约 20%）** 6–8 月龄泥糊类菜品（如 `香蕉泥`、`胡萝卜泥`、`鸡肉胡萝卜泥`、`南瓜土豆泥`），因菜谱仅有 `minAgeMonths` 而无 `maxAgeMonths` 或月龄权重衰减，家长体感不够贴合 1 岁半以上月龄。
2. **买菜手动添加非食材（如抽纸/纸巾）勾选同步会污染冰箱库存**：`POST /groceries/mark-purchased`（`backend/src/routes/groceries.ts:49-53`）将所有勾选手动项无差别写入 `family_inventory`，导致日用品出现在冰箱库存与清冰箱选料列表。
3. **「选用建议阶段」仅改本地表单未落库且无保存提示**：`frontend/src/pages/family/index.vue:238` 点击后只改内存态，不自动保存也不提示「请点下方保存宝宝档案」，极易误以为已生效。
4. **配偶（非创建者管理员）可见成员「角色切换」控件但提交必报 `403`**：`frontend/src/pages/family/index.vue:216-219` 应仅对创建者展示角色切换，避免无意义的报错挫败感。
5. **清冰箱选「单餐 + 晚餐」采纳时会静默清空当晚原有大人晚餐**：`backend/src/services/fridgeService.ts:43` 在 `SINGLE_MEAL` 下固定置空 `adultRecipes: []`，且二次确认弹窗未提示将覆盖已有晚餐大人菜。
6. **周回顾标题口径与统计口径轻度不一致**：标题写「宝宝本周吃了 X 种食材」，但 `backend/src/services/reviewService.ts:25-37` 实际按全家庭（含大人晚餐）已排餐次统计。
7. **无环境变量默认打包会直接启动报错**：直接运行 `npm run build:mp-weixin` 时 Vite 将空 `VITE_CLOUD_SERVICE` 折叠进 `dist/build/mp-weixin/api/client.js`，真机启动即报「未配置云托管服务名称」；构建体验版/正式版务必按 `deploy/README.md` 注入全部 `VITE_*`（含用于拼全相对图片 URL 的 `VITE_API_BASE_URL`）。
8. **自动化测试盲区警示**：前端单测与 H5 实测完全无法捕获 `uni-mp-compiler` 修饰符丢弃（BUG-P0-01）、Exparser Shadow DOM 样式隔离（BUG-P0-02 / P1-01 / P1-06）和微信 `__usePrivacyCheck__` 拦截（BUG-P0-03），后续合入前必须补齐「`dist/build/mp-weixin` 编译产物静态门禁 + 微信开发者工具/真机冒烟清单」。

---

## 五、推荐分批修复顺序

1. **第一批（立即解除全站真机阻断）**：BUG-P0-01（`Sheet.vue` 去 `.self` 改独立遮罩层或 `@tap.stop`）→ BUG-P0-02（`menu/index.vue` 长辈模式改本页 `:class`）→ BUG-P0-03（`PrivacyAuthModal.vue` 接入 `open-type="agreePrivacyAuthorization"` + `wx.chooseMedia`）→ BUG-P0-04（首页提醒续订横幅）。
2. **第二批（修复排餐核心红线与高频假死）**：BUG-P0-05（藏着吃单料过滤）→ BUG-P0-06（早餐换一换候选回退）→ BUG-P1-01（表单校验 Toast + 跨组件滚动）→ BUG-P1-02（只读查询脱离 `busy` 互斥锁）→ BUG-P1-03（云托管压缩兜底 + 超时与错误分流）→ BUG-P1-04 / P1-05 / P1-06 / P1-07 / P1-08 / P1-09 / P1-10。
3. **第三批（体验收口、安全收敛与旧机型兼容）**：BUG-P1-11 ~ P1-13 及全部 P2（P2-01 ~ P2-11）。
