import { isLlmConfigured, isVlmConfigured } from '../config';
import type { RouteRegistrar } from '../app';
import type { AppDeps } from '../context';

export const APP_VERSION = '1.0.0';

export function registerHealth(reg: RouteRegistrar, deps: AppDeps) {
  reg('get', '/health', { auth: 'public', raw: true }, async (c) => {
    let database = 'UP';
    try {
      await deps.db.$queryRaw`SELECT 1`;
    } catch {
      database = 'DOWN';
    }
    const data = {
      status: database === 'UP' ? 'UP' : 'DEGRADED',
      version: APP_VERSION,
      database,
      authMode: deps.config.AUTH_MODE,
      storageMode: deps.config.STORAGE_MODE,
      aiLlmConfigured: isLlmConfigured(deps.config),
      aiVlmConfigured: isVlmConfigured(deps.config),
      secCheckEnabled: deps.config.WECHAT_SEC_CHECK_ENABLED,
    };
    c.reply.code(database === 'UP' ? 200 : 503).send({ code: database === 'UP' ? 'OK' : 'SERVICE_UNAVAILABLE', message: database === 'UP' ? 'success' : '数据库不可用', data, requestId: String(c.req.id) });
  });
}
