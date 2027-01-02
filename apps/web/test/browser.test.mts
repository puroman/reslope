import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import type { ElementHandle, HTTPRequest } from "puppeteer-core";
import { frameOf, hideReader, chooseFilter, openChromium, openPlace, openReader, openReaderMore, readerItem, readerMenu, revealReader } from "./chromium.mts";
import { launchTemplate, startFixtureApi, startWeb } from "./fixtures.mts";

test("the Live panel connects and disconnects Google Docs through browser consent", { timeout: 30_000 }, async t => {
  const api = await startFixtureApi(t, { readerFixture: true, liveSetup: true });
  api.routeWeb(await startWeb(t, api.apiUrl, { publicUrl: api.apiUrl }));
  const browser = await openChromium(t);
  await browser.defaultBrowserContext().setCookie({ name: "reslope_session", value: "member", domain: "127.0.0.1" });
  const page = await browser.newPage();
  page.setDefaultTimeout(6_000);
  await page.setViewport({ width: 1440, height: 900 });
  await page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "light" }]);
  const reader = api.apiUrl + "/s/q3?panel=live";
  const connectors = api.apiUrl + "/api/v1/artifacts/q3/connectors";
  const declarationHash = "a".repeat(64);
  let state = "needs_key";
  let choice = "canceled";
  const consent = "https://accounts.google.com/o/oauth2/v2/auth";
  let consentRequests = 0;
  await page.setCacheEnabled(false);
  await page.setRequestInterception(true);
  page.on("request", request => {
    if (request.url() === connectors) {
      return request.respond({ contentType: "application/json", body: JSON.stringify({ declarationHash, connectors: [{
        name: "notes", state, host: "docs.googleapis.com", hint: null, lastResult: null, lastRunAt: null, stoppedReason: null,
        addedAt: state === "live" ? Date.now() : null,
        declaration: { type: "google_docs", every: "1h", requests: { notes: { documentId: "1privateDoc", into: "live/notes" } } },
      }] }) });
    }
    if (request.url() === connectors + "/notes/google") {
      assert.equal(request.method(), "POST");
      assert.deepEqual(JSON.parse(request.postData()!), { declarationHash });
      return request.respond({ contentType: "application/json", body: JSON.stringify({ authorizationUrl: consent + "?choice=" + choice }) });
    }
    if (request.url().startsWith(consent + "?")) {
      consentRequests++;
      if (choice === "connected") state = "live";
      return request.respond({ status: 303, headers: { location: reader + "&google_docs=" + choice, "cache-control": "no-store" } });
    }
    if (request.url() === connectors + "/notes/secret") {
      assert.equal(request.method(), "DELETE");
      state = "needs_key";
      return request.respond({ status: 204 });
    }
    return request.continue();
  });
  const action = (name: string) => page.locator(`::-p-aria(${name}[role="button"])`);
  const shot = (name: string) => process.env.GOOGLE_DOCS_SHOTS
    && page.screenshot({ path: `${process.env.GOOGLE_DOCS_SHOTS}-${name}.png` });
  await page.goto(reader);
  await page.waitForSelector(".reader-live-panel ::-p-text(1privateDoc)");
  await page.waitForSelector(".reader-live-panel ::-p-text(Everyone who can open this artifact)");
  assert.equal(await page.$(".reader-live-panel input[type=password]"), null);
  await shot("desktop-connect");
  await action("Connect Google").click();
  await page.waitForSelector(".reader-live-panel ::-p-text(Google authorization was canceled)");
  await shot("desktop-canceled");
  choice = "connected";
  await action("Connect Google").click();
  await page.waitForSelector(".reader-live-panel ::-p-text(Google connected. The first refresh is scheduled.)");
  await page.waitForSelector(".reader-live-panel [data-state=live]");
  assert.match(await page.$eval(".reader-live-panel", panel => panel.textContent), /Reconnect Google/);
  assert.equal(await page.$(".reader-live-panel input[type=password]"), null);
  assert.equal(consentRequests, 2);
  await page.setViewport({ width: 390, height: 844 });
  await shot("mobile-connected");
  await action("Disconnect Google").click();
  await page.waitForSelector('[role="alertdialog"], [role="dialog"]');
  await shot("mobile-disconnect");
  await page.locator(':is([role="alertdialog"], [role="dialog"]) ::-p-aria(Disconnect Google[role="button"])').click();
  await page.waitForSelector(".reader-live-panel ::-p-text(Google disconnected.)");
  await shot("mobile-disconnected");
});

test("keeps the buttons of the bar 44px apart under a finger", { timeout: 30_000 }, async t => {
  const api = await startFixtureApi(t);
  api.routeWeb(await startWeb(t, api.apiUrl, { publicUrl: api.apiUrl }));
  const browser = await openChromium(t);
  await browser.defaultBrowserContext().setCookie({ name: "reslope_session", value: "member", domain: "127.0.0.1" });
  const page = await browser.newPage();
  await page.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true });
  await page.goto(`${api.apiUrl}/?scope=owned&q=a`);
  await page.waitForSelector('.app-head [aria-label="Clear filters"]');
  const middles = await page.$$eval(".app-head button, .app-head .account-trigger", nodes => nodes.filter(node => node.checkVisibility())
    .map(node => { const { left, right } = node.getBoundingClientRect(); return (left + right) / 2; }).filter((middle, index, all) => all.indexOf(middle) === index));
  assert.ok(middles.length >= 3, `${middles}`);
  middles.slice(1).forEach((middle, index) => assert.ok(middle - middles[index]! >= 44, `${middles}`));
});

test("keeps the file chosen for upload when the bar becomes narrow", { timeout: 30_000 }, async t => {
  const api = await startFixtureApi(t);
  api.routeWeb(await startWeb(t, api.apiUrl, { publicUrl: api.apiUrl }));
  const browser = await openChromium(t);
  await browser.defaultBrowserContext().setCookie({ name: "reslope_session", value: "member", domain: "127.0.0.1" });
  const page = await browser.newPage();
  await page.setViewport({ width: 1440, height: 900 });
  assert.equal((await page.goto(api.apiUrl + "/?scope=owned"))!.status(), 200);
  const directory = await mkdtemp(join(tmpdir(), "artifact-web-upload-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const file = join(directory, "report.html");
  await writeFile(file, "<h1>Chosen page</h1>");
  const confirmation = '::-p-aria([name="Upload this file?"][role="dialog"])';

  await page.click('button[aria-controls="feed-filters"]');
  await page.waitForSelector('.app-shell[data-rail="closed"]');
  // Only the desktop app has these two in its own strip, and a mark that it reads.
  assert.deepEqual(await page.evaluate(() => {
    window.dispatchEvent(new Event("reslope:toggle-sidebar"));
    return [document.querySelectorAll("aside .app-brand, .app-toggle button[aria-controls=feed-filters]").length, document.documentElement.dataset.sidebar ?? null];
  }), [2, null]);
  await page.waitForSelector('.app-shell[data-rail="closed"]');
  const upload = '.app-head ::-p-aria([name="Upload"][role="button"])';
  const barButtons = () => page.$$eval(".app-head button", buttons => buttons.filter(button => button.checkVisibility()).map(button => button.textContent || button.getAttribute("aria-label")));
  const labels = await barButtons();
  assert.deepEqual(labels.slice(labels.indexOf("Display")).filter(label => ["Display", "Upload", "Select"].includes(label!)), ["Display", "Upload"]);
  const chooser = page.waitForFileChooser();
  await page.click(upload);
  await (await chooser).accept([file]);
  await page.waitForSelector(confirmation, { visible: true });

  await page.setViewport({ width: 390, height: 844 });
  await page.waitForSelector(confirmation, { visible: true });
  await page.locator('::-p-aria(Cancel[role="button"])').click();
  await page.waitForSelector(confirmation, { hidden: true });

  const phoneLabels = await barButtons();
  assert.ok(phoneLabels.includes("Upload") && phoneLabels.includes("Display"), phoneLabels.join());
  assert.equal(await page.$eval(".home-upload-trigger", button => button.getBoundingClientRect().width), 32, "a phone shows only the plus");
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 390);
  const phoneChooser = page.waitForFileChooser();
  await page.click(upload);
  await (await phoneChooser).cancel();
  await page.click(".lib-display");
  await page.locator('::-p-aria([name="Table"][role="menuitemradio"])').click();
  await page.waitForFunction(() => new URL(location.href).searchParams.get("view") === "list" || localStorage.length > 0);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 390);
});

