import { createHash, createHmac, randomUUID } from 'node:crypto';
import { extname } from 'node:path';
import { CONTENT_TYPE_BY_EXT, STORAGE_KEY_RE, type StorageAdapter, type StoredObject } from './types';

type FetchLike = (url: string, init?: { method?: string; headers?: Record<string, string>; body?: Buffer }) => Promise<{
  ok: boolean;
  status: number;
  arrayBuffer(): Promise<ArrayBuffer>;
  headers: { get(name: string): string | null };
}>;

export interface CosOptions {
  bucket: string;
  region: string;
  secretId: string;
  secretKey: string;
  fetchImpl?: FetchLike;
  now?: () => number;
}

/**
 * 腾讯云 COS（XML API v5，q-sign-algorithm=sha1 请求签名）适配器。
 * 全部凭据来自环境变量；对象以私有读写，经 /api/v1/assets/{key} 由服务端代理输出，业务层零改动。
 */
export class CosStorageAdapter implements StorageAdapter {
  readonly mode = 'cos' as const;
  private readonly host: string;
  private readonly fetchImpl: FetchLike;
  private readonly now: () => number;

  constructor(private readonly o: CosOptions) {
    this.host = `${o.bucket}.cos.${o.region}.myqcloud.com`;
    this.fetchImpl = o.fetchImpl ?? (fetch as unknown as FetchLike);
    this.now = o.now ?? Date.now;
  }

  /** 生成 Authorization 头（仅签 host，足够覆盖 PUT/GET 对象） */
  sign(method: 'get' | 'put', path: string): string {
    const start = Math.floor(this.now() / 1000) - 60;
    const keyTime = `${start};${start + 600}`;
    const signKey = createHmac('sha1', this.o.secretKey).update(keyTime).digest('hex');
    const httpString = `${method}\n${path}\n\nhost=${encodeURIComponent(this.host)}\n`;
    const stringToSign = `sha1\n${keyTime}\n${createHash('sha1').update(httpString).digest('hex')}\n`;
    const signature = createHmac('sha1', signKey).update(stringToSign).digest('hex');
    return [
      'q-sign-algorithm=sha1',
      `q-ak=${this.o.secretId}`,
      `q-sign-time=${keyTime}`,
      `q-key-time=${keyTime}`,
      'q-header-list=host',
      'q-url-param-list=',
      `q-signature=${signature}`,
    ].join('&');
  }

  async save(input: { buffer: Buffer; ext: string; contentType: string }): Promise<{ key: string }> {
    const key = `${randomUUID()}${input.ext === '.jpeg' ? '.jpg' : input.ext}`;
    const path = `/${key}`;
    const res = await this.fetchImpl(`https://${this.host}${path}`, {
      method: 'PUT',
      headers: { Authorization: this.sign('put', path), 'Content-Type': input.contentType, Host: this.host },
      body: input.buffer,
    });
    if (!res.ok) throw new Error(`COS 上传失败（HTTP ${res.status}）`);
    return { key };
  }

  async read(key: string): Promise<StoredObject | null> {
    if (!STORAGE_KEY_RE.test(key)) return null;
    const path = `/${key}`;
    const res = await this.fetchImpl(`https://${this.host}${path}`, {
      method: 'GET',
      headers: { Authorization: this.sign('get', path), Host: this.host },
    });
    if (!res.ok) return null;
    return {
      buffer: Buffer.from(await res.arrayBuffer()),
      contentType: CONTENT_TYPE_BY_EXT[extname(key).toLowerCase()] ?? res.headers.get('content-type') ?? 'application/octet-stream',
    };
  }
}
