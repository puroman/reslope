import assert from "node:assert/strict";
import test from "node:test";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import type { Page } from "puppeteer-core";
import { createArtifactClient } from "@reslope/client";
import { openChromium, openReaderMore, readerItem } from "./chromium.mts";
import { startFixtureApi, startWeb } from "./fixtures.mts";

const workspace = { workspaceId: "team", workspaceName: "Product", canPublishWorkspace: true };
const example = {
  id: "builtin-crm", scope: "builtin", title: "Sales pipeline", description: "Track opportunities from first contact to close.",
  kind: "single", aliases: ["pipeline"], capabilities: ["filters"], matches: [], canManage: false, versionId: "v1",
  instructions: "Replace the sample accounts with your own.", files: ["index.html"], entry: "index.html", fileCount: 1, byteSize: 4096,
};

/** From the sidebar, which is a drawer in a narrow window. */
async function openTemplates(page: Page) {
  if (await page.$eval("#feed-filters", rail => rail.hasAttribute("inert"))) await page.locator(".app-toggle [aria-controls=feed-filters]").click();
  await page.locator("#feed-templates").click();
}

test("the template client keeps the prefix, account, workspace and search filters and rejects unsafe targets", async () => {
  let target = "", sent: RequestInit = {};
  const client = createArtifactClient({ baseUrl: "https://example.test/base", fetch: (async (url, init) => {
    target = String(url);
    sent = init!;
    return Response.json({ ...workspace, templates: [example], total: 1 });
  }) as typeof fetch });
  assert.equal(await client.hasFeature({ displayName: "Old" }, "template-library"), false);
  const list = await client.templates.list({ q: "Q&A", scope: "workspace", kind: "single", capability: "forms", limit: 6, offset: 12 },
    { credential: { bearer: "account" }, workspaceId: "team" });
  assert.equal(list.templates[0].id, example.id);
  const url = new URL(target);
  assert.equal(url.pathname, "/base/api/v1/templates");
  assert.deepEqual(Object.fromEntries(url.searchParams), { q: "Q&A", scope: "workspace", kind: "single", capability: "forms", limit: "6", offset: "12" });
  assert.equal(sent.redirect, "error");
  assert.equal(new Headers(sent.headers).get("authorization"), "Bearer account");
  assert.equal(new Headers(sent.headers).get("x-artifact-tenant"), "team");
  await assert.rejects(async () => client.templates.remove(".."));
  await assert.rejects(async () => client.templates.source("../accounts"));
  assert.equal(target, url.href);
});

const titles = [
  ["slide-deck", "Quarterly review", "Present the highlights, results and next steps in a slide deck."],
  ["report", "Research report", "Turn field notes into a report with findings and recommendations."],
  ["project-tracker", "Project tracker", "Plan a launch, assign tasks and see what is blocked."],
  ["kpi-dashboard", "KPI dashboard", "Explore revenue, retention and activity by segment."],
  ["erm", "Risk register", "Assess exposure and assign a mitigation plan to each risk."],
  ["erp", "Operations planner", "Connect stock, orders and purchasing in one place."],
  ["meeting-notes", "Meeting notes", "Record decisions, owners and follow-up dates."],
];

