import { z } from 'zod';
import { inventoryStatusEnum, storageCategoryEnum, mealTypeEnum, dateStr } from './common';

export const InventoryBatchSchema = z.object({
  rawNames: z.string({ error: '请输入至少一个食材名称' }).trim().min(1, '请输入至少一个食材名称').max(300, '一次最多录入 300 字'),
  category: storageCategoryEnum,
  status: inventoryStatusEnum.optional(),
  noteTag: z.string().max(30, '备注最多 30 字').optional(),
});

export const InventoryPatchSchema = z.object({
  status: inventoryStatusEnum.optional(),
  category: storageCategoryEnum.optional(),
  noteTag: z.string().max(30, '备注最多 30 字').optional(),
  expectedVersion: z.number({ error: '缺少 expectedVersion' }).int(),
});

export const RecognizeSchema = z.object({
  imageUrls: z.array(z.string().min(1).max(512), { error: '请至少上传 1 张图片' }).min(1, '请至少上传 1 张图片').max(5, '最多上传 5 张图片'),
});

export const ConfirmRecognizedSchema = z.object({
  items: z
    .array(
      z.object({
        displayName: z.string({ error: '食材名称不能为空' }).trim().min(1, '食材名称不能为空').max(20, '食材名称最多 20 字'),
        category: storageCategoryEnum,
        noteTag: z.string().max(30, '备注最多 30 字').optional(),
      }),
      { error: '请至少勾选一项食材后再确认入库' },
    )
    .min(1, '请至少勾选一项食材后再确认入库'),
});

export const GroceryQuerySchema = z.object({
  scope: z.enum(['TOMORROW', 'NEXT_3_DAYS', 'THIS_WEEK', 'CUSTOM']).optional(),
  startDate: dateStr.optional(),
  endDate: dateStr.optional(),
});

export const ManualItemSchema = z.object({
  name: z.string({ error: '请输入物品名称' }).trim().min(1, '请输入物品名称').max(30, '名称最多 30 字'),
  category: storageCategoryEnum.optional(),
  isOverride: z.boolean().optional(),
});

export const MarkPurchasedSchema = z.object({
  items: z
    .array(
      z.object({
        stdName: z.string().trim().min(1).max(32),
        displayName: z.string().trim().min(1).max(64),
        category: storageCategoryEnum,
        manualItemId: z.number().int().positive().nullable().optional(),
      }),
    )
    .min(1, '请至少选择 1 项'),
});

export const FridgeRecommendSchema = z.object({
  ingredientNames: z.array(z.string().trim().min(1).max(32), { error: '请至少选择一种食材' }).min(1, '请至少选择一种食材').max(40),
  scope: z.enum(['SINGLE_MEAL', 'TOMORROW_FULL_DAY', 'TONIGHT_DINNER_WITH_ADULT']),
  targetMealType: mealTypeEnum.nullable().optional(),
});

const AdoptSlot = z.object({
  mealType: mealTypeEnum,
  babyRecipeIds: z.array(z.number().int().positive()).min(1, '请至少选择一道宝宝菜'),
  adultRecipeIds: z.array(z.number().int().positive()).optional(),
  adultIncludeStaple: z.boolean().optional(),
});

/** 单餐：mealType + babyRecipeIds；全天多餐：mealSlots 非空（单事务原子写入） */
export const FridgeAdoptSchema = z
  .object({
    planDate: dateStr,
    mealType: mealTypeEnum.nullable().optional(),
    babyRecipeIds: z.array(z.number().int().positive()).optional(),
    adultRecipeIds: z.array(z.number().int().positive()).optional(),
    adultIncludeStaple: z.boolean().optional(),
    mealSlots: z.array(AdoptSlot).max(5, '全天最多 5 个餐次').optional(),
  })
  .superRefine((v, ctx) => {
    if (v.mealSlots && v.mealSlots.length > 0) {
      const types = v.mealSlots.map((s) => s.mealType);
      if (new Set(types).size !== types.length) ctx.addIssue({ code: 'custom', path: ['mealSlots'], message: '餐次不能重复' });
    } else {
      if (!v.mealType) ctx.addIssue({ code: 'custom', path: ['mealType'], message: '请选择餐次' });
      if (!v.babyRecipeIds || v.babyRecipeIds.length === 0) ctx.addIssue({ code: 'custom', path: ['babyRecipeIds'], message: '请至少选择一道宝宝菜' });
    }
  });

export const MenuGenerateSchema = z.object({
  startDate: dateStr,
  days: z.number({ error: '排餐天数需在 1–14 之间' }).int().min(1, '排餐天数需在 1–14 之间').max(14, '排餐天数需在 1–14 之间'),
  preferInventory: z.boolean().optional(),
  overwriteMode: z.enum(['ASK', 'FILL_EMPTY', 'OVERWRITE_ALL']).optional(),
  adultDinerCountOverride: z.number().int().min(1).max(8).nullable().optional(),
  adultDishCountRuleOverride: z.enum(['1', '2', '2_3', '3', '4']).nullable().optional(),
  adultIncludeStapleOverride: z.boolean().nullable().optional(),
});

export const SwapDishSchema = z.object({ newRecipeId: z.number().int().positive(), expectedVersion: z.number().int() });
export const SwapWholeSchema = z.object({ expectedVersion: z.number().int() });
export const NlPreviewSchema = z.object({
  instruction: z.string({ error: '请输入想调整的内容，例如「明晚大人不想吃主食，宝宝鱼换成牛肉」' }).trim().min(2, '请输入想调整的内容，例如「明晚大人不想吃主食，宝宝鱼换成牛肉」').max(200, '最多 200 字'),
  contextDate: dateStr.nullable().optional(),
});
export const NlApplySchema = z.object({ previewToken: z.string().min(10) });

export const RangeQuerySchema = z.object({ startDate: dateStr, endDate: dateStr });

export const ReminderUpdateSchema = z.object({
  dailyEnabled: z.boolean(),
  dailyTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, '时间格式应为 HH:mm'),
  weeklyEnabled: z.boolean(),
  weeklyDayOfWeek: z.number().int().min(1, '请选择周一至周日').max(7, '请选择周一至周日'),
  weeklyTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, '时间格式应为 HH:mm'),
});
export const SubscribeAckSchema = z.object({ types: z.array(z.enum(['DAILY_SYNC', 'WEEKLY_PLAN'])).min(1, '请选择订阅类型') });
