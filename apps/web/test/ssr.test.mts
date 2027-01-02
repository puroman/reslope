import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { createServer, request as httpRequest } from "node:http";
import type { AddressInfo } from "node:net";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { FIXTURE_CARD_PNG, startFixtureApi, startWeb } from "./fixtures.mts";

const pagePolicy = "frame-ancestors 'none'; object-src 'none'; base-uri 'self'";

function assertShellHeaders(response: any) {
  assert.equal(response.headers.get("x-frame-options"), "DENY");
  assert.equal(response.headers.get("content-security-policy"), pagePolicy);
  assert.equal(response.headers.get("referrer-policy"), "no-referrer");
  assert.equal(response.headers.get("x-content-type-options"), "nosniff");
}

for (const basePath of ["", "/team/artifacts"]) {
  test(`built SSR, errors, and assets at ${basePath || "/"}`, async t => {
    const api = await startFixtureApi(t, { apiPath: "/internal" });
    const origin = await startWeb(t, api.apiUrl, { basePath, publicUrl: `https://example.test${basePath}` });
    const base = origin + basePath;
    const response = await fetch(base + "/");
    assert.equal(response.status, 200);
    assertShellHeaders(response);
    assert.equal(response.headers.get("x-robots-tag"), null);
    assert.equal(response.headers.get("strict-transport-security"), null);
    assert.match(response.headers.get("content-type")!, /text\/html/);
    assert.equal(response.headers.get("content-language"), "en");
    const home = await response.text();
    assert.match(home, /^<!doctype html><html lang="en"/i);
    assert.match(home, /<title>Sample Workspace<\/title>/);
    assert.match(home, /id="signin-landing-title">Sample Workspace<\/h1>/);
    assert.doesNotMatch(home, /class="app-shell/);
    assert.match(home, /property="og:title" content="Sample Workspace"/);
    assert.ok(home.includes(`href="https://example.test${basePath || "/"}"`));
    assert.match(home, new RegExp(`href="${basePath}/for-agents"[^>]*>Connect an agent<`));
    assert.doesNotMatch(home, /Sample Member|Team planning notes|Public field guide/);
    assert.deepEqual(api.requests.map(({ path }) => path).sort(), ["/internal/api/v1/feed", "/internal/api/v1/instance"]);
    assert.ok(api.requests.every(({ cookie, authorization }) => cookie === undefined && authorization === undefined));
    assert.match(home, /data-sign-in="team"/);

    for (const asset of [
      { ext: "js", type: /javascript/ },
      { ext: "css", type: /text\/css/ },
    ]) {
      const path = [...home.matchAll(/(?:href|src)="([^"]+)"/g)].map(match => match[1]).find(url => url.endsWith("." + asset.ext));
      assert.ok(path?.startsWith(basePath + "/_web/assets/"), `missing ${asset.ext} asset`);
      assert.match(path!.split("/").at(-1)!, new RegExp(`-[a-z0-9_-]+\\.${asset.ext}$`, "i"));
      const response = await fetch(origin + path, { headers: { "x-forwarded-proto": "https" } });
      assert.equal(response.status, 200);
      assert.match(response.headers.get("content-type")!, asset.type);
      assert.match(response.headers.get("cache-control")!, /immutable/);
      assert.equal(response.headers.get("referrer-policy"), "no-referrer");
      assert.equal(response.headers.get("x-content-type-options"), "nosniff");
      assert.equal(response.headers.get("x-frame-options"), null);
      assert.equal(response.headers.get("content-security-policy"), null);
      assert.equal(response.headers.get("strict-transport-security"), null);
      const body = await response.text();
      assert.ok(body.length > 0);
      const head = await fetch(origin + path + "?v=1", { method: "HEAD" });
      assert.equal(head.status, 200);
      assert.equal(head.headers.get("content-length"), String(Buffer.byteLength(body)));
      assert.equal(head.headers.get("content-type"), response.headers.get("content-type"));
      assert.equal(head.headers.get("cache-control"), response.headers.get("cache-control"));
      assert.equal(await head.text(), "");
      const post = await fetch(origin + path, { method: "POST" });
      assert.equal(post.status, 405);
      assert.equal(post.headers.get("allow"), "GET, HEAD");
      assert.equal((await fetch(origin + path + ".map")).status, 404);
      if (basePath) assert.equal((await fetch(origin + path!.slice(basePath.length))).status, 404);
      if (asset.ext === "css") {
        assert.match(body, /font-family:InterVariable/);
        const fonts = [...body.matchAll(/url\(["']?([^"'()\s]+\.woff2(?:\?[^"'()\s]*)?)["']?\)/g)];
        assert.equal(fonts.length, 2);
        for (const [, fontPath] of fonts) {
          const url = new URL(fontPath, origin + path);
          assert.equal(url.origin, origin);
          assert.ok(url.pathname.startsWith(basePath + "/_web/assets/"));
          const font = await fetch(url);
          assert.equal(font.status, 200);
          assert.equal(font.headers.get("content-type"), "font/woff2");
          assert.equal(Buffer.from(await font.arrayBuffer()).subarray(0, 4).toString(), "wOF2");
        }
      }
    }

    const publicResponse = await fetch(base + "/?scope=public&lang=zh-CN", {
      headers: { "accept-language": "en", cookie: "reslope_locale=en", "x-forwarded-proto": "https , http" },
    });
    assert.equal(publicResponse.status, 200);
    assertShellHeaders(publicResponse);
    assert.equal(publicResponse.headers.get("strict-transport-security"), "max-age=31536000");
    assert.equal(publicResponse.headers.get("content-language"), "en");
    assert.doesNotMatch(publicResponse.headers.get("set-cookie") ?? "", /reslope_locale_url=/);
    const listing = await publicResponse.text();
    assert.match(listing, /<h1 class="app-heading [^"]*" tabindex="-1">Public<\/h1>/);
    assert.match(listing, /Public field guide/);
    assert.ok(listing.includes(`href="https://example.test${basePath}/?scope=public"`));

    const head = await fetch(base + "/?scope=public", { method: "HEAD", headers: { "x-forwarded-proto": "http, https" } });
    assert.equal(head.status, 200);
    assertShellHeaders(head);
    assert.equal(head.headers.get("strict-transport-security"), null);
    assert.match(head.headers.get("content-type")!, /text\/html/);
    assert.equal(await head.text(), "");

    const oldBookmark = await fetch(base + "/me?tab=collab&q=one%26two", { redirect: "manual" });
    assert.equal(oldBookmark.status, 307);
    assert.equal(new URL(oldBookmark.headers.get("location")!, base).pathname, basePath || "/");
    assert.equal(new URL(oldBookmark.headers.get("location")!, base).search, "?scope=collab&q=one%26two");
    const collection = await fetch(base + "/c/fixture-collection");
    assert.equal(collection.status, 200);
    assert.equal(collection.headers.get("x-robots-tag"), "noindex, nofollow");
    assert.equal(collection.headers.get("cache-control"), "private, no-store");
    const collectionHtml = await collection.text();
    assert.match(collectionHtml, /class="lib-grid [^>]*aria-busy="true"/);
    assert.match(collectionHtml, /class="lib-collection /);
    assert.match(collectionHtml, /class="app-head [^"]*lib-collection-bar /);
    assert.ok(collectionHtml.includes(`aria-label="Sample Workspace home"`));
    assert.doesNotMatch(collectionHtml, /Owned 00|Fixture folder/);

    api.fail();
    const beforeMissing = api.requests.length;
    const missing = await fetch(base + "/missing");
    assert.equal(missing.status, 404);
    assertShellHeaders(missing);
    const missingReads = api.requests.slice(beforeMissing);
    assert.deepEqual(missingReads.map(request => request.path), ["/internal/api/v1/instance"]);
    assert.ok(!missingReads[0]!.cookie && !missingReads[0]!.authorization);
    assert.equal(missing.headers.get("x-robots-tag"), "noindex");
    const missingHtml = await missing.text();
    assert.ok(missingHtml.includes("Sample Workspace"));
    assert.match(missingHtml, /<h1[^>]*>Page not found<\/h1>/);
    assert.ok(missingHtml.includes(`href="${basePath || "/"}"`));
    assert.equal((await fetch(base + "/publish")).status, 404);
    const notices = await fetch(base + "/_web/THIRD-PARTY.txt");
    assert.equal(notices.status, 200);
    assert.match(await notices.text(), /SIL OPEN FONT LICENSE/i);
    for (const file of ["assets/missing.js", ".vite/manifest.json", "licenses.json"]) {
      assert.equal((await fetch(base + "/_web/" + file)).status, 404);
    }
    if (basePath) assert.equal((await fetch(origin + "/for-agents")).status, 404);

    const down = await fetch(base + "/");
    assert.equal(down.status, 502);
    assertShellHeaders(down);
    const downHtml = await down.text();
    assert.match(downHtml, /<h1[^>]*>Could not load this page<\/h1>/);
    assert.match(downHtml, /Try again/);
    assert.doesNotMatch(downHtml, /Synthetic internal details/);
    // Agents still find their guide in the source and in the answer, but a person does not read about it.
    assert.match(downHtml, /<meta name="artifact-agent-help" content="To connect an agent, add [^" ]*\/mcp /);
    assert.doesNotMatch(downHtml.slice(downHtml.indexOf("<body")).replace(/<script[\s\S]*?<\/script>/g, ""), /Agent access|device\/start/);
  });
}

test("SSR uses the account feed privately and shows a visitor the Public view without credentials", async t => {
  const api = await startFixtureApi(t, { apiPath: "/upstream" });
  const basePath = "/team/artifacts";
  const origin = await startWeb(t, api.apiUrl, { basePath, publicUrl: "https://work.example.test" + basePath });
  const web = origin + basePath;
  const memberCookie = "__Host-reslope_session=member";
  const memberHeaders = {
    cookie: memberCookie,
    authorization: "Bearer synthetic-inbound-credential",
    "x-forwarded-proto": "https, http",
  };
  const search = "?scope=feed&folder=work&sharing=shared&tag=project%3Aalpha&tag=format%3Areport&page=1&lang=en";
  const response = await fetch(web + "/" + search, { headers: memberHeaders });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "private, no-store");
  const signedIn = await response.text();
  assert.doesNotMatch(signedIn, /Signed in as Sample Member/);
  assert.match(signedIn, /id="feed-collections"/);
  assert.match(signedIn, /data-result-count="13"/);
  assert.deepEqual([...signedIn.matchAll(/data-artifact-id="([^"]+)"/g)].map(([, id]) => id), ["team-13"]);
  assert.doesNotMatch(signedIn, /Public field guide|synthetic-private-user-id|synthetic-inbound-credential|data-sign-in/);

  const feed = api.requests.find(request => request.path === "/upstream/api/v1/feed");
  assert.equal(feed!.cookie, memberCookie);
  assert.equal(feed!.protocol, "https");
  assert.equal(feed!.authorization, undefined);
  assert.deepEqual([...new URLSearchParams(feed!.search)], [
    ["scope", "feed"], ["folder", "work"], ["sharing", "shared"],
    ["tag", "project:alpha"], ["tag", "format:report"], ["page", "1"], ["controls", "cards"],
  ]);

  const routeData = await fetch(web + "/" + search, {
    headers: { ...memberHeaders, accept: "application/vnd.reslope.shell+json" },
  });
  assert.equal(routeData.status, 200);
  assert.equal(routeData.headers.get("cache-control"), "private, no-store");
  assert.match(routeData.headers.get("vary")!, /Cookie/);
  const payload = await routeData.json();
  assert.deepEqual(payload.presentation.viewer, { identityDigest: createHash("sha256").update("synthetic-private-user-id").digest("hex"), name: "Sample Member", guest: false });
  assert.deepEqual(payload.presentation.items.map(({ id }: { id: any }) => id), ["team-13"]);

  const visitor = await fetch(web + "/?scope=public&folder=work");
  assert.equal(visitor.status, 200);
  const publicHtml = await visitor.text();
  assert.match(publicHtml, /Public field guide/);
  assert.deepEqual([...publicHtml.matchAll(/id="feed-scope-([a-z]+)"/g)].map(([, scope]) => scope), ["public"], "every other place needs an account");
  assert.doesNotMatch(publicHtml, /id="feed-(collections|templates|notifications|pins|places)"/);
  assert.doesNotMatch(publicHtml, /data-ui-action="upload"/, "a visitor without an account cannot upload");
  assert.doesNotMatch(publicHtml, /Sample Member|Team planning notes|synthetic-private-user-id/);
  assert.ok(api.requests.filter(request => !request.path.endsWith("/feed")).every(request =>
    request.cookie === undefined && request.protocol === undefined && request.authorization === undefined));
});

test("anonymous, guest and forbidden feed states stay distinct", async t => {
  const api = await startFixtureApi(t);
  const basePath = "/workspace";
  const web = (await startWeb(t, api.apiUrl, { basePath })) + basePath;
  const response = await fetch(web + "/?scope=owned&tag=project%3Aalpha");
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "private, no-store");
  const home = await response.text();
  assert.doesNotMatch(home, /Sample Member|Team planning notes|data-artifact-id/);
  for (const [kind, guest] of [["team", false], ["guest", true]]) {
    const href = home.match(new RegExp(`data-sign-in="${kind}" href="([^"]+)"`))![1].replaceAll("&amp;", "&");
    const login = new URL(href, web);
    assert.equal(login.pathname, basePath + "/api/auth/login");
    assert.equal(login.searchParams.get("return_to"), basePath + "/?scope=owned&tag=project%3Aalpha");
    assert.equal(login.searchParams.get("guest"), guest ? "1" : null);
  }

  const guest = await (await fetch(web, { headers: { cookie: "reslope_session=guest" } })).text();
  const guestState = JSON.parse(guest.match(/<script id="web-state" type="application\/json">([^<]+)<\/script>/)![1]);
  assert.equal(guestState.hydration.loaderData.home.presentation.viewer.guest, true);
  assert.match(guest, /data-result-count="0"/);
  assert.match(guest, /<h2[^>]*>Nothing here yet<\/h2>.*Ask your agent to publish something, or upload a file\./s);
  const uploads = (html: string) => html.match(/data-ui-action="upload"/g)?.length;
  assert.equal(uploads(guest), 1, "the top bar has the only button");
  const listed = async (query: string) => (await fetch(web + "/?" + query, { headers: { cookie: "reslope_session=guest" } })).text();
  assert.match(await listed("scope=owned"), /Nothing here yet/);
  assert.match(await listed("scope=owned&intent=update"), /Nothing here yet/);
  assert.match(await listed("scope=pinned"), /Nothing here yet.*Pin an artifact to find it here\./s);
  for (const query of ["scope=owned&kind=single", "scope=feed&tag=project%3Aalpha"]) {
    const other = await listed(query);
    assert.doesNotMatch(other, /Nothing here yet/, query);
    assert.match(other, /aria-label="Clear filters"/, "an old address with a filter that has no control can still be cleared");
    assert.equal(uploads(other), 1, query);
  }
  const setup = await (await fetch(web + "/for-agents")).text();
  assert.match(setup, /<h1/);
  assert.doesNotMatch(guest, /data-sign-in|Team planning notes|synthetic-private-user-id|synthetic-private-guest-id/);

  const denied = await fetch(web, { headers: { cookie: "reslope_session=denied" } });
  assert.equal(denied.status, 403);
  assert.equal(denied.headers.get("cache-control"), "private, no-store");
  const protocolError = await fetch(web, { method: "POST", headers: { "x-forwarded-proto": "https" } });
  const connector = web.replace("http:", "https:") + "/mcp";
  assert.ok(protocolError.headers.get("Artifact-Agent-Help")!.includes(connector));
  assert.ok((await protocolError.text()).includes(connector));
  const deniedHtml = await denied.text();
  assert.match(deniedHtml, /<h1[^>]*>Access denied<\/h1>/);
  const visible = deniedHtml.split('<script id="web-state"')[0];
  assert.ok(visible.includes(web + "/mcp"));
  assert.match(visible, /reslope_read/);
  const missing = await fetch(web + "/no-such-page");
  assert.equal(missing.status, 404);
  assert.ok((await missing.text()).includes(web + "/api/v1/device/start"));
  assert.doesNotMatch(deniedHtml, /Synthetic grant details|Team planning notes|data-sign-in/);

  const disabledApi = await startFixtureApi(t, { signInEnabled: false });
  const disabledWeb = await startWeb(t, disabledApi.apiUrl);
  assert.doesNotMatch(await (await fetch(disabledWeb)).text(), /data-sign-in/);
});

test("the addresses of removed pages lead to the pages that replace them", async t => {
  const api = await startFixtureApi(t);
  const basePath = "/workspace";
  const web = await startWeb(t, api.apiUrl, { basePath, publicUrl: "https://work.example.test" + basePath });
  for (const [old, next] of [
    ["/explore", "/?scope=public"],
    ["/explore?scope=owned&folder=work&sharing=shared&tab=mine&q=one%26two&sort=title", "/?scope=public&q=one%26two&sort=title"],
    ["/notifications?unread=1", "/inbox"],
    ["/publish-from-page", "/"],
    ["/s/q3/edit", "/s/q3?browser=1"],
    ["/s/q3/edit?version=ver-prior&t=edit-secret&entry=index.html", "/s/q3?version=ver-prior&browser=1"],
    ["/s/q3/edit?share=share-secret&t=edit-secret", "/v/share-secret"],
    ["/s/q3/edit?share=share-secret&version=ver-prior", "/v/share-secret?version=ver-prior"],
    ["/s/q3/edit?share=..%2F..%2Fadmin%3Fa", "/v/..%2F..%2Fadmin%3Fa"],
  ]) {
    const response = await fetch(web + basePath + old, { redirect: "manual" });
    assert.equal(response.status, 307, old);
    assert.equal(response.headers.get("location"), basePath + next.replace(/^\/(?=\?|$)/, ""), old);
    assertShellHeaders(response);
    assert.doesNotMatch(await response.text(), /secret/, old);
  }
  assert.deepEqual(api.requests, [], "a redirect needs nothing from the API");
});

test("SSR hydration JSON escapes upstream HTML", async t => {
  const api = await startFixtureApi(t);
  const web = await startWeb(t, api.apiUrl);
  api.setDisplayName("Unsafe </script><script>alert(1)</script>");
  const escaped = await (await fetch(web)).text();
  assert.doesNotMatch(escaped, /<script>alert\(1\)<\/script>/);
  const state = JSON.parse(escaped.match(/<script id="web-state" type="application\/json">([^<]+)<\/script>/)![1]);
  assert.equal(state.hydration.loaderData.home.instance.displayName, "Unsafe </script><script>alert(1)</script>");
});

test("the shell honors a padded uppercase indexing opt-out", async t => {
  const api = await startFixtureApi(t, { apiPath: "/internal" });
  const web = await startWeb(t, ` ${api.apiUrl}/ `, { indexing: "  OFF  " });
  const home = await fetch(web);
  assert.equal(home.status, 200);
  assert.equal(home.headers.get("x-robots-tag"), "noindex, nofollow");
  const homeHtml = await home.text();
  assert.match(homeHtml, /<title>Sample Workspace<\/title>/);
  assert.match(homeHtml, /<meta name="robots" content="noindex, nofollow"/);

  const routeData = await fetch(web + "/?scope=public", {
    headers: { accept: "application/vnd.reslope.shell+json" },
  });
  assert.equal(routeData.status, 200);
  assertShellHeaders(routeData);
  assert.equal(routeData.headers.get("x-robots-tag"), "noindex, nofollow");
  const listing = await routeData.json();
  assert.equal(listing.page, "home");
  assert.equal(listing.robots, "noindex, nofollow");

  const missing = await fetch(web + "/missing");
  assert.equal(missing.status, 404);
  assert.equal(missing.headers.get("x-robots-tag"), "noindex, nofollow");
  await missing.text();
});

test("HTTPS page HSTS honors custom and disabled policies", async t => {
  const api = await startFixtureApi(t);
  for (const [hsts, expected] of [
    ["  max-age=63072000; includeSubDomains  ", "max-age=63072000; includeSubDomains"],
    ["  Off  ", null],
  ] as [string, string | null][]) {
    const web = await startWeb(t, api.apiUrl, { hsts });
    const response = await fetch(web, { headers: { "x-forwarded-proto": "https" } });
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("strict-transport-security"), expected);
    await response.text();
  }
});

for (const basePath of ["", "/migration"]) {
  test(`configured retired hosts redirect only browser pages to the public mount ${basePath || "/"}`, async t => {
    const api = await startFixtureApi(t);
    const publicUrl = "https://canonical.example.test" + basePath;
    const web = await startWeb(t, api.apiUrl, { basePath, publicUrl, redirectHosts: " Retired.Example.Test:9443, canonical.example.test " });
    const page = basePath + "/for-agents?lang=en";
    const request = (path: string, host: any, method = "GET") => new Promise<Response>((resolve, reject) => {
      const req = httpRequest(web + path, { method, headers: { host } }, res => {
        const chunks: any[] = []; res.on("data", chunk => chunks.push(chunk));
        res.on("end", () => resolve(new Response(method === "HEAD" ? null : Buffer.concat(chunks), { status: res.statusCode, headers: res.headers as HeadersInit })));
      });
      req.on("error", reject); req.end();
    });
    const redirected = await request(page, "retired.example.test:8443");
    assert.equal(redirected.status, 308);
    assert.equal(redirected.headers.get("location"), publicUrl + "/for-agents?lang=en");
    const head = await request(page, "retired.example.test", "HEAD");
    assert.equal(head.status, 308);
    assert.equal(await head.text(), "");
    for (const hostname of ["canonical.example.test", "unlisted.example.test"]) {
      const served = await request(page, hostname);
      assert.equal(served.status, 200);
      assert.equal(served.headers.get("location"), null);
      await served.text();
    }
    for (const route of ["/api/v1/auth/me", "/_web/missing.js", "/favicon.ico"]) {
      const served = await request(basePath + route, "retired.example.test");
      assert.notEqual(served.status, 308, route);
      assert.equal(served.headers.get("location"), null);
      await served.text();
    }
  });
}

test("standalone preflight and startup reject a mismatched public mount", async t => {
  const doctor = fileURLToPath(new URL("../../../scripts/deploy/doctor.sh", import.meta.url));
  const apiUrl = "http://127.0.0.1:4300";
  const basePath = "/team/artifacts";
  const publicUrl = "https://example.test/wrong";
  const env = { PATH: process.env.PATH, ENV_FILE: "/dev/null", RESLOPE_API_BASE_URL: apiUrl };

  for (const [mount, url, expectedError] of [
    [undefined, undefined, null],
    [basePath, "https://example.test/team/artifacts/", null],
    [basePath, publicUrl, /RESLOPE_PUBLIC_URL must be an HTTP\(S\) URL matching RESLOPE_BASE_PATH/],
    [basePath + "/", "https://example.test/team/artifacts/", /Invalid RESLOPE_BASE_PATH/],
  ] as [string | undefined, string | undefined, RegExp | null][]) {
    const result = spawnSync("bash", [doctor, "--standalone-web"], {
      encoding: "utf8",
      timeout: 5000,
      env: {
        ...env,
        ...(mount ? { RESLOPE_BASE_PATH: mount } : {}),
        ...(url ? { RESLOPE_PUBLIC_URL: url } : {}),
      },
    });
    assert.ifError(result.error);
    assert.equal(result.status, expectedError ? 1 : 0, result.stderr || String(url));
    if (expectedError) assert.match(result.stderr, expectedError);
  }

  await assert.rejects(startWeb(t, apiUrl, { basePath, publicUrl }), /RESLOPE_PUBLIC_URL.*matching RESLOPE_BASE_PATH/);
});

test("authorization pages are private and consume API outcomes", async t => {
  const basePath = "/team/artifacts";
  const api = await startFixtureApi(t, { apiPath: basePath });
  const web = (await startWeb(t, api.apiUrl, { basePath })) + basePath;
  const cookie = { cookie: "reslope_session=member", authorization: "Bearer private-test-value" };
  const consent = await fetch(web + "/oauth/authorize?client_id=fixture&state=client-state", { headers: cookie });
  assert.equal(consent.status, 200);
  assert.equal(consent.headers.get("x-frame-options"), "DENY");
  assert.equal(consent.headers.get("content-security-policy"), pagePolicy);
  assert.equal(consent.headers.get("referrer-policy"), "same-origin");
  assert.equal(consent.headers.get("cache-control"), "private, no-store");
  assert.equal(consent.headers.get("x-robots-tag"), "noindex, nofollow");
  const html = await consent.text();
  assert.match(html, /Fixture terminal/);
  assert.match(html, /Sample Member/);
  assert.match(html, /127.0.0.1:4123/);
  assert.match(html, /<span class="ds-row-title [^"]*">Read<\/span><span class="ds-row-description [^"]*">Find, open and export your artifacts<\/span>/);
  assert.match(html, /data-tone="warning"/);
  assert.match(html, /name="request" value="fixture-consent-request"/);
  assert.ok(html.includes(`action="${basePath}/oauth/decision"`));
  assert.doesNotMatch(html, /private-test-value|fixture-user-id|synthetic-private-(?:user|guest)-id|name="state"/);
  const context = api.requests.find(request => request.path.endsWith("/api/v1/oauth/authorize"));
  assert.equal(context!.cookie, "reslope_session=member");
  assert.equal(context!.authorization, undefined);
  assert.equal(new URLSearchParams(context!.search).get("state"), "client-state");

  const declined = await fetch(web + "/oauth/authorize?fixture=invalid");
  assert.equal(declined.status, 200);
  assert.match(await declined.text(), /Invalid authorization request/);
  const callback = "http://127.0.0.1:4123/callback?error=invalid_request";
  const redirected = await fetch(web + "/oauth/authorize?" + new URLSearchParams({ fixture: "redirect", callback }), { redirect: "manual" });
  assert.equal(redirected.status, 302);
  assert.equal(redirected.headers.get("location"), callback);
  const login = await fetch(web + "/oauth/authorize?fixture=team-only", { redirect: "manual" });
  assert.equal(login.status, 302);
  const loginUrl = new URL(login.headers.get("location")!, web);
  assert.equal(loginUrl.pathname, basePath + "/api/auth/login");
  assert.equal(loginUrl.searchParams.get("return_to"), "/oauth/authorize?fixture=team-only");

  const activate = await fetch(web + "/activate?code=ABCD-1234", { headers: cookie });
  assert.equal(activate.status, 200);
  assert.equal(activate.headers.get("x-frame-options"), "DENY");
  assert.equal(activate.headers.get("content-security-policy"), pagePolicy);
  const activation = await activate.text();
  assert.match(activation, /Sample Member/);
  assert.match(activation, /name="user_code"[^>]+value="ABCD-1234"/);
  assert.doesNotMatch(activation, /fixture-user-id|synthetic-private-(?:user|guest)-id/);
});

test("anonymous authorization uses the gateway address for API rate limits", async t => {
  const basePath = "/team/artifacts";
  const api = await startFixtureApi(t, { apiPath: basePath, signInEnabled: true });
  const web = (await startWeb(t, api.apiUrl, { basePath })) + basePath;
  const headers = {
    "x-real-ip": "192.0.2.7",
    "x-forwarded-for": "192.0.2.8, 192.0.2.7",
    "x-forwarded-host": "not-the-configured-api.example.test",
    origin: "https://unrelated-origin.example.test",
    authorization: "Bearer unrelated-test-credential",
  };
  const consent = await fetch(web + "/oauth/authorize?client_id=fixture", { headers });
  assert.equal(consent.status, 200);
  assert.match(await consent.text(), /Sign in to connect an app\b/);
  const authorization = api.requests.find(request => request.path === basePath + "/api/v1/oauth/authorize");
  assert.equal(authorization!.realIp, headers["x-real-ip"]);
  assert.equal(authorization!.forwardedFor, headers["x-forwarded-for"]);
  assert.equal(authorization!.cookie, undefined);
  assert.equal(authorization!.authorization, undefined);
  assert.equal(authorization!.forwardedHost, undefined);
  assert.equal(authorization!.origin, undefined);

  const setup = await fetch(web + "/for-agents", { headers });
  assert.equal(setup.status, 200);
  await setup.text();
  const publicReads = api.requests.filter(request => /\/instance$/.test(request.path));
  assert.equal(publicReads.length, 2);
  for (const request of publicReads) {
    assert.equal(request.realIp, undefined);
    assert.equal(request.forwardedFor, undefined);
    assert.equal(request.forwardedHost, undefined);
    assert.equal(request.origin, undefined);
    assert.equal(request.authorization, undefined);
  }
});

test("authorization failure titles and descriptions fall back to English in SSR", async t => {
  const basePath = "/team/artifacts";
  const api = await startFixtureApi(t, { apiPath: basePath });
  const web = (await startWeb(t, api.apiUrl, { basePath })) + basePath;
  const cases = [
    ["Sign-in is not configured", "This server cannot tell which address it is reached at; set RESLOPE_PUBLIC_URL."],
    ["Sign-in is not configured", "This server has no identity provider, so it cannot authorize applications. Ask the operator to configure OIDC sign-in first."],
    ["Too many requests", "Too many authorization requests in a short time. Wait a minute, then start again from the application."],
    ["Invalid authorization request", "The request names no client_id."],
    ["Invalid authorization request", "client_id must appear only once"],
    ["Invalid authorization request", "state is too long"],
    ["Unknown application", "This server does not know the application that sent you here (its client_id is not registered)."],
    ["Unknown application", "This server does not accept apps from client.example.test"],
    ["Unknown application", "Could not load the description of the app (HTTP 503)"],
    ["Unknown application", "The client metadata document is not usable: its client_id does not match the document address"],
    ["Invalid redirect address", "Fixture <client> wants the answer at an address that it did not register. It received nothing."],
    ["Invalid redirect address", "Fixture terminal wants the answer at an address that this server does not allow. It received nothing."],
    ["Sign in in the browser", "Authorizing an application needs a browser sign-in; a session carried by a token cannot approve it."],
  ];
  await Promise.all(cases.map(async ([fixture_title, fixture_message]) => {
    const query = new URLSearchParams({ fixture: "invalid", fixture_title, fixture_message, lang: "zh-CN" });
    const response = await fetch(`${web}/oauth/authorize?${query}`);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("content-language"), "en");
    const html = await response.text();
    assert.ok(html.includes(`>${fixture_title}</h1>`), fixture_title);
    assert.ok(html.includes(`>${fixture_message.replaceAll("<", "&lt;").replaceAll(">", "&gt;")}</p>`), fixture_message);
  }));
});

