import { z } from 'zod';

const bool = z
  .union([z.boolean(), z.string()])
  .optional()
  .transform((v) => (typeof v === 'boolean' ? v : ['1', 'true', 'yes', 'on'].includes((v ?? '').toLowerCase())));

const str = (def = '') => z.string().optional().transform((v) => (v ?? def).trim());

const EnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(8080),
  HOST: str('0.0.0.0'),
  LOG_LEVEL: str('info'),
  APP_TIMEZONE: str('Asia/Shanghai'),
  CORS_ORIGINS: str('*'),

  AUTH_MODE: z.enum(['wechatCloudHeader', 'jwt', 'devMock']).default('wechatCloudHeader'),
  JWT_SECRET: str(),
  JWT_EXPIRES_IN_SECONDS: z.coerce.number().int().min(60).default(7 * 24 * 3600),
  PREVIEW_TOKEN_SECRET: str(),
  WECHAT_APP_ID: str(),
  WECHAT_APP_SECRET: str(),

  DATABASE_URL: str(),

  STORAGE_MODE: z.enum(['local', 'cos']).default('local'),
  UPLOAD_DIR: str('/app/uploads'),
  PUBLIC_ASSET_BASE_URL: str(),
  COS_BUCKET: str(),
  COS_REGION: str(),
  COS_SECRET_ID: str(),
  COS_SECRET_KEY: str(),

  WECHAT_SEC_CHECK_ENABLED: bool,
  WECHAT_SUB_TEMPLATE_DAILY_SYNC: str(),
  WECHAT_SUB_TEMPLATE_WEEKLY_PLAN: str(),
  REMINDER_SCHEDULER_ENABLED: z
    .union([z.boolean(), z.string()])
    .optional()
    .transform((v) => (v === undefined ? true : typeof v === 'boolean' ? v : ['1', 'true', 'yes', 'on'].includes(v.toLowerCase()))),

  AI_LLM_BASE_URL: str(),
  AI_LLM_API_KEY: str(),
  AI_LLM_MODEL: str(),
  AI_VLM_BASE_URL: str(),
  AI_VLM_API_KEY: str(),
  AI_VLM_MODEL: str(),
  AI_TIMEOUT_MS: z.coerce.number().int().min(100).max(60000).default(12000),
});

export type AppConfig = z.infer<typeof EnvSchema>;

/** 解析并校验环境变量；生产环境 + devMock 必须硬报错（D3 安全红线）。 */
export function loadConfig(env: Record<string, string | undefined> = process.env): AppConfig {
  const parsed = EnvSchema.safeParse(env);
  if (!parsed.success) {
    const msg = parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');
    throw new Error(`环境变量校验失败：${msg}`);
  }
  return assertConfigSafe(parsed.data);
}

export function assertConfigSafe(cfg: AppConfig): AppConfig {
  if (cfg.NODE_ENV === 'production' && cfg.AUTH_MODE === 'devMock') {
    throw new Error('安全拒绝启动：NODE_ENV=production 时禁止 AUTH_MODE=devMock');
  }
  if (cfg.AUTH_MODE === 'jwt' && cfg.JWT_SECRET.length < 32) {
    throw new Error('AUTH_MODE=jwt 需要至少 32 字符的 JWT_SECRET');
  }
  if (cfg.STORAGE_MODE === 'cos' && !(cfg.COS_BUCKET && cfg.COS_REGION && cfg.COS_SECRET_ID && cfg.COS_SECRET_KEY)) {
    throw new Error('STORAGE_MODE=cos 需要配置 COS_BUCKET / COS_REGION / COS_SECRET_ID / COS_SECRET_KEY');
  }
  return cfg;
}

export const isLlmConfigured = (c: AppConfig) => !!(c.AI_LLM_BASE_URL && c.AI_LLM_API_KEY && c.AI_LLM_MODEL);
export const isVlmConfigured = (c: AppConfig) => !!(c.AI_VLM_BASE_URL && c.AI_VLM_API_KEY && c.AI_VLM_MODEL);
