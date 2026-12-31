import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { TestContext } from "node:test";
import type { Browser, BrowserContext, Page } from "puppeteer-core";
import { feedAccounts, seedFeedFixture, startFeedOidcFixture, type FeedAccount, type FeedActor } from "../../../apps/api/test/feed-fixture.mts";
import { disposableDatabase, startApi } from "../../../apps/api/test/fixture.mts";
import { openChromium } from "../../../apps/web/test/chromium.mts";
import { startWebProcess } from "../../../apps/web/test/fixtures.mts";
import { startFeedGateway } from "../feed/gateway.mts";
import type { installCli } from "./cli.mts";

type Api = Awaited<ReturnType<typeof startApi>>;
type Database = Awaited<ReturnType<typeof disposableDatabase>>;
type Oidc = Awaited<ReturnType<typeof startFeedOidcFixture>>;
interface StackOptions {
  seedFeed?: boolean;
  allowAnonymousPublish?: boolean;
  operatorFixture?: boolean;
  guestSignIn?: boolean;
  analytics?: { posthogKey?: string; posthogHost?: string; posthogBrowser?: string };
  silentAccount?: FeedAccount;
  twoReplicas?: boolean;
  rateLimitBurst?: number;
  gotenbergUrl?: string;
}

function localUrl(value: string) {
  const url = new URL(value);
  assert.ok(url.protocol === "http:" && ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname),
    "Use a plain HTTP loopback fixture deployment");
  assert.ok(!url.username && !url.password && !url.search && !url.hash, "Use an origin and optional mount path");
  return url.href.replace(/\/$/, "");
}

export function mountPath(publicUrl: string) {
  return new URL(publicUrl).pathname.replace(/\/$/, "");
}

async function optOutOfAutomaticSignIn(context: BrowserContext, publicUrl: string) {
  const { hostname } = new URL(publicUrl);
  await context.setCookie({ name: "reslope_sso_opt_out", value: "1", domain: hostname, path: mountPath(publicUrl) || "/", httpOnly: true });
}

export async function signedOutContext(browser: Browser, publicUrl: string) {
  const context = await browser.createBrowserContext();
  try {
    await optOutOfAutomaticSignIn(context, publicUrl);
    return context;
  } catch (error) {
    await context.close();
    throw error;
  }
}

export async function openPage(page: Page, url: string) {
  // After a redirect Puppeteer can report the new page before the answer that brought it; `goto` then returns without one.
  const answer = page.waitForResponse(r => r.request().isNavigationRequest() && r.frame() === page.mainFrame()
    && (r.status() < 300 || r.status() >= 400)).catch(() => null);
  const response = await page.goto(url, { waitUntil: "domcontentloaded" }) ?? await answer;
  assert.equal(response?.status(), 200, new URL(url).pathname);
  return response;
}

export { chooseFilter, hideReader, openPlace, openReaderMore, readerItem, readerMenu, revealReader } from "../../../apps/web/test/chromium.mts";

/** Who is signed in stands in the first row of the sidebar, and the menu of the account beside it. */
export const accountName = ".app-brand-account";
export async function signedInAs(page: Page, name: string) {
  await page.waitForFunction((row, name) => !document.getElementById("web-state") && document.querySelector(row)?.textContent === name, { polling: 100 }, accountName, name);
}

export async function openAccountMenu(page: Page, name: string) {
  await signedInAs(page, name);
  // A narrow window has the sidebar in a drawer.
  const closed = '[aria-controls="feed-filters"][aria-expanded="false"]';
  if (await page.$(closed)) await page.locator(closed).click();
  await page.locator('#feed-filters ::-p-aria([name="Account"][role="button"])').click();
  await page.waitForSelector('[role="menu"][data-open]', { visible: true });
}

export async function settleWelcome(page: Page) {
  await page.waitForSelector(".toast[data-notice=welcome]", { visible: true });
  await page.waitForFunction(() => !document.getElementById("web-state") &&
    !new URL(location.href).searchParams.has("welcome"));
  await page.waitForSelector(".toast[data-notice=welcome]", { hidden: true });
}

/** Signs in with one of the accounts in feed-fixture.mts and waits for the workspace. */
export async function signInAs(page: Page, publicUrl: string, account: FeedAccount) {
  await page.bringToFront();
  await openPage(page, publicUrl + "/api/auth/login?" + new URLSearchParams({ return_to: mountPath(publicUrl) + "/" }));
  await Promise.all([page.waitForNavigation({ waitUntil: "domcontentloaded" }), page.locator(`button[name=account][value=${account}]`).click()]);
  await settleWelcome(page);
}

