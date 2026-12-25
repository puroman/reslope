import { z } from "zod";
import { assignable } from "@/lib/access/membership";
import { administrator, resolveAdmin, tokenAdmin } from "@/lib/admin";
import { assertPresentedBearerAlive, AuthError, EditForbiddenError } from "@/lib/auth";
import { assertSessionCurrent, currentSite } from "@/lib/authorized-commit";
import { describePermissions, requirePermission } from "@/lib/authz";
import { rbacQuery, rbacTransaction } from "@/lib/db";
import { BadRequestError } from "@/lib/errors";
import { assertNoGuestGrant, isGuestUser } from "@/lib/guest";
import { managementReason } from "@/lib/management-reason";
import { createId, type Row } from "@/lib/metadata-model";
import { isTokenSession } from "@/lib/publish-token";
import { checkRateLimit, clientKey } from "@/lib/ratelimit";
import { activeAdmins, memberRole, recordRbacAudit, requireTenantManager, serverManager, tenantActive } from "@/lib/rbac-access";
import type { RbacQuery } from "@/lib/rbac-store";
import { csrfSafe, resolveSession } from "@/lib/session";
import { canReadSite } from "@/lib/share";
import { auditor, personalTokenId, requirePeopleScope, requirePower } from "@/lib/token-powers";
import type { Session, Site } from "@/lib/types";

const identifier = z.string().min(1).max(200);
const resource = z.strictObject({ type: z.enum(["site", "tenant"]), id: identifier });
const subject = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("user"), id: identifier }),
  z.strictObject({ type: z.literal("tenant"), id: identifier }),
  z.strictObject({ type: z.literal("everyone") }),
]);
const revision = z.number().int().positive();
const grant = z.strictObject({ resource, subject, roleId: identifier });
const edit = z.strictObject({ roleId: identifier, expectedRevision: revision });
const revoke = z.strictObject({ expectedRevision: revision });
type Resource = z.infer<typeof resource>;
type Grant = z.infer<typeof grant>;

export function resourceFromRequest(request: Request) {
  const params = new URL(request.url).searchParams;
  return resource.parse({ type: params.get("resourceType"), id: params.get("resourceId") });
}

const MISSING = "Resource not found";
function reject(statusCode: 404 | 409, message = MISSING): never {
  throw Object.assign(new Error(message), { statusCode });
}

const liveSite = async (id: string) => (await currentSite(rbacQuery, id, false)) ?? reject(404);

async function authorize(request: Request, target: Resource, write?: { session: Session | null; admin: boolean }) {
  const session = write ? write.session : await resolveSession(request);
  if (target.type === "tenant") {
    await requireTenantManager(request, target.id, session);
    if (!await tenantActive(target.id)) reject(404);
    return { session, tenantId: target.id, site: null };
  }
  const site = await liveSite(target.id);
  const permission = write?.admin ? "site.admins.manage" : "site.members.manage";
  try {
    await requirePermission(request, site, permission, session, !write);
  } catch (error) {
    // Also when it was taken down: only its own address tells everybody that.
    if (error instanceof EditForbiddenError && !await canReadSite(request, site, session, false)) reject(404);
    throw error;
  }
  return { session, tenantId: site.tenantId, site };
}

const column = (target: Resource) => target.type === "site" ? "resource_site_id" : "resource_tenant_id";
function targetOf(row: Row): Resource {
  return { type: row.resource_type as Resource["type"], id: (row.resource_site_id ?? row.resource_tenant_id) as string };
}

function binding(row: Row) {
  const subjectId = row.subject_user_id || row.subject_tenant_id;
  return {
    id: row.id, resource: targetOf(row),
    subject: subjectId ? { type: row.subject_type, id: subjectId } : { type: row.subject_type },
    roleId: row.role_id, revision: Number(row.revision),
    createdAt: Number(row.created_at), updatedAt: Number(row.updated_at), subjectName: row.subject_name ?? null,
  };
}

