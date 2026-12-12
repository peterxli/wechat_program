import type { AppConfig } from '../../config';
import { CosStorageAdapter } from './cos';
import { LocalStorageAdapter } from './local';
import type { StorageAdapter } from './types';

export type { StorageAdapter } from './types';

export function createStorageAdapter(cfg: AppConfig): StorageAdapter {
  if (cfg.STORAGE_MODE === 'cos') {
    return new CosStorageAdapter({
      bucket: cfg.COS_BUCKET,
      region: cfg.COS_REGION,
      secretId: cfg.COS_SECRET_ID,
      secretKey: cfg.COS_SECRET_KEY,
    });
  }
  return new LocalStorageAdapter(cfg.UPLOAD_DIR);
}
