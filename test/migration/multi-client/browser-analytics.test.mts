import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import test from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { gunzipSync } from "node:zlib";
import { mountPath, openPage, startClientHarness } from "./fixture.mts";
import type { TestContext } from "node:test";
import type { Page } from "puppeteer-core";
import type { AddressInfo } from "node:net";
import type { ElementHandle } from "puppeteer-core";

const posthogKey = "phc_local_fixture";

async function localCapture(t: TestContext) {
  const requests: any[] = [];
  const server = createServer(async (request, response) => {
    response.setHeader("access-control-allow-origin", "*");
    response.setHeader("access-control-allow-headers", "content-type, content-encoding");
    response.setHeader("access-control-allow-methods", "GET, POST, OPTIONS");
    const url = new URL(request.url!, "http://localhost");
    const chunks = [];
    try {
      for await (const chunk of request) chunks.push(chunk);
      let bytes = Buffer.concat(chunks);
      if (bytes[0] === 31 && bytes[1] === 139) bytes = gunzipSync(bytes);
      let text = bytes.toString();
      if (text.startsWith("data=")) text = new URLSearchParams(text).get("data") ?? "";
      const parse = (value: any) => { try { return JSON.parse(value); } catch { return undefined; } };
      const data = parse(text) ?? parse(Buffer.from(text, "base64").toString());
      requests.push({ path: url.pathname, method: request.method, data });
      response.setHeader("content-type", "application/json");
      response.end('{"status":1,"config":{"enable_collect_everything":false},"featureFlags":{},"supportedCompression":["gzip-js","base64"]}');
    } catch {
      response.writeHead(400).end();
    }
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => new Promise(resolve => { server.close(resolve); server.closeAllConnections(); }));
  const browserEvents = () => requests.flatMap(({ data }) =>
    [data?.batch ?? data ?? []].flat().filter(event => event?.properties?.$lib === "web"));
  return { host: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, requests, browserEvents };
}

async function configurePage(page: Page, publicUrl: string, permittedOrigins: any, doNotTrack = false) {
  const denied: any[] = [];
  const quietSignIns: any[] = [];
  const { hostname, origin } = new URL(publicUrl);
  const mount = mountPath(publicUrl);
  await page.browserContext().setCookie({ name: "reslope_sso_opt_out", value: "1", domain: hostname, path: mount || "/", httpOnly: true });
  await page.setUserAgent((await page.browser().userAgent()).replace("HeadlessChrome", "Chrome"));
  await page.evaluateOnNewDocument((dnt: any) => {
    Object.defineProperty(navigator, "webdriver", { get: () => false });
    if (dnt) Object.defineProperty(navigator, "doNotTrack", { get: () => "1" });
  }, doNotTrack);
  await page.setRequestInterception(true);
  page.on("request", (request: any) => {
    const url = new URL(request.url());
    if (url.origin === origin && url.pathname === mount + "/api/auth/login" && url.searchParams.get("silent") === "1") {
      quietSignIns.push(url.pathname);
    }
    if (permittedOrigins.includes(url.origin) || ["data:", "blob:", "about:"].includes(url.protocol)) {
      void request.continue();
    } else {
      denied.push(url.origin);
      void request.abort("blockedbyclient");
    }
  });
  return { denied, quietSignIns };
}

async function findEvent(capture: any, name: string, predicate: any, timeout = 12_000) {
  const end = Date.now() + timeout;
  do {
    const event = capture.browserEvents().find((event: any) => event.event === name && predicate(event.properties));
    if (event) return event;
    await delay(50);
  } while (Date.now() < end);
  assert.fail(`No ${name} match; captured ${capture.browserEvents().map(({ event }: { event: any }) => event).join(", ")}`);
}

function matchingFields(value: any, markers: any, path = ""): string[] {
  if (typeof value === "string") return markers.some((marker: any) => value.includes(marker)) ? [path] : [];
  if (!value || typeof value !== "object") return [];
  return Object.entries(value).flatMap(([key, item]) => matchingFields(item, markers, path + "." + key));
}

for (const mount of ["", "/migration"]) {
  test(`PostHog respects browser privacy settings at ${mount || "/"}`, { timeout: 60_000 }, async t => {
    if (process.env.RESLOPE_MULTI_CLIENT_URL) return t.skip("Requires synthetic analytics configuration");
    const capture = await localCapture(t);
    const { browser, oidc, publicUrl } = await startClientHarness(t, mount, {
      seedFeed: true,
      analytics: { posthogKey, posthogHost: capture.host },
    });
    const origin = new URL(publicUrl).origin;
    const origins = [origin, oidc.issuer, capture.host].map(value => new URL(value).origin);
    const page = await browser.newPage();
    const { denied, quietSignIns } = await configurePage(page, publicUrl, origins);
    const syntheticMarker = "synthetic-credential-marker";
    const entry = publicUrl + "/explore?utm_source=LOCAL&utm_campaign=fixture&search=" + syntheticMarker;
    await openPage(page, entry);
    await findEvent(capture, "$pageview", (args: any) => args.$current_url === publicUrl + "/explore");
    assert.deepEqual(quietSignIns, [], "the explicitly signed-out browser stays on its entry document");

    const auth = await page.waitForSelector(`a[href^="${mount}/api/auth/login"]`, { visible: true });
    const oidcPage = page.waitForNavigation({ waitUntil: "domcontentloaded" });
    await auth!.click();
    await oidcPage;
    const authenticated = page.waitForNavigation({ waitUntil: "domcontentloaded" });
    await page.click('button[name=account][value=owner]');
    await authenticated;
    const opaqueId = await page.evaluate(async url => (await (await fetch(url)).json()).user.id, publicUrl + "/api/auth/me");
    await findEvent(capture, "$identify", (args: any) => args.distinct_id === opaqueId);

    await openPage(page, publicUrl + "/");
    await page.locator(".home-upload-more").click();
    const paste = await page.waitForFunction(() =>
      [...document.querySelectorAll("[role=menuitem]")].find(el => el.textContent.trim() === "Paste HTML"));
    await (paste.asElement() as ElementHandle<Element>).click();
    await paste.dispose();
    await page.locator("#paste-title").fill("Local analytics fixture");
    await page.locator("#paste-html").fill("<h1>Local analytics fixture</h1>");
    await page.locator(".paste-panel [data-ui-action=upload]").click();
    await page.locator('::-p-aria([name="Confirm upload"][role="dialog"]) ::-p-aria([name="Upload"][role="button"])').click();
    await page.waitForFunction(mount => location.pathname.startsWith(mount + "/s/") && /\/s\/[^/]+$/.test(location.pathname), {}, mount);
    await findEvent(capture, "$pageview", (args: any) => args.$current_url.includes(publicUrl + "/s/"));

    const granted = await page.evaluate(async base => {
      const slug = location.pathname.split("/").at(-1);
      const share = await fetch(base + "/api/sites/" + slug + "/shares", {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ policy: "public", mode: "view" }),
      });
      return { share: share.status, token: (await share.json()).token };
    }, publicUrl);
    assert.equal(granted.share, 201);
    assert.ok(granted.token);
    await openPage(page, publicUrl + "/v/" + granted.token + "?search=" + syntheticMarker);
    await findEvent(capture, "$pageview", (args: any) => args.$current_url === publicUrl + "/v/:token" && args.$pathname === mount + "/v/:token");
    const direct = await browser.createBrowserContext();
    try {
      const page = await direct.newPage();
      await configurePage(page, publicUrl, origins);
      await openPage(page, publicUrl + "/v/" + granted.token + "?search=" + syntheticMarker);
      await findEvent(capture, "$pageview", (args: any) => args.$session_entry_url === publicUrl + "/v/:token");
    } finally { await direct.close(); }
    assert.ok(!capture.browserEvents().some(event => ["$autocapture", "$snapshot", "$rageclick", "$pageleave"].includes(event.event)));
    assert.deepEqual(matchingFields(capture.browserEvents(), [granted.token, syntheticMarker, "@team.example.test"]), [],
      "Analytics payloads must omit share tokens, query inputs and email addresses");
    assert.deepEqual(denied, []);

    const dnt = await browser.createBrowserContext();
    try {
      const page = await dnt.newPage();
      await configurePage(page, publicUrl, origins, true);
      const before = capture.browserEvents().filter(event => event.properties.$current_url === publicUrl + "/for-agents").length;
      await openPage(page, publicUrl + "/for-agents");
      await delay(3_500);
      assert.equal(capture.browserEvents().filter(event => event.properties.$current_url === publicUrl + "/for-agents").length, before);
    } finally { await dnt.close(); }
  });
}

