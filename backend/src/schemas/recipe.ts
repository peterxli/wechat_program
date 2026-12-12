import { z } from 'zod';
import { flavorTagEnum, imageSourceEnum, makerStyleEnum, mealTypeEnum, targetAudienceEnum, dinerTargetEnum } from './common';

export const RecipeUpsertSchema = z.object({
  name: z.string({ error: '请填写菜名' }).trim().min(1, '请填写菜名').max(30, '菜名最多 30 字'),
  imageUrl: z.string().max(512, '图片地址过长').optional(),
  imageSource: imageSourceEnum.optional(),
  targetAudience: targetAudienceEnum,
  mealTypes: z.array(mealTypeEnum, { error: '请选择适用餐次' }).min(1, '请选择适用餐次'),
  makerStyles: z.array(makerStyleEnum).optional(),
  flavorTags: z.array(flavorTagEnum).optional(),
  minAgeMonths: z.number().int().min(6, '最低月龄不能小于 6').max(72, '最低月龄不能大于 72').optional(),
  isFrozenSemi: z.boolean().optional(),
  supportsHiddenVeg: z.boolean().optional(),
  cookMinutes: z.number().int().min(1, '耗时至少 1 分钟').max(180, '耗时最多 180 分钟').optional(),
  ingredients: z
    .array(
      z.object({
        name: z.string({ error: '请填写食材名称' }).trim().min(1, '请填写食材名称').max(15, '食材名不能超过 15 字'),
        amount: z.string().max(32, '用量最多 32 字').optional(),
      }),
      { error: '请至少添加 1 项食材' },
    )
    .min(1, '请至少添加 1 项食材'),
  steps: z.string({ error: '请填写简易做法（至少 5 字）' }).trim().min(5, '请填写简易做法（至少 5 字）').max(500, '简易做法最多 500 字'),
  babyPrepNotes: z.string().max(200, '宝宝处理细节最多 200 字').optional(),
  isDraft: z.boolean().optional(),
});
export type RecipeUpsertInput = z.infer<typeof RecipeUpsertSchema>;

export const ImageMatchSchema = z.object({
  name: z.string({ error: '请填写菜名' }).trim().min(1, '请填写菜名').max(64),
  ingredients: z.array(z.string().max(32)).max(40).optional(),
});

export const ParseHistorySchema = z.object({
  rawText: z.string({ error: '请粘贴至少 10 字的历史菜单文本' }).min(10, '请粘贴至少 10 字的历史菜单文本').max(3000, '单次粘贴最多支持 3000 字，请分段导入'),
});

export const BatchImportSchema = z.object({
  conflictStrategy: z.enum(['OVERWRITE', 'SKIP']).optional(),
  items: z.array(RecipeUpsertSchema).min(1, '请至少选择 1 道菜').max(60, '单次最多导入 60 道菜'),
});

export const FeedbackSaveSchema = z.object({
  items: z
    .array(
      z.object({
        dishId: z.number().int().positive(),
        dinerTarget: dinerTargetEnum,
        rating: z.enum(['LOVED', 'NORMAL', 'REJECTED']),
        remark: z.string().max(120, '备注最多 120 字').optional(),
      }),
    )
    .min(1, '请至少评价一道菜'),
});
