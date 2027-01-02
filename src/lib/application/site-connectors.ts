import { connectorOAuthProvider } from "@reslope/contracts/capabilities";
import { z } from "zod";
import { randomBytes } from "node:crypto";
import { errorResponse, privateJson, readBodyWithinUploadLimit } from "@/lib/api-http";
import { AuthError, EditForbiddenError, isAdmin } from "@/lib/auth";
import { requirePermission, requireVisiblePermission } from "@/lib/authz";
import { runConnector } from "@/lib/application/connector-runner";
import { assertSessionCurrent, sessionIsCurrent } from "@/lib/authorized-commit";
import { backgroundSession } from "@/lib/background-session";
import { appPath } from "@/lib/app-path";
import { config } from "@/lib/config";
import { sha256hex } from "@/lib/crypto";
import { rbacQuery, rbacTransaction } from "@/lib/db";
import { getSiteBySlug } from "@/lib/db-sites";
import { toSite } from "@/lib/metadata-model";
import { BadRequestError } from "@/lib/errors";
import { assertNotWorkspaceSnapshot } from "@/lib/workspace-snapshot";
import { googleAuthorizationUrl, googleDocsCallbackPath, googleDocsOAuthConfig, googleDocsToken } from "@/lib/google-docs-oauth";
import { linearAuthorizationUrl, linearCallbackPath, linearOAuthConfig, linearToken } from "@/lib/linear-oauth";
import { isGuestUser } from "@/lib/guest";
import { requestBase } from "@/lib/public-base";
import { isTokenSession, presentsToken } from "@/lib/publish-token";
import { accountSiteRole, recordRbacAudit } from "@/lib/rbac-access";
import type { RbacQuery } from "@/lib/rbac-store";
import { assertMutationOrigin } from "@/lib/request-auth";
import { seal } from "@/lib/secret-box";
import { isSameOrigin, resolveSession } from "@/lib/session";
import { couldReadSite } from "@/lib/share";
import { RoleRequiredError } from "@/lib/sign-in/errors";
import { approveConnectorDeclaration, connectorStatus, readSiteConnectors, removeConnectorKey, storeConnectorKey } from "@/lib/site-connectors";
import { auditor, personalTokenId, powerSession, tokenHas } from "@/lib/token-powers";
import type { Session, Site } from "@/lib/types";

const approvalBody = z.strictObject({
  declarationHash: z.string().regex(/^[a-f0-9]{64}$/),
  confirmedHost: z.string().max(253).optional(),
});
const secretBody = approvalBody.extend({ key: z.string().max(4096) });
const siteNotFound = () => privateJson({ error: "site not found" }, 404);
const lockSite = () => config.dbDriver === "postgres" ? " FOR UPDATE" : "";
const oauthAttemptTtl = 10 * 60_000;
/** `sign-ins` may take a key away. Everything that gives an artifact access to a service needs `connectors`. */
type ConnectorPower = "sign-ins" | "connectors";

/** Connectors run with the owner's credentials, so being allowed to edit as a viewer is not enough. */
function refuseViewer({ viewerEdit }: { viewerEdit?: true }) {
  if (viewerEdit) throw new EditForbiddenError("Connectors are available to the owner and editors only");
}

export async function status(request: Request, slug: string): Promise<Response> {
  try {
    const site = await getSiteBySlug(slug);
    if (!site || site.deletedAt) return siteNotFound();
    refuseViewer(await requireVisiblePermission(request, site, "site.content.edit"));
    const status = await readSiteConnectors(rbacQuery, site.id);
    if (!status) return siteNotFound();
    return privateJson(new URL(request.url).searchParams.get("view") === "status"
      ? { connectors: status.connectors.map(connectorStatus) } : status);
  } catch (error) {
    return errorResponse(error);
  }
}

async function readBody<T>(request: Request, schema: z.ZodType<T>): Promise<T> {
  const payload = await readBodyWithinUploadLimit(request, 32 * 1024);
  let body: unknown;
  try {
    body = await payload.json();
  } catch {
    throw new BadRequestError("Invalid connector request body");
  }
  const result = schema.safeParse(body);
  if (!result.success) throw new BadRequestError("Invalid connector request body");
  return result.data;
}

/** A token speaks for an agent, never for the person at a browser, also when a cookie comes along. */
const withoutBrowser = (request: Request) => presentsToken(request) || Boolean(backgroundSession(request));

/** The owner at a browser here, or a personal token that its person gave this power. Apps and the operator token are refused. */
async function requireOwnerSession(request: Request, power: ConnectorPower) {
  const granted = await powerSession(request, power);
  if (granted) return granted;
  const message = `This needs a browser session or a personal token with the scope "${power}"`;
  const session = withoutBrowser(request) ? null : await resolveSession(request);
  if (!session || isTokenSession(session)) throw new AuthError(message);
  if (!isSameOrigin(request)) throw new AuthError("Cross-site request rejected");
  return session;
}