export async function approveDevice(
  t: TestContext, page: Page, cli: Awaited<ReturnType<typeof installCli>>, publicUrl: string, oidc?: Oidc,
) {
  await optOutOfAutomaticSignIn(page.browserContext(), publicUrl);
  const basePath = mountPath(publicUrl);
  assert.equal((await cli.run("whoami")).tokenStatus, "none");
  const login = cli.login(t);
  const activation = new URL(await login.verificationUrl);
  assert.equal(activation.origin, new URL(publicUrl).origin);
  assert.equal(activation.pathname, basePath + "/activate");
  const code = activation.searchParams.get("code");
  assert.ok(code, "CLI supplies a device user code");
  await openPage(page, activation.href);
  assert.ok(!(await page.browserContext().cookies()).some(({ name }) => name === "reslope_session"));

  const signIn = "main a[href*='/api/auth/login']";
  await page.waitForSelector(signIn);
  await Promise.all([page.waitForNavigation({ waitUntil: "domcontentloaded" }), page.click(signIn)]);
  const authorization = new URL(page.url());
  localUrl(authorization.origin);
  if (oidc) assert.equal(authorization.origin, new URL(oidc.issuer).origin);
  assert.equal(authorization.searchParams.get("response_type"), "code");
  assert.equal(authorization.searchParams.get("code_challenge_method"), "S256");
  assert.match(authorization.searchParams.get("code_challenge") ?? "", /^[\w-]{43}$/);
  assert.ok(authorization.searchParams.get("state"));
  assert.ok(authorization.searchParams.get("nonce"));
  const account = "button[name='account'][value='owner']";
  await page.waitForSelector(account);
  await Promise.all([page.waitForNavigation({ waitUntil: "domcontentloaded" }), page.click(account)]);
  await settleWelcome(page);
  if (oidc) assert.equal(oidc.exchanges, 1);
  const returned = new URL(page.url());
  assert.equal(returned.origin, activation.origin);
  assert.equal(returned.pathname, activation.pathname);
  assert.equal(returned.searchParams.get("code"), code);
  const cookies = await page.browserContext().cookies();
  assert.ok(cookies.some(({ name, httpOnly }) => name === "reslope_session" && httpOnly));
  assert.equal(await page.$eval("main input[name='user_code']", input => input.value), code);
  assert.equal((await cli.run("whoami")).tokenStatus, "none", "browser sign-in alone cannot approve a device");
  const allow = "main form:has(input[name='user_code']) button[type='submit']";
  assert.equal(await page.$eval(allow, button => button.textContent.trim()), "Allow");
  const [approved] = await Promise.all([
    page.waitForResponse(response => response.request().method() === "POST" &&
      new URL(response.url()).pathname === basePath + "/api/v1/device/approve"),
    page.click(allow),
  ]);
  assert.equal(approved.status(), 200);
  await page.waitForFunction(() => document.querySelector("main h1")?.textContent === "Allowed");
  await login.completed;
  const identity = await cli.run("whoami");
  assert.equal(identity.tokenStatus, "ok");
  assert.equal(identity.email, feedAccounts.owner.email);
  const browserIdentity = await page.evaluate(async path => {
    const response = await fetch(`${path}/api/v1/auth/me`);
    return response.ok ? (await response.json()).user?.id : null;
  }, basePath);
  assert.equal(browserIdentity, identity.user.id);
  return identity.user.id;
}

/** With RESLOPE_MULTI_CLIENT_URL the stack fields are absent; suites that read them need the managed stack. */
type ClientHarness = Awaited<ReturnType<typeof startManagedStack>> & {
  browser: Browser; directory: string; managed: boolean; owner: FeedActor;
};

