import type { AppConfig } from '../../config';
import { E } from '../../errors';
import type { WechatApi } from './api';

export interface Logger {
  warn(obj: unknown, msg?: string): void;
}

/**
 * 微信内容安全服务（msgSecCheck / mediaCheckAsync）。
 * 由 WECHAT_SEC_CHECK_ENABLED 控制；未开启时一律放行。
 * 网络/配置异常时「放行并告警」（体验版不因第三方抖动阻塞主流程）；明确命中 risky 时拒绝。
 */
export class WechatSecCheckService {
  constructor(
    private readonly cfg: Pick<AppConfig, 'WECHAT_SEC_CHECK_ENABLED' | 'PUBLIC_ASSET_BASE_URL'>,
    private readonly api: WechatApi,
    private readonly log: Logger = { warn() {} },
  ) {}

  get enabled(): boolean {
    return this.cfg.WECHAT_SEC_CHECK_ENABLED;
  }

  async checkText(openid: string, ...texts: Array<string | undefined | null>): Promise<void> {
    if (!this.enabled) return;
    const content = texts.filter((t): t is string => !!t && t.trim().length > 0).join('\n');
    if (!content) return;
    try {
      const r = await this.api.msgSecCheck(openid, content.slice(0, 2500));
      if (r.risky) throw E.bad('CONTENT_RISKY', '内容含有违规信息，请修改后重试', 422);
    } catch (e) {
      if (e && typeof e === 'object' && 'code' in e && (e as { code: string }).code === 'CONTENT_RISKY') throw e;
      this.log.warn({ err: (e as Error).message }, 'msgSecCheck 调用失败，已放行');
    }
  }

  /** 异步媒体检测（需公网可访问 URL；结果由微信回调，本服务仅提交） */
  async submitMedia(openid: string, assetKey: string): Promise<void> {
    if (!this.enabled) return;
    const base = this.cfg.PUBLIC_ASSET_BASE_URL.replace(/\/$/, '');
    if (!base) {
      this.log.warn({}, 'PUBLIC_ASSET_BASE_URL 未配置，跳过 mediaCheckAsync');
      return;
    }
    try {
      await this.api.mediaCheckAsync(openid, `${base}/api/v1/assets/${assetKey}`, 2);
    } catch (e) {
      this.log.warn({ err: (e as Error).message }, 'mediaCheckAsync 提交失败，已放行');
    }
  }
}
