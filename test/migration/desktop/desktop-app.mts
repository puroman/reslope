/* The desktop app's part, played in Chromium in front of a real API. */
import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { extname, join } from "node:path";
import type { TestContext } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import type { Page } from "puppeteer-core";
import { feedAccounts, seedFeedFixture, startFeedOidcFixture } from "../../../apps/api/test/feed-fixture.mts";
import { disposableDatabase, startApi } from "../../../apps/api/test/fixture.mts";
import { startLocalGateway } from "../../../scripts/migration/local-gateway.mjs";
import { openChromium } from "../../../apps/web/test/chromium.mts";

const output = fileURLToPath(new URL("../../../apps/web/dist/desktop/", import.meta.url));
const types: Record<string, string> = { ".js": "text/javascript", ".css": "text/css", ".woff2": "font/woff2", ".png": "image/png" };

/** Does what the desktop app will do: answers a page load at the server's address with the shipped page, whose files come from an origin of their own. */
async function startInterface(t: TestContext, basePath: string) {
  const pages: string[] = [], frames: string[] = [], refused: string[] = [], assets: string[] = [];
  let origin = "";
  const slow = { frames: 0 };
  const server = createServer(async (request, response) => {
    const path = request.url!.split("?")[0];
    if ("http://" + request.headers.host === origin) {
      const body = /^\/assets\/[\w.-]+$/.test(path) ? await readFile(join(output, path)).catch(() => null) : null;
      if (!body) refused.push("asset " + path);
      else assets.push(path);
      response.writeHead(body ? 200 : 404, { "content-type": types[extname(path)] ?? "", "access-control-allow-origin": "*" }).end(body);
      return;
    }
    if (request.headers["sec-fetch-dest"] === "iframe" && path === basePath + "/desktop-frame.html") {
      frames.push(path);
      await delay(slow.frames);
      response.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(await readFile(join(output, "desktop-frame.html")));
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
  return { origin, pages, frames, refused, assets, slow };
}

export async function startDesktop(t: TestContext, basePath: string) {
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

  async function publish(html: string, title: string, capabilities?: object) {
    const published = await fetch(api.base + "/api/v1/artifacts", {
      method: "POST", headers: { authorization: "Bearer " + actors.owner.token, "content-type": "application/json" },
      body: JSON.stringify({ mode: "paste", title, html, capabilities }),
    });
    assert.ok(published.ok, await published.clone().text());
    const { slug } = await published.json() as { slug: string };
    return slug;
  }
  async function signIn(page: Page) {
    await page.goto(gateway.publicUrl + "/api/auth/login?return_to=" + encodeURIComponent(basePath + "/"));
    await Promise.all([page.waitForNavigation(), page.locator("button[name=account][value=owner]").click()]);
  }
  return { browser, shipped, traffic, gateway, database, publish, signIn };
}
