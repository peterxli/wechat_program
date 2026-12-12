import type { AuthAdapter } from './adapters/auth';
import type { AiProviders } from './adapters/ai';
import type { StorageAdapter } from './adapters/storage';
import type { WechatApi } from './adapters/wechat/api';
import type { WechatSecCheckService } from './adapters/wechat/secCheck';
import type { AppConfig } from './config';
import type { Db } from './db';
import type { IngredientDictionary } from './domain/ingredients';
import type { FamilyRole } from './domain/constants';

export interface Logger {
  info(obj: unknown, msg?: string): void;
  warn(obj: unknown, msg?: string): void;
  error(obj: unknown, msg?: string): void;
}

export interface AppDeps {
  config: AppConfig;
  db: Db;
  dict: IngredientDictionary;
  auth: AuthAdapter;
  storage: StorageAdapter;
  ai: AiProviders;
  wechat: WechatApi;
  secCheck: WechatSecCheckService;
  /** 可注入时钟（测试固定「今天」） */
  clock: () => Date;
  log: Logger;
}

export interface UserCtx {
  userId: bigint;
  openid: string;
  nickname: string;
}

export interface FamilyCtx extends UserCtx {
  familyId: bigint;
  memberId: bigint;
  role: FamilyRole;
}