for (const phone of [false, true]) test(`template library, private copy and owner controls on ${phone ? "phone" : "desktop"}`, { timeout: 60_000 }, async t => {
  const api = await startFixtureApi(t, { readerFixture: true, templateLibrary: true });
  api.routeWeb(await startWeb(t, api.apiUrl, { publicUrl: api.apiUrl }));
  const browser = await openChromium(t);
  await browser.defaultBrowserContext().setCookie({ name: "reslope_session", value: "member", domain: "127.0.0.1" });
  const page = await browser.newPage();
  page.setDefaultTimeout(6000);
  const errors: unknown[] = [];
  page.on("pageerror", error => errors.push(String(error)));
  await page.setViewport(phone ? { width: 390, height: 844, isMobile: true, hasTouch: true } : { width: 1440, height: 900 });
  await page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "light" }]);
  const shot = async (name: string) => {
    if (!process.env.TEMPLATE_SHOTS) return;
    await page.evaluate(async () => { await document.fonts.ready; });
    await new Promise(resolve => setTimeout(resolve, 350));
    await page.screenshot({ path: `${process.env.TEMPLATE_SHOTS}/${phone ? "phone" : "desktop"}-${name}.png` });
  };
  let own = { ...example, title: "Launch plan", id: "tpl-personal", canManage: true, scope: "personal", sourceSlug: "q3",
    description: "Coordinate releases and follow up with the launch team.", instructions: "Replace the dates.", previewHtml: "<p>Untrusted upload</p>" };
  const shared = { ...own, id: "tpl-workspace", title: "Team launch plan", scope: "workspace" };
  let removed = false, permitted = true;
  const workspaces = [{ workspaceId: "team", workspaceName: "Product" }, { workspaceId: "second", workspaceName: "Sales" }];
  let uploaded: URL | undefined;
  const writes: { method: string; body: Record<string, string>; workspace?: string }[] = [];
  const preview = process.env.TEMPLATE_PREVIEW && await readFile(process.env.TEMPLATE_PREVIEW, "utf8");
  const cards = [example, ...titles.map(([id, title, description]) => ({ ...example, id: "builtin-" + id, title, description }))];
  await page.setRequestInterception(true);
  page.on("request", request => {
    const url = new URL(request.url());
    if (url.pathname === "/api/v1/me/sharing/preferences") return request.respond({ contentType: "application/json", body: JSON.stringify({
      tenants: [], defaultTenant: { id: "team", name: "Product", disabledAt: null },
    }) });
    if (url.pathname === "/api/v1/me/sharing/scopes") return request.respond({ contentType: "application/json", body: JSON.stringify({
      enabled: true, policy: { audience: "public", comments: true },
    }) });
    if (url.pathname === "/api/v1/artifacts" && request.method() === "POST") { uploaded = url; return request.respond({ contentType: "application/json", body: JSON.stringify({ slug: "q3" }) }); }
    if (!url.pathname.startsWith("/api/v1/templates")) return request.continue();
    const method = request.method(), route = url.pathname.slice("/api/v1/templates".length);
    const reply = (data: unknown, status = 200) => request.respond({ status, contentType: "application/json", body: JSON.stringify(data) });
    if (method === "GET") {
      if (route.startsWith("/source/")) return reply({ ...own, ...workspace, canPublishWorkspace: permitted, id: "", sourceSlug: route.split("/").at(-1), versionId: "ver-current", title: "Pricing and plans",
        files: ["index.html", "data/sales.csv", "plan\u202ecsv.exe"], fileCount: 3 });
      if (route === "/" + own.id) return reply(own);
      if (route === "/" + shared.id) return reply(shared);
      if (route) return reply({ ...example, previewHtml: preview || '<style>body{font:16px system-ui;background:#f7f8f6;margin:24px;color:#20413a}article{background:white;padding:16px;border-radius:12px;margin-bottom:10px}</style><h2>Sales pipeline</h2><article>Northwind · $28,000</article><article>Vista · $14,000</article><article>Canopy · $8,000</article>' });
      if (request.headers()["x-artifact-tenant"] === "second") return reply({ ...workspace, ...workspaces[1], workspaces, total: 0, templates: [] });
      const scope = url.searchParams.get("scope"), q = url.searchParams.get("q");
      const templates = [...cards, own, ...removed ? [] : [shared]].filter(card => (!scope || card.scope === scope) && (!q || q === "track sales" && card.id === example.id));
      return reply({ ...workspace, workspaces, total: templates.length, templates: templates.map(card => ({ ...card, matches: q ? ["sales", "opportunities"] : [] })) });
    }
    const body = JSON.parse(request.postData() || "{}");
    writes.push({ method, body, workspace: request.headers()["x-artifact-tenant"] });
    if (route.endsWith("/use")) return writes.length === 1 ? reply({}, 503) : reply({ slug: "q3", title: example.title, versionId: "ver-current", templateId: example.id, url: "https://example.invalid" });
    if (method === "DELETE") { removed = true; return reply({ ok: true, grantRetained: true }); }
    if (method === "PATCH") own = { ...own, ...body };
    return reply(own);
  });
  const button = (name: string) => page.locator(`::-p-aria([name="${name}"][role="button"])`);
  const link = (name: string) => page.locator(`main ::-p-aria([name="${name}"][role="link"])`);
  const only = async (scope: string) => {
    await button("Display").click();
    await page.locator(`::-p-aria([name="${scope}"][role="menuitemradio"])`).click();
  };
  const see = (text: string) => page.waitForSelector(`::-p-text(${text})`, { visible: true });
  await page.goto(api.apiUrl + "/");
  await page.waitForSelector("#feed-inbox");
  await shot("home");
  await openTemplates(page);
  await see("Sales pipeline");
  await shot("library");
  const picker = 'select[aria-label="Choose workspace"]';
  await page.select(picker, "second");
  await see("No templates found");
  assert.equal(await page.$('::-p-aria([name="Show all templates"][role="button"])'), null);
  await shot("workspace-list");
  await page.select(picker, "team");
  await see("Sales pipeline");
  assert.equal(await page.$eval('main a[aria-label="Launch plan"]', link => link.getAttribute("href")), "/#templates", "an older server knows no address of one template");
  await link("Sales pipeline").click();
  const frame = await page.waitForSelector('iframe[srcdoc]');
  assert.equal(await frame!.evaluate(el => el.getAttribute("sandbox")), "");
  assert.match(await frame!.evaluate(el => el.getAttribute("srcdoc")!), /default-src 'none'/);
  await shot("detail");
  await button("Create private copy").click();
  await see("Try again");
  await shot("retry");
  await button("Create private copy").click();
  await page.waitForSelector(".fs-viewer");
  assert.equal(new URL(page.url()).pathname, "/s/q3");
  assert.match(writes[0].body.requestId, /^[a-zA-Z0-9_-]{8,100}$/);
  assert.deepEqual(writes[1], writes[0]);
  assert.equal(writes[0].workspace, "team");
  await openReaderMore(page);
  await shot("reader-menu");
  await page.locator(readerItem("Save as template")).click();
  await see("data/sales.csv");
  const inventory = await page.$eval('ul[aria-label="Included files"]', el => el.textContent);
  assert.doesNotMatch(inventory, /\u202e/);
  assert.match(inventory, /hidden or unusual characters/);
  assert.ok(inventory.includes("plan\\u{202e}csv.exe"));
  await shot("save");
  assert.equal(await page.$eval('[role="dialog"] input[type=checkbox]', el => (el as HTMLInputElement).checked), false);
  await page.locator('[role="dialog"] input[type=checkbox]').click();
  await page.locator('::-p-aria([name="Workspace"][role="radio"])').click();
  assert.equal(await page.$eval('[role="dialog"] input[type=checkbox]', el => (el as HTMLInputElement).checked), false);
  await page.locator('[role="dialog"] input[type=checkbox]').click();
  assert.ok(await page.$eval('[role="dialog"] input[type=checkbox]', el =>
    el.closest("label")!.getBoundingClientRect().bottom <= el.closest('[role="dialog"]')!.querySelector("footer")!.getBoundingClientRect().top));
  await shot("workspace");
  await button("Save template").click();
  await page.waitForSelector('::-p-aria([name="Save as template"][role="dialog"])', { hidden: true });
  assert.equal(writes[2].workspace, "team");
  assert.equal(writes[2].body.slug, "q3");
  assert.equal(writes[2].body.scope, "workspace");
  assert.equal(writes[2].body.versionId, "ver-current");
  assert.equal(writes[2].body.confirmFiles, true);
  permitted = false;
  await page.goto(api.apiUrl + "/");
  await button("Actions for Team planning notes").click();
  await shot("card-menu");
  await page.locator(readerItem("Save as template")).click();
  await see("data/sales.csv");
  assert.equal(await page.$('[role="dialog"] [role="radio"]'), null);
  await page.keyboard.press("Escape");
  await openTemplates(page);
  await only("Personal");
  await page.waitForSelector('main a[aria-label="Sales pipeline"]', { hidden: true });
  await shot("personal");
  await link("Launch plan").click();
  await see("Replace the dates.");
  assert.equal(await page.$("iframe[srcdoc]"), null);
  await shot("manage");
  await button("Edit template").click();
  await page.locator('input[name="title"]').fill("New release");
  await shot("edit");
  await button("Cancel").click();
  await page.waitForSelector('[role="alertdialog"]');
  await shot("discard");
  await button("Keep editing").click();
  await page.waitForSelector('[role="alertdialog"]', { hidden: true });
  assert.equal(await page.$eval('input[name="title"]', el => (el as HTMLInputElement).value), "New release");
  await button("Save changes").click();
  await see("New release");
  await button("Remove template").click();
  await page.waitForSelector('[role="alertdialog"]');
  const notice = await page.$eval('[role="alertdialog"]', el => el.textContent);
  assert.match(notice, /personal library/);
  assert.doesNotMatch(notice, /Workspace access/);
  await shot("remove");
  await button("Cancel").click();
  await page.waitForSelector('[role="alertdialog"]', { hidden: true });
  assert.equal(removed, false);
  await link("Templates").click();
  await only("Workspace");
  await link("Team launch plan").click();
  await button("Remove template").click();
  await see("Workspace access to the snapshot ends");
  await shot("remove-workspace");
  await page.locator('[role="alertdialog"] ::-p-aria([name="Remove"][role="button"])').click();
  await see("No templates found");
  assert.equal(removed, true);
  await see("Review its sharing settings");
  await shot("retained");
  assert.equal(await page.$(".ds-toast"), null);
  assert.equal(writes[3].body.title, "New release");
  assert.equal(writes[3].method, "PATCH");
  await button("Add template").click();
  await see("Upload a file");
  await shot("add");
  const directory = await mkdtemp(join(tmpdir(), "job."));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const path = join(directory, "plan.html");
  await writeFile(path, "<h1>Plan</h1>");
  const chooser = page.waitForFileChooser();
  await button("Upload a file").click();
  await (await chooser).accept([path]);
  await see("Upload this file?");
  await see("Only you and administrators");
  await shot("upload");
  await page.locator('[role="dialog"] ::-p-aria([name="Upload"][role="button"])').click();
  await see("data/sales.csv");
  await shot("uploaded");
  assert.equal(uploaded?.search, "?start=private");
  assert.equal(new URL(page.url()).pathname, "/s/q3");
  assert.equal(writes.length, 5, "Uploading alone never saves a template");
  // On a phone Save stands where Upload was, and for half a second a press there counts as the second one of a double tap.
  await page.evaluate(() => new Promise(resolve => setTimeout(resolve, 500)));
  await page.locator('[role="dialog"] input[type=checkbox]').click();
  await button("Save template").click();
  await page.waitForSelector('::-p-aria([name="Save as template"][role="dialog"])', { hidden: true });
  assert.equal(writes[5].body.scope, "personal");
  // The search of the library finds templates too.
  await page.goto(api.apiUrl + "/?q=track+sales");
  await link("Sales pipeline").click();
  await page.waitForSelector("iframe[srcdoc]");
  await page.goBack();
  await page.waitForFunction(() => location.search === "?q=track+sales" && !document.querySelector("iframe[srcdoc]"));
  assert.deepEqual(errors, []);
});

