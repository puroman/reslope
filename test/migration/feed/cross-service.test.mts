import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { disposableDatabase, startApi } from "../../../apps/api/test/fixture.mts";
import { seedFeedFixture, startFeedOidcFixture } from "../../../apps/api/test/feed-fixture.mts";
import { openChromium } from "../../../apps/web/test/chromium.mts";
import { startWebProcess } from "../../../apps/web/test/fixtures.mts";
import type { FeedFilters, FeedPage } from "@reslope/contracts/directory";
import { ArtifactApiError, createArtifactClient } from "../../../packages/client/src/index.ts";
import { startFeedGateway } from "./gateway.mts";
import type { Page } from "puppeteer-core";
import type { FeedAccount } from "../../../apps/api/test/feed-fixture.mts";

const directoryOutput = "main [data-result-count]";
const shellMediaType = "application/vnd.reslope.shell+json";
const pageSize = 12;
const filters: FeedFilters = { scope: "feed", sort: "title", page: 0 };

function slugs(directory: { sites: { slug: string }[] }) {
  return directory.sites.map(({ slug }: { slug: string }) => slug);
}

async function renderedDirectory(page: Page) {
  await page.waitForSelector(directoryOutput);
  return page.$eval("main", (main: any) => ({
    ids: [...main.querySelectorAll("[data-artifact-id]")].map((item) => item.getAttribute("data-artifact-id")),
    total: Number(main.querySelector("[data-result-count]").getAttribute("data-result-count")),
    scope: main.querySelector("[data-feed-scope]")?.dataset.feedScope ?? null,
  }));
}

async function openPage(page: Page, url: any) {
  const response = await page.goto(url, { waitUntil: "domcontentloaded" });
  assert.equal(response?.status(), 200, new URL(url).pathname);
}

async function signIn(page: Page, oidc: any, gateway: any, basePath: string, callbackPath: any, account: FeedAccount) {
  const login = "main a[data-sign-in='team']";
  await page.waitForSelector(login);
  const browserContext = page.browserContext();
  assert.ok(!(await browserContext.cookies()).some(({ name }: { name: string }) => name === "reslope_session"));

  await Promise.all([
    page.waitForNavigation({ waitUntil: "domcontentloaded" }),
    page.click(login),
  ]);
  const authorize = new URL(page.url());
  assert.equal(authorize.origin, new URL(oidc.issuer).origin);
  assert.equal(authorize.searchParams.get("response_type"), "code");
  assert.equal(authorize.searchParams.get("code_challenge_method"), "S256");
  assert.match(authorize.searchParams.get("code_challenge") ?? "", /^[\w-]{43}$/);
  assert.ok(authorize.searchParams.get("state"));
  assert.ok(authorize.searchParams.get("nonce"));
  assert.equal(new URL(authorize.searchParams.get("redirect_uri")!).pathname, basePath + callbackPath);

  const chooseAccount = `button[name="account"][value="${account}"]`;
  await page.waitForSelector(chooseAccount);
  await Promise.all([
    page.waitForNavigation({ waitUntil: "domcontentloaded" }),
    page.click(chooseAccount),
  ]);
  assert.equal(oidc.exchanges, 1, "one successful authorization-code exchange");
  const home = new URL(page.url());
  assert.equal(home.origin, new URL(gateway.publicUrl).origin);
  assert.ok([basePath || "/", basePath + "/"].includes(home.pathname), home.pathname);
  assert.ok((await browserContext.cookies()).some(({ name, httpOnly }: { name: string; httpOnly?: boolean }) => name === "reslope_session" && httpOnly));
  for (const route of ["/api/auth/login", callbackPath]) {
    assert.ok(gateway.traffic.some(({ pathname, backend }: { pathname: string; backend: any }) => pathname === basePath + route && backend === "api"), route);
  }
}

function expectedSiteSet(sites: any, account: FeedAccount) {
  const collaborative = [sites.collaborator, sites.team];
  return account === "owner" ? [...sites.owned, ...collaborative, sites.public, sites.unlisted] : collaborative;
}

