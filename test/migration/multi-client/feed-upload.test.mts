import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import test from "node:test";
import { zipSync, strToU8 } from "fflate";
import { assertPreviewFrame, mountPath, openPage, openReaderMore, settleWelcome, startClientHarness } from "./fixture.mts";
import type { Page } from "puppeteer-core";
import type { ElementHandle } from "puppeteer-core";

const mounts = process.env.RESLOPE_MULTI_CLIENT_URL ? [mountPath(process.env.RESLOPE_MULTI_CLIENT_URL)] : ["", "/migration"];
const confirmation = '::-p-aria([name="Confirm upload"][role="dialog"])';
const uploadButton = (name: string) => confirmation + ` ::-p-aria([name="${name}"][role="button"])`;
const choices = ["A file (HTML, PDF, Office, zip)", "A folder", "An archive (ZIP, RAR, 7z, TAR, TAR.GZ, TGZ)", "Paste HTML", "Update an existing artifact →", "Publish this page"];

async function choose(page: Page, selector: string, label: string) {
  const button = await page.waitForFunction((selector: any, label: any) => [...document.querySelectorAll(selector)]
    .find(element => element.checkVisibility() && element.textContent.trim() === label), {}, selector, label);
  await (button.asElement() as ElementHandle<Element>).click();
  await button.dispose();
}

async function verifyPublishedPreview(page: Page, publicUrl: string, heading: string) {
  const reader = await page.waitForSelector("[data-artifact-version]");
  const slug = new URL(page.url()).pathname.split("/").at(-1)!;
  const versionId = await reader!.evaluate((element: any) => element.dataset.artifactVersion);
  await assertPreviewFrame(page, { publicUrl, slug, versionId, heading });
  return `${slug} at ${versionId}`;
}

