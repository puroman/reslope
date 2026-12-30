import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdir, readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { strFromU8, unzipSync } from "fflate";
import test from "node:test";
import { mountPath, openPage, openReaderMore, revealReader, readerItem, settleWelcome, signedOutContext, startClientHarness } from "./fixture.mts";
import type { Page } from "puppeteer-core";

const dialog = ':is(dialog[open], [role=dialog]:not([data-closed]))';
const alert = '[role=alertdialog]:not([data-closed])';

const mounts = process.env.RESLOPE_MULTI_CLIENT_URL ? [mountPath(process.env.RESLOPE_MULTI_CLIENT_URL)] : ["", "/migration"];

async function signIn(page: Page, url: any, mount: string, user: any) {
  await openPage(page, url + "/api/auth/login?" + new URLSearchParams({ return_to: mount + "/" }));
  const button = 'button[name=account][value="' + user + '"]';
  await page.waitForSelector(button);
  await Promise.all([page.waitForNavigation(), page.click(button)]);
  await settleWelcome(page);
}

function named(page: Page, scope: string, label: string, role: string) {
  return page.locator(scope + ' ::-p-aria([name=' + JSON.stringify(label) + '][role="' + role + '"])');
}

// The backdrop of a menu or dialog takes clicks until it has faded out.
const closed = (page: Page) => page.waitForSelector(".ds-scrim", { hidden: true });

async function expandedMenu(page: Page, trigger: any) {
  const expanded = await page.waitForSelector(trigger + "[aria-expanded=true]");
  const id = await expanded!.evaluate((button: any) => button.getAttribute("aria-controls"));
  const menu = '[role=menu][id=' + JSON.stringify(id) + ']';
  await page.waitForSelector(menu, { visible: true });
  return menu;
}

/** Presses Download in the open dialog and gives the text of the files in the ZIP that Chrome saved. */
async function downloaded(page: Page, folder: string) {
  await mkdir(folder);
  await (page.browserContext() as any).setDownloadBehavior({ policy: "allow", downloadPath: folder });
  await page.locator("dialog[open] button[type=submit]").click();
  for (let attempt = 0; attempt < 100; attempt++) {
    const archive = (await readdir(folder)).find(file => file.endsWith(".zip"));
    if (archive) return Object.values(unzipSync(await readFile(join(folder, archive)))).map(bytes => strFromU8(bytes)).join("\n");
    await delay(50);
  }
  throw new Error("Chrome saved no archive");
}