async function assertConnectorOwner(site: Site, session: Session, power: ConnectorPower = "connectors") {
  if (site.takenDownAt != null || await accountSiteRole(site, session) !== "owner") {
    if (personalTokenId(session)) throw new RoleRequiredError(power);
    throw new EditForbiddenError("Active artifact owner required");
  }
}

const oauthProviders = {
  google: { config: googleDocsOAuthConfig, authorize: googleAuthorizationUrl, token: googleDocsToken, callback: googleDocsCallbackPath,
    label: "Google Docs", resultParam: "google_docs" },
  linear: { config: linearOAuthConfig, authorize: linearAuthorizationUrl, token: linearToken, callback: linearCallbackPath,
    label: "Linear", resultParam: "__artifact_linear_oauth" },
};
type OAuthProvider = keyof typeof oauthProviders;

async function mutate(request: Request, slug: string, name: string, action: "put" | "delete" | "approve" | OAuthProvider): Promise<Response> {
  try {
    const power = action === "delete" ? "sign-ins" : "connectors";
    const session = await requireOwnerSession(request, power);

    const input = action === "put" ? await readBody(request, secretBody) : null;
    const approval = action === "approve" || action === "google" || action === "linear" ? await readBody(request, approvalBody) : input;
    const expectedHash = approval?.declarationHash;
    const characters = input ? Array.from(input.key) : [];
    if (input && (characters.length < 16 || !input.key.trim() || /[\p{Cc}\p{Cs}]/u.test(input.key))) {
      throw new BadRequestError("A connector key must contain at least 16 characters and no control characters");
    }

    return await rbacTransaction(async q => {
      await assertSessionCurrent(q, session);
      const [row] = await q(`SELECT * FROM sites WHERE slug=$1 AND deleted_at IS NULL${lockSite()}`, [slug]);
      if (!row) return siteNotFound();
      const site = toSite(row);
      if (!await couldReadSite(request, site, session)) return siteNotFound();
      await assertConnectorOwner(site, session, power);
      // Always allow disconnection, including credentials left by an older release.
      if (action !== "delete") await assertNotWorkspaceSnapshot(q, site.id);
      const current = await readSiteConnectors(q, site.id);
      if (!current) return siteNotFound();
      const connector = current.connectors.find(item => item.name === name);
      if (!connector) return privateJson({ error: "connector not found" }, 404);
      if (expectedHash !== undefined && expectedHash !== current.declarationHash) {
        return privateJson({ error: "Connector declarations have changed. Reload them and try again.", code: "declaration_conflict" }, 409);
      }
      const provider = connectorOAuthProvider(connector.declaration);
      if (action === "google" || action === "linear") {
        const service = oauthProviders[action];
        if (provider !== action) return privateJson({ error: `Connector does not use ${service.label} authorization` }, 400);
        if (await isGuestUser(session.userId, q)) throw new EditForbiddenError("Active artifact owner required");
        const oauth = service.config();
        if (!oauth) return privateJson({ error: `${service.label} authorization is unavailable` }, 503);
        const state = randomBytes(32).toString("base64url");
        const verifier = randomBytes(32).toString("base64url");
        const now = Date.now();
        await q("DELETE FROM connector_google_oauth WHERE expires_at<=$1", [now]);
        await q(
          `INSERT INTO connector_google_oauth (site_id, name, state_hash, session_id, declaration_hash, verifier, expires_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7)
           ON CONFLICT (site_id, name) DO UPDATE SET state_hash=excluded.state_hash, session_id=excluded.session_id,
             declaration_hash=excluded.declaration_hash, verifier=excluded.verifier, expires_at=excluded.expires_at, claimed=0`,
          [site.id, name, sha256hex(state), session.id, current.declarationHash, verifier, now + oauthAttemptTtl],
        );
        return privateJson({ authorizationUrl: service.authorize(oauth, state, verifier) });
      }
      if (approval && connector.declaration.type === "http" && approval.confirmedHost !== connector.host) {
        return privateJson({ error: "Confirm the HTTPS host that issued the connector key.", code: "confirm_host" }, 400);
      }

      let auditAction: string | undefined;
      if (input) {
        if (provider) return privateJson({ error: `Connect using ${provider === "google" ? "Google" : "Linear"} authorization` }, 400);
        if (!config.artifactSecretKeys.size) return privateJson({ error: "Connector key storage is unavailable" }, 503);
        const sealed = seal(input.key, { artifactId: site.id, connectorName: name, host: connector.host });
        await storeConnectorKey(q, site.id, name, connector.host, current.declarationHash, sealed, characters.slice(-4).join(""), session.userId);
        auditAction = connector.hint === null ? "site.connector.key.added" : "site.connector.key.replaced";
      } else if (action === "delete") {
        if (provider) await q("DELETE FROM connector_google_oauth WHERE site_id=$1 AND name=$2", [site.id, name]);
        if (await removeConnectorKey(q, site.id, name)) {
          auditAction = provider ? `site.connector.${provider}.disconnected` : "site.connector.key.removed";
        }
      } else if (await approveConnectorDeclaration(q, site.id, name, connector.host, current.declarationHash)) {
        auditAction = "site.connector.change.approved";
      }
      if (auditAction) await recordRbacAudit(q, site.tenantId, auditor(session), auditAction, site.id, JSON.stringify({ name }));
      return new Response(null, { status: 204 });
    });
  } catch (error) {
    return errorResponse(error);
  }
}

