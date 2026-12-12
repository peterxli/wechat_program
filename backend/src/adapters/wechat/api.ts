// 微信开放平台服务端 API 封装（jscode2session / access_token / 内容安全 / 订阅消息）。
// 注意：任何日志与错误信息均不得包含 appsecret / access_token。
export interface WechatApi {
  jscode2session(code: string): Promise<{ openid: string; unionid?: string }>;
  msgSecCheck(openid: string, content: string, scene?: number): Promise<{ risky: boolean }>;
  mediaCheckAsync(openid: string, mediaUrl: string, mediaType: 1 | 2): Promise<void>;
  sendSubscribeMessage(input: {
    openid: string;
    templateId: string;
    page: string;
    data: Record<string, { value: string }>;
  }): Promise<{ ok: boolean; errcode?: number }>;
}

export class WechatApiError extends Error {
  constructor(
    message: string,
    public readonly errcode?: number,
  ) {
    super(message);
    this.name = 'WechatApiError';
  }
}

type FetchLike = (input: string, init?: { method?: string; headers?: Record<string, string>; body?: string; signal?: AbortSignal }) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;

export class HttpWechatApi implements WechatApi {
  private token: { value: string; expiresAt: number } | null = null;

  constructor(
    private readonly appId: string,
    private readonly appSecret: string,
    private readonly fetchImpl: FetchLike = fetch as unknown as FetchLike,
    private readonly base = 'https://api.weixin.qq.com',
    private readonly timeoutMs = 8000,
  ) {}

  private async call(path: string, init?: { method?: string; body?: unknown }): Promise<Record<string, unknown>> {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), this.timeoutMs);
    try {
      const res = await this.fetchImpl(`${this.base}${path}`, {
        method: init?.method ?? 'GET',
        headers: init?.body ? { 'content-type': 'application/json' } : undefined,
        body: init?.body ? JSON.stringify(init.body) : undefined,
        signal: ctrl.signal,
      });
      if (!res.ok) throw new WechatApiError(`微信接口 HTTP ${res.status}`);
      return (await res.json()) as Record<string, unknown>;
    } catch (e) {
      if (e instanceof WechatApiError) throw e;
      // 不透传原始错误（其 message 可能含带 secret 的 URL）
      throw new WechatApiError('微信接口网络异常');
    } finally {
      clearTimeout(timer);
    }
  }

  async jscode2session(code: string) {
    if (!this.appId || !this.appSecret) throw new WechatApiError('WECHAT_APP_ID / WECHAT_APP_SECRET 未配置');
    const q = new URLSearchParams({ appid: this.appId, secret: this.appSecret, js_code: code, grant_type: 'authorization_code' });
    const r = await this.call(`/sns/jscode2session?${q.toString()}`);
    if (r.errcode && Number(r.errcode) !== 0) throw new WechatApiError('微信登录凭证无效', Number(r.errcode));
    if (typeof r.openid !== 'string' || !r.openid) throw new WechatApiError('微信未返回 openid');
    return { openid: r.openid, unionid: typeof r.unionid === 'string' ? r.unionid : undefined };
  }

  private async accessToken(): Promise<string> {
    if (this.token && this.token.expiresAt > Date.now() + 60_000) return this.token.value;
    if (!this.appId || !this.appSecret) throw new WechatApiError('WECHAT_APP_ID / WECHAT_APP_SECRET 未配置');
    const q = new URLSearchParams({ grant_type: 'client_credential', appid: this.appId, secret: this.appSecret });
    const r = await this.call(`/cgi-bin/token?${q.toString()}`);
    if (typeof r.access_token !== 'string') throw new WechatApiError('获取 access_token 失败', Number(r.errcode ?? -1));
    this.token = { value: r.access_token, expiresAt: Date.now() + Number(r.expires_in ?? 7200) * 1000 };
    return this.token.value;
  }

  async msgSecCheck(openid: string, content: string, scene = 2) {
    const t = await this.accessToken();
    const r = await this.call(`/wxa/msg_sec_check?access_token=${encodeURIComponent(t)}`, {
      method: 'POST',
      body: { version: 2, openid, scene, content },
    });
    if (r.errcode && Number(r.errcode) !== 0) throw new WechatApiError('内容安全接口返回错误', Number(r.errcode));
    const result = r.result as { suggest?: string } | undefined;
    return { risky: result?.suggest === 'risky' };
  }

  async mediaCheckAsync(openid: string, mediaUrl: string, mediaType: 1 | 2) {
    const t = await this.accessToken();
    const r = await this.call(`/wxa/media_check_async?access_token=${encodeURIComponent(t)}`, {
      method: 'POST',
      body: { media_url: mediaUrl, media_type: mediaType, version: 2, openid, scene: 2 },
    });
    if (r.errcode && Number(r.errcode) !== 0) throw new WechatApiError('媒体内容安全接口返回错误', Number(r.errcode));
  }

  async sendSubscribeMessage(input: { openid: string; templateId: string; page: string; data: Record<string, { value: string }> }) {
    const t = await this.accessToken();
    const r = await this.call(`/cgi-bin/message/subscribe/send?access_token=${encodeURIComponent(t)}`, {
      method: 'POST',
      body: { touser: input.openid, template_id: input.templateId, page: input.page, data: input.data },
    });
    const errcode = Number(r.errcode ?? 0);
    return { ok: errcode === 0, errcode };
  }
}
