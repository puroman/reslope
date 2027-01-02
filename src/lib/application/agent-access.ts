import { ACCOUNT_HEADER } from "@reslope/contracts/features";
import { errorResponse } from "@/lib/api-http";
import { resolveCaller } from "@/lib/application/hosted-sites/caller";
import { presentsAgentToken } from "@/lib/application/hosted-sites/http";
import { assertPresentedBearerAlive, InsufficientScopeError, isAdmin, TokenRejectedError } from "@/lib/auth";
import { config, rateLimit } from "@/lib/config";
import { sha256hex } from "@/lib/crypto";
import { bearerChallenge, issuerFor } from "@/lib/bearer";
import { artifactConsentScope, requiredScopeForTool, SCOPE_READ } from "@/lib/delegation/scopes";
import { SiteError } from "@/lib/hosted-sites/errors";
import { captureMcpMessage } from "@/lib/product-analytics";
import { checkRateLimit, clientKey } from "@/lib/ratelimit";
import { isSameOrigin, resolveSession } from "@/lib/session";

function challenge(request: Request, status: number, body: { error: string; code: string; scope?: string }, scopes?: readonly string[]) {
  const params: Parameters<typeof bearerChallenge>[1] = scopes ? { error: "insufficient_scope", scope: artifactConsentScope(scopes) } : ["invalid_token", "token_not_admitted"].includes(body.code) ? { error: "invalid_token" } : {};
  return Response.json(body, { status, headers: { "www-authenticate": bearerChallenge(issuerFor(request), params), "cache-control": "no-store" } });
}

export function agentError(request: Request, error: unknown) {
  if (!(error instanceof InsufficientScopeError)) return errorResponse(error);
  return challenge(request, 403, { error: error.message, code: error.code, scope: error.scope }, error.grantedScopes);
}

/** Connecting again helps with every refused token but this one, so only this one gets its own reason. */
async function refusal(identity: Request) {
  try { await assertPresentedBearerAlive(identity, null); } catch (error) {
    if (!(error instanceof TokenRejectedError)) throw error;
    if (error.code === "token_not_admitted") return { code: error.code, error: error.message };
  }
  return { code: "invalid_token", error: "The Bearer token is invalid, expired or revoked" };
}

/**
 * An agent token or a management credential opens Sites alone. So does a token of the sign-in provider, which is how somebody gets their management
 * credential over MCP: nothing but that exchange works with it, and the exchange checks it.
 */
async function admitsSites(identity: Request) {
  if (!config.hostedSites) return false;
  if (presentsAgentToken(identity)) return resolveCaller(identity, Date.now()).then(Boolean, error => { if (error instanceof SiteError) return false; throw error; });
  return !!config.managementOidc && /^Bearer eyJ[\w-]+\.[\w-]+\.[\w-]+$/.test(identity.headers.get("authorization") ?? "");
}

export async function admitAgent(request: Request) {
  const { headers } = request;
  if (headers.has("origin") && !isSameOrigin(request)) return Response.json({ error: "Cross-site request rejected" }, { status: 403 });
  const charge = (key: string, scale: number, places = 1) => checkRateLimit(request, Date.now(), "mcp-" + key, rateLimit.burst * scale, rateLimit.perMin * scale, places);
  charge("admission:" + clientKey(request), 12);
  const authorization = headers.get("authorization");
  if (!authorization?.startsWith("Bearer ")) return challenge(request, 401, { code: "unauthorized", error: "A Bearer token is required: an OAuth access token, a personal token or the operator token" });
  const identity = new Request(request.url, { headers: { authorization } });
  for (const key of [ACCOUNT_HEADER, "host", "x-forwarded-proto"]) if (headers.has(key)) identity.headers.set(key, headers.get(key)!);
  const operator = isAdmin(identity), agent = await admitsSites(identity);
  const session = operator || agent ? null : await resolveSession(identity);
  if (!operator && !agent && !session) return challenge(request, 401, await refusal(identity));
  type Message = { method?: string; params?: { name?: string; arguments?: { path?: unknown; original?: unknown; offset?: unknown; operation_key?: unknown; action?: unknown } } } | null;
  return (body: Message | Message[]) => {
    const tools = [body].flat().map(message => message?.method === "tools/call" ? message.params : undefined); // A batch gets the same checks as separate calls.
    const scopes = session?.scopes;
    for (const tool of scopes ? tools : []) {
      // An unkeyed action and these two personal ones can only read. The handlers independently require write access for the rest.
      const reads = tool?.name === "reslope_action_run" ? tool.arguments?.operation_key === undefined
        : tool?.name === "reslope_data_personal" && ["review", "export"].includes(String(tool.arguments?.action));
      const scope = reads
        ? SCOPE_READ : tool && requiredScopeForTool(String(tool.name ?? ""));
      if (scope && !scopes!.includes(scope)) return challenge(request, 403, {
        code: "insufficient_scope", scope, error: `This connection was authorized for reading only; authorize it again with ${scope} to use this tool`,
      }, scopes);
    }
    const transfers = tools.filter(tool => tool?.name === "reslope_upload_write" || (tool?.name === "reslope_export" && (typeof tool.arguments?.path === "string" || (tool.arguments?.original === true && tool.arguments.offset !== undefined)))).length;
    const budgets = [["operation:", 1, tools.length - transfers, "messages"], ["transfer:", 12, transfers, "file parts"]] as const;
    for (const [, scale, places, what] of budgets) {
      // Such a batch would never pass, however long the client waits.
      if (rateLimit.enabled && places > rateLimit.burst * scale) {
        return Response.json({ code: "batch_too_large", error: `Too many ${what} in one request: send at most ${rateLimit.burst * scale} at a time` }, { status: 400, headers: { "cache-control": "no-store" } });
      }
    }
    captureMcpMessage(request, session?.userId ?? null, body);
    for (const [budget, scale, places] of budgets) if (places) charge(budget + sha256hex(authorization), scale, places);
  };
}
