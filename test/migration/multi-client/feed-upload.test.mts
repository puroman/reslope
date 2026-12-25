import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import test from "node:test";
import { zipSync, strToU8 } from "fflate";
import { assertPreviewFrame, mountPath, openPage, openReaderMore, readerMenu, settleWelcome, startClientHarness } from "./fixture.mts";
import type { Page } from "puppeteer-core";

const mounts = process.env.RESLOPE_MULTI_CLIENT_URL ? [mountPath(process.env.RESLOPE_MULTI_CLIENT_URL)] : ["", "/migration"];
const confirmation = '::-p-aria([name="Confirm upload"][role="dialog"])';
const uploadButton = (name: string) => confirmation + ` ::-p-aria([name="${name}"][role="button"])`;

async function verifyPublishedPreview(page: Page, publicUrl: string, heading: string) {
  const reader = await page.waitForSelector("[data-artifact-version]");
  const slug = new URL(page.url()).pathname.split("/").at(-1)!;
  const versionId = await reader!.evaluate((element: any) => element.dataset.artifactVersion);
  await assertPreviewFrame(page, { publicUrl, slug, versionId, heading });
  return `${slug} at ${versionId}`;
}

for (const mount of mounts) {
  test("Feed upload and header at " + (mount || "/"), { timeout: 120_000 }, async t => {
    const { browser, publicUrl, directory } = await startClientHarness(t, mount);
    const page = await browser.newPage();
    page.setDefaultTimeout(10000);
    await page.setViewport({ width: 1440, height: 900 });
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
    const name = "Feed publication " + randomUUID().slice(0, 8);
    let writes = 0;
    page.on("request", req => { if (req.method() === "POST" && req.url() === publicUrl + "/api/v1/artifacts") writes++; });

    const file = join(directory, "report.html");
    const html = "<!doctype html><title>" + name + "</title><h1>Local fixture</h1>";
    await writeFile(file, html);
    async function pickFile(chosen = file) {
      const chooser = page.waitForFileChooser();
      await page.locator(".home-upload-trigger").click();
      await (await chooser).accept([chosen]);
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
    const history = await page.evaluate(async url => (await fetch(url)).json(), publicUrl + "/api/v1/artifacts/" + fileSlug + "/versions");
    assert.ok(history.currentVersionId && history.versions.find((v: any) => v.id === history.currentVersionId)?.official);
    t.diagnostic("File " + fileSlug + " at " + history.currentVersionId + " is official.");
    await assertPreviewFrame(page, { publicUrl, slug: fileSlug, versionId: history.currentVersionId, heading: "Local fixture" });

    await openPage(page, publicUrl + "/");
    const archive = join(directory, "example.zip");
    await writeFile(archive, zipSync({ "index.html": strToU8(html) }));
    await pickFile(archive);
    await page.locator(uploadButton("Upload")).click();
    await page.waitForSelector("div.package-upload-hint a[href$='tab=uploads']");

    const viewPackage = '.package-upload-hint a[href*="/s/"]';
    await page.locator(viewPackage).click();
    await openReaderMore(page);
    const packageRevision = await page.$eval("[data-artifact-version]", el => (el as HTMLElement).dataset.artifactVersion);
    const directoryItem = `${readerMenu} :has(> [data-package-directory])`;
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
    const folder = join(directory, "folder");
    await mkdir(folder);
    await writeFile(join(folder, "index.html"), html);
    const input = await page.createCDPSession();
    const drag = (type: "dragEnter" | "dragOver" | "drop") => input.send("Input.dispatchDragEvent", { type, x: 700, y: 500,
      data: { items: [], files: [folder], dragOperationsMask: 1 } });
    await drag("dragEnter");
    await page.waitForSelector(".page-drop", { visible: true });
    await drag("dragOver");
    await drag("drop");
    await page.locator(uploadButton("Upload")).click();
    await page.waitForSelector("div.package-upload-hint a[href$='tab=uploads']");
    await page.locator(viewPackage).click();
    await verifyPublishedPreview(page, publicUrl, "Local fixture");

    await page.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true });
    await openPage(page, publicUrl + "/");
    const phoneFile = join(directory, "phone.html");
    await writeFile(phoneFile, "<!doctype html><title>" + name + " mobile</title><h1>Mobile upload</h1>");
    await pickFile(phoneFile);
    await page.locator(uploadButton("Upload")).click();
    await page.waitForFunction(() => location.pathname.includes("/s/"));
    t.diagnostic("Phone upload " + await verifyPublishedPreview(page, publicUrl, "Mobile upload") + ".");
  });
}
