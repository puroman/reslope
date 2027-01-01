import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import test from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { answerApi, listen, pathOf, sendJson, sendUpload } from "../../../apps/desktop/test/server.mts";
import { openChromium } from "../../../apps/web/test/chromium.mts";
import { startLocalGateway } from "../../../scripts/migration/local-gateway.mjs";
import { startDesktop, startInterface } from "./desktop-app.mts";

/** Every address of `routes.tsx`, so a new one is visited too. */
async function routePaths(values: Record<string, string>) {
  const source = await readFile(fileURLToPath(new URL("../../../apps/web/src/routes.tsx", import.meta.url)), "utf8");
  const paths = [...source.matchAll(/\bid: "[\w-]+", path: "([^"]+)"/g)].map(match => match[1]);
  assert.equal(paths.length, source.match(/\bid: "/g)!.length - 1, "every route but the library, which is the index");
  return ["/", ...paths].map(path => path.replace(/:\w+/g, name => {
    assert.ok(values[name], "a value for " + path);
    return values[name];
  }).replace(/\/\*$/, "/").replace(/^\*$/, "/unknown"));
}

for (const basePath of ["", "/tools"]) {
  test("The shipped interface runs without the web server at " + (basePath || "/"), async t => {
    const { browser, shipped, traffic, gateway, database, publish, signIn } = await startDesktop(t, basePath);
    // A picture at another host must not be requested.
    await database.pool.query("UPDATE users SET avatar_url='https://pictures.example.test/owner.png'");
    const slug = await publish("<!doctype html><title>Q</title><h1>Net revenue grew</h1>", "Quarter in review");

    const page = await browser.newPage();
    page.setDefaultTimeout(15_000);
    const failures: string[] = [], requests: { type: string; url: URL }[] = [];
    page.on("pageerror", error => { failures.push(String(error)); });
    // The browser says here what the page's policy stopped.
    page.on("console", message => { if (/Content Security Policy/i.test(message.text())) failures.push(message.text() + " in " + message.location().url); });

    await page.setViewport({ width: 1280, height: 800 });
    await signIn(page);
    // The material of the window shows through the open sidebar: nothing from it up to the page may have a fill.
    await page.waitForSelector("#feed-filters", { visible: true });
    assert.deepEqual(await page.evaluate(() => {
      const filled: string[] = [];
      for (let element = document.getElementById("feed-filters"); element; element = element.parentElement) {
        const { backgroundColor, backgroundImage } = getComputedStyle(element);
        if (backgroundColor !== "rgba(0, 0, 0, 0)" || backgroundImage !== "none") filled.push(`${element.localName}.${element.className}: ${backgroundColor}`);
      }
      return filled;
    }), []);
    const card = `main a[href^="${basePath}/s/${slug}"]`;
    await page.waitForSelector(card, { visible: true });
    assert.ok(await page.evaluate(() => document.querySelector("main")!.textContent!.includes("Quarter in review")));
    assert.equal(await page.evaluate(() => document.querySelectorAll('img[src*="pictures.example.test"]').length), 0);
    const loads = shipped.pages.length;
    page.on("request", request => { requests.push({ type: request.resourceType(), url: new URL(request.url()) }); });

    const showsArtifact = async () => {
      const frame = await page.waitForFrame(candidate => candidate.parentFrame() === page.mainFrame() && candidate.url().includes("/api/preview/" + slug));
      await frame.waitForFunction(() => document.querySelector("h1")?.textContent === "Net revenue grew");
    };
    await page.locator(card).click();
    const iframe = await page.waitForSelector("main iframe[aria-label]");
    await showsArtifact();
    const sandbox = await iframe!.evaluate(element => (element as HTMLIFrameElement).getAttribute("sandbox"));
    assert.ok(sandbox !== null && !sandbox.includes("allow-same-origin"), String(sandbox));
    assert.equal(await iframe!.evaluate(element => (element as HTMLIFrameElement).contentDocument), null);
    assert.equal(new URL(page.url()).pathname, `${basePath}/s/${slug}`);
    assert.match(await page.title(), /^Quarter in review — /);
    assert.equal(shipped.pages.length, loads, "the click loads data, not another page");

    // The same address opened from the start, as after a reload.
    await page.reload();
    await showsArtifact();
    assert.equal(shipped.pages.length, loads + 1);
    assert.deepEqual(failures.splice(0), []);

    const share = await page.evaluate(async url => {
      const response = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ policy: "public", mode: "view" }) });
      return (await response.json()).token as string;
    }, `${gateway.publicUrl}/api/v1/artifacts/${slug}/shares`);
    assert.ok(share);
    for (const path of await routePaths({ ":slug": slug, ":token": share, ":id": "unknown", ":account": "a".repeat(64) })) {
      await page.goto(gateway.publicUrl + path);
      await page.waitForFunction(() => document.querySelector("#app")!.childElementCount && document.title)
        .catch(cause => { throw new Error([path + " stayed empty", ...failures].join("\n"), { cause }); });
      // Puppeteer's own idle check still counts the live updates of pages that are gone.
      for (let seen = -1; seen < requests.length;) { seen = requests.length; await delay(400); }
      assert.equal(/^(Page not found|Access denied|Could not load this page)/.test(await page.title()), path === "/unknown", path);
      if (path.startsWith("/for-agents")) assert.ok(await page.$(`main a[target=_blank][rel=noopener][href="${basePath}${path}"]`), path);
      assert.deepEqual(failures.splice(0).map(failure => path + ": " + failure), []);
    }

    // Only some browsers ask for the icon, so its address is checked too.
    const icon = await page.$eval("link[rel=icon]", link => link.href);
    assert.ok(icon.startsWith(shipped.origin) && (await fetch(icon)).ok, icon);

    // The server got page loads and API requests, and the page asked for nothing else.
    assert.deepEqual(shipped.refused, []);
    assert.deepEqual(traffic.filter(({ backend, pathname }) => backend === "api" && !pathname.startsWith(basePath + "/api/")), []);
    assert.equal(traffic.filter(({ backend }) => backend === "web").length, shipped.pages.length);
    const { origin } = new URL(gateway.publicUrl);
    assert.deepEqual(requests.filter(({ type, url }) => !["data:", "blob:"].includes(url.protocol) && url.origin !== shipped.origin &&
      !(url.origin === origin && (type === "document" || url.pathname.startsWith(basePath + "/api/")))).map(({ type, url }) => type + " " + url.href), []);
    const counts = Object.fromEntries(Object.entries(Object.groupBy(requests, ({ type }) => type)).map(([type, of]) => [type, of!.length]));
    console.log(`${basePath || "/"} ${JSON.stringify(counts)}`);
    for (const type of ["document", "script", "stylesheet", "font", "fetch"]) assert.ok(counts[type], type);
  });
}

