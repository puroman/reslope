import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { feedAccounts, seedFeedFixture, startFeedOidcFixture } from "../../../apps/api/test/feed-fixture.mjs";
import { disposableDatabase, startApi } from "../../../apps/api/test/fixture.mjs";
import { openChromium } from "../../../apps/web/test/chromium.mjs";
import { startWebProcess } from "../../../apps/web/test/fixtures.mjs";
import { startFeedGateway } from "../feed/gateway.mjs";

function localUrl(value) {
  const url = new URL(value);
  assert.ok(url.protocol === "http:" && ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname),
    "Use a plain HTTP loopback fixture deployment");
  assert.ok(!url.username && !url.password && !url.search && !url.hash, "Use an origin and optional mount path");
  return url.href.replace(/\/$/, "");
}

export function mountPath(publicUrl) {
  return new URL(publicUrl).pathname.replace(/\/$/, "");
}

async function optOutOfAutomaticSignIn(context, publicUrl) {
  const { hostname } = new URL(publicUrl);
  await context.setCookie({ name: "reslope_sso_opt_out", value: "1", domain: hostname, path: mountPath(publicUrl) || "/", httpOnly: true });
}

export async function signedOutContext(browser, publicUrl) {
  const context = await browser.createBrowserContext();
  try {
    await optOutOfAutomaticSignIn(context, publicUrl);
    return context;
  } catch (error) {
    await context.close();
    throw error;
  }
}

export async function openPage(page, url) {
  const response = await page.goto(url, { waitUntil: "domcontentloaded" });
  assert.equal(response?.status(), 200, new URL(url).pathname);
  return response;
}

export { openReaderMore, revealReader } from "../../../apps/web/test/chromium.mjs";

export async function settleWelcome(page) {
  await page.waitForSelector(".toast[data-notice=welcome]", { visible: true });
  await page.waitForFunction(() => !document.getElementById("web-state") &&
    !new URL(location.href).searchParams.has("welcome"));
  await page.waitForSelector(".toast[data-notice=welcome]", { hidden: true });
}

/** Signs in with one of the accounts in feed-fixture.mjs and waits for the workspace. */
export async function signInAs(page, publicUrl, account) {
  await page.bringToFront();
  await openPage(page, publicUrl + "/api/auth/login?" + new URLSearchParams({ return_to: mountPath(publicUrl) + "/" }));
  await Promise.all([page.waitForNavigation({ waitUntil: "domcontentloaded" }), page.locator(`button[name=account][value=${account}]`).click()]);
  await settleWelcome(page);
}

export async function approveDevice(t, page, cli, publicUrl, oidc) {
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
      new URL(response.url()).pathname === basePath + "/api/device/approve"),
    page.click(allow),
  ]);
  assert.equal(approved.status(), 200);
  await page.waitForFunction(() => document.querySelector("main h1")?.textContent === "Back to your terminal");
  await login.completed;
  const identity = await cli.run("whoami");
  assert.equal(identity.tokenStatus, "ok");
  assert.equal(identity.email, feedAccounts.owner.email);
  const browserIdentity = await page.evaluate(async path => {
    const response = await fetch(`${path}/api/auth/me`);
    return response.ok ? (await response.json()).user?.id : null;
  }, basePath);
  assert.equal(browserIdentity, identity.user.id);
  return identity.user.id;
}

async function startManagedStack(t, directory, basePath, { seedFeed, allowAnonymousPublish, operatorFixture, guestSignIn, analytics, silentAccount, twoReplicas, rateLimitBurst }) {
  let database;
  let oidc;
  let api;
  let replica;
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

export async function startClientHarness(t, basePath, { automaticSignIn = false, ...options } = {}) {
  const browser = await openChromium(t);
  const directory = await mkdtemp(join(tmpdir(), "artifact-three-clients-"));
  const externalUrl = process.env.RESLOPE_MULTI_CLIENT_URL;
  if (externalUrl) {
    t.after(() => rm(directory, { recursive: true, force: true }));
    return { browser, directory, publicUrl: localUrl(externalUrl), managed: false };
  }

  const stack = await startManagedStack(t, directory, basePath, options);
  if (!automaticSignIn) await optOutOfAutomaticSignIn(browser.defaultBrowserContext(), stack.publicUrl);
  return { browser, directory, ...stack, managed: true };
}

export async function assertPreviewFrame(page, { publicUrl, slug, versionId, heading, shareToken }) {
  const basePath = mountPath(publicUrl);
  const iframe = await page.waitForSelector("main iframe[title]");
  const settings = await iframe.evaluate(element => ({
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
      return await element.evaluate((node, href) => node.matches("main iframe[title]") && node.src === href, preview.href).catch(() => false);
    } finally { await element.dispose(); }
  });
  await frame.waitForFunction(expected => document.querySelector("h1")?.textContent === expected, { timeout: 10_000 }, heading);
  assert.equal(await iframe.evaluate(element => element.contentDocument), null);
}
