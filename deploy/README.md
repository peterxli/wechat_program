# 宝宝每日食谱部署手册

## 1. 微信云托管

在小程序对应的云托管环境 `prod-d6gewrkh984537197` 创建或选择服务，例如 `baby-menu-api`。从仓库根目录指定 `backend/` 为构建上下文，使用 `backend/Dockerfile`。容器监听 `0.0.0.0:8080`，云托管服务端口填 `8080`。Docker 入口为 `tini -- /usr/local/bin/docker-entrypoint.sh`，脚本依次运行 `./node_modules/.bin/prisma migrate deploy`、幂等的 `node dist/prisma/seed.js` 和 `node dist/src/server.js`。

| 后端配置 | 云托管设置 |
| --- | --- |
| `NODE_ENV`、`HOST`、`PORT` | `production`、`0.0.0.0`、`8080`，镜像已有默认值。 |
| `DATABASE_URL` | MySQL 8.0 连接串，例如 `mysql://meal_app:<encoded-password>@<private-host>:3306/baby_menu`。创建目标库，确认云托管到 DB 的私网连通性、访问规则和账号权限，迁移账号需具备 DDL 权限。密码中的保留字符按 URL 编码。 |
| `AUTH_MODE` | `wechatCloudHeader`。业务流量走可信云托管网关，由网关注入 `X-WX-OPENID` 和可选的 `X-WX-UNIONID`。保护容器入口，禁止客户端绕过网关直接访问或在公网代理中透传这些头。 |
| `PREVIEW_TOKEN_SECRET` | 给所有实例配置同一个随机密钥，以便排餐预览和确认跨实例完成。源码使用该值或 `JWT_SECRET`，两者留空时每个进程生成自己的密钥。 |
| `STORAGE_MODE=local`、`UPLOAD_DIR`、`PUBLIC_ASSET_BASE_URL` | 给容器用户挂载可写持久卷，默认路径 `/app/uploads`。基础 URL 填小程序真机可访问的绝对 HTTPS 源站（无 `/api/v1`），例如 `https://assets.example.com`。须对外提供 `GET /api/v1/assets/…`，多实例需共享该卷。 |
| `STORAGE_MODE=cos` | 配置私有桶 `COS_BUCKET`（含 APPID 后缀）、`COS_REGION`、`COS_SECRET_ID` 和 `COS_SECRET_KEY`，授予对象读写权限。应用经 `/api/v1/assets/…` 代理图片，`PUBLIC_ASSET_BASE_URL` 填该代理的公网 HTTPS 源站。 |
| `WECHAT_APP_ID`、`WECHAT_APP_SECRET` | AppID 为 `wx7b5802c75d69d5df`。对应 AppSecret 通过运行时密钥配置注入，供微信服务端 API 调用。DB、JWT、AI 和 COS 凭据也通过服务端注入。 |
| `WECHAT_SEC_CHECK_ENABLED` | 体验版按发布配置决定是否开启，公开上线设为 `true`。开启后验证文本检查和异步媒体检测提交，媒体地址须可被微信公网访问。当前服务提交异步检测请求，调用异常会记告警并放行。 |
| `WECHAT_SUB_TEMPLATE_DAILY_SYNC`、`WECHAT_SUB_TEMPLATE_WEEKLY_PLAN` | 分别填晚间同步和周回顾模板 ID，从后端家庭配置返回给小程序。空值时降级。 |
| `REMINDER_SCHEDULER_ENABLED` | 默认开启。多实例部署时指定一个常驻实例运行调度器，其余设置为 `false`。验证实际订阅和发送。 |
| `AI_LLM_BASE_URL`、`AI_LLM_API_KEY`、`AI_LLM_MODEL` | 同组填齐才启用 OpenAI 兼容 LLM。留空或请求失败时排餐走确定性降级。 |
| `AI_VLM_BASE_URL`、`AI_VLM_API_KEY`、`AI_VLM_MODEL` | 同组填齐才启用兼容 VLM。留空或请求失败时识图走降级流程。配置 `AI_TIMEOUT_MS=12000` 控制两类请求超时。 |

首发先用单实例执行迁移与 seed，确认启动日志按顺序通过且能查询公共食材与菜谱。后续多实例发布可在同一镜像的单个准备实例执行这两步，普通实例设 `RUN_MIGRATIONS=false` 和 `RUN_SEED=false`。镜像自带 HTTP 健康检查（每 15 秒、启动宽限 40 秒）。上线前从缩容后的冷态测试真机首个请求，记录启动至可用的时间，按实测调整平台启动宽限或最小实例数。依赖定时提醒时保留常驻调度实例。

如需公开图片域名，使用只放行图片 GET 路由的入口，并在小程序真机检查预置图库与上传后的回显。异步媒体检测开启时也需验证微信能访问该 URL。

## 2. 微信开发者工具与体验版

交付规格中的 `VITE_CLOUD_ENV_ID` 和 `VITE_CLOUD_SERVICE_NAME` 对应源码实际读取的 `VITE_CLOUD_ENV` 和 `VITE_CLOUD_SERVICE`。构建时使用下面的实际变量名，服务名必须与云托管控制台一致。

