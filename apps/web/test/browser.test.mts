import assert from "node:assert/strict";
import test from "node:test";
import { openChromium, openReaderMore, revealReader } from "./chromium.mts";
import { startFixtureApi, startWeb } from "./fixtures.mts";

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
  const connectors = api.apiUrl + "/api/sites/q3/connectors";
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

test("keeps the workspace upload draft when the rail or viewport changes", { timeout: 30_000 }, async t => {
  const api = await startFixtureApi(t);
  api.routeWeb(await startWeb(t, api.apiUrl, { publicUrl: api.apiUrl }));
  const browser = await openChromium(t);
  await browser.defaultBrowserContext().setCookie({ name: "reslope_session", value: "member", domain: "127.0.0.1" });
  const page = await browser.newPage();
  await page.setViewport({ width: 1440, height: 900 });
  assert.equal((await page.goto(api.apiUrl + "/?scope=owned"))!.status(), 200);
  const openPaste = async () => {
    await page.click('.app-upload button[aria-label="More upload options"]');
    await page.locator('::-p-aria(Paste HTML[role="menuitem"])').click();
    await page.waitForSelector("#paste-html", { visible: true });
  };
  const title = "Upload draft";
  const html = "<h1>Draft markup</h1>";
  await openPaste();
  await page.type("#paste-title", title);
  await page.type("#paste-html", html);
  await page.locator('::-p-aria(Cancel[role="button"])').click();
  await page.waitForSelector("#paste-html", { hidden: true });

  await page.click('button[aria-controls="feed-filters"]');
  await page.waitForSelector('.app-shell[data-rail="closed"]');
  await openPaste();
  assert.equal(await page.$eval("#paste-title", input => (input as HTMLInputElement).value), title);
  assert.equal(await page.$eval("#paste-html", input => (input as HTMLInputElement).value), html);

  await page.setViewport({ width: 390, height: 844 });
  const phoneUpload = '.app-upload button[aria-label="Upload"]';
  await page.waitForSelector(phoneUpload, { visible: true });
  assert.equal(await page.$eval("#paste-title", input => (input as HTMLInputElement).value), title);
  assert.equal(await page.$eval("#paste-html", input => (input as HTMLInputElement).value), html);
  assert.equal(await page.$$eval(".app-upload", nodes => nodes.length), 1);
  assert.equal(await page.$('.app-upload button[aria-label="More upload options"]'), null);
  await page.locator('::-p-aria(Cancel[role="button"])').click();
  await page.waitForSelector("#paste-html", { hidden: true });
  await page.click(".lib-select-toggle");
  await page.waitForSelector(".lib-selbar");
  await page.waitForSelector(phoneUpload, { hidden: true });
  assert.equal(await page.$eval(phoneUpload, button => {
    button.focus();
    return button === document.activeElement;
  }), false);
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
    await heading("All");
    assert.equal(await page.$(".app-panel .page-footer"), null);
    await page.waitForFunction(() => document.documentElement.dataset.theme === (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light") && !document.getElementById("web-state"));
    assert.equal(await page.$eval("[data-result-count]", output => (output as HTMLElement).dataset.resultCount), "13");
    assert.match(await page.$eval("#feed-scope-public", el => el.textContent), /Public\s*1/);
    assert.equal((await page.$$eval("[data-artifact-id]", rows => rows.map(row => (row as HTMLElement).dataset.artifactId))).length, 12);
    await page.evaluate(() => { window.webDocument = "original"; });
    await page.click('button[aria-label="Switch to dark theme"]');
    await page.waitForFunction(() => document.documentElement.dataset.theme === "dark");
    assert.equal(await page.$eval('meta[name="theme-color"]', meta => meta.content), "#000000");
    assert.equal(await page.$eval("html", html => getComputedStyle(html).colorScheme), "dark");

    const beforeExplore = api.requests.length;
    await page.goto(base + "/explore");
    await heading("Explore");
    assert.equal(page.url(), base + "/explore");
    assert.equal(await page.title(), "Explore — Sample Workspace");
    assert.equal(await page.$eval("link[rel=canonical]", link => link.href), base + "/explore");
    assert.equal(await page.$eval('.app-toolbar input[type="search"]', input => input.getAttribute("aria-label")), "Search site titles");
    assert.equal(await page.evaluate(() => window.webDocument), undefined);
    assert.ok(api.requests.length > beforeExplore, "navigation fetched fresh HTTP data");
    assert.match(await page.$eval("main", main => main.textContent), /Public field guide/);
    assert.doesNotMatch(await page.content(), /Team planning notes|synthetic-private-user-id/);
    const thumbnail = await page.waitForSelector('main iframe[src*="__artifact_thumb=1"]');
    const thumbnailFrame = await thumbnail!.contentFrame();
    await thumbnailFrame!.waitForFunction(() => document.body?.textContent.includes("Public field guide thumbnail"));

    await page.goBack();
    await heading("All");
    assert.equal(page.url(), base + "/");
    assert.equal(await page.evaluate(() => window.webDocument), undefined);
    await page.goForward();
    await heading("Explore");
    assert.equal(page.url(), base + "/explore");
    assert.equal(await page.evaluate(() => window.webDocument), undefined);

    assert.equal((await page.goto(base + "/explore?lang=zh-CN"))!.status(), 200);
    await heading("Explore");
    assert.equal(await page.$eval("html", html => html.lang), "en");
    assert.equal(await page.title(), "Explore — Sample Workspace");
    await page.waitForFunction(() => document.documentElement.dataset.theme === "dark");
    assert.equal(await page.$eval("html", html => html.style.colorScheme), "dark");
    await page.click(".app-brand");
    await heading("All");
    await page.locator(".account-trigger > button").click();
    await page.waitForSelector(".auth-menu");
    assert.equal(await page.$(".auth-menu [aria-haspopup=menu]"), null);

    api.fail();
    await page.goto(base + "/explore");
    await heading("Failed to load");
    assert.equal(await page.$eval("main a", link => link.href), base + "/explore");
    api.recover();
    await page.goto(base + "/explore");
    await heading("Explore");

    assert.equal((await page.goto(base + "/missing"))!.status(), 404);
    await heading("Page not found");
    await page.click("main a");
    await heading("All");
    assert.equal(page.url(), basePath ? base : base + "/");

    assert.equal(await page.$(".app-panel .page-footer"), null);
    assert.equal(await page.$eval(".lib-pager button:first-child", button => button.disabled), true);
    await page.click(".lib-pager button:last-child");
    await page.waitForFunction(() => (document.querySelector("[data-artifact-id]") as HTMLElement)?.dataset.artifactId === "team-13");
    assert.equal(new URL(page.url()).searchParams.get("page"), "1");
    assert.equal(await page.$eval(".lib-pager [aria-current=page]", el => el.textContent), "Page 2 of 2");
    assert.equal(await page.$eval(".lib-pager button:last-child", button => button.disabled), true);
    await page.goBack();
    await page.waitForFunction(() => (document.querySelector("[data-artifact-id]") as HTMLElement)?.dataset.artifactId === "team-a");
    await page.goto(base + "/?sort=title&page=1");
    await page.waitForSelector(".lib-pager button:first-child:not(:disabled)");
    await page.click(".lib-pager button:first-child");
    await page.waitForFunction(() => new URL(location.href).searchParams.get("page") === "0");
    assert.equal(new URL(page.url()).searchParams.get("sort"), "title");
    await page.goBack();
    await page.waitForFunction(() => new URL(location.href).searchParams.get("page") === "1");
    await page.waitForSelector(".lib-pager button:first-child:not(:disabled)");
    await page.click(".lib-display");
    const pageSize = 'select[name="pageSize"]';
    await page.waitForSelector(pageSize, { visible: true });
    assert.equal(await page.$eval(pageSize, select => select.labels[0].textContent), "Results per page");
    assert.equal(await page.$eval(pageSize, select => select.value), "12");
    await page.select(pageSize, "24");
    await page.waitForFunction(() => document.querySelectorAll("[data-artifact-id]").length === 13);
    const updatedQuery = new URL(page.url()).searchParams;
    assert.equal(updatedQuery.get("pageSize"), "24");
    assert.equal(updatedQuery.get("sort"), "title");
    assert.equal(updatedQuery.has("page"), false);
    assert.equal(await page.$(".lib-pager"), null);
    await page.reload();
    await page.waitForFunction(() => document.querySelectorAll("[data-artifact-id]").length === 13);
    await page.goto(base + "/?q=no-such-artifact");
    await page.waitForFunction(() => (document.querySelector("[data-result-count]") as HTMLElement)?.dataset.resultCount === "0");
    assert.equal(await page.$(".lib-pager"), null);
    assert.equal(await page.$(".app-panel .page-footer"), null);
    await page.goto(base + "/");
    await page.waitForSelector("#feed-scope-collab");
    await page.click("#feed-scope-collab");
    await page.waitForFunction(() => (document.querySelector("[data-result-count]") as HTMLElement)?.dataset.resultCount === "1");
    assert.equal(new URL(page.url()).searchParams.get("scope"), "collab");
    assert.equal(await page.$eval("[data-artifact-id]", row => (row as HTMLElement).dataset.artifactId), "team-13");
    await page.click("button[title='project:alpha']");
    await page.waitForFunction(() => new URL(location.href).searchParams.getAll("tag").length === 1);
    await page.click("button[title='format:report']");
    await page.waitForFunction(() => new URL(location.href).searchParams.getAll("tag").length === 2);
    assert.deepEqual(new URL(page.url()).searchParams.getAll("tag"), ["project:alpha", "format:report"]);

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
    await page.click("main button[type=submit]");
    await page.waitForSelector("main [role=alert]");
    assert.match(await page.$eval("main [role=alert]", alert => alert.textContent), /invalid, expired or already used/);
    await page.$eval("main input[name=user_code]", input => input.select());
    await page.type("main input[name=user_code]", "ABCD-1234");
    await page.click("main button[type=submit]");
    await page.waitForFunction(() => document.querySelector("main h1")?.textContent === "Back to your terminal");
    assert.deepEqual(api.approvals.at(-1), { code: "ABCD-1234", origin: new URL(api.apiUrl).origin });

    await page.goto(api.apiUrl + "/explore");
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
    const frame = await preview!.contentFrame();
    await frame!.waitForSelector("#fixture-preview");
    assert.equal(await preview!.evaluate(frame => frame.contentDocument), null);
    assert.equal(await frame!.$eval("#fixture-preview", paragraph => paragraph.textContent), "Current preview");
    assert.equal(await frame!.evaluate(() => document.fullscreenEnabled), true);
    assert.equal(new URL(frame!.url()).pathname, basePath + "/api/preview/public-a/");

    await page.goBack();
    await page.waitForSelector('[data-artifact-id="public-a"]');
    assert.equal(await page.$('head meta[name="robots"]'), null);
    await page.goForward();
    await page.waitForSelector("main [data-artifact-version]");
    assert.equal(await page.$eval('head meta[name="robots"]', meta => meta.content), "noindex, nofollow");
    await page.setViewport({ width: 1400, height: 900 });
    await openReaderMore(page);
    await page.locator('.device-switch [aria-label="Tablet"]').click();
    await page.waitForFunction(() => Math.round(document.querySelector(".fs-stage")!.getBoundingClientRect().width) === 834);
    await page.click('.device-switch [aria-label="Mobile"]');
    await page.waitForFunction(() => Math.round(document.querySelector(".fs-stage")!.getBoundingClientRect().width) === 400);
    await page.keyboard.press('Escape');
    await page.locator('.reader-heading .official-version-trigger').click();
    const previousVersion = await page.waitForSelector('.official-version-option[href*="ver-prior"]');
    await previousVersion!.click();
    await page.waitForFunction(() => (document.querySelector("[data-artifact-version]") as HTMLElement)?.dataset.artifactVersion === "ver-prior");
    assert.equal(page.url(), api.apiUrl + "/s/public-a?version=ver-prior");
    await openReaderMore(page);
    await page.click('::-p-text(Version history)');
    await page.waitForSelector('.ver-row:nth-of-type(2)');
    assert.equal(await page.$$eval(".ver-row", rows => rows.length), 2);
    assert.equal(await page.$$eval('[role="dialog"] [data-ui-action="download"]', buttons => buttons.length), 2);
    await page.waitForFunction(() => {
      const button = document.querySelector('[role="dialog"] button[aria-label="Close"]');
      const rect = button?.getBoundingClientRect();
      return rect && button!.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2));
    });
    await page.click('[role="dialog"] button[aria-label="Close"]');
    assert.equal(await page.$eval("[data-artifact-version]", version => (version as HTMLElement).dataset.artifactVersion), "ver-prior");
    const earlierFrame = await (await page.waitForSelector("main iframe"))!.contentFrame();
    await earlierFrame!.waitForSelector("#fixture-preview");
    assert.equal(await earlierFrame!.$eval("#fixture-preview", paragraph => paragraph.textContent), "Earlier preview");
  });
}

