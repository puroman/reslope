// Finds the artifact of an operation and checks what its caller may do with it.
import type { SiteScope } from "@reslope/contracts/site-operations";
import { config } from "@/lib/config";
import { forbidden, missing } from "@/lib/hosted-sites/errors";
import { coversHost } from "@/lib/hosted-sites/grants";
import { toSite } from "@/lib/metadata-model";
import type { Permission, ResourceRole } from "@/lib/rbac";
import { tenantActive } from "@/lib/rbac-access";
import type { RbacQuery } from "@/lib/rbac-store";
import { databaseRoleAllows } from "@/lib/role-bindings";
import { roleOf } from "@/lib/site-rights";
import type { Site } from "@/lib/types";
import { workspaceHost } from "@/lib/workspace-host";
import type { Caller } from "./caller";

/** `owner` is the person alone. The others are what the role of the person allows. */
export type Right = "owner" | "publish" | "write" | "drafts";
const permission: Record<Exclude<Right, "owner">, Permission> = { publish: "site.publish", write: "site.content.edit", drafts: "site.history.read" };
export const holds = async (role: ResourceRole | null, right: Right) => right === "owner" ? role === "owner" : role === "owner" || databaseRoleAllows(role, permission[right]);

export const lockSuffix = (lock: boolean) => lock && config.dbDriver === "postgres" ? " FOR UPDATE" : "";
type Asking = { q: RbacQuery; caller: Caller | null };

/** What people without access get is the same as for an address that does not exist. */
export async function openArtifact({ q, caller }: Asking, slug: string, right: Right, { lock = false, trashed = false } = {}): Promise<Site & { ownerId: string }> {
  const [row] = await q(`SELECT * FROM sites WHERE slug=$1${trashed ? "" : " AND deleted_at IS NULL"}` + lockSuffix(lock), [slug]);
  const site = row && toSite(row);
  const workspace = workspaceHost();
  if (!site?.ownerId || !caller?.userId || (workspace && workspace.id !== site.tenantId) || !await tenantActive(site.tenantId)) throw missing("Artifact");
  if (caller.kind === "grant" && !caller.grant.artifacts.includes(site.id)) throw missing("Artifact");
  const role = await roleOf(site, caller.userId);
  if (!role) throw missing("Artifact");
  if (!await holds(role, right)) {
    throw forbidden("forbidden", right === "owner" ? "Only the owner of this artifact can do this, or a token that the owner gave for it." : "Your role on this artifact does not allow this.", { right });
  }
  return { ...site, ownerId: site.ownerId };
}

/** One operation can also do the work of another, such as write and publish. Then the token needs both scopes. */
export function requireScope(caller: Caller | null, scope: SiteScope) {
  if (caller?.kind === "person" || (caller?.kind === "grant" && caller.grant.scopes.includes(scope))) return;
  throw forbidden("insufficient_scope", `This also needs the scope "${scope}".`, { scope });
}
export const hasScope = (caller: Caller | null, scope: SiteScope) => caller?.kind === "person" || (caller?.kind === "grant" && caller.grant.scopes.includes(scope));

/** A change of the live content reaches every host name at once, so the token must name all of them. Otherwise nothing changes. */
export function requireHosts(caller: Caller | null, hosts: string[]) {
  if (caller?.kind !== "grant") return;
  const outside = hosts.filter(host => !coversHost(caller.grant, host));
  if (outside.length) throw forbidden("hostname_not_granted", `This token does not cover ${outside.join(", ")}.`, { hostnames: outside });
}