export const putSecret = (request: Request, slug: string, name: string) => mutate(request, slug, name, "put");
export const deleteSecret = (request: Request, slug: string, name: string) => mutate(request, slug, name, "delete");
export const approve = (request: Request, slug: string, name: string) => mutate(request, slug, name, "approve");
export const startGoogle = (request: Request, slug: string, name: string) => mutate(request, slug, name, "google");

export const startLinear = (request: Request, slug: string, name: string) => mutate(request, slug, name, "linear");

async function currentOAuthConnector(q: RbacQuery, session: Session, provider: OAuthProvider, attempt: {
  siteId: string; name: string; declarationHash: string; startedBy: string;
}) {
  await assertSessionCurrent(q, session);
  // A token that ended meanwhile takes what it started with it.
  if (!await sessionIsCurrent(q, { id: attempt.startedBy, userId: session.userId })) return null;
  const [row] = await q(`SELECT * FROM sites WHERE id=$1 AND deleted_at IS NULL${lockSite()}`, [attempt.siteId]);
  if (!row) return null;
  const site = toSite(row);
  if (site.ownerId !== session.userId) return null;
  await assertNotWorkspaceSnapshot(q, site.id);
  await assertConnectorOwner(site, session);
  if (await isGuestUser(session.userId, q)) return null;
  const current = await readSiteConnectors(q, site.id);
  const connector = current?.connectors.find(item => item.name === attempt.name);
  if (current?.declarationHash !== attempt.declarationHash || !connector || connectorOAuthProvider(connector.declaration) !== provider) return null;
  return { site, connector };
}

