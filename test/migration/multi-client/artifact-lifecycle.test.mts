import assert from "node:assert/strict";
import test from "node:test";
import { openPage, startClientHarness } from "./fixture.mts";

test("the library shows the official version and says what became of an artifact", { timeout: 90_000 }, async t => {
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
  const href = await page.$eval(`${row} a`, link => link.getAttribute("href"));
  assert.equal(new URL(href!, publicUrl).searchParams.get("version"), original.versionId);
  assert.equal(await page.$eval(`${row} .lib-word`, word => word.textContent), "Official");
  const saved = await page.evaluate(async (url, replacementSlug) => {
    return (await fetch(url, { method: "PUT", headers: { "content-type": "application/json" },
      body: JSON.stringify({ state: "superseded", replacementSlug, expectedRevision: 0 }) })).status;
  }, `${publicUrl}/api/v1/artifacts/${original.slug}/lifecycle`, replacement.slug);
  assert.equal(saved, 200);
  await page.reload();
  await page.waitForFunction(selector => document.querySelector(selector)?.textContent.includes("Superseded"), {}, row);
});
