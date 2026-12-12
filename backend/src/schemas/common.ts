import { z } from 'zod';
import {
  DISH_COUNT_RULES,
  FEEDBACK_RATINGS,
  FLAVOR_TAGS,
  IMAGE_SOURCES,
  INVENTORY_STATUSES,
  MAKER_STYLES,
  MEAL_TYPES,
  SEASONING_STAGES,
  STORAGE_CATEGORIES,
  TARGET_AUDIENCES,
  DINER_TARGETS,
  FAMILY_ROLES,
} from '../domain/constants';
import { dateStrSchema } from '../http';

export const dateStr = dateStrSchema();
export const mealTypeEnum = z.enum(MEAL_TYPES);
export const storageCategoryEnum = z.enum(STORAGE_CATEGORIES);
export const inventoryStatusEnum = z.enum(INVENTORY_STATUSES);
export const targetAudienceEnum = z.enum(TARGET_AUDIENCES);
export const makerStyleEnum = z.enum(MAKER_STYLES);
export const flavorTagEnum = z.enum(FLAVOR_TAGS);
export const dinerTargetEnum = z.enum(DINER_TARGETS);
export const feedbackRatingEnum = z.enum(FEEDBACK_RATINGS);
export const imageSourceEnum = z.enum(IMAGE_SOURCES);
export const seasoningStageEnum = z.enum(SEASONING_STAGES);
export const dishCountRuleEnum = z.enum(DISH_COUNT_RULES);
export const familyRoleEnum = z.enum(FAMILY_ROLES);

export const tagList = z.array(z.string().trim().min(1, '食材名不能为空').max(15, '食材名不能超过 15 字')).max(60, '标签数量过多');
