import assert from "node:assert/strict";
import test from "node:test";
import { assertPreviewFrame, openPage, startClientHarness } from "./fixture.mts";
import type { Page } from "puppeteer-core";
import type { FeedAccount } from "../../../apps/api/test/feed-fixture.mts";

const localKey = "sites:folders:v1";

async function signIn(page: Page, publicUrl: string, mount: string, account: FeedAccount, route = "/") {
  await page.bringToFront();
  await openPage(page, publicUrl + "/api/auth/login?" + new URLSearchParams({ return_to: mount + route }));
  await Promise.all([page.waitForNavigation({ waitUntil: "domcontentloaded" }), page.locator(`button[name=account][value=${account}]`).click()]);
}

function browserRequest(page: Page, url: any, method = "GET", body?: any) {
  return page.evaluate(async ({ url, method, body }: { url: any; method: any; body: any }) => {
    const response = await fetch(url, {
      method, headers: body ? { "content-type": "application/json" } : {},
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(8_000),
    });
    return { status: response.status, data: await response.json() };
  }, { url, method, body });
}

for (const mount of ["", "/migration"]) {
  test(`Account folders import and maintain contained artifacts at ${mount || "/"}`, { timeout: 90_000 }, async t => {
    if (process.env.RESLOPE_MULTI_CLIENT_URL) return t.skip("Requires isolated folders and identities");
    const { browser, publicUrl } = await startClientHarness(t, mount, { seedFeed: true });
    const returning = await browser.createBrowserContext();
    const other = await browser.createBrowserContext();
    let step = "sign in with the fixtures";
    try {
      const owner = await browser.newPage(), imported = await returning.newPage(), outsider = await other.newPage();
      for (const page of [owner, imported, outsider]) {
        page.setDefaultTimeout(10_000);
        await page.setViewport({ width: 1440, height: 960 });
      }
      await signIn(owner, publicUrl, mount, "owner");
      await signIn(outsider, publicUrl, mount, "collaborator");
      const url = publicUrl + "/api/v1/me/folders";
      const shelf = async (page = owner) => (await browserRequest(page, url)).data;
      const setup = await browserRequest(owner, url, "POST", { name: "Keep account assignment" });
      assert.equal(setup.status, 201);
      const accountFolder = setup.data.folder;
      const heading = "Same pinned private artifact bytes";
      const title = "Disposable folder lifecycle";
      const publish = async (page: Page, suffix: any) => {
        const result = await browserRequest(page, publicUrl + "/api/v1/publications", "POST", {
          title: title + suffix, visibility: "private", html: "<h1>" + heading + "</h1>",
        });
        assert.equal(result.status, 200);
        return result.data;
      };
      const first = await publish(owner, " first");
      const movable = await publish(owner, " second");
      const foreign = await publish(outsider, " foreign");
      assert.equal((await browserRequest(owner, url + "/assignments", "PUT", { slug: first.slug, folderId: accountFolder.id })).status, 200);
      const localShelf = {
        folders: [
          { id: "local-account-name", name: accountFolder.name.toUpperCase(), createdAt: 1 },
          { id: "local-imported-folder", name: "Imported fixture folder", createdAt: 2 },
        ],
        assign: { [first.slug]: "local-imported-folder", [movable.slug]: "local-account-name", [foreign.slug]: "local-imported-folder" },
      };
      await openPage(imported, publicUrl + "/api/v1/auth/me");
      await imported.evaluate((key, value) => localStorage.setItem(key, JSON.stringify(value)), localKey, localShelf);
      await signIn(imported, publicUrl, mount, "owner", "/for-agents");
      await imported.waitForFunction(key => localStorage.getItem(key) === null, { timeout: 8_000 }, localKey);
      const state = await shelf(imported);
      const folder = state.folders.find((candidate: any) => candidate.name === "Imported fixture folder");
      assert.ok(folder);
      assert.equal(state.folders.filter((row: any) => row.name.toLowerCase() === accountFolder.name.toLowerCase()).length, 1);
      assert.equal(state.assign[first.slug], accountFolder.id);
      assert.equal(state.assign[movable.slug], accountFolder.id);
      assert.equal(state.assign[foreign.slug], undefined);
      const outsiderPath = "/api/v1/me/folders/" + folder.id;
      assert.equal((await browserRequest(outsider, publicUrl + outsiderPath, "PATCH", { name: "Forbidden" })).status, 404);
      assert.equal((await browserRequest(outsider, publicUrl + outsiderPath, "DELETE")).status, 404);

      step = "file the artifact in the imported folder";
      const row = '[data-artifact-id="' + movable.slug + '"]';
      const moveUrl = publicUrl + "/api/v1/me/sharing/move";
      const move = { slugs: [movable.slug], folderId: folder.id };
      const preview = await browserRequest(imported, moveUrl, "POST", move);
      assert.equal(preview.status, 200);
      assert.equal((await browserRequest(imported, moveUrl, "POST", {
        ...move, confirmation: preview.data.confirmation,
      })).status, 200);
      assert.equal((await shelf(imported)).assign[movable.slug], folder.id);

      step = "rename the imported folder";
      await openPage(imported, publicUrl + "/?" + new URLSearchParams({ folder: folder.id }));
      await imported.waitForSelector("#feed-results[data-ready]");
      await imported.locator('button[aria-label="Collection actions"]').click();
      await imported.locator('::-p-aria(Name and tags[role="menuitem"])').click();
      const renaming = '[role="dialog"]';
      await imported.locator(renaming + " input").fill("Renamed fixture folder");
      await imported.setRequestInterception(true);
      const failRename = (request: any) => void (request.method() === "PATCH"
        ? request.respond({ status: 503, contentType: "application/json", body: '{"error":"Try later"}' }) : request.continue());
      imported.on("request", failRename);
      await imported.locator('::-p-aria(Save[role="button"])').click();
      await imported.waitForSelector(renaming + " [role=alert]");
      assert.equal(await imported.$eval(renaming + " input", input => (input as HTMLInputElement).value), "Renamed fixture folder");
      assert.match(await imported.$eval(".app-heading", el => el.textContent), /Imported fixture folder/);
      imported.off("request", failRename);
      await imported.setRequestInterception(false);
      await imported.locator('::-p-aria(Save[role="button"])').click();
      await imported.waitForFunction(() => document.querySelector(".app-heading")?.textContent.includes("Renamed fixture folder"));
      assert.equal((await shelf(imported)).folders.find((row: any) => row.id === folder.id).name, "Renamed fixture folder");

      step = "add, change and remove its tags";
      const tagsNow = async () => (await shelf(imported)).folders.find((row: any) => row.id === folder.id).tags;
      const retag = async (shown: string, words: string, stored: string[]) => {
        await imported.locator('button[aria-label="Collection actions"]').click();
        await imported.locator('::-p-aria(Name and tags[role="menuitem"])').click();
        const field = '::-p-aria([name="Tags"][role="textbox"])';
        assert.equal(await (await imported.waitForSelector(field))!.evaluate(input => (input as HTMLInputElement).value), shown);
        await imported.click(field, { count: 3 });
        await imported.keyboard.press("Backspace");
        await imported.keyboard.type(words);
        await imported.locator('::-p-aria(Save[role="button"])').click();
        await imported.waitForSelector(renaming, { hidden: true });
        assert.deepEqual(await tagsNow(), stored);
      };
      assert.deepEqual(await tagsNow(), []);
      await imported.waitForSelector(renaming, { hidden: true });
      await retag("", "Project:Alpha, type:report", ["project:alpha", "type:report"]);
      await imported.reload({ waitUntil: "domcontentloaded" });
      await imported.waitForSelector("#feed-results[data-ready]");
      await retag("project:alpha, type:report", "project:beta, type:report", ["project:beta", "type:report"]);
      // The Collections page finds it by its tag, and its owner alone sees it.
      await openPage(imported, publicUrl + "/?scope=collections&tag=project:beta");
      await imported.waitForSelector("[data-collection-id]");
      assert.deepEqual(await imported.$$eval("[data-collection-id]", cards => cards.map(card => (card as HTMLElement).dataset.collectionId)), [folder.id]);
      assert.ok(!JSON.stringify(await shelf(outsider)).includes("project:beta"));
      await openPage(imported, publicUrl + "/?" + new URLSearchParams({ folder: folder.id }));
      await imported.waitForSelector("#feed-results[data-ready]");
      await retag("project:beta, type:report", "", []);

      step = "delete the imported folder";
      await imported.reload({ waitUntil: "domcontentloaded" });
      await imported.waitForSelector("#feed-results[data-ready]");
      await imported.waitForSelector(row);
      await imported.locator('button[aria-label="Collection actions"]').click();
      await imported.locator('::-p-aria(Delete[role="menuitem"])').click();
      const deletion = '[role="dialog"]:has(.scope-object)';
      await imported.locator(deletion + " button[type=submit]:not([disabled])").click();
      await imported.waitForFunction(() => !new URL(location.href).searchParams.has("folder"));
      const after = await shelf(imported);
      assert.ok(!after.folders.some((row: any) => row.id === folder.id));
      assert.equal(after.assign[movable.slug], undefined);
      assert.equal(after.assign[first.slug], accountFolder.id);
      await openPage(imported, publicUrl + "/s/" + movable.slug);
      await assertPreviewFrame(imported, { publicUrl, slug: movable.slug, versionId: movable.versionId, heading });
      assert.equal((await outsider.goto(publicUrl + "/s/" + movable.slug, { waitUntil: "domcontentloaded" }))!.status(), 403);
      assert.equal(await outsider.$("iframe"), null);
      t.diagnostic("Imported without rewriting account assignments, moved, renamed, deleted and preserved the original private revision.");
    } catch (error) {
      throw new Error(`Could not ${step}`, { cause: error });
    } finally {
      await Promise.allSettled([returning.close(), other.close()]);
    }
  });
}
