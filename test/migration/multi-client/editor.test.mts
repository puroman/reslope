import assert from "node:assert/strict";
import test from "node:test";
import { assertPreviewFrame, mountPath, openPage, openReaderMore, startClientHarness } from "./fixture.mts";
import type { Page } from "puppeteer-core";

const title = "Quarterly product review";
const documentWith = (heading: string) => `<!doctype html><html lang="en"><head><title>${title}</title></head><body><h1>${heading}</h1><p>Quarterly product updates and discussion.</p></body></html>`;
const sourceButton = ".editor-bar .ve-secondary";
const saveButton = ".editor-bar [data-ui-action=update]";
const ready = ".ve-mode button:not([disabled])";

async function publishRevision(page: Page, url: any, body: any) {
  const result = await page.evaluate(async ({ url, body }: { url: any; body: any }) => {
    const response = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json", "Idempotency-Key": crypto.randomUUID() }, body: JSON.stringify(body) });
    return { status: response.status, data: await response.json() };
  }, { url, body });
  assert.equal(result.status, 200);
  return result.data;
}

async function editSource(page: Page, content: any) {
  await page.click(sourceButton);
  await page.waitForSelector(".editor textarea");
  await page.$eval(".editor textarea", (input: any, value: any) => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  }, content);
  await page.waitForSelector(saveButton + ":enabled");
}

async function save(page: Page) {
  const [response] = await Promise.all([
    page.waitForResponse((r: any) => r.request().method() === "POST" && new URL(r.url()).pathname.endsWith("/edit")),
    page.click(saveButton),
  ]);
  return response;
}

for (const mount of process.env.RESLOPE_MULTI_CLIENT_URL ? [mountPath(process.env.RESLOPE_MULTI_CLIENT_URL)] : ["", "/migration"]) {
  test(`Owner edits historical HTML in visual and source mode at ${mount || "/"}`, { timeout: 120_000 }, async t => {
    const { browser, publicUrl } = await startClientHarness(t, mount);
    const page = await browser.newPage();
    page.setDefaultTimeout(12_000);
    await openPage(page, publicUrl + "/api/auth/login?" + new URLSearchParams({ return_to: mount + "/" }));
    const owner = "button[name=account][value=owner]";
    await page.waitForSelector(owner);
    await Promise.all([page.waitForNavigation(), page.click(owner)]);
    const original = documentWith("Original review");
    const { slug, versionId: first } = await publishRevision(page, publicUrl + "/api/v1/publications", { title, html: original, visibility: "private" });
    const api = publicUrl + "/api/v1/artifacts/" + slug, reader = publicUrl + "/s/" + slug;
    const { versionId: second } = await publishRevision(page, api + "/edit?expected_version=" + first, { content: documentWith("Current review") });

    await openPage(page, reader);
    const editLink = `.reader-card a[href*="/s/${slug}/edit"]`;
    await openReaderMore(page);
    await page.waitForSelector(editLink);
    assert.equal(new URL(await page.$eval(editLink, a => (a as HTMLAnchorElement).href)).pathname, mount + "/s/" + slug + "/edit");
    await openPage(page, reader + "/edit");
    await page.waitForSelector(".vp-list button");
    assert.match(await page.$eval(".vp-title", el => el.textContent), /Which version/);
    assert.equal(await page.$$eval(".vp-list .ver-row", els => els.length), 1);
    await Promise.all([page.waitForNavigation(), page.click(".vp-list button")]);
    assert.equal(new URL(page.url()).searchParams.get("version"), first);
    await page.waitForSelector(ready);
    assert.doesNotMatch(await page.$eval(".visual-editor-stage iframe", el => el.sandbox.value), /allow-same-origin/);
    const frame = await (await page.$(".visual-editor-stage iframe"))!.contentFrame();
    assert.equal(await frame!.$eval("h1", el => el.textContent), "Original review");
    await page.click(".ve-mode button:last-child");
    await page.waitForSelector(".ve-mode button:last-child[aria-pressed=true]");
    await page.click(".ve-mode button:first-child");
    await page.waitForSelector(".ve-mode button:first-child[aria-pressed=true]");
    await page.click(".editor-bar button[aria-label=More]");
    assert.ok(await page.$("a[role=menuitem][href*='pick=1']"));
    await page.keyboard.press("Escape");

    const stale = await browser.newPage();
    stale.setDefaultTimeout(12_000);
    await openPage(stale, reader + "/edit?version=" + second);
    await stale.waitForSelector(ready);
    await editSource(stale, documentWith("Unsaved concurrent draft"));

    await page.bringToFront();
    const heading = await frame!.$("h1");
    const offset = await heading!.evaluate(el => {
      const range = document.createRange();
      range.setStart(el.firstChild!, 0);
      range.setEnd(el.firstChild!, 1);
      const text = range.getBoundingClientRect(), box = el.getBoundingClientRect();
      return { x: text.left - box.left + text.width / 2, y: text.top - box.top + text.height / 2 };
    });
    await heading!.click({ count: 2, offset });
    await frame!.waitForSelector("[contenteditable]:not([contenteditable=false])");
    await frame!.$eval("[contenteditable]:not([contenteditable=false])", el => {
      const range = document.createRange();
      range.selectNodeContents(el);
      const selection = window.getSelection();
      selection!.removeAllRanges();
      selection!.addRange(range);
    });
    await page.keyboard.type("Visual revision");
    await page.keyboard.press("Enter");
    await page.waitForSelector(saveButton + ":enabled");
    const visualSave = await save(page);
    assert.equal(visualSave.status(), 200);
    const { versionId: visual } = await visualSave.json();
    assert.ok(visual && visual !== second);
    await page.waitForSelector(ready);
    await editSource(page, documentWith("Saved source revision"));
    const sourceSave = await save(page);
    assert.equal(sourceSave.status(), 200);
    const { versionId: latest } = await sourceSave.json();
    assert.ok(latest && latest !== visual);

    await stale.bringToFront();
    assert.equal((await save(stale)).status(), 409);
    await stale.waitForFunction(() => document.querySelector(".editor-toast")?.textContent.includes("Your edits are still here"));
    assert.match(await stale.$eval("textarea", el => el.value), /Unsaved concurrent draft/);
    await page.bringToFront();
    for (const [versionId, heading] of [[first, "Original review"], [visual, "Visual revision"], [latest, "Saved source revision"]]) {
      await openPage(page, reader + "?version=" + versionId);
      await assertPreviewFrame(page, { publicUrl, slug, versionId, heading });
    }
    const anonymous = await browser.createBrowserContext();
    const guest = await anonymous.newPage();
    const denied = await guest.goto(reader + "/edit?version=" + first);
    assert.equal(denied!.status(), 403);
    assert.ok(!(await guest.content()).includes("Original review"));
    await anonymous.close();
    t.diagnostic(`Artifact ${slug}, original ${first}, second ${second}, visual ${visual}, source ${latest}; concurrent save HTTP 409; anonymous HTTP 403`);
  });
}
