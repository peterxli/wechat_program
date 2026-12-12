import { randomUUID } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z, ZodError, type ZodType } from 'zod';
import { AppError, E, type FieldErrorItem } from './errors';
import type { AppDeps, FamilyCtx, UserCtx } from './context';
import { todayIn } from './lib/date';

export function fieldErrorsFromZod(err: ZodError): FieldErrorItem[] {
  return err.issues.map((i) => ({ field: i.path.map(String).join('.') || '_', message: i.message }));
}

/** 统一 Zod 入参校验：失败抛 400 VALIDATION_ERROR + fieldErrors（对齐 PRD A.4 中文提示）。 */
export function parseWith<T>(schema: ZodType<T>, data: unknown): T {
  const r = schema.safeParse(data ?? {});
  if (!r.success) {
    const fe = fieldErrorsFromZod(r.error);
    throw E.validation(fe[0]?.message ?? '请求参数不合法', fe);
  }
  return r.data;
}

export function parseId(raw: unknown, label = 'id'): bigint {
  const s = String(raw ?? '');
  if (!/^\d{1,15}$/.test(s) || s === '0') throw E.validation(`${label} 不合法`, [{ field: label, message: `${label} 不合法` }]);
  return BigInt(s);
}

export const dateStrSchema = (msg = '日期格式应为 YYYY-MM-DD') =>
  z.string({ error: msg }).refine((s) => /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`)) && new Date(`${s}T00:00:00Z`).toISOString().slice(0, 10) === s, { error: msg });

export interface Envelope<T = unknown> {
  code: string;
  message: string;
  data?: T;
  fieldErrors?: FieldErrorItem[];
  requestId: string;
  [k: string]: unknown;
}

export function requestIdOf(req: FastifyRequest): string {
  return String(req.id);
}

export function newRequestId(): string {
  return randomUUID();
}

export type AuthLevel = 'public' | 'user' | 'member' | 'admin';

export interface HandlerCtx<A extends AuthLevel> {
  req: FastifyRequest;
  reply: FastifyReply;
  deps: AppDeps;
  user: A extends 'public' ? UserCtx | undefined : UserCtx;
  family: A extends 'member' | 'admin' ? FamilyCtx : never;
  today: string;
  now: Date;
}

export interface RouteOptions<A extends AuthLevel> {
  auth: A;
  status?: number;
  /** 返回 true 表示 handler 已自行发送响应（如二进制资源） */
  raw?: boolean;
  /** 额外的 Fastify 路径别名（如带多级路径的资源） */
  alias?: string[];
  /** 路由级请求体上限（字节）；默认 2MB */
  bodyLimit?: number;
}

export function envelopeOk<T>(req: FastifyRequest, data: T, message = 'success'): Envelope<T> {
  return { code: 'OK', message, data, requestId: requestIdOf(req) };
}

export function envelopeError(req: FastifyRequest, err: AppError): Envelope {
  const body: Envelope = {
    code: err.code,
    message: err.message,
    requestId: requestIdOf(req),
  };
  if (err.extra.data !== undefined) body.data = err.extra.data;
  if (err.extra.fieldErrors && err.extra.fieldErrors.length > 0) body.fieldErrors = err.extra.fieldErrors;
  if (err.extra.top) Object.assign(body, err.extra.top);
  return body;
}

export function todayOf(deps: AppDeps): string {
  return todayIn(deps.config.APP_TIMEZONE, deps.clock());
}

export type { FastifyInstance };