for (const basePath of ["", "/team/artifacts"]) {
  test(`Chromium hydrates and navigates at ${basePath || "/"}`, { timeout: 30_000 }, async t => {
    const api = await startFixtureApi(t, { apiPath: basePath });
    api.routeWeb(await startWeb(t, api.apiUrl, { basePath, publicUrl: api.apiUrl }));
    const base = api.apiUrl;
    const origin = new URL(base).origin;
    const browser = await openChromium(t);

    const errors: any[] = [];
    const page = await browser.newPage();
    await page.setViewport({ width: 1280, height: 900 });
    await page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "light" }]);
    page.on("pageerror", error => { errors.push(String(error)); });
    page.on("console", message => {
      if (message.type() === "error" && !message.text().startsWith("Failed to load resource:")) {
        errors.push(message.text());
      }
    });
    await browser.defaultBrowserContext().setCookie({
      name: "reslope_session",
      value: "member",
      domain: new URL(origin).hostname,
    });

    async function heading(text: string) {
      await page.waitForFunction(expected => document.querySelector("h1")?.textContent === expected, {}, text);
    }

    assert.equal((await page.goto(base + "/"))!.status(), 200);
    await heading("My artifacts");
    await page.waitForFunction(() => document.documentElement.dataset.theme === (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light") && !document.getElementById("web-state"));
    assert.equal(await page.$eval("[data-result-count]", output => (output as HTMLElement).dataset.resultCount), "12");
    const places = () => page.$$eval("#feed-filters [id^=feed-scope]", items => items.map(item => item.textContent));
    assert.deepEqual(await places(), ["My artifacts", "Shared with you"], "the sidebar has no filter that nobody pinned");
    assert.equal((await page.$$eval("[data-artifact-id]", rows => rows.map(row => (row as HTMLElement).dataset.artifactId))).length, 12);
    await page.evaluate(() => { window.webDocument = "original"; });
    await page.evaluate(() => { localStorage.setItem("reslope:theme", "dark"); });
    await page.reload();
    await page.waitForFunction(() => document.documentElement.dataset.theme === "dark");
    assert.equal(await page.$eval('meta[name="theme-color"]', meta => meta.content), "#000000");
    assert.equal(await page.$eval("html", html => getComputedStyle(html).colorScheme), "dark");

    const beforePublic = api.requests.length;
    await page.goto(base + "/explore");
    await heading("Public");
    assert.equal(page.url(), base + (basePath ? "" : "/") + "?scope=public");
    assert.equal(await page.evaluate(() => window.webDocument), undefined);
    assert.ok(api.requests.length > beforePublic, "navigation fetched fresh HTTP data");
    assert.match(await page.$eval("main", main => main.textContent), /Public field guide/);
    assert.doesNotMatch(await page.content(), /Team planning notes|synthetic-private-user-id/);
    const thumbnail = await page.waitForSelector('main iframe[src*="__artifact_thumb=1"]');
    const thumbnailFrame = await frameOf(thumbnail);
    await thumbnailFrame.waitForFunction(() => document.body?.textContent.includes("Public field guide thumbnail"));

    await page.goBack();
    await heading("My artifacts");
    assert.equal(page.url(), base + "/");
    assert.equal(await page.evaluate(() => window.webDocument), undefined);
    await page.goForward();
    await heading("Public");
    assert.equal(page.url(), base + (basePath ? "" : "/") + "?scope=public");
    assert.equal(await page.evaluate(() => window.webDocument), undefined);

    assert.equal((await page.goto(base + "/?scope=public&lang=zh-CN"))!.status(), 200);
    await heading("Public");
    assert.equal(await page.$eval("html", html => html.lang), "en");
    await page.waitForFunction(() => document.documentElement.dataset.theme === "dark");
    assert.equal(await page.$eval("html", html => html.style.colorScheme), "dark");
    await page.click(".app-brand");
    await heading("My artifacts");
    await page.locator('#feed-filters [aria-label="Account"]').click();
    await page.waitForSelector(".auth-menu");
    assert.equal(await page.$(".auth-menu [aria-haspopup=menu]"), null);

    api.fail();
    await page.goto(base + "/?scope=public");
    await heading("Could not load this page");
    assert.equal(await page.$eval("main a", link => link.href), base + "/?scope=public");
    // It comes by itself once the server answers again.
    api.recover();
    await heading("Public");

    assert.equal((await page.goto(base + "/missing"))!.status(), 404);
    await heading("Page not found");
    await page.click("main a");
    await heading("My artifacts");
    assert.equal(page.url(), basePath ? base : base + "/");

    await page.goto(base + "/?scope=feed");
    await heading("All artifacts");
    assert.equal(await page.$eval(".lib-pager button:first-child", button => button.disabled), true);
    await page.click(".lib-pager button:last-child");
    await page.waitForFunction(() => (document.querySelector("[data-artifact-id]") as HTMLElement)?.dataset.artifactId === "team-13");
    assert.equal(new URL(page.url()).searchParams.get("page"), "1");
    assert.equal(await page.$eval(".lib-pager [aria-current=page]", el => el.textContent), "Page 2 of 2");
    assert.equal(await page.$eval(".lib-pager button:last-child", button => button.disabled), true);
    await page.goBack();
    await page.waitForFunction(() => (document.querySelector("[data-artifact-id]") as HTMLElement)?.dataset.artifactId === "team-a");
    await page.goto(base + "/?scope=feed&sort=title&page=1");
    await page.waitForSelector(".lib-pager button:first-child:not(:disabled)");
    await page.click(".lib-pager button:first-child");
    await page.waitForFunction(() => new URL(location.href).searchParams.get("page") === "0");
    assert.equal(new URL(page.url()).searchParams.get("sort"), "title");
    await page.goBack();
    await page.waitForFunction(() => new URL(location.href).searchParams.get("page") === "1");
    await page.waitForSelector(".lib-pager button:first-child:not(:disabled)");
    await page.click(".lib-display");
    await page.waitForSelector("[role=menuitemradio]");
    assert.deepEqual(await page.$$eval("[role=menuitemradio]", items => items.map(item => [item.textContent, item.ariaChecked])),
      [["Large grid", "false"], ["Small grid", "true"], ["Table", "false"], ["Recently updated", "false"], ["Title A–Z", "true"],
        ["My artifacts", "false"], ["Shared with you", "false"], ["All artifacts", "true"], ["Recent", "false"], ["Public", "false"]]);
    await page.keyboard.press("Escape");
    await page.goto(base + "/?scope=feed&sort=title&pageSize=24");
    await page.waitForFunction(() => document.querySelectorAll("[data-artifact-id]").length === 13);
    const updatedQuery = new URL(page.url()).searchParams;
    assert.equal(updatedQuery.has("page"), false);
    assert.equal(await page.$(".lib-pager"), null);
    await page.reload();
    await page.waitForFunction(() => document.querySelectorAll("[data-artifact-id]").length === 13);
    await page.goto(base + "/?q=no-such-artifact");
    await page.waitForFunction(() => (document.querySelector("[data-result-count]") as HTMLElement)?.dataset.resultCount === "0");
    assert.equal(await page.$(".lib-pager"), null);
    await page.goto(base + "/");
    await openPlace(page, "collab");
    await page.waitForFunction(() => (document.querySelector("[data-result-count]") as HTMLElement)?.dataset.resultCount === "1");
    assert.equal(new URL(page.url()).searchParams.get("scope"), "collab");
    assert.equal(await page.$eval("[data-artifact-id]", row => (row as HTMLElement).dataset.artifactId), "team-13");
    await chooseFilter(page, "project:alpha", true);
    await heading("Shared with you, project:alpha");
    assert.equal(new URL(page.url()).search, "?scope=collab&tag=project%3Aalpha", "filters add up");
    const row = "#feed-pins [data-filter]";
    assert.equal(await page.$(row), null);
    await page.click('.app-head [aria-label="Pin to sidebar"]');
    await page.waitForSelector(row + "[aria-current=true]");
    await page.click('.app-head [aria-label="Clear filters"]');
    await heading("Shared with you");
    assert.equal(new URL(page.url()).search, "?scope=collab", "a place of the sidebar stays open");
    await page.click(row);
    await heading("Shared with you, project:alpha");
    await page.click('.app-head [aria-label="Unpin from sidebar"]');
    await page.waitForFunction(row => !document.querySelector(row), {}, row);
    await chooseFilter(page, "All artifacts");
    await heading("project:alpha");
    await chooseFilter(page, "My artifacts");
    await heading("My artifacts, project:alpha");
    await page.goto(base + "/?scope=collections&tag=project:alpha");
    await heading("Collections, project:alpha");
    assert.equal(await page.$("[data-collection-id]"), null, "the collection of the fixture has no tag");
    await page.goto(base + "/?tag=project:alpha&tag=format:report&kind=single");
    await heading("project:alpha, format:report, filtered");
    assert.equal(await page.$('.app-head [aria-label="Pin to sidebar"]'), null, "an old address opens, and what has no control cannot be kept");

    assert.deepEqual(errors, []);
  });
}

for (const basePath of ["", "/team/artifacts"]) {
  test(`Chromium uses browser authority and opens the sandboxed artifact at ${basePath || "/"}`, { timeout: 30_000 }, async t => {
    const api = await startFixtureApi(t, { apiPath: basePath });
    api.routeWeb(await startWeb(t, api.apiUrl, { basePath, publicUrl: api.apiUrl }));
    const browser = await openChromium(t);
    const page = await browser.newPage();
    await browser.defaultBrowserContext().setCookie({
      name: "reslope_session", value: "member", domain: new URL(api.apiUrl).hostname,
    });

    await page.setJavaScriptEnabled(false);
    for (const decision of ["allow", "deny"]) {
      const consent = await page.goto(api.apiUrl + "/oauth/authorize?client_id=fixture&state=private-client-state");
      assert.equal(consent!.status(), 200);
      assert.equal(consent!.headers()["x-frame-options"], "DENY");
      assert.equal(await page.$eval("main form", form => new URL(form.action).pathname), basePath + "/oauth/decision");
      await Promise.all([
        page.waitForNavigation(),
        page.click(`main button[name="decision"][value="${decision}"]`),
      ]);
      assert.equal(await page.$eval("h1", heading => heading.textContent), "Fixture callback");
      assert.equal(api.approvals.at(-1).decision, decision);
      assert.equal(api.approvals.at(-1).origin, new URL(api.apiUrl).origin);
      assert.equal(new URLSearchParams(api.approvals.at(-1).body).get("request"), "fixture-consent-request");
      assert.doesNotMatch(api.approvals.at(-1).body, /private-client-state/);
    }

    await page.setJavaScriptEnabled(true);
    assert.equal((await page.goto(api.apiUrl + "/activate?code=NOT-VALID"))!.status(), 200);
    await page.waitForFunction(() => !document.getElementById("web-state"));
    assert.equal(await page.$("footer"), null);
    const place = () => page.$eval("main button[type=submit]", button => [button.getBoundingClientRect().top, scrollY, document.documentElement.scrollHeight - innerHeight]);
    const wide = page.viewport();
    for (const size of [{ width: 1440, height: 900 }, { width: 390, height: 844 }]) {
      await page.setViewport(size);
      await page.goto(api.apiUrl + "/activate?code=NOT-VALID");
      await page.waitForFunction(() => !document.getElementById("web-state"));
      const before = await place();
      assert.deepEqual(before.slice(1), [0, 0], "The page fits the window");
      await page.click("main button[type=submit]");
      await page.waitForSelector("main [role=alert]");
      assert.deepEqual(await place(), before, "A wrong code moves nothing");
    }
    await page.setViewport(wide);
    assert.match(await page.$eval("main [role=alert]", alert => alert.textContent), /wrong, expired or already used/);
    await page.$eval("main input[name=user_code]", input => input.select());
    await page.type("main input[name=user_code]", "ABCD-1234");
    await page.click("main button[type=submit]");
    await page.waitForFunction(() => document.querySelector("main h1")?.textContent === "Allowed");
    assert.deepEqual(api.approvals.at(-1), { code: "ABCD-1234", origin: new URL(api.apiUrl).origin });
    await page.goto(api.apiUrl + "/activate?code=MORE-1234");
    await page.waitForFunction(() => !document.getElementById("web-state"));
    await page.click("main button[type=submit]");
    await page.waitForSelector('main [aria-label="Requested permissions"]');
    assert.equal(api.approvals.at(-1).code, "ABCD-1234");
    await page.click("main button[type=submit]");
    await page.waitForFunction(() => document.querySelector("main h1")?.textContent === "Allowed");
    assert.deepEqual(api.approvals.at(-1).scopes, ["sign-ins", "workspaces", "admin"]);
    // A program that asks to read only: the page says so, names no end and no powers.
    await page.goto(api.apiUrl + "/activate?code=READ-1234");
    await page.waitForFunction(() => !document.getElementById("web-state"));
    await page.click("main button[type=submit]");
    await page.waitForFunction(() => document.querySelector("main h1")?.textContent === "Allow this program to read as you?");
    const card = await page.$eval("main", main => main.textContent);
    assert.match(card, /reader on sample-mac.*Sample Member can open\. It cannot change or delete anything\..*revoke it in Settings at any time/);
    assert.doesNotMatch(card, /1970|Access ends|publish/);
    assert.equal(await page.$('main [aria-label="Requested permissions"]'), null);
    await page.click("main button[type=submit]");
    await page.waitForFunction(() => document.querySelector("main h1")?.textContent === "Allowed");
    assert.deepEqual([api.approvals.at(-1).code, api.approvals.at(-1).scopes], ["READ-1234", ["read"]]);
    // Together with a power it is nothing that this page can explain.
    await page.goto(api.apiUrl + "/activate?code=BOTH-1234");
    await page.waitForFunction(() => !document.getElementById("web-state"));
    await page.click("main button[type=submit]");
    await page.waitForSelector("main [role=alert]");
    assert.equal(api.approvals.at(-1).code, "READ-1234");
    await page.goto(api.apiUrl + "/activate?code=ABCD-1234");
    const named = (name: string) => page.waitForFunction(name => document.querySelector("main header b")?.textContent === name, { timeout: 10_000 }, name);
    await named("Sample Member");
    await page.waitForNetworkIdle();
    const [mine] = (await page.cookies(api.apiUrl)).filter(({ value }) => value === "member");
    await page.setCookie({ ...mine, value: "admin" });
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await named("Sample Administrator");
    await page.setCookie(mine);

    await page.goto(api.apiUrl + "/?scope=public");
    await page.waitForFunction(() => !document.getElementById("web-state"));
    assert.equal(await page.$('head meta[name="robots"]'), null);
    await page.evaluate(() => { window.artifactNavigation = "same document"; });
    const readsBefore = api.artifactReads.length;
    await page.click('[data-artifact-id="public-a"] a');
    const preview = await page.waitForSelector("main iframe");
    assert.deepEqual(api.artifactReads.slice(readsBefore).map(({ slug, view }) => ({ slug, view })), [
      { slug: "public-a", view: "reader" },
    ]);
    assert.equal(page.url(), api.apiUrl + "/s/public-a");
    assert.equal(await page.evaluate(() => window.artifactNavigation), "same document");
    assert.equal(await page.$eval('head meta[name="robots"]', meta => meta.content), "noindex, nofollow");
    assert.equal(await page.$eval("main h1", heading => heading.textContent), "Public field guide");
    assert.equal(await page.$eval("[data-artifact-version]", version => (version as HTMLElement).dataset.artifactVersion), "ver-current");
    assert.ok(!(await preview!.evaluate(frame => Array.from(frame.sandbox))).includes("allow-same-origin"));
    const frame = await frameOf(preview);
    await frame.waitForSelector("#fixture-preview");
    assert.equal(await preview!.evaluate(frame => frame.contentDocument), null);
    assert.equal(await frame.$eval("#fixture-preview", paragraph => paragraph.textContent), "Current preview");
    assert.equal(await frame.evaluate(() => document.fullscreenEnabled), true);
    assert.equal(new URL(frame.url()).pathname, basePath + "/api/preview/public-a/");

    await page.goBack();
    await page.waitForSelector('[data-artifact-id="public-a"]');
    assert.equal(await page.$('head meta[name="robots"]'), null);
    await page.goForward();
    await page.waitForSelector("main [data-artifact-version]");
    assert.equal(await page.$eval('head meta[name="robots"]', meta => meta.content), "noindex, nofollow");
    await page.setViewport({ width: 1400, height: 900 });
    await openReaderMore(page);
    await page.locator(readerItem("Versions")).click();
    await page.waitForSelector(".ver-row:nth-of-type(2)");
    assert.equal(await page.$$eval(".ver-row", rows => rows.length), 2);
    await page.locator('.ver-row[href*="ver-prior"]').click();
    await page.waitForFunction(() => (document.querySelector("[data-artifact-version]") as HTMLElement)?.dataset.artifactVersion === "ver-prior");
    assert.equal(page.url(), api.apiUrl + "/s/public-a?version=ver-prior");
    const earlierFrame = await frameOf(await page.waitForSelector("main iframe"));
    await earlierFrame.waitForSelector("#fixture-preview");
    assert.equal(await earlierFrame.$eval("#fixture-preview", paragraph => paragraph.textContent), "Earlier preview");
  });
}

