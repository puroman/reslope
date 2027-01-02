import { openAppSession } from "@/lib/application/identity/app-session";
import * as linked from "@/lib/application/identity/linked-accounts";
import * as exchange from "@/lib/application/identity/exchange";
import * as discovery from "@/lib/application/identity/discovery";
import { identityRouter, withParam, withRequest } from "./identity-router";
import * as identity from "@/lib/application/identity";
import * as adoption from "@/lib/application/identity/adopt";
import * as backchannelLogout from "@/lib/application/identity/backchannel-logout";
import * as consent from "@/lib/application/identity/consent";
import * as csrf from "@/lib/csrf";
import { logout } from "@/lib/application/identity/browser";
import * as personalTokens from "@/lib/application/identity/tokens";

export function identityRoutes() {
  return identityRouter({
    "/api/v1/auth/me": { GET: withRequest(identity.GET) },
    "/api/v1/auth/csrf": { GET: withRequest(csrf.GET) },
    "/api/v1/auth/app-session": { POST: withRequest(openAppSession) },
    "/api/v1/auth/logout": { POST: withRequest(logout) },
    "/api/auth/backchannel-logout": { POST: withRequest(backchannelLogout.POST) },
    "/api/v1/device/start": { POST: withRequest(linked.deviceStart) },
    "/api/v1/device/poll": { POST: withRequest(linked.devicePoll) },
    "/api/v1/device/approve": { POST: withRequest(linked.deviceApprove) },
    "/api/v1/me/adopt": { GET: withRequest(adoption.GET), POST: withRequest(adoption.POST) },
    "/api/v1/me/connections": { GET: withRequest(linked.listConnections) },
    "/api/v1/me/connections/:id": { DELETE: withParam("id", linked.disconnect) },
    "/api/v1/me/tokens": { GET: withRequest(personalTokens.GET), POST: withRequest(personalTokens.POST) },
    "/api/v1/me/tokens/current": { DELETE: withRequest(personalTokens.endCurrent) },
    "/api/v1/me/tokens/:id": { DELETE: withParam("id", personalTokens.DELETE) },
    "/api/v1/oauth/authorize": { GET: withRequest(consent.authorize) },
    "/oauth/decision": { GET: consent.postOnly, POST: withRequest(consent.decide) },
    "/oauth/jwks": { GET: discovery.keys, OPTIONS: discovery.preflight },
    "/oauth/register": { GET: exchange.register.GET, POST: withRequest(exchange.register.POST), OPTIONS: exchange.register.OPTIONS },
    "/oauth/revoke": { GET: exchange.revoke.GET, POST: withRequest(exchange.revoke.POST), OPTIONS: exchange.revoke.OPTIONS },
    "/oauth/token": { GET: exchange.token.GET, POST: withRequest(exchange.token.POST), OPTIONS: exchange.token.OPTIONS },
    "/oauth/userinfo": { GET: withRequest(exchange.profile), POST: withRequest(exchange.profile), OPTIONS: discovery.preflight },
  });
}

export function discoveryRoutes(mount = "") {
  const mcpResource = { GET: withRequest(discovery.protectedResource), OPTIONS: discovery.preflight };
  return identityRouter({
    [`/.well-known/oauth-authorization-server${mount}`]: { GET: withRequest(discovery.authorizationServer), OPTIONS: discovery.preflight },
    [`/.well-known/openid-configuration${mount}`]: { GET: withRequest(discovery.openidConfiguration), OPTIONS: discovery.preflight },
    [`/.well-known/oauth-protected-resource${mount}`]: mcpResource,
    [`/.well-known/oauth-protected-resource${mount}/mcp`]: mcpResource,
    [`/.well-known/oauth-protected-resource${mount}/api`]: { GET: withRequest(discovery.resource("api")), OPTIONS: discovery.preflight },
  });
}
