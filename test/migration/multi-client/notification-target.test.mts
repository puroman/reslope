import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import test from "node:test";
import { openPage, startClientHarness } from "./fixture.mts";
import type { Page } from "puppeteer-core";
import type { FeedAccount } from "../../../apps/api/test/feed-fixture.mts";

async function signIn(page: Page, publicUrl: string, mount: string, account: FeedAccount) {
  await openPage(page, publicUrl + "/api/auth/login?" + new URLSearchParams({ return_to: mount + "/" }));
  await Promise.all([page.waitForNavigation(), page.locator(`button[name=account][value=${account}]`).click()]);
}

function post(page: Page, url: any, body: any, shareToken?: string) {
  return page.evaluate(async ({ url, body, shareToken }: { url: any; body: any; shareToken?: string }): Promise<any> => {
    const headers: Record<string, string> = { "content-type": "application/json" };
    if (shareToken) headers["x-artifact-share"] = shareToken;
    const response = await fetch(url, { method: "POST", headers, body: JSON.stringify(body) });
    if (!response.ok) throw new Error("Fixture action HTTP " + response.status);
    return response.json();
  }, { url, body, shareToken });
}

async function capture(page: Page, mount: string, state: any) {
  const directory = process.env.RESLOPE_NOTIFICATION_SCREENSHOT_DIR;
  if (!directory) return;
  await mkdir(directory, { recursive: true });
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: join(directory, `${mount ? "migration" : "root"}-${state}.png`) });
}

