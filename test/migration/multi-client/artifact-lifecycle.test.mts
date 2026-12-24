import assert from "node:assert/strict";
import test from "node:test";
import { openPage, startClientHarness } from "./fixture.mts";

test("workspace lifecycle dialog and reader use the mounted API", { timeout: 90_000 }, async t => {
  const mount = "/migration";
  const { browser, publicUrl } = await startClientHarness(t, mount);
  const page = await browser.newPage();
  await page.setViewport({ width: 1280, height: 900 });
  await openPage(page, publicUrl + "/api/auth/login?return_to=" + encodeURIComponent(mount + "/"));
  await Promise.all([page.waitForNavigation({ waitUntil: "domcontentloaded" }), page.click("button[name=account][value=owner]")]);
  const { original, replacement } = await page.evaluate(async base => {
    const create = async (title: string, official: any) => {
      const response = await fetch(`${base}/api/v1/publications`, { method: "POST", headers: { "content-type": "application/json", "Idempotency-Key": crypto.randomUUID() },
        body: JSON.stringify({ title, html: `<h1>${title}</h1>`, visibility: "public", official }) });
      if (!response.ok) throw Error(`Could not create test artifact: ${response.status}`);
      return response.json();
    };
    return { original: await create("Previous design system", true), replacement: await create("New design system", false) };
  }, publicUrl);
  await openPage(page, `${publicUrl}/s/${original.slug}`);
  await page.waitForSelector(".reader-artifact-official", { visible: true });
  const setOfficial = async (versionId: string | null) => page.evaluate(async (url, version) => {
    const info = await (await fetch(url)).json();
    const response = await fetch(url, {
      method: version ? "PUT" : "DELETE", headers: { "content-type": "application/json" },
      body: JSON.stringify({ expectedRevision: info.officialRevision, versionId: version ?? undefined }),
    });
    if (response.ok) window.dispatchEvent(new Event("reslope:official-changed"));
    return response.status;
  }, `${publicUrl}/api/v1/artifacts/${original.slug}/official`, versionId);
  assert.equal(await setOfficial(null), 200);
  await page.waitForSelector(".reader-artifact-official", { hidden: true });
  assert.equal(await setOfficial(original.versionId), 200);
  await page.waitForSelector(".reader-artifact-official", { visible: true });

  const updated = await page.evaluate(async (base, previous) => {
    const response = await fetch(`${base}/api/v1/publications`, {
      method: "POST", headers: { "content-type": "application/json", "Idempotency-Key": crypto.randomUUID() },
      body: JSON.stringify({ slug: previous.slug, expected_version: previous.versionId, html: "<h1>Latest working version</h1>" }),
    });
    return response.status;
  }, publicUrl, original);
  assert.equal(updated, 200);
  await openPage(page, `${publicUrl}/?scope=owned&view=grid`);
  const card = `[data-artifact-id="${original.slug}"]`;
  const cover = await page.waitForSelector(`${card} .progressive-preview iframe`);
  assert.equal(await cover!.evaluate(frame => new URL(frame.src).searchParams.get("__artifact_version")), original.versionId);

  await openPage(page, `${publicUrl}/?scope=owned&view=list`);
  const row = `[data-artifact-id="${original.slug}"]`;
  await page.waitForSelector(row);
  const href = await page.$eval(`${row} th a`, link => link.getAttribute("href"));
  assert.equal(new URL(href!, publicUrl).searchParams.get("version"), original.versionId);
  await page.locator(`${row} button[aria-label="Actions for Previous design system"]`).click();
  await page.locator('::-p-aria([name="Artifact status"][role="menuitem"])').click();
  await page.waitForSelector('[role="dialog"] select');
  await page.select('[role="dialog"] select', "superseded");
  await page.locator('::-p-aria([name="Replacement artifact slug"])').fill(replacement.slug);
  const saved = page.waitForResponse(response => response.url().endsWith(`/api/v1/artifacts/${original.slug}/lifecycle`) && response.request().method() === "PUT");
  await page.locator('::-p-aria([name="Save status"][role="button"])').click();
  assert.equal((await saved).status(), 200);
  await page.waitForFunction(selector => document.querySelector(selector)?.textContent.includes("Superseded"), {}, row);

  await page.setViewport({ width: 390, height: 844 });
  await openPage(page, `${publicUrl}/s/${original.slug}`);
  const banner = await page.waitForSelector(".reader-artifact-status", { visible: true });
  const preview = await page.waitForSelector("iframe.fs-frame");
  const [noticeBounds, previewBounds] = await Promise.all([banner!.boundingBox(), preview!.boundingBox()]);
  assert.ok(noticeBounds && previewBounds && noticeBounds.y + noticeBounds.height <= previewBounds.y + 1);
  await page.locator('.reader-artifact-status ::-p-aria([name="Open New design system"])').click();
  await page.waitForFunction(slug => location.pathname.endsWith(`/s/${slug}`), {}, replacement.slug);
});