/** 50 at once, and what the person looks for in `q`. */
export function page(request: Request) {
  const params = new URL(request.url).searchParams;
  const cursor = params.get("cursor");
  if (cursor !== null && !/^\d{1,6}$/.test(cursor)) throw new BadRequestError("Invalid cursor");
  const offset = Math.min(100000, Number(cursor));
  const search = (params.get("q") ?? "").slice(0, 100).replace(/[!%_]/g, "!$&");
  return { offset, term: "%" + search + "%", next: (rows: Row[]) => rows.length > 50 ? String(offset + 50) : null };
}

export async function listBindings(request: Request, target: Resource) {
  const { session, site } = await authorize(request, target);
  const admins = !site || !!(await describePermissions(request, site, session)).canManageAdmins;
  const { offset, next } = page(request);
  const rows = await rbacQuery(`SELECT b.*,COALESCE(u.display_name,u.email,t.name) AS subject_name FROM role_bindings b
     LEFT JOIN users u ON u.id=b.subject_user_id LEFT JOIN tenants t ON t.id=b.subject_tenant_id
     WHERE b.${column(target)}=$1 ORDER BY b.created_at,b.id LIMIT 51 OFFSET $2`, [target.id, offset]);
  const bindings = rows.slice(0, 50).map(row => ({ ...binding(row), canEdit: admins || row.role_id !== "site-admin" }));
  return { bindings, nextCursor: next(rows) };
}

async function canGrantAdmin(request: Request, site: Site, session: Session | null) {
  try {
    await requirePermission(request, site, "site.admins.manage", session, false);
    return true;
  } catch (error) {
    if (error instanceof EditForbiddenError) return false;
    throw error;
  }
}

export async function availableRoles(request: Request, target: Resource, subjectType: string) {
  const kind = z.enum(["user", "tenant", "everyone"]).parse(subjectType);
  const { session, site } = await authorize(request, target);
  const admins = !!site && kind !== "everyone" && await canGrantAdmin(request, site, session);
  const ids = assignable(target.type, kind, admins);
  const rows = await rbacQuery("SELECT role_id,permission_code FROM role_permissions ORDER BY permission_code");
  return { roles: ids.map(id => ({ id, permissions: rows.filter(row => row.role_id === id).map(row => row.permission_code) })) };
}

async function validateSubject(q: RbacQuery, tenant: string, site: Site | null, who: Grant["subject"]) {
  await assertNoGuestGrant(q, { ownerId: site?.ownerId ?? null }, who.type === "user" ? who.id : null);
  if (who.type === "user") {
    if (!await memberRole(tenant, who.id)) throw new BadRequestError("The user must be an active member of the resource tenant");
    if (site?.ownerId === who.id) throw new BadRequestError("Change ownership through ownership transfer");
  }
  if (who.type === "tenant" && who.id !== tenant) throw new BadRequestError("Only the resource tenant can be granted access");
  if (tenant === "anonymous") throw new BadRequestError("Claim the anonymous artifact before assigning roles");
}

async function existingGrant(q: RbacQuery, { resource, subject }: Grant) {
  const [row] = await q(`SELECT * FROM role_bindings WHERE ${column(resource)}=$1
    AND subject_type=$2 AND COALESCE(subject_user_id,subject_tenant_id,'')=$3`,
    [resource.id, subject.type, subject.type === "everyone" ? "" : subject.id]);
  return row;
}

async function insertGrant(q: RbacQuery, { resource, subject, roleId }: Grant, actor: string | null) {
  const [row] = await q(`INSERT INTO role_bindings(
    id,subject_type,subject_user_id,subject_tenant_id,resource_type,resource_tenant_id,resource_site_id,
    role_id,created_by,created_at,updated_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$10) RETURNING *`, [
    createId("binding"), subject.type, subject.type === "user" ? subject.id : null, subject.type === "tenant" ? subject.id : null,
    resource.type, resource.type === "tenant" ? resource.id : null, resource.type === "site" ? resource.id : null,
    roleId, actor, Date.now(),
  ]);
  return row;
}