// The window tests of the desktop app wait for the same words, with the same server, but they need a screen.
test("A visitor goes through the pages of a server that says as little as it may", async t => {
  const browser = await openChromium(t), shipped = await startInterface(t, "/Studio");
  const gateway = await startLocalGateway({ basePath: "/Studio" });
  t.after(gateway.close);
  const api = createServer((request, response) => {
    const path = pathOf(request).slice("/Studio".length);
    if (path.startsWith("/api/preview/")) sendUpload(response, "<!doctype html><title>Upload</title>");
    else sendJson(response, answerApi("Studio", ["guide"], path));
  });
  t.after(() => { api.closeAllConnections(); api.close(); });
  gateway.use({ api: await listen(api), web: shipped.origin });

  const page = await browser.newPage();
  page.setDefaultTimeout(10_000);
  const home = "Sign in to see the artifacts shared with you.", guide = "This page opens in your browser.";
  /** Waits for a word, which the page before must not have shown. */
  async function shows(text: string, go: () => Promise<unknown>) {
    assert.ok(!(await page.evaluate(() => document.body.innerText)).includes(text), "already there: " + text);
    await go();
    await page.waitForFunction(text => document.body?.innerText.includes(text), {}, text);
  }
  await shows(home, () => page.goto(gateway.publicUrl + "/"));
  await shows("Public", () => page.goto(gateway.publicUrl + "/?scope=public"));
  await page.waitForFunction(() => document.body.innerText.includes("guide of Studio"));
  await page.evaluate(() => document.querySelector<HTMLElement>('main a[href="/Studio/s/guide"]')!.click());
  await page.waitForSelector('main iframe[aria-label="Preview of guide of Studio"]');
  await shows(guide, () => page.goto(gateway.publicUrl + "/for-agents"));
  await shows("guide of Studio", () => page.goBack());
  await shows("Public", () => page.goBack());
  await shows(home, () => page.goBack());
  await shows("Public", () => page.goForward());
});
