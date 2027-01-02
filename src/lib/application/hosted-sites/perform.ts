// Runs one operation of Sites. HTTP, MCP and the CLI all end here, so the rules, the limits and the log are the same for each of them.
import { GRANT_LIMITS, siteOperation, type GrantLimit, type SiteOperation } from "@reslope/contracts/site-operations";
import { config } from "@/lib/config";
import { rbacQuery, rbacTransaction } from "@/lib/db";
import { missing, SiteError } from "@/lib/hosted-sites/errors";
import { limitReached, notify, writeAudit, type AuditEntry, type Interface } from "@/lib/hosted-sites/ledger";
import { createId } from "@/lib/metadata-model";
import { requestBase } from "@/lib/public-base";
import type { RbacQuery } from "@/lib/rbac-store";
import { AuthError } from "@/lib/sign-in/errors";
import { admit, formerGrant, readmit, resolveCaller, type Caller } from "./caller";
import type { Base, Context, Handler } from "./context";
import { handlers } from "./handlers";

function parse(operation: SiteOperation, raw: unknown) {
  const result = operation.input.safeParse(raw ?? {});
  if (result.success) return result.data;
  const issues = result.error.issues.map(issue => ({ field: issue.path.join("."), message: issue.message }));
  throw new SiteError(400, "invalid_input", issues.map(({ field, message }) => field ? `${field}: ${message}` : message).join("; "), { issues });
}

async function within(context: Base, name: GrantLimit | undefined, caller: Caller | null) {
  if (!name || caller?.kind !== "grant") return;
  const allowed = caller.grant.limits[name] ?? GRANT_LIMITS[name].normal;
  const until = await limitReached(rbacQuery, caller.credentialId, name, allowed, context.now);
  if (until === null) return;
  const error = new SiteError(429, "limit_reached", `This token may do ${allowed} of these in ${GRANT_LIMITS[name].window / 3_600_000} hours.`, { limit: name, allowed, until });
  throw Object.assign(error, { retryAfter: Math.max(1, Math.ceil((until - context.now) / 1000)) });
}

/** Two requests at once must not both take the last place, and the lock on the grant is shared. */
async function withinAlone(q: RbacQuery, base: Base, name: GrantLimit | undefined, caller: Caller | null) {
  if (!name || caller?.kind !== "grant") return;
  if (config.dbDriver === "postgres") await q("SELECT pg_advisory_xact_lock(hashtext($1))", [caller.grant.id + name]);
  await within(base, name, caller);
}

/** A refused attempt changes nothing else, so it is written on its own. The owner hears about a limit once, not at every try. */
async function refused(base: Base, operation: SiteOperation, caller: Caller, error: unknown, raw: unknown) {
  if (!(error instanceof SiteError) || ![401, 403, 404, 429].includes(error.statusCode)) return;
  const slug = (raw as { slug?: unknown } | null)?.slug;
  // Only an artifact of the same person: whether another one exists is nobody's business.
  const [site] = typeof slug === "string" && caller.userId ? await rbacQuery("SELECT id FROM sites WHERE slug=$1 AND owner_id=$2", [slug.slice(0, 128), caller.userId]) : [];
  // A name that does not exist is a mistake. An artifact of the same person that the token does not cover is an attempt.
  if (error.statusCode === 404 && !(site && caller.kind === "grant" && !caller.grant.artifacts.includes(String(site.id)))) return;
  const limited = error.statusCode === 429, entry = { siteId: site ? String(site.id) : null, userId: caller.userId, ownerId: caller.userId, credentialId: caller.credentialId, credentialName: caller.credentialName };
  const earlier = limited && (await rbacQuery("SELECT id FROM hosted_sites_audit WHERE credential_id=$1 AND action=$2 AND result='limited' AND at>$3 LIMIT 1",
    [caller.credentialId, operation.name, base.now - 3_600_000])).length;
  await writeAudit(rbacQuery, { ...entry, via: base.via, action: operation.name, after: { code: error.code }, result: limited ? "limited" : "denied", requestId: base.requestId }, base.now);
  if (limited && !earlier) await notify(rbacQuery, caller.userId, `The agent token "${caller.credentialName}" reached a limit: ${operation.name}.`, null, base.now);
}