test("pages with one question fit a small phone with text twice as large", { timeout: 60_000 }, async t => {
  const api = await startFixtureApi(t, { signInProvider: "google" });
  api.routeWeb(await startWeb(t, api.apiUrl, { publicUrl: api.apiUrl }));
  const browser = await openChromium(t), page = await browser.newPage();
  await page.setViewport({ width: 320, height: 640, hasTouch: true, isMobile: true });
  await (await page.createCDPSession()).send("Page.setFontSizes", { fontSizes: { standard: 32 } });
  for (const [account, address] of [[, "/"], [, "/v/share-passcode"], [, "/v/share-login"], [, "/v/share-gone"], [, "/activate?code=ABCD-1234"],
    ["member", "/activate?code=ABCD-1234"], ["member", "/oauth/authorize?client_id=fixture&state=state"]] as const) {
    await browser.deleteCookie(...await browser.cookies());
    if (account) await browser.setCookie({ name: "reslope_session", value: account, domain: "127.0.0.1" });
    await page.goto(api.apiUrl + address);
    await page.waitForSelector(".ds-focus-card");
    assert.deepEqual(await page.evaluate(() => [document.documentElement.scrollWidth, innerWidth]), [320, 320], `${account ?? "signed out"} ${address}`);
  }
});

test("a visitor without an account is offered only what works in the public library", { timeout: 30_000 }, async t => {
  const api = await startFixtureApi(t);
  api.routeWeb(await startWeb(t, api.apiUrl, { publicUrl: api.apiUrl }));
  const page = await (await openChromium(t)).newPage();
  const dragFile = () => page.evaluate(async () => {
    document.body.dispatchEvent(Object.assign(new Event("dragenter", { bubbles: true, cancelable: true }), { dataTransfer: { types: ["Files"], files: [], items: [] } }));
    await new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)));
    return Boolean(document.querySelector(".page-drop"));
  });
  const ready = () => page.waitForFunction(() => !document.getElementById("web-state"));

  await page.goto(api.apiUrl + "/?scope=public");
  await ready();
  assert.equal(await dragFile(), false, "a dropped file could not be published");
  await page.click('[data-artifact-id="public-a"] button[aria-label="Actions for Public field guide"]');
  await page.waitForSelector("[role=menuitem]");
  assert.deepEqual(await page.$$eval("[role=menuitem]", items => items.map(item => item.textContent)), ["Open", "Copy link", "Download"]);

  await page.goto(api.apiUrl + "/?scope=public&tag=missing&q=test");
  await ready();
  await page.locator('main ::-p-aria([name="Clear filters"][role="button"])').click();
  await page.waitForSelector('[data-artifact-id="public-a"]');
  assert.equal(new URL(page.url()).search, "?scope=public");

  await page.browser().defaultBrowserContext().setCookie({ name: "reslope_session", value: "member", domain: new URL(api.apiUrl).hostname });
  await page.goto(api.apiUrl + "/?scope=public");
  await ready();
  assert.equal(await dragFile(), true, "a member can drop a file here");
});

for (const basePath of ["", "/team/artifacts"]) {
  test(`Chromium reads and unlocks versioned share links at ${basePath || "/"}`, { timeout: 30_000 }, async t => {
    const api = await startFixtureApi(t, { apiPath: basePath });
    api.routeWeb(await startWeb(t, api.apiUrl, { basePath, publicUrl: api.apiUrl }));
    const browser = await openChromium(t);
    const page = await browser.newPage();
    page.setDefaultTimeout(6000);

    assert.equal((await page.goto(api.apiUrl + "/v/share-public?version=ver-old"))!.status(), 200);
    assert.equal(await page.$eval("main h1", heading => heading.textContent), "Public field guide");
    const preview = await page.waitForSelector("main iframe");
    const frame = await frameOf(preview);
    await frame.waitForSelector("#fixture-preview");
    assert.equal(await frame.$eval("#fixture-preview", text => text.textContent), "Shared preview ver-old");
    assert.equal(await preview!.evaluate(frame => frame.contentDocument), null);
    assert.equal(await frame.evaluate(() => document.referrer), "");
    assert.equal(await frame.evaluate(() => document.fullscreenEnabled), true);
    assert.equal(new URL(frame.url()).searchParams.get("__artifact_share"), "share-public");

    const parent = await browser.newPage();
    await parent.setContent(`<iframe src="${api.apiUrl}/v/share-public"></iframe>`);
    // No other page may frame the app, also not a shared link.
    await parent.waitForFunction(() => document.readyState === "complete");
    const embedded = await frameOf(await parent.waitForSelector("iframe"));
    assert.equal(await embedded.$("main [data-artifact-version]"), null);
    assert.match(embedded.url(), /^chrome-error:/);
    await parent.close();

    await page.waitForFunction(() => !document.getElementById("web-state"));
    await revealReader(page);
    // Back counts no click right after it came up.
    await new Promise(resolve => setTimeout(resolve, 400));
    const [directory] = await Promise.all([page.waitForNavigation(), page.click("[data-viewer-return]")]);
    assert.equal(new URL(page.url()).pathname, basePath || "/");
    assert.equal(directory!.headers()["x-frame-options"], "DENY");

    await page.setJavaScriptEnabled(false);
    assert.equal((await page.goto(api.apiUrl + "/v/share-passcode"))!.status(), 200);
    assert.equal(await page.$("main iframe"), null);
    await page.type("main input[name=passcode]", "WRONG");
    await Promise.all([page.waitForNavigation(), page.click("main button[type=submit]")]);
    assert.equal(new URL(page.url()).search, "?e=wrong");
    assert.match(await page.$eval("main [role=alert]", alert => alert.textContent), /Incorrect passcode/);
    assert.equal(await page.$("main iframe"), null);
    await page.type("main input[name=passcode]", "FIXTURE-7");
    await Promise.all([page.waitForNavigation(), page.click("main button[type=submit]")]);
    assert.equal(page.url(), api.apiUrl + "/v/share-passcode");
    assert.equal(await page.$eval("main h1", heading => heading.textContent), "Private share title");
    assert.equal(await page.$eval("[data-artifact-version]", version => (version as HTMLElement).dataset.artifactVersion), "ver-share");

    const source = await page.$eval("main iframe", frame => frame.dataset.previewSrc);
    assert.equal(new URL(source!, page.url()).searchParams.get("__artifact_version"), "ver-share");
    await page.setJavaScriptEnabled(true);
    await page.reload();
    const unlocked = await frameOf(await page.waitForSelector("main iframe"));
    await unlocked.waitForSelector("#fixture-preview");
    assert.equal(await unlocked.$eval("#fixture-preview", text => text.textContent), "Shared preview ver-share");
    assert.equal(await page.$eval('meta[property="og:title"]', meta => meta.content), "Sample Workspace");
    assert.deepEqual(api.unlocks, [false, true].map(granted => ({
      token: "share-passcode", origin: new URL(api.apiUrl).origin, granted,
    })));
  });
}

test("artifact file links open the requested page and fragment in the preview", async t => {
  const basePath = "/team/artifacts";
  const api = await startFixtureApi(t, { apiPath: basePath, folderPreview: true });
  api.routeWeb(await startWeb(t, api.apiUrl, { basePath, publicUrl: api.apiUrl }));
  const browser = await openChromium(t);
  const page = await browser.newPage();
  const file = "chapters/field%20notes.html";
  const response = await page.goto(api.apiUrl + "/s/public-a/" + file + "#observations");
  assert.equal(response!.status(), 200);
  const frame = await frameOf(await page.waitForSelector(".fs-frame"));
  await frame.waitForFunction(() => document.querySelector(":target")?.textContent === "Field observations");
  assert.equal(new URL(frame.url()).pathname, basePath + "/api/preview/public-a/" + file);

  await page.goto(api.apiUrl + "/s/public-a/assets/chart.png");
  await page.waitForSelector('.fs-frame[src*="__artifact_image=1"]');
  assert.equal((await page.goto(api.apiUrl + "/s/public-a/C:/report.html"))!.status(), 404);
});

test("opening floating controls keeps the folder preview visible and running", async t => {
  const api = await startFixtureApi(t, { folderPreview: true });
  api.routeWeb(await startWeb(t, api.apiUrl, { publicUrl: api.apiUrl }));
  const browser = await openChromium(t);
  const page = await browser.newPage();
  await page.goto(api.apiUrl + "/s/public-a");
  const frameElement = await page.waitForSelector(".fs-frame");
  const frame = await frameOf(frameElement);
  await frame.waitForSelector("h1");
  await frame.evaluate(() => { window.previewState = "open report"; });

  for (const width of [1440, 390]) {
    await page.setViewport({ width, height: 844 });
    await page.waitForFunction(() => document.querySelector(".fs-frame")!.getBoundingClientRect().top === 0);
    const before = await frameElement!.boundingBox();
    await page.locator(".reader-indicator").click();
    await page.waitForSelector(openReader, { visible: true });
    assert.equal(await page.$("[data-package-directory]"), null);
    const after = await frameElement!.boundingBox();
    assert.deepEqual(after, before);
    assert.equal(await frame.evaluate(() => window.previewState), "open report");
    await hideReader(page);
  }

  await page.locator(".reader-indicator").click();
  await page.locator('#reader-tools [aria-label="More"]').click();
  await page.locator(`${readerMenu} :has(> [data-package-directory])`).click();
  await frame.waitForFunction(() => document.querySelector("h1")?.textContent === "Files");
  await page.waitForSelector("[data-package-directory]", { hidden: true });
});

test("mobile artifacts fill the canvas while reader controls respect safe insets", async t => {
  const api = await startFixtureApi(t, { folderPreview: true });
  api.routeWeb(await startWeb(t, api.apiUrl, { publicUrl: api.apiUrl }));
  const browser = await openChromium(t);
  const page = await browser.newPage();
  const client = await page.createCDPSession();
  await page.emulateMediaFeatures([{ name: "prefers-reduced-motion", value: "reduce" }]);
  await browser.defaultBrowserContext().setCookie({ name: "reslope_session", value: "member", domain: new URL(api.apiUrl).hostname });
  for (const [width, height, top, right, bottom, left] of [[390, 844, 59, 0, 34, 0], [844, 390, 0, 55, 21, 55]]) {
    await page.setViewport({ width, height, isMobile: true, hasTouch: true });
    await client.send("Emulation.setSafeAreaInsetsOverride", { insets: { top, right, bottom, left } });
    await page.goto(api.apiUrl + "/s/public-a");
    const frame = await page.waitForSelector(".fs-frame");
    assert.deepEqual(await frame!.boundingBox(), { x: 0, y: 0, width, height });
    await revealReader(page);
    await page.waitForSelector("[data-viewer-return]", { visible: true });
    await page.locator('#reader-tools [aria-label="More"]').click();
    for (const selector of ["[data-viewer-return]", readerMenu, "#reader-tools"]) {
      const box = await (await page.waitForSelector(selector))!.boundingBox();
      assert.ok(box!.x >= left && box!.y >= top && box!.x + box!.width <= width - right &&
        box!.y + box!.height <= height - bottom, selector);
    }
    const preview = await frame!.boundingBox();
    assert.equal(preview!.width, width);
    assert.equal(preview!.y, 0);
  }
});

test("turning the phone with a menu open keeps the width of the page", async t => {
  const api = await startFixtureApi(t, { readerFixture: true });
  api.routeWeb(await startWeb(t, api.apiUrl, { publicUrl: api.apiUrl }));
  const browser = await openChromium(t);
  const page = await browser.newPage();
  await page.emulateMediaFeatures([{ name: "prefers-reduced-motion", value: "reduce" }]);
  await browser.defaultBrowserContext().setCookie({ name: "reslope_session", value: "member", domain: new URL(api.apiUrl).hostname });
  await page.setViewport({ width: 874, height: 402, isMobile: true, hasTouch: true });
  await page.goto(api.apiUrl + "/s/q3");
  await revealReader(page);
  await page.locator('#reader-tools [aria-label="More"]').click();
  await page.waitForSelector(readerMenu, { visible: true });
  await page.setViewport({ width: 375, height: 667, isMobile: true, hasTouch: true });
  await new Promise(resolve => setTimeout(resolve, 500));
  assert.deepEqual(await page.evaluate(() => [innerWidth, document.documentElement.scrollWidth]), [375, 375]);
});

