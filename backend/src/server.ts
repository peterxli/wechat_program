import './lib/bigint';
import { buildApp } from './app';
import { loadConfig } from './config';
import { startReminderScheduler } from './services/reminderService';

async function main() {
  let config;
  try {
    config = loadConfig();
  } catch (e) {
    // 生产环境 + AUTH_MODE=devMock 等不安全配置：硬报错退出（不输出任何敏感值）
    console.error(`[startup] ${(e as Error).message}`);
    process.exit(1);
  }
  const { app, deps } = await buildApp({ config });
  const stopScheduler = config.REMINDER_SCHEDULER_ENABLED ? startReminderScheduler(deps, deps.log) : () => {};
  const shutdown = async (sig: string) => {
    app.log.info({ sig }, 'shutting down');
    stopScheduler();
    await app.close();
    process.exit(0);
  };
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('SIGINT', () => void shutdown('SIGINT'));
  await app.listen({ port: config.PORT, host: config.HOST });
  app.log.info({ authMode: config.AUTH_MODE, storageMode: config.STORAGE_MODE }, 'baby-menu backend started');
}

main().catch((e) => {
  console.error('[startup] 启动失败：', (e as Error).message);
  process.exit(1);
});