/** Only its administrators learn that a role on a workspace exists. A token of theirs without the power is told so. */
async function hiddenRole(request: Request, session: Session | null, { resource_tenant_id: tenant }: Row) {
  if (tenant == null || await resolveAdmin(request, session)) return false;
  return !session || await memberRole(String(tenant), session.userId) !== "admin" && !await administrator(session.userId);
}

type Change = Grant | z.infer<typeof edit> | z.infer<typeof revoke>;
function parseChange(input: unknown, bindingId: string | undefined, remove: boolean): Change {
  if (!bindingId) return grant.parse(input);
  return remove ? revoke.parse(input) : edit.parse(input);
}

export async function mutateBinding(request: Request, input: unknown, bindingId?: string, remove = false) {
  if (!csrfSafe(request)) throw new AuthError("Cross-site request rejected");
  const session = await resolveSession(request);
  await assertPresentedBearerAlive(request, session);
  const actor = session?.userId ?? null;
  checkRateLimit(request, Date.now(), "authorization:" + (actor ?? clientKey(request)), 60, 60);
  const change = parseChange(input, bindingId, remove);
  return rbacTransaction(async q => {
    await assertSessionCurrent(q, session);
    const [old] = bindingId ? await q("SELECT * FROM role_bindings WHERE id=$1", [bindingId]) : [];
    if (bindingId && (!old || await hiddenRole(request, session, old))) reject(404);
    const target = "resource" in change ? change.resource : targetOf(old);
    const who = "subject" in change ? change.subject : {
      type: old.subject_type, id: old.subject_user_id ?? old.subject_tenant_id,
    } as Grant["subject"];
    const roleId = "roleId" in change ? change.roleId : old.role_id as string;
    const admin = roleId === "site-admin" || old?.role_id === "site-admin";
    const { tenantId, site } = await authorize(request, target, { session, admin });
    if ("expectedRevision" in change && change.expectedRevision !== Number(old.revision)) {
      reject(409, "Authorization changed; refresh before saving");
    }
    if (!assignable(target.type, who.type, true).includes(roleId)) {
      throw new BadRequestError("Invalid subject, resource or role combination");
    }
    const log = target.type === "tenant" ? await serverManager(request, tenantId, session) : null;
    let saved: Row | undefined;
    if (remove) {
      if (target.type === "tenant") {
        const admins = await activeAdmins(q, tenantId);
        if (admins.length === 1 && admins[0].user_id === old.subject_user_id) {
          throw new BadRequestError("Cannot remove the last active tenant administrator");
        }
      }
      await q("DELETE FROM role_bindings WHERE id=$1", [bindingId!]);
    } else {
      await validateSubject(q, tenantId, site, who);
      if ("resource" in change) {
        const duplicate = await existingGrant(q, change);
        if (duplicate && duplicate.role_id !== roleId) reject(409, "Authorization already exists; edit it instead");
        if (duplicate) return binding(duplicate);
        saved = await insertGrant(q, change, actor);
      } else {
        [saved] = await q("UPDATE role_bindings SET role_id=$1,revision=revision+1,updated_at=$2 WHERE id=$3 RETURNING *",
          [roleId, Date.now(), bindingId!]);
      }
    }
    const detail = { subject: who, roleId, bindingId: bindingId ?? saved?.id, managementReason: managementReason(request) };
    const action = remove ? "authorization.revoke" : "authorization.grant";
    await recordRbacAudit(q, tenantId, auditor(session), action, target.id, JSON.stringify(detail));
    await log?.(action, `${roleId} for ${"id" in who ? who.id : who.type}`);
    return saved ? binding(saved) : { ok: true };
  });
}

