import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { openChromium } from "./chromium.mts";
import { startFixtureApi, startWeb } from "./fixtures.mts";

const at = Date.now(), message = { available: true, readAt: null as number | null, agent: false, mentioned: true, siteTitle: "Field guide", versionNumber: 2, shared: false, shareLabel: null, threadId: "thread", messageId: "message", author: "Ada" };
const all = [
  { ...message, id: "newest", createdAt: at - 60_000, agent: true, author: "Claude", artifact: { slug: "guide", versionId: "v1", thumbnailVersion: "v2" }, excerpt: "@Sample Member It is for every page." },
  { ...message, id: "image", createdAt: at - 3_600_000, mentioned: false, excerpt: "" },
  { id: "gone", createdAt: at - 5_000_000, readAt: null as number | null, available: false },
  { ...message, id: "opinion", createdAt: at - 7_200_000, artifact: { slug: "notes", versionId: "v1" }, excerpt: "Does the summary say enough?" },
  { ...message, id: "read", createdAt: at - 9_000_000, readAt: at - 8_000_000, excerpt: "I updated the notes." },
];

/** Answers as the server does. Two of the messages name their artifact, which an older server leaves out. */
async function start(t: TestContext, { width = 1280, pageSize = 30 } = {}) {
  const api = await startFixtureApi(t, { readerFixture: true });
  api.routeWeb(await startWeb(t, api.apiUrl, { publicUrl: api.apiUrl }));
  const browser = await openChromium(t), page = await browser.newPage(), sent: unknown[] = [], items = all.map(item => ({ ...item }));
  await browser.defaultBrowserContext().setCookie({ name: "reslope_session", value: "member", domain: "127.0.0.1" });
  await page.setViewport({ width, height: 900 });
  await page.emulateMediaFeatures([{ name: "prefers-reduced-motion", value: "reduce" }]);
  const state = { refuseLists: false, refuseMarks: false };
  await page.setRequestInterception(true);
  page.on("request", request => {
    const { pathname, searchParams: query } = new URL(request.url());
    if (/^\/api\/preview\/(?:guide|notes)\/$/.test(pathname)) return void request.respond({ contentType: "text/html", body: "<h1>An artifact</h1>" });
    if (pathname !== "/api/v1/notifications") return void request.continue();
    const reply = (body: object, status = 200) => void request.respond({ status, contentType: "application/json", body: JSON.stringify(body) });
    if (request.method() === "POST") {
      const body = JSON.parse(request.postData()!) as { id?: string; through?: number };
      sent.push(body);
      if (state.refuseMarks) return reply({}, 500);
      for (const item of items) if (body.id ? item.id === body.id : item.createdAt <= body.through!) item.readAt ??= Date.now();
      return reply({ ok: true });
    }
    // What it does not know, it refuses.
    if ([...query.keys()].some(key => !["badge", "unread", "before", "id"].includes(key))) return reply({}, 400);
    if (query.has("badge")) return reply({ hasUnread: items.some(item => item.available && !item.readAt) });
    if (state.refuseLists) return reply({}, 500);
    const older = items.filter(item => (!query.has("unread") || item.available && !item.readAt) && (!query.has("before") || item.createdAt < Number(query.get("before"))));
    const found = older.slice(0, pageSize), last = found.at(-1);
    reply({ items: found, nextCursor: last && older.length > pageSize ? { time: last.createdAt, id: last.id } : null });
  });
  const inbox = async () => {
    await page.goto(api.apiUrl + "/");
    if (await page.$eval("#feed-filters", rail => rail.hasAttribute("inert"))) await page.locator(".app-toggle [aria-controls=feed-filters]").click();
    await page.locator("#feed-inbox").click();
  };
  const shows = (...wanted: string[]) => page.waitForFunction(wanted => JSON.stringify([...document.querySelectorAll("[data-message]")].map(row => row.getAttribute("data-message"))) === wanted, {}, JSON.stringify(wanted));
  const opens = (id: string) => page.waitForFunction(id => document.querySelector("article[data-open]")?.getAttribute("data-open") === id, {}, id);
  const dots = () => page.$$eval("[data-message]", rows => rows.filter(row => row.querySelector('[aria-label="Unread"], .ds-dot')).map(row => row.getAttribute("data-message")));
  const press = (name: string, role = "button") => page.locator(`::-p-aria([name="${name}"][role="${role}"])`).click();
  return { page, sent, items, state, inbox, shows, opens, dots, press };
}

