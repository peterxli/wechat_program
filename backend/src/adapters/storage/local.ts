import { promises as fs } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { extname, join, resolve, sep } from 'node:path';
import { CONTENT_TYPE_BY_EXT, STORAGE_KEY_RE, type StorageAdapter, type StoredObject } from './types';

/** 本地磁盘/容器卷存储：UUID 文件名 + 白名单扩展 + 防路径穿越。 */
export class LocalStorageAdapter implements StorageAdapter {
  readonly mode = 'local' as const;
  private readonly root: string;

  constructor(uploadDir: string) {
    this.root = resolve(uploadDir);
  }

  private pathFor(key: string): string | null {
    if (!STORAGE_KEY_RE.test(key)) return null;
    const p = resolve(join(this.root, key));
    return p.startsWith(this.root + sep) ? p : null;
  }

  async save(input: { buffer: Buffer; ext: string; contentType?: string }): Promise<{ key: string }> {
    await fs.mkdir(this.root, { recursive: true });
    const key = `${randomUUID()}${input.ext === '.jpeg' ? '.jpg' : input.ext}`;
    const p = this.pathFor(key);
    if (!p) throw new Error('非法存储 key');
    await fs.writeFile(p, input.buffer, { flag: 'wx', mode: 0o640 });
    return { key };
  }

  async read(key: string): Promise<StoredObject | null> {
    const p = this.pathFor(key);
    if (!p) return null;
    try {
      const buffer = await fs.readFile(p);
      return { buffer, contentType: CONTENT_TYPE_BY_EXT[extname(key).toLowerCase()] ?? 'application/octet-stream' };
    } catch {
      return null;
    }
  }
}