for (const mount of mounts) {
  test("Feed upload, header and bookmarklet at " + (mount || "/"), { timeout: 120_000 }, async t => {
    const { browser, publicUrl, directory } = await startClientHarness(t, mount);
    const page = await browser.newPage();
    page.setDefaultTimeout(10000);
    await page.setViewport({ width: 1440, height: 900 });
    await openPage(page, publicUrl + "/publish-from-page");
    assert.equal(await page.$eval(".pfp h1", node => node.textContent), "Waiting for page content…");
    assert.equal(await page.$eval(".pfp a", a => a.href.replace(/\/$/, "")), publicUrl);
    await openPage(page, publicUrl + "/api/auth/login?" + new URLSearchParams({ return_to: mount + "/" }));
    await Promise.all([page.waitForNavigation({ waitUntil: "domcontentloaded" }), page.click('button[name=account][value=owner]')]);
    await settleWelcome(page);
    await page.waitForSelector(".account-trigger button");
    await page.click(".account-trigger button");
    await page.waitForSelector(".auth-menu");
    assert.equal(await page.$(".auth-menu button[aria-haspopup=menu]"), null);
    await page.keyboard.press("Escape");
    await page.click(".notification-bell");
    const notifications = '::-p-aria([name="Notifications"][role="dialog"])';
    await page.waitForSelector(notifications, { visible: true });
    await page.keyboard.press("Escape");
    await page.waitForSelector(notifications, { hidden: true });
    await openPage(page, publicUrl + "/");

    const menu = async () => { await page.waitForSelector(".home-upload-more"); await page.click(".home-upload-more"); };
    const item = (label: string) => choose(page, '[role=menuitem]', label);
    await menu();
    assert.deepEqual(await page.$$eval('[role=menuitem]', items => items.filter(item => item.checkVisibility()).map(item => item.textContent.trim())), choices);
    const bookmarklet = await page.$eval('a[draggable][role=menuitem]', link => link.getAttribute("href"));
    assert.ok(bookmarklet!.startsWith("javascript:") && bookmarklet!.includes(publicUrl));
    await item(choices[4]);
    await page.waitForSelector(".lib-notice");
    assert.equal(new URL(page.url()).searchParams.get("intent"), "update");
    await menu();
    await item(choices[3]);
    const name = "Feed publication " + randomUUID().slice(0, 8);
    await page.type("#paste-title", name);
    await page.type("#paste-html", "<h1>Inline test</h1>");
    let writes = 0;
    page.on("request", req => { if (req.method() === "POST" && req.url() === publicUrl + "/api/sites") writes++; });
    await choose(page, ".paste-panel button", "Publish and get a link");
    await page.waitForSelector(confirmation, { visible: true });
    await page.locator(uploadButton("Cancel")).click();
    await page.waitForSelector(confirmation, { hidden: true });
    assert.equal(writes, 0);
    await choose(page, ".paste-panel button", "Cancel");
    await page.waitForSelector(".paste-panel", { hidden: true });

    const file = join(directory, "report.html");
    const html = "<!doctype html><title>" + name + "</title><h1>Local fixture</h1>";
    await writeFile(file, html);
    async function pickFile() {
      const chooser = page.waitForFileChooser();
      await page.click(".home-upload-trigger");
      await (await chooser).accept([file]);
      await page.waitForSelector(confirmation, { visible: true });
    }
    await pickFile();
    await page.locator(uploadButton("Cancel")).click();
    await page.waitForSelector(confirmation, { hidden: true });
    assert.equal(writes, 0);
    await pickFile();
    await page.locator(confirmation + ' ::-p-aria([name="Set as official version after uploading"][role="checkbox"])').click();
    await page.locator(uploadButton("Upload and set as official")).click();
    await page.waitForFunction(() => location.pathname.includes("/s/"));
    assert.equal(writes, 1);
    const fileSlug = new URL(page.url()).pathname.split("/").at(-1)!;
    const history = await page.evaluate(async url => (await fetch(url)).json(), publicUrl + "/api/sites/" + fileSlug + "/versions");
    assert.ok(history.currentVersionId && history.versions.find((v: any) => v.id === history.currentVersionId)?.official);
    t.diagnostic("File " + fileSlug + " at " + history.currentVersionId + " is official.");
    await assertPreviewFrame(page, { publicUrl, slug: fileSlug, versionId: history.currentVersionId, heading: "Local fixture" });

    await openPage(page, publicUrl + "/");
    await menu();
    const archive = join(directory, "example.zip");
    await writeFile(archive, zipSync({ "index.html": strToU8(html) }));
    const archiveChooser = page.waitForFileChooser();
    await item(choices[2]);
    await (await archiveChooser).accept([archive]);
    await page.locator(uploadButton("Upload")).click();
    await page.waitForSelector("div.package-upload-hint a[href$='tab=uploads']");

    const viewPackage = '.package-upload-hint a[href*="/s/"]';
    await page.locator(viewPackage).click();
    await openReaderMore(page);
    const packageRevision = await page.$eval("[data-artifact-version]", el => (el as HTMLElement).dataset.artifactVersion);
    const directoryItem = '.reader-card [data-package-directory]';
    await page.locator(directoryItem).click();
    const packageFrame = await (await page.waitForSelector(".fs-frame"))!.contentFrame();
    await packageFrame!.waitForSelector('a[href="index.html"]');
    assert.equal(new URL(packageFrame!.url()).searchParams.get("__artifact_version"), packageRevision);
    await openReaderMore(page);
    assert.equal(await page.$(directoryItem), null);
    await page.keyboard.press("Escape");
    await packageFrame!.locator('a[href="index.html"]').click();
    await packageFrame!.waitForFunction(() => document.querySelector("h1")?.textContent === "Local fixture");
    await openReaderMore(page);
    await page.waitForSelector(directoryItem, { visible: true });

    await openPage(page, publicUrl + "/");
    await menu();
    const folder = join(directory, "folder");
    await mkdir(folder);
    await writeFile(join(folder, "index.html"), html);
    const folderChooser = page.waitForFileChooser();
    await item(choices[1]);
    await (await folderChooser).accept([folder]);
    await page.locator(uploadButton("Upload")).click();
    await page.waitForSelector("div.package-upload-hint a[href$='tab=uploads']");
    await page.locator(viewPackage).click();
    await verifyPublishedPreview(page, publicUrl, "Local fixture");


    const source = await browser.newPage();
    await source.goto(pathToFileURL(file).href);
    await source.evaluate(url => {
      const anchor = document.createElement("a");
      anchor.textContent = "Publish local test page";
      anchor.href = url!;
      document.body.append(anchor);
    }, bookmarklet);
    const alert = new Promise<never>((_, reject) => source.once("dialog", dialog => {
      void dialog.dismiss();
      reject(new Error(dialog.message()));
    }));
    const popup = browser.waitForTarget(target => target.opener() === source.target() &&
      target.url() === publicUrl + "/publish-from-page", { timeout: 10000 });
    const receiver = await Promise.race([alert, (async () => {
      await source.click("a");
      const candidate = await (await popup).page();
      await candidate!.waitForSelector('::-p-aria([name="Confirm publishing"][role="heading"])', { timeout: 10000 });
      return candidate!;
    })()]);
    assert.equal(new URL(receiver.url()).pathname, mount + "/publish-from-page");
    assert.equal(await receiver.$eval(".pfp-field input", (input: any) => input.value), name);
    assert.equal(await receiver.$eval(".pfp-source code", (code: any) => code.textContent), pathToFileURL(file).href);
    const preview = await receiver.waitForSelector('iframe[title="Preview"]');
    assert.equal(await preview!.evaluate((el: any) => el.contentDocument), null);
    const previewFrame = await preview!.contentFrame();
    await previewFrame!.waitForSelector("h1");
    assert.equal(await previewFrame!.$eval("h1", (el: any) => el.textContent), "Local fixture");
    await choose(receiver, ".pfp button", "Publish and get a link");
    await receiver.waitForFunction(() => location.pathname.includes("/s/"), { timeout: 10000 });
    t.diagnostic("Bookmarklet " + await verifyPublishedPreview(receiver, publicUrl, "Local fixture") + ".");
    await receiver.close();
    await source.close();
    await page.bringToFront();
    await page.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true });
    await openPage(page, publicUrl + "/");
    await page.waitForSelector('.home-upload-trigger[aria-label=Upload][aria-haspopup=menu]');
    await page.click(".home-upload-trigger");
    await item(choices[3]);
    await page.waitForSelector("#paste-html", { visible: true });
    await page.type("#paste-title", name + " mobile");
    await page.type("#paste-html", "<h1>Mobile paste</h1>");
    await choose(page, ".paste-panel button", "Publish and get a link");
    await page.locator(uploadButton("Upload")).click();
    await page.waitForFunction(() => location.pathname.includes("/s/"));
    t.diagnostic("Pasted HTML " + await verifyPublishedPreview(page, publicUrl, "Mobile paste") + ".");
  });
}
