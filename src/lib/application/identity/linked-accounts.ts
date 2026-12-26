import { resolveAdmin } from "@/lib/admin";
import { errorResponse, json, readBodyWithinUploadLimit } from "@/lib/api-http";
import * as accounts from "@/lib/db-accounts";
import { devices } from "@/lib/delegation/devices";
import { programName, READ_SCOPE, scopeText, TOKEN_SCOPES, type TokenScope } from "@/lib/delegation/token-scopes";
import { UserCodeConflictError } from "@/lib/metadata-model";
import { captureEvent } from "@/lib/product-analytics";
import { requestBase } from "@/lib/public-base";
import * as codes from "@/lib/publish-token";
import { checkRateLimit } from "@/lib/ratelimit";
import { administersAnyTenant } from "@/lib/rbac-access";
import { browserAccount, endSignIn, signInsSession } from "./boundary";

const device = devices({
  ...accounts, now: () => Date.now(), collision: error => error instanceof UserCodeConflictError,
  lifetime: codes.DEVICE_GRANT_TTL_MS, interval: codes.DEVICE_POLL_INTERVAL_S, hash: codes.hashTokenSecret, tokenId: codes.personalTokenIdOf,
  userCode: codes.createUserCode, deviceCode: codes.createDeviceCode, secret: codes.createPublishTokenSecret,
});

async function fields(request: Request): Promise<Record<string, unknown>> {
  const data = await (await readBodyWithinUploadLimit(request)).json().catch(() => null);
  return data && typeof data === "object" ? data : {};
}
const text = (value: unknown) => typeof value === "string" ? value : "";

/** Whether this browser session has the role that a power needs. Each use of the token checks it again. */
async function holds(request: Request, userId: string, scope: TokenScope): Promise<boolean> {
  switch (scope) {
    case "sign-ins": return true;
    case "workspaces": return administersAnyTenant(userId);
    case "admin": return (await resolveAdmin(request))?.kind === "user"; // The operator's secret is not this person's role.
    case "artifacts": return await holds(request, userId, "admin") || holds(request, userId, "workspaces");
  }
}

export async function deviceStart(request: Request) {
  try {
    checkRateLimit(request);
    const input = await fields(request), name = programName(input.name), scopes = scopeText(input.scopes ?? []);
    if (name === undefined) return json({ code: "invalid_name", error: "Name the program in one line of at most 60 visible characters" }, 400);
    if (scopes === undefined) return json({ code: "invalid_scope", error: `Ask for ${TOKEN_SCOPES.join(", ")}, or only for ${READ_SCOPE}, as a list` }, 400);
    const pending = await device.start({ name, scopes: scopes || null });
    const manual = requestBase(request).replace(/\/$/, "") + "/activate";
    const link = manual + "?code=" + pending.user_code;
    return json({ ...pending, verification_url_manual: manual, verification_url: link,
      user_message: [
        'Open this link, sign in and select "Allow" to connect this device:\n' + link,
        "You can also enter " + pending.user_code + " at " + manual + " within " + pending.expires_in / 60 + " minutes.",
        `Your agent can then continue and reuse this connection ${scopes && scopes !== READ_SCOPE ? "for 30 days, or until you revoke it" : "until you revoke it"}. ${scopes === READ_SCOPE ? "It can only read." : "Your artifacts keep their current visibility."}`,
      ].join("\n\n"),
    });
  } catch (error) { return errorResponse(error); }
}

export async function deviceApprove(request: Request) {
  try {
    checkRateLimit(request);
    const userId = await browserAccount(request);
    const input = await fields(request);
    const result = await device.approve(text(input.user_code), userId, input.scopes, scope => holds(request, userId, scope));
    if (result === "malformed") return json({ error: "Enter eight letters or numbers" }, 400);
    if (result === "code_invalid") return json({ code: result, error: "No pending device matches this code" }, 404);
    if (typeof result === "object") return result.code === "confirm_scopes"
      ? json({ ...result, error: "Show these powers and send them back as scopes to approve them" }, 409)
      : json({ ...result, error: "This account does not have the role that this power needs" }, 403);
    captureEvent("cli_device_approved", { request, userId });
    return json({ ok: true });
  } catch (error) { return errorResponse(error); }
}

export async function devicePoll(request: Request) {
  try {
    const result = await device.poll(text((await fields(request)).device_code));
    return json(result, "error" in result ? 400 : 200);
  } catch (error) { return errorResponse(error); }
}

export async function listConnections(request: Request) {
  try {
    const grants = await accounts.listOauthConnections((await signInsSession(request)).userId);
    return json({ connections: grants.map(row => {
      const url = URL.parse(row.clientId);
      return { ...row, clientHost: url?.protocol === "https:" ? url.hostname : null };
    }) });
  } catch (error) { return errorResponse(error); }
}

export async function disconnect(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await context.params;
    const revoked = await endSignIn(request, "app.disconnect", id, owner => accounts.revokeOauthGrant(id, Date.now(), owner));
    return revoked ? json({ ok: true, revoked }) : json({ error: "No active connection with this ID" }, 404);
  } catch (error) { return errorResponse(error); }
}
