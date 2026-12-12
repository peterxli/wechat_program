import cors from '@fastify/cors';
import multipart from '@fastify/multipart';
import Fastify, { type FastifyInstance } from 'fastify';
import { ZodError } from 'zod';
import { createAiProviders } from './adapters/ai';
import { createAuthAdapter } from './adapters/auth';
import { createStorageAdapter } from './adapters/storage';
import { HttpWechatApi } from './adapters/wechat/api';
import { WechatSecCheckService } from './adapters/wechat/secCheck';
import { resolveFamily, resolveUser } from './auth';
import { assertConfigSafe, type AppConfig } from './config';
import type { AppDeps } from './context';
import { createPrisma } from './db';
import { IngredientDictionary } from './domain/ingredients';
import { AppError, E } from './errors';
import {
  envelopeError,
  envelopeOk,
  fieldErrorsFromZod,
  todayOf,
  type AuthLevel,
  type HandlerCtx,
  type RouteOptions,
} from './http';
import './lib/bigint';
import { registerRoutes } from './routes';

export type Method = 'get' | 'post' | 'put' | 'patch' | 'delete';

export type RouteRegistrar = <A extends AuthLevel>(
  method: Method,
  path: string,
  opts: RouteOptions<A>,
  handler: (c: HandlerCtx<A>) => Promise<unknown>,
) => void;

export interface BuildAppOptions {
  config: AppConfig;
  overrides?: Partial<AppDeps>;
  logger?: boolean;
}

export interface BuiltApp {
  app: FastifyInstance;
  deps: AppDeps;
  /** 契约中已注册的 method+path（含 /api/v1 前缀，参数 {name} 形式），用于契约一致性测试 */
  routes: Array<{ method: string; path: string }>;
}

