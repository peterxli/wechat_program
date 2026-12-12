import type { RouteRegistrar } from '../app';
import { resolveUser } from '../auth';
import type { AppDeps } from '../context';
import { E } from '../errors';
import { parseWith } from '../http';
import { currentUserDto } from '../services/familyService';
import { UserProfileUpdateSchema, WxLoginSchema } from '../schemas/family';

export function registerAuth(reg: RouteRegistrar, deps: AppDeps) {
  // jwt 模式：code 换 token；wechatCloudHeader / devMock：返回当前可信身份（token 为空）
  reg('post', '/auth/wx-login', { auth: 'public' }, async (c) => {
    const body = parseWith(WxLoginSchema, c.req.body);
    let identity;
    let token = '';
    let expiresAt = deps.clock();
    if (deps.auth.login) {
      const r = await deps.auth.login({ code: body.code });
      identity = r.identity;
      token = r.token;
      expiresAt = r.expiresAt;
    } else {
      identity = await deps.auth.authenticate(c.req);
      if (!identity) throw E.unauthorized();
    }
    await deps.secCheck.checkText(identity.openid, body.nickname);
    // 幂等建档（昵称/头像仅在首次或空值时落库）
    let u = await deps.db.user.findUnique({ where: { openid: identity.openid } });
    if (!u) {
      u = await deps.db.user.create({
        data: {
          openid: identity.openid,
          unionid: identity.unionid ?? null,
          ...(body.nickname || identity.nickname ? { nickname: (body.nickname ?? identity.nickname)!.slice(0, 64) } : {}),
          ...(body.avatarUrl ? { avatarUrl: body.avatarUrl } : {}),
        },
      });
    } else if ((body.nickname && u.nickname === '家庭成员') || (body.avatarUrl && !u.avatarUrl)) {
      u = await deps.db.user.update({
        where: { id: u.id },
        data: {
          ...(body.nickname && u.nickname === '家庭成员' ? { nickname: body.nickname } : {}),
          ...(body.avatarUrl && !u.avatarUrl ? { avatarUrl: body.avatarUrl } : {}),
        },
      });
    }
    const user = await currentUserDto(deps, { userId: u.id, openid: u.openid, nickname: u.nickname });
    return { token, expiresAt: expiresAt.toISOString(), user };
  });

  reg('get', '/auth/me', { auth: 'user' }, async (c) => {
    const hdr = c.req.headers['x-family-id'];
    return currentUserDto(deps, c.user, Array.isArray(hdr) ? hdr[0] : hdr);
  });

  reg('put', '/auth/profile', { auth: 'user' }, async (c) => {
    const body = parseWith(UserProfileUpdateSchema, c.req.body);
    await deps.secCheck.checkText(c.user.openid, body.nickname);
    await deps.db.user.update({
      where: { id: c.user.userId },
      data: { ...(body.nickname !== undefined ? { nickname: body.nickname } : {}), ...(body.avatarUrl !== undefined ? { avatarUrl: body.avatarUrl } : {}) },
    });
    const hdr = c.req.headers['x-family-id'];
    return currentUserDto(deps, c.user, Array.isArray(hdr) ? hdr[0] : hdr);
  });
}

export { resolveUser };
