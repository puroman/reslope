import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { unzipSync, strFromU8 } from "fflate";
import test from "node:test";
import { mountPath, openPage, settleWelcome, signedOutContext, startClientHarness } from "./fixture.mts";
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

for (const mount of mounts) {
  test("Feed row actions preserve the artifact and respect the viewer at " + (mount || "/"), { timeout: 120_000 }, async t => {
    const { browser, publicUrl, directory } = await startClientHarness(t, mount);
    const page = await browser.newPage();
    page.setDefaultTimeout(10_000);
    await page.setViewport({ width: 1440, height: 960 });
    const downloads = join(directory, "downloads");
    await mkdir(downloads);
    await (page.browserContext() as any).setDownloadBehavior({ policy: "allow", downloadPath: downloads });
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
    assert.deepEqual(await page.$eval(menu, labels), ["Open", "Share", "Copy link", "Pin artifact", "Download", "Edit", "Upload new version", "Artifact status", "Save a copy", "Move to folder", "Delete"]);
    assert.deepEqual(await page.$$eval(menu + " a", els => els.map(el => new URL((el as HTMLAnchorElement).href).pathname)), [mount + "/s/" + slug, mount + "/s/" + slug + "/edit"]);
    await page.keyboard.press("Escape");
    await page.waitForSelector(trigger + "[aria-expanded=false]:focus");
    await page.keyboard.press("ArrowDown");
    await named(page, await expandedMenu(page, trigger), "Open", "menuitem").click();
    await page.waitForSelector("[data-artifact-version]");
    assert.equal(await page.$eval("[data-artifact-version]", el => (el as HTMLElement).dataset.artifactVersion), versionId);
    await page.locator('button[aria-label="Show artifact actions"]').click();
    await page.locator('.reader-header a[data-viewer-return]').click();
    await page.waitForSelector(trigger);
    assert.equal(new URL(page.url()).pathname.replace(/\/$/, ""), mount);
    assert.equal(new URL(page.url()).search, "?" + query);
    await action("Share");
    await page.waitForSelector(dialog + " .unified-audience");
    await page.keyboard.press("Escape");
    await closed(page);
    await page.bringToFront();
    await page.browserContext().overridePermissions(new URL(publicUrl).origin, ["clipboard-read", "clipboard-write", "clipboard-sanitized-write"]);
    await action("Copy link");
    await page.waitForFunction(async url => await navigator.clipboard.readText() === url, {}, publicUrl + "/s/" + slug);
    await action("Download");
    const download = page.waitForResponse(r => new URL(r.url()).pathname === mount + "/api/sites/" + slug + "/download");
    await page.locator("dialog[open] button[type=submit]").click();
    assert.equal((await download).status(), 200);
    let archive;
    for (let attempt = 0; attempt < 100 && !archive; attempt++) {
      archive = (await readdir(downloads)).find(file => file.endsWith(".zip"));
      if (!archive) await delay(50);
    }
    assert.ok(archive, "Chrome saved the archive in its temporary directory");
    const files = unzipSync(await readFile(join(downloads, archive)));
    assert.ok(Object.values(files).some(bytes => strFromU8(bytes).includes("First revision")));
    await named(page, "dialog[open]", "Close", "button").click();
    await page.waitForSelector("dialog[open]", { hidden: true });
    await action("Edit");
    await page.waitForFunction(path => location.pathname === path, {}, mount + "/s/" + slug + "/edit");
    await page.waitForSelector("main#main.editor-page");
    await openPage(page, feed);
    await action("Upload new version");
    await named(page, dialog, "Upload new version", "heading").wait();
    const file = join(directory, "index.html");
    await writeFile(file, "<h1>Updated from the feed</h1>");
    const [picker] = await Promise.all([
      page.waitForFileChooser(),
      named(page, dialog, "Choose file / ZIP / RAR / 7z / TAR / TAR.GZ / TGZ", "button").click(),
    ]);
    await picker.accept([file]);
    await named(page, dialog, "Publish new version", "button").click();
    await named(page, dialog, "New version published", "heading").wait();
    const next = new URL(await page.$eval(dialog + ' ::-p-aria([name="View new version"][role="link"])', a => (a as HTMLAnchorElement).href));
    assert.equal(next.pathname, mount + "/s/" + slug);
    assert.ok(next.searchParams.get("version"));
    assert.notEqual(next.searchParams.get("version"), versionId);
    await named(page, dialog, "Done", "button").click();
    await closed(page);
    await action("Save a copy");
    await page.waitForSelector("[data-artifact-version]");
    assert.notEqual(new URL(page.url()).pathname, mount + "/s/" + slug);
    await openPage(page, feed + "&intent=update");
    await page.waitForSelector("#feed-results[data-ready]");
    await page.locator(row + ' button[aria-label="Upload a new version of ' + title + '"]').click();
    await named(page, dialog, "Upload new version", "heading").wait();
    await named(page, dialog, "Cancel", "button").click();
    await closed(page);
    await named(page, "main", "Cancel", "button").click();
    await page.waitForFunction(() => !new URL(location.href).searchParams.has("intent"));
    const folder = await page.evaluate(async (url, name) => {
      const r = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ name }) });
      if (!r.ok) throw new Error("Test folder " + r.status);
      return (await r.json()).folder.id;
    }, publicUrl + "/api/me/folders", title);
    await openPage(page, feed);
    const folders = (await openActions()) + ' [role=menuitem][aria-haspopup=menu]';
    assert.equal(await page.$eval(folders, item => item.textContent.trim()), "Move to folder");
    await page.hover(folders);
    const folderMenu = await expandedMenu(page, folders);
    const [preview] = await Promise.all([
      page.waitForResponse(r => r.request().method() === "POST" && new URL(r.url()).pathname === mount + "/api/me/sharing/move"),
      named(page, folderMenu, title, "menuitemradio").click(),
    ]);
    assert.equal(preview.status(), 200);
    const changes = await preview.json();
    if (changes.items.length) await named(page, dialog, "Move and update", "button").click();
    await page.waitForFunction(async (url, slug, folder) => (await (await fetch(url)).json()).assign[slug] === folder,
      {}, publicUrl + "/api/me/folders", slug, folder);
    await openPage(page, feed);
    await page.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true });
    await named(page, await openActions(page, true), "Pin artifact", "menuitem").click();
    const pin = row + ' button[aria-label="Unpin artifact"][aria-pressed=true]';
    await page.waitForSelector(pin, { visible: true });
    await named(page, await openActions(page, true), "Unpin artifact", "menuitem").click();
    await page.waitForSelector(pin, { hidden: true });
    await page.tap(link + " [data-preview-state]");
    await page.waitForSelector('[data-artifact-version="' + next.searchParams.get("version") + '"]');
    assert.equal(new URL(page.url()).pathname, mount + "/s/" + slug);
    await page.goBack();
    await page.waitForSelector(trigger);
    await page.setViewport({ width: 1440, height: 960 });
    const other = await signedOutContext(browser, publicUrl);
    const member = await other.newPage();
    await member.setViewport({ width: 1440, height: 960 });
    await signIn(member, publicUrl, mount, "team");
    await openPage(member, publicUrl + "/?" + new URLSearchParams({ scope: "public", q: title }));
    const visible = await member.$eval(await openActions(member), labels);
    for (const item of ["Open", "Copy link", "Save a copy"]) assert.ok(visible.includes(item));
    for (const item of ["Share", "Edit", "Upload new version", "Delete"]) assert.ok(!visible.includes(item));
    await other.close();
    await page.bringToFront();
    await action("Delete");
    await named(page, alert, "Cancel", "button").click();
    await closed(page);
    assert.ok(await page.$(row));
    await action("Delete");
    await named(page, alert, "Delete site", "button").click();
    await page.waitForFunction(row => !document.querySelector(row), {}, row);
    t.diagnostic("Original " + slug + " at " + versionId + "; updated " + next.searchParams.get("version") + ".");
    await page.close();
    t.diagnostic("Verified desktop actions, keyboard menu access, the update picker, mobile pin/unpin and the public viewer menu.");
  });
}
