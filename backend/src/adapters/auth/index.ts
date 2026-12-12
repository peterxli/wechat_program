import type { AppConfig } from '../../config';
import type { WechatApi } from '../wechat/api';
import { DevMockAuthAdapter } from './devMock';
import { JwtAuthAdapter } from './jwt';
import type { AuthAdapter } from './types';
import { WechatCloudHeaderAuthAdapter } from './wechatCloudHeader';

export type { AuthAdapter, AuthIdentity, AuthMode, LoginResult } from './types';

export function createAuthAdapter(cfg: AppConfig, wechat: WechatApi, now?: () => Date): AuthAdapter {
  switch (cfg.AUTH_MODE) {
    case 'wechatCloudHeader':
      return new WechatCloudHeaderAuthAdapter();
    case 'jwt':
      return new JwtAuthAdapter(cfg.JWT_SECRET, cfg.JWT_EXPIRES_IN_SECONDS, wechat, now);
    case 'devMock':
      // 纵深防御：即使绕过 loadConfig，工厂层也拒绝在生产环境创建 devMock
      if (cfg.NODE_ENV === 'production') throw new Error('安全拒绝启动：NODE_ENV=production 时禁止 AUTH_MODE=devMock');
      return new DevMockAuthAdapter();
  }
}
