import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { openChromium } from "./chromium.mts";
import { startFixtureApi, startWeb } from "./fixtures.mts";

const at = Date.now(), message = { available: true, readAt: null, agent: false, mentioned: true, siteTitle: "Field guide", versionNumber: 2, shared: false, shareLabel: null, threadId: "thread", messageId: "message", author: "Ada" };
const all = [
  { ...message, id: "opinion", artifact: { slug: "notes", versionId: "v1" }, createdAt: at - 7_200_000, excerpt: "Does the summary say enough?" },
  { ...message, id: "colors", artifact: { slug: "guide", versionId: "v1" }, createdAt: at - 60_000, agent: true, author: "Claude", excerpt: "It is for every page.", ask: { question: "Which color?", blocking: true, options: [{ id: "red", label: "Red", detail: "Loud" }, { id: "blue", label: "Blue", suggested: true }] } },
  { ...message, id: "date", createdAt: at - 3_600_000, excerpt: "", ask: { question: "Send it today?", blocking: false, options: [{ id: "yes", label: "Yes" }, { id: "no", label: "No" }] } },
  { ...message, id: "news", createdAt: at - 1000, mentioned: false, excerpt: "I updated the notes." },
  { id: "gone", createdAt: at, readAt: null, available: false },
];

async function start(t: TestContext, width = 1280) {
  const api = await startFixtureApi(t, { readerFixture: true });
  api.routeWeb(await startWeb(t, api.apiUrl, { publicUrl: api.apiUrl }));
  const browser = await openChromium(t), page = await browser.newPage(), sent: unknown[][] = [], made = new Set<string>();
  await browser.defaultBrowserContext().setCookie({ name: "reslope_session", value: "member", domain: "127.0.0.1" });
  await page.setViewport({ width, height: 900 });
  await page.emulateMediaFeatures([{ name: "prefers-reduced-motion", value: "reduce" }]);
  const state = { refuse: false };
  await page.setRequestInterception(true);
  page.on("request", request => {
    const { pathname, searchParams } = new URL(request.url()), id = /\/api\/v1\/notifications\/(\w+)\/answer$/.exec(pathname)?.[1], method = request.method();
    const reply = (body: object, status = 200) => void request.respond({ status, contentType: "application/json", body: JSON.stringify(body) });
    if (id) {
      sent.push([method, id, ...request.postData() ? [JSON.parse(request.postData()!)] : []]);
      if (state.refuse) return reply({}, 500);
      made[method === "DELETE" ? "delete" : "add"](id);
      return reply({ ok: true });
    }
    if (pathname !== "/api/v1/notifications" || method !== "GET") return void request.continue();
    if (searchParams.has("badge")) return reply({ hasUnread: true, waiting: 3 - made.size });
    reply({ items: all.filter(item => searchParams.get("show") === "now" ? !made.has(item.id) : made.has(item.id)), nextCursor: null });
  });
  await page.goto(api.apiUrl + "/");
  if (await page.$eval("#feed-filters", rail => rail.hasAttribute("inert"))) await page.locator(".app-toggle [aria-controls=feed-filters]").click();
  await page.locator("#feed-inbox").click();
  await page.waitForSelector("[data-message]");
  const rows = () => page.$$eval("[data-message]", rows => rows.map(row => row.getAttribute("data-message")));
  const opens = (id: string | null) => page.waitForFunction(id => (document.querySelector("article[data-open]")?.getAttribute("data-open") ?? null) === id, {}, id);
  return { page, sent, state, rows, opens };
}

