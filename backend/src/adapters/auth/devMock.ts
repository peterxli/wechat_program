import type { FastifyRequest } from 'fastify';
import type { AuthAdapter, AuthIdentity } from './types';
import { headerOf } from './wechatCloudHeader';

/** 仅限本地联调与自动化测试：X-Dev-OpenId 模拟夫妻/奶奶/阿姨多账号。生产环境由配置层与工厂双重禁用。 */
export class DevMockAuthAdapter implements AuthAdapter {
  readonly mode = 'devMock' as const;

  async authenticate(req: FastifyRequest): Promise<AuthIdentity | null> {
    const openid = headerOf(req, 'x-dev-openid');
    if (!openid || !/^[\w-]{1,64}$/.test(openid)) return null;
    const nick = headerOf(req, 'x-dev-nickname');
    let nickname: string | undefined;
    if (nick) {
      try {
        nickname = decodeURIComponent(nick).slice(0, 64);
      } catch {
        nickname = undefined;
      }
    }
    return { openid, nickname };
  }
}
