import assert from "node:assert/strict";
import test from "node:test";
import type { Page } from "puppeteer-core";
import { mountPath, openPage, signInAs, startClientHarness } from "./fixture.mts";

const mounts = process.env.RESLOPE_MULTI_CLIENT_URL ? [mountPath(process.env.RESLOPE_MULTI_CLIENT_URL)] : ["", "/migration"];
const picture = (color: string) => `<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><rect width="64" height="64" rx="14" fill="${color}"/><circle cx="32" cy="32" r="14" fill="white"/></svg>`;
const wide = { width: 1440, height: 900 }, narrow = { width: 390, height: 844, isMobile: true, hasTouch: true };

/** Set `SHOTS` to a folder to keep a picture of each state. */
const shoot = async (page: Page, name: string) => {
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${name}.png` });
};

for (const mount of mounts) {
  test("The sidebar shows each account its own pins, icons and collections at " + (mount || "/"), { timeout: 120_000 }, async t => {
    const { browser, publicUrl } = await startClientHarness(t, mount, { seedFeed: true });
    const visitor = async (account: "owner" | "collaborator") => {
      const page = await (await browser.createBrowserContext()).newPage();
      page.setDefaultTimeout(8000);
      await page.setViewport(wide);
      await signInAs(page, publicUrl, account);
      return page;
    };
    const call = (page: Page, path: string, method = "GET", body?: object) => page.evaluate(async (url, method, body) => {
      const answer = await fetch(url, { method, ...(body && { headers: { "content-type": "application/json" }, body }) });
      return { status: answer.status, data: await answer.json().catch(() => null) };
    }, publicUrl + path, method, body && JSON.stringify(body));
    /** As a folder, because only a folder can bring its own icon. */
    const publish = (page: Page, title: string, icon: string | null, slug?: string) => page.evaluate(async (url, title, icon) => {
      const form = new FormData(), files = { "index.html": `<h1>${title}</h1>`, ...(icon !== null && { "icon.svg": icon, "reslope.json": JSON.stringify({ icon: "icon.svg" }) }) };
      form.set("mode", "folder"); form.set("title", title);
      if (url.endsWith("/artifacts")) form.set("visibility", "private");
      for (const [name, text] of Object.entries(files)) { form.append("files", new File([text], name)); form.append("paths", name); }
      const answer = await fetch(url, { method: "POST", body: form });
      if (!answer.ok) throw new Error(answer.status + await answer.text());
      return (await answer.json()).slug as string;
    }, publicUrl + "/api/v1/artifacts" + (slug ? `/${slug}/versions` : ""), title, icon);
    const home = async (page: Page, query = "") => {
      await openPage(page, publicUrl + "/" + query);
      await page.waitForFunction(() => !document.getElementById("web-state"));
    };
    const pins = (page: Page) => page.$$eval("[data-pinned-artifact]", rows => rows.map(row => row.textContent!.replace(/^.(?=[A-Z])/, "") && row.getAttribute("title")));
    const icon = (page: Page, slug: string) => page.waitForFunction(slug => {
      const shape = document.querySelector(`[data-pinned-artifact="${slug}"] .artifact-icon`), image = shape?.querySelector("img");
      return shape?.hasAttribute("data-fallback") ? shape.textContent : image?.complete && image.naturalWidth === 128 ? new URL(image.src).pathname + new URL(image.src).search : null;
    }, {}, slug).then(value => value.jsonValue());
    const pin = (page: Page, slug: string, method = "PUT") => call(page, "/api/v1/me/pins/" + slug, method);

    const ann = await visitor("owner"), ben = await visitor("collaborator");
    for (const page of [ann, ben]) for (const { slug } of (await call(page, "/api/v1/feed")).data.pinnedSites) await pin(page, slug, "DELETE");
    await home(ann);
    assert.equal(await ann.$eval("h1", title => title.textContent), "All artifacts", "a fresh visit");
    assert.equal(await ann.$("#feed-pins"), null, "a group without a row is not there");
    assert.equal(await ann.$eval(".app-brand-account", name => name.textContent!.length > 0), true);

    const board = await publish(ann, "Team board", picture("#0a7a6c")), broken = await publish(ann, "Launch plan with a very long name that does not fit into the sidebar", "<svg"), plain = await publish(ben, "Ben's notes", null);
    const { data: { folder } } = await call(ann, "/api/v1/me/folders", "POST", { name: "Quarterly reviews" });
    await call(ann, "/api/v1/me/folders", "POST", { name: "Customer interviews" });
    await call(ann, "/api/v1/me/folders/assignments", "PUT", { slug: board, folderId: folder.id });
    for (const slug of [broken, board]) assert.equal((await pin(ann, slug)).status, 200);
    await pin(ben, plain);
    // Both have the same public artifact, and only Ben pins it.
    const shared = await publish(ann, "Open handbook", picture("#7a3fb0"));
    assert.equal((await call(ann, `/api/v1/artifacts/${shared}/main-sharing`, "PUT", { action: "custom", policy: { audience: "login", comments: false }, expectedRevision: 0 })).status, 200);
    assert.equal((await pin(ben, shared)).status, 200, "a colleague can open it");

    await t.test("icons, and the letter where there is none", async () => {
      await home(ann); await home(ben);
      assert.deepEqual(new Set(await pins(ann)), new Set(["Team board", "Launch plan with a very long name that does not fit into the sidebar"]));
      assert.deepEqual(new Set(await pins(ben)), new Set(["Ben's notes", "Open handbook"]));
      assert.match(await icon(ann, board) as string, new RegExp(`^${mount}/api/icons/${board}\\?v=`));
      assert.equal(await icon(ann, broken), "L", "a file that cannot be drawn");
      assert.equal(await icon(ben, plain), "B");
      const first = await icon(ben, shared) as string;
      await publish(ann, "Open handbook", picture("#c2410c"), shared);
      await home(ben);
      assert.notEqual(await icon(ben, shared), first, "a new version has a new address");
      assert.deepEqual(await ann.$$eval("#feed-pins .ds-nav-item", rows => rows.map(row => (row as HTMLElement).scrollWidth <= (row as HTMLElement).clientWidth)), [true, true]);
      await shoot(ann, "wide-light");
    });

    await t.test("a pinned artifact opens itself, and Back returns", async () => {
      await ann.click(`[data-pinned-artifact="${board}"]`);
      await ann.waitForFunction(path => location.pathname === path, {}, `${mount}/s/${board}`);
      await ann.goBack();
      await ann.waitForSelector(`[data-pinned-artifact="${board}"]`);
      assert.equal(new URL(ann.url()).pathname.replace(/\/$/, ""), mount);
    });

    await t.test("collections have a page, and a pin for this account only", async () => {
      await ann.click("#feed-collections");
      // The library shows collections too, so the address comes first.
      await ann.waitForFunction(() => new URL(location.href).searchParams.get("scope") === "collections" && document.querySelector("[data-feed-scope=collections]"));
      await ann.waitForSelector("[data-collection-id]");
      assert.deepEqual((await ann.$$eval("[data-collection-id]", cards => cards.map(card => [".ds-card-title", ".ds-card-meta"].map(part => card.querySelector(part)!.textContent!.split(" · ")[0]).join(": ")))).sort(),
        ["Customer interviews: 0 artifacts", "Fixture folder: 1 artifact", "Quarterly reviews: 1 artifact"]);
      const sent = await ann.evaluate(async address => (await (await fetch(address)).json()).entries.map(({ id }: { id: string }) => id), mount + "/api/v1/feed?entries=collections");
      const inOrder = await ann.$$eval("[data-collection-id]", cards => cards.map(card => (card as HTMLElement).dataset.collectionId));
      assert.deepEqual(inOrder, sent, "in the order of the server");
      assert.notDeepEqual(inOrder, (await ann.evaluate(async address => (await (await fetch(address)).json()).folders.folders.map(({ id }: { id: string }) => id), mount + "/api/v1/feed")), "which is not that of an older one");
      await ann.click(`[data-collection-id="${folder.id}"] button[aria-label="Collection actions"]`);
      await ann.locator('::-p-aria([name="Pin to sidebar"][role="menuitem"])').click();
      const row = `#feed-pins [data-folder-id="${folder.id}"]`;
      await ann.waitForSelector(row);
      await shoot(ann, "collections-light");
      await ann.waitForSelector("[role=menu]", { hidden: true });
      await ann.click(row);
      await ann.waitForSelector(row + "[aria-current=true]");
      assert.equal(await ann.$eval("h1", title => title.textContent), "Quarterly reviews");
      assert.deepEqual(await ann.$$eval("[data-artifact-id]", items => items.map(item => (item as HTMLElement).dataset.artifactId)), [board]);
      await ann.reload();
      await ann.waitForSelector(row + "[aria-current=true]");
      const kept = await ann.evaluate(() => localStorage.getItem("reslope:pinned-folders"));
      assert.ok(!kept!.includes("Quarterly"), "the browser keeps no name");
      await ann.goto(publicUrl + "/account");
      await ann.waitForSelector(row);
      assert.deepEqual(new Set(await pins(ann)), new Set(["Team board", "Launch plan with a very long name that does not fit into the sidebar"]), "the same beside the settings");
      // Ben signs in to the same browser: nothing of Ann's is there.
      const next = await ben.browserContext().newPage();
      await openPage(next, publicUrl + "/api/v1/auth/me");
      await next.evaluate(kept => localStorage.setItem("reslope:pinned-folders", kept!), kept);
      await home(next);
      await next.waitForSelector("#feed-pins");
      assert.equal(await next.$("#feed-pins [data-folder-id]"), null);
      await next.close();
    });

    await t.test("losing access takes the pin away, and signing out everything", async () => {
      await icon(ben, shared);
      const address = await ben.$eval(`[data-pinned-artifact="${shared}"] img`, image => (image as HTMLImageElement).src);
      const main = (await call(ann, `/api/v1/artifacts/${shared}/main-sharing`)).data;
      assert.equal((await call(ann, `/api/v1/artifacts/${shared}/main-sharing`, "PUT", { action: "custom", policy: { audience: "private", comments: false }, expectedRevision: main.revision })).status, 200);
      // The open library asks again by itself. The browser still has the picture, so the row must go.
      await ben.evaluate(() => window.dispatchEvent(new Event("reslope:library-changed")));
      await ben.waitForSelector(`[data-pinned-artifact="${shared}"]`, { hidden: true });
      assert.equal(await ben.$(`img[src*="${shared}"]`), null);
      await home(ben);
      assert.deepEqual(await pins(ben), ["Ben's notes"]);
      assert.equal(await ben.evaluate(async url => (await fetch(url, { cache: "reload" })).status, address), 404);
      await call(ben, "/api/v1/auth/logout", "POST");
      await home(ben).catch(() => undefined);
      assert.doesNotMatch(await ben.content(), /Ben's notes|Open handbook/);
    });

    await t.test("rows open the templates and the inbox, also with the keyboard", async () => {
      await home(ann);
      const heading = (name: string) => ann.waitForSelector(`main ::-p-aria([name="${name}"][role="heading"])`, { visible: true });
      await ann.focus("#feed-inbox");
      await ann.keyboard.press("Enter");
      await heading("Inbox");
      await ann.waitForSelector("#feed-inbox[aria-current=true]");
      await ann.goBack();
      await heading("All artifacts");
      await ann.focus("#feed-templates");
      await ann.keyboard.press("Enter");
      await heading("Templates");
      await ann.waitForSelector("#feed-templates[aria-current=true]");
      await ann.goBack();
      await heading("All artifacts");
      await ann.goto(publicUrl + "/account");
      await ann.waitForSelector("#feed-templates");
      await ann.click("#feed-templates");
      await heading("Templates");
      await ann.goBack();
      await ann.waitForFunction(path => location.pathname === path && !location.hash, {}, mount + "/account");
    });

    await t.test("a phone has the layout of the phone app", async () => {
      await ann.setViewport(narrow);
      await home(ann);
      await shoot(ann, "phone-closed");
      await ann.tap("[aria-controls=feed-filters]");
      await ann.waitForFunction(() => document.querySelector("#feed-filters")!.getBoundingClientRect().left === 0);
      assert.equal(await ann.$("#feed-filters input"), null);
      await icon(ann, board);
      await shoot(ann, "phone-drawer");
      await ann.tap("#feed-filters button[aria-label=Account]");
      await ann.waitForSelector("[role=menu]");
      await shoot(ann, "phone-account");
      await ann.keyboard.press("Escape");
      await ann.waitForSelector("[role=menu]", { hidden: true });
      await ann.tap(".app-side-tools button");
      await ann.waitForFunction(() => document.activeElement?.matches(".app-search input"));
      await ann.keyboard.type("board");
      await ann.waitForFunction(() => new URL(location.href).searchParams.get("q") === "board" && document.querySelectorAll("[data-artifact-id]").length > 0);
      assert.equal(await ann.evaluate(() => document.activeElement?.matches(".app-search input")), true, "the results leave the keyboard open");
      await shoot(ann, "phone-search");
      // Still with touch: the browser loads the page again when that changes.
      await ann.setViewport({ ...narrow, ...wide });
      await ann.waitForFunction(() => document.activeElement?.matches("#feed-filters input") && (document.activeElement as HTMLInputElement).value === "board");
      await ann.evaluate(() => localStorage.setItem("reslope:theme", "dark"));
      await home(ann);
      await icon(ann, board);
      await shoot(ann, "wide-dark");
      await ann.setViewport(narrow);
      await ann.waitForFunction(() => document.querySelector("#feed-filters")!.getBoundingClientRect().right <= 0);
      await ann.tap("[aria-controls=feed-filters]");
      await ann.waitForFunction(() => document.querySelector("#feed-filters")!.getBoundingClientRect().left === 0);
      await shoot(ann, "phone-drawer-dark");
    });
  });
}
