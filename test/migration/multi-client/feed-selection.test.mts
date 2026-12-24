import assert from "node:assert/strict";
import test from "node:test";
import { randomUUID } from "node:crypto";
import { mountPath, openPage, startClientHarness } from "./fixture.mts";
import type { ElementHandle } from "puppeteer-core";

for (const mount of process.env.RESLOPE_MULTI_CLIENT_URL ? [""] : ["", "/migration"]) {
  test(`Owned feed previews and confirms selected documents at ${mount || "/"}`, { timeout: 120_000 }, async t => {
    const { publicUrl, browser } = await startClientHarness(t, mount);
    const path = mountPath(publicUrl);
    const page = await browser.newPage();
    await page.setViewport({ width: 1440, height: 960 });
    page.setDefaultTimeout(8_000);
    await page.goto(publicUrl + "/api/auth/login?" + new URLSearchParams({ return_to: path + "/me" }));
    const owner = 'button[name=account][value=owner]';
    await page.waitForSelector(owner);
    await Promise.all([page.waitForNavigation(), page.click(owner)]);
    await page.waitForSelector(".lib-select-toggle");
    const title = "Selection " + randomUUID().slice(0, 8);
    const { folder, slugs } = await page.evaluate(async (path, title) => {
      async function post(route: any, body: any) {
        const response = await fetch(path + route, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
        if (!response.ok) throw new Error(route + " " + response.status);
        return response.json();
      }
      const { folder } = await post("/api/v1/me/folders", { name: title });
      const slugs = [];
      for (const suffix of ["A", "B"]) {
        const { slug } = await post("/api/v1/publications", { title: title + " " + suffix, visibility: "private", html: "<h1>Selection fixture</h1>" });
        slugs.push(slug);
      }
      return { folder: folder.id, slugs };
    }, path, title);
    const search = new URLSearchParams({ scope: "owned", q: title });
    await openPage(page, publicUrl + "/?" + search);
    await page.waitForSelector("#feed-results[data-ready]");
    await page.locator(".lib-select-toggle").click();
    const bar = ".lib-selbar", boxes = "#feed-results input[type=checkbox]";
    await page.waitForSelector(bar, { visible: true });
    const dialog = '[role="dialog"]';
    const deleteDialog = '[role="alertdialog"]';
    const click = async (selector: string, label: string) => {
      const handle = await page.waitForFunction((selector, label) => [...document.querySelectorAll(selector)]
        .find(el => !(el as HTMLButtonElement).disabled && el.checkVisibility() && el.textContent.trim() === label), {}, selector, label);
      await (handle.asElement() as ElementHandle<Element>).click();
      await handle.dispose();
    };
    assert.equal(await page.$$eval(boxes, nodes => nodes.length), 2);
    assert.equal(await page.$$eval(bar + " button[aria-haspopup=dialog]", buttons => buttons.every(b => (b as HTMLButtonElement).disabled)), true);
    await click(bar + " button", "Select all");
    assert.equal(await page.$$eval(boxes + ":checked", nodes => nodes.length), 2);
    await click(bar + " button", "Share");
    const sharing = dialog + " .sharing-section";
    await page.waitForSelector(sharing + " .sharing-audiences", { visible: true });
    await page.locator(sharing + " summary").click();
    assert.deepEqual(await page.$$eval(sharing + " li span", labels => labels.map(label => label.textContent).sort()), [title + " A", title + " B"]);
    await click(dialog + " footer button", "Cancel");
    await page.waitForSelector(dialog, { hidden: true });
    await click(bar + " button", "Delete");
    await page.waitForSelector(deleteDialog, { visible: true });
    await click(deleteDialog + " footer button", "Cancel");
    await page.waitForSelector(deleteDialog, { hidden: true });
    const assignments = () => page.evaluate(async path => (await (await fetch(path + "/api/v1/me/folders")).json()).assign, path);
    async function openMove() {
      await click(bar + " button", "Move documents");
      const destination = await page.waitForSelector(dialog + " select", { visible: true });
      await destination!.focus();
      await page.keyboard.type(title);
      assert.equal(await destination!.evaluate(field => (field as HTMLInputElement).value), folder);
      await destination!.dispose();
      await page.waitForSelector(dialog + " button[type=submit]:enabled", { visible: true });
    }
    await openMove();
    await click(dialog + " footer button", "Cancel");
    await page.waitForSelector(dialog, { hidden: true });
    const before = await assignments();
    assert.ok(slugs.every(slug => !before[slug]), "preview and cancel leave both documents unfiled");
    await openMove();
    await page.locator(dialog + " button[type=submit]").click();
    await page.waitForSelector(dialog, { hidden: true });
    await page.waitForSelector(boxes + ":checked", { hidden: true });
    const after = await assignments();
    assert.ok(slugs.every(slug => after[slug] === folder), "each selected document was filed");
    await openPage(page, publicUrl + "/?" + new URLSearchParams({ scope: "owned", folder }));
    assert.deepEqual((await page.$$eval("[data-artifact-id]", rows => rows.map(r => (r as HTMLElement).dataset.artifactId))).sort(), slugs.sort());
    await page.waitForSelector("#feed-results[data-ready]");
    await page.locator(".lib-select-toggle").click();
    await click(bar + " button", "Select all");
    await click(bar + " button", "Delete");
    await click(deleteDialog + " footer button", "Delete artifacts");
    await page.waitForSelector(deleteDialog, { hidden: true });
    await page.waitForSelector("[data-artifact-id]", { hidden: true });
    await openPage(page, publicUrl + "/?scope=public");
    assert.equal(await page.$(".lib-select-toggle"), null);
  });
}
