/* The reader's controls in the app's top panel: what the page tells the app, and what it does when the app asks. */
import assert from "node:assert/strict";
import test from "node:test";
import type { Page } from "puppeteer-core";
import { startDesktop } from "./desktop-app.mts";

const idle = { comments: { open: 0, unread: 0 }, share: true, word: null, open: null };
/* The artifact tries to speak as the app does, and tells of a press as every artifact may. */
const html = `<!doctype html><title>Q</title><h1>Net revenue grew</h1><script>addEventListener("message", ({ data }) => { if (data === "try") {
  const detail = { act: "more", on: true, x: 0 };
  window.reslopeReader = { word: "retired" };
  dispatchEvent(new CustomEvent("reslope:reader-act", { detail }));
  for (const type of ["reslope:reader-act", "reslope:reader"]) parent.postMessage({ type, detail, ...detail }, "*");
  try { parent.reslopeReader = { word: "retired" }; } catch {}
  try { parent.dispatchEvent(new CustomEvent("reslope:reader-act", { detail })); } catch {}
  parent.postMessage("tried", "*");
} });</script>`;

test("The app's panel has the reader's controls", async t => {
  const { browser, gateway, publish, signIn } = await startDesktop(t, "");
  const slug = await publish(html, "Quarter in review"), address = gateway.publicUrl + "/s/" + slug;
  const page = await browser.newPage();
  page.setDefaultTimeout(15_000);
  const failures: string[] = [];
  page.on("pageerror", error => { failures.push(String(error)); });
  await page.setViewport({ width: 1100, height: 700 });
  await signIn(page);

  const state = () => page.evaluate(() => (window as any).reslopeReader);
  const says = (wanted: object) => page.waitForFunction(wanted => JSON.stringify((window as any).reslopeReader) === wanted, {}, JSON.stringify(wanted))
    .catch(async () => { assert.deepEqual(await state(), wanted); });
  const act = (act: string, on = true, x = 120) => page.evaluate(detail => { window.dispatchEvent(new CustomEvent("reslope:reader-act", { detail })); }, { act, on, x });
  const menu = ".reader-panel-menu [role=menu]";
  const box = (selector: string) => page.$eval(selector, element => { const { left, top, right, bottom, width } = element.getBoundingClientRect(); return { left, top, right, bottom, width }; });
  const settled = (tab: Page) => tab.evaluate(async () => { await Promise.allSettled(document.getAnimations().map(({ finished }) => finished)); });
  const choose = (name: string) => page.locator(`${menu} ::-p-aria([name="${name}"][role="menuitem"])`).click();

  await t.test("Without the panel the group floats", async () => {
    await page.goto(address);
    await page.waitForSelector(".reader-indicator[data-placed]", { visible: true });
    assert.equal(await state(), undefined);
  });

  await page.evaluateOnNewDocument(() => { (window as any).reslopePanel = true; });
  await page.goto(address);

  await t.test("The page tells how the reader stands and draws no group of its own", async () => {
    await says(idle);
    assert.equal(await page.$(".reader-group, .reader-back"), null);
    assert.equal(await page.$eval("[data-viewer-return]", element => element.checkVisibility()), false);
  });

  await t.test("The menu comes out of the panel at full width and only grows downwards", async () => {
    const seen = await page.evaluate(async selector => {
      const boxes: { left: number; top: number; width: number; height: number }[] = [];
      window.dispatchEvent(new CustomEvent("reslope:reader-act", { detail: { act: "more", on: true, x: 120 } }));
      for (const until = performance.now() + 600; performance.now() < until;) {
        await new Promise(requestAnimationFrame);
        const popup = document.querySelector(selector);
        if (popup) { const { left, top, width, height } = popup.getBoundingClientRect(); boxes.push({ left, top, width, height }); }
      }
      return boxes;
    }, menu);
    assert.ok(seen.length > 5);
    for (const { left, top, width } of seen) assert.deepEqual({ left, top, width }, { left: 120, top: 0, width: 274 });
    assert.ok(seen[0].height < 5, "begins at " + seen[0].height);
    assert.ok(seen.at(-1)!.height > 150);
    assert.ok(seen.every(({ height }, index) => !index || height >= seen[index - 1].height), "never goes back");
    await says({ ...idle, open: "more" });
    assert.ok(await page.evaluate(selector => document.activeElement?.closest(selector) !== null, menu), "the keyboard is in the menu");
    await act("more");
    await says({ ...idle, open: "more" });
    await act("more", false);
    await says(idle);
    await page.waitForSelector(menu, { hidden: true });
    await act("more");
    await page.waitForSelector(menu);
    await page.keyboard.press("Escape");
    await says(idle);
  });

  await t.test("In the smallest window the menu stays inside and scrolls", async () => {
    await page.setViewport({ width: 480, height: 360 });
    await act("more", true, 430);
    await page.waitForSelector(menu);
    await settled(page);
    const { left, top, right, bottom } = await box(menu);
    assert.ok(left >= 0 && top === 0 && right <= 480 && bottom <= 360, JSON.stringify({ left, top, right, bottom }));
    assert.ok(await page.$eval(menu + " > div", element => element.scrollHeight > element.clientHeight));
    await act("more", false);
    await says(idle);
    await page.setViewport({ width: 1100, height: 700 });
  });

  await t.test("What the menu opened still counts as open, and the panel can close it", async () => {
    await act("more");
    await choose("Versions");
    await page.waitForSelector(".version-list");
    await page.waitForSelector(menu, { hidden: true });
    await settled(page);
    await says({ ...idle, open: "more" });
    const { left, top } = await box(".ds-popover");
    assert.deepEqual({ left: Math.round(left), top }, { left: 120, top: 0 });
    await act("more", false);
    await says(idle);
    await page.waitForSelector(".version-list", { hidden: true });
  });

  await t.test("Comments and Share open and close, and one makes way for the other", async () => {
    await act("comments");
    await says({ ...idle, open: "comments" });
    await page.waitForSelector(".activity-panel", { visible: true });
    await act("comments");
    await act("share");
    await says({ ...idle, open: "share" });
    await page.waitForSelector(".unified-share", { visible: true });
    await act("comments");
    await says({ ...idle, open: "comments" });
    await page.waitForSelector(".unified-share", { hidden: true });
    await act("more");
    await says({ ...idle, open: "more" });
    await act("comments");
    await says({ ...idle, open: "comments" });
    await page.locator(".activity-panel textarea").fill("Is this final?");
    await page.keyboard.down("Control"); await page.keyboard.press("Enter"); await page.keyboard.up("Control");
    await says({ ...idle, comments: { open: 1, unread: 0 }, open: "comments" });
    // While it is being sent, the comments stay.
    await page.waitForSelector(".activity-panel textarea[placeholder^=Reply]");
    await act("comments", false);
    await says({ ...idle, comments: { open: 1, unread: 0 } });
  });

  const one = { ...idle, comments: { open: 1, unread: 0 } };
  await t.test("The like is an entry of the menu", async () => {
    await act("more");
    await choose("Like");
    await says(one);
    await act("more");
    await page.waitForFunction(selector => document.querySelector(selector)?.textContent?.startsWith("Take the like back1 like"), {}, menu);
    await settled(page);
    await act("more", false);
    await says(one);
  });

  await t.test("The artifact can neither say a state nor ask for anything, but a press on it closes the menu", async () => {
    await page.waitForSelector(menu, { hidden: true });
    await page.evaluate(() => new Promise<void>(done => {
      window.addEventListener("message", ({ data }) => { if (data === "tried") done(); });
      document.querySelector("iframe")!.contentWindow!.postMessage("try", "*");
    }));
    await page.evaluate(() => new Promise(requestAnimationFrame));
    assert.deepEqual(await state(), one);
    assert.equal(await page.$(menu), null);
    await act("more");
    await page.waitForSelector(menu);
    await page.mouse.click(800, 500);
    await says(one);
  });

  await t.test("An older version has its word, and the way to the newest is the first entry", async () => {
    const versions = await page.evaluate(async slug => {
      const { versions: [{ id }] } = await (await fetch(`/api/v1/artifacts/${slug}/versions`)).json();
      const answer = await fetch("/api/v1/publications", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ slug, expected_version: id, html: "<h1>New</h1>" }) });
      return { id, answer: await answer.text() };
    }, slug);
    await page.goto(`${address}?version=${versions.id}`);
    await page.waitForFunction(() => (window as any).reslopeReader?.word === "older").catch(async () => { assert.fail(JSON.stringify([await state(), versions])); });
    await act("more");
    await page.waitForFunction(selector => document.querySelector(selector)?.textContent === "Open version 2", {}, menu + " [role=menuitem]");
    await choose("Open version 2");
    await page.waitForFunction(() => (window as any).reslopeReader?.word === null && (window as any).reslopeReader.open === null);
  });

  await t.test("Back leads out of the reader, and then there is no state", async () => {
    await act("back");
    await page.waitForSelector(`main a[href^="/s/${slug}"]`, { visible: true });
    assert.equal(await state() ?? null, null, "a page that was just loaded has said nothing yet");
    await page.locator(`main a[href^="/s/${slug}"]`).click();
    await says(one);
    await page.goBack();
    await page.waitForSelector(`main a[href^="/s/${slug}"]`, { visible: true });
    assert.equal(await state(), null);
  });
  assert.deepEqual(failures, []);
});
