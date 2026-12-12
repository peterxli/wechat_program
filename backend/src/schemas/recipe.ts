import { z } from 'zod';
import { flavorTagEnum, imageSourceEnum, makerStyleEnum, mealTypeEnum, targetAudienceEnum, dinerTargetEnum } from './common';

/**
 * 条件校验（OpenAPI v1.0.1）：
 * - isDraft=false（默认）：ingredients ≥ 1 且 steps 5–500 字；
 * - isDraft=true（待补全草稿）：允许 ingredients=[] 与 steps=""（0–500 字），不参与自动排餐。
 */
export const RecipeUpsertSchema = z
  .object({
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
      .default([]),
    steps: z.string({ error: '请填写简易做法（至少 5 字）' }).trim().max(500, '简易做法最多 500 字').default(''),
    babyPrepNotes: z.string().max(200, '宝宝处理细节最多 200 字').optional(),
    isDraft: z.boolean().optional(),
  })
  .superRefine((v, ctx) => {
    if (v.isDraft) return;
    if (v.ingredients.length < 1) ctx.addIssue({ code: 'custom', path: ['ingredients'], message: '请至少添加 1 项食材' });
    if (v.steps.length < 5) ctx.addIssue({ code: 'custom', path: ['steps'], message: '请填写简易做法（至少 5 字）' });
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

export const AssetBase64Schema = z.object({
  bizType: z.enum(['RECIPE_PHOTO', 'SAM_ORDER_IMAGE', 'AVATAR'], { error: 'bizType 不合法' }),
  filename: z.string({ error: '请提供文件名' }).trim().min(1, '请提供文件名').max(128, '文件名最多 128 字'),
  contentType: z.enum(['image/jpeg', 'image/png', 'image/webp', 'image/gif'], { error: '仅支持 jpeg / png / webp / gif 图片' }),
  base64Data: z.string({ error: '缺少 base64Data' }).min(1, '缺少 base64Data'),
});

export const MenuAddRecipeSchema = z.object({
  recipeId: z.number({ error: '缺少 recipeId' }).int().positive(),
  planDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, '日期格式应为 YYYY-MM-DD'),
  mealType: mealTypeEnum,
  dinerTarget: dinerTargetEnum,
});
