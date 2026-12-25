import { BadRequestError } from "./errors";

const reserved = (id: string) => id === "anonymous" || id === "init";

export function identifier(input: unknown) {
  const value = typeof input === "string" ? input.trim().toLowerCase() : "";
  if (reserved(value) || !/^[a-z][a-z0-9-]{1,62}$/.test(value)) {
    throw new BadRequestError("Choose an unreserved slug of 2 to 63 letters, digits or hyphens beginning with a letter");
  }
  return value;
}

export function membership(userId: unknown, role: unknown) {
  if (typeof userId !== "string" || (role !== "admin" && role !== "member" && role !== null)) {
    throw new BadRequestError("Select an account and specify admin, member or null");
  }
  return { userId, role } as const;
}

/** A stale edit must never create a membership or overwrite an existing role on addition. */
export function checkMembershipChange(action: "add" | "change", member: boolean, removing: boolean) {
  if (action === "add") {
    if (removing) throw new BadRequestError("Use the account ID to remove a member");
    if (member) throw Object.assign(new Error("This account is already a member. Change its role in the member list"), { statusCode: 409 });
  } else if (!member) {
    throw Object.assign(new Error("This account is no longer a member. Add it again first"), { statusCode: 404 });
  }
}

type Edit = { name?: string; disabled?: boolean; slug?: unknown; id?: unknown };
export async function checkEdit(tenant: string, edit: Edit, platformAccess: () => Promise<unknown>) {
  if (edit.id !== undefined || edit.slug !== undefined) throw new BadRequestError("Workspace IDs and slugs are permanent");
  if (edit.disabled && reserved(tenant)) throw new BadRequestError("Built-in workspaces must remain enabled");
  if (edit.disabled !== undefined) await platformAccess();
  if (edit.name !== undefined && (!edit.name.trim() || edit.name.length > 100)) {
    throw new BadRequestError("Enter a workspace name of 1 to 100 characters");
  }
}

export interface Changes {
  activeUser(id: string): Promise<boolean>;
  guest(id: string): Promise<boolean>;
  available(slug: string): Promise<boolean>;
  insert(id: string, name: string, slug: string): Promise<boolean>;
  join(id: string, user: string): Promise<boolean>;
  promote(id: string, user: string): Promise<void>;
  current(user: string): Promise<string | null | undefined>;
  active(id: string): Promise<boolean>;
  choose(user: string, id: string, at: number): Promise<void>;
  settings(id: string): Promise<{ name: unknown; disabled_at: unknown }>;
  rename(id: string, name: string): Promise<void>;
  disable(id: string, at: number | null): Promise<void>;
  audit(id: string, action: string, target: string, reason: string): Promise<void>;
}

export async function register(store: Changes, id: string, slug: string, name: string, manager: string) {
  if (!await store.activeUser(manager) || await store.guest(manager)) throw new BadRequestError("Choose an active, non-guest administrator");
  if (!await store.available(slug) || !await store.insert(id, name, slug)) {
    throw Object.assign(new Error("A workspace already uses that slug"), { statusCode: 409 });
  }
  if (!await store.join(id, manager)) throw new Error("Initial membership already exists");
  await store.promote(id, manager);
  await store.audit(id, "tenant.create", id, "created");
  return { id, slug };
}

export async function setDefault(store: Changes, user: string, tenantId: string, now: () => number,
  log: (change: string) => Promise<void>) {
  const previousTenantId = await store.current(user);
  if (previousTenantId === undefined) throw new BadRequestError("Unknown account");
  if (tenantId !== "init" && await store.guest(user)) throw new BadRequestError("Guests can only publish in the shared workspace");
  if (tenantId === "anonymous" || !await store.active(tenantId)) throw new BadRequestError("Select an enabled workspace for this account");
  // Changing the default keeps old memberships, roles and published sites in place.
  const membershipAdded = await store.join(tenantId, user);
  const result = { tenantId, membershipAdded };
  if (previousTenantId !== tenantId || membershipAdded) {
    await store.choose(user, tenantId, now());
    await store.audit(tenantId, "user.default_tenant.change", user, JSON.stringify({ previousTenantId, ...result }));
    await log(`${previousTenantId ?? "none"} to ${tenantId}${membershipAdded ? ", joined as a member" : ""}`);
  }
  return result;
}

export async function update(store: Changes, id: string, edit: Edit, now: () => number, log: (change: string) => Promise<void>) {
  const before = await store.settings(id);
  if (edit.name !== undefined) await store.rename(id, edit.name.trim());
  if (edit.disabled !== undefined) await store.disable(id, edit.disabled ? now() : null);
  const after = { name: edit.name?.trim() ?? before.name, disabled: edit.disabled ?? (before.disabled_at != null) };
  await store.audit(id, "tenant.update", id, JSON.stringify({ before, after }));
  const changed = [
    after.name !== before.name && `renamed from ${before.name} to ${after.name}`,
    after.disabled !== (before.disabled_at != null) && (after.disabled ? "disabled" : "enabled"),
  ].filter(Boolean).join(", ");
  if (changed) await log(changed);
  return { ok: true };
}