test("the reader dot snaps, persists and reopens activity without resizing the idle canvas", async t => {
  const api = await startFixtureApi(t, { readerFixture: true });
  api.routeWeb(await startWeb(t, api.apiUrl, { publicUrl: api.apiUrl }));
  const browser = await openChromium(t);
  const page = await browser.newPage();
  await page.setViewport({ width: 1280, height: 800 });
  await page.emulateMediaFeatures([{ name: "prefers-reduced-motion", value: "reduce" }]);
  await page.setCookie({ name: "reslope_session", value: "member", domain: "127.0.0.1" });
  await page.goto(api.apiUrl + "/s/q3");
  await page.waitForFunction(() => !document.getElementById("web-state"));
  const dot = await page.waitForSelector(".reader-indicator");
  const { x, y, width, height } = (await dot!.boundingBox())!;
  await page.mouse.move(x + width / 2, y + height / 2);
  await page.mouse.down();
  await page.mouse.move(96, 360, { steps: 6 });
  await page.mouse.up();
  await page.waitForSelector('.reader-indicator[data-side="left"]:not([data-dragging])');
  await page.reload();
  await page.waitForSelector('.reader-indicator[data-side="left"]');
  assert.ok(Math.abs((await (await page.$(".reader-indicator"))!.boundingBox())!.y - 338) < 2);

  api.addReaderActivity();
  await page.reload();
  await page.waitForSelector(".indicator-peek[data-show]", { visible: true });
  assert.match(await page.$eval(".indicator-peek", node => node.textContent), /Jae Lee liked this/);
  await page.locator(".reader-indicator").click();
  await page.locator('.reader-engagement [aria-label="Comments"]').click();
  await page.locator(".comment-tabs ::-p-text(Activity)").click();
  await page.waitForSelector(".activity-row[data-thread-id]");
  const place = async (side: "left" | "right" | "float") => {
    await page.locator('[aria-label="List options"]').click();
    await page.waitForSelector(".comment-list-menu");
    await page.select('.comment-list-menu select:has(option[value="float"])', side);
    await page.keyboard.press("Escape");
    await page.waitForSelector(".comment-list-menu", { hidden: true });
  };
  await place("float");
  await page.waitForSelector('.activity-panel[data-mode="float"]');
  const bounds = async () => (await (await page.$(".fs-frame"))!.boundingBox());
  assert.deepEqual(await bounds(), { x: 0, y: 0, width: 1280, height: 800 });
  await place("left");
  await page.waitForSelector('.activity-panel[data-mode="dock"][data-side="left"]');
  assert.deepEqual(await bounds(), { x: 0, y: 0, width: 1280, height: 800 });
  await place("right");
  await page.waitForSelector('.activity-panel[data-mode="dock"][data-side="right"]');
  assert.deepEqual(await bounds(), { x: 0, y: 0, width: 1280, height: 800 });
  await place("float");
  await page.locator('.activity-panel [aria-label="Close comments"]').click();
  await page.waitForSelector('.reader-indicator[data-side="left"]');
});

test("Back closes the comments on a phone without loading the reader again", async t => {
  const api = await startFixtureApi(t, { readerFixture: true });
  api.routeWeb(await startWeb(t, api.apiUrl, { publicUrl: api.apiUrl }));
  const page = await (await openChromium(t)).newPage();
  await page.setViewport({ width: 390, height: 844 });
  await page.emulateMediaFeatures([{ name: "prefers-reduced-motion", value: "reduce" }]);
  await page.setCookie({ name: "reslope_session", value: "member", domain: "127.0.0.1" });
  await page.goto(api.apiUrl + "/s/q3");
  await page.waitForFunction(() => !document.getElementById("web-state"));
  await revealReader(page);
  const loads: string[] = [];
  page.on("request", request => { if (new URL(request.url()).pathname === "/s/q3" || request.url().includes("/api/preview/")) loads.push(request.url()); });
  const comments = page.locator('.reader-engagement [aria-label="Comments"]');
  for (const close of [() => page.evaluate(() => { history.back(); }), () => page.locator('.activity-panel [aria-label="Close comments"]').click()]) {
    await revealReader(page);
    await comments.click();
    await page.waitForSelector('.activity-panel[data-mode="sheet"]');
    await page.waitForFunction(() => history.state?.commentStep?.open === true);
    await close();
    await page.waitForSelector(".activity-panel", { hidden: true });
    await page.waitForFunction(() => history.state?.commentStep?.open === false);
  }
  await new Promise(resolve => setTimeout(resolve, 500));
  assert.deepEqual(loads, []);
  await page.evaluate(() => { history.back(); });
  await page.waitForFunction(() => location.href === "about:blank");
});

for (const [width, height] of [[1440, 900], [390, 844]]) {
  test(`unified Share grants, copies and discards a pending audience at ${width}px`, { timeout: 30_000 }, async t => {
    const api = await startFixtureApi(t, { focusSurfaces: true });
    api.routeWeb(await startWeb(t, api.apiUrl, { publicUrl: api.apiUrl }));
    const browser = await openChromium(t);
    const page = await browser.newPage();
    page.setDefaultTimeout(8000);
    await page.emulateMediaFeatures([{ name: "prefers-reduced-motion", value: "reduce" }]);
    await page.setViewport({ width, height, isMobile: width === 390, hasTouch: width === 390 });
    await page.browserContext().setCookie({ name: "reslope_session", value: "member", domain: "127.0.0.1" });
    await page.evaluateOnNewDocument(() => {
      Object.defineProperty(navigator, "clipboard", { value: { async writeText(text: string) { window.copiedLink = text; } } });
    });
    await page.goto(api.apiUrl + "/s/public-a");
    await page.locator(".reader-indicator").click();
    const trigger = ".reader-share";
    const search = 'input[aria-label="Add a person by name or email"]';
    const audience = ".unified-audience button";
    const button = (name: string) => page.locator(`::-p-aria([name="${name}"][role="button"])`);
    const status = (text: string) => page.waitForFunction(value => [...document.querySelectorAll('[role="status"], .ds-toast-title')].some(el => el.textContent.trim() === value), {}, text);
    const level = (name: string) => page.waitForFunction((selector, wanted) => document.querySelector(selector)?.textContent === wanted, {}, audience, name);
    const choose = async (name: string) => {
      await page.locator(audience).click();
      const line = await page.waitForFunction(wanted => [...document.querySelectorAll<HTMLElement>('[role="menuitemradio"]')].find(item => item.textContent!.startsWith(wanted)), {}, name);
      await (line as ElementHandle<HTMLElement>).click();
      await page.waitForSelector('[role="menu"]', { hidden: true });
    };
    const copied = () => page.evaluate(() => window.copiedLink);

    await page.locator(trigger).click();
    await page.waitForSelector(audience);
    assert.ok(await page.$eval(".unified-share", dialog => {
      const bounds = dialog.getBoundingClientRect();
      const copy = dialog.querySelector(".sharing-copy-button")!.getBoundingClientRect();
      return dialog.contains(document.activeElement) && bounds.left >= 0 && bounds.right <= innerWidth && copy.bottom <= innerHeight;
    }));
    assert.match(await page.$eval(".ds-dialog-title", title => title.textContent), /Share “Public field guide”/);
    await page.waitForFunction((selector, desktop) => (document.activeElement === document.querySelector(selector)) === desktop, {}, search, width === 1440);
    const position = await page.$eval(".unified-share", el => el.getBoundingClientRect().top);
    await page.type(search, "ana");
    await button("Add Ana Ruiz").click();
    await status("Ana Ruiz can now view. The link stays as it is.");
    if (width === 1440) assert.equal(await page.$eval(".unified-share", el => el.getBoundingClientRect().top), position);
    assert.equal(await page.$eval(search, input => input.value), "");
    await level("Members of this workspace");
    assert.deepEqual(api.shareWrites.map(write => [write.method, write.input.roleId]), [["POST", "viewer"]]);

    await button("Copy link").click();
    assert.equal(await copied(), api.apiUrl + "/s/public-a");
    await choose("Private");
    await page.keyboard.press("Escape");
    await level("Members of this workspace");
    assert.equal(api.shareWrites.length, 1);
    await page.keyboard.press("Escape");
    await page.waitForSelector(".unified-share", { hidden: true });
    assert.equal(await page.evaluate(() => document.activeElement?.matches(".reader-indicator")), true);
    await revealReader(page);

    await page.locator(trigger).click();
    await level("Members of this workspace");
    await choose("People with the passcode");
    await button("Change access").click();
    await level("People with the passcode");
    assert.deepEqual(api.shareWrites.at(-1).input.policy, { audience: "passcode", comments: true });
    await page.waitForFunction(() => document.querySelector(".unified-passcode code")?.textContent === "code-2468");
    await page.locator(".sharing-copy-button:not(:disabled)").click();
    await page.waitForFunction(() => window.copiedLink?.includes("code-2468"));
    assert.equal(await copied(), api.apiUrl + "/s/public-a\nPasscode: code-2468");
    await choose("Private");
    await button("Change access").click();
    await level("Private");
    assert.equal(await page.$(".unified-passcode"), null);
    await page.keyboard.press("Escape");
    await page.waitForSelector(".unified-share", { hidden: true });
    await page.goto(api.apiUrl + "/s/public-a?version=ver-prior");
    await page.locator(".reader-indicator").click();
    await page.locator(trigger).click();
    await page.waitForSelector(".unified-share");
    await button("Copy link").click();
    assert.equal(await page.evaluate(() => window.copiedLink), api.apiUrl + "/s/public-a?version=ver-prior");
  });
}

test("unified Share retries a refusal, edits a role, removes it and undoes removal", { timeout: 30_000 }, async t => {
  const api = await startFixtureApi(t, { focusSurfaces: true });
  api.routeWeb(await startWeb(t, api.apiUrl, { publicUrl: api.apiUrl }));
  const browser = await openChromium(t);
  const page = await browser.newPage();
  page.setDefaultTimeout(8000);
  await page.browserContext().setCookie({ name: "reslope_session", value: "member", domain: "127.0.0.1" });
  await page.goto(api.apiUrl + "/s/public-a");
  const openMenu = (name: string) => page.locator(`button[aria-label="${name}"]`).click();
  const item = (name: string, role: string) => page.locator(`::-p-aria([name="${name}"][role="${role}"])`);
  await openMenu("Show artifact actions");
  await page.locator(".reader-share").click();
  await page.waitForSelector('.unified-member');
  assert.match(await page.$eval(".unified-members", el => el.textContent), /Manages the workspace · full access · direct: view/);

  const search = '.unified-search input';
  await page.type(search, "ana");
  await page.waitForSelector('.unified-result');
  api.refuseNextShareWrite();
  await page.keyboard.press("Enter");
  await page.waitForFunction(() => document.querySelector('[role="alert"]')?.textContent.includes("Could not update"));
  assert.equal(await page.$eval(search, el => el.value), "ana");
  await item("Try again", "button").click();
  await page.waitForSelector('button[aria-label="Access for Ana Ruiz"]');
  assert.deepEqual(api.shareWrites.map(write => write.input.roleId), ["viewer", "viewer"]);

  await openMenu("Access for Ana Ruiz");
  await item("Can comment", "menuitemradio").click();
  await page.waitForFunction(() => document.querySelector('button[aria-label="Access for Ana Ruiz"]')?.textContent.trim() === "Can comment");
  assert.deepEqual(api.shareWrites.at(-1).input, { roleId: "commenter", expectedRevision: 1 });
  await page.waitForSelector('[role="menu"]', { hidden: true });

  await openMenu("Access for Ana Ruiz");
  await item("Remove", "menuitem").click();
  await page.waitForSelector('button[aria-label="Access for Ana Ruiz"]', { hidden: true });
  await page.waitForFunction(() => document.querySelector(".unified-share-toasts")?.textContent.includes("The link still lets them view."));
  await page.locator('::-p-aria(Undo[role="button"])').filter(button =>
    button.closest(".ds-toast")!.textContent.includes("Ana Ruiz is removed.")).click();
  await page.waitForSelector('button[aria-label="Access for Ana Ruiz"]');
  assert.deepEqual(api.shareWrites.map(write => write.method), ["POST", "POST", "PATCH", "DELETE", "POST"]);
  assert.equal(api.shareWrites.at(-1).input.roleId, "commenter");

  await page.browserContext().setCookie({ name: "reslope_session", value: "viewer", domain: "127.0.0.1" });
  await page.reload();
  await openMenu("Show artifact actions");
  await page.locator(".reader-share").click();
  await page.waitForSelector(".unified-member");
  assert.match(await page.$eval(".unified-share", el => el.textContent), /Only Sam Kim and people who can edit or manage it/);
  assert.equal(await page.$(".unified-search input, .unified-audience button, .unified-member button"), null);
  await item("Copy link", "button").click();
  assert.equal(api.shareWrites.length, 5);

  await page.browserContext().setCookie({ name: "reslope_session", value: "signed-out", domain: "127.0.0.1" });
  await page.reload();
  await openMenu("Show artifact actions");
  await page.locator(".reader-share").click();
  await page.waitForSelector(".unified-share .ds-banner a[href*='/api/auth/login']");
  assert.match(await page.$eval(".unified-share", el => el.textContent), /Sign in to change who has access/);
  assert.doesNotMatch(await page.$eval(".unified-share", el => el.textContent), /Only Sam Kim/);
});