test("artifact metadata and version-bound preview render only after the API authorizes them", async t => {
  const basePath = "/team/artifacts";
  const api = await startFixtureApi(t, { apiPath: basePath });
  const web = (await startWeb(t, api.apiUrl, { basePath })) + basePath;
  const excludedFile = await fetch(web + "/s/public-a/node_modules/report.html");
  assert.equal(excludedFile.status, 404);
  const privatePage = await fetch(web + "/s/team-a");
  assert.equal(privatePage.status, 404);
  assert.doesNotMatch(await privatePage.text(), /Team planning notes|ver-current|iframe/);

  const readable = await fetch(web + "/s/team-a?version=ver-prior", { headers: { cookie: "reslope_session=member" } });
  assert.equal(readable.status, 200);
  assert.equal(readable.headers.get("cache-control"), "private, no-store");
  assert.equal(readable.headers.get("x-robots-tag"), "noindex, nofollow");
  const html = await readable.text();
  assert.match(html, /<h1[^>]*>Team planning notes<\/h1>/);
  assert.match(html, /data-artifact-version="ver-prior"/);
  assert.match(html, /<meta name="robots" content="noindex, nofollow"/);
  assert.match(html, /<iframe[^>]+allow="fullscreen"/);
  assert.ok(html.includes(basePath + "/api/preview/team-a/?__artifact_version=ver-prior"));
  assert.match(html, /sandbox="[^"]*allow-scripts[^"]*"/);
  assert.doesNotMatch(html, /allow-same-origin/);
});

