import { requestBase } from "@/lib/public-base";
import { SCOPES, supported } from "@/lib/delegation/scopes";
import { emaEnabled, JWT_BEARER_GRANT } from "@/lib/oauth-ema";
import { policy } from "@/lib/settings";

export const cors = {
  "access-control-allow-origin": "*", "access-control-max-age": "86400",
  "access-control-allow-methods": "GET, POST, OPTIONS",
  "access-control-allow-headers": "authorization, content-type, mcp-protocol-version",
};
export const preflight = () => new Response(null, { status: 204, headers: cors });
const document = (body: object) => Response.json(body, { headers: { ...cors, "cache-control": "public, max-age=300" } });
export const keys = () => document({ keys: [] });

export function resource(path: "api" | "mcp") {
  return (request: Request) => {
    const issuer = requestBase(request);
    return document({
      resource: issuer + "/" + path, resource_name: "reslope", resource_documentation: issuer + "/for-agents",
      scopes_supported: SCOPES, authorization_servers: [issuer], bearer_methods_supported: ["header"],
    });
  };
}

function discovery(request: Request, openid: boolean) {
  const issuer = requestBase(request);
  const endpoint = (name: string) => issuer + "/oauth/" + name;
  const methods = ["none", "client_secret_post", "client_secret_basic"];
  const grants = ["authorization_code", "refresh_token"];
  if (emaEnabled()) grants.push(JWT_BEARER_GRANT);
  return document({
    issuer, service_documentation: issuer + "/for-agents", scopes_supported: supported,
    authorization_endpoint: endpoint("authorize"), authorization_response_iss_parameter_supported: true,
    response_types_supported: ["code"], response_modes_supported: ["query"], code_challenge_methods_supported: ["S256"],
    token_endpoint: endpoint("token"), token_endpoint_auth_methods_supported: methods, grant_types_supported: grants,
    revocation_endpoint: endpoint("revoke"), revocation_endpoint_auth_methods_supported: methods,
    userinfo_endpoint: endpoint("userinfo"), client_id_metadata_document_supported: true,
    registration_endpoint: policy.oauth.dcrEnabled ? endpoint("register") : undefined,
    ...(openid && { jwks_uri: endpoint("jwks"), subject_types_supported: ["public"], id_token_signing_alg_values_supported: ["RS256"] }),
  });
}
export const authorizationServer = (request: Request) => discovery(request, false);
export const openidConfiguration = (request: Request) => discovery(request, true);
export const protectedResource = resource("mcp");
