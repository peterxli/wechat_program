export type StorageMode = 'local' | 'cos';

export interface StoredObject {
  buffer: Buffer;
  contentType: string;
}

/** D3：存储抽象。业务只依赖本接口；local / cos 由 STORAGE_MODE 切换。 */
export interface StorageAdapter {
  readonly mode: StorageMode;
  save(input: { buffer: Buffer; ext: string; contentType: string }): Promise<{ key: string }>;
  read(key: string): Promise<StoredObject | null>;
}

export const IMAGE_EXT_WHITELIST = ['.jpg', '.jpeg', '.png', '.webp', '.gif'] as const;
export const MAX_IMAGE_BYTES = 10 * 1024 * 1024;

export const CONTENT_TYPE_BY_EXT: Record<string, string> = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
};

/** 存储 key：UUID + 白名单扩展名，不含任何路径分隔符。 */
export const STORAGE_KEY_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(jpg|jpeg|png|webp|gif)$/;
