import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { once } from "node:events";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import type { TestContext } from "node:test";
import type { BrowserContext } from "puppeteer-core";

export async function assertNativeOAuth(t: TestContext, browserContext: BrowserContext, { publicUrl, ownerId, slug, title }: {
  publicUrl: string; ownerId: string; slug: string; title: string;
}) {
  const receiver = createServer((request, response) => {
    const { pathname } = new URL(request.url!, "http://127.0.0.1");
    const isCallback = request.method === "GET" && pathname === "/callback";
    response.writeHead(isCallback ? 200 : 404, { "content-type": "text/plain; charset=utf-8" });
    response.end(isCallback ? "You may return to the native client." : "Not found");
  });
  receiver.listen(0, "127.0.0.1");
  await once(receiver, "listening");
  t.after(() => new Promise(resolve => {
    receiver.close(resolve);
    receiver.closeAllConnections();
  }));

  const redirectUri = `http://127.0.0.1:${(receiver.address() as AddressInfo).port}/callback`;
  const name = "Native cross-client acceptance";
  const resource = publicUrl + "/api";
  async function request(path: string, status: number, options?: RequestInit) {
    const response = await fetch(publicUrl + path, { ...options, signal: AbortSignal.timeout(5000), redirect: "manual" });
    assert.equal(response.status, status, path.split("?", 1)[0]);
    return response;
  }
  function postForm(path: string, fields: Record<string, string>, status = 200) {
    return request(path, status, { method: "POST", body: new URLSearchParams(fields) });
  }

  const discovery = await request("/.well-known/oauth-protected-resource/api", 200);
  assert.equal((await discovery.json()).resource, resource);
  const registered = await request("/oauth/register", 201, {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ client_name: name, token_endpoint_auth_method: "none", redirect_uris: [redirectUri] }),
  });
  const { client_id } = await registered.json();
  const verifier = randomBytes(32).toString("base64url");
  const state = randomBytes(18).toString("base64url");
  const query = new URLSearchParams({
    client_id, redirect_uri: redirectUri, response_type: "code", scope: "artifacts:read", resource, state,
    code_challenge_method: "S256", code_challenge: createHash("sha256").update(verifier).digest("base64url"),
  });

  const page = await browserContext.newPage();
  let code: string | null;
  try {
    await page.setJavaScriptEnabled(false);
    await page.setExtraHTTPHeaders({ "accept-language": "en-US" });
    const consent = await page.goto(`${publicUrl}/oauth/authorize?${query}`, { waitUntil: "domcontentloaded" });
    assert.equal(consent?.status(), 200);
    assert.equal(await page.$eval("main h1", heading => heading.textContent), `Allow ${name} to use your artifacts?`);
    const allow = 'main form[action$="/oauth/decision"] button[name="decision"][value="allow"]';
    const [callback] = await Promise.all([page.waitForNavigation({ waitUntil: "domcontentloaded" }), page.click(allow)]);
    assert.equal(callback?.status(), 200);
    const returned = new URL(page.url());
    assert.equal(returned.origin + returned.pathname, redirectUri);
    assert.equal(returned.searchParams.get("iss"), publicUrl);
    assert.equal(returned.searchParams.get("state"), state);
    code = returned.searchParams.get("code");
    assert.ok(code, "the actual browser redirect carries a code");
  } finally {
    await page.close();
  }

  const issued = await (await postForm("/oauth/token", {
    grant_type: "authorization_code", client_id, redirect_uri: redirectUri, code, code_verifier: verifier, resource,
  })).json();
  const feedPath = "/api/v1/feed?" + new URLSearchParams({ scope: "owned", q: title });
  async function readPrivateFeed(token: string, status = 200) {
    const response = await request(feedPath, status, { headers: { authorization: `Bearer ${token}` } });
    if (status === 401) return;
    const feed = await response.json();
    assert.equal(feed.viewer.userId, ownerId);
    assert.equal(feed.total, 1);
    assert.deepEqual(feed.sites.map((site: { slug: string }) => site.slug), [slug]);
    assert.equal(feed.sites[0].access, "private");
  }
  assert.equal(issued.scope, "artifacts:read");
  await readPrivateFeed(issued.access_token);

  const refresh = { grant_type: "refresh_token", client_id, resource };
  const renewed = await (await postForm("/oauth/token", { ...refresh, refresh_token: issued.refresh_token })).json();
  assert.equal(renewed.scope, "artifacts:read");
  await readPrivateFeed(issued.access_token, 401);
  await readPrivateFeed(renewed.access_token);
  await postForm("/oauth/revoke", { client_id, token: renewed.refresh_token, token_type_hint: "refresh_token" });
  await readPrivateFeed(renewed.access_token, 401);
  const revoked = await postForm("/oauth/token", { ...refresh, refresh_token: renewed.refresh_token }, 400);
  assert.equal((await revoked.json()).error, "invalid_grant");
}
