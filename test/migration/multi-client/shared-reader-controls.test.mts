import assert from "node:assert/strict";
import test from "node:test";
import { strToU8, zipSync } from "fflate";
import { assertPreviewFrame, openPage, openReaderMore, signedOutContext, startClientHarness } from "./fixture.mts";
import type { Page } from "puppeteer-core";

function request(page: Page, url: any, method = "GET", body?: any) {
  return page.evaluate(async ({ url, method, body }: { url: any; method: any; body: any }) => {
    const r = await fetch(url, { method, headers: body ? { "content-type": "application/json" } : {},
      body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(8_000) });
    return { status: r.status, data: await r.json().catch(() => null) };
  }, { url, method, body });
}

async function signIn(page: Page, publicUrl: string, mount: string, actor: any) {
  await page.bringToFront();
  await openPage(page, publicUrl + "/api/auth/login?" + new URLSearchParams({ return_to: mount + "/" }));
  await Promise.all([page.waitForNavigation({ waitUntil: "domcontentloaded" }), page.locator(`button[name=account][value=${actor}]`).click()]);
}

async function share(page: Page, site: any, body: any) {
  const result = await request(page, site + "/shares", "POST", body);
  assert.equal(result.status, 201);
  assert.ok(result.data.token);
  return result.data;
}

async function uploadPackage(page: Page, publicUrl: string, heading: string, slug?: string, expectedVersion?: any) {
  const archive = zipSync({
    "index.html": strToU8("<h1>" + heading + "</h1>"),
    "details.html": strToU8("<h1>Synthetic details</h1>"),
  });
  const uploads = publicUrl + "/api/v1/uploads";
  const title = "Shareable package";
  const opened = await request(page, uploads, "POST", { ...(slug ? { slug } : { title }),
    package: { source: "archive", name: "report.zip" } });
  assert.ok(opened.status >= 200 && opened.status < 300);
  assert.ok(opened.data.versionId);
  const job = uploads + "/" + opened.data.versionId;
  const stored = await page.evaluate(async ({ url, archive }: { url: any; archive: any }) => (await fetch(url, {
    method: "PUT", body: new Uint8Array(archive), signal: AbortSignal.timeout(10_000),
  })).status, { url: job + "/files/original", archive: [...archive] });
  assert.ok(stored >= 200 && stored < 300);
  const query = new URLSearchParams({ async: "1", ...(expectedVersion ? { expected_version: expectedVersion } : {}) });
  const committed = await request(page, job + "/commit?" + query, "POST", { title });
  assert.ok(committed.status >= 200 && committed.status < 300);
  const done = await page.waitForFunction(async (job: any) => {
    const response = await fetch(job, { signal: AbortSignal.timeout(5_000) });
    const state = await response.json();
    if (state.status === "failed") throw Error("Package processing failed");
    return state.status === "completed" && state.result;
  }, { polling: 200 }, job);
  try { return await done.jsonValue(); }
  finally { await done.dispose(); }
}

