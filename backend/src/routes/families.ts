import type { RouteRegistrar } from '../app';
import type { AppDeps } from '../context';
import { E } from '../errors';
import { parseId, parseWith } from '../http';
import { toDbDate } from '../lib/date';
import {
  AdultPreferenceSchema,
  BabyProfileUpdateSchema,
  FamilyCreateSchema,
  FamilyInviteCreateSchema,
  FamilyJoinSchema,
  FamilyNameSchema,
  MemberUpdateSchema,
  ResolveConflictsSchema,
} from '../schemas/family';
import {
  adultDto,
  assertBabyListsExclusive,
  babyDto,
  familyDetailDto,
  genInviteCode,
  genInviteToken,
  normalizeTags,
} from '../services/familyService';
import { resolveConflicts, scanConflicts } from '../services/menuEdit';

export function registerFamilies(reg: RouteRegistrar, deps: AppDeps) {
  reg('post', '/families', { auth: 'user', status: 201 }, async (c) => {
    const b = parseWith(FamilyCreateSchema, c.req.body);
    const lists = {
      allergens: normalizeTags(deps, b.allergens),
      banned: normalizeTags(deps, b.bannedIngredients),
      hidden: normalizeTags(deps, b.hiddenIngredients),
    };
    assertBabyListsExclusive(deps, lists, { allergens: 'allergens', banned: 'bannedIngredients', hidden: 'hiddenIngredients' });
    if (b.babyBirthDate > c.today) throw E.validation('请选择正确的宝宝出生日期', [{ field: 'babyBirthDate', message: '请选择正确的宝宝出生日期' }]);
    const familyName = b.familyName?.trim() || `${b.babyNickname}的家`;
    await deps.secCheck.checkText(c.user.openid, familyName, b.babyNickname, b.creatorRelationLabel);
    const familyId = await deps.db.$transaction(async (tx) => {
      const f = await tx.family.create({ data: { name: familyName, creatorUserId: c.user.userId, inviteCode: genInviteCode() } });
      await tx.familyMember.create({ data: { familyId: f.id, userId: c.user.userId, role: 'ADMIN', relationLabel: b.creatorRelationLabel?.trim() || '妈妈' } });
      await tx.baby.create({
        data: {
          familyId: f.id,
          nickname: b.babyNickname,
          birthDate: toDbDate(b.babyBirthDate),
          seasoningStage: b.seasoningStage,
          allergensJson: lists.allergens,
          bannedIngredientsJson: lists.banned,
          hiddenIngredientsJson: lists.hidden,
          isPrimary: true,
        },
      });
      await tx.adultPreference.create({
        data: {
          familyId: f.id,
          dinerCount: b.adultDinerCount ?? 2,
          dishCountRule: b.adultDishCountRule ?? '2_3',
          includeStaple: b.adultIncludeStaple ?? false,
          flavorTagsJson: b.adultFlavorTags ?? [],
          tabooIngredientsJson: normalizeTags(deps, b.adultTabooIngredients),
        },
      });
      await tx.familySubscription.create({ data: { familyId: f.id } });
      return f.id;
    });
    return familyDetailDto(deps, familyId, 'ADMIN', c.today);
  });

  reg('get', '/families/current', { auth: 'member' }, async (c) => familyDetailDto(deps, c.family.familyId, c.family.role, c.today));

  reg('put', '/families/current', { auth: 'admin' }, async (c) => {
    const b = parseWith(FamilyNameSchema, c.req.body);
    await deps.secCheck.checkText(c.user.openid, b.name);
    await deps.db.family.update({ where: { id: c.family.familyId }, data: { name: b.name } });
    return familyDetailDto(deps, c.family.familyId, c.family.role, c.today);
  });

  reg('post', '/families/current/invites', { auth: 'admin', status: 201 }, async (c) => {
    const b = parseWith(FamilyInviteCreateSchema, c.req.body);
    const family = await deps.db.family.findUniqueOrThrow({ where: { id: c.family.familyId } });
    const token = genInviteToken();
    const expiresAt = new Date(c.now.getTime() + 7 * 24 * 3600 * 1000);
    await deps.db.familyInvite.create({
      data: { familyId: family.id, token, targetRole: b.targetRole, relationLabel: b.relationLabel, createdBy: c.user.userId, expiresAt },
    });
    return {
      token,
      familyName: family.name,
      targetRole: b.targetRole,
      relationLabel: b.relationLabel,
      expiresAt: expiresAt.toISOString(),
      sharePath: `/pages/onboarding/index?inviteToken=${token}`,
    };
  });

  reg('post', '/families/join', { auth: 'user' }, async (c) => {
    const b = parseWith(FamilyJoinSchema, c.req.body);
    const inv = await deps.db.familyInvite.findUnique({ where: { token: b.token } });
    if (!inv) throw E.bad('INVITE_INVALID', '邀请凭证无效，请联系家人重新发送');
    const existing = await deps.db.familyMember.findUnique({ where: { familyId_userId: { familyId: inv.familyId, userId: c.user.userId } } });
    if (existing) return familyDetailDto(deps, inv.familyId, existing.role as 'ADMIN' | 'READONLY', c.today);
    if (inv.usedBy !== null || inv.expiresAt.getTime() <= c.now.getTime()) throw E.bad('INVITE_EXPIRED', '邀请已过期或已被使用，请联系家人重新发送', 410);
    await deps.db.$transaction(async (tx) => {
      // 原子占用：同一邀请仅可被一人使用
      const claimed = await tx.familyInvite.updateMany({ where: { id: inv.id, usedBy: null }, data: { usedBy: c.user.userId, usedAt: c.now } });
      if (claimed.count === 0) throw E.bad('INVITE_EXPIRED', '邀请已过期或已被使用，请联系家人重新发送', 410);
      await tx.familyMember.create({ data: { familyId: inv.familyId, userId: c.user.userId, role: inv.targetRole, relationLabel: inv.relationLabel, joinedAt: c.now } });
    });
    return familyDetailDto(deps, inv.familyId, inv.targetRole as 'ADMIN' | 'READONLY', c.today);
  });

  const loadMember = async (c: { family: { familyId: bigint } }, rawId: unknown) => {
    const m = await deps.db.familyMember.findUnique({ where: { id: parseId(rawId, 'memberId') } });
    if (!m) throw E.notFound('成员不存在');
    if (m.familyId !== c.family.familyId) throw E.forbiddenFamily();
    return m;
  };

  reg('put', '/families/current/members/{memberId}', { auth: 'admin' }, async (c) => {
    const b = parseWith(MemberUpdateSchema, c.req.body);
    const m = await loadMember(c, (c.req.params as Record<string, string>).memberId);
    const family = await deps.db.family.findUniqueOrThrow({ where: { id: c.family.familyId } });
    const isCreator = family.creatorUserId === c.user.userId;
    if (b.role !== undefined && b.role !== m.role) {
      if (!isCreator) throw E.forbiddenRole('仅家庭创建者可调整成员角色');
      if (m.userId === family.creatorUserId) throw E.bad('CANNOT_CHANGE_CREATOR', '不能修改创建者的角色', 400);
    }
    await deps.secCheck.checkText(c.user.openid, b.relationLabel);
    const updated = await deps.db.familyMember.update({
      where: { id: m.id },
      data: { ...(b.role !== undefined ? { role: b.role } : {}), ...(b.relationLabel !== undefined ? { relationLabel: b.relationLabel } : {}) },
    });
    const u = await deps.db.user.findUniqueOrThrow({ where: { id: updated.userId } });
    return {
      id: Number(updated.id),
      userId: Number(updated.userId),
      nickname: u.nickname,
      avatarUrl: u.avatarUrl,
      role: updated.role as 'ADMIN' | 'READONLY',
      relationLabel: updated.relationLabel,
      isCreator: updated.userId === family.creatorUserId,
      joinedAt: updated.joinedAt.toISOString(),
    };
  });

  reg('delete', '/families/current/members/{memberId}', { auth: 'admin' }, async (c) => {
    const m = await loadMember(c, (c.req.params as Record<string, string>).memberId);
    const family = await deps.db.family.findUniqueOrThrow({ where: { id: c.family.familyId } });
    if (family.creatorUserId !== c.user.userId) throw E.forbiddenRole('仅家庭创建者可移除成员');
    if (m.userId === family.creatorUserId) throw E.bad('CANNOT_REMOVE_CREATOR', '创建者不能被移除', 400);
    await deps.db.familyMember.delete({ where: { id: m.id } });
    return null;
  });

  reg('put', '/families/current/baby', { auth: 'admin' }, async (c) => {
    const b = parseWith(BabyProfileUpdateSchema, c.req.body);
    const lists = { allergens: normalizeTags(deps, b.allergens), banned: normalizeTags(deps, b.bannedIngredients), hidden: normalizeTags(deps, b.hiddenIngredients) };
    assertBabyListsExclusive(deps, lists, { allergens: 'allergens', banned: 'bannedIngredients', hidden: 'hiddenIngredients' });
    if (b.birthDate > c.today) throw E.validation('请选择正确的宝宝出生日期', [{ field: 'birthDate', message: '请选择正确的宝宝出生日期' }]);
    await deps.secCheck.checkText(c.user.openid, b.nickname);
    const current = await deps.db.baby.findFirstOrThrow({ where: { familyId: c.family.familyId, isPrimary: true }, orderBy: { id: 'asc' } });
    const saved = await deps.db.baby.update({
      where: { id: current.id },
      data: {
        nickname: b.nickname,
        birthDate: toDbDate(b.birthDate),
        seasoningStage: b.seasoningStage,
        allergensJson: lists.allergens,
        bannedIngredientsJson: lists.banned,
        hiddenIngredientsJson: lists.hidden,
      },
    });
    // D6：保存后立即扫描 >= 今日 的未吃菜单，标红冲突菜
    const conflictingDishes = await scanConflicts(deps, c.family.familyId, c.today);
    return { baby: babyDto(saved, c.today), conflictingDishes };
  });

  reg('post', '/families/current/baby/resolve-conflicts', { auth: 'admin' }, async (c) => {
    const b = parseWith(ResolveConflictsSchema, c.req.body ?? {});
    return resolveConflicts(deps, c.family, b.dishIds, c.today);
  });

  reg('put', '/families/current/adult-preference', { auth: 'admin' }, async (c) => {
    const b = parseWith(AdultPreferenceSchema, c.req.body);
    const saved = await deps.db.adultPreference.upsert({
      where: { familyId: c.family.familyId },
      create: { familyId: c.family.familyId, dinerCount: b.dinerCount, dishCountRule: b.dishCountRule, includeStaple: b.includeStaple, flavorTagsJson: b.flavorTags, tabooIngredientsJson: normalizeTags(deps, b.tabooIngredients) },
      update: { dinerCount: b.dinerCount, dishCountRule: b.dishCountRule, includeStaple: b.includeStaple, flavorTagsJson: b.flavorTags, tabooIngredientsJson: normalizeTags(deps, b.tabooIngredients) },
    });
    return adultDto(saved);
  });
}