function assertSortedAndAuthorized(items: any, expected: any) {
  const keys = items.map(({ title, slug }: { title: string; slug: string }) => `${title.toLowerCase()}\0${slug}`);
  assert.deepEqual(keys, [...keys].sort(), "title sort with slug as a stable tie-breaker");
  assert.deepEqual(items.map(({ slug }: { slug: string }) => slug).sort(), [...expected].sort(), "authorized fixture artifacts");
}

for (const [basePath, callbackPath, account] of [
  ["", "/api/auth/callback", "owner"],
  ["/team/artifacts", "/v1/access/auth/oauth/callback", "collaborator"],
] as const) {
  test(`signed-in feed agrees across browser and API client at ${basePath || "/"}`, { timeout: 120_000 }, async (t) => {
    const browser = await openChromium(t);
    const gateway = await startFeedGateway(t, basePath);
    const storage = await mkdtemp(join(tmpdir(), "artifact-feed-storage-"));
    let db!: Awaited<ReturnType<typeof disposableDatabase>>;
    let api!: Awaited<ReturnType<typeof startApi>>;
    let oidc!: Awaited<ReturnType<typeof startFeedOidcFixture>>;
    t.after(async () => {
      try {
        await api?.stop();
      } finally {
        try { await oidc?.close(); }
        finally {
          try { await db?.close(); }
          finally { await rm(storage, { recursive: true, force: true }); }
        }
      }
    });

    db = await disposableDatabase();
    oidc = await startFeedOidcFixture({ publicUrl: gateway.publicUrl });
    api = await startApi({
      RESLOPE_API_HOST: "127.0.0.1",
      RESLOPE_API_PORT: "0",
      RESLOPE_BASE_PATH: basePath,
      RESLOPE_PUBLIC_URL: gateway.publicUrl,
      RESLOPE_DATABASE_URL: db.url,
      RESLOPE_DB_DRIVER: "postgres",
      RESLOPE_STORAGE_DRIVER: "local",
      RESLOPE_DATA_DIR: storage,
      RESLOPE_DEFAULT_VISIBILITY: "private",
      RESLOPE_CREATE_POLICY: "login",
      RESLOPE_RATE_LIMIT: "off",
      RESLOPE_ALLOWED_EMAIL_DOMAINS: "team.example.test",
      RESLOPE_SIGN_IN_POLICY: "open",
      RESLOPE_OIDC_ISSUER: oidc.issuer,
      RESLOPE_OIDC_REDIRECT_PATH: callbackPath,
      RESLOPE_OIDC_CLIENT_ID: oidc.clientId,
      RESLOPE_OIDC_CLIENT_SECRET: oidc.clientSecret,
    });
    const { actors, sites } = await seedFeedFixture(db.pool);

    const web = await startWebProcess(t, api.base, { basePath, publicUrl: gateway.publicUrl });
    gateway.use({ api: api.base, web: web.origin });
    const client = createArtifactClient({ baseUrl: api.base });
    const readFeed = (query = filters) => client.feed(query, {
      credential: { bearer: actors[account].token },
      signal: AbortSignal.timeout(5000),
    });
    await assert.rejects(client.feed(filters, { signal: AbortSignal.timeout(5000) }),
      (error) => error instanceof ArtifactApiError && error.status === 401);

    const publicFeed = await client.explore({ sort: "title" }, AbortSignal.timeout(5000));
    assert.deepEqual(slugs(publicFeed), [sites.public]);
    assert.equal(publicFeed.total, 1);

    const page = await browser.newPage();
    await page.setViewport({ width: 1280, height: 900 });
    await page.setExtraHTTPHeaders({ "accept-language": "en-US" });
    await openPage(page, gateway.publicUrl + "/?scope=public");
    assert.deepEqual(await renderedDirectory(page), { ids: [sites.public], total: 1, scope: "public" });
    await openPage(page, gateway.publicUrl + "/");
    await signIn(page, oidc, gateway, basePath, callbackPath, account);

    const expected = expectedSiteSet(sites, account);
    const first = await readFeed();
    assert.equal(first.viewer.userId, actors[account].id);
    assert.equal(first.viewer.guest, false);
    assert.ok(first.viewer.displayName, "fixture account needs a visible name");
    await page.waitForSelector(".app-account .account-trigger > button");
    assert.equal(await page.$eval(".app-account .account-trigger > button", element => element.getAttribute("aria-label")),
      first.viewer.displayName);
    assert.equal(await page.$eval(".skip-link", element => element.getAttribute("href")), "#main");
    assert.ok(await page.$("main#main"));
    assert.equal(first.query.scope, "feed");
    assert.equal(first.query.sort, "title");
    assert.equal(first.query.page, 0);
    assert.equal(first.total, expected.length);
    assert.equal(first.sites.length, Math.min(pageSize, expected.length));
    assert.equal(first.scopeCounts?.all, expected.length);
    const initial = await readFeed({});
    const updatedOrder = account === "owner"
      ? [sites.unlisted, sites.public, sites.team, sites.collaborator, ...sites.owned.toReversed()]
      : [sites.team, sites.collaborator];
    assert.equal(initial.query.sort, "updated");
    assert.deepEqual(slugs(initial), updatedOrder.slice(0, pageSize));
    assert.deepEqual(await renderedDirectory(page), { ids: slugs(initial), total: first.total, scope: "feed" });
    const secondQuery = { ...filters, page: 1 };
    const pages: [FeedFilters, FeedPage][] = [[filters, first]];
    if (account === "owner") {
      assert.ok(expected.length > pageSize, "owner fixture must exercise two pages");
      const second = await readFeed(secondQuery);
      assert.equal(second.query.page, 1);
      assert.equal(second.total, first.total);
      assert.equal(second.sites.length, expected.length - pageSize);
      pages.push([secondQuery, second]);
    }
    assertSortedAndAuthorized(pages.flatMap(([, data]) => data.sites), expected);
    if (account === "owner") {
      const tagged = { ...filters, tags: ["project:alpha", "project:beta", "review"] };
      const result = await readFeed(tagged);
      assert.deepEqual(slugs(result), sites.owned.slice(0, 2));
      assert.equal(result.total, 2);
      pages.push([tagged, result]);
    }
    for (const [query, data] of pages) {
      const params = new URLSearchParams({ scope: query.scope!, sort: query.sort!, page: String(query.page) });
      for (const tag of query.tags ?? []) params.append("tag", tag);
      await openPage(page, gateway.publicUrl + "/?" + params);
      assert.deepEqual(await renderedDirectory(page), { ids: slugs(data), total: data.total, scope: "feed" });
    }

    await openPage(page, gateway.publicUrl + "/");
    await page.waitForSelector("#feed-scope-public", { visible: true });
    await page.waitForFunction(() => Boolean(document.documentElement.dataset.theme));
    if (!await page.$eval("#feed-scope-public", element => element.checkVisibility() && element.getBoundingClientRect().width > 0).catch(() => false)) {
      await page.click('button[aria-label="Toggle filters"]');
      await page.waitForSelector("#feed-scope-public", { visible: true });
    }
    const publicNavigation = page.waitForResponse((response) =>
      new URL(response.url()).pathname === (basePath || "/") &&
      new URL(response.url()).searchParams.get("scope") === "public" &&
      response.request().headers().accept === shellMediaType);
    const [publicResponse] = await Promise.all([
      publicNavigation,
      page.click("#feed-scope-public"),
    ]);
    assert.equal(publicResponse.status(), 200);
    await page.waitForFunction((publicId) =>
      document.querySelector("main [data-artifact-id]")?.getAttribute("data-artifact-id") === publicId &&
      document.querySelector("main [data-feed-scope]")?.getAttribute("data-feed-scope") === "public", {}, sites.public);
    assert.deepEqual(await renderedDirectory(page), { ids: [sites.public], total: 1, scope: "public" });

    await web.stop();
    await assert.rejects(fetch(web.origin + basePath + "/", { signal: AbortSignal.timeout(3000) }), TypeError);
    for (const [query, data] of [[{}, initial], ...pages] as [FeedFilters, FeedPage][]) {
      assert.deepEqual(await readFeed(query), data, "separate bearer client retains the feed with web stopped");
    }
  });
}
