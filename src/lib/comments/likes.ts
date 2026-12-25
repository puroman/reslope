import { assertPresentedBearerAlive } from "@/lib/auth";
import { assertSessionCurrent } from "@/lib/authorized-commit";
import { safeEqual, secret } from "@/lib/crypto";
import { rbacTransaction } from "@/lib/db";
import { SCOPE_WRITE } from "@/lib/delegation/scopes";
import { isSecureRequest, requestCookies } from "@/lib/http";
import { createId, toSite } from "@/lib/metadata-model";
import { checkRateLimit } from "@/lib/ratelimit";
import { nameColumn } from "@/lib/rbac-access";
import type { RbacQuery } from "@/lib/rbac-store";
import { csrfSafe, resolveSession } from "@/lib/session";
import { canReadVersion, readAccess, requestShareAccess, shareTokenFromRequest } from "@/lib/share";
import { cookie as serialize, day } from "@/lib/sign-in/cookies";
import type { Session, Site } from "@/lib/types";
import { createFingerprintCache, fail, fingerprint } from "./store";
import { commentSite } from "./viewer";

async function checkReader(request: Request, site: Site, session: Session | null) {
  const share = await requestShareAccess(request, site, session);
  if (!await canReadVersion(request, site, share?.versionId ?? site.currentVersionId, session))
    fail(404, "Site not found");
}

async function browserLike(q: RbacQuery, request: Request, issue: boolean) {
  const { current, lookup } = requestCookies(request);
  const { value, legacy } = lookup("like");
  const parts = /^([A-Za-z0-9_-]{32})\.([a-f0-9]{64})$/.exec(value ?? "");
  const cache = createFingerprintCache();
  const sign = (id: string) => fingerprint(q, { type: "like-cookie", id }, cache);
  let id = parts && safeEqual(parts[2], await sign(parts[1])) ? parts[1] : null;
  let cookie = null;
  if (issue && (!id || legacy)) {
    id ??= secret(24);
    cookie = serialize(isSecureRequest(request), current.like, `${id}.${await sign(id)}`, 180 * day);
  }
  const hash = id && await fingerprint(q, { type: "anonymous-like", id }, cache);
  return { hash, cookie };
}

async function recentLikes(q: RbacQuery, request: Request, site: Site, session: Session | null) {
  if (!session || shareTokenFromRequest(request)) return;
  const access = await readAccess(request, site, session, false);
  if (!access || access === "share") return;
  const rows = await q(
    `SELECT r.id, r.created_at, r.user_id, ${await nameColumn(session, site)} AS name, u.avatar_url FROM reactions r
     LEFT JOIN users u ON u.id=r.user_id WHERE r.site_id=$1 AND r.message_id IS NULL
     ORDER BY r.created_at DESC, r.id DESC LIMIT 100`, [site.id]);
  return rows.map(({ id, name, avatar_url, created_at, user_id }) => ({
    id: String(id), name: name == null ? null : String(name),
    avatar: avatar_url == null ? null : String(avatar_url), createdAt: Number(created_at), own: user_id === session.userId,
  }));
}

export async function siteLikes(request: Request, slug: string, liked?: boolean, includeActivity = false) {
  const session = await resolveSession(request);
  await assertPresentedBearerAlive(request, session);
  const initial = await commentSite(slug);
  await checkReader(request, initial, session);
  const writing = liked !== undefined;
  if (writing) {
    if (!csrfSafe(request)) fail(401, "Cross-site request rejected");
    checkRateLimit(request);
    if (session?.scopes && !session.scopes.includes(SCOPE_WRITE)) fail(403, "Write scope required");
  }

  return rbacTransaction(async q => {
    await assertSessionCurrent(q, session);
    const [row] = await q("SELECT * FROM sites WHERE id=$1 AND deleted_at IS NULL", [initial.id]);
    if (!row) return fail(404, "Site not found");
    const site = toSite(row);
    await checkReader(request, site, session);
    if (writing && site.takenDownAt) fail(403, "Site is unavailable");

    const { cookie, hash } = await browserLike(q, request, !session && writing);
    const userId = session?.userId ?? null;
    const key = userId ?? hash;
    const all = "FROM reactions WHERE site_id=$1 AND message_id IS NULL";
    const anonymous = all + " AND anonymous_actor_hash=$2";
    const mine = userId ? all + " AND user_id=$2" : anonymous;
    const add = () => q(
      `INSERT INTO reactions(id,site_id,message_id,kind,user_id,anonymous_actor_hash,created_at)
       VALUES($1,$2,NULL,'like',$3,$4,$5) ON CONFLICT DO NOTHING`,
      [createId("react"), site.id, userId, userId ? null : hash, Date.now()]);

    // A browser sign-in claims its anonymous like. A read-only token must leave it alone.
    if (userId && hash && (writing || !session?.scopes)) {
      const [previous] = await q("SELECT id " + anonymous, [site.id, hash]);
      if (previous) {
        await add();
        await q("DELETE " + anonymous, [site.id, hash]);
      }
    }
    if (writing && key) {
      if (liked) await add();
      else await q("DELETE " + mine, [site.id, key]);
    }
    const [total] = await q("SELECT count(*) AS count " + all, [site.id]);
    const [existing] = key ? await q("SELECT id " + mine, [site.id, key]) : [];
    const activity = includeActivity ? await recentLikes(q, request, site, session) : undefined;
    return { count: Number(total.count), liked: !!existing, activity, cookie };
  });
}
