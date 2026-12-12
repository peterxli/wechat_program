import type { AppDeps, Logger } from '../context';
import { hhmmIn, isoWeekday, todayIn, toDbDate, type DateStr } from '../lib/date';

export function reminderDto(deps: Pick<AppDeps, 'config'>, r: { dailyEnabled: boolean; dailyTime: string; dailyQuota: number; weeklyEnabled: boolean; weeklyDayOfWeek: number; weeklyTime: string; weeklyQuota: number }) {
  return {
    dailyEnabled: r.dailyEnabled,
    dailyTime: r.dailyTime,
    dailyQuota: r.dailyQuota,
    weeklyEnabled: r.weeklyEnabled,
    weeklyDayOfWeek: r.weeklyDayOfWeek,
    weeklyTime: r.weeklyTime,
    weeklyQuota: r.weeklyQuota,
    dailyTemplateConfigured: !!deps.config.WECHAT_SUB_TEMPLATE_DAILY_SYNC,
    weeklyTemplateConfigured: !!deps.config.WECHAT_SUB_TEMPLATE_WEEKLY_PLAN,
  };
}

export async function getOrCreateReminder(deps: AppDeps, familyId: bigint, userId: bigint) {
  const existing = await deps.db.reminderSetting.findUnique({ where: { familyId_userId: { familyId, userId } } });
  if (existing) return existing;
  try {
    return await deps.db.reminderSetting.create({ data: { familyId, userId } });
  } catch {
    return deps.db.reminderSetting.findUniqueOrThrow({ where: { familyId_userId: { familyId, userId } } });
  }
}

/**
 * D7 定时提醒调度：每分钟检查到点且仍有一次性订阅额度的用户，推送并扣减额度。
 * 未配置模板 ID 时静默跳过（优雅降级，不报错、不扣额度）。
 */
export async function runDueReminders(deps: AppDeps, now: Date = deps.clock()): Promise<{ sent: number; skipped: number }> {
  const tz = deps.config.APP_TIMEZONE;
  const today: DateStr = todayIn(tz, now);
  const hhmm = hhmmIn(tz, now);
  const dow = isoWeekday(today);
  let sent = 0;
  let skipped = 0;
  const jobs: Array<{ kind: 'daily' | 'weekly'; template: string; page: string; title: string }> = [
    { kind: 'daily', template: deps.config.WECHAT_SUB_TEMPLATE_DAILY_SYNC, page: 'pages/menu/index', title: '晚间同步库存、记录反馈并转发明日菜单' },
    { kind: 'weekly', template: deps.config.WECHAT_SUB_TEMPLATE_WEEKLY_PLAN, page: 'pages/review/index', title: '查看本周营养回顾并生成下周菜单' },
  ];
  for (const job of jobs) {
    if (!job.template) {
      skipped++;
      continue;
    }
    const rows =
      job.kind === 'daily'
        ? await deps.db.reminderSetting.findMany({ where: { dailyEnabled: true, dailyTime: hhmm, dailyQuota: { gt: 0 }, OR: [{ lastDailySentDate: null }, { lastDailySentDate: { lt: toDbDate(today) } }] }, include: { user: true } })
        : await deps.db.reminderSetting.findMany({ where: { weeklyEnabled: true, weeklyDayOfWeek: dow, weeklyTime: hhmm, weeklyQuota: { gt: 0 }, OR: [{ lastWeeklySentDate: null }, { lastWeeklySentDate: { lt: toDbDate(today) } }] }, include: { user: true } });
    for (const r of rows) {
      // 原子占位：同一天只发一次（多实例并发安全）
      const claimed = await deps.db.reminderSetting.updateMany({
        where:
          job.kind === 'daily'
            ? { id: r.id, dailyQuota: { gt: 0 }, OR: [{ lastDailySentDate: null }, { lastDailySentDate: { lt: toDbDate(today) } }] }
            : { id: r.id, weeklyQuota: { gt: 0 }, OR: [{ lastWeeklySentDate: null }, { lastWeeklySentDate: { lt: toDbDate(today) } }] },
        data: job.kind === 'daily' ? { dailyQuota: { decrement: 1 }, lastDailySentDate: toDbDate(today) } : { weeklyQuota: { decrement: 1 }, lastWeeklySentDate: toDbDate(today) },
      });
      if (claimed.count === 0) continue;
      try {
        const res = await deps.wechat.sendSubscribeMessage({
          openid: r.user.openid,
          templateId: job.template,
          page: job.page,
          data: { thing1: { value: job.kind === 'daily' ? '晚间同步提醒' : '每周规划提醒' }, thing2: { value: job.title.slice(0, 20) } },
        });
        if (res.ok) sent++;
        else skipped++;
      } catch (e) {
        deps.log.warn({ err: (e as Error).message }, '订阅消息发送失败');
        skipped++;
      }
    }
  }
  return { sent, skipped };
}

export function startReminderScheduler(deps: AppDeps, log: Logger): () => void {
  const timer = setInterval(() => {
    runDueReminders(deps).catch((e) => log.warn({ err: (e as Error).message }, '提醒调度异常'));
  }, 60_000);
  timer.unref();
  return () => clearInterval(timer);
}