test("direct artifact SSR forwards reader context only for document visits and navigation", async t => {
  const basePath = "/team/artifacts";
  const api = await startFixtureApi(t, { apiPath: basePath });
  const web = (await startWeb(t, api.apiUrl, { basePath })) + basePath;
  const route = web + "/s/public-a?version=ver-selected";
  const html = await fetch(route, { headers: {
    "user-agent": "Mozilla/5.0 Fixture reader", "x-real-ip": "192.0.2.14",
    "dnt": "1", "sec-gpc": "1", "authorization": "Bearer external-fixture",
  } });
  assert.equal(html.status, 200);
  await html.text();
  assert.deepEqual(api.artifactReads[0], {
    slug: "public-a", view: "reader", version: "ver-selected", agent: "Mozilla/5.0 Fixture reader",
    ip: "192.0.2.14", purpose: undefined, dnt: "1", gpc: "1", authorization: undefined,
  });

  const shell = { accept: "application/vnd.reslope.shell+json" };
  assert.equal((await fetch(route, { method: "HEAD" })).status, 200);
  assert.equal((await fetch(route, { headers: shell })).status, 200);
  assert.equal((await fetch(route, { headers: { ...shell, "x-reslope-reader-navigation": "1" } })).status, 200);
  assert.equal((await fetch(route, { headers: { "user-agent": "FixturePreviewbot/1.0", "sec-purpose": "prefetch" } })).status, 200);
  assert.deepEqual(api.artifactReads.map(call => call.view), ["reader", "metadata", "metadata", "reader", "reader"]);
  assert.equal(api.artifactReads.at(-1).purpose, "prefetch");
  assert.equal(api.artifactReads.at(-1).agent, "FixturePreviewbot/1.0");
});