test("reader shows access before opening Share", async t => {
  const api = await startFixtureApi(t, { readerFixture: true });
  api.routeWeb(await startWeb(t, api.apiUrl, { publicUrl: api.apiUrl }));
  const browser = await openChromium(t);
  const page = await browser.newPage();
  await page.setCookie({ name: "reslope_session", value: "member", domain: "127.0.0.1" });
  await page.emulateMediaFeatures([{ name: "prefers-reduced-motion", value: "reduce" }]);
  await page.goto(api.apiUrl + "/s/q3");
  await page.locator(".reader-indicator").click();
  await page.waitForSelector(".reader-share");
  for (const width of [1440, 390, 320]) {
    await page.setViewport({ width, height: 844 });
    assert.equal(await page.$eval(".reader-share", button => (button as HTMLElement).innerText), "");
    assert.equal(await page.$$eval(".reader-share svg", icons => icons.length), 1);
    assert.equal(await page.$eval(".reader-share", button => button.getAttribute("aria-label")), "Share. Who can open it: Private");
    await page.waitForFunction(() => [...document.querySelectorAll("#reader-tools button")].every(button => { const { left, right } = button.getBoundingClientRect(); return left >= 0 && right <= innerWidth; }));
  }
  await page.locator(".reader-share").click();
  await page.waitForSelector('.unified-share[role="dialog"]', { visible: true, timeout: 3000 });
  // The dialog opens before the answer about who has access is here.
  await page.waitForFunction(() => document.querySelector(".unified-share")?.textContent?.includes("Sam Kim"), { timeout: 3000 });
  await page.keyboard.press("Escape");
  await page.waitForSelector(".unified-share", { hidden: true, timeout: 3000 });
});

test("folder import requires a session and clears only the successfully imported snapshot", async t => {
  const api = await startFixtureApi(t, { focusSurfaces: true });
  api.routeWeb(await startWeb(t, api.apiUrl, { publicUrl: api.apiUrl }));
  const browser = await openChromium(t);
  const page = await browser.newPage();
  page.setDefaultTimeout(8000);
  const key = "sites:folders:v1";
  const shelf = (name: string) => JSON.stringify({ folders: [{ id: "f_123456789abc", name, createdAt: 1 }], assign: {} });
  const read = () => page.evaluate(k => localStorage.getItem(k), key);
  const write = (value: any) => page.evaluate((k, v) => localStorage.setItem(k, v), key, value);
  const uploads: any[] = [];
  await page.setRequestInterception(true);
  page.on("request", async request => {
    if (!request.url().endsWith("/api/v1/me/folders/import")) return request.continue();
    uploads.push(request.postData());
    if (uploads.length === 2) await write(shelf("Edited"));
    return request.respond({ status: uploads.length === 1 ? 503 : 200, contentType: "application/json", body: "{}" });
  });
  await page.goto(api.apiUrl);
  await write(shelf("Original"));
  const reload = () => page.reload({ waitUntil: "networkidle0" });
  await reload();
  assert.deepEqual(uploads, []);
  await page.browserContext().setCookie({ name: "reslope_session", value: "member", domain: "127.0.0.1" });
  await reload();
  assert.equal(await read(), shelf("Original"));
  await reload();
  assert.equal(await read(), shelf("Edited"));
  await reload();
  assert.equal(await read(), null);
  assert.deepEqual(uploads, [shelf("Original"), shelf("Original"), shelf("Edited")]);
});

test("a refused sign-out keeps the session visible and allows retry", async t => {
  const api = await startFixtureApi(t);
  api.routeWeb(await startWeb(t, api.apiUrl, { publicUrl: api.apiUrl }));
  const browser = await openChromium(t);
  const page = await browser.newPage();
  page.setDefaultTimeout(8000);
  await page.browserContext().setCookie({ name: "reslope_session", value: "member", domain: "127.0.0.1" });
  let attempts = 0;
  await page.setRequestInterception(true);
  page.on("request", request => {
    if (!request.url().endsWith("/api/v1/auth/logout")) return request.continue();
    assert.equal(request.method(), "POST");
    return request.respond({ contentType: "application/json", body: JSON.stringify({ ok: ++attempts > 1 }) });
  });
  await page.setViewport({ width: 1280, height: 800 });
  await page.goto(api.apiUrl + "/?scope=public");
  await page.locator('#feed-filters [aria-label="Account"]').click();
  const signOut = page.locator('.auth-menu ::-p-text(Sign out)');
  await signOut.click();
  await page.waitForSelector(".auth-menu [role=alert]");
  assert.equal(new URL(page.url()).search, "?scope=public");
  await Promise.all([page.waitForNavigation(), signOut.click()]);
  assert.equal(new URL(page.url()).pathname, "/");
  assert.equal(attempts, 2);
});

test("a phone shows the whole name of the place, and a server name cannot turn the header around", { timeout: 30_000 }, async t => {
  const api = await startFixtureApi(t);
  api.setDisplayName("Sample \u202eecapskroW" + " of a team with a very long name".repeat(3));
  api.routeWeb(await startWeb(t, api.apiUrl, { publicUrl: api.apiUrl }));
  const page = await (await openChromium(t)).newPage();
  await page.evaluateOnNewDocument(() => { Object.defineProperty(navigator, "platform", { value: "Win32" }); });
  await page.goto(api.apiUrl + "/?scope=public");
  await page.waitForFunction(() => !document.getElementById("web-state"));
  for (const width of [320, 390]) {
    await page.setViewport({ width, height: 844 });
    assert.equal(await page.$eval("h1", heading => heading.scrollWidth <= heading.clientWidth), true, `Public is not cut at ${width}px`);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
  }

  await page.setViewport({ width: 1280, height: 900 });
  await page.waitForSelector("aside input[type=search]");
  const [name, width, rail] = await page.$eval(".app-brand", brand => [brand.textContent, brand.getBoundingClientRect().right, brand.closest("aside")!.getBoundingClientRect().right] as const);
  assert.doesNotMatch(name!, /\u202e/);
  assert.ok(width <= rail, "a long name stays inside the sidebar");
  assert.match(await page.$eval("input[type=search]", input => input.closest("label, div")!.textContent!), /Ctrl K/, "the shortcut has the key this computer has");
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.keyboard.down("Control");
  await page.keyboard.press("k");
  await page.keyboard.up("Control");
  // Right after the resize the page can still have the phone's menu, which gives the focus once it is open.
  await page.waitForFunction(() => (document.activeElement as HTMLInputElement | null)?.type === "search", { timeout: 5000 });
});

async function openLibrary(t: TestContext, search: string, signedIn = true, fixture?: Parameters<typeof startFixtureApi>[1]) {
  const api = await startFixtureApi(t, fixture);
  api.routeWeb(await startWeb(t, api.apiUrl, { publicUrl: api.apiUrl }));
  const page = await (await openChromium(t)).newPage();
  page.setDefaultTimeout(5000);
  await page.setViewport({ width: 1280, height: 800 });
  if (signedIn) await page.browser().defaultBrowserContext().setCookie({ name: "reslope_session", value: "member", domain: new URL(api.apiUrl).hostname });
  const at = (heading: string, wanted: string) => page.waitForFunction((title, address) =>
    document.querySelector("h1")?.textContent === title && location.search === address && !document.getElementById("web-state"), {}, heading, wanted);
  await page.goto(api.apiUrl + "/" + search);
  return { api, page, at, origin: api.apiUrl };
}

test("Recent offers Pin or Unpin only where it knows which", { timeout: 30_000 }, async t => {
  const { page, at, origin } = await openLibrary(t, "?scope=recent");
  // The loaded page of the library has the first artifact, which is pinned, and not the second.
  await page.evaluate(() => localStorage.setItem("sites:recent:v1", JSON.stringify({ v: 1, items: ["team-a", "public-a"].map(slug => ({ slug, title: slug, visitedAt: 1 })) })));
  // Recent asks first whether each artifact still opens.
  await page.setRequestInterception(true);
  page.on("request", request => void (request.method() === "HEAD" ? request.respond({ status: 200 }) : request.continue()));
  await page.goto(origin + "/?scope=recent");
  await at("Recent", "?scope=recent");
  const lines = async (slug: string) => {
    await page.locator(`.lib-item[data-slug="${slug}"] [aria-label^="Actions for"]`).click();
    await page.waitForSelector("[role=menu] [role=menuitem]");
    const found = await page.$$eval("[role=menu] [role=menuitem]", items => items.map(item => item.textContent));
    await page.keyboard.press("Escape");
    await page.waitForSelector("[role=menu]", { hidden: true });
    return found;
  };
  assert.deepEqual(await lines("team-a"), ["Create shortcut", "Unpin", "Move to collection"]);
  assert.deepEqual(await lines("public-a"), ["Create shortcut", "Move to collection"]);
});

test("filters from an old address are named and can be cleared", { timeout: 30_000 }, async t => {
  const { page, at, origin } = await openLibrary(t, "");
  for (const [search, heading, clean, rest] of [
    ["?scope=owned&kind=single", "My artifacts, filtered", "My artifacts", ""],
    ["?sharing=private", "All artifacts, filtered", "My artifacts", ""],
    ["?include_drafts=1&include_retired=1", "All artifacts, with drafts, with retired", "My artifacts", ""],
    ["?folder=unfiled", "No collection", "My artifacts", ""],
  ]) {
    await page.goto(origin + "/" + search);
    await at(heading, search);
    await page.click('main button[aria-label="Clear filters"]');
    await at(clean, rest);
  }
});

test("the groups of the sidebar fold, and stay folded", { timeout: 30_000 }, async t => {
  const { page, at } = await openLibrary(t, "");
  await at("My artifacts", "");
  const library = "[aria-controls=feed-library]", pins = "[aria-controls=feed-pins]";
  for (const place of ["feed", "public"] as const) {
    await openPlace(page, place);
    await page.locator('.app-head [aria-label="Pin to sidebar"]').click();
    await page.waitForSelector(`#feed-pins [data-filter="?scope=${place}"]`);
  }
  await page.click("#feed-scope-owned");
  await at("My artifacts", "");
  assert.equal(await page.$eval(pins, fold => fold.textContent), "Pinned");
  await page.click(pins);
  await page.waitForSelector("#feed-pins", { hidden: true });
  assert.deepEqual(await page.$eval(pins, fold => [fold.textContent, fold.ariaExpanded]), ["Pinned2", "false"], "the number of pins stands for them");
  assert.ok(await page.$eval("#feed-scope-owned", row => row.checkVisibility()), "the other group stays open");
  await page.focus(library);
  await page.keyboard.press("Enter");
  await page.waitForSelector("#feed-library", { hidden: true });
  await page.reload();
  await page.waitForFunction(groups => groups.every(group => document.querySelector(group)?.ariaExpanded === "false"), {}, [library, pins]);
  await page.click(library);
  await page.click(pins);
  await page.waitForSelector("#feed-scope-owned[aria-current=true]", { visible: true });
  await page.waitForSelector("#feed-pins [data-filter]", { visible: true });
});

test("All artifacts is in the menu, and in the sidebar once somebody pins it", { timeout: 30_000 }, async t => {
  const { page, at } = await openLibrary(t, "");
  await at("My artifacts", "");
  await openPlace(page, "feed");
  await at("All artifacts", "?scope=feed");
  await page.click('.app-head [aria-label="Pin to sidebar"]');
  await page.waitForSelector('#feed-pins [data-filter="?scope=feed"][aria-current=true]');
  await page.click("#feed-scope-collab");
  await at("Shared with you", "?scope=collab");
  assert.equal(await page.$('.app-head [aria-label="Pin to sidebar"]'), null, "it has a row already");
  await page.click('#feed-pins [data-filter="?scope=feed"]');
  await at("All artifacts", "?scope=feed");
  await page.click('.app-head [aria-label="Clear filters"]');
  await at("My artifacts", "");
  // A tag keeps the part that is open.
  await chooseFilter(page, "project:alpha", true);
  await at("My artifacts, project:alpha", "?scope=owned&tag=project%3Aalpha");
});

test("a collection has only Pin, Rename and Delete, and My artifacts has no menu", { timeout: 30_000 }, async t => {
  const { page, at, origin } = await openLibrary(t, "?folder=work");
  await at("Work", "?folder=work");
  await page.click('main button[aria-label="Collection actions"]');
  await page.waitForSelector("[role=menuitem]");
  assert.deepEqual(await page.$$eval("[role=menuitem]", items => items.map(item => item.textContent)), ["Pin to sidebar", "Rename", "Delete"]);
  await page.goto(origin + "/?scope=owned");
  await at("My artifacts", "?scope=owned");
  assert.equal(await page.$('main button[aria-label$=" actions"]'), null);
});

