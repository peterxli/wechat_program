import type { FastifyRequest } from 'fastify';
import type { AuthAdapter, AuthIdentity } from './types';

/**
 * 微信云托管：网关在容器内网透传可信头 x-wx-openid（可选 x-wx-unionid）。
 * 安全前提：服务仅暴露在云托管网关之后（容器不直接公网暴露）。
 */
export class WechatCloudHeaderAuthAdapter implements AuthAdapter {
  readonly mode = 'wechatCloudHeader' as const;

  async authenticate(req: FastifyRequest): Promise<AuthIdentity | null> {
    const openid = headerOf(req, 'x-wx-openid');
    if (!openid || !/^[\w-]{6,64}$/.test(openid)) return null;
    const unionid = headerOf(req, 'x-wx-unionid');
    return { openid, unionid: unionid && /^[\w-]{6,64}$/.test(unionid) ? unionid : undefined };
  }
}

export function headerOf(req: FastifyRequest, name: string): string | undefined {
  const v = req.headers[name];
  const s = Array.isArray(v) ? v[0] : v;
  return s?.trim() || undefined;
}