for (const basePath of ["", "/team/artifacts"]) {
  test(`the old administration addresses say the same to everybody at ${basePath || "/"}`, async t => {
    const api = await startFixtureApi(t, { apiPath: basePath });
    const base = (await startWeb(t, api.apiUrl, { basePath })) + basePath;
    for (const [path, powers = "admin"] of [["/admin"], ["/admin/"], ["/admin/users"], ["/admin/tenants/init"], ["/tenants", "workspaces"], ["/authorization", "workspaces,artifacts"]]) {
      const pages = new Set<string>();
      for (const actor of [undefined, "member", "admin"]) {
        const answer = await fetch(base + path, { headers: actor ? { cookie: "reslope_session=" + actor } : {} });
        assert.equal(answer.status, 200, path);
        assert.match(answer.headers.get("x-robots-tag")!, /noindex/, path);
        assert.equal(answer.headers.get("cache-control"), "private, no-store");
        pages.add((await answer.text()).match(/<main[^]*<\/main>/)![0]);
      }
      assert.equal(pages.size, 1, path);
      assert.match([...pages][0], /<h1[^>]*>Administration is in the command line<\/h1>/);
      assert.ok([...pages][0].includes(`reslope login --allow ${powers}<`), path);
    }
    assert.equal((await fetch(base + "/administrator")).status, 404);
  });
}

