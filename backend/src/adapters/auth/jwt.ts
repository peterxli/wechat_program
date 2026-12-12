import type { FastifyRequest } from 'fastify';
import { E } from '../../errors';
import { signJwt, verifyJwt } from '../../lib/jwt';
import { WechatApiError, type WechatApi } from '../wechat/api';
import type { AuthAdapter, AuthIdentity, LoginResult } from './types';
import { headerOf } from './wechatCloudHeader';

/** 自建服务器：POST /auth/wx-login 以 code 调 jscode2session 换 OpenID，签发 HS256 JWT；业务请求校验 Bearer。 */
export class JwtAuthAdapter implements AuthAdapter {
  readonly mode = 'jwt' as const;

  constructor(
    private readonly secret: string,
    private readonly ttlSeconds: number,
    private readonly wechat: WechatApi,
    private readonly now: () => Date = () => new Date(),
  ) {
    if (secret.length < 32) throw new Error('JWT_SECRET 至少 32 字符');
  }

  async authenticate(req: FastifyRequest): Promise<AuthIdentity | null> {
    const auth = headerOf(req, 'authorization');
    const m = auth?.match(/^Bearer\s+(\S+)$/i);
    if (!m) return null;
    const payload = verifyJwt(m[1]!, this.secret, this.now().getTime());
    if (!payload) return null;
    return { openid: payload.sub, unionid: typeof payload.unionid === 'string' ? payload.unionid : undefined };
  }

  async login(input: { code: string }): Promise<LoginResult> {
    let r: { openid: string; unionid?: string };
    try {
      r = await this.wechat.jscode2session(input.code);
    } catch (e) {
      if (e instanceof WechatApiError) throw E.unauthorized(`微信登录失败：${e.message}`);
      throw E.unauthorized('微信登录失败');
    }
    const { token, expiresAt } = signJwt({ sub: r.openid, ...(r.unionid ? { unionid: r.unionid } : {}) }, this.secret, this.ttlSeconds, this.now().getTime());
    return { token, expiresAt, identity: { openid: r.openid, unionid: r.unionid } };
  }
}
