import { existsSync, promises as fs } from 'node:fs';
import { extname, join, resolve, sep } from 'node:path';
import type { RouteRegistrar } from '../app';
import type { AppDeps } from '../context';
import { CONTENT_TYPE_BY_EXT } from '../adapters/storage/types';
import { validateImageUpload } from '../adapters/storage/validate';
import { E } from '../errors';
import { parseWith } from '../http';
import { weekdayLabel as _wl, mondayOf } from '../lib/date';
import { dateStr } from '../schemas/common';
import { ReminderUpdateSchema, SubscribeAckSchema } from '../schemas/inventory';
import { getOrCreateReminder, reminderDto } from '../services/reminderService';
import { weeklyReview } from '../services/reviewService';
import { z } from 'zod';

void _wl;
void mondayOf;

// 预置图库目录：源码运行(src/routes)与编译产物(dist/src/routes)层级不同，按候选路径探测；亦可用 CURATED_ASSETS_DIR 覆盖
function findCuratedDir(): string {
  const candidates = [
    process.env.CURATED_ASSETS_DIR,
    resolve(__dirname, '..', '..', 'assets', 'curated'),
    resolve(__dirname, '..', '..', '..', 'assets', 'curated'),
    resolve(process.cwd(), 'assets', 'curated'),
  ].filter((x): x is string => !!x);
  return candidates.find((c) => existsSync(join(c, 'default-baby.svg'))) ?? candidates[0]!;
}
const CURATED_DIR = findCuratedDir();
const CURATED_NAME_RE = /^[a-z0-9][a-z0-9-]{0,63}\.(svg|webp|png)$/;

export function registerMisc(reg: RouteRegistrar, deps: AppDeps) {
  reg('get', '/review/weekly', { auth: 'member' }, async (c) => {
    const q = parseWith(z.object({ weekStartDate: dateStr.optional() }), c.req.query);
    return weeklyReview(deps, c.family, q.weekStartDate, c.today);
  });

  reg('get', '/reminders/settings', { auth: 'member' }, async (c) => {
    const r = await getOrCreateReminder(deps, c.family.familyId, c.user.userId);
    return reminderDto(deps, r);
  });

  reg('put', '/reminders/settings', { auth: 'admin' }, async (c) => {
    const b = parseWith(ReminderUpdateSchema, c.req.body);
    await getOrCreateReminder(deps, c.family.familyId, c.user.userId);
    const r = await deps.db.reminderSetting.update({
      where: { familyId_userId: { familyId: c.family.familyId, userId: c.user.userId } },
      data: { dailyEnabled: b.dailyEnabled, dailyTime: b.dailyTime, weeklyEnabled: b.weeklyEnabled, weeklyDayOfWeek: b.weeklyDayOfWeek, weeklyTime: b.weeklyTime },
    });
    return reminderDto(deps, r);
  });

  reg('post', '/reminders/subscribe-ack', { auth: 'admin' }, async (c) => {
    const b = parseWith(SubscribeAckSchema, c.req.body);
    await getOrCreateReminder(deps, c.family.familyId, c.user.userId);
    const types = new Set(b.types);
    const r = await deps.db.reminderSetting.update({
      where: { familyId_userId: { familyId: c.family.familyId, userId: c.user.userId } },
      data: {
        ...(types.has('DAILY_SYNC') ? { dailyQuota: { increment: 1 } } : {}),
        ...(types.has('WEEKLY_PLAN') ? { weeklyQuota: { increment: 1 } } : {}),
      },
    });
    return reminderDto(deps, r);
  });

  reg('post', '/assets/upload', { auth: 'admin', status: 201 }, async (c) => {
    let file: { filename: string; buffer: Buffer } | null = null;
    const fields: Record<string, string> = {};
    for await (const part of c.req.parts()) {
      if (part.type === 'file') {
        if (part.fieldname === 'file' && !file) file = { filename: part.filename, buffer: await part.toBuffer() };
        else await part.toBuffer();
      } else fields[part.fieldname] = String(part.value ?? '');
    }
    const biz = parseWith(z.object({ bizType: z.enum(['RECIPE_PHOTO', 'SAM_ORDER_IMAGE', 'AVATAR']) }), { bizType: fields.bizType });
    void biz;
    if (!file) throw E.validation('请选择要上传的图片', [{ field: 'file', message: '请选择要上传的图片' }]);
    const { ext } = validateImageUpload(file.filename, file.buffer);
    const contentType = CONTENT_TYPE_BY_EXT[ext]!;
    const { key } = await deps.storage.save({ buffer: file.buffer, ext, contentType });
    void deps.secCheck.submitMedia(c.user.openid, key);
    const base = deps.config.PUBLIC_ASSET_BASE_URL.replace(/\/$/, '');
    return { key, url: `${base}/api/v1/assets/${key}`, contentType, fileSize: file.buffer.length };
  });

  // 公开读：既可读上传图片（uuid.ext），也可读预置精选图库（curated/<file>）
  reg('get', '/assets/{key}', { auth: 'public', raw: true, alias: ['/assets/curated/:file'] }, async (c) => {
    const params = c.req.params as Record<string, string>;
    const key = params.file !== undefined ? `curated/${params.file}` : (params.key ?? '');
    const reply = c.reply;
    const send = (buf: Buffer, contentType: string) => {
      reply
        .header('content-type', contentType)
        .header('cache-control', 'public, max-age=86400')
        .header('x-content-type-options', 'nosniff')
        .header('content-security-policy', "default-src 'none'; style-src 'unsafe-inline'; sandbox")
        .send(buf);
    };
    if (key.startsWith('curated/') || key === 'curated') {
      const name = key.slice('curated/'.length);
      if (!CURATED_NAME_RE.test(name)) throw E.notFound('图片不存在');
      const p = resolve(join(CURATED_DIR, name));
      if (!p.startsWith(CURATED_DIR + sep)) throw E.notFound('图片不存在');
      try {
        send(await fs.readFile(p), CONTENT_TYPE_BY_EXT[extname(name)] ?? 'application/octet-stream');
        return;
      } catch {
        throw E.notFound('图片不存在');
      }
    }
    const obj = await deps.storage.read(key);
    if (!obj) throw E.notFound('图片不存在');
    send(obj.buffer, obj.contentType);
  });
}
