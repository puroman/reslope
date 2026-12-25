import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { pathToFileURL } from "node:url";

const SHELL_MEDIA_TYPE = "application/vnd.reslope.shell+json";

async function shellPage(url, request) {
  const response = await request(url, { redirect: "manual", headers: { accept: SHELL_MEDIA_TYPE } });
  const type = response.headers.get("content-type");
  assert.equal(type, SHELL_MEDIA_TYPE, `${url} was not answered by the web component (HTTP ${response.status}, ${type})`);
  return { status: response.status, page: (await response.json()).page };
}

export async function assertGatewayRoutes(base, request = fetch) {
  base = base.replace(/\/+$/, "");
  const { origin, pathname: mount } = new URL(base);

  const pages = [
    ["/", "home"],
    ["/?scope=public", "home"],
    ["/for-agents", "agent-setup"],
    ["/activate", "activate"],
    ["/oauth/authorize", "authorize"],
  ];
  for (const [path, expected] of pages) {
    const { page } = await shellPage(base + path, request);
    assert.equal(page, expected, `${base}${path} rendered the ${page} page`);
  }
  const missing = await shellPage(`${base}/route-check-${randomUUID()}`, request);
  assert.deepEqual(missing, { status: 404, page: "not-found" }, "Unknown browser URLs must reach web and answer 404");

  const stripped = await request(`${base}/oauth/authorize/for-agents`, { redirect: "manual", headers: { accept: SHELL_MEDIA_TYPE } });
  assert.equal(stripped.status, 404,
    `${base}/oauth/authorize/for-agents answered ${stripped.status}: the gateway strips the /oauth/authorize prefix before web`);

  const discovery = `${origin}/.well-known/oauth-authorization-server${mount === "/" ? "" : mount}`;
  const metadata = await request(discovery, { redirect: "manual" });
  assert.equal(metadata.status, 200, discovery);
  const { authorization_endpoint: endpoint, token_endpoint: token } = await metadata.json();
  assert.equal(endpoint, `${base}/oauth/authorize`, "Advertised authorization endpoint");
  assert.equal((await shellPage(endpoint, request)).page, "authorize", `${endpoint} must render the consent page`);
  assert.equal(token, `${base}/oauth/token`, "Advertised token endpoint");

  const me = await request(`${base}/api/v1/auth/me`, { redirect: "manual" });
  assert.equal(me.status, 200, `${base}/api/v1/auth/me`);
  assert.match(me.headers.get("content-type") ?? "", /^application\/json/, `${base}/api/v1/auth/me must reach the API`);
  const tokenGet = await request(token, { redirect: "manual" });
  assert.notEqual(tokenGet.headers.get("content-type"), SHELL_MEDIA_TYPE, `${token} must reach the API`);
  assert.doesNotMatch(tokenGet.headers.get("content-type") ?? "", /^text\/html/, `${token} must reach the API, not web`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  assert(process.argv[2], "Usage: bun scripts/test-gateway-routes.mjs <base-url>");
  await assertGatewayRoutes(process.argv[2]);
  console.log("PASS: web pages, consent route, prefix preservation and API routes reach the right component");
}
