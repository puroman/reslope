import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import test from "node:test";
import { openPage, openReaderMore, signedOutContext, startClientHarness } from "./fixture.mts";
import type { Page } from "puppeteer-core";

test("Data Beta browses, exports and restores authorized data in the reader", { timeout: 100_000 }, async t => {
  const mount = "/migration";
  const { browser, publicUrl, directory, database } = await startClientHarness(t, mount, { seedFeed: true });
  const owner = await browser.newPage();
  const request = (page: Page, path: string, body?: any) => page.evaluate(async ({ url, body }: { url: any; body: any }) => {
    const response = await fetch(url, body === undefined ? {} : {
      method: "POST", headers: { "content-type": "application/json", "idempotency-key": crypto.randomUUID() },
      body: JSON.stringify(body),
    });
    return { status: response.status, data: await response.json() };
  }, { url: publicUrl + path, body });
  async function signIn(page: Page, role: string) {
    await openPage(page, publicUrl + "/api/auth/login?return_to=" + encodeURIComponent(mount + "/"));
    const account = `button[name=account][value=${role}]`;
    await page.waitForSelector(account);
    await Promise.all([page.waitForNavigation(), page.click(account)]);
  }
  const publish = async (body: any) => {
    const result = await request(owner, "/api/v1/publications", body);
    assert.equal(result.status, 200, JSON.stringify(result.data));
    return result.data;
  };
  const openMore = async (page: Page) => {
    await page.locator('.reader-indicator').click();
    await page.locator('.reader-header button[aria-label="More"]').click();
    await page.waitForSelector('section.reader-card[aria-label="More"]');
  };
  const capture = async (page: Page, name: string) => {
    if (!process.env.READER_SHOTS) return;
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({ path: process.env.READER_SHOTS + name + ".png" });
  };

  await signIn(owner, "owner");
  const html = `<!doctype html><meta name="viewport" content="width=device-width">
    <style>body{margin:0;padding:12vh 7vw;background:#f3f5ed;color:#293d31;font:17px/1.5 system-ui}
    h1{font:clamp(44px,8vw,84px)/1 Georgia;margin:18px 0 36px}section{border-top:1px solid #b1bcb1;padding:12px 0}</style>
    <small>VOLUNTEER PROGRAM</small><h1>Harbor cleanup</h1>
    <section><strong>Saturday, 24 October</strong><p>Meet at the north pier to collect your kit.</p></section>
    <section><strong>09:00 · Shoreline crew</strong><p>Check in with the crew lead before heading to the dunes.</p></section>
    <section><strong>10:30 · Sorting and supplies</strong><p>Bring full collection bags back to the staging area.</p></section>`;
  const site = await publish({
    title: "Harbor cleanup", html, visibility: "public",
    capabilities: { db: { rules: [{ path: "shifts/historical", read: "owner" }] } },
  });
  const endpoint = "/api/v1/artifacts/" + site.slug;
  const literal = '<img src="/data-panel-literal" onerror="window.dataPanelInjected=1">';
  const writes = [
    { path: "shifts/morning", data: { crew: "Shoreline", seats: 12, note: literal } },
    { path: "shifts/later", data: { crew: "Supplies", seats: 5 } },
    { path: "supplies/gloves", data: { count: 18 } },
    { path: "shifts/historical", data: { note: "served version owner only" } },
    { path: "shifts/current", data: { note: "current version owner only" } },
    ...Array.from({ length: 26 }, (_, index) => ({ path: `archive/row-${String(index).padStart(2, "0")}`, data: { index } })),
  ];
  const seeded = await request(owner, endpoint + "/data/write", {
    action: "batch", writes: writes.map(row => ({ action: "set", ...row })),
  });
  assert.equal(seeded.status, 200);
  const current = await publish({
    slug: site.slug, html, expected_version: site.versionId,
    capabilities: { db: { rules: [{ path: "shifts/current", read: "owner" }] } },
  });
  const noData = await publish({ title: "Harbor notes", html, visibility: "public" });
  const share = await request(owner, endpoint + "/shares", {
    policy: "public", mode: "view", versionId: site.versionId,
  });
  assert.equal(share.status, 201);
  const reader = publicUrl + "/s/" + site.slug + "?version=" + site.versionId;
  const panel = ".reader-data-panel";
  const data = "[data-reader-data-entry]";
  const calls: any[] = [];
  owner.on("request", req => {
    const url = new URL(req.url());
    if (url.pathname.startsWith(mount + endpoint + "/data")) calls.push({ url, body: req.postData() });
  });
  await (owner.browserContext() as any).setDownloadBehavior({ policy: "allow", downloadPath: directory });

  for (const [width, height] of [[1440, 900], [390, 844]]) {
    await owner.setViewport({ width, height, isMobile: width === 390, hasTouch: width === 390 });
    for (const theme of ["light", "dark"]) {
      await owner.emulateMediaFeatures([{ name: "prefers-color-scheme", value: theme }, { name: "prefers-reduced-motion", value: "reduce" }]);
      await openPage(owner, reader);
      await owner.waitForSelector(`html[data-theme="${theme}"]`);
      const frameBefore = await owner.$eval(".fs-frame", frame => frame.getBoundingClientRect().width);
      await openMore(owner);
      assert.match(await owner.$eval(data, node => node.textContent), /Data \(Beta\)/);
      await capture(owner, `after-${width}-${theme}-entry`);
      const testRetry = width === 1440 && theme === "light";
      if (testRetry) {
        await owner.setRequestInterception(true);
        const failDescribe = (req: any) => new URL(req.url()).pathname === mount + endpoint + "/data"
          ? req.respond({ status: 503, body: "Unavailable" }) : req.continue();
        owner.on("request", failDescribe);
        await owner.locator(data).click();
        await owner.waitForSelector(panel + ' [role="alert"]');
        await owner.setRequestInterception(false);
        owner.off("request", failDescribe);
        await owner.locator(panel + " button::-p-text(Retry)").click();
      } else await owner.locator(data).click();
      await owner.waitForSelector(panel + " .reader-data-usage");
      const layout = await owner.$eval(panel, aside => {
        const box = aside.getBoundingClientRect();
        const frame = document.querySelector(".fs-frame");
        return { width: box.width, left: box.left, right: box.right, frameWidth: frame!.getBoundingClientRect().width,
          sandboxed: !(frame! as HTMLIFrameElement).sandbox.contains("allow-same-origin"), bottom: box.bottom };
      });
      assert.ok(layout.sandboxed);
      assert.ok(layout.right <= width && layout.bottom <= height);
      if (width === 1440) assert.ok(layout.frameWidth < frameBefore && layout.frameWidth <= layout.left);
      else assert.equal(layout.frameWidth, frameBefore);
      assert.match(await owner.$eval(panel + " h2", node => node.textContent), /Data\s+Beta/);
      await capture(owner, `after-${width}-${theme}-overview`);
      if (testRetry) {
        const comments = '.reader-header button[aria-label="Comments"]';
        await owner.locator(comments).click();
        await owner.waitForSelector("#artifact-comments", { visible: true, timeout: 5000 });
        assert.equal(await owner.$(panel), null);
        await owner.locator(comments).click();
        await owner.locator('.reader-header button[aria-label="More"]').click();
        await owner.locator(data).click();
        await owner.waitForSelector(panel + " .reader-data-usage");
      }
      await owner.locator(panel + ' button::-p-text(shifts)').click();
      const filter = panel + ' input[type="search"]';
      await owner.locator(filter).fill("morning");
      assert.equal(await owner.$(panel + ' button::-p-text(later)'), null);
      await owner.locator(panel + ' button::-p-text(morning)').click();
      await owner.waitForSelector(panel + " pre");
      assert.equal(await owner.$eval(panel + " pre", pre => JSON.parse(pre.textContent).note), literal);
      assert.equal(await owner.$(panel + " img"), null);
      await capture(owner, `after-${width}-${theme}-document`);
      await owner.locator(panel + ' button[aria-label="Back to documents"]').click();
      assert.equal(await owner.$eval(filter, input => (input as HTMLInputElement).value), "morning");
      if (testRetry) {
        for (const format of ["json", "sqlite"]) {
          await owner.locator(panel + " button::-p-text(Export data)").click();
          await owner.locator(`[role=dialog] label:has(input[value="${format}"])`).click();
          await capture(owner, `after-export-${format}`);
          await owner.locator('[role=dialog] button::-p-text(Download)').click();
          await owner.waitForSelector("[role=dialog]", { hidden: true });
          const file = join(directory, `${site.slug}-data.${format}`);
          let bytes: any;
          for (let attempt = 0; attempt < 50 && !bytes; attempt++) {
            bytes = await readFile(file).catch(() => undefined);
            if (!bytes) await new Promise(resolve => setTimeout(resolve, 50));
          }
          assert.ok(bytes, "Browser did not save " + file);
          if (format === "json") {
            const exported = JSON.parse(bytes);
            assert.equal(exported.collection, "shifts");
            assert.equal(exported.documents.find((doc: any) => doc.path === "shifts/morning")?.data.note, literal);
          } else assert.equal(bytes.subarray(0, 16).toString(), "SQLite format 3\0");
        }
      }
      await owner.keyboard.press("Escape");
      await owner.waitForSelector(panel, { hidden: true });
      await owner.waitForFunction(() => document.activeElement!.getAttribute("aria-label") === "More");
    }
  }
  assert.ok(calls.length > 0 && calls.every(({ url }) => url.searchParams.get("version_id") === site.versionId));
  assert.ok(calls.every(({ url }) => !url.pathname.endsWith("/write")));
  assert.ok(calls.some(({ url }) => url.searchParams.get("format") === "sqlite"));

  const viewerContext = await signedOutContext(browser, publicUrl);
  const viewer = await viewerContext.newPage();
  await signIn(viewer, "collaborator");
  await viewer.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true });
  for (const [page, url, label] of [
    [viewer, publicUrl + "/s/" + site.slug, "signed-in-viewer"],
    [owner, publicUrl + "/v/" + share.data.token, "owner-view-link"],
    [owner, publicUrl + "/s/" + site.slug + "?presentation=1", "presentation"],
    [owner, publicUrl + "/s/" + noData.slug, "without-data"],
  ] as [Page, string, string][]) {
    await openPage(page, url);
    await openMore(page);
    assert.equal(await page.$(data), null);
    assert.equal(await page.$(panel), null);
    await capture(page, "after-denied-" + label);
  }

  const { data: identity } = await request(viewer, "/api/v1/auth/me");
  const { rows: [{ id: siteId }] } = await database.pool.query("SELECT id FROM sites WHERE slug=$1", [site.slug]);
  const { data: binding, status: grantStatus } = await request(owner, "/api/v1/authorization/bindings", {
    resource: { type: "site", id: siteId }, subject: { type: "user", id: identity.user.id }, roleId: "editor",
  });
  assert.ok(grantStatus >= 200 && grantStatus < 300);
  await openPage(viewer, reader);
  await openMore(viewer);
  await viewer.locator(data).click();
  await viewer.locator(panel + " button::-p-text(shifts)").click();
  await viewer.waitForSelector(panel + " button::-p-text(morning)");
  assert.equal(await viewer.$(panel + " button::-p-text(historical)"), null);
  assert.equal(await viewer.$(panel + " button::-p-text(current)"), null);
  await capture(viewer, "after-authorized-editor");
  const revoked = await owner.evaluate(async ({ publicUrl, binding }) =>
    (await fetch(publicUrl + "/api/v1/authorization/bindings/" + binding.id, {
      method: "DELETE", headers: { "content-type": "application/json" }, body: JSON.stringify({ expectedRevision: binding.revision }),
    })).status, { publicUrl, binding });
  assert.equal(revoked, 200);
  await viewer.locator(panel + " button::-p-text(morning)").click();
  await viewer.waitForFunction(() => document.querySelector(".reader-data-panel [role=status]")?.textContent ===
    "Artifact data is unavailable in this view.");
  assert.equal(await viewer.$(panel + " pre"), null);
  assert.equal(await viewer.$(panel + " footer"), null);

  await owner.setViewport({ width: 1440, height: 900 });
  await openPage(owner, publicUrl + "/s/" + site.slug);
  await owner.locator('.reader-indicator').click();
  await owner.locator('.reader-engagement [aria-label="Comments"]').click();
  await owner.waitForSelector("#artifact-comments", { visible: true });
  await openReaderMore(owner);
  await owner.locator(data).click();
  await owner.waitForSelector(panel + " .reader-data-usage");
  await owner.waitForSelector("#artifact-comments", { hidden: true, timeout: 3000 });
  assert.equal(await owner.$('.comment-workspace[data-panel="open"]'), null);
  assert.equal(calls.at(-1).url.searchParams.get("version_id"), current.versionId);
  await owner.locator(panel + " button::-p-text(archive)").click();
  await owner.locator(panel + " button::-p-text(Next)").click();
  await owner.waitForSelector(panel + " button::-p-text(row-25)");
  assert.equal(await owner.$(panel + " button::-p-text(row-00)"), null);
  await owner.locator(panel + " button::-p-text(Previous)").click();
  await owner.waitForSelector(panel + " button::-p-text(row-00)");
  const anchorPath = "archive/row-24";
  const update = await request(owner, endpoint + "/data/write", {
    action: "set", path: anchorPath, data: { index: 24, updated: true },
    if_version: seeded.data.writes.find((write: any) => write.path === anchorPath).version,
  });
  assert.equal(update.status, 200);
  await owner.locator(panel + " button::-p-text(Next)").click();
  await owner.waitForSelector(panel + " button::-p-text(row-00)");
  await owner.locator(panel + " button::-p-text(Next)").click();
  await owner.waitForSelector(panel + " button::-p-text(row-25)");

  await openPage(owner, reader + "&lang=zh-CN");
  await owner.locator(".reader-indicator").click();
  await owner.locator(".reader-header button[aria-label='More']").click();
  assert.match(await owner.$eval(data, entry => entry.textContent), /Data \(Beta\)/);
  await owner.locator(data).click();
  await owner.waitForSelector(panel + " .reader-data-usage");
  assert.match(await owner.$eval(panel + " h2", heading => heading.textContent), /Data\s+Beta/);

  const restoreCalls = () => calls.filter(({ url }) => url.pathname.endsWith("/data/restore"));
  for (const [width, height, locale, theme] of [[1440, 900, "en", "light"], [390, 844, "zh-CN", "dark"]] as [number, number, string, string][]) {
    const mobile = width < 720;
    const restoreLabel = "Restore data";
    const cancelLabel = "Cancel";
    const more = "More";
    const history = await request(owner, endpoint + "/data/snapshots");
    const before = history.data.generation;
    const previousCalls = restoreCalls().length;
    await owner.setViewport({ width, height, isMobile: mobile, hasTouch: mobile });
    await owner.emulateMediaFeatures([{ name: "prefers-color-scheme", value: theme }, { name: "prefers-reduced-motion", value: "reduce" }]);
    await openPage(owner, reader + "&lang=" + locale);
    await owner.locator(".reader-indicator").click();
    await owner.locator(`.reader-header button[aria-label="${more}"]`).click();
    await owner.locator(data).click();
    const trigger = panel + ` button::-p-text(${restoreLabel})`;
    const dialog = '[role="alertdialog"]';
    const select = dialog + " select";
    const confirm = dialog + ` button::-p-text(${restoreLabel})`;
    await owner.locator(trigger).click();
    await owner.waitForSelector(select);
    assert.equal(await owner.$eval(confirm, button => (button as HTMLButtonElement).disabled), true);
    await owner.select(select, "1");
    await capture(owner, `restore-${width}-${theme}-confirmation`);
    await owner.locator(dialog + ` button::-p-text(${cancelLabel})`).click();
    await owner.waitForSelector(dialog, { hidden: true });
    assert.equal(restoreCalls().length, previousCalls);
    assert.equal((await request(owner, endpoint + "/data/snapshots")).data.generation, before);
    await owner.locator(trigger).click();
    await owner.waitForSelector(select);
    assert.equal(await owner.$eval(select, field => (field as HTMLInputElement).value), "0");
    await owner.select(select, "1");
    if (!mobile) {
      const competing = await request(owner, endpoint + "/data/write", { action: "set", path: "shifts/late", data: { late: true } });
      assert.equal(competing.status, 200);
      await owner.locator(confirm).click();
      await owner.waitForFunction(() => document.querySelector('[role="alertdialog"] [role="alert"]')?.textContent ===
        "Live data changed. Select a snapshot again.");
      await owner.waitForSelector(select);
      assert.equal(await owner.$eval(confirm, button => (button as HTMLButtonElement).disabled), true);
      await owner.select(select, "1");
    }
    await owner.locator(confirm).click();
    await owner.waitForSelector(dialog, { hidden: true });
    const generation = before + (mobile ? 1 : 2); // The desktop round adds a competing write.
    const label = `Data restored as generation ${generation}.`;
    await owner.waitForFunction((panel, label) => [...document.querySelectorAll(panel + " [role=status]")].some(node => node.textContent === label),
      {}, panel, label);
    await owner.waitForSelector(panel + " .reader-data-usage");
    await capture(owner, `restore-${width}-${theme}-success`);
    const posted = restoreCalls().at(-1);
    assert.equal(posted.url.searchParams.get("version_id"), site.versionId);
    assert.deepEqual(JSON.parse(posted.body), { generation: 1, if_generation: generation - 1 });
    const liveAnchor = await request(owner, endpoint + "/data/read", { action: "get", path: anchorPath });
    assert.equal(liveAnchor.status, 200);
    assert.deepEqual(liveAnchor.data.document.data, { index: 24 });
    assert.equal((await database.pool.query("SELECT current_version_id FROM sites WHERE id=$1", [siteId])).rows[0].current_version_id,
      current.versionId);
  }
});
