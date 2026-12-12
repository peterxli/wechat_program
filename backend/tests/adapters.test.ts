import { createHash, createHmac, randomBytes } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import { mkdtempSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AddressInfo } from 'node:net';
import { afterAll, describe, expect, it } from 'vitest';
import { OpenAiCompatLLM, OpenAiCompatVLM, createAiProviders } from '../src/adapters/ai';
import { extractJson } from '../src/adapters/ai/openaiClient';
import { createStorageAdapter } from '../src/adapters/storage';
import { CosStorageAdapter } from '../src/adapters/storage/cos';
import { LocalStorageAdapter } from '../src/adapters/storage/local';
import { sniffImageExt, validateImageUpload } from '../src/adapters/storage/validate';
import { HttpWechatApi, WechatApiError, type WechatApi } from '../src/adapters/wechat/api';
import { WechatSecCheckService } from '../src/adapters/wechat/secCheck';
import { loadConfig } from '../src/config';
import { createFamily, makeApp, testConfig } from './helpers/app';

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=', 'base64');

describe('StorageAdapter', () => {
  it('local：UUID 文件名、读写、防路径穿越、白名单', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'bm-local-'));
    const s = new LocalStorageAdapter(dir);
    const { key } = await s.save({ buffer: PNG, ext: '.png', contentType: 'image/png' });
    expect(key).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[0-9a-f]{4}-[0-9a-f]{12}\.png$/);
    expect(statSync(join(dir, key)).mode & 0o777).toBe(0o640);
    const got = await s.read(key);
    expect(got?.contentType).toBe('image/png');
    expect(Buffer.compare(got!.buffer, PNG)).toBe(0);
    expect((await s.save({ buffer: PNG, ext: '.jpeg', contentType: 'image/jpeg' })).key.endsWith('.jpg')).toBe(true);
    for (const bad of ['../etc/passwd', '..\\x.png', `${key}/../${key}`, '/etc/passwd', 'a.png', `${key}.exe`, '', 'curated/ribs.svg', `${key}\u0000.png`]) {
      expect(await s.read(bad), bad).toBeNull();
    }
    expect(s.mode).toBe('local');
  });

  it('图片校验：扩展名白名单 + 魔数一致 + ≤10MB', () => {
    expect(sniffImageExt(PNG)).toBe('.png');
    expect(sniffImageExt(Buffer.from([0xff, 0xd8, 0xff, 0xe1, 0]))).toBe('.jpg');
    expect(sniffImageExt(Buffer.from('GIF89a....'))).toBe('.gif');
    expect(sniffImageExt(Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('WEBPVP8 ')]))).toBe('.webp');
    expect(sniffImageExt(Buffer.from('<html>'))).toBeNull();
    expect(validateImageUpload('a.PNG', PNG).ext).toBe('.png');
    expect(() => validateImageUpload('a.gif', PNG)).toThrow(/不一致/);
    expect(() => validateImageUpload('a.exe', PNG)).toThrow(/仅支持/);
    expect(() => validateImageUpload('a.png', Buffer.concat([PNG, Buffer.alloc(10 * 1024 * 1024)]))).toThrow(/10MB/);
  });

  it('cos：由环境变量驱动，签名符合 COS q-sign-algorithm=sha1；上传/读取走标准 HTTPS PUT/GET', async () => {
    const calls: Array<{ url: string; init: any }> = [];
    const fakeFetch = async (url: string, init: any) => {
      calls.push({ url, init });
      return { ok: true, status: 200, arrayBuffer: async () => PNG.buffer.slice(PNG.byteOffset, PNG.byteOffset + PNG.length), headers: { get: () => 'image/png' } };
    };
    const secretKey = randomBytes(16).toString('hex');
    const cos = new CosStorageAdapter({ bucket: 'bm-1250000000', region: 'ap-shanghai', secretId: 'AKIDtest', secretKey, fetchImpl: fakeFetch as any, now: () => 1_700_000_000_000 });
    const { key } = await cos.save({ buffer: PNG, ext: '.png', contentType: 'image/png' });
    expect(calls[0]!.url).toBe(`https://bm-1250000000.cos.ap-shanghai.myqcloud.com/${key}`);
    expect(calls[0]!.init.method).toBe('PUT');
    const auth: string = calls[0]!.init.headers.Authorization;
    expect(auth).toMatch(/^q-sign-algorithm=sha1&q-ak=AKIDtest&q-sign-time=\d+;\d+&q-key-time=\d+;\d+&q-header-list=host&q-url-param-list=&q-signature=[0-9a-f]{40}$/);
    // 独立重算签名
    const keyTime = '1699999940;1700000540';
    const signKey = createHmac('sha1', secretKey).update(keyTime).digest('hex');
    const http = `put\n/${key}\n\nhost=bm-1250000000.cos.ap-shanghai.myqcloud.com\n`.replace('host=bm', 'host=bm');
    const httpString = `put\n/${key}\n\nhost=${encodeURIComponent('bm-1250000000.cos.ap-shanghai.myqcloud.com')}\n`;
    const sts = `sha1\n${keyTime}\n${createHash('sha1').update(httpString).digest('hex')}\n`;
    expect(auth.endsWith(createHmac('sha1', signKey).update(sts).digest('hex'))).toBe(true);
    void http;
    const obj = await cos.read(key);
    expect(obj?.contentType).toBe('image/png');
    expect(obj?.buffer.length).toBe(PNG.length);
    expect(calls[1]!.init.method).toBe('GET');
    expect(await cos.read('../../x')).toBeNull();
    const failing = new CosStorageAdapter({ bucket: 'b', region: 'r', secretId: 'i', secretKey: 'k', fetchImpl: (async () => ({ ok: false, status: 403, arrayBuffer: async () => new ArrayBuffer(0), headers: { get: () => null } })) as any });
    await expect(failing.save({ buffer: PNG, ext: '.png', contentType: 'image/png' })).rejects.toThrow(/HTTP 403/);
    expect(await failing.read(key)).toBeNull();
    // 工厂：STORAGE_MODE=cos 需要完整 COS_*；不完整直接拒绝启动
    expect(() => loadConfig({ NODE_ENV: 'test', STORAGE_MODE: 'cos', COS_BUCKET: 'b', DATABASE_URL: 'mysql://x:y@h/d' })).toThrow(/COS_/);
    const cfg = loadConfig({ NODE_ENV: 'test', STORAGE_MODE: 'cos', COS_BUCKET: 'b', COS_REGION: 'r', COS_SECRET_ID: 'i', COS_SECRET_KEY: 'k', DATABASE_URL: 'mysql://x:y@h/d' });
    expect(createStorageAdapter(cfg).mode).toBe('cos');
    expect(createStorageAdapter(testConfig()).mode).toBe('local');
  });
});

