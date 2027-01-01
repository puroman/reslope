import assert from "node:assert/strict";
import test from "node:test";
import type { Page } from "puppeteer-core";
import { openChromium, readerItem } from "./chromium.mts";
import { startFixtureApi, startWeb } from "./fixtures.mts";

type Line = { text: string; box: number[]; ink: number[]; large: boolean };

/** Every line of text in what lies over the artifact, against the pixels that are really behind it. Answers those below WCAG AA. */
async function weak(page: Page, place: string) {
  const lines = await page.evaluate(place => {
    const canvas = document.createElement("canvas").getContext("2d", { willReadFrequently: true })!, found: Line[] = [];
    for (const root of document.querySelectorAll(place)) for (const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT); walk.nextNode();) {
      const node = walk.currentNode, element = node.parentElement!, style = getComputedStyle(element);
      if (!node.textContent!.trim() || style.visibility !== "visible" || element.closest(":disabled, [aria-disabled=true], .sr-only, .ds-avatar")) continue;
      canvas.clearRect(0, 0, 1, 1);
      canvas.fillStyle = style.color;
      canvas.fillRect(0, 0, 1, 1);
      const ink = [...canvas.getImageData(0, 0, 1, 1).data], size = Number.parseFloat(style.fontSize), range = document.createRange();
      range.selectNodeContents(node);
      for (const { left, top, width, height, right, bottom } of range.getClientRects()) {
        if (width < 4 || height < 4 || left < 0 || top < 0 || right > innerWidth || bottom > innerHeight) continue;
        if (![.1, .5, .9].every(x => { const hit = document.elementFromPoint(left + width * x, top + height / 2); return hit && (element.contains(hit) || hit.contains(element)); })) continue;
        found.push({ text: node.textContent!.trim().slice(0, 40), box: [left, top, width, height], ink, large: size >= 24 || size >= 18.66 && Number(style.fontWeight) >= 700 });
      }
    }
    return found;
  }, place);
  assert.ok(lines.length > 0, `${place} has text`);
  const hide = await page.addStyleTag({ content: "* { color: transparent !important; caret-color: transparent !important } svg { visibility: hidden !important }" });
  const picture = await page.screenshot({ type: "png", encoding: "base64" });
  await hide.evaluate(node => (node as Element).remove());
  return await page.evaluate(async (picture, lines) => {
    const image = new Image();
    image.src = "data:image/png;base64," + picture;
    await image.decode();
    const canvas = Object.assign(document.createElement("canvas"), { width: image.width, height: image.height }), draw = canvas.getContext("2d", { willReadFrequently: true })!;
    draw.drawImage(image, 0, 0);
    const light = (color: number[]) => [.2126, .7152, .0722].reduce((sum, part, at) => { const v = color[at]! / 255; return sum + part * (v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4); }, 0);
    return lines.flatMap(({ text, box: [x, y, width, height], ink, large }) => {
      const { data } = draw.getImageData(x!, y!, width!, height!), ratios: number[] = [], own = light(ink);
      for (let at = 0; at < data.length; at += 4) {
        const back = light([...data.slice(at, at + 3)]);
        ratios.push((Math.max(own, back) + .05) / (Math.min(own, back) + .05));
      }
      // The few pixels of a rounded corner or a line beside the words do not count.
      const ratio = ratios.sort((a, b) => a - b)[Math.floor(ratios.length * .03)]!;
      return ratio < (large ? 3 : 4.5) ? [`${ratio.toFixed(2)} "${text}"`] : [];
    });
  }, picture, lines);
}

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