test("Default browser analytics is off", { timeout: 25_000 }, async t => {
  if (process.env.RESLOPE_MULTI_CLIENT_URL) return t.skip("Requires the default local configuration");
  const { browser, oidc, publicUrl } = await startClientHarness(t, "");
  const page = await browser.newPage();
  const { denied } = await configurePage(page, publicUrl, [publicUrl, new URL(oidc.issuer).origin]);
  assert.equal((await (await fetch(publicUrl + "/api/v1/instance")).json()).analytics, undefined);
  await openPage(page, publicUrl + "/explore");
  await page.waitForFunction(() => Boolean(document.documentElement.dataset.theme));
  assert.deepEqual(denied, []);
});

test("Server analytics can run with browser capture disabled", { timeout: 25_000 }, async t => {
  if (process.env.RESLOPE_MULTI_CLIENT_URL) return t.skip("Requires synthetic analytics configuration");
  const capture = await localCapture(t);
  const mount = "/migration";
  const { browser, oidc, publicUrl } = await startClientHarness(t, mount, {
    analytics: { posthogKey, posthogHost: capture.host, posthogBrowser: "off" },
  });
  const page = await browser.newPage();
  const { denied } = await configurePage(page, publicUrl, [new URL(publicUrl).origin, new URL(oidc.issuer).origin, capture.host]);
  const instance = await (await fetch(publicUrl + "/api/v1/instance")).json();
  assert.equal(instance.analytics, undefined);
  await openPage(page, publicUrl + "/explore");
  await page.waitForFunction(() => Boolean(document.documentElement.dataset.theme));
  await delay(700);
  assert.deepEqual(capture.browserEvents(), []);
  assert.deepEqual(denied, []);
});
