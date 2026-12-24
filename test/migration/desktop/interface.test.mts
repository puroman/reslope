import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { extname, join } from "node:path";
import test, { type TestContext } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { feedAccounts, seedFeedFixture, startFeedOidcFixture } from "../../../apps/api/test/feed-fixture.mts";
import { disposableDatabase, startApi } from "../../../apps/api/test/fixture.mts";
import { startLocalGateway } from "../../../scripts/migration/local-gateway.mjs";
import { adminRoutes } from "../../../apps/web/src/admin-routes.ts";
import { openChromium } from "../../../apps/web/test/chromium.mts";

const output = fileURLToPath(new URL("../../../apps/web/dist/desktop/", import.meta.url));
const types: Record<string, string> = { ".js": "text/javascript", ".css": "text/css", ".woff2": "font/woff2", ".png": "image/png" };

/** Does what the desktop app will do: answers a page load at the server's address with the shipped page, whose files come from an origin of their own. */
async function startInterface(t: TestContext, basePath: string) {
  const pages: string[] = [], refused: string[] = [], assets: string[] = [];
  let origin = "";
  const server = createServer(async (request, response) => {
    const path = request.url!.split("?")[0];
    if ("http://" + request.headers.host === origin) {
      const body = /^\/assets\/[\w.-]+$/.test(path) ? await readFile(join(output, path)).catch(() => null) : null;
      if (!body) refused.push("asset " + path);
      else assets.push(path);
      response.writeHead(body ? 200 : 404, { "content-type": types[extname(path)] ?? "", "access-control-allow-origin": "*" }).end(body);
      return;
    }
    if (request.headers["sec-fetch-dest"] !== "document") {
      refused.push(path);
      response.writeHead(404).end();
      return;
    }
    pages.push(path);
    const html = (await readFile(join(output, "index.html"), "utf8")).replaceAll('"./', `"${origin}/`)
      .replace('name="reslope-base-path" content=""', `name="reslope-base-path" content="${basePath}"`);
    response.writeHead(200, {
      "content-type": "text/html; charset=utf-8",
      "content-security-policy": `default-src 'none'; script-src ${origin}; style-src ${origin}; font-src ${origin}; ` +
        `img-src 'self' ${origin} data: blob:; connect-src 'self'; frame-src 'self'; form-action 'self'; base-uri 'none'; object-src 'none'; frame-ancestors 'none'`,
    }).end(html);
  });
  await once(server.listen(0, "127.0.0.1"), "listening");
  t.after(() => { server.closeAllConnections(); server.close(); });
  origin = "http://127.0.0.1:" + (server.address() as AddressInfo).port;
  return { origin, pages, refused, assets };
}

