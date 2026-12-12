export interface FieldErrorItem {
  field: string;
  message: string;
}

export class AppError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    public readonly extra: { fieldErrors?: FieldErrorItem[]; data?: unknown; top?: Record<string, unknown> } = {},
  ) {
    super(message);
    this.name = 'AppError';
  }
}

export const E = {
  validation: (message: string, fieldErrors: FieldErrorItem[] = []) =>
    new AppError(400, 'VALIDATION_ERROR', message, { fieldErrors }),
  unauthorized: (message = '未登录或登录已过期') => new AppError(401, 'UNAUTHORIZED', message),
  forbiddenRole: (message = '只读成员无权执行该操作') => new AppError(403, 'FORBIDDEN_ROLE', message),
  forbiddenFamily: (message = '无权访问其他家庭的数据') => new AppError(403, 'FORBIDDEN_FAMILY', message),
  notFound: (message = '资源不存在') => new AppError(404, 'NOT_FOUND', message),
  conflictRefreshed: (latestData: unknown, message = '家人刚刚更新了内容，已为你刷新到最新版本') =>
    new AppError(409, 'CONFLICT_REFRESHED', message, { data: { latestData }, top: { latestData } }),
  needOverwriteConfirm: (conflictDates: string[]) =>
    new AppError(409, 'NEED_OVERWRITE_CONFIRM', `${conflictDates[0]} 等日期已有排餐，是否重新生成覆盖？也可仅填充空白日期。`, {
      data: { conflictDates },
      top: { conflictDates },
    }),
  bad: (code: string, message: string, status = 400) => new AppError(status, code, message),
};