```sh
cd frontend
npm ci
VITE_TRANSPORT_MODE=cloudContainer \
VITE_CLOUD_ENV=prod-d6gewrkh984537197 \
VITE_CLOUD_SERVICE=baby-menu-api \
VITE_API_BASE_URL=https://assets.example.com/api/v1 \
npm run build:mp-weixin
```

将示例资源域名替换为实际域名。`cloudContainer` 模式的业务请求由 `wx.cloud.callContainer` 发送，`VITE_API_BASE_URL` 在此用于补全相对图片地址。前端构建只注入公开配置。

在微信开发者工具导入 `frontend/dist/build/mp-weixin`，选择小程序 AppID `wx7b5802c75d69d5df`。在公众平台添加体验成员，经过发布授权后，在开发者工具上传构建并将对应版本设为体验版，发体验二维码。保留合法域名校验，在小程序后台按实际使用配置资源域名。

在公众平台填写与实际使用一致的《小程序用户隐私保护指引》，覆盖拍照与相册选图等用途。真机分别验证拒绝和同意隐私授权时的行为、菜谱图片回显、云托管用户身份及管理员和只读成员流程；如果已配置订阅模板，再验证用户触发时的授权与发送。

## 3. 迁移到自建服务器

1. **备份并还原数据。** 给现有 MySQL 做一致性备份，安排写入暂停，记录镜像版本、迁移状态和切换时间。用 MySQL 8 的 `mysqldump --single-transaction --set-gtid-purged=OFF --no-tablespaces` 导出应用库（含 `_prisma_migrations`），通过 `mysql` 导入空目标库。使用受保护的客户端配置或交互提示提供凭据。保留原存储可访问性，或备份并恢复本地 uploads 卷／复制 COS 对象并保留 key。已保存的绝对图片 URL 需要保留旧域名及兼容路由。验证源和目标的关键表行数及抽样图片。
2. **启动同一后端镜像。** MySQL 8 仅对受信应用网络开放。注入新 `DATABASE_URL`，运行迁移及 seed，切换 `AUTH_MODE=jwt`。所有实例配置同一个至少 32 字符的 `JWT_SECRET` 和一致的预览密钥，继续使用同一小程序 AppID/AppSecret。后端端口仅对反代开放，例如将容器 `8080` 映射到宿主机 `127.0.0.1:8080`。在 Nginx 配置有效 HTTPS 证书及完整证书链，原样转发路径。

   ```nginx
   # 放在已配置证书、监听 443 的 server 块内
   location /api/v1/ {
       client_max_body_size 16m;
       proxy_pass http://127.0.0.1:8080;
       proxy_set_header Host $host;
       proxy_set_header X-Forwarded-Proto $scheme;
       proxy_set_header X-WX-OPENID "";
       proxy_set_header X-WX-UNIONID "";
   }
   ```

3. **配置合法域名并重新构建。** 将 `https://api.example.com` 替换为已配置证书的实际域名，在微信公众平台加入 request 合法域名，使用独立资源域名时同步核对下载域名配置。用 `VITE_TRANSPORT_MODE=httpsRequest VITE_API_BASE_URL=https://api.example.com/api/v1 npm run build:mp-weixin` 构建并导入体验版。HTTPS 适配器通过 `wx.login` 获取 code，后端在 `POST /api/v1/auth/wx-login` 换取身份并返回 Bearer JWT。
4. **验收后切流。** 对 HTTPS 入口执行下面的探活，从真机确认原家庭可访问，并验证排餐、图片上传和读取、提醒及只读限制。切换期间只开放一侧写入。回滚时暂停写入并恢复原入口、云托管传输的构建及镜像。如果新端已有写入，先保存新端 DB 与图片快照，核对并回灌新增数据，再恢复写入。若迁移与旧镜像不兼容，在独立库验证迁移前的备份，按需要回放数据后再切回。

## 4. 探活与排障

从具备 `curl`、`jq` 和标准 shell 工具的终端执行。探活地址只填协议、域名和可选端口，脚本自动添加 `/api/v1`。默认地址是 `http://127.0.0.1:3000`。

```sh
API_BASE_URL=http://127.0.0.1:8080 ./deploy/healthcheck.sh
API_BASE_URL=https://api.example.com ./deploy/healthcheck.sh
```

云托管模式从可访问服务的运维网络执行，或使用经授权、能匿名透传这两条探活路由的 HTTPS 入口。脚本检查 `GET /api/v1/health` 返回 HTTP 200、`code=OK`、`data.status=UP` 和实际执行 `SELECT 1` 后的 `data.database=UP`，并检查无身份的 `GET /api/v1/families/current` 返回 HTTP 401 和 `UNAUTHORIZED`。交付任务中提到的 `/api/v1/families/me` 在此基线返回 404，探活使用 OpenAPI 与源码登记的家庭查询路径。两条响应都必须是 JSON，且响应头 `X-Request-Id` 与响应体一致。每个请求的连接超时为 3 秒，总超时为 8 秒。异常以非零状态退出。

HTTP 503 时检查容器到 MySQL 的连接及数据库权限。容器未启动时检查入口的迁移、seed 与应用日志。若匿名探活被网关拦截，使用可直达应用的运维路径复查响应。冷启动超时后，结合平台实例事件和入口日志检查启动耗时。