for (const basePath of ["", "/team/artifacts"]) {
  test(`Chromium publishes HTML and opens it at ${basePath || "/"}`, { timeout: 30_000 }, async t => {
    const api = await startFixtureApi(t, { apiPath: basePath });
    api.routeWeb(await startWeb(t, api.apiUrl, { basePath, publicUrl: api.apiUrl }));
    const browser = await openChromium(t);
    const page = await browser.newPage();
    page.setDefaultTimeout(6000);

    const anonymous = await page.goto(api.apiUrl + "/publish");
    assert.equal(anonymous!.status(), 200);
    assert.equal(anonymous!.headers()["cache-control"], "private, no-store");
    assert.equal(anonymous!.headers()["x-robots-tag"], "noindex, nofollow");
    assert.equal(await page.$("main textarea"), null);
    assert.equal(await page.$eval("main a[data-sign-in='team']", link => link.pathname), basePath + "/api/auth/login");

    await browser.defaultBrowserContext().setCookie({
      name: "reslope_session", value: "member", domain: new URL(api.apiUrl).hostname,
    });
    await page.goto(api.apiUrl + "/");
    await page.waitForFunction(() => !document.getElementById("web-state"));
    assert.equal(await page.$('head meta[name="robots"]'), null);
    await page.evaluate(() => { window.publishNavigation = "same document"; });
    await page.goto(api.apiUrl + "/publish");
    await page.waitForSelector("main textarea[name=html]");
    assert.equal(page.url(), api.apiUrl + "/publish");
    assert.equal(await page.evaluate(() => window.publishNavigation), undefined);
    assert.equal(await page.$eval('head meta[name="robots"]', meta => meta.content), "noindex, nofollow");
    assert.equal(await page.$eval("main select[name=visibility]", select => select.value), "private");

    const html = "<h2 id=web-proof>Published HTML preview</h2>";
    await page.type("main textarea[name=html]", html);
    await page.type("main textarea[name=description]", "Published by the browser");
    await page.type("main input[name=title]", "Too large");
    await page.click("main button[type=submit]");
    await page.waitForSelector("main [role=alert]");
    assert.match(await page.$eval("main [role=alert]", alert => alert.textContent), /exceeds the upload limit/);
    assert.equal(await page.$eval("main textarea[name=html]", field => field.value), html);
    assert.equal(page.url(), api.apiUrl + "/publish");

    await page.$eval("main input[name=title]", input => input.select());
    await page.type("main input[name=title]", "Published web fixture");
    if (basePath) await page.select("main select[name=visibility]", "team");
    await page.click("main button[type=submit]");
    if (basePath) {
      await page.waitForSelector("main [data-publication-saved]");
      assert.match(await page.$eval("main [data-publication-saved]", notice => notice.textContent), /HTML was published.*access/);
      assert.equal(await page.$eval("main [data-publication-saved] a", link => link.href), api.apiUrl + "/s/web-1");
      await page.click("main [data-publication-saved] button");
    }
    await page.waitForFunction(() => document.querySelector("main h1")?.textContent === "Published web fixture");
    assert.equal(page.url(), api.apiUrl + "/s/web-1");
    assert.equal(await page.$eval("main [data-artifact-description]", desc => desc.textContent), "Published by the browser");
    assert.equal(await page.$eval("main [data-artifact-version]", version => (version as HTMLElement).dataset.artifactVersion), "web-version");
    const frame = await (await page.waitForSelector("main iframe"))!.contentFrame();
    await frame!.waitForSelector("#web-proof");
    assert.equal(await frame!.$eval("#web-proof", heading => heading.textContent), "Published HTML preview");
    assert.equal(await page.$("#web-proof"), null);
    assert.equal(api.publications.length, basePath ? 3 : 2);
    const saved = api.publications.at(-1);
    assert.match(saved.key, /^[a-f0-9]{32}$/);
    assert.notEqual(api.publications[0].key, saved.key);
    if (basePath) assert.deepEqual(api.publications[1], saved);
    assert.deepEqual(saved.body, { html, title: "Published web fixture", description: "Published by the browser", visibility: basePath ? "team" : "private" });
    assert.equal(saved.origin, new URL(api.apiUrl).origin);
  });
}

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
    const frame = await preview!.contentFrame();
    await frame!.waitForSelector("#fixture-preview");
    assert.equal(await frame!.$eval("#fixture-preview", text => text.textContent), "Shared preview ver-old");
    assert.equal(await preview!.evaluate(frame => frame.contentDocument), null);
    assert.equal(await frame!.evaluate(() => document.referrer), "");
    assert.equal(await frame!.evaluate(() => document.fullscreenEnabled), true);
    assert.equal(new URL(frame!.url()).searchParams.get("__artifact_share"), "share-public");

    const parent = await browser.newPage();
    await parent.setContent(`<iframe src="${api.apiUrl}/v/share-public"></iframe>`);
    const embedded = await (await parent.waitForSelector("iframe"))!.contentFrame();
    await embedded!.waitForSelector("main [data-artifact-version]");
    await parent.close();

    await page.waitForFunction(() => !document.getElementById("web-state"));
    await revealReader(page);
    const [directory] = await Promise.all([page.waitForNavigation(), page.click(".reader-header [data-viewer-return]")]);
    assert.equal(new URL(page.url()).pathname, basePath + "/");
    assert.equal(directory!.headers()["x-frame-options"], "SAMEORIGIN");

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
    const unlocked = await (await page.waitForSelector("main iframe"))!.contentFrame();
    await unlocked!.waitForSelector("#fixture-preview");
    assert.equal(await unlocked!.$eval("#fixture-preview", text => text.textContent), "Shared preview ver-share");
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
  const frame = await (await page.waitForSelector(".fs-frame"))!.contentFrame();
  await frame!.waitForFunction(() => document.querySelector(":target")?.textContent === "Field observations");
  assert.equal(new URL(frame!.url()).pathname, basePath + "/api/preview/public-a/" + file);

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
  const frame = await frameElement!.contentFrame();
  await frame!.waitForSelector("h1");
  await frame!.evaluate(() => { window.previewState = "open report"; });

  for (const width of [1440, 390]) {
    await page.setViewport({ width, height: 844 });
    await page.waitForFunction(() => document.querySelector(".fs-frame")!.getBoundingClientRect().top === 0);
    const before = await frameElement!.boundingBox();
    await page.locator(".reader-toggle").click();
    await page.waitForSelector('.reader-toggle[aria-expanded="true"]');
    assert.equal(await page.$("[data-package-directory], .reader-home"), null);
    const after = await frameElement!.boundingBox();
    assert.deepEqual(after, before);
    assert.equal(await frame!.evaluate(() => window.previewState), "open report");
    await page.locator(".reader-toggle").click();
  }

  await page.locator(".reader-toggle").click();
  await page.locator('#reader-tools [aria-label="More"]').click();
  await page.locator(".reader-card [data-package-directory]").click();
  await frame!.waitForFunction(() => document.querySelector("h1")?.textContent === "Files");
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
    await page.waitForSelector(".reader-header > a", { visible: true });
    await page.locator('#reader-tools [aria-label="More"]').click();
    for (const selector of [".reader-header > a", ".reader-card", ".reader-close"]) {
      const box = await (await page.waitForSelector(selector))!.boundingBox();
      assert.ok(box!.x >= left && box!.y >= top && box!.x + box!.width <= width - right &&
        box!.y + box!.height <= height - bottom, selector);
    }
    const preview = await frame!.boundingBox();
    assert.equal(preview!.width, width);
    assert.equal(preview!.y, 0);
  }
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
  const place = async (label: string) => {
    await page.locator('[aria-label="Panel position"]').click();
    await page.locator(`[role="menuitemradio"] ::-p-text(${label})`).click();
  };
  await place("Floating");
  await page.waitForSelector('.activity-panel[data-mode="float"]');
  const bounds = async () => (await (await page.$(".fs-frame"))!.boundingBox());
  assert.deepEqual(await bounds(), { x: 0, y: 0, width: 1280, height: 800 });
  await place("Left side");
  await page.waitForSelector('.activity-panel[data-mode="dock"][data-side="left"]');
  assert.equal((await bounds())!.x, 380);
  await place("Right side");
  await page.waitForSelector('.activity-panel[data-mode="dock"][data-side="right"]');
  assert.deepEqual(await bounds(), { x: 0, y: 0, width: 900, height: 800 });
  await place("Floating");
  await page.locator('.activity-panel [aria-label="Close comments"]').click();
  await page.locator(".reader-close").click();
  await page.waitForSelector('.reader-indicator[data-side="left"]');
});

