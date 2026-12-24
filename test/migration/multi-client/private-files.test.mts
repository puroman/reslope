import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { openPage, signedOutContext, signInAs, startClientHarness } from "./fixture.mts";
import type { Frame, Page } from "puppeteer-core";

const files = [
  { path: "index.html", content: '<!doctype html><link rel="stylesheet" href="look.css"><h1>Private folder</h1><img src="square.svg"><script src="mark.js"></script>' },
  { path: "look.css", content: "h1 { color: rgb(12, 34, 56); }" },
  { path: "mark.js", content: 'document.body.dataset.script = "ran";' },
  { path: "square.svg", content: '<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"><rect width="8" height="8"/></svg>' },
];

/** The artifact frame once its style sheet, script and image have all loaded inside the sandbox. */
async function completeFrame(page: Page) {
  const element = await page.waitForSelector("main iframe[src]");
  assert.ok(!(await element!.evaluate((node: any) => node.getAttribute("sandbox"))).includes("allow-same-origin"));
  const frame = await element!.contentFrame();
  await frame!.waitForFunction(() => document.body?.dataset.script === "ran" &&
    getComputedStyle(document.querySelector("h1")!).color === "rgb(12, 34, 56)" && document.images[0].naturalWidth === 8);
  return frame;
}
const styleAddress = (frame: Frame) => frame.evaluate(() => new URL("look.css", document.baseURI).href);
const status = async (url: any) => (await fetch(url)).status;

for (const mount of ["", "/migration"]) {
  test("Files of a private artifact load only while access lasts at " + (mount || "/"), { timeout: 120_000 }, async t => {
    if (process.env.RESLOPE_MULTI_CLIENT_URL) return t.skip("Requires isolated accounts");
    const { browser, publicUrl, database } = await startClientHarness(t, mount, { seedFeed: true });
    const owner = await browser.newPage();
    const other = await signedOutContext(browser, publicUrl);
    try {
      const reader = await other.newPage();
      for (const page of [owner, reader]) page.setDefaultTimeout(10_000);
      await signInAs(owner, publicUrl, "owner");
      await signInAs(reader, publicUrl, "team");
      const call = (page: Page, path: string, method = "GET", body?: any) => page.evaluate(async (url: any, method: any, body: any) => {
        const response = await fetch(url, { method, headers: { "content-type": "application/json" }, body: body && JSON.stringify(body) });
        return { status: response.status, data: await response.json().catch(() => null) };
      }, publicUrl + path, method, body);
      const published = await call(owner, "/api/v1/artifacts", "POST", { mode: "folder", title: "Private folder", files, operationKey: randomUUID() });
      assert.equal(published.status, 200);
      const site = "/api/v1/artifacts/" + published.data.slug, address = publicUrl + "/s/" + published.data.slug;
      async function setAudience(audience: any) {
        const saved = await call(owner, site + "/main-sharing", "PUT", { action: "custom", policy: { audience, comments: true } });
        assert.equal(saved.status, 200);
      }
      const refused = async () => {
        assert.equal((await reader.goto(address))!.status(), 403);
        assert.equal(await reader.$("iframe"), null);
      };
      await setAudience("private");
      await refused();

      const link = await call(owner, site + "/shares", "POST", { policy: "login", mode: "edit" });
      assert.equal(link.status, 201);
      const { token, share } = link.data;
      await openPage(reader, publicUrl + "/v/" + token);
      const shared = await completeFrame(reader);
      assert.ok(!(await shared!.evaluate(() => location.href + document.referrer + document.baseURI)).includes(token), "artifact code cannot learn the link");
      const linkedStyle = await styleAddress(shared!);
      assert.equal(await status(linkedStyle), 200);
      await openPage(reader, address + "/edit?share=" + token);
      const editing = await (await reader.waitForSelector("iframe"))!.contentFrame();
      await editing!.waitForFunction(() => document.images[0]?.naturalWidth === 8);
      assert.equal((await call(reader, site, "DELETE")).status, 404, "an edit link does not manage the artifact");
      assert.equal((await call(owner, site + "/shares/" + share.id, "DELETE")).status, 200);
      assert.equal(await status(linkedStyle), 404);
      for (const url of [publicUrl + "/v/" + token, address + "/edit?share=" + token]) {
        await reader.goto(url);
        assert.equal(await reader.$("iframe"), null);
      }

      for (const audience of ["tenant", "login"]) {
        if (audience === "login") {
          await database.pool.query("INSERT INTO tenants (id, name) VALUES ('elsewhere', 'Other team')");
          await database.pool.query("UPDATE tenant_members SET tenant_id='elsewhere' WHERE user_id='usr_transport-feed-team'");
          await database.pool.query("UPDATE users SET tenant_id='elsewhere' WHERE id='usr_transport-feed-team'");
          await setAudience("tenant");
          await refused();
        }
        await setAudience(audience);
        await openPage(reader, address);
        const style = await styleAddress((await completeFrame(reader))!);
        assert.equal(await status(style), 200, "a sandboxed page loads its files without cookies");
        await setAudience("private");
        assert.equal(await status(style), 404);
        await refused();
      }
    } finally { await other.close(); }
  });
}