async function startManagedStack(t: TestContext, directory: string, basePath: string, { seedFeed, allowAnonymousPublish, operatorFixture, guestSignIn, analytics, silentAccount, twoReplicas, rateLimitBurst, gotenbergUrl }: StackOptions) {
  let database!: Database;
  let oidc!: Oidc;
  let api!: Api;
  let replica: Api | undefined;
  t.after(async () => {
    try { await Promise.all([api?.stop(), replica?.stop()]); }
    finally {
      try { await oidc?.close(); }
      finally {
        try { await database?.close(); }
        finally { await rm(directory, { recursive: true, force: true }); }
      }
    }
  });

  const gateway = await startFeedGateway(t, basePath);
  database = await disposableDatabase();
  oidc = await startFeedOidcFixture({ publicUrl: gateway.publicUrl, silentAccount });
  const operatorToken = operatorFixture ? randomBytes(32).toString("hex") : undefined;
  const apiEnvironment = {
    NODE_ENV: "production",
    RESLOPE_API_HOST: "127.0.0.1",
    RESLOPE_API_PORT: "0",
    RESLOPE_BASE_PATH: basePath,
    RESLOPE_PUBLIC_URL: gateway.publicUrl,
    RESLOPE_DATABASE_URL: database.url,
    RESLOPE_DB_DRIVER: "postgres",
    RESLOPE_STORAGE_DRIVER: "local",
    RESLOPE_DATA_DIR: join(directory, "storage"),
    RESLOPE_DEFAULT_VISIBILITY: "private",
    RESLOPE_CREATE_POLICY: allowAnonymousPublish ? "open" : "login",
    RESLOPE_RATE_LIMIT: rateLimitBurst === undefined ? "off" : "on",
    ...(rateLimitBurst !== undefined && {
      RESLOPE_RATE_LIMIT_BURST: String(rateLimitBurst), RESLOPE_RATE_LIMIT_PER_MIN: "1",
    }),
    ...(gotenbergUrl && { RESLOPE_GOTENBERG_URL: gotenbergUrl }),
    ...(guestSignIn && { RESLOPE_GUEST_SIGN_IN: "1" }),
    RESLOPE_ALLOWED_EMAIL_DOMAINS: "team.example.test",
    ...(operatorFixture && { RESLOPE_ADMIN_EMAILS: feedAccounts.owner.email, RESLOPE_PUBLISH_API_TOKEN: operatorToken }),
    RESLOPE_OAUTH_DCR: "on",
    RESLOPE_POSTHOG_KEY: analytics?.posthogKey ?? "",
    RESLOPE_POSTHOG_HOST: analytics?.posthogHost ?? "",
    RESLOPE_POSTHOG_BROWSER: analytics?.posthogBrowser ?? "",
    RESLOPE_OIDC_ISSUER: oidc.issuer,
    RESLOPE_OIDC_CLIENT_ID: oidc.clientId,
    RESLOPE_OIDC_CLIENT_SECRET: oidc.clientSecret,
  };
  api = await startApi(apiEnvironment);
  if (twoReplicas) replica = await startApi(apiEnvironment);
  const owner = seedFeed ? (await seedFeedFixture(database.pool)).actors.owner : undefined;
  const startWeb = async () => {
    const web = await startWebProcess(t, api.base, { basePath, publicUrl: gateway.publicUrl });
    gateway.use({ api: api.base, web: web.origin });
    return web;
  };
  return { publicUrl: gateway.publicUrl, api, replica, database, oidc, owner, operatorToken, gateway, startWeb, web: await startWeb() };
}

export async function startClientHarness(
  t: TestContext, basePath: string, { automaticSignIn = false, ...options }: StackOptions & { automaticSignIn?: boolean } = {},
): Promise<ClientHarness> {
  const browser = await openChromium(t);
  const directory = await mkdtemp(join(tmpdir(), "artifact-three-clients-"));
  const externalUrl = process.env.RESLOPE_MULTI_CLIENT_URL;
  if (externalUrl) {
    t.after(() => rm(directory, { recursive: true, force: true }));
    return { browser, directory, publicUrl: localUrl(externalUrl), managed: false } as ClientHarness;
  }

  const stack = await startManagedStack(t, directory, basePath, options);
  if (!automaticSignIn) await optOutOfAutomaticSignIn(browser.defaultBrowserContext(), stack.publicUrl);
  return { browser, directory, ...stack, managed: true } as ClientHarness;
}

export interface PreviewExpectation { publicUrl: string; slug: string; versionId: string; heading: string; shareToken?: string }

export async function assertPreviewFrame(page: Page, { publicUrl, slug, versionId, heading, shareToken }: PreviewExpectation) {
  const basePath = mountPath(publicUrl);
  const iframe = await page.waitForSelector("main iframe[aria-label]");
  const settings = await iframe!.evaluate(element => ({
    src: element.src, sandboxed: element.hasAttribute("sandbox"), sandbox: [...element.sandbox],
  }));
  const preview = new URL(settings.src);
  assert.equal(preview.origin, new URL(publicUrl).origin);
  assert.equal(preview.pathname, `${basePath}/api/preview/${encodeURIComponent(slug)}/`);
  assert.equal(preview.searchParams.get("__artifact_version"), versionId);
  if (shareToken) assert.equal(preview.searchParams.get("__artifact_share"), shareToken);
  assert.ok(settings.sandboxed && !settings.sandbox.includes("allow-same-origin"));
  const frame = await page.waitForFrame(async candidate => {
    if (candidate.parentFrame() !== page.mainFrame() || candidate.url() === "about:blank") return false;
    const element = await candidate.frameElement().catch(() => null);
    if (!element) return false;
    try {
      return await element.evaluate((node, href) => node.matches("main iframe[aria-label]") && node.src === href, preview.href).catch(() => false);
    } finally { await element.dispose(); }
  });
  await frame.waitForFunction(expected => document.querySelector("h1")?.textContent === expected, { timeout: 10_000 }, heading);
  assert.equal(await iframe!.evaluate(element => element.contentDocument), null);
}
