import { randomUUID } from "node:crypto";
import { exportJWK, generateKeyPair, SignJWT } from "jose";
import { beforeEach, vi } from "vitest";
import { __resetDiscoveryForTests } from "@/lib/oidc";
import { __resetRateLimitForTests } from "@/lib/ratelimit";
import { browserAccounts, client, issuer, mountAt } from "./browser-account";

const algorithm = "RS256";
const keys = generateKeyPair(algorithm);
const header = { alg: algorithm, kid: "local" };

export function loginProvider() {
  browserAccounts({ oidc: true });
  const exchanges = new Map<string, () => Promise<string>>();
  const forms: URLSearchParams[] = [];

  beforeEach(async () => {
    mountAt("");
    __resetDiscoveryForTests();
    __resetRateLimitForTests();
    forms.length = 0;
    exchanges.clear();
    const publicKey = await exportJWK((await keys).publicKey);
    vi.stubGlobal("fetch", async (url: string | URL, init?: RequestInit) => {
      switch (String(url)) {
        case issuer + "/.well-known/openid-configuration":
          return Response.json({
            issuer, authorization_endpoint: issuer + "/choose", token_endpoint: issuer + "/exchange",
            jwks_uri: issuer + "/keys",
          });
        case issuer + "/keys": return Response.json({ keys: [{ ...publicKey, ...header }] });
        case issuer + "/exchange": {
          const form = new URLSearchParams(String(init?.body));
          forms.push(form);
          const issue = exchanges.get(form.get("code")!);
          if (!issue) return new Response(null, { status: 400 });
          return Response.json({ id_token: await issue() });
        }
        default: throw new Error("Unexpected identity request");
      }
    });
  });

  function authorize(params: URLSearchParams, claims: Record<string, unknown> = {}, pause?: () => Promise<void>) {
    const code = randomUUID();
    exchanges.set(code, async () => {
      await pause?.();
      return new SignJWT({ sub: randomUUID(), nonce: params.get("nonce"), ...claims })
        .setProtectedHeader(header).setIssuer(issuer).setAudience(client).setIssuedAt().setExpirationTime("3m")
        .sign((await keys).privateKey);
    });
    return code;
  }
  return { authorize, forms };
}
