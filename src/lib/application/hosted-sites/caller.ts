// Who sends an operation of Sites, and what their credential opens. One place for HTTP, MCP and the CLI.
import { GRANT_PREFIX, MANAGER_PREFIX, type SiteOperation } from "@reslope/contracts/site-operations";
import { administrator, tokenAdmin } from "@/lib/admin";
import { administersAnyTenant } from "@/lib/rbac-access";
import { isAdmin } from "@/lib/auth";
import { assertSessionCurrent } from "@/lib/authorized-commit";
import { config } from "@/lib/config";
import { sha256hex } from "@/lib/crypto";
import { rbacQuery } from "@/lib/db";
import { forbidden, SiteError } from "@/lib/hosted-sites/errors";
import { grantBySecret, grantOfConnection, liveGrant, type Grant } from "@/lib/hosted-sites/grants";
import { liveManager, managerName } from "@/lib/hosted-sites/managers";
import type { RbacQuery } from "@/lib/rbac-store";
import { resolveSession } from "@/lib/session";
import { bearer } from "@/lib/sign-in/credentials";
import type { Session } from "@/lib/types";

export type Caller = { credentialId: string; credentialName: string | null } & (
  | { kind: "grant"; userId: string; grant: Grant; session: Session | null }
  | { kind: "manager"; userId: string; managerId: string }
  /** Somebody in their own browser or app. */
  | { kind: "person"; userId: string; session: Session }
  /** A personal token or a connected app without a grant. */
  | { kind: "token"; userId: string; session: Session }
  | { kind: "operator"; userId: null }
);

const ended = () => new SiteError(401, "invalid_token", "This token has expired or was revoked.");

/** The grant of a token that has expired or was revoked, for the log. */
export async function formerGrant(request: Request): Promise<{ id: string; userId: string; name: string } | null> {
  const secret = bearer(request.headers.get("authorization"), GRANT_PREFIX), [row] = secret ? await rbacQuery("SELECT id,user_id,name FROM hosted_sites_grants WHERE secret_hash=$1", [sha256hex(secret)]) : [];
  return row ? { id: String(row.id), userId: String(row.user_id), name: String(row.name) } : null;
}

export async function resolveCaller(request: Request, now: number): Promise<Caller | null> {
  const header = request.headers.get("authorization");
  const secret = bearer(header, GRANT_PREFIX), managing = bearer(header, MANAGER_PREFIX);
  if (secret) {
    const grant = await grantBySecret(rbacQuery, sha256hex(secret), now);
    if (!grant) throw ended();
    await rbacQuery("UPDATE hosted_sites_grants SET last_used_at=$2 WHERE id=$1 AND (last_used_at IS NULL OR last_used_at<$3)", [grant.id, now, now - 60_000]);
    return { kind: "grant", userId: grant.userId, grant, session: null, credentialId: "agt:" + grant.id, credentialName: grant.name };
  }
  if (managing) {
    const manager = await liveManager(rbacQuery, sha256hex(managing), now);
    if (!manager) throw ended();
    return { kind: "manager", userId: manager.userId, managerId: manager.id, credentialId: managerName(manager.id), credentialName: "Management credential" };
  }
  if (isAdmin(request)) return { kind: "operator", userId: null, credentialId: "operator", credentialName: "Operator token" };
  const session = await resolveSession(request);
  if (!session) return null;
  const { userId } = session;
  const named = { credentialId: session.id, credentialName: null };
  if (session.id.startsWith("oat:")) {
    const [token] = await rbacQuery("SELECT grant_id FROM oauth_tokens WHERE id=$1", [session.id.slice(4)]);
    const grant = token && await grantOfConnection(rbacQuery, String(token.grant_id), userId, now);
    if (grant) return { kind: "grant", userId, grant, session, credentialId: "agt:" + grant.id, credentialName: grant.name };
  }
  return session.id.startsWith("oat:") || session.id.startsWith("pt:") ? { ...named, kind: "token", userId, session } : { ...named, kind: "person", userId, session };
}

const scopeHint = (operation: SiteOperation) => operation.scopes.length
  ? `It needs ${operation.scopes.map(scope => `"${scope}"`).join(" or ")}.` : "No agent token can do this.";

/** Read at each use, so a token ends with the role of its person. The handler keeps an administrator of a workspace to that workspace. */
const mayAdminister = async (operation: SiteOperation, userId: string) => !!await administrator(userId) || (!!operation.workspace && config.cloud && await administersAnyTenant(userId));

/** Whether the credential opens the operation at all. The handler then checks the artifact and the host names. */
export async function admit(operation: SiteOperation, caller: Caller | null): Promise<void> {
  if (operation.person === "open") return;
  if (!caller) throw new SiteError(401, "unauthorized", "Sign in, or send an agent token.");
  const refused = (code: string, message: string, details = {}) => forbidden(code, message, { ...(operation.scopes.length && { scope: operation.scopes.join(" ") }), ...details });
  if (caller.kind === "grant") {
    const { scopes, adminOptions } = caller.grant;
    if (!operation.scopes.some(scope => scopes.includes(scope) || (scope === "sites:preview" && scopes.includes("sites:write")))) {
      throw refused("insufficient_scope", `This token may not use ${operation.name}. ${scopeHint(operation)}`);
    }
    if (operation.option && !adminOptions[operation.option]) {
      throw refused("insufficient_scope", `This token also needs the option "${operation.option}".`, { option: operation.option });
    }
    if (operation.person === "admin" && !await mayAdminister(operation, caller.userId)) throw refused("role_required", "The person behind this token does not administer this server any more.");
    return;
  }
  if (caller.kind === "manager") {
    if (operation.person === "manager" || operation.managed) return;
    throw refused("management_credential_only", "The management credential only manages agent grants, reviews and recovery. Use an agent token for this.");
  }
  if (operation.person === "manager") throw refused("management_credential_required", "Only the management credential of the account can do this.");
  if (operation.person === "admin") {
    if (caller.kind === "person" && await mayAdminister(operation, caller.userId)) return;
    // Ordinary admin tokens and the operator token keep what they could do before. The scopes of Sites are not part of it.
    if (!operation.scopes.length && (caller.kind === "operator" || (caller.kind === "token" && await tokenAdmin(caller.session)))) return;
    throw refused(operation.scopes.length ? "insufficient_scope" : "forbidden", operation.scopes.length ? scopeHint(operation) : "Only an administrator of this server can do this.");
  }
  if (caller.kind !== "person") throw refused("insufficient_scope", `An ordinary token has no rights on sites. ${scopeHint(operation)} Create one with "reslope grants create".`);
}

/** Inside the transaction that saves the change, so a revocation that came first wins. */
export async function readmit(q: RbacQuery, operation: SiteOperation, caller: Caller | null, now: number): Promise<Caller | null> {
  if (!caller || caller.kind === "operator") return caller;
  let current = caller;
  if (caller.kind === "grant") {
    if (caller.session) await assertSessionCurrent(q, caller.session);
    const grant = await liveGrant(q, caller.grant.id, now, config.dbDriver === "postgres" ? " FOR SHARE OF g" : "");
    if (!grant) throw ended();
    current = { ...caller, grant };
  } else if (caller.kind === "manager") {
    if (!await liveManager(q, caller.managerId, now)) throw ended();
  } else await assertSessionCurrent(q, caller.session);
  await admit(operation, current);
  return current;
}