test("a tag keeps a visitor in Public", { timeout: 30_000 }, async t => {
  const { page, at } = await openLibrary(t, "?tag=guide&scope=public", false);
  await at("guide", "?tag=guide&scope=public");
  assert.equal(await page.$('.app-head [aria-label="Pin to sidebar"]'), null, "nobody to keep it for");
  // Nor is there more than Public to search.
  await page.type("input[type=search]", "orange");
  await page.waitForFunction(() => document.querySelector(".ds-empty")?.textContent.includes("Nothing in guide matches “orange”."));
  assert.equal(await page.$(".ds-empty button"), null);
});

test("a visitor who searches from the agent guide stays in Public", { timeout: 30_000 }, async t => {
  const { page } = await openLibrary(t, "for-agents", false);
  await page.waitForFunction(() => !document.getElementById("web-state"));
  await page.type("input[type=search]", "field");
  await page.keyboard.press("Enter");
  await page.waitForSelector('[data-artifact-id="public-a"]');
  assert.equal(new URL(page.url()).search, "?q=field&scope=public");
});

test("old links into the agent guide still open the part they name", { timeout: 30_000 }, async t => {
  const api = await startFixtureApi(t, { focusSurfaces: true });
  api.routeWeb(await startWeb(t, api.apiUrl, { publicUrl: api.apiUrl }));
  const page = await (await openChromium(t)).newPage();
  page.setDefaultTimeout(5000);
  for (const [old, now] of [["file-limits", "check-size-and-shape"], ["connection-help", "when-an-operation-fails"]]) {
    await page.goto("about:blank");
    await page.goto(api.apiUrl + "/for-agents#" + old);
    await page.waitForFunction(id => location.pathname.endsWith("/for-agents/reference") && location.hash === "#" + id && document.getElementById(id), {}, now);
  }
  const ids = await page.$$eval("main h2[id], main h3[id]", all => all.map(({ id }) => id));
  assert.equal(new Set(ids).size, ids.length);
  assert.ok(!ids.includes(""));
});

test("Back returns to the place before, not to each typed letter", { timeout: 30_000 }, async t => {
  const { page, at } = await openLibrary(t, "");
  await at("My artifacts", "");
  await openPlace(page, "feed");
  await at("All artifacts", "?scope=feed");
  await page.type("input[type=search]", "team", { delay: 300 });
  await page.waitForFunction(() => location.search === "?scope=feed&q=team");
  // A filter narrows down what was searched for.
  await openPlace(page, "public");
  await at("Results for “team”“team”", "?q=team&scope=public");
  await page.goBack();
  await page.waitForFunction(() => location.search === "?scope=feed&q=team");
  await page.goBack();
  await at("My artifacts", "");
  // Going back at once also drops what was typed but not searched yet.
  await openPlace(page, "feed");
  await at("All artifacts", "?scope=feed");
  await page.type("input[type=search]", "x");
  await page.goBack();
  await at("My artifacts", "");
  await new Promise(resolve => setTimeout(resolve, 400));
  await at("My artifacts", "");
  assert.equal(await page.$eval("input[type=search]", input => (input as HTMLInputElement).value), "");
});

test("Back brings the library to where it was, and everything new begins at its top", { timeout: 30_000 }, async t => {
  const { page, at } = await openLibrary(t, "");
  await page.setViewport({ width: 700, height: 260 });
  await at("My artifacts", "");
  const top = () => page.$eval(".app-scroll", list => Math.round(list.scrollTop));
  const scroll = async (by: number) => {
    await page.$eval(".app-scroll", (list, by) => { list.scrollTop = by; }, by);
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    assert.equal(await top(), by);
  };
  await scroll(120);
  await page.$eval('main a[href^="/s/"]', link => (link as HTMLElement).click());
  await page.waitForSelector(".fs-frame");
  await page.goBack();
  await at("My artifacts", "");
  assert.equal(await top(), 120);
  await openPlace(page, "feed");
  await at("All artifacts", "?scope=feed");
  assert.equal(await top(), 0);
  await scroll(40);
  await page.goBack();
  await at("My artifacts", "");
  assert.equal(await top(), 120);
  await page.goForward();
  await at("All artifacts", "?scope=feed");
  assert.equal(await top(), 40);
  // The same place chosen again is a new visit.
  await page.evaluate(() => document.getElementById("feed-scope-owned")!.click());
  await at("My artifacts", "");
  assert.equal(await top(), 0);
  // The reader's own Back is a link and not a step in the history. It leads to the last visit, which was at the top.
  const throughReader = async () => {
    await page.$eval('main a[href^="/s/"]', link => (link as HTMLElement).click());
    await page.waitForSelector(".fs-frame");
    await revealReader(page);
    await page.waitForFunction(() => document.querySelector("[data-viewer-return]")?.getAttribute("href") !== null);
    await page.$eval("[data-viewer-return]", link => (link as HTMLElement).click());
  };
  await throughReader();
  await at("My artifacts", "");
  assert.equal(await top(), 0);
  await scroll(120);
  await throughReader();
  await at("My artifacts", "");
  assert.equal(await top(), 120);
  await openPlace(page, "feed");
  await at("All artifacts", "?scope=feed");
  await scroll(60);
  await throughReader();
  await at("All artifacts", "?scope=feed");
  assert.equal(await top(), 60);
});

test("a collection offers tags only where the server keeps them", { timeout: 60_000 }, async t => {
  for (const collectionTags of [undefined, [], ["project:alpha"]]) {
    const { page, at } = await openLibrary(t, "?folder=work", true, { collectionTags }), sent: unknown[] = [];
    await at("Work", "?folder=work");
    await page.setRequestInterception(true);
    page.on("request", request => {
      if (request.method() !== "PATCH") return void request.continue();
      sent.push(JSON.parse(request.postData()!));
      void request.respond({ contentType: "application/json", body: '{"ok":true}' });
    });
    await page.click('main button[aria-label="Collection actions"]');
    await page.locator(`[role=menuitem] ::-p-text(${collectionTags ? "Name and tags" : "Rename"})`).click();
    await page.waitForSelector("[role=dialog] input");
    const fields = await page.$$eval("[role=dialog] input", inputs => inputs.map(input => input.value));
    assert.deepEqual(fields, collectionTags ? ["Work", collectionTags.join(", ")] : ["Work"]);
    if (collectionTags) await page.locator("[role=dialog] label ::-p-text(Tags)").click();
    await page.keyboard.press("End");
    await page.keyboard.type(collectionTags ? ", Team:Design" : " 2");
    await page.keyboard.press("Enter");
    await page.waitForSelector("[role=dialog]", { hidden: true });
    assert.deepEqual(sent, [collectionTags ? { name: "Work", tags: [...collectionTags, "team:design"] } : { name: "Work 2" }]);
  }
});

test("the page says that a change was lost with the session, once, and not which", { timeout: 30_000 }, async t => {
  const { page } = await openLibrary(t, "");
  await page.waitForSelector("#feed-results[data-ready]");
  await page.click("#feed-collections");
  await page.locator('::-p-aria([name="New collection"][role="button"])').click();
  await page.locator("[role=dialog] input").fill("Secret plan");
  const context = page.browser().defaultBrowserContext();
  await context.deleteCookie(...await context.cookies());
  await page.setRequestInterception(true);
  page.on("request", request => void (request.method() === "GET" ? request.continue() : request.respond({ status: 401, contentType: "application/json", body: '{"error":"Sign in"}' })));
  await page.keyboard.press("Enter");
  await page.waitForSelector(".ds-toast-title ::-p-text(You were signed out, so your last change was not saved.)");
  await page.waitForSelector("::-p-text(Sign in to see the artifacts shared with you.)");
  assert.doesNotMatch(await page.evaluate(() => document.body.innerText + JSON.stringify(sessionStorage)), /Secret plan/);
  await page.reload();
  await page.waitForSelector("::-p-text(Sign in to see the artifacts shared with you.)");
  await new Promise(resolve => setTimeout(resolve, 500));
  assert.equal(await page.$(".ds-toast"), null);
});

test("Delete in the reader leads back to the part of the library that it was opened from", { timeout: 30_000 }, async t => {
  const { api, page, at } = await openLibrary(t, "", true, { readerFixture: true });
  api.publish("q3", "Third quarter");
  await page.setViewport({ width: 700, height: 260 });
  await openPlace(page, "feed");
  await at("All artifacts", "?scope=feed");
  await page.$eval(".app-scroll", list => { list.scrollTop = 60; });
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  await page.$eval('main a[href^="/s/q3"]', link => (link as HTMLElement).click());
  await page.waitForSelector(".fs-frame");
  await page.setRequestInterception(true);
  page.on("request", request => void (request.method() === "DELETE" ? request.respond({ status: 200, contentType: "application/json", body: "{}" }) : request.continue()));
  await openReaderMore(page);
  await page.locator(readerItem("Delete")).click();
  await page.locator("[role=alertdialog] .ds-dialog-foot button:last-child").click();
  await at("All artifacts", "?scope=feed");
  await page.waitForSelector(".ds-toast-title ::-p-text(Deleted)");
  assert.equal(await page.$eval(".app-scroll", list => Math.round(list.scrollTop)), 60);
});

test("Back leads to the last list of the tab when an artifact came by a link from outside", { timeout: 30_000 }, async t => {
  const { page, at, origin } = await openLibrary(t, "?q=notes", true, { readerFixture: true });
  await page.waitForSelector("#feed-results[data-ready]");
  const back = async (wanted: string) => {
    await page.goto(origin + "/s/q3");
    await page.waitForFunction(href => document.querySelector("[data-viewer-return]")?.getAttribute("href") === href, {}, wanted);
  };
  await back("/?q=notes");
  // Another one after it knows the first, as a second artifact of a chain does.
  await page.goto(origin + "/?scope=feed");
  await at("All artifacts", "?scope=feed");
  await back("/?scope=feed");
  // A tab that has shown no list leads home.
  await page.evaluate(() => sessionStorage.clear());
  await page.evaluate(() => history.replaceState(null, ""));
  await back("/");
});

test("Ctrl+K puts the cursor in Search, also in a closed sidebar and beside a message", { timeout: 30_000 }, async t => {
  const { api, page, at } = await openLibrary(t, "", true, { readerFixture: true });
  const typed = async (text: string) => {
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await page.keyboard.down("Control");
    await page.keyboard.press("k");
    await page.keyboard.up("Control");
    await page.keyboard.type(text);
    return page.$eval("input[type=search]", input => (input as HTMLInputElement).value);
  };
  for (const width of [900, 1024, 1100]) {
    await page.setViewport({ width, height: 650 });
    await page.goto(api.apiUrl + "/");
    await at("My artifacts", "");
    assert.equal(await typed("Lig"), "Lig", `at ${width}px`);
  }
  // The keyboard goes into the drawer also when its button opened it.
  await page.setViewport({ width: 900, height: 650 });
  await page.goto(api.apiUrl + "/");
  await at("My artifacts", "");
  await page.locator(".app-toggle [aria-controls=feed-filters]").click();
  await page.waitForFunction(() => document.activeElement?.id === "feed-filters", { timeout: 2000 });

  await page.setViewport({ width: 1280, height: 800 });
  api.publish("q3", "Third quarter");
  await page.goto(api.apiUrl + "/");
  await at("My artifacts", "");
  await page.setRequestInterception(true);
  page.on("request", request => void (request.method() === "DELETE" ? request.respond({ status: 200, contentType: "application/json", body: "{}" }) : request.continue()));
  await page.$eval('main a[href^="/s/q3"]', link => (link as HTMLElement).click());
  await page.waitForSelector(".fs-frame");
  await openReaderMore(page);
  await page.locator(readerItem("Delete")).click();
  await page.locator("[role=alertdialog] .ds-dialog-foot button:last-child").click();
  await page.waitForSelector(".ds-toast-title ::-p-text(Deleted)");
  await page.waitForSelector("[role=alertdialog]", { hidden: true });
  assert.equal(await typed("Sal"), "Sal");
  assert.ok(await page.$(".ds-toast"), "the message was still there");
});