test("a saved template has a picture, an author, a date and an address that opens it from any workspace", { timeout: 60_000 }, async t => {
  const api = await startFixtureApi(t, { readerFixture: true, templateLibrary: "records" });
  api.routeWeb(await startWeb(t, api.apiUrl, { publicUrl: api.apiUrl }));
  const browser = await openChromium(t);
  const cookie = { name: "reslope_session", value: "member", domain: "127.0.0.1" };
  await browser.defaultBrowserContext().setCookie(cookie);
  const page = await browser.newPage();
  page.setDefaultTimeout(6000);
  await page.setViewport({ width: 1440, height: 900 });
  const base = { ...example, scope: "workspace", canManage: true, authorName: "Ada Park", versionCreatedAt: Date.now() - 3 * 86_400_000 };
  const pictured = { ...base, id: "tpl-pictured", title: "Launch plan", sourceSlug: "q3", thumbnailVersion: "ver-1" };
  const plain = { ...base, id: "tpl-plain", title: "Field notes", sourceSlug: "notes", authorName: undefined };
  const away = { ...base, id: "tpl-away", title: "Sales kit", sourceSlug: "kit" };
  const asked: string[] = [], picture = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
  await page.setRequestInterception(true);
  page.on("request", request => {
    const { pathname, search } = new URL(request.url());
    if (pathname.startsWith("/api/thumbnails/")) { asked.push(pathname + search); return void request.respond({ contentType: "image/png", body: picture }); }
    if (!pathname.startsWith("/api/v1/templates")) return void request.continue();
    const id = pathname.slice("/api/v1/templates/".length), tenant = request.headers()["x-artifact-tenant"], method = request.method();
    asked.push([method, id || "list", tenant ?? "any"].join(" "));
    const reply = (data: unknown, status = 200) => void request.respond({ status, contentType: "application/json", body: JSON.stringify(data) });
    if (!id) return reply({ ...workspace, total: 3, templates: [example, pictured, plain] });
    const found = [example, pictured, plain, away].find(item => id.startsWith(item.id)), home = found === away ? "sales" : "team";
    // As on the server, a header names the only workspace that is looked in.
    if (!found || tenant && tenant !== home) return reply({ error: "Not found" }, 404);
    return reply(method === "PATCH" ? { ...found, ...JSON.parse(request.postData()!), workspaceId: home } : { ...found, workspaceId: home, workspaceName: home });
  });
  const see = (text: string) => page.waitForSelector(`main ::-p-text(${text})`, { visible: true });
  const card = (title: string) => page.$eval(`main .ds-card:has(a[aria-label="${title}"])`, element => ({ href: element.querySelector("a")!.getAttribute("href"),
    words: element.querySelector(".ds-card-meta")!.textContent, picture: element.querySelector("img")?.getAttribute("src"), drawn: Boolean(element.querySelector("svg[viewBox='0 0 240 108']")) }));
  await page.goto(api.apiUrl + "/");
  await openTemplates(page);
  await see("Launch plan");
  const launch = await card("Launch plan"), notes = await card("Field notes"), builtin = await card("Sales pipeline");
  assert.deepEqual([launch.href, launch.picture], ["/#templates/tpl-pictured", "/api/thumbnails/q3?v=ver-1"]);
  assert.match(launch.words!, /^Workspace · Ada Park · 3 days ago/);
  assert.deepEqual([notes.picture, notes.drawn], [undefined, true], "a template without a picture keeps the drawing");
  assert.match(notes.words!, /^Workspace · 3 days ago/, "nobody is named instead");
  assert.match(builtin.words!, /^Built-in · Track opportunities/);

  await page.locator('main a[aria-label="Launch plan"]').click();
  const large = "[data-template-picture] img";
  await page.waitForSelector(large);
  await see("Workspace · Ada Park · 3 days ago");
  assert.equal(new URL(page.url()).hash, "#templates/tpl-pictured");
  assert.equal(await page.$eval(large, image => image.getAttribute("src")), "/api/thumbnails/q3?v=ver-1");
  assert.equal(asked.findLast(line => line.startsWith("GET")), "GET tpl-pictured team");
  await page.reload();
  await page.waitForSelector(large);
  await page.goBack();
  await see("Field notes");
  assert.equal(new URL(page.url()).hash, "#templates");

  // Somebody else opens the address, and the template is in another of their workspaces.
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(String(error)));
  await page.goto("about:blank");
  await page.goto(api.apiUrl + "/#templates/tpl-away");
  await see("Sales kit");
  assert.equal(asked.findLast(line => line.includes("tpl-away")), "GET tpl-away any");
  await page.locator('::-p-aria([name="Edit template"][role="button"])').click();
  await page.locator('input[name="title"]').fill("Sales kit 2");
  await page.locator('::-p-aria([name="Save changes"][role="button"])').click();
  await see("Sales kit 2");
  assert.equal(asked.findLast(line => line.includes("tpl-away")), "PATCH tpl-away sales", "what follows goes to the workspace of the answer");
  await page.goto("about:blank");
  await page.goto(api.apiUrl + "/#templates/tpl-gone");
  await see("no longer available");
  assert.deepEqual([errors, await page.$("#web-state")], [[], null], "the page of the server is taken over, not drawn anew");

  // Without a session the address goes through the sign-in.
  const context = browser.defaultBrowserContext();
  await context.deleteCookie(...await context.cookies());
  await page.goto("about:blank");
  await page.goto(api.apiUrl + "/#templates/tpl-away");
  await page.waitForFunction(() => [...document.querySelectorAll<HTMLAnchorElement>("a[href*='return_to']")].some(link => new URL(link.href).searchParams.get("return_to") === "/#templates/tpl-away"));
});

