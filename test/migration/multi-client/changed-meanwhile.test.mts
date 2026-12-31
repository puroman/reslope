import assert from "node:assert/strict";
import test from "node:test";
import { openPage, signInAs, startClientHarness } from "./fixture.mts";

const field = "[role=dialog] input", conflict = (title: string) => `It was renamed to “${title}” meanwhile. Save again to replace that.`;

/** One person has a dialog open while the same thing changes in another window. */
test("What a dialog does with something that changed while it was open", { timeout: 120_000 }, async t => {
  if (process.env.RESLOPE_MULTI_CLIENT_URL) return t.skip("Requires isolated roles");
  const { browser, publicUrl } = await startClientHarness(t, "", { seedFeed: true }), page = await browser.newPage();
  page.setDefaultTimeout(15_000);
  await page.setViewport({ width: 1280, height: 900 });
  await signInAs(page, publicUrl, "owner");
  const send = (path: string, method: string, body?: object) => page.evaluate(async (url, method, body) => {
    const response = await fetch(url, { method, headers: { "content-type": "application/json" }, body });
    if (!response.ok) throw new Error(`${method} ${url}: ${response.status} ${await response.text()}`);
    return response.json();
  }, publicUrl + "/api/v1" + path, method, body && JSON.stringify(body));
  const says = (words: string) => page.waitForFunction(words => document.body.innerText.includes(words), {}, words);
  const press = (name: string, role = "button") => page.locator(`::-p-aria([name="${name}"][role="${role}"])`).click();
  const retype = async (words: string) => { await page.waitForSelector(field); await page.click(field, { count: 3 }); await page.type(field, words); };
  const { slug } = await send("/publications", "POST", { title: "Budget", html: "<h1>Budget</h1>" });

  await t.test("a folder that was renamed", async () => {
    const { folder: { id } } = await send("/me/folders", "POST", { name: "Drafts" });
    const name = async () => (await send("/me/folders", "GET")).folders.find((folder: { id: string }) => folder.id === id).name;
    await openPage(page, `${publicUrl}/?folder=${id}`);
    await press("Collection actions");
    await press("Name and tags", "menuitem");
    await retype("Reports");
    await send(`/me/folders/${id}`, "PATCH", { name: "Archive" });
    await press("Save");
    await says(conflict("Archive"));
    assert.equal(await name(), "Archive");
    await press("Save");
    await page.waitForSelector(field, { hidden: true });
    assert.equal(await name(), "Reports");
  });

  await t.test("the title of an open page", async () => {
    await openPage(page, `${publicUrl}/s/${slug}`);
    await page.waitForSelector("iframe.fs-frame");
    await send(`/artifacts/${slug}`, "PATCH", { title: "Budget 2027" });
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await page.waitForFunction(() => document.title.startsWith("Budget 2027") && document.querySelector("h1")?.textContent === "Budget 2027");
  });

  await t.test("a new version of what is about to be deleted", async () => {
    await openPage(page, `${publicUrl}/?scope=owned`);
    await press("Actions for Budget 2027");
    const known = page.waitForResponse(response => response.url().includes(`${slug}?view=metadata`));
    await press("Delete", "menuitem");
    await known;
    await send(`/artifacts/${slug}/versions`, "POST", { mode: "paste", html: "<h1>Budget, revised</h1>" });
    await press("Delete");
    await says("A new version was published meanwhile. Delete it all the same?");
    assert.equal((await send(`/artifacts/${slug}/versions`, "GET")).versions.length, 2);
    await press("Delete");
    await says("Deleted");
    await assert.rejects(send(`/artifacts/${slug}`, "GET"), /404/);
  });
});