for (const mixedFeed of [true, false, "named"] as const) {
  test(`collections lie among the artifacts, ${mixedFeed === true ? "in the pages of the server" : mixedFeed ? "also where the server answers without them" : "grouped in the browser for an older server"}`, { timeout: 60_000 }, async t => {
    const api = await startFixtureApi(t, { mixedFeed });
    api.routeWeb(await startWeb(t, api.apiUrl, { publicUrl: api.apiUrl }));
    const browser = await openChromium(t), page = await browser.newPage();
    await browser.setCookie({ name: "reslope_session", value: "designer", domain: "127.0.0.1" });
    await page.setViewport({ width: 1280, height: 900 });
    const asked = () => new URLSearchParams(api.requests.filter(({ path }) => path === "/api/v1/feed").at(-1)!.search).get("entries");
    const cards = () => page.$$eval(".lib-item", items => items.map(item => (item as HTMLElement).dataset.collectionId ? "= " + item.querySelector(".ds-card-title")!.textContent + ", " + item.querySelector(".ds-card-meta")!.textContent!.split(" · ")[0] : (item as HTMLElement).dataset.slug));
    const total = () => page.$eval("[data-result-count]", count => Number((count as HTMLElement).dataset.resultCount));

    await page.goto(api.apiUrl + "/?scope=feed");
    await page.waitForSelector("#feed-results[data-ready]");
    const whole = await cards();
    assert.equal(asked(), mixedFeed ? "mixed" : null, "only a server that names it is asked");
    assert.equal(whole[0]!.startsWith("= Design reviews, "), true, whole.join());
    assert.equal(new Set(whole).size, whole.length);
    if (mixedFeed === true) {
      assert.equal(await total(), whole.length, "a collection counts as one");
      assert.equal(await page.$('nav[aria-label="Pagination"]'), null);
      assert.ok(whole.includes("macros") && whole.includes("extra-11"));
    } else {
      assert.ok(await total() > whole.length, "artifacts are counted");
      assert.ok(await page.$('nav[aria-label="Pagination"]'));
    }
    // Its menu and its artifacts are those of the collection.
    await page.locator('[data-collection-id="launch"] [aria-label="Collection actions"]').click();
    await page.waitForSelector('::-p-aria([name="Rename"][role="menuitem"])');
    await page.keyboard.press("Escape");
    await page.waitForSelector("[role=menu]", { hidden: true });
    await page.locator('[data-collection-id="launch"] a').click();
    await page.waitForFunction(() => document.querySelector(".app-heading")?.textContent === "Launch" && document.querySelector('[data-artifact-id="launch"]'));
    assert.equal(asked(), null, "inside a collection are artifacts alone");
    await page.goBack();
    await page.waitForSelector("[data-collection-id]");
    assert.deepEqual(await cards(), whole);
    await openPlace(page, "owned");
    await page.waitForSelector('[data-feed-scope="owned"]');
    await page.waitForSelector("[data-collection-id]");
    assert.equal(asked(), mixedFeed ? "mixed" : null, "a person's own artifacts lie in their collections too");
    await openPlace(page, "public");
    await page.waitForSelector('[data-feed-scope="public"]');
    assert.equal(asked(), null, "Public lists artifacts");
    assert.equal(await page.$("[data-collection-id]"), null);
  });
}

for (const collectionEntries of [true, false]) {
  test(`the Collections page shows all of them, ${collectionEntries ? "with the pictures from one request" : "as before with an older server"}`, { timeout: 60_000 }, async t => {
    const api = await startFixtureApi(t, { mixedFeed: true, collections: 50, collectionEntries });
    api.routeWeb(await startWeb(t, api.apiUrl, { publicUrl: api.apiUrl }));
    const browser = await openChromium(t), page = await browser.newPage();
    await browser.setCookie({ name: "reslope_session", value: "designer", domain: "127.0.0.1" });
    await page.setViewport({ width: 1280, height: 900 });
    await page.goto(api.apiUrl + "/");
    await page.waitForSelector("#feed-results[data-ready]");
    const asked = () => api.requests.filter(({ path }) => path === "/api/v1/feed").map(({ search }) => new URLSearchParams(search));
    const before = asked().length;
    await page.click("#feed-collections");
    await page.waitForSelector('[data-feed-scope="collections"]');
    assert.equal(asked().length, before + 1, "one request, and none for each collection");
    assert.equal(asked().at(-1)!.get("entries"), collectionEntries ? "collections" : null, "only a server that names it is asked");
    const shown = await page.$$eval("[data-collection-id]", items => items.map(item => ({ id: (item as HTMLElement).dataset.collectionId!,
      size: item.querySelector(".ds-card-meta")!.textContent!.split(" · ")[0], picture: Boolean(item.querySelector("img, iframe")) })));
    assert.equal(shown.length, 50, "also the two that no page of the server has room for");
    assert.equal(new Set(shown.map(({ id }) => id)).size, 50);
    assert.equal(await page.$eval("[data-result-count]", count => (count as HTMLElement).dataset.resultCount), "50");
    assert.equal(await page.$('nav[aria-label="Pagination"]'), null);
    assert.deepEqual(shown.filter(({ picture }) => picture).map(({ id }) => id).sort(), ["agents", "design", "launch", ...collectionEntries ? ["shelf-0"] : []], "an old artifact gives a picture too");
    assert.deepEqual(shown.filter(({ id }) => id === "shelf-0" || id === "shelf-46").map(({ size }) => size), ["1 artifact", "0 artifacts"]);
    // Its menu is that of the collection.
    await page.locator('[data-collection-id="shelf-0"] [aria-label="Collection actions"]').click();
    await page.waitForSelector('::-p-aria([name="Rename"][role="menuitem"])');
    await page.keyboard.press("Escape");
    await page.setViewport({ width: 390, height: 844 });
    assert.deepEqual(await page.$$eval(".ds-card-cover .artifact-cover > svg", symbols => symbols.map(symbol => symbol.clientHeight).filter(height => height && height < 20)), [], "no symbol is squeezed under its title");
  });
}

for (const librarySearch of [true, false]) {
  test(`one search finds artifacts, collections and templates, ${librarySearch ? "with one request" : "put together in the browser for an older server"}`, { timeout: 60_000 }, async t => {
    const api = await startFixtureApi(t, { mixedFeed: librarySearch, librarySearch, templateLibrary: true });
    api.routeWeb(await startWeb(t, api.apiUrl, { publicUrl: api.apiUrl }));
    const browser = await openChromium(t), page = await browser.newPage();
    let templates = 0;
    await browser.setCookie({ name: "reslope_session", value: "designer", domain: "127.0.0.1" });
    await page.setViewport({ width: 1280, height: 900 });
    await page.setRequestInterception(true);
    page.on("request", request => {
      if (new URL(request.url()).pathname !== "/api/v1/templates") return void request.continue();
      templates++;
      void request.respond({ contentType: "application/json", body: JSON.stringify({ workspaceId: "team", workspaceName: "Product", canPublishWorkspace: true, total: 1, templates: [launchTemplate] }) });
    });
    const last = () => new URLSearchParams(api.requests.filter(({ path }) => path === "/api/v1/feed").at(-1)!.search);
    await page.goto(api.apiUrl + "/");
    await page.waitForSelector("#feed-results[data-ready]");
    const field = 'input[aria-label="Search artifacts"]', template = 'main a[aria-label="Launch plan"]';
    assert.equal((await page.$$("input[type=search]")).length, 1, "one field");
    await page.type(field, "launch");
    await page.waitForSelector(template);
    assert.deepEqual(await page.$$eval("[data-collection-id], [data-artifact-id]", items => items.map(item => (item as HTMLElement).dataset.collectionId ?? (item as HTMLElement).dataset.slug)), ["launch", "launch"], "the collection and the artifact");
    assert.equal(await page.$eval('[data-collection-id="launch"] .ds-card-title', title => title.textContent), "Launch");
    assert.equal(await page.$eval("[data-result-count]", count => (count as HTMLElement).dataset.resultCount), "3");
    assert.equal(templates > 0, !librarySearch, "only an older server is asked for the templates too");
    assert.deepEqual([last().get("q"), last().get("entries")], ["launch", librarySearch ? "search" : null]);
    assert.equal(await page.$eval(field, input => input === document.activeElement), true, "the keyboard stays in the field");
    // A filter narrows the search to artifacts.
    await openPlace(page, "collab");
    await page.waitForSelector('[data-feed-scope="collab"]');
    assert.equal(last().get("entries"), null);
    assert.equal(await page.$("[data-collection-id]"), null);
    assert.equal(await page.$(template), null);
  });
}

test("what an agent publishes comes into the open library, and moves nothing under a person", { timeout: 60_000 }, async t => {
  const { api, page, at } = await openLibrary(t, "");
  await page.setViewport({ width: 1280, height: 400 });
  await at("My artifacts", "");
  await page.waitForSelector("#feed-results[data-ready]");
  const first = () => page.$eval(".lib-item", item => (item as HTMLElement).dataset.slug);
  const comes = (slug: string) => page.waitForFunction(slug => document.querySelector<HTMLElement>(".lib-item")?.dataset.slug === slug, {}, slug);
  const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
  const loads = () => api.requests.filter(({ path }) => path === "/api/v1/feed").length;
  const back = () => page.evaluate(() => { window.dispatchEvent(new Event("focus")); });
  assert.equal(await first(), "team-a");
  // Back at the window.
  api.publish("fresh-1", "First run");
  await back();
  await comes("fresh-1");
  assert.equal(await page.$eval("[data-result-count]", count => count.textContent), "13");
  // By itself, once its time has come.
  api.publish("fresh-2", "Second run");
  await page.evaluate(() => { const now = Date.now; Date.now = () => now() + 31_000; });
  await comes("fresh-2");

  // Whoever has scrolled keeps the list, and gets what is new at its top.
  const scroll = (top: number) => page.$eval(".app-scroll", (list, top) => { list.scrollTop = top; }, top);
  await scroll(90);
  api.publish("fresh-3", "Third run");
  await wait(2100);
  await back();
  await wait(1000);
  assert.equal(await first(), "fresh-2");
  assert.equal(await page.$eval(".app-scroll", list => list.scrollTop), 90);
  await scroll(0);
  await comes("fresh-3");

  // So does a menu, which stands at its card.
  await page.click('.lib-item [aria-label^="Actions for"]');
  await page.waitForSelector("[role=menu]");
  api.publish("fresh-4", "Fourth run");
  await wait(2100);
  await back();
  await wait(1000);
  assert.equal(await first(), "fresh-3");
  await page.keyboard.press("Escape");
  await comes("fresh-4");

  // An answer that comes after the person has scrolled changes nothing either.
  await page.setRequestInterception(true);
  let answer: (() => void) | undefined;
  const hold = (request: HTTPRequest) => {
    if (new URL(request.url()).pathname === "/" && request.resourceType() === "fetch") answer = () => void request.continue();
    else void request.continue();
  };
  const asking = async () => {
    while (!answer) await wait(50);
    const go = answer;
    answer = undefined;
    return go;
  };
  page.on("request", hold);
  api.publish("fresh-5", "Fifth run");
  await wait(2100);
  await back();
  const late = await asking();
  await scroll(70);
  await wait(50);
  late();
  await wait(500);
  assert.equal(await first(), "fresh-4");
  await scroll(0);
  (await asking())();
  await comes("fresh-5");
  page.off("request", hold);
  await page.setRequestInterception(false);

  // A failure is not worth a word: nobody asked. The list stays, and the next time brings what is new.
  await wait(2100);
  await page.setOfflineMode(true);
  await back();
  await wait(1000);
  assert.equal(await page.$("[role=alert], .ds-banner"), null);
  assert.equal(await first(), "fresh-5");
  await page.setOfflineMode(false);
  api.publish("fresh-6", "Sixth run");
  await wait(1100);
  await back();
  await comes("fresh-6");
  // Coming back again and again asks only once.
  await wait(500);
  const asked = loads();
  for (let i = 0; i < 5; i++) await back();
  await wait(1000);
  assert.equal(loads(), asked);
});

test("a search without a result names where it looked, and leads to everywhere", { timeout: 30_000 }, async t => {
  const { page, at, origin } = await openLibrary(t, "");
  const empty = () => page.$eval(".ds-empty", node => node.textContent);
  const heading = "Results for “orange”“orange”";
  for (const [search, words] of [
    ["?folder=work", "Nothing in Work matches “orange”."],
    ["?scope=collab", "Nothing in Shared with you matches “orange”."],
    ["?scope=recent", "Nothing in Recent matches “orange”."],
    ["?tag=guide", "Nothing in guide matches “orange”."],
  ] as const) {
    await page.goto(`${origin}/${search}&q=orange`);
    await at(heading, search + "&q=orange");
    await page.waitForSelector(".ds-empty button");
    assert.equal(await empty(), `Nothing found${words}Search everywhere`);
    await page.click(".ds-empty button");
    await at(heading, "?q=orange");
    // The address changes before the page does, and the heading is the same in both places.
    await page.waitForFunction(() => document.querySelector(".ds-empty")?.textContent === "Nothing foundNo artifact matches “orange”.");
    // The button is gone, and the search goes on in its field.
    assert.equal(await page.evaluate(() => document.activeElement?.ariaLabel), "Search artifacts");
  }
  // A closed sidebar stays closed.
  await page.setViewport({ width: 390, height: 800 });
  await page.goto(`${origin}/?folder=work&q=orange`);
  await at(heading, "?folder=work&q=orange");
  await page.waitForSelector(".ds-empty button");
  await page.click(".ds-empty button");
  await at(heading, "?q=orange");
  assert.equal(await page.evaluate(() => document.activeElement?.id), "main");
});