export async function authorizationSubjects(request: Request, target: Resource) {
  const { session, tenantId } = await authorize(request, target);
  if (session && (session.guest || await isGuestUser(session.userId))) {
    return { subjects: [], nextCursor: null };
  }
  if (new URL(request.url).searchParams.get("type") === "tenant") {
    return { subjects: await rbacQuery("SELECT id,name FROM tenants WHERE id=$1", [tenantId]) };
  }
  requirePeopleScope(session);
  const { term, offset, next } = page(request);
  const rows = await rbacQuery(`SELECT u.id,u.display_name,u.email FROM tenant_members m JOIN users u ON u.id=m.user_id
     WHERE m.tenant_id=$1 AND u.disabled_at IS NULL AND u.guest_since IS NULL
       AND (LOWER(COALESCE(u.display_name,'')) LIKE LOWER($2) ESCAPE '!'
         OR LOWER(COALESCE(u.email,'')) LIKE LOWER($2) ESCAPE '!')
     ORDER BY u.id LIMIT 51 OFFSET $3`, [tenantId, term, offset]);
  return { subjects: rows.slice(0, 50), nextCursor: next(rows) };
}

function manageable(tenant: boolean, platform: boolean, delegated: boolean) {
  if (platform) return "1=1";
  const manager = delegated ? "1=0" : `EXISTS(SELECT 1 FROM authorization_tenant_members m
    WHERE m.tenant_id=${tenant ? "r.id" : "r.tenant_id"} AND m.user_id=$2 AND m.role='admin')`;
  if (tenant) return manager;
  return `(r.owner_id=$2 AND EXISTS(SELECT 1 FROM tenant_members m WHERE m.tenant_id=r.tenant_id AND m.user_id=$2))
    OR EXISTS(SELECT 1 FROM authorization_site_members m WHERE m.site_id=r.id AND m.user_id=$2 AND m.role='admin')
    OR ${manager}`;
}

export async function authorizationResources(request: Request) {
  const session = await resolveSession(request);
  let platform = await resolveAdmin(request, session), delegated = !!session && isTokenSession(session);
  if (!session && !platform) throw new AuthError("Please sign in first");
  const tenant = new URL(request.url).searchParams.get("type") === "tenant";
  if (tenant && session && personalTokenId(session)) {
    platform = await tokenAdmin(session);
    if (!platform) delegated = !await requirePower(session, "workspaces", async () => true);
  }
  const { term, offset, next } = page(request);
  const select = tenant
    ? "SELECT r.id,r.name FROM tenants r WHERE r.disabled_at IS NULL AND r.id<>'anonymous' AND LOWER(r.name)"
    : `SELECT r.id,r.title AS name,r.slug,r.tenant_id FROM sites r WHERE r.deleted_at IS NULL
       AND EXISTS(SELECT 1 FROM tenants t WHERE t.id=r.tenant_id AND t.disabled_at IS NULL) AND LOWER(r.title)`;
  const filter = manageable(tenant, !!platform, delegated);
  const rows = await rbacQuery(`${select} LIKE LOWER($1) ESCAPE '!' AND CAST($2 AS TEXT) IS NOT NULL
    AND (${filter}) ORDER BY r.id LIMIT 51 OFFSET $3`, [term, session?.userId ?? "", offset]);
  return { resources: rows.slice(0, 50), nextCursor: next(rows) };
}

export async function authorizationSourcesByUser(site: string, users: string[]) {
  const grouped = new Map<string, Row[]>();
  if (!users.length) return grouped;
  const ids = users.map((_, i) => "$" + (i + 2));
  const rows = await rbacQuery(`SELECT user_id,binding_id,subject_type,role FROM authorization_site_members
    WHERE site_id=$1 AND user_id IN (${ids.join(",")})`, [site, ...users]);
  for (const { user_id, ...source } of rows) {
    const key = String(user_id);
    const group = grouped.get(key);
    if (group) group.push(source);
    else grouped.set(key, [source]);
  }
  return grouped;
}

export async function effectiveAuthorization(request: Request, target: Resource) {
  const session = await resolveSession(request);
  if (target.type === "tenant") return { role: session ? await memberRole(target.id, session.userId) : null };
  const site = await liveSite(target.id);
  if (!await canReadSite(request, site, session)) reject(404);
  const sources = session ? (await authorizationSourcesByUser(site.id, [session.userId])).get(session.userId) ?? [] : [];
  return { permissions: await describePermissions(request, site, session), sources };
}