for (const mount of ["", "/migration"]) {
  test(`A fixed package share returns to the authorized directory at ${mount || "/"}`, { timeout: 110_000 }, async t => {
    if (process.env.RESLOPE_MULTI_CLIENT_URL) return t.skip("Requires an isolated package");
    const { browser, publicUrl } = await startClientHarness(t, mount);
    const owner = await browser.newPage();
    const guest = await signedOutContext(browser, publicUrl);
    try {
      const reader = await guest.newPage();
      for (const page of [owner, reader]) page.setDefaultTimeout(10_000);
      await signIn(owner, publicUrl, mount, "owner");
      const heading = "First standalone package";
      const { slug, versionId } = await uploadPackage(owner, publicUrl, heading);
      const site = publicUrl + "/api/v1/artifacts/" + slug;
      const { token, share: record } = await share(owner, site, { policy: "public", mode: "view", versionId });
      const next = await uploadPackage(owner, publicUrl, "New package revision", slug, versionId);
      assert.notEqual(next.versionId, versionId);

      const url = publicUrl + "/v/" + token;
      await openPage(reader, url);
      await assertPreviewFrame(reader, { publicUrl, slug, versionId, heading, shareToken: token });
      const nav = '.reader-card [data-package-directory]';
      await openReaderMore(reader);
      await reader.locator(nav).click();
      const frame = await (await reader.waitForSelector("main iframe"))!.contentFrame();
      await frame!.waitForSelector('a[href="details.html"]');
      const listing = new URL(await reader.$eval("main iframe", element => element.src));
      assert.equal(listing.pathname, mount + "/api/preview/" + slug + "/");
      const scope = new URL(frame!.url());
      assert.ok(scope.pathname.startsWith(mount + "/api/preview/" + slug + "~"), "file listing uses a scoped sandbox address");
      assert.equal(listing.searchParams.get("__artifact_listing"), "1");
      assert.equal(listing.searchParams.get("__artifact_version"), versionId);
      assert.equal(listing.searchParams.get("__artifact_share"), token);
      await openReaderMore(reader);
      assert.equal(await reader.$(nav), null);
      await reader.keyboard.press("Escape");
      await frame!.locator('a[href="details.html"]').click();
      await frame!.waitForFunction(() => document.querySelector("h1")?.textContent === "Synthetic details");
      await openReaderMore(reader);
      await reader.locator(nav).click();
      await frame!.locator('a[href="index.html"]').click();
      await frame!.waitForFunction(value => document.querySelector("h1")?.textContent === value, {}, heading);
      assert.equal((await request(owner, site + "/shares/" + record.id, "DELETE")).status, 200);
      assert.ok([403, 404].includes((await fetch(listing)).status));
      assert.ok([403, 404].includes((await fetch(scope)).status));
      await openPage(reader, url);
      assert.equal(await reader.$("main iframe"), null);
      assert.equal(await reader.$(nav), null);
    } finally { await guest.close(); }
  });

  test(`Share mode labels and edit actions apply their grants at ${mount || "/"}`, { timeout: 100_000 }, async t => {
    if (process.env.RESLOPE_MULTI_CLIENT_URL) return t.skip("Requires isolated share grants");
    const { browser, publicUrl } = await startClientHarness(t, mount);
    const owner = await browser.newPage();
    const guest = await signedOutContext(browser, publicUrl);
    try {
      const reader = await guest.newPage();
      for (const p of [owner, reader]) p.setDefaultTimeout(9_000);
      await signIn(owner, publicUrl, mount, "owner");
      await signIn(reader, publicUrl, mount, "team");
      const heading = "Original independent edit fixture";
      const created = await request(owner, publicUrl + "/api/v1/publications", "POST",
        { title: "Reader mode fixture", visibility: "private", html: "<h1>" + heading + "</h1>" });
      assert.equal(created.status, 200);
      const { slug, versionId } = created.data;
      const site = publicUrl + "/api/v1/artifacts/" + slug;
      const canonical = publicUrl + "/s/" + slug;
      const editPath = mount + "/s/" + slug + "/edit";
      const edit = '.reader-card a.reader-share-edit[aria-label="Edit"][href*="/edit?share="]';
      const open = (token: string) => openPage(reader, publicUrl + "/v/" + token);
      const modeLabel = async (label: string) => {
        await openReaderMore(reader);
        await reader.waitForFunction(value => document.querySelector(".reader-card")?.textContent.includes(value), {}, label);
      };
      const view = await share(owner, site, { policy: "login", mode: "view" });
      const comment = await share(owner, site, { policy: "login", mode: "comment" });
      for (const [link, label] of [[view, "Read-only share"], [comment, "Can comment"]]) {
        await open(link.token);
        await modeLabel(label);
        assert.equal(await reader.$(".reader-home, .reader-pin, .reader-account"), null);
        assert.equal(await reader.$(edit), null);
        const blocked = await reader.goto(canonical + "/edit?share=" + link.token);
        assert.equal(blocked!.status(), 403);
        assert.equal(await reader.$(".editor-bar"), null);
      }
      const passcode = await share(owner, site, { policy: "passcode", mode: "view" });
      await open(passcode.token);
      assert.equal(await reader.$("main iframe"), null);
      assert.equal(await reader.$(edit), null);
      assert.equal(await reader.$eval("main h1", el => el.textContent), "Enter the passcode");
      await reader.locator('input[name="passcode"]').fill(passcode.passcode);
      await Promise.all([reader.waitForNavigation({ waitUntil: "domcontentloaded" }), reader.locator('main button[type="submit"]').click()]);
      await modeLabel("Read-only share");
      assert.equal(await reader.$(edit), null);

      const editable = await share(owner, site, { policy: "login", mode: "edit" });
      await open(editable.token);
      await modeLabel("Editable share");
      assert.equal((await reader.goto(canonical))!.status(), 403);
      assert.equal(await reader.$("main iframe"), null);
      await open(editable.token);
      await openReaderMore(reader);
      const link = new URL(await reader.$eval(edit, a => a.href));
      assert.equal(link.pathname, editPath);
      assert.equal(link.searchParams.get("share"), editable.token);
      await Promise.all([reader.waitForNavigation({ waitUntil: "domcontentloaded" }), reader.locator(edit).click()]);
      await reader.waitForSelector(".ve-mode button:not([disabled])");
      await reader.locator('.editor-bar ::-p-aria([name="Edit source"][role="button"])').click();
      const draft = ".editor textarea";
      await reader.waitForSelector(draft);
      const save = ".editor-bar [data-ui-action=update]";
      async function draftAndSave(value: any) {
        const html = "<h1>" + value + "</h1>";
        await reader.locator(draft).click();
        await reader.$eval(draft, input => input.select());
        await reader.keyboard.type(html);
        assert.equal(await reader.$eval(draft, input => input.value), html);
        await reader.waitForSelector(save + ":enabled");
        const [saved] = await Promise.all([reader.waitForResponse(r => r.request().method() === "POST" && new URL(r.url()).pathname === mount + "/api/v1/artifacts/" + slug + "/edit"), reader.click(save)]);
        return saved;
      }
      const changed = "Authorized independent edit";
      const saved = await draftAndSave(changed);
      assert.equal(saved.status(), 200);
      const next = (await saved.json()).versionId;
      assert.notEqual(next, versionId);
      await openPage(owner, canonical);
      await assertPreviewFrame(owner, { publicUrl, slug, versionId: next, heading: changed });
      assert.equal((await request(owner, site + "/shares/" + editable.share.id, "DELETE")).status, 200);
      const rejected = await draftAndSave("Revoked grant must not save");
      assert.ok([403, 404].includes(rejected.status()));
      assert.match(await reader.$eval(draft, input => input.value), /Revoked grant must not save/);
      await openPage(owner, canonical);
      await assertPreviewFrame(owner, { publicUrl, slug, versionId: next, heading: changed });
      const afterRevocation = await guest.newPage();
      await openPage(afterRevocation, publicUrl + "/v/" + editable.token);
      assert.equal(await afterRevocation.$("main iframe"), null);
      assert.equal(await afterRevocation.$(edit), null);
    } finally { await guest.close(); }
  });
}
