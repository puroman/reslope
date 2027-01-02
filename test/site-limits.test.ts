import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { checkRecord, find, pattern, pool, questionOf, readRules, requestPath, serve, StoppedError, BusyError, type InstalledPlugin, type Pattern } from "@reslope/sites";
import { account, call, liveSite, sitesOff, sitesOn, visitor } from "./fixtures/sites-api";

const worker = new URL("../packages/sites/src/worker.ts", import.meta.url);
const plugin = (code: string): InstalledPlugin => ({ manifest: { name: "demo", version: "1.0.0", capabilities: {}, settings: {}, routes: [], render: false, fieldTypes: {}, events: [] } as never, code, granted: {} as never, settings: {} });
/** A loop inside the engine, which its own limit does not see. */
const ENDLESS = "Array.prototype.indexOf.call({ length: 2 ** 53 - 1 }, 1)";
const took = async <T,>(work: () => T | Promise<T>): Promise<[number, T]> => { const start = performance.now(), value = await work(); return [performance.now() - start, value]; };
const rulesOf = (rules: object, files = ["public/index.html"]) => { const found = readRules(JSON.stringify({ schemaVersion: 1, ...rules }), files); if ("issues" in found) throw new Error(JSON.stringify(found.issues)); return found.rules; };

describe("work in threads", () => {
  test("ends what computes for too long, and goes on with a new thread", async () => {
    const threads = pool(worker, { size: 1, seconds: 1 });
    const stuck = threads.run("one", "validate", { plugin: plugin(`export const validate = () => ${ENDLESS};`), values: [{ type: "a", value: 1 }] });
    const next = threads.run("two", "validate", { plugin: plugin("export const validate = ({ value }) => value === 1 ? null : 'not one';"), values: [{ type: "a", value: 2 }] });
    await expect(stuck).rejects.toBeInstanceOf(StoppedError);
    expect(await next).toEqual(["not one"]);
  });
  test("does not count the time in which it waits for a file, and hands over errors", async () => {
    const threads = pool(worker, { size: 1, seconds: 0.5 }), visit = { target: "/", app: "app.example.org", host: "www.example.com", noindex: false };
    const manifest = async () => ({ rules: null, files: ["public/index.html"] });
    const page = await threads.run("a", "page", { key: "1", visit }, { manifest, file: () => new Promise(resolve => setTimeout(resolve, 900, new TextEncoder().encode("<h1>Late</h1>"))) });
    expect(new TextDecoder().decode(page.body!)).toContain("<h1>Late</h1>");
    await expect(threads.run("a", "page", { key: "2", visit }, { manifest, file: async () => { throw new Error("no disk"); } })).rejects.toThrow("no disk");
    await expect(threads.run("a", "page", { key: "3", visit })).rejects.toThrow("manifest is not available here.");
  });
  test("leaves a thread for the others, and takes no endless queue", async () => {
    const threads = pool(worker, { size: 2, seconds: 1.5 }), order: string[] = [], slow = { plugin: plugin(`export const validate = () => ${ENDLESS};`), values: [{ type: "a", value: 1 }] };
    const mine = [1, 2].map(() => threads.run("greedy", "validate", slow).catch(() => order.push("greedy")));
    const other = threads.run("other", "readPlugin", { code: "x" }).then(() => order.push("other"));
    const many = Array.from({ length: 150 }, () => threads.run("crowd", "readPlugin", { code: "x" }).then(() => null, error => error));
    expect((await Promise.all(many)).filter(error => error instanceof BusyError).length).toBeGreaterThan(20);
    await Promise.all([...mine, other]);
    expect(order[0]).toBe("other");
  });
});

describe("large input", () => {
  test("is read in a time that grows with its size alone", async () => {
    const collections = { posts: { public: true, publicFields: ["slug", "body"], fields: { slug: { type: "slug", required: true }, body: { type: "markdown" } } } }, rules = rulesOf({ collections, routes: [{ path: "/:slug", template: "t.html", collection: "posts", lookup: "slug" }] }, ["t.html", "public/index.html"]);
    const show = (body: string) => serve(rules, {
      file: async () => new TextEncoder().encode("<html><head></head><body>{{ record.body | markdown }}</body></html>"),
      records: async () => ({ total: 1, items: [{ id: "a", collection: "posts", slug: "a", locale: "", data: { body }, createdAt: "", updatedAt: "", publishedAt: "", translations: [] }] }),
    }, { target: "/a", app: "app.example.org", host: "www.example.com", noindex: false });
    // Each open tag comes back in every paragraph after it.
    const [first, page] = await took(() => show("<b><i><u><s>".repeat(1000) + "<p>x".repeat(5000)));
    expect(page.status).toBe(200);
    expect(page.body!.length).toBeLessThan(5_000_000);
    const [second] = await took(() => show("<div>".repeat(16_000)));
    expect(Math.max(first, second)).toBeLessThan(4000);
  });
  test("of rules is found without a walk through all of them", async () => {
    const redirects = Array.from({ length: 5000 }, (_, index) => ({ from: `/old/${index}`, to: `/new/${index}` })), [time, rules] = await took(() => rulesOf({ redirects }));
    expect(time).toBeLessThan(3000);
    const [asked] = await took(() => { for (let index = 0; index < 20_000; index++) find(rules.redirects, "/nothing/" + index); });
    expect(asked).toBeLessThan(1000);
    const many = readRules(JSON.stringify({ schemaVersion: 1, routes: Array.from({ length: 300 }, (_, index) => ({ path: `/p${index}`, file: "public/index.html", locales: true })), site: { locales: { default: "en", others: Array.from({ length: 50 }, (_, index) => `a${String.fromCharCode(97 + index % 26)}${index >= 26 ? "-AA" : ""}`) } } }), ["public/index.html"]);
    expect(JSON.stringify(many)).toMatch(/more than 3,000 addresses|site.locales/);
  });
  test("of an address is refused", () => {
    expect(requestPath("/" + "a".repeat(3000))).not.toBeNull();
    expect(requestPath("/" + "a/".repeat(3000))).toBeNull();
  });
  test("a plain address wins as before, and a name takes the rest", () => {
    const list = ["/a/b", "/a/:x", "/:y"].map(source => ({ pattern: pattern(source) as Pattern }));
    expect(find(list, "/a/b")).toEqual({ one: list[0], params: {} });
    expect(find(list, "/a/c")).toEqual({ one: list[1], params: { x: "c" } });
    expect(find(list, "/a/b/c")).toBeNull();
  });
});