test("signed-in readers can return Home and use the directory action in the phone reader", async t => {
  const api = await startFixtureApi(t, { folderPreview: true });
  api.routeWeb(await startWeb(t, api.apiUrl, { publicUrl: api.apiUrl }));
  const browser = await openChromium(t);
  const page = await browser.newPage();
  await page.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true });
  await page.emulateMediaFeatures([{ name: "prefers-reduced-motion", value: "reduce" }]);
  await browser.defaultBrowserContext().setCookie({ name: "reslope_session", value: "member", domain: new URL(api.apiUrl).hostname });
  await page.goto(api.apiUrl + "/s/public-a");
  await openReaderMore(page);
  await page.waitForSelector(".reader-home", { visible: true });
  assert.equal(await page.$eval(".reader-home", el => el.textContent), "Home");
  assert.equal(await page.$eval(".reader-home", el => (el as HTMLAnchorElement).href), api.apiUrl + "/");
  await page.locator(".reader-card [data-package-directory]").click();
  const frame = await (await page.waitForSelector(".fs-frame"))!.contentFrame();
  await frame!.waitForFunction(() => document.querySelector("h1")?.textContent === "Files");
  await openReaderMore(page);
  await Promise.all([page.waitForNavigation(), page.locator(".reader-home").click()]);
  assert.equal(page.url(), api.apiUrl + "/");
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
    await page.locator('button[aria-label="Show artifact actions"]').click();
    const trigger = 'button[aria-label="Share"]';
    const search = 'input[aria-label="Add people by name or email"]';
    const audience = '.unified-audience select';
    const button = (name: string) => page.locator(`::-p-aria([name="${name}"][role="button"])`);
    const status = (text: string) => page.waitForFunction(value => [...document.querySelectorAll('[role="status"], .ds-toast-title')].some(el => el.textContent.trim() === value || el.classList.contains("unified-footer-status") && el.textContent.includes(value)), {}, text);

    await page.locator(trigger).click();
    await page.waitForSelector(`${audience}:not(:disabled)`);
    assert.ok(await page.$eval(".unified-share", dialog => {
      const bounds = dialog.getBoundingClientRect();
      const copy = dialog.querySelector(".sharing-copy-button")!.getBoundingClientRect();
      return dialog.contains(document.activeElement) && bounds.left >= 0 && bounds.right <= innerWidth && copy.bottom <= innerHeight;
    }));
    assert.match(await page.$eval(".ds-dialog-title", title => title.textContent), /Share “Public field guide”/);
    await page.waitForFunction((selector, desktop) => (document.activeElement === document.querySelector(selector)) === desktop, {}, search, width === 1440);
    const position = await page.$eval(".unified-share", el => el.getBoundingClientRect().top);
    await page.type(search, "ana");
    await page.waitForSelector('.unified-result');
    if (width === 1440) assert.equal(await page.$eval(".unified-share", el => el.getBoundingClientRect().top), position);
    await button("Edit access for Ana Ruiz").click();
    await status("Ana Ruiz can edit. Link access unchanged.");
    assert.equal(await page.$eval(search, input => input.value), "");
    assert.equal(await page.$eval(audience, select => select.value), "tenant");
    assert.deepEqual(api.shareWrites.map(write => [write.method, write.input.roleId]), [["POST", "editor"]]);

    await page.select(audience, "private");
    await page.waitForSelector(".unified-pending");
    await button("Copy link").click();
    assert.equal(await page.evaluate(() => window.copiedLink), api.apiUrl + "/s/public-a");
    await status("Your unsaved link change isn't applied.");
    assert.equal(api.shareWrites.length, 1);
    await page.keyboard.press("Escape");
    await page.waitForSelector(".unified-share", { hidden: true });
    await status("Link access unchanged.");
    assert.equal(await page.$eval(trigger, el => el === document.activeElement), true);

    await page.locator(trigger).click();
    await page.waitForSelector(`${audience}:not(:disabled)`);
    assert.equal(await page.$eval(audience, select => select.value), "tenant");
    assert.equal(await page.$(".unified-pending"), null);
    await page.select(audience, "private");
    await button("Cancel").click();
    assert.equal(await page.$eval(audience, select => select.value), "tenant");
    await page.select(audience, "anyone");
    await page.locator(".unified-discover input").click();
    await button("Save link access").click();
    await status("Sharing settings updated");
    assert.deepEqual(api.shareWrites.at(-1).input.policy, { audience: "public", comments: true });

    await page.waitForSelector(`${audience}:not(:disabled)`);
    await page.select(audience, "passcode");
    await button("Save link access").click();
    await page.waitForSelector('.unified-passcode input');
    assert.equal(await page.$eval(".unified-passcode input", field => field.value), "code-2468");
    await page.waitForSelector(".unified-pending", { hidden: true });
    await page.waitForSelector(".sharing-copy-button:not(:disabled)");
    await button("Copy link and passcode").click();
    await page.waitForFunction(() => window.copiedLink?.includes("code-2468"));
    assert.equal(await page.evaluate(() => window.copiedLink), api.apiUrl + "/s/public-a\nPasscode: code-2468");
    await page.select(audience, "private");
    await button("Save link access").click();
    await page.waitForSelector(".unified-passcode", { hidden: true });
    await page.waitForSelector(`${audience}:not(:disabled)`);
    await page.keyboard.press("Escape");
    await page.waitForSelector(".unified-share", { hidden: true });
    await page.goto(api.apiUrl + "/s/public-a?version=ver-prior");
    await page.locator('button[aria-label="Show artifact actions"]').click();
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
  await openMenu("Share");
  await page.waitForSelector('.unified-member');
  assert.match(await page.$eval(".unified-members", el => el.textContent), /Workspace admin · full access · direct: view/);

  const search = '.unified-search input';
  await page.type(search, "ana");
  await page.waitForSelector('.unified-result');
  api.refuseNextShareWrite();
  await page.keyboard.press("Enter");
  await page.waitForFunction(() => document.querySelector('[role="alert"]')?.textContent.includes("Could not change access"));
  assert.equal(await page.$eval(search, el => el.value), "ana");
  await item("Try again", "button").click();
  await page.waitForSelector('.unified-member button[aria-label="Access for Ana Ruiz"]');
  assert.deepEqual(api.shareWrites.map(write => write.input.roleId), ["viewer", "viewer"]);

  await openMenu("Access for Ana Ruiz");
  await item("Can comment", "menuitemradio").click();
  await page.waitForFunction(() => document.querySelector('button[aria-label="Access for Ana Ruiz"]')?.textContent.trim() === "Can comment");
  assert.deepEqual(api.shareWrites.at(-1).input, { roleId: "commenter", expectedRevision: 1 });
  await page.waitForSelector('[role="menu"]', { hidden: true });

  await openMenu("Access for Ana Ruiz");
  await item("Remove access", "menuitem").click();
  await page.waitForSelector('button[aria-label="Access for Ana Ruiz"]', { hidden: true });
  await page.waitForFunction(() => document.querySelector(".unified-share-toasts")?.textContent.includes("They can still view through the link."));
  await page.locator('::-p-aria(Undo[role="button"])').filter(button =>
    button.closest(".ds-toast")!.textContent.includes("Removed access for Ana Ruiz.")).click();
  await page.waitForSelector('button[aria-label="Access for Ana Ruiz"]');
  assert.deepEqual(api.shareWrites.map(write => write.method), ["POST", "POST", "PATCH", "DELETE", "POST"]);
  assert.equal(api.shareWrites.at(-1).input.roleId, "commenter");

  await page.browserContext().setCookie({ name: "reslope_session", value: "viewer", domain: "127.0.0.1" });
  await page.reload();
  await openMenu("Show artifact actions");
  await openMenu("Share");
  await page.waitForSelector(".unified-member");
  assert.match(await page.$eval(".unified-share", el => el.textContent), /Only Sam Kim and people who can manage it/);
  assert.equal(await page.$(".unified-search input, .unified-audience select, .unified-member button"), null);
  await item("Copy link", "button").click();
  assert.equal(api.shareWrites.length, 5);

  await page.browserContext().setCookie({ name: "reslope_session", value: "signed-out", domain: "127.0.0.1" });
  await page.reload();
  await openMenu("Show artifact actions");
  await openMenu("Share");
  await page.waitForSelector(".unified-share .ds-banner a[href*='/api/auth/login']");
  assert.match(await page.$eval(".unified-share", el => el.textContent), /Sign in to add people or change link access/);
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
    assert.equal(await page.$eval(".reader-share", button => (button as HTMLElement).innerText), "Private");
    assert.equal(await page.$$eval(".reader-share svg", icons => icons.length), 1);
    assert.equal(await page.$(".reader-access"), null);
    assert.equal(await page.$eval(".reader-share", button => button.getAttribute("aria-description")), "Private");
    assert.ok(await page.$eval(".reader-close", button => button.getBoundingClientRect().right <= innerWidth));
  }
  await page.locator(".reader-share").click();
  await page.waitForSelector('.unified-share[role="dialog"]', { visible: true, timeout: 3000 });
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
    if (!request.url().endsWith("/api/me/folders/import")) return request.continue();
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
    if (!request.url().endsWith("/api/auth/logout")) return request.continue();
    assert.equal(request.method(), "POST");
    return request.respond({ contentType: "application/json", body: JSON.stringify({ ok: ++attempts > 1 }) });
  });
  await page.goto(api.apiUrl + "/explore");
  await page.locator(".account-trigger > button").click();
  const signOut = page.locator('.auth-menu ::-p-text(Sign out)');
  await signOut.click();
  await page.waitForSelector(".auth-menu [role=alert]");
  assert.equal(new URL(page.url()).pathname, "/explore");
  await Promise.all([page.waitForNavigation(), signOut.click()]);
  assert.equal(new URL(page.url()).pathname, "/");
  assert.equal(attempts, 2);
});
