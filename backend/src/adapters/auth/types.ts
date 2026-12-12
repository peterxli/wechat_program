import type { FastifyRequest } from 'fastify';

export type AuthMode = 'wechatCloudHeader' | 'jwt' | 'devMock';

export interface AuthIdentity {
  openid: string;
  unionid?: string;
  /** 仅 devMock 可提供，用于测试多账号昵称 */
  nickname?: string;
}

export interface LoginResult {
  token: string;
  expiresAt: Date;
  identity: AuthIdentity;
}

/**
 * D3：业务层只依赖 AuthAdapter，不感知云托管/自建差异。
 * 切换方式：环境变量 AUTH_MODE，零业务代码改动。
 */
export interface AuthAdapter {
  readonly mode: AuthMode;
  /** 从请求中解析可信身份；无法识别返回 null（由上层统一返回 401）。 */
  authenticate(req: FastifyRequest): Promise<AuthIdentity | null>;
  /** 仅 jwt 模式：以微信 code 换取 token。 */
  login?(input: { code: string }): Promise<LoginResult>;
}
