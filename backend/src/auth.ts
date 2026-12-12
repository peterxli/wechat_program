import type { FastifyRequest } from 'fastify';
import type { AppDeps, FamilyCtx, UserCtx } from './context';
import { E } from './errors';
import type { FamilyRole } from './domain/constants';

export async function resolveUser(deps: AppDeps, req: FastifyRequest): Promise<UserCtx> {
  const identity = await deps.auth.authenticate(req);
  if (!identity) throw E.unauthorized();
  // 幂等建档：首次出现的 openid 自动创建 users 记录
  let u = await deps.db.user.findUnique({ where: { openid: identity.openid } });
  if (!u) {
    try {
      u = await deps.db.user.create({
        data: { openid: identity.openid, unionid: identity.unionid ?? null, ...(identity.nickname ? { nickname: identity.nickname } : {}) },
      });
    } catch {
      // 并发首次请求：唯一键冲突后回读
      u = await deps.db.user.findUnique({ where: { openid: identity.openid } });
      if (!u) throw E.unauthorized();
    }
  } else if (identity.unionid && !u.unionid) {
    u = await deps.db.user.update({ where: { id: u.id }, data: { unionid: identity.unionid } });
  }
  return { userId: u.id, openid: u.openid, nickname: u.nickname };
}

export async function listMemberships(deps: AppDeps, userId: bigint) {
  return deps.db.familyMember.findMany({
    where: { userId },
    include: { family: true },
    orderBy: [{ joinedAt: 'desc' }, { id: 'desc' }],
  });
}

/** 解析当前活跃家庭（默认最近加入；可用 X-Family-Id 指定，非成员一律 403 FORBIDDEN_FAMILY）。 */
export async function resolveFamily(deps: AppDeps, user: UserCtx, req: FastifyRequest): Promise<FamilyCtx> {
  const memberships = await listMemberships(deps, user.userId);
  const hdr = req.headers['x-family-id'];
  const want = Array.isArray(hdr) ? hdr[0] : hdr;
  let m: (typeof memberships)[number] | undefined = memberships[0];
  if (want !== undefined && want !== '') {
    if (!/^\d{1,15}$/.test(want)) throw E.forbiddenFamily('X-Family-Id 不合法');
    m = memberships.find((x) => x.familyId === BigInt(want));
    if (!m) throw E.forbiddenFamily();
  }
  if (!m) throw E.forbiddenFamily('请先创建或加入家庭');
  return { ...user, familyId: m.familyId, memberId: m.id, role: m.role as FamilyRole };
}
