import { authenticateClient, clients } from "@/lib/client-directory";
import { connections } from "@/lib/connected-apps";
import { OauthError } from "@/lib/delegation/scopes";
import { assertionLogFields, JWT_BEARER_GRANT } from "@/lib/oauth-ema";
import { requestBase } from "@/lib/public-base";
import { oauthAccessTokenFromRequest } from "@/lib/publish-token";
import { checkRateLimit, clientKey, RateLimitError, withRetryAfter } from "@/lib/ratelimit";
import { policy } from "@/lib/settings";
import { smallBody } from "./boundary";
import { cors, preflight } from "./discovery";

const headers = { ...cors, "cache-control": "no-store" };
function send(value: object, status = 200, challenge?: string) {
  const fields = new Headers(headers);
  fields.set("pragma", "no-cache");
  if (challenge) fields.set("www-authenticate", challenge);
  return Response.json(value, { status, headers: fields });
}

function parse(text: string, code: string): unknown {
  try { return JSON.parse(text); } catch { throw new OauthError(code, "Expected JSON"); }
}

async function parameters(request: Request) {
  const raw = await smallBody(request);
  if (!/^\s*application\/json\s*(?:;|$)/i.test(request.headers.get("content-type") ?? "")) return new URLSearchParams(raw);
  const data = parse(raw, "invalid_request");
  const form = new URLSearchParams();
  if (data && typeof data === "object" && !Array.isArray(data)) {
    for (const [field, value] of Object.entries(data)) {
      if (typeof value === "number" || typeof value === "string") form.set(field, String(value));
    }
  }
  return form;
}

async function userInfo(request: Request) {
  const result = await connections.profile(oauthAccessTokenFromRequest(request), requestBase(request));
  if (typeof result === "object") return send(result);
  const challenge = 'Bearer realm="reslope", error="' + result + '"';
  return result === "invalid_token"
    ? send({ error: result, error_description: "Present an active OAuth bearer token" }, 401, challenge)
    : send({ error: result, scope: "openid" }, 403, challenge + ', scope="openid"');
}

function endpoint(name: "register" | "userinfo" | "token" | "revoke") {
  return async (request: Request) => {
    let form: URLSearchParams | undefined;
    try {
      if (name === "register" && !policy.oauth.dcrEnabled) throw new OauthError("invalid_client_metadata", "Client registration is closed", 404);
      checkRateLimit(request, undefined, "oauth-" + name + ":" + clientKey(request));
      if (name === "userinfo") return await userInfo(request);
      if (name === "register") return send(await clients.register(parse(await smallBody(request), "invalid_client_metadata")), 201);
      form = await parameters(request);
      const client = await authenticateClient(request, form);
      if (name === "token") return send(await connections.exchange(client, form, requestBase(request)));
      await connections.revoke(client, form.get("token"));
      return new Response(null, { headers });
    } catch (error) {
      if (!(error instanceof OauthError || error instanceof RateLimitError)) {
        console.error("[oauth]", error);
        return send({ error: "server_error", error_description: "Unable to process this request" }, 500);
      }
      const limited = error instanceof RateLimitError;
      const code = limited ? "temporarily_unavailable" : error.code;
      if (name === "token") {
        const grant_type = form?.get("grant_type") ?? null;
        console.warn("[oauth-token] refused", JSON.stringify({
          error: limited ? "rate_limited" : code, error_description: error.message.slice(0, 300),
          grant_type, client_id: form?.get("client_id")?.slice(0, 200) ?? null,
          ...(grant_type === JWT_BEARER_GRANT && assertionLogFields(form?.get("assertion") ?? null)),
        }));
      }
      return withRetryAfter(send({ error: code, error_description: error.message }, error.statusCode), error);
    }
  };
}

const post = (name: "register" | "token" | "revoke") => ({
  GET: () => new Response(null, { status: 405, headers: { allow: "POST, OPTIONS" } }),
  POST: endpoint(name), OPTIONS: preflight,
});
export const register = post("register"), token = post("token"), revoke = post("revoke");
export const profile = endpoint("userinfo");