for (const basePath of ["", "/team/artifacts"]) {
  test(`share SSR protects grants and bot metadata at ${basePath || "/"}`, async t => {
    const api = await startFixtureApi(t, { apiPath: basePath });
    const origin = await startWeb(t, api.apiUrl, { basePath });
    const base = origin + basePath;

    const publicLink = await fetch(base + "/v/share-public?version=ver-older", { headers: {
      "user-agent": "FixturePreviewbot/1.0", "x-real-ip": "192.0.2.4", "x-forwarded-for": "192.0.2.5", "sec-purpose": "preview",
    } });
    assert.equal(publicLink.status, 200);
    assert.equal(publicLink.headers.get("cache-control"), "private, no-store");
    assert.equal(publicLink.headers.get("x-robots-tag"), "noindex, nofollow");
    assert.equal(publicLink.headers.get("x-frame-options"), "DENY");
    assert.equal(publicLink.headers.get("referrer-policy"), "no-referrer");
    const publicHtml = await publicLink.text();
    assert.match(publicHtml, /<meta property="og:title" content="Public field guide"/);
    assert.match(publicHtml, /<meta property="og:description" content="Public link description\."/);
    assert.match(publicHtml, /data-artifact-version="ver-older"/);
    assert.match(publicHtml, /<iframe[^>]+allow="fullscreen"/);
    assert.match(publicHtml, /__artifact_share=share-public/);
    assert.doesNotMatch(publicHtml, /raw private fixture source/);
    const apiRead = api.requests.find(request => request.path === basePath + "/api/v1/shares/share-public");
    assert.equal(apiRead!.search, "?version=ver-older&controls=discussion");
    assert.deepEqual(api.shareReads, [{
      token: "share-public", agent: "FixturePreviewbot/1.0", ip: "192.0.2.4", forwardedFor: "192.0.2.5", purpose: "preview",
    }]);
    assert.equal((await fetch(base + "/v/share-public", { method: "HEAD" })).status, 200);
    assert.equal(api.shareReads.at(-1)!.purpose, "prefetch");

    const gated = await fetch(base + "/v/share-passcode?e=wrong");
    assert.equal(gated.status, 200);
    assert.equal(gated.headers.get("x-frame-options"), "DENY");
    assert.equal(gated.headers.get("content-security-policy"), pagePolicy);
    assert.equal(gated.headers.get("referrer-policy"), "same-origin");
    const gatedHtml = await gated.text();
    assert.match(gatedHtml, /cookie jar/);
    assert.match(gatedHtml, /X-Artifact-Share/);
    assert.match(gatedHtml, /Incorrect passcode\. Try again\./);
    assert.match(gatedHtml, new RegExp(`action="${basePath}/api/v1/shares/share-passcode/unlock"`));
    assert.doesNotMatch(gatedHtml, /Private share title|Confidential share description|<iframe/);

    const protectedLink = await fetch(base + "/v/share-passcode", {
      headers: { cookie: "fixture_share=admitted", authorization: "Bearer unrelated-test-credential" },
    });
    assert.equal(protectedLink.status, 200);
    assert.equal(protectedLink.headers.get("referrer-policy"), "no-referrer");
    const protectedHtml = await protectedLink.text();
    const og = (html: string) => html.match(/<meta property="og:(?:title|description)"[^>]+>/g);
    assert.deepEqual(og(protectedHtml), og(gatedHtml));
    assert.match(protectedHtml, /<h1[^>]*>Private share title<\/h1>/);
    assert.match(protectedHtml, /__artifact_version=ver-share/);
    assert.doesNotMatch(protectedHtml.split("</head>")[0], /Private share title|Confidential share description/);
    const protectedRead = api.requests.filter(request => request.path === basePath + "/api/v1/shares/share-passcode").at(-1);
    assert.equal(protectedRead!.cookie, "fixture_share=admitted");
    assert.equal(protectedRead!.authorization, undefined);

    const inviteHtml = await (await fetch(base + "/v/app-invite")).text();
    assert.match(inviteHtml, /Lee invited you to Field club/);
    assert.match(inviteHtml, /maya@example.test/);
    assert.match(inviteHtml, /Join app/);
    assert.match(inviteHtml, /Switch account/);
    assert.doesNotMatch(inviteHtml, /<iframe/);
    const login = await fetch(base + "/v/share-login?version=ver-older");
    assert.equal(login.status, 200);
    assert.equal(login.headers.get("x-frame-options"), "DENY");
    const loginHtml = await login.text();
    assert.match(loginHtml, /Sign in to view/);
    assert.match(loginHtml, /return_to=%2Fv%2Fshare-login%3Fversion%3Dver-older/);
    assert.doesNotMatch(loginHtml, /Private share title|<iframe/);

    for (const [link, status] of [["does-not-exist", 200], ["share-public?version=unknown", 200], ["share-upstream-gone", 410]]) {
      const gone = await fetch(base + "/v/" + link);
      assert.equal(gone.status, status);
      const html = await gone.text();
      assert.match(html, /For a \/v\/token share/);
      assert.match(html, /<h1[^>]*>This link no longer works<\/h1>/);
      assert.match(html, /<meta property="og:title" content="Sample Workspace"/);
      assert.doesNotMatch(html, /Public field guide|<iframe/);
    }
  });
}