describe('LLMProvider / VLMProvider（OpenAI 兼容）', () => {
  const servers: Server[] = [];
  afterAll(() => servers.forEach((s) => s.close()));
  const start = async (handler: (req: any, body: any, res: any) => void) => {
    const srv = createServer((req, res) => {
      let data = '';
      req.on('data', (c) => (data += c));
      req.on('end', () => handler(req, data ? JSON.parse(data) : {}, res));
    });
    await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
    servers.push(srv);
    return `http://127.0.0.1:${(srv.address() as AddressInfo).port}/v1`;
  };
  const apiKey = `sk-test-${randomBytes(8).toString('hex')}`;
  const ep = (baseUrl: string, timeoutMs = 1500) => ({ baseUrl, apiKey, model: 'm1', timeoutMs });

  it('标准协议：POST /chat/completions + Bearer + model；提取围栏/夹杂说明的 JSON', async () => {
    let seen: any = null;
    const base = await start((req, body, res) => {
      seen = { url: req.url, auth: req.headers.authorization, body };
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify({ choices: [{ message: { content: '好的，结果如下：\n```json\n{"ok": true, "n": [1,2,{"a":"}"}]}\n```' } }] }));
    });
    const llm = new OpenAiCompatLLM(ep(base));
    expect(llm.configured).toBe(true);
    expect(await llm.completeJson({ system: 'sys', user: 'u' })).toEqual({ ok: true, n: [1, 2, { a: '}' }] });
    expect(seen.url).toBe('/v1/chat/completions');
    expect(seen.auth).toBe(`Bearer ${apiKey}`);
    expect(seen.body.model).toBe('m1');
    expect(seen.body.messages[0].role).toBe('system');
  });

  it('无 Key / HTTP 5xx / 非 JSON / 超时 → 返回 null 并安全降级，日志与错误不含 API Key', async () => {
    const warns: string[] = [];
    const log = { warn: (o: unknown) => warns.push(JSON.stringify(o)) };
    expect(await new OpenAiCompatLLM(null, log).completeJson({ system: 's', user: 'u' })).toBeNull();
    const b500 = await start((_r, _b, res) => ((res.statusCode = 500), res.end('boom')));
    expect(await new OpenAiCompatLLM(ep(b500), log).completeJson({ system: 's', user: 'u' })).toBeNull();
    const bText = await start((_r, _b, res) => res.end(JSON.stringify({ choices: [{ message: { content: '没有任何 JSON' } }] })));
    expect(await new OpenAiCompatLLM(ep(bText), log).completeJson({ system: 's', user: 'u' })).toBeNull();
    const bSlow = await start((_r, _b, res) => setTimeout(() => res.end('{}'), 1500));
    const t0 = Date.now();
    expect(await new OpenAiCompatLLM(ep(bSlow, 300), log).completeJson({ system: 's', user: 'u' })).toBeNull();
    expect(Date.now() - t0).toBeLessThan(1200);
    expect(await new OpenAiCompatLLM(ep('http://127.0.0.1:1/v1'), log).completeJson({ system: 's', user: 'u' })).toBeNull();
    expect(warns.length).toBeGreaterThanOrEqual(4);
    expect(warns.join('')).not.toContain(apiKey);
    expect(warns.join('')).toMatch(/超时/);
  });

  it('VLM：图片以 data URL 传入，返回商品标签；失败返回 null', async () => {
    let seen: any;
    const base = await start((_r, body, res) => {
      seen = body;
      res.end(JSON.stringify({ choices: [{ message: { content: '{"items":["猪肋排","抽纸"," "]}' } }] }));
    });
    const vlm = new OpenAiCompatVLM(ep(base));
    expect(await vlm.extractProductLabels([{ mime: 'image/png', base64: PNG.toString('base64') }])).toEqual(['猪肋排', '抽纸']);
    const content = seen.messages[1].content;
    expect(content.some((c: any) => c.type === 'image_url' && c.image_url.url.startsWith('data:image/png;base64,'))).toBe(true);
    expect(await vlm.extractProductLabels([])).toBeNull();
    expect(await new OpenAiCompatVLM(null).extractProductLabels([{ mime: 'image/png', base64: 'AA==' }])).toBeNull();
  });

  it('环境变量驱动：AI_* 缺任一项即视为未配置；health 反映配置状态', async () => {
    const none = createAiProviders(testConfig());
    expect(none.llm.configured).toBe(false);
    expect(none.vlm.configured).toBe(false);
    const partial = createAiProviders(testConfig({ AI_LLM_BASE_URL: 'http://x/v1', AI_LLM_MODEL: 'm' }));
    expect(partial.llm.configured).toBe(false);
    const full = createAiProviders(testConfig({ AI_LLM_BASE_URL: 'http://x/v1', AI_LLM_MODEL: 'm', AI_LLM_API_KEY: apiKey, AI_VLM_BASE_URL: 'http://x/v1', AI_VLM_MODEL: 'm', AI_VLM_API_KEY: apiKey }));
    expect(full.llm.configured && full.vlm.configured).toBe(true);
    expect(testConfig().AI_TIMEOUT_MS).toBe(12000);
    const built = await makeApp({ env: { AI_LLM_BASE_URL: 'http://x/v1', AI_LLM_MODEL: 'm', AI_LLM_API_KEY: apiKey } });
    const h = JSON.parse((await built.app.inject({ method: 'GET', url: '/api/v1/health' })).body);
    expect(h).toMatchObject({ code: 'OK', data: { status: 'UP', version: '1.0.0', database: 'UP', authMode: 'devMock', storageMode: 'local', aiLlmConfigured: true, aiVlmConfigured: false, secCheckEnabled: false } });
    expect(JSON.stringify(h)).not.toContain(apiKey);
  });

  it('extractJson：边界', () => {
    expect(extractJson('{"a":1}')).toEqual({ a: 1 });
    expect(extractJson('前缀 [1,2,3] 后缀')).toEqual([1, 2, 3]);
    expect(() => extractJson('无')).toThrow();
    expect(() => extractJson('{"a":')).toThrow();
  });
});