test("the inbox is a page with the newest message first, and opening one reads it", { timeout: 60_000 }, async t => {
  const { page, sent, inbox, shows, opens, dots } = await start(t);
  await inbox();
  await shows("newest", "image", "opinion", "read");
  assert.equal(new URL(page.url()).pathname, "/inbox");
  assert.equal(await page.$("[role=dialog]"), null);
  // The first one is shown, and stays unread until somebody opens it.
  await opens("newest");
  assert.deepEqual(await dots(), ["newest", "image", "opinion"]);
  assert.deepEqual(sent, []);
  assert.match(await page.$eval("article", node => node.textContent!), /^.*Claude.*Agent.*Mentioned you.*It is for every page\./);
  assert.doesNotMatch(await page.$eval("article", node => node.textContent!), /@Sample Member/);
  await page.locator('[data-message="opinion"]').click();
  await opens("opinion");
  await page.waitForFunction(() => location.hash === "#opinion");
  await page.keyboard.press("k");
  await opens("image");
  assert.match(await page.$eval("article", node => node.textContent!), /Replied in a discussion you follow.*Image attachment/);
  assert.deepEqual(sent, [{ id: "opinion" }, { id: "image" }]);
  assert.deepEqual(await dots(), ["newest"]);
  assert.equal(await page.$("[data-artifact-link] img"), null);
  // Without a picture and a version from the server, its artifact opens in its own page.
  assert.equal(await page.$eval("[data-artifact-link]", link => link.getAttribute("href")), "/notifications/image?message=message&notification=image");
});

test("Unread leaves out what was read, and Mark all read empties it", { timeout: 60_000 }, async t => {
  const { page, sent, state, inbox, shows, dots, press } = await start(t);
  await inbox();
  await shows("newest", "image", "opinion", "read");
  await press("Unread", "radio");
  await shows("newest", "image", "opinion");
  await page.waitForSelector("#feed-inbox .ds-dot");
  state.refuseMarks = true;
  await press("Mark all read");
  await page.waitForSelector("[role=alert] ::-p-text(Some notifications may not be marked as read.)");
  assert.equal((await dots()).length, 3);
  state.refuseMarks = false;
  await press("Try again");
  await page.waitForSelector("::-p-text(No unread notifications)");
  assert.deepEqual(sent.at(-1), { through: all[0]!.createdAt });
  await page.waitForSelector("#feed-inbox .ds-dot", { hidden: true });
  await press("All", "radio");
  await shows("newest", "image", "opinion", "read");
  assert.deepEqual(await dots(), []);
});

test("Load more goes on below, passes what cannot be opened, and repeats a page that failed", { timeout: 60_000 }, async t => {
  const { page, state, inbox, shows, press } = await start(t, { pageSize: 1 });
  await inbox();
  await shows("newest");
  await press("Load more");
  await shows("newest", "image");
  state.refuseLists = true;
  await press("Load more");
  await page.waitForSelector("[role=alert] ::-p-text(Could not load the inbox.)");
  await shows("newest", "image");
  state.refuseLists = false;
  await press("Try again");
  await shows("newest", "image", "opinion");
  await press("Load more");
  await shows("newest", "image", "opinion", "read");
  assert.equal(await page.$("::-p-text(Load more)"), null);
});

test("what arrives meanwhile goes on top and keeps the rest", { timeout: 60_000 }, async t => {
  const { page, items, inbox, shows, press } = await start(t, { pageSize: 2 });
  await inbox();
  await shows("newest", "image");
  await press("Load more");
  await shows("newest", "image", "opinion");
  await press("Mark all read");
  await page.waitForSelector("#feed-inbox .ds-dot", { hidden: true });
  items.unshift({ ...message, id: "later", createdAt: Date.now(), excerpt: "One more thing" });
  await page.evaluate(() => window.dispatchEvent(new Event("reslope:notifications-read")));
  await shows("later", "newest", "image", "opinion");
  await press("Load more");
  await shows("later", "newest", "image", "opinion", "read");
});

test("the artifact opens beside the message and changes with it", { timeout: 60_000 }, async t => {
  const { page, inbox, opens } = await start(t, { width: 1440 }), beside = (slug: string) => page.waitForSelector(`[data-artifact-beside="${slug}"] iframe[src*="/api/preview/${slug}/"]`);
  await inbox();
  await opens("newest");
  assert.equal(await page.$eval("[data-artifact-link] img", image => image.getAttribute("src")), "/api/thumbnails/guide?v=v2", "its picture is the attachment");
  await page.locator("[data-artifact-link]").click();
  await beside("guide");
  await page.locator('[data-message="opinion"]').click();
  await opens("opinion");
  await beside("notes");
  assert.equal(new URL(page.url()).pathname, "/inbox");
  await page.keyboard.press("o");
  await page.waitForSelector("[data-artifact-beside]", { hidden: true });
  await page.setViewport({ width: 1100, height: 900 });
  await page.keyboard.press("o");
  await beside("notes");
  await page.waitForSelector("[data-message]", { hidden: true });
  await page.keyboard.press("o");
  await page.waitForSelector("[data-message]", { visible: true });
});

test("on a phone the message takes the place of the list, and Back returns to it", { timeout: 60_000 }, async t => {
  const { page, inbox, shows, opens } = await start(t, { width: 390 });
  await inbox();
  await shows("newest", "image", "opinion", "read");
  assert.equal(await page.$("article"), null);
  await page.locator('[data-message="opinion"]').click();
  await opens("opinion");
  assert.equal(await page.$("[data-message]"), null);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  await page.goBack();
  await shows("newest", "image", "opinion", "read");
  assert.equal(await page.$("article"), null);
});