for (const basePath of ["", "/migration"]) {
  test(`Account SSR at ${basePath || "/"}`, async t => {
    const api = await startFixtureApi(t, { apiPath: "/internal" });
    const base = await startWeb(t, api.apiUrl, { basePath }) + basePath;
    const signedOut = await fetch(base + "/account?tab=tokens");
    assert.equal(signedOut.status, 200);
    assert.equal(signedOut.headers.get("x-robots-tag"), "noindex, nofollow");
    const landing = await signedOut.text();
    assert.match(landing, /id="signin-landing-title"/);
    assert.match(landing, /data-sign-in="guest"/);
    assert.doesNotMatch(landing, /class="app-shell|id="appearance"/);
    assert.ok(landing.includes(basePath + "/for-agents"));
    const signedIn = { headers: { cookie: "reslope_session=fixture-member" } };
    const account = await (await fetch(base + "/account?tab=connections&lang=zh-CN", signedIn)).text();
    assert.match(account, /<html lang="en"/);
    assert.match(account, /<h1[^>]*>Settings<\/h1>/);
    for (const id of ["appearance", "new-artifacts", "apps"]) assert.ok(account.includes(`<section id="${id}"`), id);
    assert.ok(account.includes('id="feed-collections"'), "the places of the library stay beside it");

    for (const [old, tab] of [["/me/sharing", "sharing"], ["/me/claim", "claim"]]) {
      const moved = await fetch(base + old + "?lang=en", { ...signedIn, redirect: "manual" });
      assert.equal(moved.status, 307);
      const to = new URL(moved.headers.get("location")!, base);
      assert.deepEqual([to.pathname, to.searchParams.get("tab"), to.searchParams.get("lang")], [basePath + "/account", tab, "en"]);
    }

    const openApi = await startFixtureApi(t, { signInEnabled: false });
    const openBase = await startWeb(t, openApi.apiUrl, { basePath }) + basePath;
    const open = await (await fetch(openBase + "/account?tab=tokens")).text();
    assert.match(open, /<section id="appearance"/);
    // The sidebar leads here, with and without accounts.
    for (const page of [account, open]) assert.match(page, new RegExp(`<a(?=[^>]*aria-current="page")(?=[^>]*href="${basePath}/account")[^>]*>`));
    assert.ok(open.includes(`href="${basePath}/for-agents"`));
    assert.doesNotMatch(open, /<section id="apps"|signin-landing/);
  });
}

for (const basePath of ["", "/migration"]) {
  test(`platform metadata and checked-in public media at ${basePath || "/"}`, async t => {
    const api = await startFixtureApi(t);
    const publicUrl = "https://example.test" + basePath;
    const web = await startWeb(t, api.apiUrl, { basePath, publicUrl });
    const base = web + basePath;
    const robots = await fetch(base + "/robots.txt");
    assert.equal(robots.status, 200);
    assert.equal(robots.headers.get("content-type"), "text/plain");
    assert.equal(robots.headers.get("cache-control"), "public, max-age=0, must-revalidate");
    const rules = await robots.text();
    assert.match(rules, /^User-Agent: \*\nAllow: \/\n/m);
    assert.ok(rules.includes(`\nSitemap: ${publicUrl}/sitemap.xml\n`));
    for (const path of ["/me", "/account", "/admin", "/notifications", "/tenants", "/activate", "/api/", "/oauth/"]) {
      assert.ok(rules.includes(`\nDisallow: ${path}\n`));
    }

    const sitemap = await fetch(base + "/sitemap.xml");
    assert.equal(sitemap.status, 200);
    assert.equal(sitemap.headers.get("content-type"), "application/xml");
    assert.deepEqual([...(await sitemap.text()).matchAll(/<loc>(.+?)<\/loc>/g)].map(match => match[1]),
      [publicUrl + "/", publicUrl + "/?scope=public", publicUrl + "/for-agents"]);
    const manifest = await fetch(base + "/manifest.webmanifest");
    assert.equal(manifest.status, 200);
    assert.equal(manifest.headers.get("content-type"), "application/manifest+json");
    const application = await manifest.json();
    assert.equal(application.start_url, basePath + "/");
    assert.deepEqual(application.icons.map((icon: any) => icon.src), [basePath + "/icon.png", basePath + "/apple-icon.png"]);

    for (const [path, type, source] of [
      ["/favicon.ico", "image/x-icon", "public/favicon.ico"],
      ["/icon.svg", "image/svg+xml", "public/icon.svg"],
      ["/icon.png", "image/png", "public/icon.png"],
      ["/apple-icon.png", "image/png", "public/apple-icon.png"],
      ["/brand/social.png", "image/png", "public/brand/social.png"],
      ["/brand/og-badge.png", "image/png", "public/brand/og-badge.png"],
    ]) {
      const asset = await fetch(base + path);
      assert.equal(asset.status, 200);
      assert.equal(asset.headers.get("content-type"), type);
      assert.equal(asset.headers.get("cache-control"), path.startsWith("/brand/") ? "public, max-age=0" : "public, max-age=0, must-revalidate");
      const original = await readFile(new URL("../../../" + source, import.meta.url));
      assert.deepEqual(Buffer.from(await asset.arrayBuffer()), original);
      const head = await fetch(base + path, { method: "HEAD" });
      assert.equal(head.status, 200);
      assert.equal(head.headers.get("content-length"), String(original.length));
      assert.equal(head.body, null);
      assert.equal((await fetch(base + path, { headers: { "if-none-match": asset.headers.get("etag")! } })).status, 304);
    }
    const range = await fetch(base + "/brand/social.png", { headers: { range: "bytes=0-15" } });
    assert.equal(range.status, 206);
    assert.match(range.headers.get("content-range")!, /^bytes 0-15\/\d+$/);
    assert.equal((await range.arrayBuffer()).byteLength, 16);
    const unsatisfiable = await fetch(base + "/brand/social.png", { headers: { range: "bytes=99999999-" } });
    assert.equal(unsatisfiable.status, 416);
    assert.equal((await fetch(base + "/brand/not-allowlisted.png")).status, 404);
    assert.equal((await fetch(base + "/robots.txt", { method: "POST" })).status, 405);
    if (basePath) assert.equal((await fetch(web + "/manifest.webmanifest")).status, 404);

    const home = await (await fetch(base + "/")).text();
    assert.ok(home.includes(`<link rel="manifest" href="${basePath}/manifest.webmanifest"`));
    assert.ok(home.includes(`href="${basePath}/favicon.ico"`));
    assert.ok(home.includes(`<link rel="icon" href="${basePath}/icon.svg" type="image/svg+xml"`));
    assert.ok(home.includes(`href="${basePath}/icon.png"`));
    assert.ok(home.includes(`href="${basePath}/apple-icon.png"`));
  });
}

test("platform crawl documents preserve the noindex policy when indexing is off", async t => {
  const api = await startFixtureApi(t);
  const basePath = "/migration";
  const web = await startWeb(t, api.apiUrl, { basePath, indexing: "off" });
  const robots = await fetch(web + basePath + "/robots.txt");
  assert.equal(robots.status, 200);
  assert.equal(robots.headers.get("x-robots-tag"), "noindex, nofollow");
  assert.equal(await robots.text(), "User-Agent: *\nAllow: /\n");
  const sitemap = await fetch(web + basePath + "/sitemap.xml");
  assert.equal(sitemap.status, 200);
  assert.equal(sitemap.headers.get("x-robots-tag"), "noindex, nofollow");
  assert.doesNotMatch(await sitemap.text(), /<loc>/);
});

for (const basePath of ["", "/team/artifacts"]) {
  test(`link-preview card images reach the API through web at ${basePath || "/"}`, async t => {
    const api = await startFixtureApi(t, { apiPath: "/internal" });
    const origin = await startWeb(t, api.apiUrl + basePath, { basePath, publicUrl: `https://example.test${basePath}` });
    const base = origin + basePath;

    for (const path of ["/s/public-a/og-image.png", "/v/public-token/og-image.png"]) {
      const response = await fetch(base + path, { headers: { cookie: "reslope_session=secret", authorization: "Bearer secret", "x-forwarded-proto": "https" } });
      assert.equal(response.status, 200, path);
      assert.equal(response.headers.get("content-type"), "image/png");
      assert.equal(response.headers.get("cache-control"), "public, max-age=300");
      assert.equal(response.headers.get("x-content-type-options"), "nosniff");
      assert.equal(response.headers.get("content-security-policy"), "default-src 'none'; sandbox");
      assert.equal(response.headers.get("set-cookie"), null);
      assert.equal(response.headers.get("x-fixture-internal"), null);
      assert.deepEqual(Buffer.from(await response.arrayBuffer()), FIXTURE_CARD_PNG);
      const head = await fetch(base + path, { method: "HEAD" });
      assert.equal(head.status, 200);
      assert.equal(head.headers.get("content-type"), "image/png");
    }
    const relayed = api.requests.filter(({ path }) => path.endsWith("/og-image.png"));
    assert.deepEqual([...new Set(relayed.map(({ path }) => path))].sort(),
      [`/internal${basePath}/s/public-a/og-image.png`, `/internal${basePath}/v/public-token/og-image.png`]);
    assert.ok(relayed.every(({ cookie, authorization }) => cookie === undefined && authorization === undefined));
    assert.ok(relayed.some(({ protocol }) => protocol === "https"));

    const missing = await fetch(base + "/s/private-a/og-image.png");
    assert.equal(missing.status, 404);
    const moved = await fetch(base + "/s/moved/og-image.png", { redirect: "manual" });
    assert.equal(moved.status, 404);
    assert.equal(moved.headers.get("location"), null);

    const before = api.requests.length;
    for (const path of ["/s/public-a/og-image.png/extra", "/s/a%2Fb/og-image.png", "/x/public-a/og-image.png", "/s/public-a/og-image.jpg"]) {
      const response = await fetch(base + path);
      assert.notEqual(response.headers.get("content-type"), "image/png", path);
    }
    assert.ok(api.requests.slice(before).every(({ path }) => !path.endsWith("og-image.png")));
  });
}

test("one web build follows each instance name across the shell and install metadata", async t => {
  const api = await startFixtureApi(t);
  const origin = await startWeb(t, api.apiUrl);
  for (const name of ["Sample Library", "Reslope"]) {
    api.setDisplayName(name);
    const home = await (await fetch(origin + "/")).text();
    assert.ok(home.includes(`id="signin-landing-title">${name}</h1>`));
    const guide = await (await fetch(origin + "/for-agents")).text();
    assert.ok(guide.includes(`aria-label="${name} home"`));
    assert.ok(guide.includes(`artifacts with ${name}.`));
    assert.ok(home.includes(`property="og:site_name" content="${name}"`));
    const manifest = await (await fetch(origin + "/manifest.webmanifest")).json();
    assert.equal(manifest.name, name);
    const card = name === "Sample Library" ? "/icon.png" : "/brand/social.png";
    assert.ok(home.includes(`property="og:image" content="${origin}${card}"`));
    assert.ok(home.includes(`property="og:image:width" content="${name === "Sample Library" ? 256 : 1200}"`));
    assert.equal(manifest.short_name, name);
  }
});

test("shortcut manifests distinguish mounts, accounts and artifacts without reading private data", async t => {
  const api = await startFixtureApi(t);
  const basePath = "/one/team";
  const origin = await startWeb(t, api.apiUrl, { basePath });
  const ids = new Set<string>();
  for (const [id, account] of [["first", "a"], ["second", "a"], ["first", "b"]]) {
    const launch = basePath + "/launch/" + id + "/" + account.repeat(64);
    const page = await fetch(origin + launch, { headers: { cookie: "reslope_session=member" } });
    assert.equal(page.status, 200);
    assert.equal(page.headers.get("x-robots-tag"), "noindex, nofollow");
    assert.match(page.headers.get("cache-control")!, /no-store/);
    const html = await page.text();
    assert.match(html, /<title>Sample Workspace<\/title>/);
    assert.doesNotMatch(html, /Planning notes|Sample Member|reslope_session|signInDomains|analytics|\/api\/preview/);
    const href = html.match(/rel="manifest" href="([^"]+)"/)?.[1];
    assert.equal(href, launch + "/manifest.webmanifest");
    const response = await fetch(origin + href);
    assert.match(response.headers.get("content-type")!, /application\/manifest\+json/);
    const manifest = await response.json();
    assert.equal(manifest.name, "Sample Workspace");
    assert.equal(manifest.start_url, launch);
    assert.equal(manifest.scope, launch);
    assert.equal(manifest.id, launch);
    assert.equal(manifest.display, "standalone");
    ids.add(manifest.id);
    for (const size of [192, 512]) {
      const icon = manifest.icons.find((entry: { sizes: string }) => entry.sizes === size + "x" + size);
      const png = await fetch(origin + icon.src);
      assert.equal(png.headers.get("content-type"), "image/png");
      assert.equal(Buffer.from(await png.arrayBuffer()).readUInt32BE(16), size);
    }
  }
  assert.equal(ids.size, 3);
  assert.equal((await fetch(origin + basePath + "/launch/wrong/account/manifest.webmanifest")).status, 404);
  assert.ok(api.requests.every(r => r.path === "/api/v1/instance" && !r.cookie && !r.authorization));
});

