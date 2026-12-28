import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import test from "node:test";
import { openReaderMore, readerItem, revealReader, openPage, signedOutContext, startClientHarness } from "./fixture.mts";

for (const mount of ["", "/migration"]) {
  test("The official mark, restoring and a new version at " + (mount || "/"), { timeout: 90_000 }, async t => {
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
    const versions = async () => { await openReaderMore(owner); await owner.locator(readerItem("Versions")).click(); await owner.waitForSelector(".ver-row"); };
    const opened = (id: string) => owner.waitForFunction(id => (document.querySelector("[data-artifact-version]") as HTMLElement)?.dataset.artifactVersion === id, {}, id);
    const uploadNew = '::-p-aria([name="Upload new version"][role="button"])', question = "[role=dialog][data-open]:has(.upload-content)";
    const file = join(directory, "replacement.html");
    await writeFile(file, "<h1>Updated report</h1>");
    const chooseNext = async () => {
      const [chooser] = await Promise.all([owner.waitForFileChooser(), owner.locator(uploadNew).click()]);
      await chooser.accept([file]);
      await owner.waitForSelector(question);
    };
    for (const [width, row, id] of [[390, 1, fixture.second], [1440, 2, fixture.first]] as const) {
      await owner.setViewport({ width, height: 900 });
      await versions();
      await owner.locator(`.ver-row:nth-child(${row})`).click();
      await opened(id);
      if (width === 390) await owner.waitForSelector(".version-list", { hidden: true });
    }
    const set = await owner.evaluate(async (url, versionId) => (await fetch(url, { method: "PUT", headers: { "content-type": "application/json" },
      body: JSON.stringify({ versionId }) })).status, official, fixture.first);
    assert.equal(set, 200);
    let status = await owner.evaluate(url => fetch(url).then(r => r.json()), official);
    assert.equal(status.officialVersionId, fixture.first);
    assert.equal(status.currentVersionId, fixture.second);
    await openPage(owner, reader);
    await versions();
    assert.deepEqual(await owner.$$eval(".ver-row", rows => rows.map(row => !!row.querySelector(".ver-official"))), [false, true]);
    await chooseNext();
    // The question replaces the list.
    await owner.waitForSelector(".version-list", { hidden: true });
    assert.match(await owner.$eval(question, dialog => dialog.textContent!), /It becomes version 3 of .*The official version stays the same\./);
    await owner.locator('[role=dialog] ::-p-aria([name="Cancel"][role="button"])').click();
    await owner.waitForSelector(question, { hidden: true });
    await openPage(owner, reader + "?version=" + fixture.first);
    await versions();
    const [restored] = await Promise.all([owner.waitForResponse(r => r.url().endsWith("/rollback") && r.request().method() === "POST"),
      owner.locator('::-p-aria([name="Restore version 1"][role="button"])').click()]);
    assert.equal(restored.status(), 200);
    await owner.waitForFunction(path => location.pathname + location.search === path, {}, new URL(reader).pathname);
    status = await owner.evaluate(url => fetch(url).then(r => r.json()), official);
    assert.notEqual(status.currentVersionId, fixture.first);
    assert.notEqual(status.currentVersionId, fixture.second);
    await opened(status.currentVersionId);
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
      await openReaderMore(viewer);
      await viewer.locator(readerItem("Versions")).click();
      await viewer.waitForSelector(".ver-row");
      assert.equal(await viewer.$(".version-list button"), null);
      const denied = await viewer.evaluate(async url => (await fetch(url, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ versionId: "invalid" }) })).status, official);
      assert.ok([401, 403].includes(denied));
    } finally { await viewerContext.close(); }

    // A historical page can still start a replacement when the official version is unavailable.
    await owner.bringToFront();
    await owner.setRequestInterception(true);
    owner.on("request", request => request.url() === official
      ? request.respond({ status: 503, contentType: "application/json", body: "{}" })
      : request.continue());
    await openPage(owner, reader + "?version=" + fixture.first);
    await versions();
    assert.equal(await owner.$eval("[data-artifact-version]", el => (el as HTMLElement).dataset.artifactVersion), fixture.first);
    await chooseNext();
    await owner.setViewport({ width: 390, height: 844 });
    assert.ok(await owner.$eval(question, el => {
      const bounds = el.getBoundingClientRect();
      return bounds.left >= 0 && bounds.right <= innerWidth;
    }));
    const published = owner.waitForResponse(r => new URL(r.url()).pathname.endsWith("/versions") && r.request().method() === "POST");
    await owner.locator('[role=dialog] ::-p-aria([name="Upload"][role="button"])').click();
    const response = await published;
    assert.equal(new URL(response.url()).searchParams.get("expected_version"), version);
    assert.equal(response.status(), 200);
    // The reader keeps the old version, as its address says, and offers the new one.
    await revealReader(owner);
    await owner.locator(".reader-way-out ::-p-text(Open version 4)").click();
    await opened((await response.json()).versionId);
    await owner.close();
  });
}
