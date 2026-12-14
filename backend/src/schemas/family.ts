import { z } from 'zod';
import { dateStr, dishCountRuleEnum, familyRoleEnum, flavorTagEnum, seasoningStageEnum, tagList } from './common';

export const WxLoginSchema = z.object({
  code: z.string({ error: '缺少微信登录 code' }).min(1, '缺少微信登录 code').max(256),
  nickname: z.string().max(64).optional(),
  avatarUrl: z.string().max(512).optional(),
});

export const UserProfileUpdateSchema = z.object({
  nickname: z.string().trim().min(1, '昵称不能为空').max(64, '昵称最多 64 字').optional(),
  avatarUrl: z.string().max(512, '头像地址过长').optional(),
});

const babyNickname = z.string({ error: '请填写宝宝昵称（最多 12 字）' }).trim().min(1, '请填写宝宝昵称（最多 12 字）').max(12, '请填写宝宝昵称（最多 12 字）');
// 出生日期不可晚于「今天」：依赖请求时钟（APP_TIMEZONE），在路由层校验
const birthDate = dateStr;

export const FamilyCreateSchema = z.object({
  familyName: z.string().trim().max(32, '家庭名称最多 32 字').optional(),
  creatorRelationLabel: z.string().trim().min(1, '请填写家庭称呼').max(16, '家庭称呼最多 16 字').optional(),
  babyNickname,
  babyBirthDate: birthDate,
  seasoningStage: seasoningStageEnum,
  allergens: tagList.optional(),
  bannedIngredients: tagList.optional(),
  hiddenIngredients: tagList.optional(),
  adultDinerCount: z.number().int().min(1, '请选择 1–8 人之间的晚餐人数').max(8, '请选择 1–8 人之间的晚餐人数').optional(),
  adultDishCountRule: dishCountRuleEnum.optional(),
  adultIncludeStaple: z.boolean().optional(),
  adultFlavorTags: z.array(flavorTagEnum).optional(),
  adultTabooIngredients: tagList.optional(),
});

export const FamilyNameSchema = z.object({
  name: z.string({ error: '请填写家庭名称' }).trim().min(1, '请填写家庭名称').max(32, '家庭名称最多 32 字'),
});

export const FamilyInviteCreateSchema = z.object({
  targetRole: familyRoleEnum,
  relationLabel: z.string({ error: '请填写称呼' }).trim().min(1, '请填写称呼').max(16, '称呼最多 16 字'),
});

export const FamilyJoinSchema = z.object({ token: z.string({ error: '缺少邀请凭证' }).min(1, '缺少邀请凭证').max(64) });

export const MemberUpdateSchema = z.object({
  role: familyRoleEnum.optional(),
  relationLabel: z.string().trim().min(1, '称呼不能为空').max(16, '称呼最多 16 字').optional(),
});

export const BabyProfileUpdateSchema = z.object({
  nickname: babyNickname,
  birthDate,
  seasoningStage: seasoningStageEnum,
  allergens: tagList,
  bannedIngredients: tagList,
  hiddenIngredients: tagList,
});

export const ResolveConflictsSchema = z.object({
  dishIds: z.array(z.number().int().positive()).optional(),
});

export const AdultPreferenceSchema = z.object({
  dinerCount: z.number({ error: '请选择 1–8 人之间的晚餐人数' }).int('请选择 1–8 人之间的晚餐人数').min(1, '请选择 1–8 人之间的晚餐人数').max(8, '请选择 1–8 人之间的晚餐人数'),
  dishCountRule: dishCountRuleEnum,
  includeStaple: z.boolean(),
  flavorTags: z.array(flavorTagEnum),
  tabooIngredients: tagList,
});