/** Somebody still uses a token that has ended. Once an hour is enough to tell. */
async function formerUse(base: Base, operation: SiteOperation, error: unknown) {
  const grant = error instanceof SiteError && error.statusCode === 401 ? await formerGrant(base.request) : null;
  if (!grant) return;
  const credentialId = "agt:" + grant.id, [known] = await rbacQuery("SELECT id FROM hosted_sites_audit WHERE credential_id=$1 AND result='denied' AND request_id LIKE 'end_%' AND at>$2 LIMIT 1", [credentialId, base.now - 3_600_000]);
  if (!known) await writeAudit(rbacQuery, { siteId: null, userId: grant.userId, ownerId: grant.userId, credentialId, credentialName: grant.name, via: base.via, action: operation.name, after: { code: "invalid_token" }, result: "denied", requestId: createId("end") }, base.now);
}

export async function perform(name: string, request: Request, raw: unknown, via: Interface): Promise<unknown> {
  const operation = siteOperation(name), handler = (handlers as Record<string, Handler<any, any> | undefined>)[name];
  if (!operation || !handler) throw missing("Operation");
  if (!operation.always && !config.hostedSites) throw new SiteError(404, "sites_disabled", "Sites is off on this server. Its operator can turn it on with RESLOPE_SITES=on.");
  if (operation.cloud && !config.cloud) throw new SiteError(404, "cloud_disabled", "This belongs to Reslope Cloud. The operator of a server can turn it on with RESLOPE_CLOUD=on.");
  const base: Base = { request, now: Date.now(), via, base: requestBase(request), requestId: createId("req") };
  const caller = await resolveCaller(request, base.now).catch(async error => { await formerUse(base, operation, error); throw error; });
  let undo: (() => Promise<void>) | undefined;
  if (caller?.kind === "person" && via === "http") base.via = "web";
  try {
    await admit(operation, caller);
    const input = parse(operation, raw) as never;
    if (operation.method !== "GET") await within(base, operation.limit, caller);
    const prepared = await handler.prepare?.({ ...base, caller }, input) as never;
    if (handler.undo) undo = () => handler.undo!(prepared);
    if (operation.method === "GET") return await handler.run(contextFor(base, operation, caller, rbacQuery, []), input, prepared);
    const after: (() => Promise<unknown>)[] = [];
    const result = await rbacTransaction(async q => {
      const current = await readmit(q, operation, caller, base.now);
      await withinAlone(q, base, operation.limit, current);
      return handler.run(contextFor(base, operation, current, q, after), input, prepared);
    });
    for (const work of after) await work();
    return result;
  } catch (error) {
    await undo?.().catch(problem => console.error("[sites]", name, problem));
    if (caller) await refused(base, operation, caller, error, raw);
    throw error instanceof AuthError ? new SiteError(401, "unauthorized", error.message) : error;
  }
}

function contextFor(base: Base, operation: SiteOperation, caller: Caller | null, q: RbacQuery, after: (() => Promise<unknown>)[]): Context {
  let limit: GrantLimit | null = operation.limit ?? null;
  return {
    ...base, caller, q,
    async record({ site, ownerId, action = operation.name, ...change }) {
      const entry: AuditEntry = {
        ...change, action, via: base.via, requestId: base.requestId, result: "done", siteId: site?.id ?? null,
        userId: caller?.userId ?? null, ownerId: site?.ownerId ?? ownerId ?? caller?.userId ?? null,
        credentialId: caller?.credentialId ?? null, credentialName: caller?.credentialName ?? null,
        counted: limit,
      };
      limit = null;
      await writeAudit(q, entry, base.now);
    },
    notify: (userId, message, siteId = null) => notify(q, userId ?? null, message, siteId, base.now),
    async spend(name) { await withinAlone(q, base, name, caller); limit = name; },
    after: work => { after.push(work); },
  };
}
