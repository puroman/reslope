import assert from "node:assert/strict";
import test from "node:test";
import { openPage, signedOutContext, signInAs, startClientHarness } from "./fixture.mts";
import type { Page } from "puppeteer-core";

const field = '.comment-composer[data-kind="create"] textarea', newer = ".comment-newer";

for (const mount of ["", "/migration"]) {
  test("Whoever comments while a new version is published writes on at " + (mount || "/"), { timeout: 120_000 }, async t => {
    if (process.env.RESLOPE_MULTI_CLIENT_URL) return t.skip("Requires isolated roles");
    const { browser, publicUrl } = await startClientHarness(t, mount, { seedFeed: true }), owner = await browser.newPage();
    await signInAs(owner, publicUrl, "owner");
    const send = (page: Page, path: string, method: string, body?: object) => page.evaluate(async (url, method, body) => {
      const response = await fetch(url, { method, headers: { "content-type": "application/json" }, body });
      if (!response.ok) throw new Error(`${method} ${url}: ${response.status}`);
      return response.json();
    }, publicUrl + "/api/v1" + path, method, body && JSON.stringify(body));

    // One may comment, the other may edit: both come by general access, which ends with the version that it was for.
    for (const [account, viewerAccess] of [["team", "view"], ["collaborator", "edit"]] as const) {
      const { slug, versionId: first } = await send(owner, "/publications", "POST", { title: "Prices", html: "<h1>Basic 38</h1>" });
      await send(owner, `/artifacts/${slug}/main-sharing`, "PUT", { action: "custom", policy: { audience: "login", comments: true } });
      await send(owner, `/artifacts/${slug}/sharing`, "PUT", { viewerAccess });
      const context = await signedOutContext(browser, publicUrl), page = await context.newPage();
      page.setDefaultTimeout(20_000);
      await page.setViewport({ width: 1440, height: 960 });
      await signInAs(page, publicUrl, account);
      await openPage(page, `${publicUrl}/s/${slug}?comments`);
      await page.waitForSelector(field + ":enabled");
      await page.type(field, "Why is Basic 38");
      const box = (await page.$(field))!;
      const { versionId: second } = await send(owner, `/artifacts/${slug}/versions`, "POST", { mode: "paste", html: "<h1>Basic 35</h1>" });
      const shown = () => page.$eval("[data-artifact-version]", node => (node as HTMLElement).dataset.artifactVersion);
      await page.keyboard.type(", and not the other");
      await page.waitForSelector(newer);
      await page.keyboard.type(" rate?");
      assert.equal(await box.evaluate(node => node === document.activeElement && (node as HTMLTextAreaElement).value), "Why is Basic 38, and not the other rate?", account);
      assert.equal(await shown(), first);

      await page.locator(newer + " button").click();
      await page.waitForFunction(id => document.querySelector<HTMLElement>("[data-artifact-version]")?.dataset.artifactVersion === id, {}, second);
      await page.waitForFunction(selector => document.activeElement === document.querySelector(selector) && (document.activeElement as HTMLTextAreaElement).value, {}, field);
      await page.keyboard.type(" Thanks.");
      const [saved] = await Promise.all([page.waitForResponse(response => response.request().method() === "POST" && response.url().endsWith(`/${slug}/comments`)), page.locator('.comment-composer[data-active] button[type="submit"]').click()]);
      const { space, messages } = await saved.json();
      assert.deepEqual([saved.status(), space.versionId, messages.items[0].content.body], [201, second, "Why is Basic 38, and not the other rate? Thanks."], account);
      await context.close();
    }
  });
}