test("Searching keeps the place of an old address", { timeout: 30_000 }, async t => {
  const { page } = await openLibrary(t, "?tab=public");
  await page.type("input[type=search]", "team");
  await page.waitForFunction(() => location.search === "?scope=public&q=team");
});

test("a part of the library that cannot be loaded leaves the one on the screen", { timeout: 60_000 }, async t => {
  const { page, at, origin } = await openLibrary(t, "");
  const banner = "[role=alert]", again = async () => { await page.locator(".ds-banner button").click(); };
  const seen = () => page.evaluate(() => ({ heading: document.querySelector("h1")!.textContent, address: location.search,
    current: document.querySelector("#feed-filters [aria-current]")?.textContent.replace(/\d+$/, ""), items: document.querySelectorAll(".lib-item").length,
    alert: document.querySelector("[role=alert]")?.textContent, step: history.state?.idx }));
  const settled = async () => { await page.waitForSelector(banner); return seen(); };
  await at("My artifacts", "");
  const before = await seen();
  assert.ok(before.items > 0);
  assert.equal(before.current, "My artifacts");
  const failed = { ...before, alert: "Could not load that part of the library." };

  await page.setOfflineMode(true);
  await openPlace(page, "public");
  assert.deepEqual(await settled(), failed);
  // A second failure keeps the page as well.
  await again();
  await page.waitForNetworkIdle();
  assert.deepEqual(await seen(), failed);
  await page.setOfflineMode(false);
  await again();
  await at("Public", "?scope=public");
  assert.equal(await page.$(banner), null);
  assert.equal((await seen()).current, undefined, "Public has no row");

  // Back without a connection, and then with one, ends where it would have ended.
  await page.setOfflineMode(true);
  await page.goBack();
  const stayed = await settled();
  assert.deepEqual([stayed.heading, stayed.address, stayed.current], ["Public", "?scope=public", undefined]);
  // A second failure does not turn the step back into a new one.
  await again();
  await page.waitForNetworkIdle();
  assert.deepEqual(await seen(), stayed);
  await page.setOfflineMode(false);
  await again();
  await at("My artifacts", "");
  await page.goForward();
  await at("Public", "?scope=public");

  // What was typed stays when its search fails.
  await page.setOfflineMode(true);
  await page.type("input[type=search]", "team");
  await settled();
  const typed = () => page.$eval("input[type=search]", input => (input as HTMLInputElement).value);
  assert.equal(await typed(), "team");
  await again();
  await page.waitForNetworkIdle();
  assert.equal(await typed(), "team");
  await page.setOfflineMode(false);
  await again();
  await page.waitForFunction(() => location.search === "?scope=public&q=team");
  assert.equal(await typed(), "team");
  // An emptied field stays empty, as "Try again" asks for the whole section.
  await page.waitForFunction(() => !document.querySelector(".ds-banner"));
  await page.setOfflineMode(true);
  await page.click("input[type=search]", { count: 3 });
  await page.keyboard.press("Backspace");
  await settled();
  assert.equal(await typed(), "");
  await page.setOfflineMode(false);
  await again();
  await page.waitForFunction(() => location.search === "?scope=public");

  // Whoever is refused, or sent to another sign-in, does not go on seeing the list.
  for (const answer of [{ status: 403, contentType: "text/plain", body: "Forbidden" }, { status: 403, contentType: "application/vnd.reslope.shell+json", body: "" },
    { status: 200, contentType: "text/html", body: "<h1>Sign in</h1>" }]) {
    await page.goto(origin + "/");
    await page.waitForFunction(() => !document.getElementById("web-state"));
    await page.setRequestInterception(true);
    const answers = (request: HTTPRequest) => void (request.url().includes("scope=public") ? request.respond(answer) : request.continue());
    page.on("request", answers);
    await openPlace(page, "public");
    await page.waitForFunction(() => document.querySelector("h1")?.textContent === "Could not load this page");
    assert.equal(await page.$(".lib-item"), null);
    page.off("request", answers);
    await page.setRequestInterception(false);
  }

  // Another kind of page has nothing to keep, and neither has a first visit.
  await page.goto(origin + "/for-agents");
  await page.waitForFunction(() => !document.getElementById("web-state"));
  await page.setOfflineMode(true);
  await page.evaluate(() => { history.pushState({ idx: 1 }, "", "/"); dispatchEvent(new PopStateEvent("popstate", { state: { idx: 1 } })); });
  await page.waitForFunction(() => document.querySelector("h1")?.textContent === "Could not load this page");
});

test("private shortcuts open the intended reader, recover without disclosing it and never visit the feed", { timeout: 90_000 }, async t => {
  const basePath = "/team/docs";
  const api = await startFixtureApi(t, { readerFixture: true, apiPath: basePath });
  api.routeWeb(await startWeb(t, api.apiUrl, { publicUrl: api.apiUrl, basePath }));
  const browser = await openChromium(t);
  const session = async (actor?: string) => {
    await browser.deleteCookie(...await browser.cookies());
    if (actor) await browser.setCookie({ name: "reslope_session", value: actor, domain: "127.0.0.1" });
  };
  await session("member");
  const page = await browser.newPage();
  page.setDefaultTimeout(10000);
  await page.setViewport({ width: 1280, height: 800 });
  await page.emulateMediaFeatures([{ name: "prefers-reduced-motion", value: "reduce" }]);
  const shot = async (name: string) => {
    if (process.env.LAUNCH_SHOTS) await page.screenshot({ path: `${process.env.LAUNCH_SHOTS}/after-${name}.png` });
  };
  const launch = api.apiUrl + "/launch/fixture-reader/" + "a".repeat(64);
  const other = launch.replace("fixture-reader", "fixture-team");
  const button = (name: string) => page.locator(`::-p-aria([name="${name}"][role="button"])`);
  const editor = '::-p-aria([name="Create shortcut"][role="dialog"])';
  const ready = async (title: string) => {
    const frame = await frameOf(await page.waitForSelector(`iframe[aria-label="Preview of ${title}"]`));
    await frame.waitForSelector("h1");
    assert.equal(await page.title(), "Sample Workspace");
    assert.equal(await page.$(".lib-grid"), null);
    assert.equal(await page.$eval("iframe", item => item.getAttribute("sandbox")!.includes("allow-same-origin")), false);
  };
  await page.goto(api.apiUrl + "/?scope=feed");
  await button("Actions for Team planning notes").click();
  await page.waitForSelector(readerItem("Create shortcut"));
  await shot("library-menu");
  await page.locator(readerItem("Create shortcut")).click();
  await page.waitForSelector(editor);
  await shot("library-default");
  await button("Cancel").click();
  assert.equal(api.requests.some(r => r.path.endsWith("/launch")), false);
  assert.equal(api.requests.some(r => r.method !== "GET" && /pins|sharing/.test(r.path)), false);
  await page.goto(api.apiUrl + "/s/q3?version=ver-prior");
  await page.waitForSelector('[data-artifact-version="ver-prior"]');
  await page.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true });
  await openReaderMore(page);
  await shot("reader-menu");
  await page.locator(readerItem("Create shortcut")).click();
  await page.waitForSelector(editor);
  await page.locator('[role=dialog] input[type=checkbox]').click();
  await button("Blue graph").click();
  await page.locator('[role=dialog] input:not([type=checkbox])').fill("My dashboard");
  await shot("reader-personalized");
  api.changeLaunch("revoked");
  await button("Continue").click();
  await page.waitForSelector("::-p-text(Could not prepare this shortcut)");
  assert.ok(page.url().endsWith("/s/q3?version=ver-prior"));
  api.changeLaunch("ready");
  api.requests.length = 0;
  await button("Continue").click();
  await page.waitForSelector('::-p-aria([name="Finish in your browser"][role="dialog"])');
  await ready("Pricing and plans");
  await shot("finish");
  assert.equal(page.url(), launch + "?icon=blue");
  assert.equal(await page.$eval("[role=dialog] bdi", element => element.textContent), "My dashboard");
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 390);
  const manifest = await page.evaluate(async () => (await fetch(document.querySelector<HTMLLinkElement>('[rel=manifest]')!.href)).json());
  assert.equal(manifest.name, "Sample Workspace");
  assert.equal(manifest.start_url, new URL(launch).pathname + "?icon=blue");
  assert.match(manifest.icons[0].src, /blue-192\.png$/);
  assert.ok(!JSON.stringify(manifest).includes("My dashboard"));
  assert.ok(!api.requests.some(r => /dashboard|ver-prior|install/.test(r.path + r.search)));
  await page.keyboard.press("Escape");
  await page.waitForSelector("[role=dialog]", { hidden: true });
  await page.waitForSelector(".reader-indicator[data-placed]");
  await shot("reader");
  const devtools = await page.createCDPSession();
  const checkManifest = async (id: string, startUrl: string) => {
    const { manifest, errors } = await devtools.send("Page.getAppManifest");
    assert.deepEqual(errors, []);
    assert.equal(manifest.id, id);
    assert.equal(manifest.startUrl, startUrl);
    assert.ok(manifest.display === "standalone" || manifest.display === "kStandalone", String(manifest.display));
    const { installabilityErrors } = await devtools.send("Page.getInstallabilityErrors");
    assert.deepEqual(installabilityErrors, []);
  };
  await checkManifest(launch, launch + "?icon=blue");
  // A slow account check must give sighted readers feedback too, without
  // showing the previous page, its title or an unverified destination.
  const pending = Promise.withResolvers<void>();
  api.changeLaunch("ready", pending.promise);
  try {
    await page.goto(other);
    const status = await page.waitForSelector("::-p-text(Checking access…)", { visible: true });
    const box = await status?.boundingBox();
    assert.ok(box && box.width > 1 && box.height > 1, "The access check is invisible");
    assert.equal(await page.$("iframe"), null);
    assert.doesNotMatch(await page.content(), /Pricing and plans|Team planning notes|My dashboard/);
    await shot("checking");
  } finally {
    pending.resolve();
    api.changeLaunch("ready");
  }
  await ready("Team planning notes");
  await checkManifest(other, other);
  await page.goto(launch);
  await ready("Pricing and plans");
  const denied = async () => {
    await page.waitForSelector("::-p-text(Can’t open this shortcut)");
    assert.equal(await page.$("iframe"), null);
    assert.doesNotMatch(await page.content(), /Pricing and plans|My dashboard|Sample Member|Sample Administrator/);
  };
  assert.equal(await page.evaluate(() => {
    window.dispatchEvent(new PageTransitionEvent("pagehide", { persisted: true }));
    return document.querySelector("iframe") === null;
  }), true);
  api.changeLaunch("revoked");
  await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true })));
  await denied();
  api.changeLaunch("ready");
  await button("Try again").click();
  await ready("Pricing and plans");
  await session("admin");
  await page.evaluate(() => window.dispatchEvent(new StorageEvent("storage", { key: "reslope:auth-change" })));
  await denied();
  await page.waitForSelector('::-p-aria([name="Switch account"][role="button"])');
  await shot("wrong-account");
  await session();
  await page.reload();
  await denied();
  await page.waitForSelector('::-p-aria([name="Sign in"][role="button"])');
  const login = page.waitForRequest(request => request.url().startsWith(api.apiUrl + "/api/auth/login?"));
  await button("Sign in").click();
  const signIn = new URL((await login).url());
  assert.equal(signIn.searchParams.get("return_to"), new URL(launch).pathname);
  assert.equal(signIn.searchParams.get("guest"), "1", "let invited accounts select their own domain when server policy permits");
  await session("member");
  await page.goto(launch + "?welcome=0");
  await ready("Pricing and plans");
  assert.equal(page.url(), launch);
  for (const state of ["revoked", "mismatch"] as const) {
    api.changeLaunch(state);
    await page.goto(launch);
    await denied();
  }
  api.changeLaunch("offline");
  await page.reload();
  await page.waitForSelector("::-p-text(Could not connect)");
  await shot("retry");
  api.changeLaunch("ready");
  api.changeReader({ title: "Revised plan" });
  await button("Try again").click();
  await ready("Revised plan");
  const worker = await page.evaluate(async () => (await navigator.serviceWorker.ready).active?.scriptURL);
  assert.equal(worker, api.apiUrl + "/launch/offline.js");
  api.changeLaunch("disconnected");
  const offline = await page.goto(launch);
  assert.ok(offline && offline.fromServiceWorker());
  assert.equal(offline.status(), 503);
  await page.waitForSelector("::-p-text(You’re offline)");
  assert.equal(await page.$("iframe"), null);
  api.changeLaunch("ready");
  await page.locator("::-p-text(Try again)").click();
  await ready("Revised plan");
  assert.equal(api.requests.some(r => r.path.endsWith("/feed")), false);
});