test("servers without the feature keep the upload and reader controls unchanged", { timeout: 30_000 }, async t => {
  const api = await startFixtureApi(t, { readerFixture: true });
  api.routeWeb(await startWeb(t, api.apiUrl, { publicUrl: api.apiUrl }));
  const browser = await openChromium(t);
  await browser.defaultBrowserContext().setCookie({ name: "reslope_session", value: "member", domain: "127.0.0.1" });
  const page = await browser.newPage();
  page.setDefaultTimeout(6000);
  await page.goto(api.apiUrl + "/");
  await page.waitForSelector(".home-upload-trigger");
  assert.equal(await page.$("#feed-templates"), null);
  await page.goto(api.apiUrl + "/s/q3");
  await openReaderMore(page);
  assert.doesNotMatch(await page.$eval('[role="menu"]', el => el.textContent), /Save as template/);
});

test("a source review fails closed on the wrong workspace, artifact or an incomplete file list", async () => {
  const source = { ...example, ...workspace, scope: "personal", id: "", sourceSlug: "plan" };
  let reply = source;
  const { templates } = createArtifactClient({ baseUrl: "https://example.test/", fetch: (async () => Response.json(reply)) as typeof fetch });
  const options = { workspaceId: "team" };
  await assert.rejects(templates.source("plan", { workspaceId: "another" }));
  await assert.rejects(templates.source("other", options));
  reply = { ...source, fileCount: 2 };
  await assert.rejects(templates.source("plan", options));
  reply = source;
  assert.deepEqual((await templates.source("plan", options)).files, ["index.html"]);
});