describe('微信内容安全 / 微信 API 封装', () => {
  const api = (over: Partial<WechatApi> = {}): WechatApi => ({
    jscode2session: async () => ({ openid: 'o' }),
    msgSecCheck: async () => ({ risky: false }),
    mediaCheckAsync: async () => {},
    sendSubscribeMessage: async () => ({ ok: true }),
    ...over,
  });

  it('WECHAT_SEC_CHECK_ENABLED 控制开关；命中 risky 拒绝；第三方故障放行并告警', async () => {
    const calls: string[] = [];
    const risky = api({ msgSecCheck: async (_o, c) => (calls.push(c), { risky: c.includes('违规') }) });
    const off = new WechatSecCheckService({ WECHAT_SEC_CHECK_ENABLED: false, PUBLIC_ASSET_BASE_URL: '' }, risky);
    await off.checkText('o', '违规内容');
    expect(calls).toEqual([]);
    const on = new WechatSecCheckService({ WECHAT_SEC_CHECK_ENABLED: true, PUBLIC_ASSET_BASE_URL: 'https://a.example.com' }, risky);
    await on.checkText('o', '正常文本', null, undefined);
    expect(calls).toEqual(['正常文本']);
    await expect(on.checkText('o', '这是违规内容')).rejects.toMatchObject({ code: 'CONTENT_RISKY', status: 422 });
    const warns: unknown[] = [];
    const down = new WechatSecCheckService({ WECHAT_SEC_CHECK_ENABLED: true, PUBLIC_ASSET_BASE_URL: '' }, api({ msgSecCheck: async () => { throw new WechatApiError('网络异常'); } }), { warn: (o) => warns.push(o) });
    await down.checkText('o', '任意');
    expect(warns).toHaveLength(1);
    const media: string[] = [];
    const m = new WechatSecCheckService({ WECHAT_SEC_CHECK_ENABLED: true, PUBLIC_ASSET_BASE_URL: 'https://a.example.com/' }, api({ mediaCheckAsync: async (_o, u) => void media.push(u) }));
    await m.submitMedia('o', 'k.png');
    expect(media).toEqual(['https://a.example.com/api/v1/assets/k.png']);
  });

  it('接入业务：开启后菜谱文本命中违规 → 422 CONTENT_RISKY；关闭时不调用', async () => {
    const seen: string[] = [];
    const wechat = api({ msgSecCheck: async (_o, c) => (seen.push(c), { risky: c.includes('违规') }) });
    const on = await makeApp({ env: { WECHAT_SEC_CHECK_ENABLED: 'true' }, overrides: { wechat } });
    const fx = await createFamily(on);
    const body = { name: '违规菜', targetAudience: 'BABY_ONLY', mealTypes: ['LUNCH'], ingredients: [{ name: '鸡蛋' }], steps: '这里含有违规词汇的做法描述' };
    const r = await fx.mom.post('/recipes', body);
    expect(r.status).toBe(422);
    expect(r.body.code).toBe('CONTENT_RISKY');
    expect((await fx.mom.post('/recipes', { ...body, name: '好菜', steps: '打散鸡蛋蒸熟即可食用' })).status).toBe(201);
    const off = await makeApp({ overrides: { wechat } });
    const f2 = await createFamily(off);
    const before = seen.length;
    expect((await f2.mom.post('/recipes', body)).status).toBe(201);
    expect(seen.length).toBe(before);
    const h = JSON.parse((await on.app.inject({ method: 'GET', url: '/api/v1/health' })).body);
    expect(h.data.secCheckEnabled).toBe(true);
  });

  it('HttpWechatApi：jscode2session / access_token 缓存 / msgSecCheck v2；错误不泄露 AppSecret', async () => {
    const secret = randomBytes(16).toString('hex');
    const urls: string[] = [];
    let tokenCalls = 0;
    const fetchImpl = async (url: string, init?: any) => {
      urls.push(url);
      let body: any = {};
      if (url.includes('/sns/jscode2session')) body = url.includes('js_code=bad') ? { errcode: 40029, errmsg: 'invalid code' } : { openid: 'oABC', unionid: 'uXYZ' };
      else if (url.includes('/cgi-bin/token')) (tokenCalls++, (body = { access_token: 'AT', expires_in: 7200 }));
      else if (url.includes('/wxa/msg_sec_check')) body = { errcode: 0, result: { suggest: JSON.parse(init.body).content === 'x' ? 'risky' : 'pass' } };
      else if (url.includes('/message/subscribe/send')) body = { errcode: 43101 };
      return { ok: true, status: 200, json: async () => body };
    };
    const w = new HttpWechatApi('wx_app', secret, fetchImpl as any);
    expect(await w.jscode2session('good')).toEqual({ openid: 'oABC', unionid: 'uXYZ' });
    expect(urls[0]).toContain('appid=wx_app');
    await expect(w.jscode2session('bad')).rejects.toMatchObject({ errcode: 40029 });
    expect(await w.msgSecCheck('o', 'x')).toEqual({ risky: true });
    expect(await w.msgSecCheck('o', 'y')).toEqual({ risky: false });
    expect(tokenCalls).toBe(1);
    expect(await w.sendSubscribeMessage({ openid: 'o', templateId: 't', page: 'p', data: {} })).toEqual({ ok: false, errcode: 43101 });
    const boom = new HttpWechatApi('wx_app', secret, (async () => { throw new Error(`connect ECONNREFUSED https://api.weixin.qq.com/?secret=${secret}`); }) as any);
    await expect(boom.jscode2session('c')).rejects.toSatisfy((e: Error) => e instanceof WechatApiError && !e.message.includes(secret));
    await expect(new HttpWechatApi('', '', fetchImpl as any).jscode2session('c')).rejects.toThrow(/未配置/);
  });
});