test("the shortcut reader rejects stale versions, substituted metadata and mismatched bindings", async t => {
  const api = await startFixtureApi(t, { readerFixture: true, apiPath: "/internal" });
  const basePath = "/mounted";
  const origin = await startWeb(t, api.apiUrl, { basePath });
  const address = origin + basePath + "/launch/fixture-reader/" + "a".repeat(64);
  const read = async (actor: string) => {
    const response = await fetch(address, { headers: { accept: "application/vnd.reslope.shell+json",
      "x-reslope-reader-navigation": "1", cookie: "reslope_session=" + actor } });
    assert.match(response.headers.get("cache-control")!, /no-store/);
    return response.json();
  };
  const unavailable = async (actor = "member") => {
    const data = await read(actor);
    assert.equal(data.result.state, "denied");
    assert.doesNotMatch(JSON.stringify(data), /Pricing and plans|Sample Administrator|Sample Member|synthetic-private|ver-current/);
  };
  await unavailable("admin");
  api.changeLaunch("mismatch");
  await unavailable();
  assert.ok(!api.requests.some(r => r.path.endsWith("/artifacts/q3")));
  api.changeLaunch("ready");
  api.changeReader({ version: { id: "ver-prior" } });
  await unavailable();
  api.changeReader({ discussion: { siteId: "different", userId: "someone", filePath: "index.html", packagePaths: false, oidcEnabled: true } });
  await unavailable();
  api.changeReader({});
  assert.equal((await read("member")).result.artifact.title, "Pricing and plans");
  assert.ok(!api.requests.some(r => r.path.endsWith("/feed")));
  const returned = await fetch(address + "?icon=blue&welcome=0", { redirect: "manual" });
  assert.equal(returned.status, 303);
  assert.equal(returned.headers.get("location"), new URL(address).pathname + "?icon=blue");
  for (const suffix of ["?version=prior", "?share=private", "?icon=arbitrary", "/manifest.webmanifest?name=secret"]) {
    assert.equal((await fetch(address + suffix)).status, 404);
  }
});