async function finishOAuth(request: Request, provider: OAuthProvider): Promise<Response> {
  const service = oauthProviders[provider];
  const noAttempt = () => privateJson({ error: `${service.label} authorization expired. Open the artifact's Live panel to connect again.` }, 400);
  const query = new URL(request.url).searchParams;
  const state = query.get("state");
  if (request.method !== "GET" || !state || !/^[A-Za-z0-9_-]{43}$/.test(state)) return noAttempt();
  try {
    const stateHash = sha256hex(state);
    const [pending] = await rbacQuery(
      `SELECT site_id, name, session_id, declaration_hash, verifier FROM connector_google_oauth
       WHERE state_hash=$1 AND expires_at>$2 AND claimed=0`,
      [stateHash, Date.now()],
    );
    if (!pending) return noAttempt();
    const startedBy = String(pending.session_id), byToken = personalTokenId({ id: startedBy }) !== null;
    const session = withoutBrowser(request) ? null : await resolveSession(request);
    if (!session) {
      if (!byToken) return noAttempt();
      // An agent started it, so the person may not be signed in here yet. Signing in leads back to this address.
      const back = appPath(service.callback) + new URL(request.url).search;
      return new Response(null, { status: 303, headers: {
        location: new URL(requestBase(request)).origin + appPath("/api/auth/login?return_to=" + encodeURIComponent(back)),
        "cache-control": "private, no-store", "referrer-policy": "no-referrer",
      } });
    }
    // Only the browser that started it may finish, or a browser of the person whose token did. Nobody else's account gets connected.
    if (byToken ? !await tokenHas({ id: startedBy, userId: session.userId }, "connectors") : startedBy !== session.id) return noAttempt();
    const attempt = {
      siteId: String(pending.site_id), name: String(pending.name), declarationHash: String(pending.declaration_hash), startedBy,
    };
    const claimed = await rbacTransaction(async q => {
      const current = await currentOAuthConnector(q, session, provider, attempt);
      if (!current) return null;
      const [row] = await q(
        `UPDATE connector_google_oauth SET claimed=1
         WHERE state_hash=$1 AND session_id=$2 AND expires_at>$3 AND claimed=0 RETURNING name`,
        [stateHash, startedBy, Date.now()],
      );
      return row ? current : null;
    });
    if (!claimed) return noAttempt();
    const back = (outcome: "connected" | "canceled" | "failed" | "changed") => new Response(null, {
      status: 303,
      headers: {
        location: `${requestBase(request)}/s/${encodeURIComponent(claimed.site.slug)}?panel=live&${service.resultParam}=${outcome}`,
        "cache-control": "private, no-store", "referrer-policy": "no-referrer",
      },
    });
    const discard = () => rbacQuery("DELETE FROM connector_google_oauth WHERE state_hash=$1", [stateHash]);
    const oauth = service.config();
    const code = query.get("code");
    const error = query.get("error");
    if (error || !oauth || !code || code.length > 4096) {
      await discard();
      return back(error === "access_denied" ? "canceled" : "failed");
    }

    let refresh: string | undefined;
    try {
      ({ refresh } = await service.token(oauth, { code, verifier: String(pending.verifier) }));
    } catch {
      await discard();
      return back("failed");
    }
    if (!refresh) {
      await discard();
      return back("failed");
    }
    const sealed = seal(refresh, {
      artifactId: attempt.siteId, connectorName: attempt.name, host: claimed.connector.host,
      ...(provider === "google" ? { googleOwnerId: session.userId } : { linearOwnerId: session.userId }),
    });
    const connected = await rbacTransaction(async q => {
      const current = await currentOAuthConnector(q, session, provider, attempt);
      if (!current) return false;
      const [consumed] = await q(
        `DELETE FROM connector_google_oauth
         WHERE state_hash=$1 AND session_id=$2 AND expires_at>$3 AND claimed=1 RETURNING name`,
        [stateHash, startedBy, Date.now()],
      );
      if (!consumed) return false;
      const { site, connector } = current;
      await storeConnectorKey(q, site.id, connector.name, connector.host, attempt.declarationHash, sealed, null, session.userId);
      await approveConnectorDeclaration(q, site.id, connector.name, connector.host, attempt.declarationHash);
      await recordRbacAudit(q, site.tenantId, session.userId, `site.connector.${provider}.connected`, site.id,
        JSON.stringify({ name: connector.name }));
      return true;
    });
    if (!connected) await discard();
    return back(connected ? "connected" : "changed");
  } catch (error) {
    return errorResponse(error);
  }
}

export const finishGoogle = (request: Request) => finishOAuth(request, "google");
export const finishLinear = (request: Request) => finishOAuth(request, "linear");

export function connectorRunResponse(result: Awaited<ReturnType<typeof runConnector>>) {
  const failure = (error: string, status: number) =>
    privateJson({ error, code: result.code, ...("fetchedAt" in result && { fetchedAt: result.fetchedAt }) }, status);
  switch (result.code) {
    case "ok": return privateJson(result);
    case "not_found": return failure("artifact or connector not found", 404);
    case "inactive": return failure("Active artifact owner required", 403);
    case "rate_limited": {
      const response = privateJson({
        error: "Manual runs are limited to one per minute per connector",
        code: result.code, retryAfter: result.retryAfter,
      }, 429);
      response.headers.set("retry-after", String(result.retryAfter));
      return response;
    }
    case "needs_key": return failure("Set up the connector's provider access before running", 409);
    case "needs_approval": return failure("Approve the current connector declaration before running", 409);
    case "stopped": return failure("The connector is stopped", 409);
    case "busy": return failure("The connector is already running", 409);
    case "not_due": return failure("The connector is not due to run", 409);
    case "superseded": return failure("The connector changed during the run", 409);
    case "budget_paused": return failure("The model connector reached its daily budget", 409);
    case "key_refused": return failure("Provider refused the connector credentials.", 502);
    case "failed": return failure("The connector run failed", 502);
  }
}

export async function runNow(request: Request, slug: string, name: string): Promise<Response> {
  try {
    const site = await getSiteBySlug(slug);
    if (!site || site.deletedAt) return siteNotFound();
    await assertMutationOrigin(request, site);
    const access = await requireVisiblePermission(request, site, "site.content.edit"), { session } = access.viewer;
    refuseViewer(access);
    const result = await runConnector(slug, name, { authorize: async (q, locked) => {
      if (locked.id !== site.id) throw new EditForbiddenError("Artifact changed");
      await assertSessionCurrent(q, session);
      const current = await requirePermission(request, locked, "site.content.edit", session, false), { role } = current;
      refuseViewer(current);
      return isAdmin(request) || backgroundSession(request) || (session && isTokenSession(session))
        ? "agent" : role === "owner" ? "owner" : "editor";
    } });
    return connectorRunResponse(result);
  } catch (error) {
    return errorResponse(error);
  }
}