for (const mount of mounts) {
  test("Feed row actions preserve the artifact and respect the viewer at " + (mount || "/"), { timeout: 120_000 }, async t => {
    const { browser, publicUrl, directory } = await startClientHarness(t, mount);
    const page = await browser.newPage();
    page.setDefaultTimeout(10_000);
    await page.setViewport({ width: 1440, height: 960 });
    await signIn(page, publicUrl, mount, "owner");
    const title = "Feed actions " + randomUUID().slice(0, 8);
    const artifact = await page.evaluate(async (url, title) => {
      const response = await fetch(url, { method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ title, visibility: "public", html: "<h1>First revision</h1>" }) });
      if (!response.ok) throw new Error("Fixture publication " + response.status);
      const { slug, versionId } = await response.json();
      return { slug, versionId };
    }, publicUrl + "/api/v1/publications", title);
    const { slug, versionId } = artifact;
    const query = new URLSearchParams({ scope: "owned", q: title });
    const feed = publicUrl + "/?" + query;
    const row = '[data-artifact-id="' + slug + '"]';
    const trigger = row + ' button[aria-label="Actions for ' + title + '"]';
    const link = row + ' a[aria-label="Open ' + title + '"]';
    async function openActions(tab = page, touch = false) {
      await tab.waitForSelector("#feed-results[data-ready] " + trigger);
      await closed(tab);
      if (touch) await tab.tap(trigger);
      else {
        await tab.hover(link);
        await tab.locator(trigger).click();
      }
      return expandedMenu(tab, trigger);
    }
    async function action(name: string) {
      const menu = await openActions();
      await named(page, menu, name, "menuitem").click();
    }
    await openPage(page, feed);
    const menu = await openActions();
    assert.equal(page.url(), feed, "Actions stays on the feed");
    const labels = (el: any) => Array.from(el.querySelectorAll('[role=menuitem]')).filter((item: any) => item.checkVisibility()).map((item: any) => item.textContent.trim());
    assert.deepEqual(await page.$eval(menu, labels), ["Share", "Pin", "Edit cover", "Delete"], "Move to folder waits for the first folder");
    await page.keyboard.press("Escape");
    await page.waitForSelector(trigger + "[aria-expanded=false]:focus");
    await action("Edit cover");
    await named(page, dialog, "Redraw", "button").click();
    await named(page, dialog, "New colors", "button").click();
    await named(page, dialog, "Cancel", "button").click();
    await closed(page);
    assert.equal(page.url(), feed, "Trying artwork leaves the current search in place");
    await page.locator(link).click();
    await page.waitForSelector("[data-artifact-version]");
    assert.equal(await page.$eval("[data-artifact-version]", el => (el as HTMLElement).dataset.artifactVersion), versionId);
    await openReaderMore(page);
    await page.locator(readerItem("Download")).click();
    assert.match(await downloaded(page, join(directory, "from the reader")), /First revision/);
    await named(page, "dialog[open]", "Close", "button").click();
    await page.waitForSelector("dialog[open]", { hidden: true });
    await revealReader(page);
    // Back counts no click right after it came up.
    await new Promise(resolve => setTimeout(resolve, 400));
    await page.locator('a[data-viewer-return]').click();
    await page.waitForSelector(trigger);
    assert.equal(new URL(page.url()).pathname.replace(/\/$/, ""), mount);
    assert.equal(new URL(page.url()).search, "?" + query);
    await action("Share");
    await page.waitForSelector(dialog + " .unified-audience");
    await page.keyboard.press("Escape");
    await closed(page);
    const next = await page.evaluate(async (url, versionId) => {
      const response = await fetch(url + versionId, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ content: "<h1>Second revision</h1>" }) });
      if (!response.ok) throw new Error("Fixture revision " + response.status);
      return (await response.json()).versionId;
    }, publicUrl + "/api/v1/artifacts/" + slug + "/edit?expected_version=", versionId);
    assert.notEqual(next, versionId);
    await openPage(page, feed + "&intent=update");
    await page.waitForSelector("#feed-results[data-ready]");
    assert.ok(await page.$(row), "an old link to the update picker opens the library");
    assert.equal(await page.$(".lib-notice, .lib-update-pick"), null);
    const folder = await page.evaluate(async (url, name) => {
      const r = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ name }) });
      if (!r.ok) throw new Error("Test folder " + r.status);
      return (await r.json()).folder.id;
    }, publicUrl + "/api/v1/me/folders", title);
    await openPage(page, feed);
    await openActions();
    await page.keyboard.press("Escape");
    await page.waitForSelector(trigger + "[aria-expanded=false]:focus");
    await page.keyboard.press("ArrowDown");
    const keyboardMenu = await expandedMenu(page, trigger);
    await page.waitForFunction(() => document.activeElement?.textContent === "Share");
    await page.keyboard.press("m");
    await page.keyboard.press("Enter");
    await page.waitForFunction(name => document.activeElement?.textContent === name, {}, title);
    assert.deepEqual(await page.$$eval(keyboardMenu + " [role=menuitemradio]", items => items.map(item => [item.textContent, item.ariaChecked])),
      [[title, "false"], ["No folder", "true"]], "the folders take the place of the actions");
    const [preview] = await Promise.all([
      page.waitForResponse(r => r.request().method() === "POST" && new URL(r.url()).pathname === mount + "/api/v1/me/sharing/move"),
      page.keyboard.press("Enter"),
    ]);
    assert.equal(preview.status(), 200);
    const changes = await preview.json();
    if (changes.items.length) await named(page, dialog, "Move and update", "button").click();
    await page.waitForFunction(async (url, slug, folder) => (await (await fetch(url)).json()).assign[slug] === folder,
      {}, publicUrl + "/api/v1/me/folders", slug, folder);
    await openPage(page, feed);
    await page.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true });
    const pinned = (wanted: boolean) => page.waitForFunction(async (url, slug, wanted) => (await (await fetch(url)).json()).sites.some((item: any) => item.slug === slug) === wanted,
      { polling: 200 }, publicUrl + "/api/v1/feed?scope=pinned", slug, wanted);
    await named(page, await openActions(page, true), "Pin", "menuitem").click();
    await pinned(true);
    await closed(page);
    await named(page, await openActions(page, true), "Unpin", "menuitem").click();
    await pinned(false);
    await closed(page);
    await page.tap(link + " [data-preview-state]");
    await page.waitForSelector('[data-artifact-version="' + next + '"]');
    assert.equal(new URL(page.url()).pathname, mount + "/s/" + slug);
    await page.goBack();
    await page.waitForSelector(trigger);
    await page.setViewport({ width: 1440, height: 960 });
    const other = await signedOutContext(browser, publicUrl);
    const member = await other.newPage();
    await member.setViewport({ width: 1440, height: 960 });
    await openPage(member, publicUrl + "/?" + new URLSearchParams({ scope: "public", q: title }));
    await named(member, await openActions(member), "Download", "menuitem").click();
    assert.match(await downloaded(member, join(directory, "from the card")), /Second revision/);
    await signIn(member, publicUrl, mount, "team");
    await openPage(member, publicUrl + "/?" + new URLSearchParams({ scope: "public", q: title }));
    const visible = await member.$eval(await openActions(member), labels);
    assert.deepEqual(visible, ["Pin"], "someone who only reads can pin");
    await other.close();
    await page.bringToFront();
    await action("Delete");
    await named(page, alert, "Cancel", "button").click();
    await closed(page);
    assert.ok(await page.$(row));
    await action("Delete");
    await named(page, alert, "Delete", "button").click();
    await page.waitForFunction(row => !document.querySelector(row), {}, row);
    t.diagnostic("Original " + slug + " at " + versionId + "; updated " + next + ".");
    await page.close();
    t.diagnostic("Verified desktop actions, moving with the keyboard, an old update link, mobile pin/unpin and the public viewer menu.");
  });
}