test("a site without an icon shows the one of the app", async t => {
  const api = await startFixtureApi(t, { apiPath: "/internal" }), asked: string[] = [];
  const site = { kind: "site", site: "s", version: "v", generation: "1", host: "www.example.dev", canonical: null, staging: false, clear: false };
  const internal = createServer((request, reply) => {
    const path = new URL(request.url!, "http://api").pathname.split("/").pop()!, answer = { state: site, manifest: { rules: null, files: ["public/index.html"] } }[path];
    asked.push(path);
    reply.writeHead(answer ? 200 : 404).end(answer && JSON.stringify(answer));
  });
  await new Promise<void>(resolve => internal.listen(0, "127.0.0.1", resolve));
  t.after(() => internal.close());
  const web = await startWeb(t, api.apiUrl, { publicUrl: "https://app.example.test", env: {
    RESLOPE_SITES: "on", RESLOPE_DOMAIN: "app.example.test", RESLOPE_INTERNAL_TOKEN: "internal", RESLOPE_INTERNAL_URL: `http://127.0.0.1:${(internal.address() as AddressInfo).port}`,
  } });
  const icon = (host: string) => new Promise<{ status?: number; type?: string; body: Buffer }>((resolve, reject) => {
    httpRequest(web + "/favicon.ico", { headers: { host } }, reply => {
      const chunks: Buffer[] = [];
      reply.on("data", chunk => chunks.push(chunk)).on("end", () => resolve({ status: reply.statusCode, type: reply.headers["content-type"], body: Buffer.concat(chunks) }));
    }).on("error", reject).end();
  });
  const own = await readFile(new URL("../../../public/favicon.ico", import.meta.url));
  assert.deepEqual(await icon("www.example.dev"), { status: 200, type: "image/x-icon", body: own });
  assert.deepEqual(await icon("app.example.test"), { status: 200, type: "image/x-icon", body: own });
  assert.ok(asked.includes("icon"));
});
