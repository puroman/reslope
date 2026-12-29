import assert from "node:assert/strict";
import test from "node:test";
import { openPage, signedOutContext, signInAs, startClientHarness } from "./fixture.mts";
import type { Page } from "puppeteer-core";

const reply = '.comment-composer[data-kind="reply"] textarea', create = '.comment-composer[data-kind="create"] textarea';
const covered = "This page is no longer open to you. Copy your text before you leave.", held = "You can no longer write here. Your draft is preserved.";

test("What an open page shows once it is closed to its reader", { timeout: 120_000 }, async t => {
  if (process.env.RESLOPE_MULTI_CLIENT_URL) return t.skip("Requires isolated roles");
  const { browser, publicUrl } = await startClientHarness(t, "", { seedFeed: true }), owner = await browser.newPage();
  await signInAs(owner, publicUrl, "owner");
  const send = (path: string, method: string, body?: object) => owner.evaluate(async (url, method, body) => {
    const response = await fetch(url, { method, headers: { "content-type": "application/json" }, body });
    if (!response.ok) throw new Error(`${method} ${url}: ${response.status} ${await response.text()}`);
    return response.json();
  }, publicUrl + "/api/v1" + path, method, body && JSON.stringify(body));
  const publish = async (title: string, audience: string) => {
    const { slug, versionId } = await send("/publications", "POST", { title, html: `<h1>${title}</h1>` });
    const opened = (audience: string, comments = true) => send(`/artifacts/${slug}/main-sharing`, "PUT", { action: "custom", policy: { audience, comments } });
    await opened(audience);
    return { slug: slug as string, versionId: versionId as string, opened };
  };
  /** Somebody else's browser, and every address of the API that it has read. */
  const visitor = async (account?: "team") => {
    const context = await signedOutContext(browser, publicUrl), page = await context.newPage(), read = new Set<string>();
    page.setDefaultTimeout(25_000);
    await page.setViewport({ width: 1280, height: 900 });
    if (account) await signInAs(page, publicUrl, account);
    page.on("response", response => { if (response.request().method() === "GET" && response.ok() && response.url().includes("/api/")) read.add(response.url()); });
    return { page, read, close: () => context.close() };
  };
  /** What the visitor still gets when their browser asks for the same again. */
  const answers = async (page: Page, read: Set<string>, slug: string) => (await Promise.all([...read].filter(url => url.includes(slug) && !url.includes("/events")).map(async url =>
    [await page.evaluate(async url => (await fetch(url, { cache: "no-store" })).status, url), url.replace(publicUrl, "")] as const)));
  const says = (page: Page, words: string) => page.waitForFunction(words => document.body.innerText.includes(words), {}, words);
  const text = (page: Page) => page.evaluate(() => document.body.innerText);

  const closing = (["private", "deleted"] as const).map(async end => {
    const { slug, opened } = await publish("Budget " + end, "login");
    const { page, read, close } = await visitor("team");
    await openPage(page, `${publicUrl}/?scope=team`);
    await page.locator(`a[href$="/s/${slug}"]`).click();
    await page.waitForSelector("iframe.fs-frame");
    await page.waitForFunction(() => document.querySelector(".reader-indicator"));
    const listed = () => page.evaluate(async (url, slug) => (await (await fetch(url)).text()).includes(slug), `${publicUrl}/api/v1/feed?scope=team&controls=cards`, slug);
    assert.ok(await listed(), end);
    if (end === "private") await opened("private"); else await send(`/artifacts/${slug}`, "DELETE");
    await page.waitForFunction(() => !document.querySelector("iframe"));
    assert.match(await text(page), end === "private" ? /Access denied/ : /Page not found|Artifact unavailable/);
    const got = await answers(page, read, slug);
    assert.ok(got.length > 2);
    assert.deepEqual(got.filter(([status]) => ![401, 403, 404, 410].includes(status)), [], end);
    assert.ok(!await listed(), end);
    // Back in the strip of the desktop app leads to the list it was opened from.
    await page.evaluate(() => { window.dispatchEvent(new CustomEvent("reslope:reader-act", { detail: { act: "back", on: true, x: 0 } })); });
    await page.waitForFunction(() => location.search === "?scope=team" && document.querySelector("#feed-filters [aria-current]"), { timeout: 5000 });
    await close();
  });

  // Whoever is still writing keeps the text and does not see the page any more. With access both come back.
  const writing = async () => {
    const { slug, opened } = await publish("Plan", "login"), { page, close } = await visitor("team");
    await openPage(page, `${publicUrl}/s/${slug}?comments`);
    await page.waitForSelector(create + ":enabled");
    await page.type(create, "Is this right?");
    await page.click('.comment-composer[data-active] button[type="submit"]');
    await page.waitForSelector(reply + ":enabled");
    await page.type(reply, "I would");
    const field = (await page.$(reply))!, seen = () => page.$eval("iframe.fs-frame", node => node.checkVisibility({ visibilityProperty: true }));
    const state = () => field.evaluate(node => [node === document.activeElement, (node as HTMLTextAreaElement).value]);
    const sendable = () => page.$eval('.comment-composer[data-active] button[type="submit"]', node => !(node as HTMLButtonElement).disabled);
    await opened("private");
    await says(page, covered);
    await page.keyboard.type(" say no");
    assert.deepEqual([await seen(), await state()], [false, [true, "I would say no"]]);
    assert.ok(!(await text(page)).includes("Is this right?"));
    // The line keeps clear of the comments, on whichever side they are, and stays whole.
    const line = () => page.evaluate(words => {
      const box = [...document.querySelectorAll(".fs-stage [role=alert]")].find(node => node.textContent === words)!.getBoundingClientRect();
      const panel = document.querySelector(".activity-panel")!.getBoundingClientRect();
      return { free: box.right <= panel.left || box.left >= panel.right, inside: box.left >= 0 && box.right <= innerWidth };
    }, covered);
    for (const width of [900, 1120, 1280]) {
      await page.setViewport({ width, height: 900 });
      await page.waitForFunction(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(() => done(true)))));
      assert.deepEqual(await line(), { free: true, inside: true }, `${width}`);
      if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/closed-${width}.png` });
    }
    await opened("login");
    await page.waitForFunction(words => !document.body.innerText.includes(words), {}, covered);
    await says(page, "Is this right?");
    await page.keyboard.type(", n");
    assert.deepEqual([await seen(), await state()], [true, [true, "I would say no, n"]]);

    // Comments that are turned off meanwhile leave the text to be copied, and say why it cannot be sent.
    await opened("login", false);
    await says(page, held);
    await page.keyboard.type("ot now");
    assert.deepEqual([await seen(), await sendable(), await state()], [true, false, [true, "I would say no, not now"]]);
    await opened("login");
    await page.waitForFunction(words => !document.body.innerText.includes(words), {}, held);
    assert.deepEqual([await sendable(), await state()], [true, [true, "I would say no, not now"]]);
    // Without the text nothing keeps the page.
    await opened("private");
    await says(page, covered);
    await page.locator(".comment-composer[data-active] ::-p-text(Discard draft)").click();
    await page.waitForFunction(() => !document.querySelector("iframe") && document.body.innerText.includes("Access denied"));
    await close();
  };

  // A link that has ended, or asks for another passcode.
  const links = (["ended", "passcode"] as const).map(async change => {
    const { slug, versionId } = await publish("Offer " + change, "private");
    const { token, share } = await send(`/artifacts/${slug}/shares`, "POST", { policy: "passcode", passcode: "WIND38", mode: "comment", versionId });
    const { page, read, close } = await visitor();
    await page.goto(`${publicUrl}/v/${token}`);
    await page.type("input[name=passcode]", "WIND38");
    await Promise.all([page.waitForNavigation(), page.keyboard.press("Enter")]);
    await page.waitForSelector("iframe.fs-frame");
    await page.waitForFunction(() => document.querySelector(".reader-indicator"));
    await send(`/artifacts/${slug}/shares/${share.id}`, change === "ended" ? "DELETE" : "PATCH", change === "ended" ? undefined : { policy: "passcode", passcode: "WIND75" });
    await page.waitForFunction(() => !document.querySelector("iframe"));
    if (change === "ended") await says(page, "This link no longer works"); else await page.waitForSelector("input[name=passcode]");
    const got = await answers(page, read, slug);
    assert.deepEqual(got.filter(([status]) => ![401, 403, 404, 410].includes(status)), [], change);
    await close();
  });
  // Behind a link that shows the latest version a new one is no closed door.
  const replaced = async () => {
    const { slug } = await publish("Terms", "private"), { page, close } = await visitor("team");
    const { token } = await send(`/artifacts/${slug}/shares`, "POST", { policy: "public", mode: "comment" });
    await page.goto(`${publicUrl}/v/${token}?comments`);
    await page.waitForSelector(create + ":enabled");
    await page.type(create, "Is this right?");
    const { versionId: second } = await send(`/artifacts/${slug}/versions`, "POST", { mode: "paste", html: "<h1>Terms, revised</h1>" });
    await says(page, "There is a new version of this page.");
    assert.ok(!(await text(page)).includes(covered));
    await page.locator("::-p-text(Show new version)").click();
    await page.waitForFunction(version => document.querySelector("[data-artifact-version]")?.getAttribute("data-artifact-version") === version, {}, second);
    await page.waitForFunction(selector => (document.querySelector(selector) as HTMLTextAreaElement | null)?.value === "Is this right?", {}, create);
    await close();
  };
  await Promise.all([...closing, writing(), ...links, replaced()]);
});