test("the inbox is a page where the keyboard answers one question after the other", { timeout: 60_000 }, async t => {
  const { page, sent, rows, opens } = await start(t);
  assert.equal(new URL(page.url()).pathname, "/inbox");
  assert.equal(await page.$("[role=dialog]"), null);
  // Whoever has stopped comes first, and then who has waited longest. What only tells something comes last.
  assert.deepEqual(await rows(), ["colors", "opinion", "date", "news"]);
  await opens("colors");
  await page.waitForFunction(() => document.querySelector("#feed-inbox")!.textContent === "Inbox3");
  await page.keyboard.press("2");
  await opens("opinion");
  await page.waitForFunction(() => document.querySelector("#feed-inbox")!.textContent === "Inbox2");
  // It wants words, so a number does nothing.
  await page.keyboard.press("1");
  await page.keyboard.press("r");
  await page.keyboard.type("Yes, all of it");
  await page.keyboard.press("Enter");
  await opens("date");
  await page.keyboard.press("l");
  await page.waitForSelector('article[data-open="date"] ::-p-text(Back tomorrow)');
  assert.deepEqual(sent, [["POST", "colors", { option: "blue" }], ["POST", "opinion", { text: "Yes, all of it" }], ["POST", "date", { move: "later" }]]);
  // Everything keeps its place in the list, with what was decided.
  assert.deepEqual(await rows(), ["colors", "opinion", "date", "news"]);
  await page.keyboard.press("z");
  await page.waitForSelector('article[data-open="date"] [data-option]');
  assert.deepEqual(sent.at(-1), ["DELETE", "date"]);
});

test("a double click answers one question, and words come back when the server refuses them", { timeout: 60_000 }, async t => {
  const { page, sent, state, opens } = await start(t);
  const place = await page.$eval("[data-option=red]", option => { const { x, y } = option.getBoundingClientRect(); return [x + 20, y + 20] as const; });
  await page.mouse.click(...place);
  await opens("opinion");
  // The same with choices again under the pointer.
  await page.locator('[data-message="date"]').click();
  await page.waitForSelector("[data-option=yes]");
  const next = await page.$eval("[data-option=yes]", option => { const { x, y } = option.getBoundingClientRect(); return [x + 20, y + 20] as const; });
  await page.mouse.move(...next);
  await page.mouse.down({ clickCount: 2 } as object);
  await page.mouse.up({ clickCount: 2 } as object);
  await page.locator('[data-message="opinion"]').click();
  await opens("opinion");
  assert.deepEqual(sent, [["POST", "colors", { option: "red" }]]);
  state.refuse = true;
  await page.type("article textarea", "Not quite");
  await page.keyboard.press("Enter");
  await opens("date");
  await page.waitForSelector('[data-message="opinion"] ::-p-text(Not sent)');
  await page.locator('[data-message="opinion"]').click();
  await page.waitForSelector('article[data-open="opinion"] [role=alert]');
  assert.equal(await page.$eval("article textarea", field => (field as HTMLTextAreaElement).value), "Not quite");
});

test("the artifact opens beside the message and changes with it", { timeout: 60_000 }, async t => {
  const { page, opens } = await start(t, 1440), shows = (slug: string) => page.waitForSelector(`[data-artifact-beside="${slug}"] iframe[src*="/api/preview/${slug}/"]`);
  await page.locator("[data-artifact-link]").click();
  await shows("guide");
  // The question can still be answered, and the next one brings its own artifact.
  await page.keyboard.press("1");
  await opens("opinion");
  await shows("notes");
  assert.equal(new URL(page.url()).pathname, "/inbox");
  assert.ok(await page.$("[data-message]:not([hidden])"));
  await page.keyboard.press("o");
  await page.waitForSelector("[data-artifact-beside]", { hidden: true });
  await page.setViewport({ width: 1100, height: 900 });
  await page.keyboard.press("o");
  await shows("notes");
  await page.waitForSelector("[data-message]", { hidden: true });
  await page.keyboard.press("o");
  await page.waitForSelector("[data-message]", { visible: true });
});

test("on a phone the message takes the place of the list, and Back returns to it", { timeout: 60_000 }, async t => {
  const { page, opens } = await start(t, 390);
  assert.equal(await page.$("article"), null);
  await page.locator('[data-message="colors"]').click();
  await opens("colors");
  assert.equal(await page.$("[data-message]"), null);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  await page.locator("[data-option=blue]").click();
  await opens("opinion");
  await page.goBack();
  await page.waitForSelector("[data-message]");
  assert.equal(await page.$("article"), null);
});