test("adding a template cannot upload to a server without private insertion", { timeout: 30_000 }, async t => {
  const api = await startFixtureApi(t, { templateLibrary: "existing" });
  api.routeWeb(await startWeb(t, api.apiUrl, { publicUrl: api.apiUrl }));
  const browser = await openChromium(t);
  await browser.defaultBrowserContext().setCookie({ name: "reslope_session", value: "member", domain: "127.0.0.1" });
  const page = await browser.newPage();
  page.setDefaultTimeout(6000);
  await page.setRequestInterception(true);
  page.on("request", request => new URL(request.url()).pathname === "/api/v1/templates"
    ? request.respond({ contentType: "application/json", body: JSON.stringify({ ...workspace, templates: [], total: 0 }) })
    : request.continue());
  await page.goto(api.apiUrl + "/");
  await openTemplates(page);
  await page.locator('::-p-aria([name="Add template"][role="button"])').click();
  await page.waitForSelector("::-p-text(guarantee a private upload)", { visible: true });
  assert.equal(await page.$('::-p-aria([name="Upload a file"][role="button"])'), null);
});

test("an installation administrator can hide and restore built-in templates", { timeout: 60_000 }, async t => {
  const api = await startFixtureApi(t, { readerFixture: true, templateLibrary: true });
  api.routeWeb(await startWeb(t, api.apiUrl, { publicUrl: api.apiUrl }));
  const browser = await openChromium(t);
  await browser.defaultBrowserContext().setCookie({ name: "reslope_session", value: "admin", domain: "127.0.0.1" });
  const page = await browser.newPage();
  page.setDefaultTimeout(8000);
  let enabled = true;
  await page.setRequestInterception(true);
  page.on("request", request => {
    const path = new URL(request.url()).pathname;
    const reply = (data: unknown) => request.respond({ contentType: "application/json", body: JSON.stringify(data) });
    if (path === "/api/v1/templates") return reply({ ...workspace, builtinTemplates: enabled, templates: enabled ? [example] : [], total: Number(enabled) });
    if (path !== "/api/v1/admin/settings") return request.continue();
    assert.equal(request.method(), "PUT");
    assert.deepEqual(JSON.parse(request.postData()!), { values: { builtinTemplates: enabled ? "off" : "on" } });
    enabled = !enabled;
    return reply({ changed: ["builtinTemplates"] });
  });
  await page.goto(api.apiUrl + "/");
  await page.waitForSelector("#feed-inbox");
  await openTemplates(page);
  const click = (name: string) => page.locator(`::-p-aria([name="${name}"][role="button"])`).click();
  const choose = async (name: string) => { await click("Display"); await page.locator(`::-p-aria([name="${name}"][role="menuitem"])`).click(); };
  await choose("Hide built-in templates");
  await click("Hide templates");
  await page.waitForSelector("::-p-text(No templates found)");
  await choose("Show built-in templates");
  await click("Show templates");
  await page.waitForSelector("::-p-text(Sales pipeline)");
});