for (const mount of ["", "/migration"]) {
  test(`Notification opens its recorded reply at ${mount || "/"}`, { timeout: 120_000 }, async t => {
    if (process.env.RESLOPE_MULTI_CLIENT_URL) return t.skip("Requires an isolated database");
    const { browser, database, publicUrl } = await startClientHarness(t, mount);
    const owner = await browser.newPage();
    owner.setDefaultTimeout(12_000);
    await signIn(owner, publicUrl, mount, "owner");
    const title = "Private notification fixture";
    const detailText = "The shared artifact has been reviewed.";
    const { slug, versionId } = await post(owner, publicUrl + "/api/v1/publications", {
      title, visibility: "private", html: "<h1>Private revision</h1>",
    });
    const { rows: [{ id: siteId }] } = await database.pool.query("SELECT id FROM sites WHERE slug=$1", [slug]);
    const artifactApi = publicUrl + "/api/v1/artifacts/" + slug;
    const { token, share } = await post(owner, artifactApi + "/shares", { policy: "login", mode: "comment", versionId });
    const memberContext = await browser.createBrowserContext();
    try {
      const member = await memberContext.newPage();
      member.setDefaultTimeout(12_000);
      await member.setViewport({ width: 1440, height: 960 });
      await signIn(member, publicUrl, mount, "team");
      const { thread } = await post(member, artifactApi + "/comments", {
        scope: { siteId, versionId, entry: { kind: "share", shareId: share.id } },
        anchor: { kind: "document", schemaVersion: 1, filePath: "index.html" },
        body: "This discussion follows the private revision.", clientRequestId: crypto.randomUUID(),
      }, token);
      const reply = await post(owner, artifactApi + "/comments/" + thread.id + "/messages", {
        body: detailText, clientRequestId: crypto.randomUUID(),
      }, token);

      await openPage(member, publicUrl + "/");
      const inbox = "#feed-inbox", list = "[data-inbox-list] [data-message]", link = "[data-open] a[data-artifact-link]";
      await member.waitForSelector(inbox + ' [aria-label="Some unread"]', { visible: true });
      await member.locator(inbox).click();
      await member.waitForSelector(link, { visible: true });
      assert.equal(new URL(member.url()).pathname, mount + "/inbox");
      assert.equal(await member.$("[data-open] [aria-expanded]"), null, "with a link alone the artifact opens in its own page");
      await capture(member, mount, "inbox");
      await member.setViewport({ width: 390, height: 844 });
      await member.waitForSelector(link, { hidden: true });
      await member.waitForFunction(list => {
        const box = document.querySelector(list)?.getBoundingClientRect();
        return box && box.left >= 0 && box.right <= innerWidth && document.documentElement.scrollWidth <= innerWidth;
      }, {}, list);
      await member.setViewport({ width: 1440, height: 960 });
      await member.waitForSelector(link, { visible: true });
      // Nothing was pressed yet, so the visit of the discussion is what reads it.
      assert.equal(await member.evaluate(async url => (await (await fetch(url)).json()).hasUnread, publicUrl + "/api/v1/notifications?badge=1"), true);
      const target = new URL(await member.$eval(link, el => el.href));
      assert.ok(target.pathname.startsWith(mount + "/notifications/"));
      const messageId = target.searchParams.get("message");
      assert.equal(messageId, reply.id);
      await member.click(link);
      await member.waitForFunction(path => location.pathname === path, {}, target.pathname);
      await member.waitForFunction(({ id, detailText }) => [...document.querySelectorAll(".comment-conversation [data-message-id]")]
        .some(el => (el as HTMLElement).dataset.messageId === id && el.textContent.includes(detailText)), {}, { id: messageId, detailText });
      assert.equal(await member.$eval(".fs-viewer h1", el => el.textContent), title);
      // The link that this person was given opens the discussion here, and not the artifact with all that belongs to it.
      assert.equal(await member.$(".reader-share"), null);
      const iframe = await member.waitForSelector("iframe.fs-frame");
      assert.equal(await iframe!.evaluate(el => el.contentDocument), null);
      assert.equal(await iframe!.evaluate(el => new URL((el as HTMLIFrameElement).src).searchParams.get("__artifact_version")), versionId);
      const frame = await iframe!.contentFrame();
      const titleElement = await frame!.waitForSelector("h1");
      assert.equal(await titleElement!.evaluate(el => el.textContent), "Private revision");
      await member.waitForFunction(async url => {
        const response = await fetch(url);
        return response.ok && (await response.json()).hasUnread === false;
      }, { polling: 250 }, publicUrl + "/api/v1/notifications?badge=1");
      await capture(member, mount, "reply");
      assert.equal((await member.reload())!.status(), 200, "the address opens by itself too");

      await openPage(owner, target.href);
      const unavailable = 'main ::-p-aria([name="You cannot open this discussion"][role="heading"])';
      await owner.waitForSelector(unavailable, { visible: true });
      assert.equal(await owner.$("iframe"), null);
      assert.ok(!(await owner.content()).includes(detailText));
      const removed = await owner.evaluate(async url => (await fetch(url, { method: "DELETE" })).status, artifactApi + "/shares/" + share.id);
      assert.equal(removed, 200);
      const revoked = await openPage(member, target.href);
      assert.match(revoked.headers()["cache-control"], /private, no-store/);
      assert.equal(revoked.headers()["x-robots-tag"], "noindex, nofollow");
      await member.waitForSelector(unavailable, { visible: true });
      assert.equal(await member.$eval('main ::-p-aria([name="Back to home"][role="link"])', el => (el as HTMLAnchorElement).href), publicUrl + (mount ? "" : "/"));
      assert.equal(await member.$("iframe"), null);
      assert.ok(!(await member.content()).includes(detailText));
      await capture(member, mount, "revoked");

      // Whoever may open the artifact itself has it beside the message, in the version that was meant.
      const opened = await post(owner, publicUrl + "/api/v1/publications", { title: "Team notes", visibility: "private", html: "<h1>First notes</h1>" });
      const { rows: [{ id: notesId }] } = await database.pool.query("SELECT id FROM sites WHERE slug=$1", [opened.slug]);
      const notesApi = publicUrl + "/api/v1/artifacts/" + opened.slug;
      assert.equal(await owner.evaluate(async url => (await fetch(url, { method: "PUT", headers: { "content-type": "application/json" },
        body: JSON.stringify({ action: "custom", policy: { audience: "tenant", comments: true } }) })).status, notesApi + "/main-sharing"), 200);
      const started = await post(member, notesApi + "/comments", {
        scope: { siteId: notesId, versionId: opened.versionId, entry: { kind: "main" } },
        anchor: { kind: "document", schemaVersion: 1, filePath: "index.html" }, body: "Is this the final wording?", clientRequestId: crypto.randomUUID(),
      });
      await post(owner, notesApi + "/comments/" + started.thread.id + "/messages", { body: "Yes, it is.", clientRequestId: crypto.randomUUID() });
      await openPage(member, publicUrl + "/inbox");
      await member.waitForFunction(() => document.querySelector("[data-open]")?.textContent.includes("Yes, it is."));
      await member.locator(link).click();
      const besides = await member.waitForSelector(`[data-artifact-beside="${opened.slug}"] iframe`);
      await (await besides!.contentFrame())!.waitForSelector("::-p-text(First notes)");
      assert.ok((await besides!.evaluate(frame => (frame as HTMLIFrameElement).src)).includes(opened.versionId));
      assert.equal(new URL(member.url()).pathname, mount + "/inbox");
      await capture(member, mount, "beside");
    } finally {
      await memberContext.close();
    }
  });
}