export async function buildApp(opts: BuildAppOptions): Promise<BuiltApp> {
  const config = assertConfigSafe(opts.config);
  const loggerOn = opts.logger ?? config.NODE_ENV !== 'test';

  const app = Fastify({
    logger: loggerOn
      ? {
          level: config.LOG_LEVEL,
          redact: {
            paths: ['req.headers.authorization', 'req.headers["x-wx-openid"]', 'req.headers["x-wx-unionid"]', 'req.headers["x-dev-openid"]'],
            remove: true,
          },
        }
      : false,
    genReqId: (req) => {
      const h = req.headers['x-request-id'];
      const v = Array.isArray(h) ? h[0] : h;
      return v && /^[\w.-]{1,64}$/.test(v) ? v : crypto.randomUUID();
    },
    bodyLimit: 2 * 1024 * 1024,
    trustProxy: true,
  });

  const log = {
    info: (o: unknown, m?: string) => app.log.info(o as object, m),
    warn: (o: unknown, m?: string) => app.log.warn(o as object, m),
    error: (o: unknown, m?: string) => app.log.error(o as object, m),
  };

  const db = opts.overrides?.db ?? createPrisma(config.DATABASE_URL);
  const wechat = opts.overrides?.wechat ?? new HttpWechatApi(config.WECHAT_APP_ID, config.WECHAT_APP_SECRET);
  const clock = opts.overrides?.clock ?? (() => new Date());
  const dict = opts.overrides?.dict ?? (await IngredientDictionary.fromDb(db));
  const deps: AppDeps = {
    config,
    db,
    dict,
    auth: opts.overrides?.auth ?? createAuthAdapter(config, wechat, clock),
    storage: opts.overrides?.storage ?? createStorageAdapter(config),
    ai: opts.overrides?.ai ?? createAiProviders(config, log),
    wechat,
    secCheck: opts.overrides?.secCheck ?? new WechatSecCheckService(config, wechat, log),
    clock,
    log,
  };

  // 允许空 JSON 请求体（如无参 POST/DELETE）
  app.addContentTypeParser('application/json', { parseAs: 'string' }, (_req, body, done) => {
    const text = typeof body === 'string' ? body : body.toString('utf8');
    if (!text.trim()) return done(null, {});
    try {
      done(null, JSON.parse(text));
    } catch {
      const err = new Error('请求体不是合法 JSON') as Error & { statusCode: number };
      err.statusCode = 400;
      done(err, undefined);
    }
  });

  await app.register(cors, {
    origin: config.CORS_ORIGINS === '*' ? true : config.CORS_ORIGINS.split(',').map((s) => s.trim()).filter(Boolean),
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Authorization', 'Content-Type', 'X-Request-Id', 'X-Family-Id', 'X-Dev-OpenId', 'X-Dev-Nickname'],
    exposedHeaders: ['X-Request-Id'],
  });
  await app.register(multipart, { limits: { fileSize: 10 * 1024 * 1024, files: 1, fields: 10 } });

  app.addHook('onRequest', async (req, reply) => {
    reply.header('x-request-id', String(req.id));
  });

  app.setErrorHandler((err, req, reply) => {
    if (err instanceof AppError) {
      return reply.code(err.status).send(envelopeError(req, err));
    }
    if (err instanceof ZodError) {
      const fe = fieldErrorsFromZod(err);
      return reply.code(400).send(envelopeError(req, E.validation(fe[0]?.message ?? '请求参数不合法', fe)));
    }
    const e = err as { statusCode?: number; code?: string; message?: string };
    if (e.code === 'FST_REQ_FILE_TOO_LARGE' || e.code === 'FST_FILES_LIMIT') {
      return reply.code(413).send(envelopeError(req, E.bad('FILE_TOO_LARGE', '单张图片不能超过 10MB', 413)));
    }
    if (e.statusCode && e.statusCode >= 400 && e.statusCode < 500) {
      return reply.code(e.statusCode).send(envelopeError(req, E.bad('VALIDATION_ERROR', '请求格式不合法', e.statusCode)));
    }
    req.log.error({ err: { message: e.message, code: e.code } }, 'unhandled error');
    return reply.code(500).send(envelopeError(req, E.bad('INTERNAL_ERROR', '服务暂时不可用，请稍后重试', 500)));
  });

  app.setNotFoundHandler((req, reply) =>
    reply.code(404).send(envelopeError(req, E.notFound('接口不存在'))),
  );

  const routes: BuiltApp['routes'] = [];
  const register: RouteRegistrar = (method, path, ropts, handler) => {
    const full = `/api/v1${path}`;
    routes.push({ method: method.toUpperCase(), path: full });
    // Fastify 使用 :param，契约使用 {param}；这里统一写成 :param 并在 routes 中还原
    const fastifyPath = full.replace(/\{(\w+)\}/g, ':$1');
    const routeHandler = async (req: import('fastify').FastifyRequest, reply: import('fastify').FastifyReply) => {
      const user = ropts.auth === 'public' ? undefined : await resolveUser(deps, req);
      let family: unknown;
      if (ropts.auth === 'member' || ropts.auth === 'admin') {
        family = await resolveFamily(deps, user!, req);
        if (ropts.auth === 'admin' && (family as { role: string }).role !== 'ADMIN') throw E.forbiddenRole();
      }
      const now = deps.clock();
      const ctx = { req, reply, deps, user, family, today: todayOf(deps), now } as unknown as HandlerCtx<typeof ropts.auth>;
      const data = await handler(ctx as never);
      if (ropts.raw) return reply;
      const status = ropts.status ?? 200;
      return reply.code(status).send(envelopeOk(req, data === undefined ? null : data));
    };
    for (const url of [fastifyPath, ...(ropts.alias ?? []).map((a) => `/api/v1${a}`)]) {
      app.route({ method: method.toUpperCase() as 'GET', url, handler: routeHandler, ...(ropts.bodyLimit ? { bodyLimit: ropts.bodyLimit } : {}) });
    }
  };

  registerRoutes(app, register, deps);

  app.addHook('onClose', async () => {
    if (!opts.overrides?.db) await db.$disconnect();
  });

  return { app, deps, routes };
}
