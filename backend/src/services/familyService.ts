import { randomBytes } from 'node:crypto';
import type { AppDeps, FamilyCtx, UserCtx } from '../context';
import { listMemberships } from '../auth';
import { SEASONING_STAGE_BY_AGE, stageRank, type DishCountRule, type FlavorTag, type SeasoningStage } from '../domain/constants';
import { E, type FieldErrorItem } from '../errors';
import { ageInMonths, ageLabel, fromDbDate, toDbDate, type DateStr } from '../lib/date';

export async function currentUserDto(deps: AppDeps, user: UserCtx, activeHeader?: string) {
  const row = await deps.db.user.findUniqueOrThrow({ where: { id: user.userId } });
  const memberships = await listMemberships(deps, user.userId);
  let active = memberships[0];
  if (activeHeader && /^\d{1,15}$/.test(activeHeader)) {
    const w = memberships.find((m) => m.familyId === BigInt(activeHeader));
    if (!w) throw E.forbiddenFamily();
    active = w;
  }
  const role = (active?.role ?? null) as 'ADMIN' | 'READONLY' | null;
  return {
    id: Number(row.id),
    nickname: row.nickname,
    avatarUrl: row.avatarUrl,
    activeFamilyId: active ? Number(active.familyId) : null,
    activeRole: role,
    elderReadonlyMode: role === 'READONLY',
    hasFamily: memberships.length > 0,
    families: memberships.map((m) => ({ familyId: Number(m.familyId), familyName: m.family.name, role: m.role as 'ADMIN' | 'READONLY', relationLabel: m.relationLabel })),
    reminderTemplates: {
      dailySyncTemplateId: deps.config.WECHAT_SUB_TEMPLATE_DAILY_SYNC,
      weeklyPlanTemplateId: deps.config.WECHAT_SUB_TEMPLATE_WEEKLY_PLAN,
    },
  };
}

const strArr = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);

export function babyDto(b: { id: bigint; nickname: string; birthDate: Date; seasoningStage: string; allergensJson: unknown; bannedIngredientsJson: unknown; hiddenIngredientsJson: unknown }, today: DateStr) {
  const months = ageInMonths(fromDbDate(b.birthDate), today);
  const recommended = SEASONING_STAGE_BY_AGE(months);
  const current = b.seasoningStage as SeasoningStage;
  return {
    id: Number(b.id),
    nickname: b.nickname,
    birthDate: fromDbDate(b.birthDate),
    ageMonths: months,
    ageLabel: ageLabel(months),
    seasoningStage: current,
    recommendedStage: recommended,
    shouldPromptStageUpgrade: stageRank(recommended) > stageRank(current),
    allergens: strArr(b.allergensJson),
    bannedIngredients: strArr(b.bannedIngredientsJson),
    hiddenIngredients: strArr(b.hiddenIngredientsJson),
  };
}

export async function familyDetailDto(deps: AppDeps, familyId: bigint, viewerRole: 'ADMIN' | 'READONLY', today: DateStr) {
  const [family, members, baby, adult, sub] = await Promise.all([
    deps.db.family.findUniqueOrThrow({ where: { id: familyId } }),
    deps.db.familyMember.findMany({ where: { familyId }, orderBy: [{ joinedAt: 'asc' }, { id: 'asc' }] }),
    deps.db.baby.findFirstOrThrow({ where: { familyId, isPrimary: true }, orderBy: { id: 'asc' } }),
    deps.db.adultPreference.findUnique({ where: { familyId } }),
    deps.db.familySubscription.findUnique({ where: { familyId } }),
  ]);
  const users = await deps.db.user.findMany({ where: { id: { in: members.map((m) => m.userId) } } });
  const uMap = new Map(users.map((u) => [u.id, u]));
  return {
    id: Number(family.id),
    name: family.name,
    myRole: viewerRole,
    elderReadonlyMode: viewerRole === 'READONLY',
    members: members.map((m) => ({
      id: Number(m.id),
      userId: Number(m.userId),
      nickname: uMap.get(m.userId)?.nickname ?? '家庭成员',
      avatarUrl: uMap.get(m.userId)?.avatarUrl ?? '',
      role: m.role as 'ADMIN' | 'READONLY',
      relationLabel: m.relationLabel,
      isCreator: m.userId === family.creatorUserId,
      joinedAt: m.joinedAt.toISOString(),
    })),
    baby: babyDto(baby, today),
    adultPreference: adultDto(adult),
    subscription: {
      planCode: (sub?.planCode ?? 'FREE_TRIAL') as 'FREE_TRIAL' | 'PRO_FAMILY',
      aiQuotaMonthly: sub?.aiQuotaMonthly ?? 9999,
      maxBabies: sub?.maxBabies ?? 3,
      expiredAt: sub?.expiredAt ? sub.expiredAt.toISOString() : null,
    },
  };
}

export function adultDto(a: { dinerCount: number; dishCountRule: string; includeStaple: boolean; flavorTagsJson: unknown; tabooIngredientsJson: unknown } | null) {
  return {
    dinerCount: a?.dinerCount ?? 2,
    dishCountRule: (a?.dishCountRule ?? '2_3') as DishCountRule,
    includeStaple: a?.includeStaple ?? false,
    flavorTags: strArr(a?.flavorTagsJson) as FlavorTag[],
    tabooIngredients: strArr(a?.tabooIngredientsJson),
  };
}

/** 标签归一化：同义词映射到标准名、去重；单个 1–15 字 */
export function normalizeTags(deps: AppDeps, tags: string[] | undefined): string[] {
  const out: string[] = [];
  for (const t of tags ?? []) {
    const name = t.trim();
    if (!name) continue;
    const r = deps.dict.resolve(name);
    const std = r.known ? r.stdName : name;
    if (!out.includes(std)) out.push(std);
  }
  return out;
}

const GROUP_LABEL = { allergens: '过敏原', banned: '绝对不吃', hidden: '不太爱吃' } as const;

/** 过敏原 / 绝对不吃 / 不太爱吃 三组互斥：同食材跨组重复 → 400 + 「已在『原分组』中，是否移动至当前分组？」 */
export function assertBabyListsExclusive(deps: AppDeps, lists: { allergens: string[]; banned: string[]; hidden: string[] }, fieldNames: { allergens: string; banned: string; hidden: string }) {
  const key = (s: string) => deps.dict.resolve(s).stdName || s;
  const owner = new Map<string, keyof typeof GROUP_LABEL>();
  const errors: FieldErrorItem[] = [];
  for (const g of ['allergens', 'banned', 'hidden'] as const) {
    for (const t of lists[g]) {
      const k = key(t);
      const prev = owner.get(k);
      if (prev && prev !== g) errors.push({ field: fieldNames[g], message: `「${t}」已在「${GROUP_LABEL[prev]}」中，是否移动至当前分组？` });
      else owner.set(k, g);
    }
  }
  if (errors.length) throw E.validation(errors[0]!.message, errors);
}

export function genInviteCode(): string {
  return randomBytes(5).toString('hex').toUpperCase();
}

export function genInviteToken(): string {
  return randomBytes(24).toString('hex');
}

export async function getFamilyOrThrow(deps: AppDeps, fam: FamilyCtx) {
  return deps.db.family.findUniqueOrThrow({ where: { id: fam.familyId } });
}

export { toDbDate };
