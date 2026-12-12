import { randomUUID } from 'node:crypto';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll } from 'vitest';
import { buildApp, type BuiltApp } from '../../src/app';
import { loadConfig, type AppConfig } from '../../src/config';
import type { AppDeps } from '../../src/context';
import { validateResponse } from './contract';

/** 固定「今天」= 2026-12-14（周一）10:00 +08:00，保证日期相关断言稳定 */
export const FIXED_NOW = new Date('2026-12-14T02:00:00.000Z');
export const TODAY = '2026-12-14';

export function testConfig(over: Record<string, string> = {}): AppConfig {
  return loadConfig({
    NODE_ENV: 'test',
    AUTH_MODE: 'devMock',
    DATABASE_URL: process.env.DATABASE_URL,
    STORAGE_MODE: 'local',
    UPLOAD_DIR: mkdtempSync(join(tmpdir(), 'bm-uploads-')),
    REMINDER_SCHEDULER_ENABLED: 'false',
    ...over,
  });
}

export async function makeApp(over: { env?: Record<string, string>; overrides?: Partial<AppDeps> } = {}): Promise<BuiltApp> {
  const built = await buildApp({ config: testConfig(over.env), overrides: { clock: () => FIXED_NOW, ...over.overrides }, logger: false });
  afterAll(async () => {
    await built.app.close();
  });
  return built;
}

export const uid = (p = 'u') => `${p}-${randomUUID().slice(0, 12)}`;

export interface Res<T = any> {
  status: number;
  body: { code: string; message: string; data: T; fieldErrors: any; requestId: string; [k: string]: any };
  headers: Record<string, any>;
  raw: string;
}

export function client(built: BuiltApp, openid: string, extraHeaders: Record<string, string> = {}) {
  const call = async (method: string, url: string, body?: unknown, headers: Record<string, string> = {}): Promise<Res> => {
    const res = await built.app.inject({
      method: method as 'GET',
      url: `/api/v1${url}`,
      headers: { 'x-dev-openid': openid, ...(body !== undefined ? { 'content-type': 'application/json' } : {}), ...extraHeaders, ...headers },
      payload: body !== undefined ? JSON.stringify(body) : undefined,
    });
    let parsed: any = null;
    try {
      parsed = JSON.parse(res.body);
    } catch {
      parsed = null;
    }
    // 全量契约校验：所有 2xx JSON 响应必须 100% 符合 openapi.yaml 对应响应 Schema
    if (parsed && res.statusCode >= 200 && res.statusCode < 300 && String(res.headers['content-type'] ?? '').includes('application/json')) {
      const errs = validateResponse(method, url.split('?')[0]!.replace(/^/, ''), res.statusCode, parsed);
      if (errs.length) throw new Error(`契约校验失败 ${method} ${url} (${res.statusCode}):\n${errs.slice(0, 8).join('\n')}\n${res.body.slice(0, 600)}`);
    }
    return { status: res.statusCode, body: parsed, headers: res.headers as Record<string, any>, raw: res.body };
  };
  return {
    openid,
    get: (u: string, h?: Record<string, string>) => call('GET', u, undefined, h),
    post: (u: string, b?: unknown, h?: Record<string, string>) => call('POST', u, b ?? {}, h),
    put: (u: string, b?: unknown, h?: Record<string, string>) => call('PUT', u, b ?? {}, h),
    patch: (u: string, b?: unknown, h?: Record<string, string>) => call('PATCH', u, b ?? {}, h),
    del: (u: string, h?: Record<string, string>) => call('DELETE', u, undefined, h),
  };
}
export type Client = ReturnType<typeof client>;

export interface FamilyFixture {
  mom: Client;
  dad: Client;
  grandma: Client;
  familyId: number;
  detail: any;
}

export const BABY = { babyNickname: '小满', babyBirthDate: '2025-05-10', seasoningStage: 'LIGHT_SALT' } as const;

/** 创建家庭：妈妈建档 → 邀请爸爸（ADMIN）与奶奶（READONLY）加入 */
export async function createFamily(built: BuiltApp, body: Record<string, unknown> = {}): Promise<FamilyFixture> {
  const mom = client(built, uid('mom'), { 'x-dev-nickname': encodeURIComponent('妈妈') });
  const dad = client(built, uid('dad'));
  const grandma = client(built, uid('grandma'));
  const created = await mom.post('/families', { ...BABY, adultDinerCount: 2, adultDishCountRule: '2_3', adultIncludeStaple: false, ...body });
  if (created.status !== 201) throw new Error(`create family failed: ${created.raw}`);
  const inv1 = await mom.post('/families/current/invites', { targetRole: 'ADMIN', relationLabel: '爸爸' });
  const j1 = await dad.post('/families/join', { token: inv1.body.data.token });
  if (j1.status !== 200) throw new Error(`join failed: ${j1.raw}`);
  const inv2 = await mom.post('/families/current/invites', { targetRole: 'READONLY', relationLabel: '奶奶' });
  const j2 = await grandma.post('/families/join', { token: inv2.body.data.token });
  if (j2.status !== 200) throw new Error(`join failed: ${j2.raw}`);
  const detail = (await mom.get('/families/current')).body.data;
  return { mom, dad, grandma, familyId: created.body.data.id, detail };
}
