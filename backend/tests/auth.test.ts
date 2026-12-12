import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { createAuthAdapter } from '../src/adapters/auth';
import { WechatApiError, type WechatApi } from '../src/adapters/wechat/api';
import { assertConfigSafe, loadConfig } from '../src/config';
import { buildApp } from '../src/app';
import { signJwt } from '../src/lib/jwt';
import { FIXED_NOW, makeApp, testConfig, uid } from './helpers/app';

const fakeWechat = (map: Record<string, { openid: string; unionid?: string }>): WechatApi => ({
  async jscode2session(code) {
    const r = map[code];
    if (!r) throw new WechatApiError('微信登录凭证无效', 40029);
    return r;
  },
  async msgSecCheck() {
    return { risky: false };
  },
  async mediaCheckAsync() {},
  async sendSubscribeMessage() {
    return { ok: true };
  },
});

describe('AuthAdapter 三模式（D3）', () => {
  it('wechatCloudHeader：可信网关头自动幂等建档；缺失头 401；wx-login 返回当前身份', async () => {
    const built = await makeApp({ env: { AUTH_MODE: 'wechatCloudHeader' } });
    const openid = uid('wx');
    const h = { 'x-wx-openid': openid, 'x-wx-unionid': uid('un') };
    const a = await built.app.inject({ method: 'GET', url: '/api/v1/auth/me', headers: h });
    expect(a.statusCode).toBe(200);
    const b = await built.app.inject({ method: 'GET', url: '/api/v1/auth/me', headers: h });
    expect(JSON.parse(b.body).data.id).toBe(JSON.parse(a.body).data.id); // 幂等：同 openid 同用户
    expect(JSON.parse(a.body).data.hasFamily).toBe(false);
    const row = await built.deps.db.user.findUnique({ where: { openid } });
    expect(row?.unionid).toBe(h['x-wx-unionid']);

    const none = await built.app.inject({ method: 'GET', url: '/api/v1/auth/me' });
    expect(none.statusCode).toBe(401);
    expect(JSON.parse(none.body).code).toBe('UNAUTHORIZED');
    // devMock 头在该模式下无效
    const mock = await built.app.inject({ method: 'GET', url: '/api/v1/auth/me', headers: { 'x-dev-openid': 'abc123' } });
    expect(mock.statusCode).toBe(401);

    const login = await built.app.inject({ method: 'POST', url: '/api/v1/auth/wx-login', headers: { ...h, 'content-type': 'application/json' }, payload: { code: 'anything', nickname: '云托管妈妈' } });
    expect(login.statusCode).toBe(200);
    const lb = JSON.parse(login.body);
    expect(lb.data.token).toBe('');
    expect(lb.data.user.id).toBe(JSON.parse(a.body).data.id);
    const health = JSON.parse((await built.app.inject({ method: 'GET', url: '/api/v1/health' })).body);
    expect(health.data.authMode).toBe('wechatCloudHeader');
  });

  it('jwt：wx-login 以 code 换 openid 并签发 HS256 Bearer JWT；篡改/过期/错误密钥一律 401', async () => {
    const secret = randomBytes(24).toString('hex'); // 测试专用随机密钥，非真实凭据
    const openid = uid('jwt');
    const built = await makeApp({
      env: { AUTH_MODE: 'jwt', JWT_SECRET: secret, WECHAT_APP_ID: 'wx_test_app' },
      overrides: { wechat: fakeWechat({ good: { openid, unionid: 'union-xyz-1' } }) },
    });
    const bad = await built.app.inject({ method: 'POST', url: '/api/v1/auth/wx-login', headers: { 'content-type': 'application/json' }, payload: { code: 'nope' } });
    expect(bad.statusCode).toBe(401);
    expect(bad.body).not.toContain(secret);
    const ok = await built.app.inject({ method: 'POST', url: '/api/v1/auth/wx-login', headers: { 'content-type': 'application/json' }, payload: { code: 'good', nickname: '自建服务器妈妈' } });
    expect(ok.statusCode).toBe(200);
    const data = JSON.parse(ok.body).data;
    expect(data.token.split('.')).toHaveLength(3);
    expect(new Date(data.expiresAt).getTime()).toBeGreaterThan(FIXED_NOW.getTime());
    expect(data.user.nickname).toBe('自建服务器妈妈');
    expect(JSON.parse(Buffer.from(data.token.split('.')[0], 'base64url').toString()).alg).toBe('HS256');

    const me = await built.app.inject({ method: 'GET', url: '/api/v1/auth/me', headers: { authorization: `Bearer ${data.token}` } });
    expect(me.statusCode).toBe(200);
    expect(JSON.parse(me.body).data.id).toBe(data.user.id);

    const [h, p, s] = data.token.split('.');
    const tampered = `${h}.${Buffer.from(JSON.stringify({ sub: 'other', exp: 9999999999 })).toString('base64url')}.${s}`;
    const wrongKey = signJwt({ sub: openid }, randomBytes(24).toString('hex'), 3600, FIXED_NOW.getTime()).token;
    const expired = signJwt({ sub: openid }, secret, 3600, FIXED_NOW.getTime() - 7200_000).token;
    const noneAlg = `${Buffer.from('{"alg":"none"}').toString('base64url')}.${p}.`;
    for (const t of [tampered, wrongKey, expired, noneAlg, 'garbage']) {
      const r = await built.app.inject({ method: 'GET', url: '/api/v1/auth/me', headers: { authorization: `Bearer ${t}` } });
      expect(r.statusCode, t.slice(0, 20)).toBe(401);
    }
    // jwt 模式不信任网关头 / devMock 头
    const spoof = await built.app.inject({ method: 'GET', url: '/api/v1/auth/me', headers: { 'x-wx-openid': openid, 'x-dev-openid': openid } });
    expect(spoof.statusCode).toBe(401);
    // 受保护接口必须带 Bearer
    expect((await built.app.inject({ method: 'GET', url: '/api/v1/menus/range?startDate=2026-12-14&endDate=2026-12-14' })).statusCode).toBe(401);
  });

  it('jwt 模式：JWT_SECRET 不足 32 字符拒绝启动；未配置 AppSecret 时登录给出 401 而非泄露', async () => {
    expect(() => loadConfig({ NODE_ENV: 'test', AUTH_MODE: 'jwt', JWT_SECRET: 'short', DATABASE_URL: 'mysql://x:y@h/d' })).toThrow(/JWT_SECRET/);
    const built = await makeApp({ env: { AUTH_MODE: 'jwt', JWT_SECRET: randomBytes(24).toString('hex') } });
    const r = await built.app.inject({ method: 'POST', url: '/api/v1/auth/wx-login', headers: { 'content-type': 'application/json' }, payload: { code: 'x' } });
    expect(r.statusCode).toBe(401);
  });

  it('devMock：X-Dev-OpenId 模拟多账号', async () => {
    const built = await makeApp();
    const a = await built.app.inject({ method: 'GET', url: '/api/v1/auth/me', headers: { 'x-dev-openid': uid('a'), 'x-dev-nickname': encodeURIComponent('奶奶') } });
    expect(a.statusCode).toBe(200);
    expect(JSON.parse(a.body).data.nickname).toBe('奶奶');
    expect((await built.app.inject({ method: 'GET', url: '/api/v1/auth/me' })).statusCode).toBe(401);
    expect((await built.app.inject({ method: 'GET', url: '/api/v1/auth/me', headers: { 'x-dev-openid': '../../etc' } })).statusCode).toBe(401);
  });

  it('生产环境 + AUTH_MODE=devMock：配置层、适配器工厂、应用启动入口均硬拒绝', async () => {
    expect(() => loadConfig({ NODE_ENV: 'production', AUTH_MODE: 'devMock', DATABASE_URL: 'mysql://x:y@h/d' })).toThrow(/devMock/);
    const cfg = testConfig();
    const prodMock = { ...cfg, NODE_ENV: 'production' as const, AUTH_MODE: 'devMock' as const };
    expect(() => assertConfigSafe(prodMock)).toThrow(/devMock/);
    expect(() => createAuthAdapter(prodMock, fakeWechat({}))).toThrow(/devMock/);
    await expect(buildApp({ config: prodMock })).rejects.toThrow(/devMock/);
    // 真实进程：退出码非 0，且不监听端口
    let code = 0;
    let stderr = '';
    try {
      execFileSync('npx', ['tsx', 'src/server.ts'], {
        cwd: resolve(__dirname, '..'),
        env: { ...process.env, NODE_ENV: 'production', AUTH_MODE: 'devMock', PORT: '18765', DATABASE_URL: process.env.DATABASE_URL },
        stdio: ['ignore', 'pipe', 'pipe'],
        timeout: 60_000,
      });
    } catch (e: any) {
      code = e.status ?? -1;
      stderr = String(e.stderr);
    }
    expect(code).toBe(1);
    expect(stderr).toContain('安全拒绝启动');
  });

  it('测试环境允许 devMock；生产环境 wechatCloudHeader / jwt 可正常构建', async () => {
    expect(loadConfig({ NODE_ENV: 'test', AUTH_MODE: 'devMock', DATABASE_URL: 'mysql://x:y@h/d' }).AUTH_MODE).toBe('devMock');
    expect(loadConfig({ NODE_ENV: 'production', AUTH_MODE: 'wechatCloudHeader', DATABASE_URL: 'mysql://x:y@h/d' }).AUTH_MODE).toBe('wechatCloudHeader');
    const prodJwt = loadConfig({ NODE_ENV: 'production', AUTH_MODE: 'jwt', JWT_SECRET: randomBytes(24).toString('hex'), DATABASE_URL: process.env.DATABASE_URL });
    const built = await buildApp({ config: { ...prodJwt, UPLOAD_DIR: testConfig().UPLOAD_DIR, REMINDER_SCHEDULER_ENABLED: false }, logger: false });
    expect(built.deps.auth.mode).toBe('jwt');
    await built.app.close();
  });
});
