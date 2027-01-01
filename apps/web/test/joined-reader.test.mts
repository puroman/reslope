import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { PREVIEW_INTERACTION_EVENT } from "@reslope/contracts/browser";
import { frameOf, openChromium, revealReader } from "./chromium.mts";
import { startFixtureApi, startWeb } from "./fixtures.mts";

async function joinedReader(t: TestContext) {
  const basePath = "/team";
  const api = await startFixtureApi(t, { readerFixture: true, apiPath: basePath });
  api.routeWeb(await startWeb(t, api.apiUrl, { publicUrl: api.apiUrl, basePath }));
  const browser = await openChromium(t, { bar: true });
  await browser.setCookie({ name: "reslope_session", value: "member", domain: "127.0.0.1" });
  const page = await browser.newPage();
  page.setDefaultTimeout(5000);
  await page.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true });
  await page.emulateMediaFeatures([{ name: "prefers-reduced-motion", value: "reduce" }]);
  api.changeReader({ appMember: true, uses: ["db"], permissions: { canEditContent: false } });
  api.changePreview(() => ({ body: `<!doctype html><body><p>Instructions</p><button>Start session</button><input aria-label="Draft">
    <script>
      function useApp(event) {
        if (event.isTrusted) parent.postMessage({ type: "${PREVIEW_INTERACTION_EVENT}", activity: true }, "*");
      }
      document.querySelector("button").onclick = useApp;
      document.querySelector("input").oninput = useApp;
    </script></body>` }));
  const open = async (route: string) => {
    await page.goto(api.apiUrl + route);
    const frame = await frameOf(await page.waitForSelector(".fs-frame"));
    await frame.waitForSelector("button");
    return frame;
  };
  return { api, page, open, launch: "/launch/fixture-reader/" + "a".repeat(64) };
}

const offer = '[aria-label="Keep this app handy"]';
test("a joined app offers pin and shortcut after real use, once per account and app", async t => {
  const { api, page, open } = await joinedReader(t);
  await page.setRequestInterception(true);
  page.on("request", req => {
    if (req.url().endsWith("/api/v1/me/pins/q3") && req.method() === "PUT") void req.respond({ status: 200, body: "{}" });
    else void req.continue();
  });
  const frame = await open("/s/q3");
  await frame.click("p");
  await frame.evaluate(() => document.querySelector("button")!.click());
  await page.keyboard.press("Escape");
  assert.equal(await page.$(offer), null);
  await frame.click("button");
  await page.waitForSelector(offer, { visible: true });
  const pin = page.waitForRequest(r => r.url().endsWith("/api/v1/me/pins/q3") && r.method() === "PUT");
  await page.locator(offer + " ::-p-text(Pin)").click();
  assert.equal((await pin).headers()["reslope-account"], "synthetic-private-user-id");
  await page.waitForSelector(offer + " ::-p-text(Pinned)");
  await page.locator(offer + " ::-p-text(Create shortcut)").click();
  await page.waitForSelector('::-p-aria([name="Create shortcut"][role="dialog"])');
  await page.keyboard.press("Escape");
  await (await open("/s/q3")).click("button");
  assert.equal(await page.$(offer), null);
  api.changeReader({ appMember: true, discussion: { userId: "second-account", siteId: "fixture-reader", filePath: "index.html", packagePaths: false, oidcEnabled: true } });
  await (await open("/s/q3")).click("button");
  await page.waitForSelector(offer);
  await page.evaluate(() => localStorage.clear());
  api.changeReader({ uses: ["db"] });
  await (await open("/s/q3")).click("button");
  assert.equal(await page.$(offer), null, "ordinary readers do not get a join prompt");
  api.changeReader({ appMember: true, uses: ["db"] });
  await (await open("/s/q3")).type("input", "2");
  await page.locator(offer + ' [aria-label="Dismiss"]').click();
  await page.waitForSelector(offer, { hidden: true });
  await (await open("/s/q3")).click("button");
  assert.equal(await page.$(offer), null);
});

test("a shortcut keeps the running frame across an access check and defers version changes until requested", async t => {
  const { api, page, open, launch } = await joinedReader(t);
  const frame = await open(launch);
  assert.equal(await page.$(".reader-bar"), null);
  await page.waitForSelector(".reader-indicator[data-placed]");
  await revealReader(page);
  assert.equal(await page.$eval(".reader-back a", el => el.getAttribute("href")), "/team");
  await frame.type("input", "42");
  assert.equal(await page.$(offer), null);
  api.advanceReaderVersion();
  const loaded = page.waitForResponse(r => r.url().includes("/launch/fixture-reader/") && r.request().resourceType() === "fetch");
  await page.evaluate(() => {
    Object.defineProperty(document, "hidden", { configurable: true, value: true });
    document.dispatchEvent(new Event("visibilitychange"));
    Reflect.deleteProperty(document, "hidden");
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await loaded;
  await page.waitForSelector(".fs-frame", { visible: true });
  assert.equal(await frame.$eval("input", el => el.value), "42");
  await page.locator("::-p-text(Refresh to view)").click();
  await page.waitForSelector('[data-artifact-version="ver-next"]');
  assert.ok(frame.detached);
  api.changeLaunch("revoked");
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await page.waitForSelector("::-p-text(Can’t open this shortcut)");
  assert.equal(await page.$("iframe"), null);
});

test("a live editor keeps active work through automatic refresh and gets the latest version on reopening", async t => {
  const { api, page, open } = await joinedReader(t);
  api.changeReader({ uses: ["db"] });
  const frame = await open("/s/q3");
  await frame.type("input", "Draft");
  // Let the frame message reach the host before simulating the next publication.
  await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
  const automatic = () => page.evaluate(() => window.dispatchEvent(new CustomEvent("reslope:refresh", {
    cancelable: true, detail: { automatic: true, versionId: "ver-next" },
  })));
  assert.equal(await automatic(), false);
  api.advanceReaderVersion();
  await page.evaluate(() => window.dispatchEvent(new Event("reslope:official-changed")));
  await page.waitForSelector(".version-toast");
  assert.equal(await frame.$eval("input", el => el.value), "Draft");
  await page.locator('.version-toast [aria-label="Dismiss"]').click();
  await page.waitForSelector(".version-toast", { hidden: true });
  await open("/s/q3");
  await page.waitForSelector('[data-artifact-version="ver-next"]');
  assert.equal(await automatic(), true);
});
