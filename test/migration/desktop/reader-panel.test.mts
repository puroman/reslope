/* The reader's controls in the app's top panel: what the page tells the app, and what it does when the app asks. */
import assert from "node:assert/strict";
import test from "node:test";
import type { Page } from "puppeteer-core";
import { startDesktop } from "./desktop-app.mts";

const idle = { title: "Quarter in review", comments: { open: 0, unread: 0, ready: true }, share: true, more: true, word: null, open: null };
const one = { ...idle, comments: { open: 1, unread: 0, ready: true } };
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
  // The opening and closing timings below require motion, even on a host that reduces it.
  const motion = (value: "reduce" | "no-preference") => page.emulateMediaFeatures([{ name: "prefers-reduced-motion", value }]);
  await motion("no-preference");
  page.setDefaultTimeout(15_000);
  const failures: string[] = [];
  page.on("pageerror", error => { failures.push(String(error)); });
  await page.setViewport({ width: 1100, height: 700 });
  await signIn(page);

  const state = () => page.evaluate(() => (window as any).reslopeReader);
  const says = (wanted: object) => page.waitForFunction(wanted => { const now = (window as any).reslopeReader; return JSON.stringify(now && { ...now, tab: undefined, home: undefined }) === wanted; }, {}, JSON.stringify(wanted))
    .catch(async () => { assert.deepEqual(await state(), wanted); });
  const frame = () => page.evaluate(() => new Promise(requestAnimationFrame));
  const act = (act: string, on = true, x = 120) => page.evaluate(detail => { window.dispatchEvent(new CustomEvent("reslope:reader-act", { detail })); }, { act, on, x });
  const menu = ".reader-panel-menu [role=menu]";
  const box = (selector: string) => page.$eval(selector, element => { const { left, top, right, bottom, width } = element.getBoundingClientRect(); return { left, top, right, bottom, width }; });
  const settled = (tab: Page) => tab.evaluate(async () => { await Promise.allSettled(document.getAnimations().map(({ finished }) => finished)); });
  // A menu that still grows cuts its entries off: the click would scroll to one, and the growth takes that back before the press.
  const choose = async (name: string) => {
    await page.waitForSelector(menu + ":not([data-starting-style])");
    await settled(page);
    await page.locator(`${menu} ::-p-aria([name="${name}"][role="menuitem"])`).click();
  };

  await page.evaluateOnNewDocument(() => {
    const said: string[] = (window as any).said = [];
    addEventListener("reslope:reader", () => { said.push(JSON.stringify((window as any).reslopeReader)); });
  });
  await page.goto(address);

  await t.test("The page tells how the reader stands and draws no group of its own", async () => {
    await says(idle);
    assert.deepEqual(await state(), { ...idle, tab: null, home: 0 });
    assert.equal(await page.$(".reader-group, .reader-back"), null);
    assert.equal(await page.$eval("[data-viewer-return]", element => element.checkVisibility()), false);
  });

  await t.test("The place for comments is there from the first state, and is ready once a press opens them", async () => {
    const said: { comments: object | null }[] = await page.evaluate(() => (window as any).said.map((state: string) => JSON.parse(state)));
    assert.deepEqual(said[0].comments, { open: null, unread: 0, ready: false });
    assert.ok(said.every(({ comments }) => comments), "never without comments on the way");
    assert.deepEqual(said.at(-1)!.comments, idle.comments);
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

  // A new line here is a new part of every artifact's menu. Ask the five questions in CONTRIBUTING.md before changing a list.
  await t.test("The menu has exactly the lines that the artifact's capabilities allow", async () => {
    const lines = async (address: string) => {
      await page.goto(address);
      await says(idle);
      await act("more");
      await page.waitForSelector(menu + ":not([data-starting-style])");
      const names = await page.$$eval(menu + " [role=menuitem]", items => items.map(item => item.textContent!.replace(/^Create .* shortcut$/, "Create shortcut")));
      await page.keyboard.press("Escape");
      await says(idle);
      return names;
    };
    const app = await publish(html, "Quarter in review", { db: {}, user: {}, alerts: true });
    assert.deepEqual(await lines(gateway.publicUrl + "/s/" + app), ["Like", "Versions", "Pin", "My data", "Create shortcut", "Download", "Save as template", "Rename", "Delete"]);
    assert.deepEqual(await lines(address), ["Like", "Versions", "Pin", "Create shortcut", "Download", "Save as template", "Rename", "Delete"]);
  });

  await t.test("The panel hears where the menu stands, and nothing once it is closed", async () => {
    const tab = async () => (await state()).tab;
    await act("more", true, 300);
    await says({ ...idle, open: "more" });
    // The page says so before the menu begins to grow, and one that closes without a height has no last part.
    await page.waitForSelector(menu + ":not([data-starting-style])");
    await settled(page);
    const { left, width } = await box(menu);
    assert.deepEqual(await tab(), { left, width });
    assert.equal(left, 300);
    await page.setViewport({ width: 500, height: 700 });
    await page.waitForFunction(() => (window as any).reslopeReader.tab.left === innerWidth - 274);
    assert.equal((await box(menu)).left, 226);
    await page.setViewport({ width: 1100, height: 700 });
    await page.waitForFunction(() => (window as any).reslopeReader.tab.left === 300);
    const closing = page.evaluate(selector => new Promise<number[]>(done => {
      let gone = 0;
      const look = () => {
        gone ||= (window as any).reslopeReader.tab?.gone ?? 0;
        if (document.querySelector(selector)) requestAnimationFrame(look); else done([gone, Date.now()]);
      };
      look();
    }), menu);
    await act("more", false);
    await says(idle);
    // It says beforehand when the last of the menu goes.
    const [said, gone] = await closing;
    assert.ok(Math.abs(gone - said) < 60, `It says ${said}, and the menu goes at ${gone}`);
    await page.waitForFunction(() => (window as any).reslopeReader.tab === null);
  });

  await t.test("With reduced motion the menu closes without announcing a transition", async () => {
    await motion("reduce");
    try {
      await act("more");
      await says({ ...idle, open: "more" });
      await page.waitForSelector(menu + ":not([data-starting-style])");
      const { left, width, top, bottom } = await box(menu);
      assert.ok(bottom - top > 150);
      assert.deepEqual((await state()).tab, { left, width });
      assert.equal(await page.$eval(menu, el => getComputedStyle(el).transitionProperty), "none");
      const first: number = await page.evaluate(() => (window as any).said.length);
      await act("more", false);
      await says(idle);
      await page.waitForSelector(menu, { hidden: true });
      await page.waitForFunction(() => (window as any).reslopeReader.tab === null);
      const closing: string[] = await page.evaluate(from => (window as any).said.slice(from), first);
      assert.ok(closing.length > 0);
      assert.ok(closing.every(event => JSON.parse(event).tab?.gone === undefined), "no closing time without a transition");
    } finally {
      await motion("no-preference");
    }
  });

  await t.test("The keyboard goes back to the panel after Escape, but not after a press beside the menu", async () => {
    const { home } = await state();
    const gone = () => page.evaluate(() => document.activeElement === document.body);
    await act("more");
    await page.waitForSelector(menu);
    await page.keyboard.press("Escape");
    await page.waitForFunction(home => (window as any).reslopeReader.home === home + 1, {}, home);
    assert.ok(await gone());
    for (const close of [() => page.mouse.click(800, 500), () => act("more", false)]) {
      await act("more");
      await page.waitForSelector(menu);
      await close();
      await page.waitForSelector(menu, { hidden: true });
      await frame(); await frame();
      assert.equal((await state()).home, home + 1);
    }
    await act("more");
    await choose("Rename");
    await page.waitForSelector(".ds-dialog input");
    await settled(page);
    assert.equal((await state()).home, home + 1, "the dialog has the keyboard");
    await page.keyboard.press("Escape");
    await page.waitForFunction(home => (window as any).reslopeReader.home === home + 2, {}, home);
    await says(idle);
  });

  await t.test("What is typed into a dialog stays, whatever the panel asks for", async () => {
    await act("more");
    await choose("Rename");
    await page.locator(".ds-dialog input").fill("Half a name");
    await says({ ...idle, open: "dialog" });
    for (const name of ["comments", "share", "more"]) for (const on of [true, false]) await act(name, on);
    await frame(); await frame();
    await says({ ...idle, open: "dialog" });
    assert.equal(await page.$eval(".ds-dialog input", input => (input as HTMLInputElement).value), "Half a name");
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
    assert.deepEqual({ left: Math.round(left), top: Math.round(top) }, { left: 120, top: 8 });
    assert.equal((await state()).tab, null);
    assert.equal(await page.$eval(".ds-popover", element => new Set(getComputedStyle(element).borderRadius.split(" ")).size), 1, "every corner is round");
    await act("more", false);
    await says(idle);
    await page.waitForSelector(".version-list", { hidden: true });
  });

  await t.test("A press on an entry counts while the menu still grows", async () => {
    const { x, y } = await page.evaluate(async selector => {
      window.dispatchEvent(new CustomEvent("reslope:reader-act", { detail: { act: "more", on: true, x: 120 } }));
      let entry: Element | undefined;
      while (!(entry = [...document.querySelectorAll(selector)].find(({ textContent }) => textContent === "Versions"))) await new Promise(requestAnimationFrame);
      const { left, top, width, height } = entry.getBoundingClientRect();
      return { x: left + width / 2, y: top + height / 2 };
    }, menu + " [role=menuitem]");
    await page.mouse.click(x, y);
    await page.waitForSelector(".version-list", { visible: true });
    await settled(page);
    assert.ok(await page.$(".version-list"));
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
    await says({ ...one, open: "comments" });
    // While it is being sent, the comments stay.
    await page.waitForSelector(".activity-panel textarea[placeholder^=Reply]");
    await act("comments", false);
    await says(one);
    // The comments give the keyboard back while Share is already open. It stays in Share.
    await act("share");
    await page.waitForFunction(() => document.activeElement?.closest(".unified-share"));
    const { home } = await state();
    await settled(page); await frame(); await frame();
    assert.equal((await state()).home, home);
    assert.ok(await page.evaluate(() => Boolean(document.activeElement?.closest(".unified-share"))), "the keyboard is in Share");
    await act("share", false);
    await says(one);
  });

  await t.test("Share does not close while it saves", async () => {
    await act("share");
    await says({ ...one, open: "share" });
    await page.evaluate(() => {
      const send = window.fetch;
      window.fetch = async (...sent) => { if (sent[1]?.method === "PUT" && String(sent[0]).endsWith("/main-sharing")) await new Promise<void>(go => { (window as any).letGo = go; }); return send(...sent); };
    });
    await page.locator(".unified-share [data-ask=audience]").click();
    await page.locator("[role=menuitemradio][aria-checked=false]").click();
    await page.waitForFunction(() => document.querySelector(".unified-share .ds-dialog-foot button")?.textContent === "Cancel");
    await page.locator(".unified-share .ds-dialog-foot button:last-child").click();
    await page.waitForFunction(() => (window as any).letGo);
    await act("share", false); await act("more"); await act("comments");
    await frame(); await frame();
    await says({ ...one, open: "share" });
    await page.evaluate(() => { (window as any).letGo(); });
    await page.waitForFunction(() => { const close = document.querySelector<HTMLButtonElement>(".unified-share .ds-dialog-head button"); return close && !close.disabled; });
    await act("share", false);
    await says(one);
  });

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
    await frame();
    await says(one);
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