describe("text that no page could carry", () => {
  const collection = { fields: { title: { type: "string" }, tags: { type: "strings" }, more: { type: "object", fields: { url: { type: "url" } } } }, publicFields: [] } as never;
  test.each([["half an emoji", "\ud83d"], ["a control character", "a\u0001"], ["a character that XML lacks", "a\uffff"]])("%s is refused in every field", (_name, text) => {
    for (const data of [{ title: text }, { tags: ["fine", text] }]) expect(JSON.stringify(checkRecord(collection, data as never))).toMatch(/has (control characters|half a character)/);
  });
  test("a redirect to an address in another script can be sent", async () => {
    const page = await serve(rulesOf({ redirects: [{ from: "/a", to: "/привет" }] }), { file: async () => null, records: async () => null }, { target: "/a", app: "app.example.org", host: "www.example.com", noindex: false });
    expect(new Headers(page.headers).get("location")).toBe("/" + encodeURIComponent("привет"));
  });
});

test("only the parameters that a page reads make another answer", () => {
  expect(questionOf("/blog?page=2&utm=1", ["page"])).toBe(questionOf("/blog?utm=2&page=2", ["page"]));
  expect(questionOf("/blog?page=2", ["page"])).not.toBe(questionOf("/blog", ["page"]));
  expect(questionOf("/about?page=2&x=1", [])).toBe(questionOf("/about", []));
});

describe("on a server", () => {
  beforeEach(() => sitesOn());
  afterEach(sitesOff);
  const files = () => ({
    "reslope.site.json": JSON.stringify({ schemaVersion: 1, collections: { posts: { public: true, publicFields: ["slug", "title"], json: "/posts.json", fields: { slug: { type: "slug", required: true }, title: { type: "string" } } } }, routes: [{ path: "/list", template: "t/list.html", collection: "posts", pagination: { pageSize: 1 } }] }),
    "public/index.html": "<h1>Home</h1>", "t/list.html": "<html><head></head><body>{% for one in records %}{{ one.title }}{% endfor %}</body></html>",
  });
  test("a page is made once for all addresses that lead to it", async () => {
    const site = await liveSite(await account(), files()), get = visitor();
    for (const id of ["a", "b"]) await site.ask("POST", site.at + "/records/posts", { id, data: { slug: id, title: "T" + id }, publish: true });
    const count = () => get.asked.filter(name => name === "records").length;
    await get(site.host + "/list");
    const before = count();
    for (const address of ["/list?a=1", "/l%69st", "/list?b=2&c=3"]) expect((await get(site.host + address)).status).toBe(200);
    expect(count()).toBe(before);
    expect((await get(site.host + "/list?page=2")).text).not.toBe((await get(site.host + "/list")).text);
    expect(count()).toBe(before + 1);
    const later = count();
    await Promise.all(Array.from({ length: 20 }, () => get(site.host + "/posts.json?pageSize=7")));
    expect(count()).toBe(later + 1);
  });
  test("an SVG says how large it is", async () => {
    const site = await liveSite(await account(), files()), send = (text: string) => call(site.token, "POST", site.at + "/site/media", { content: Buffer.from(text).toString("base64"), name: "a.svg" });
    const inner = '<rect width="1" height="1"/></svg>', svg = (attributes: string) => `<svg xmlns="http://www.w3.org/2000/svg"${attributes}>${inner}`;
    for (const good of [svg(' viewBox="0 0 10 10"'), `<?xml version="1.0"?>\n<!-- a --><!DOCTYPE svg>\n${svg(' width="10" height="10px"')}`]) expect((await send(good)).status).toBe(200);
    for (const bad of [svg(""), svg(' width="10"'), `<!-- <svg viewBox="0 0 1 1"> -->${svg("")}`, "\ufeff" + svg("").replace("<svg", '<svg data-a="viewBox="')]) expect((await send(bad)).status).toBe(415);
    expect((await call(site.token, "POST", site.at + "/site/media", { content: Buffer.from("\ufeff" + svg(' viewBox="0 0 1 1"'), "utf16le").toString("base64"), name: "a.svg" })).status).toBe(415);
  });
});
