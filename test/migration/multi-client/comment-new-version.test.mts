import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { openPage, revealReader, signedOutContext, signInAs, startClientHarness } from "./fixture.mts";
import type { Page } from "puppeteer-core";

const field = '.comment-composer[data-kind="create"] textarea', newer = ".comment-newer";

async function discussion(t: TestContext, mount: string) {
  const { browser, publicUrl } = await startClientHarness(t, mount, { seedFeed: true }), owner = await browser.newPage();
  await signInAs(owner, publicUrl, "owner");
  const send = (page: Page, path: string, method: string, body?: object) => page.evaluate(async (url, method, body) => {
    const response = await fetch(url, { method, headers: { "content-type": "application/json" }, body });
    if (!response.ok) throw new Error(`${method} ${url}: ${response.status}`);
    return response.json();
  }, publicUrl + "/api/v1" + path, method, body && JSON.stringify(body));
  return { browser, publicUrl, owner, send };
}

for (const mount of ["", "/migration"]) {
  test("Whoever comments while a new version is published writes on at " + (mount || "/"), { timeout: 120_000 }, async t => {
    if (process.env.RESLOPE_MULTI_CLIENT_URL) return t.skip("Requires isolated roles");
    const { browser, publicUrl, owner, send } = await discussion(t, mount);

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

      // A reply goes to its thread, also from a page that shows the version before.
      const answer = '.comment-composer[data-kind="reply"] textarea';
      await page.waitForSelector(answer + ":enabled");
      await page.type(answer, "One more thing");
      await send(owner, `/artifacts/${slug}/versions`, "POST", { mode: "paste", html: "<h1>Basic 30</h1>" });
      await page.waitForSelector(newer);
      await page.keyboard.type(": yearly?");
      assert.equal(await shown(), second);
      const [replied] = await Promise.all([page.waitForResponse(response => response.request().method() === "POST" && response.url().endsWith("/messages")), page.locator('.comment-composer[data-active] button[type="submit"]').click()]);
      assert.deepEqual([replied.status(), (await replied.json()).content.body], [200, "One more thing: yearly?"], account);
      // Nothing is being written any more. For whoever may edit, the page now moves on by itself. The other one is told in the list.
      if (viewerAccess === "edit") await page.waitForFunction(id => document.querySelector<HTMLElement>("[data-artifact-version]")?.dataset.artifactVersion !== id, {}, second);
      else await page.waitForSelector(".comment-panel .ds-banner ::-p-text(There is a new version of this page.)");
      await context.close();
    }
  });

  test("Closing comments keeps the draft and the panel stays closed after the update at " + (mount || "/"), { timeout: 60_000 }, async t => {
    if (process.env.RESLOPE_MULTI_CLIENT_URL) return t.skip("Requires isolated roles");
    const { browser, publicUrl, owner, send } = await discussion(t, mount);
    const { slug, versionId } = await send(owner, "/publications", "POST", { title: "Plan", html: "<h1>Friday</h1>" });
    await send(owner, `/artifacts/${slug}/main-sharing`, "PUT", { action: "custom", policy: { audience: "login", comments: true } });
    await send(owner, `/artifacts/${slug}/sharing`, "PUT", { viewerAccess: "edit" });
    const context = await signedOutContext(browser, publicUrl), page = await context.newPage();
    await page.setViewport({ width: 1440, height: 960 });
    await signInAs(page, publicUrl, "collaborator");
    const comments = '#reader-tools [aria-label="Comments"]';
    await openPage(page, `${publicUrl}/s/${slug}${mount ? "?comments" : ""}`);
    if (!mount) {
      await revealReader(page);
      await page.locator(comments).click();
    }
    await page.waitForSelector(field + ":enabled");
    await page.type(field, "Which Friday?");
    const { versionId: next } = await send(owner, `/artifacts/${slug}/edit?expected_version=${versionId}`, "POST", { content: "<h1>Next Friday</h1>" });
    await page.waitForSelector(newer);
    await page.locator('.activity-tools [aria-label="Close comments"]').click();
    await page.waitForFunction(id => document.querySelector<HTMLElement>("[data-artifact-version]")?.dataset.artifactVersion === id, {}, next);
    await page.waitForNetworkIdle();
    assert.equal(await page.evaluate(() => !!document.querySelector(".activity-panel")?.checkVisibility()), false);
    await revealReader(page);
    await page.locator(comments).click();
    await page.waitForSelector(".comment-draft-recovery a");
    assert.match(await page.$eval(".comment-draft-recovery", el => el.textContent ?? ""), /Which Friday\?/);
    await context.close();
  });
}