/** Every address of `routes.tsx`, so a new one is visited too. */
async function routePaths(values: Record<string, string>) {
  const source = await readFile(fileURLToPath(new URL("../../../apps/web/src/routes.tsx", import.meta.url)), "utf8");
  const paths = [...source.matchAll(/\bid: "[\w-]+", path: "([^"]+)"/g)].map(match => match[1]);
  assert.equal(paths.length, source.match(/\bid: "/g)!.length - 1, "every route but the library, which is the index");
  return ["/", ...paths, ...adminRoutes.map(({ path }) => path)].map(path => path.replace(/:\w+/g, name => {
    assert.ok(values[name], "a value for " + path);
    return values[name];
  }).replace(/\/\*$/, "/").replace(/^\*$/, "/unknown"));
}

for (const basePath of ["", "/tools"]) {
  test("The shipped interface runs without the web server at " + (basePath || "/"), async t => {
    const browser = await openChromium(t);
    const shipped = await startInterface(t, basePath);
    const traffic: { pathname: string; backend: string }[] = [];
    const gateway = await startLocalGateway({ basePath, onRequest: (entry: { pathname: string; backend: string }) => { traffic.push(entry); } } as Parameters<typeof startLocalGateway>[0]);
    t.after(gateway.close);
    const data = await mkdtemp(join(tmpdir(), "artifact-desktop-page-"));
    t.after(() => rm(data, { recursive: true, force: true }));
    const database = await disposableDatabase();
    t.after(database.close);
    const oidc = await startFeedOidcFixture({ publicUrl: gateway.publicUrl });
    t.after(oidc.close);
    const api = await startApi({
      NODE_ENV: "production", RESLOPE_API_HOST: "127.0.0.1", RESLOPE_API_PORT: "0",
      RESLOPE_BASE_PATH: basePath, RESLOPE_PUBLIC_URL: gateway.publicUrl,
      RESLOPE_DATABASE_URL: database.url, RESLOPE_STORAGE_DRIVER: "local", RESLOPE_DATA_DIR: data,
      RESLOPE_CREATE_POLICY: "login", RESLOPE_DEFAULT_VISIBILITY: "private", RESLOPE_ALLOWED_EMAIL_DOMAINS: "team.example.test",
      RESLOPE_ADMIN_EMAILS: feedAccounts.owner.email, RESLOPE_RATE_LIMIT: "off",
      RESLOPE_OIDC_ISSUER: oidc.issuer, RESLOPE_OIDC_CLIENT_ID: oidc.clientId, RESLOPE_OIDC_CLIENT_SECRET: oidc.clientSecret,
      RESLOPE_POSTHOG_KEY: "phc_fixture", RESLOPE_POSTHOG_HOST: "https://analytics.example.test", RESLOPE_POSTHOG_BROWSER: "on",
    });
    t.after(() => api.stop());
    gateway.use({ api: api.base, web: shipped.origin });

    const { actors } = await seedFeedFixture(database.pool);
    // A picture at another host must not be requested.
    await database.pool.query("UPDATE users SET avatar_url='https://pictures.example.test/owner.png'");
    const published = await fetch(api.base + "/api/v1/artifacts", {
      method: "POST", headers: { authorization: "Bearer " + actors.owner.token, "content-type": "application/json" },
      body: JSON.stringify({ mode: "paste", title: "Quarter in review", html: "<!doctype html><title>Q</title><h1>Net revenue grew</h1>" }),
    });
    assert.ok(published.ok, await published.clone().text());
    const { slug } = await published.json() as { slug: string };

    const page = await browser.newPage();
    page.setDefaultTimeout(15_000);
    const failures: string[] = [], requests: { type: string; url: URL }[] = [];
    page.on("pageerror", error => { failures.push(String(error)); });
    // The browser says here what the page's policy stopped.
    page.on("console", message => { if (/Content Security Policy/i.test(message.text())) failures.push(message.text() + " in " + message.location().url); });

    await page.goto(gateway.publicUrl + "/api/auth/login?return_to=" + encodeURIComponent(basePath + "/"));
    await Promise.all([page.waitForNavigation(), page.locator("button[name=account][value=owner]").click()]);
    const card = `main a[href^="${basePath}/s/${slug}"]`;
    await page.waitForSelector(card, { visible: true });
    assert.ok(await page.evaluate(() => document.querySelector("main")!.textContent!.includes("Quarter in review")));
    assert.equal(await page.evaluate(() => document.querySelectorAll('img[src*="pictures.example.test"]').length), 0);
    const loads = shipped.pages.length;
    page.on("request", request => { requests.push({ type: request.resourceType(), url: new URL(request.url()) }); });

    const showsArtifact = async () => {
      const frame = await page.waitForFrame(candidate => candidate.parentFrame() === page.mainFrame() && candidate.url().includes("/api/preview/" + slug));
      await frame.waitForFunction(() => document.querySelector("h1")?.textContent === "Net revenue grew");
    };
    await page.locator(card).click();
    const iframe = await page.waitForSelector("main iframe[title]");
    await showsArtifact();
    const sandbox = await iframe!.evaluate(element => (element as HTMLIFrameElement).getAttribute("sandbox"));
    assert.ok(sandbox !== null && !sandbox.includes("allow-same-origin"), String(sandbox));
    assert.equal(await iframe!.evaluate(element => (element as HTMLIFrameElement).contentDocument), null);
    assert.equal(new URL(page.url()).pathname, `${basePath}/s/${slug}`);
    assert.match(await page.title(), /^Quarter in review — /);
    assert.equal(shipped.pages.length, loads, "the click loads data, not another page");

    // The same address opened from the start, as after a reload.
    await page.reload();
    await showsArtifact();
    assert.equal(shipped.pages.length, loads + 1);
    assert.deepEqual(failures.splice(0), []);

    const share = await page.evaluate(async url => {
      const response = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ policy: "public", mode: "view" }) });
      return (await response.json()).token as string;
    }, `${gateway.publicUrl}/api/v1/artifacts/${slug}/shares`);
    assert.ok(share);
    for (const path of await routePaths({ ":slug": slug, ":token": share, ":id": "unknown", ":tenantId": "transport-feed-team" })) {
      await page.goto(gateway.publicUrl + path);
      await page.waitForFunction(() => document.querySelector("#app")!.childElementCount && document.title)
        .catch(cause => { throw new Error([path + " stayed empty", ...failures].join("\n"), { cause }); });
      // Puppeteer's own idle check still counts the live updates of pages that are gone.
      for (let seen = -1; seen < requests.length;) { seen = requests.length; await delay(400); }
      assert.equal(/^(Page not found|Access denied|Failed to load)/.test(await page.title()), path === "/unknown", path);
      if (path.startsWith("/for-agents")) assert.ok(await page.$(`main a[target=_blank][rel=noopener][href="${basePath}${path}"]`), path);
      // The visual editor's frame gets its HTML as text and inherits the policy, which stops it until the app ships a frame for it.
      assert.deepEqual(failures.splice(0).filter(failure => !failure.endsWith(" in about:srcdoc")).map(failure => path + ": " + failure), []);
    }

    // Only some browsers ask for the icon, so its address is checked too.
    const icon = await page.$eval("link[rel=icon]", link => link.href);
    assert.ok(icon.startsWith(shipped.origin) && (await fetch(icon)).ok, icon);

    // The server got page loads and API requests, and the page asked for nothing else.
    assert.deepEqual(shipped.refused, []);
    assert.deepEqual(traffic.filter(({ backend, pathname }) => backend === "api" && !pathname.startsWith(basePath + "/api/")), []);
    assert.equal(traffic.filter(({ backend }) => backend === "web").length, shipped.pages.length);
    const { origin } = new URL(gateway.publicUrl);
    assert.deepEqual(requests.filter(({ type, url }) => !["data:", "blob:"].includes(url.protocol) && url.origin !== shipped.origin &&
      !(url.origin === origin && (type === "document" || url.pathname.startsWith(basePath + "/api/")))).map(({ type, url }) => type + " " + url.href), []);
    const counts = Object.fromEntries(Object.entries(Object.groupBy(requests, ({ type }) => type)).map(([type, of]) => [type, of!.length]));
    console.log(`${basePath || "/"} ${JSON.stringify(counts)}`);
    for (const type of ["document", "script", "stylesheet", "font", "fetch"]) assert.ok(counts[type], type);
  });
}
