import { z } from "zod";
import { adminChange, recordAdminAction, requireAdmin, requireAdminWrite, resolveAdmin, tokenAdmin, type AdminActor } from "@/lib/admin";
import { errorResponse, json } from "@/lib/api-http";
import { AuthError } from "@/lib/auth";
import { page } from "@/lib/authorization";
import { assertSessionCurrent } from "@/lib/authorized-commit";
import { rbacTransaction } from "@/lib/db";
import { getUser, getUserByVerifiedEmail } from "@/lib/db-accounts";
import * as records from "@/lib/db-organisations";
import { BadRequestError } from "@/lib/errors";
import { createId } from "@/lib/metadata-model";
import { checkEdit, checkMembershipChange, identifier, membership, register, setDefault, update } from "@/lib/organisations";
import { changeTenantMember, requireTenantManager, serverManager } from "@/lib/rbac-access";
import { csrfSafe, resolveSession } from "@/lib/session";
import { auditor } from "@/lib/token-powers";

type Route<Key extends string = "workspaceId"> = { params: Promise<Record<Key, string>> };
function endpoint<Args extends unknown[]>(run: (request: Request, ...args: Args) => Promise<unknown>, status = 200) {
  return async (request: Request, ...args: Args) => {
    try {
      const result = await run(request, ...args);
      return result instanceof Response ? result : json(result, status);
    } catch (error) { return errorResponse(error); }
  };
}

export const list = endpoint(async request => {
  const session = await resolveSession(request);
  if (await resolveAdmin(request, session) || await tokenAdmin(session)) return { tenants: await records.directory(null) };
  if (!session) throw new AuthError("Sign in to list workspaces");
  return { tenants: await records.directory(session.userId) };
});

export const availability = endpoint(async request => {
  await requireAdmin(request);
  const slug = identifier(new URL(request.url).searchParams.get("slug"));
  return { slug, available: await records.available(slug) };
});

function platformWrite<T>(request: Request, apply: (store: ReturnType<typeof records.changes>, actor: AdminActor) => Promise<T>): Promise<T> {
  return adminChange(request, (query, actor) => apply(records.changes(query, actor), actor));
}

export const create = endpoint(async request => {
  await requireAdminWrite(request);
  const input = z.strictObject({
    slug: z.unknown(), name: z.string().trim().min(1).max(100), adminEmail: z.string().optional(), adminUserId: z.string().optional(),
  }).parse(await request.json());
  const slug = identifier(input.slug), id = createId("tenant");
  return platformWrite(request, async (store, actor) => {
    const manager = input.adminEmail !== undefined ? await getUserByVerifiedEmail(input.adminEmail.trim())
      : input.adminUserId !== undefined ? await getUser(input.adminUserId) : null;
    if (!manager || manager.disabledAt) throw new BadRequestError("Select an active account to administer this workspace");
    const created = await register(store, id, slug, input.name, manager.id);
    await recordAdminAction(request, actor, "tenant.create", { kind: "tenant", id }, `${input.name} (${slug}), administered by ${manager.id}`);
    return created;
  });
}, 201);

export async function changeDefaultTenant(request: Request, user: string, tenant: string) {
  await requireAdminWrite(request);
  return platformWrite(request, (store, actor) => setDefault(store, user, tenant, Date.now,
    change => recordAdminAction(request, actor, "user.default_tenant.change", { kind: "user", id: user }, change)));
}

export const assign = endpoint(async (request, route: Route<"id">) => {
  await requireAdminWrite(request);
  const { tenantId } = z.strictObject({ tenantId: z.string().min(1).max(200) }).parse(await request.json());
  return changeDefaultTenant(request, (await route.params).id, tenantId);
});

function managed(read: (id: string, request: Request) => Promise<unknown>) {
  return endpoint(async (request, route: Route) => {
    const { workspaceId: tenantId } = await route.params;
    await requireTenantManager(request, tenantId);
    return read(tenantId, request);
  });
}
export const details = managed(id => records.details(id));
export const artifacts = managed(async (id, request) => {
  const { term, offset, next } = page(request), rows = await records.artifacts(id, term, offset);
  return { artifacts: rows.slice(0, 50), nextCursor: next(rows) };
});
export const members = managed(async id => ({ members: await records.members(id) }));

function requireOrigin(request: Request) {
  if (!csrfSafe(request)) throw new AuthError("Make this change from the workspace site");
}

export const edit = endpoint(async (request, route: Route) => {
  requireOrigin(request);
  const { workspaceId: tenantId } = await route.params;
  const session = await requireTenantManager(request, tenantId);
  const edit = z.strictObject({
    name: z.string().optional(), disabled: z.boolean().optional(), id: z.unknown().optional(), slug: z.unknown().optional(),
  }).parse(await request.json());
  await checkEdit(tenantId, edit, () => requireAdminWrite(request));
  return rbacTransaction(async query => {
    await assertSessionCurrent(query, session);
    await requireTenantManager(request, tenantId, session);
    const log = await serverManager(request, tenantId, session);
    // Only an administrator of the server may do this, also one who administers the workspace as well.
    const admin = edit.disabled === undefined ? null : await requireAdminWrite(request);
    return update(records.changes(query, auditor(session)), tenantId, edit, Date.now, change =>
      admin ? recordAdminAction(request, admin, "tenant.update", { kind: "tenant", id: tenantId }, change) : log("tenant.update", change));
  });
});

export const changeMember = endpoint(async (request, route: Route) => {
  requireOrigin(request);
  const { workspaceId: tenantId } = await route.params;
  const input = await request.json() ?? {};
  await requireTenantManager(request, tenantId);
  const byEmail = typeof input.email === "string";
  const expected = byEmail ? z.string().optional().parse(input.userId) : undefined;
  // Before the lookup, so that a request which cannot succeed says nothing about the account.
  const { role } = membership(byEmail ? input.email : input.userId, input.role);
  if (byEmail) checkMembershipChange("add", false, role === null);
  const account = byEmail ? async () => (await getUserByVerifiedEmail(input.email.trim(), expected))?.id : input.userId;
  const user = await changeTenantMember(request, tenantId, account, role, byEmail ? "add" : "change");
  if (user === null) return json({ code: "user_not_found", error: `No verified account matches that address${expected === undefined ? "" : " and ID"}` }, 404);
  return { ok: true, userId: user };
});
