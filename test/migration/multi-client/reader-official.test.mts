import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import test from "node:test";
import { openReaderMore, revealReader, openPage, signedOutContext, startClientHarness } from "./fixture.mts";

for (const mount of ["", "/migration"]) {
  test("Historical official designation and rollback at " + (mount || "/"), { timeout: 90_000 }, async t => {
    const { browser, publicUrl, directory } = await startClientHarness(t, mount);
    const owner = await browser.newPage();
    owner.setDefaultTimeout(10_000);
    await owner.setViewport({ width: 1440, height: 960 });
    await openPage(owner, publicUrl + "/api/auth/login?return_to=" + encodeURIComponent(mount + "/"));
    await Promise.all([owner.waitForNavigation({ waitUntil: "domcontentloaded" }), owner.click("button[name=account][value=owner]")]);
    const fixture = await owner.evaluate(async base => {
      const create = await fetch(base + "/api/v1/publications", { method: "POST", headers: { "content-type": "application/json", "Idempotency-Key": crypto.randomUUID() },
        body: JSON.stringify({ title: "Official version fixture", visibility: "public", html: "<h1>First revision</h1>" }) });
      if (!create.ok) throw Error("create failed");
      const first = await create.json();
      const update = await fetch(base + "/api/v1/artifacts/" + first.slug + "/edit?expected_version=" + first.versionId,
        { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ content: "<h1>Second revision</h1>" }) });
      if (!update.ok) throw Error("update failed");
      const second = await update.json();
      return { slug: first.slug, first: first.versionId, second: second.versionId };
    }, publicUrl);
    const reader = publicUrl + "/s/" + fixture.slug, official = publicUrl + "/api/v1/artifacts/" + fixture.slug + "/official";
    await openPage(owner, reader + "?version=" + fixture.first);
    await revealReader(owner);
    for (const [width, version] of [[390, fixture.second], [1440, fixture.first]]) {
      await owner.setViewport({ width, height: 900 });
      if (width === 390) await openReaderMore(owner);
      await owner.locator(".official-version-trigger").click();
      await owner.locator(`.official-version-option[href*="version=${version}"]`).click();
      await owner.waitForFunction(id => (document.querySelector("[data-artifact-version]") as HTMLElement)?.dataset.artifactVersion === id, {}, version);
      assert.equal(await owner.$eval(".official-version-trigger", el => el.getAttribute("aria-expanded")), "false");
      await owner.waitForSelector(".official-version-options", { hidden: true });
      assert.equal(await owner.$(".overflow-menu-scrim"), null);
      if (width === 390) await owner.keyboard.press("Escape");
    }
    await owner.waitForSelector(".official-version-trigger", { visible: true });
    await owner.click(".official-version-trigger");
    await owner.waitForSelector(".official-designate", { visible: true });
    await owner.click(".official-designate");
    await owner.waitForSelector("[role=alertdialog]");
    assert.equal(await owner.$eval(".official-version-trigger", el => el.getAttribute("aria-expanded")), "false");
    const confirm = '[role=alertdialog] ::-p-aria([name="Confirm"][role="button"])';
    const [set] = await Promise.all([owner.waitForResponse(r => r.url() === official && r.request().method() === "PUT"), owner.locator(confirm).click()]);
    assert.equal(set.status(), 200);
    let status = await owner.evaluate(url => fetch(url).then(r => r.json()), official);
    assert.equal(status.officialVersionId, fixture.first);
    assert.equal(status.currentVersionId, fixture.second);
    await owner.waitForSelector(".official-version-trigger.is-official");
    await owner.waitForSelector("[role=alertdialog]", { hidden: true });
    await owner.click(".official-version-trigger");
    await owner.click(".official-designate");
    await owner.waitForSelector("[role=alertdialog]");
    const [clear] = await Promise.all([owner.waitForResponse(r => r.url() === official && r.request().method() === "DELETE"), owner.locator(confirm).click()]);
    assert.equal(clear.status(), 200);
    status = await owner.evaluate(url => fetch(url).then(r => r.json()), official);
    assert.equal(status.officialVersionId, null);
    assert.equal(status.currentVersionId, fixture.second);
    await openPage(owner, reader);
    await openReaderMore(owner);
    const history = owner.locator('.reader-card ::-p-text(Version history)');
    await history.click();
    await owner.waitForSelector(".ver-row.is-current");
    await owner.keyboard.press("Escape");
    await owner.waitForSelector(".reader-drawer", { hidden: true });
    assert.notEqual(await owner.$(".reader-card"), null, "Escape closes the history, not the menu behind it");
    const uploadNew = ' ::-p-aria([name="Upload new version"][role="button"])', uploadPanel = "[role=dialog] .version-file-picker";
    for (const from of [".reader-card", ".reader-drawer"]) {
      if (from === ".reader-drawer") await history.click();
      await owner.locator(from + uploadNew).click();
      await owner.waitForSelector(uploadPanel);
      assert.equal(await owner.$(".reader-drawer"), null, "The upload panel replaces the history");
      await owner.locator('[role=dialog] ::-p-aria([name="Cancel"][role="button"])').click();
      await owner.waitForSelector(uploadPanel, { hidden: true });
      await openReaderMore(owner);
    }
    await history.click();
    await owner.waitForSelector(".ver-row:not(.is-current) .ver-row-actions span button:not([disabled])", { visible: true });
    const rollbackResponse = owner.waitForResponse(r => r.url().endsWith("/rollback") && r.request().method() === "POST");
    await owner.locator('.ver-row:not(.is-current) ::-p-aria([name="Roll back to this version"][role="button"])').click();
    const rollback = '[role="alertdialog"]';
    await owner.waitForFunction(selector => (document.querySelector(selector) as HTMLElement)?.innerText.includes("Roll back to this version?"), {}, rollback);
    await owner.locator(rollback + ' ::-p-aria([name="Confirm"][role="button"])').click();
    assert.equal((await rollbackResponse).status(), 200);
    await owner.waitForFunction(() => document.querySelectorAll('.ver-row').length === 3);
    status = await owner.evaluate(url => fetch(url).then(r => r.json()), official);
    assert.notEqual(status.currentVersionId, fixture.first);
    assert.notEqual(status.currentVersionId, fixture.second);
    const version = status.currentVersionId;
    const preview = await owner.goto(reader + "?version=" + version, { waitUntil: "domcontentloaded" });
    assert.equal(preview!.status(), 200);
    const frame = await (await owner.waitForSelector("iframe.fs-frame"))!.contentFrame();
    await frame!.waitForFunction(() => document.body.textContent.includes("First revision"));
    const shareToken = await owner.evaluate(async ({url, versionId}) => {
      const r = await fetch(url, {method: "POST", headers: {"content-type": "application/json"}, body: JSON.stringify({policy: "public", mode: "view", versionId})});
      if (!r.ok) throw Error("share failed " + r.status);
      return (await r.json()).token;
    }, {url: publicUrl + "/api/v1/artifacts/" + fixture.slug + "/shares", versionId: fixture.first});
    const viewerContext = await signedOutContext(browser, publicUrl);
    try {
      const viewer = await viewerContext.newPage();
      await openPage(viewer, publicUrl + "/v/" + encodeURIComponent(shareToken));
      await revealReader(viewer);
      await viewer.waitForSelector(".official-version-trigger", { visible: true });
      await viewer.click(".official-version-trigger");
      assert.equal(await viewer.$(".official-designate"), null);
      const denied = await viewer.evaluate(async url => (await fetch(url, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ versionId: "invalid" }) })).status, official);
      assert.ok([401, 403].includes(denied));
    } finally { await viewerContext.close(); }

    // A historical page can still start a replacement when the official version is unavailable.
    await owner.bringToFront();
    await owner.setRequestInterception(true);
    owner.on("request", request => request.url() === official
      ? request.respond({ status: 503, contentType: "application/json", body: "{}" })
      : request.continue());
    const unavailable = owner.waitForResponse(r => r.url() === official && r.status() === 503);
    await openPage(owner, reader + "?version=" + fixture.first);
    await openReaderMore(owner);
    await unavailable;
    assert.equal(await owner.$eval("[data-artifact-version]", el => (el as HTMLElement).dataset.artifactVersion), fixture.first);
    await owner.locator(".reader-card" + uploadNew).click();
    await owner.waitForSelector(uploadPanel);
    await owner.setViewport({ width: 390, height: 844 });
    assert.ok(await owner.$eval(uploadPanel, el => {
      const bounds = el.closest('[role="dialog"]')!.getBoundingClientRect();
      return bounds.left >= 0 && bounds.right <= innerWidth;
    }));
    const file = join(directory, "replacement.html");
    await writeFile(file, "<h1>Updated report</h1>");
    const [chooser] = await Promise.all([owner.waitForFileChooser(), owner.locator(uploadPanel + " ::-p-text(Choose file)").click()]);
    await chooser.accept([file]);
    const published = owner.waitForResponse(r => new URL(r.url()).pathname.endsWith("/versions") && r.request().method() === "POST");
    await owner.locator('[role=dialog] ::-p-aria([name="Publish new version"][role="button"])').click();
    const response = await published;
    assert.equal(new URL(response.url()).searchParams.get("expected_version"), version);
    assert.equal(response.status(), 200);
    await owner.close();
  });
}
