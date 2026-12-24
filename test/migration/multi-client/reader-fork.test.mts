import assert from "node:assert/strict";
import test from "node:test";
import { assertPreviewFrame, openPage, settleWelcome, signedOutContext, startClientHarness } from "./fixture.mts";
import type { Page } from "puppeteer-core";
import type { FeedAccount } from "../../../apps/api/test/feed-fixture.mts";

test("Readers fork the revision they opened", { timeout: 75_000 }, async t => {
  const { browser, publicUrl } = await startClientHarness(t, "", { seedFeed: true });
  const owner = await browser.newPage();
  const signIn = async (page: Page, account: FeedAccount) => {
    await openPage(page, publicUrl + "/api/auth/login?return_to=%2F");
    await Promise.all([page.waitForNavigation(), page.click(`button[name=account][value=${account}]`)]);
    await settleWelcome(page);
  };
  const post = (page: Page, path: string, body: any) => page.evaluate(async ({ path, body }: { path: string; body: any }) => {
    const response = await fetch(path, {
      method: "POST", headers: { "content-type": "application/json", "Idempotency-Key": crypto.randomUUID() },
      body: JSON.stringify(body),
    });
    return { status: response.status, body: await response.json() };
  }, { path, body });

  await signIn(owner, "owner");
  const publication = await post(owner, "/api/v1/publications", {
    title: "Field guide", html: "<h1>First edition</h1>", visibility: "team",
  });
  assert.equal(publication.status, 200);
  const { slug, versionId } = publication.body;
  const source = "/api/v1/artifacts/" + slug;
  const share = await post(owner, source + "/shares", { mode: "view", policy: "login", versionId });
  assert.equal(share.status, 201);
  assert.equal((await post(owner, source + "/versions", { mode: "paste", html: "<h1>Second edition</h1>" })).status, 200);

  const viewer = await signedOutContext(browser, publicUrl);
  const page = await viewer.newPage();
  page.setDefaultTimeout(10_000);
  await page.setViewport({ width: 1440, height: 900 });
  await signIn(page, "team");

  for (const [path, heading, screenshot] of [
    ["/s/" + slug, "Second edition", "team-reader"],
    ["/v/" + share.body.token, "First edition", "fixed-share"],
  ]) {
    await openPage(page, publicUrl + path);
    await page.locator(".reader-indicator").click();
    await page.locator('.reader-header button[aria-label="More"]').click();
    await page.waitForSelector(".reader-card", { visible: true });
    if (process.env.FORK_SHOTS) await page.screenshot({ path: process.env.FORK_SHOTS + screenshot + ".png" });
    const action = '.reader-card ::-p-aria([name="Save as new site"][role="button"])';
    await page.waitForSelector(action, { visible: true });
    const [response] = await Promise.all([
      page.waitForResponse(res => res.url().endsWith(source + "/fork") && res.request().method() === "POST"),
      page.locator(action).click(),
    ]);
    assert.equal(response.status(), 200);
    await page.waitForFunction(source => location.pathname.startsWith("/s/") && location.pathname !== source &&
      document.querySelector("main h1")?.textContent.endsWith("(copy)"), {}, "/s/" + slug);
    const copySlug = new URL(page.url()).pathname.slice(3);
    const copyVersion = await page.$eval("[data-artifact-version]", el => (el as HTMLElement).dataset.artifactVersion);
    await assertPreviewFrame(page, { publicUrl, slug: copySlug, versionId: copyVersion!, heading });
  }
});
