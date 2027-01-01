import assert from "node:assert/strict";
import test from "node:test";
import type { Page } from "puppeteer-core";
import { openChromium, readerItem } from "./chromium.mts";
import { startFixtureApi, startWeb } from "./fixtures.mts";
import { weak } from "./weak-text.mts";

/** What lies over a page or an artifact lets it through: its fill is not solid, and what is behind it is blurred. */
async function solid(page: Page, place: string) {
  const { fill, blur } = await page.$eval(place, element => {
    const style = getComputedStyle(element), canvas = document.createElement("canvas").getContext("2d")!;
    canvas.fillStyle = style.backgroundColor;
    canvas.fillRect(0, 0, 1, 1);
    return { fill: canvas.getImageData(0, 0, 1, 1).data[3]! / 255, blur: style.backdropFilter };
  });
  return fill < .9 && /blur\((?!0)/.test(blur) ? [] : [`${place} does not let the page through: ${Math.round(fill * 100)}% filled, ${blur}`];
}

/** Wide stripes, so that the blur does not mix them, on the color that the artifact reports. */
const striped = (canvas: string, stripes: string[]) => `<script>parent.postMessage({ __artifactCanvas: "${canvas}" }, "*")</script>
  <style>html{height:100%;background:repeating-linear-gradient(100deg,${stripes.map((color, at) => `${color} ${at * 90}px ${(at + 1) * 90}px`).join(",")})}</style>`;
/** One service that waits for its key and one that failed, for the owner. */
const connectors = JSON.stringify({ declarationHash: "a".repeat(64), connectors: ["needs_key", "live"].map(state => ({
  name: state === "live" ? "sales" : "notes", state, host: "docs.googleapis.com", hint: null, lastResult: state === "live" ? "failed" : null, lastRunAt: state === "live" ? 1_750_000_000_000 : null, stoppedReason: null,
  addedAt: state === "live" ? 1_750_000_000_000 : null, declaration: { type: "google_docs", every: "1h", requests: { notes: { documentId: "1privateDoc", into: "live/notes" } } },
})) });
const strong = ["#000", "#fff", "#e11d48", "#1d4ed8", "#facc15", "#16a34a"];

for (const [name, canvas] of [["light", "rgb(255, 255, 255)"], ["dark", "rgb(9, 9, 11)"], ["yellow", "rgb(250, 204, 21)"], ["blue", "rgb(29, 78, 216)"]] as const) for (const theme of ["light", "dark"]) {
  test(`text on every panel over a ${name} artifact with strong colors reaches 4.5:1 in the ${theme} theme`, { timeout: 120_000 }, async t => {
    const api = await startFixtureApi(t, { readerFixture: true, liveSetup: true });
    api.routeWeb(await startWeb(t, api.apiUrl, { publicUrl: api.apiUrl }));
    api.changePreview(() => ({ body: striped(canvas, strong) }));
    const browser = await openChromium(t, { bar: true }), page = await browser.newPage(), found: string[] = [];
    await browser.setCookie({ name: "reslope_session", value: "owner", domain: "127.0.0.1" });
    await page.emulateMediaFeatures([{ name: "prefers-reduced-motion", value: "reduce" }, { name: "prefers-color-scheme", value: theme }]);
    await page.setRequestInterception(true);
    page.on("request", request => void (new URL(request.url()).pathname === "/api/v1/artifacts/q3/connectors" ? request.respond({ contentType: "application/json", body: connectors }) : request.continue()));
    const look = async (what: string, place: string) => {
      await new Promise(resolve => setTimeout(resolve, 400));
      if (process.env.CONTRAST_PICTURES) await page.screenshot({ path: `${process.env.CONTRAST_PICTURES}/${name}-${theme}-${what.replaceAll(" ", "-")}.png` as `${string}.png` });
      // The bar has the color of the artifact, and nothing lies behind it. The versions are a dialog, over a page that is dimmed.
      if (place !== ".reader-bar" && !place.startsWith("[role=dialog]")) found.push(...await solid(page, place));
      found.push(...(await weak(page, place)).map(line => `${what}: ${line}`));
    };
    for (const width of [1280, 390]) {
      await page.setViewport({ width, height: 800 });
      await page.goto(api.apiUrl + "/s/q3");
      await page.waitForFunction(color => document.documentElement.dataset.canvasColor === color, {}, canvas);
      await look(`bar ${width}`, ".reader-bar");
      await page.locator('.reader-bar [aria-label^="Comments"], .reader-bar [aria-label*="comment"]').click();
      await page.waitForSelector(".activity-panel [data-thread-id], .activity-panel li");
      await look(`comments ${width}`, ".activity-panel");
      await page.goto(api.apiUrl + "/s/q3");
      await page.locator('.reader-bar [aria-label="More"]').click();
      await page.locator(readerItem("Versions")).click();
      const versions = '[role=dialog]:has(.version-list li, .version-list button)';
      await page.waitForSelector(versions, { visible: true });
      await look(`versions ${width}`, versions);
      await page.goto(api.apiUrl + "/s/q3?panel=live");
      await page.waitForFunction(color => document.documentElement.dataset.canvasColor === color, {}, canvas);
      await page.waitForSelector(".reader-live-panel ::-p-text(1privateDoc)");
      await look(`live data ${width}`, ".reader-live-panel");
      if (width < 1000) continue;
      await page.goto(api.apiUrl + "/s/q3");
      await page.locator("[aria-controls=feed-filters]").click();
      await page.waitForSelector(".reader-sidebar:not([inert]) a");
      await look("sidebar", ".reader-sidebar");
    }
    assert.deepEqual(found, []);
  });
}

for (const theme of ["light", "dark"]) test(`the sidebar of the library lets the page through and can be read where it lies over it, in the ${theme} theme`, { timeout: 120_000 }, async t => {
  const api = await startFixtureApi(t);
  api.routeWeb(await startWeb(t, api.apiUrl, { publicUrl: api.apiUrl }));
  const browser = await openChromium(t), page = await browser.newPage(), found: string[] = [];
  page.setDefaultTimeout(10_000);
  await browser.setCookie({ name: "reslope_session", value: "member", domain: "127.0.0.1" });
  await page.emulateMediaFeatures([{ name: "prefers-reduced-motion", value: "reduce" }, { name: "prefers-color-scheme", value: theme }]);
  for (const width of [820, 390]) {
    await page.setViewport({ width, height: 800 });
    await page.goto(api.apiUrl + "/?scope=owned");
    await page.locator("[aria-controls=feed-filters]").click();
    await page.waitForSelector("#feed-filters:not([inert]) a", { visible: true });
    await new Promise(resolve => setTimeout(resolve, 400));
    if (process.env.CONTRAST_PICTURES) await page.screenshot({ path: `${process.env.CONTRAST_PICTURES}/library-${theme}-${width}.png` });
    found.push(...await solid(page, "#feed-filters"), ...(await weak(page, "#feed-filters")).map(line => `${width}: ${line}`));
  }
  assert.deepEqual(found, []);
});

test("the button of the sidebar lies on nothing else, at every width, open and closed", { timeout: 120_000 }, async t => {
  const api = await startFixtureApi(t);
  api.routeWeb(await startWeb(t, api.apiUrl, { publicUrl: api.apiUrl }));
  const browser = await openChromium(t), page = await browser.newPage(), found: string[] = [];
  page.setDefaultTimeout(10_000);
  await browser.setCookie({ name: "reslope_session", value: "member", domain: "127.0.0.1" });
  await page.emulateMediaFeatures([{ name: "prefers-reduced-motion", value: "reduce" }]);
  const open = () => page.$eval(".app-toggle button", button => button.getAttribute("aria-expanded") === "true");
  for (const address of ["/?scope=owned", "/account"]) {
    await page.goto(api.apiUrl + address);
    await page.waitForSelector(".app-toggle button");
    for (const width of [360, 480, 639, 640, 768, 834, 1023, 1024, 1100, 1440]) {
      await page.setViewport({ width, height: 800 });
      for (let turn = 0; turn < 2; turn++) {
        await new Promise(resolve => setTimeout(resolve, 150));
        const wrong = await page.evaluate(() => {
          const toggle = document.querySelector(".app-toggle button")!, side = document.querySelector("#feed-filters")!;
          const open = toggle.getAttribute("aria-expanded") === "true", at = toggle.getBoundingClientRect(), edge = side.getBoundingClientRect();
          // A closed sidebar is not there. An open one covers the page on a narrow window.
          const seen = [...document.querySelectorAll("a, button, h1, input")].filter(element => element !== toggle && element.checkVisibility({ visibilityProperty: true })
            && !(open ? innerWidth < 1024 && element.closest("main") : element.closest("#feed-filters")));
          const under = seen.filter(element => {
            const { left, right, top, bottom, width } = element.getBoundingClientRect();
            return width && left < at.right - 1 && right > at.left + 1 && top < at.bottom - 1 && bottom > at.top + 1;
          }).map(element => `lies on ${element.getAttribute("aria-label") ?? element.textContent}`);
          if (open && (at.right > edge.right || at.left < edge.left + edge.width / 2)) under.push("is not at the right edge of the sidebar");
          if (!toggle.contains(document.elementFromPoint((at.left + at.right) / 2, (at.top + at.bottom) / 2))) under.push("cannot be pressed");
          return under;
        });
        const before = await open();
        found.push(...wrong.map(line => `${address} ${width} ${before ? "open" : "closed"}: ${line}`));
        await page.$eval(".app-toggle button", button => (button as HTMLElement).click());
        await page.waitForFunction(was => (document.querySelector(".app-toggle button")!.getAttribute("aria-expanded") === "true") !== was, {}, before);
      }
    }
  }
  assert.deepEqual(found, []);
});
