import { errorResponse, json, readBodyWithinUploadLimit } from "@/lib/api-http";
import * as accounts from "@/lib/db-accounts";
import { devices } from "@/lib/delegation/devices";
import { UserCodeConflictError } from "@/lib/metadata-model";
import { captureEvent } from "@/lib/product-analytics";
import { requestBase } from "@/lib/public-base";
import * as codes from "@/lib/publish-token";
import { checkRateLimit } from "@/lib/ratelimit";
import { browserAccount } from "./boundary";

const device = devices({
  ...accounts, now: () => Date.now(), collision: error => error instanceof UserCodeConflictError,
  lifetime: codes.DEVICE_GRANT_TTL_MS, interval: codes.DEVICE_POLL_INTERVAL_S, hash: codes.hashTokenSecret,
  userCode: codes.createUserCode, deviceCode: codes.createDeviceCode, secret: codes.createPublishTokenSecret,
});

async function field(request: Request, name: string) {
  const data = await (await readBodyWithinUploadLimit(request)).json().catch(() => null);
  return typeof data?.[name] === "string" ? data[name] as string : "";
}

export async function deviceStart(request: Request) {
  try {
    checkRateLimit(request);
    const pending = await device.start();
    const manual = requestBase(request).replace(/\/$/, "") + "/activate";
    const link = manual + "?code=" + pending.user_code;
    return json({ ...pending, verification_url_manual: manual, verification_url: link,
      user_message: [
        'Open this link, sign in and select "Allow" to connect this device:\n' + link,
        "You can also enter " + pending.user_code + " at " + manual + " within " + pending.expires_in / 60 + " minutes.",
        "Your agent can then continue and reuse this connection until you revoke it. Your artifacts keep their current visibility.",
      ].join("\n\n"),
    });
  } catch (error) { return errorResponse(error); }
}

export async function deviceApprove(request: Request) {
  try {
    checkRateLimit(request);
    const userId = await browserAccount(request);
    const result = await device.approve(await field(request, "user_code"), userId);
    if (result === "malformed") return json({ error: "Enter eight letters or numbers" }, 400);
    if (result === "code_invalid") return json({ code: result, error: "No pending device matches this code" }, 404);
    captureEvent("cli_device_approved", { request, userId });
    return json({ ok: true });
  } catch (error) { return errorResponse(error); }
}

export async function devicePoll(request: Request) {
  try {
    const result = await device.poll(await field(request, "device_code"));
    return json(result, "error" in result ? 400 : 200);
  } catch (error) { return errorResponse(error); }
}

export async function listConnections(request: Request) {
  try {
    const grants = await accounts.listOauthConnections(await browserAccount(request));
    return json({ connections: grants.map(row => {
      const url = URL.parse(row.clientId);
      return { ...row, clientHost: url?.protocol === "https:" ? url.hostname : null };
    }) });
  } catch (error) { return errorResponse(error); }
}

export async function disconnect(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const owner = await browserAccount(request);
    const { id } = await context.params;
    const revoked = await accounts.revokeOauthGrant(id, Date.now(), owner);
    return revoked ? json({ ok: true, revoked }) : json({ error: "No active connection with this ID" }, 404);
  } catch (error) { return errorResponse(error); }
}
