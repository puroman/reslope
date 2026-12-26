import { execFileSync } from "node:child_process";
import { lstatSync, readFileSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { expect } from "vitest";
import { ReslopeClient } from "../src/client.js";
import { administrator, controls, nasty } from "./administrator.js";
import type { FakeServer } from "./fake-server.js";
import { it, put } from "./workspace.js";

type Options = NonNullable<Parameters<typeof administrator>[1]>;
const ann = "ann@example.com", ben = "ben@example.com", me = (email: string) => "account_" + email;
const id = "0b5f9d1e-7c1a-4d55-9f0e-3a1b2c3d4e5f";
const comments = (server: FakeServer, email = ann, options: Options = {}) => administrator(server, { token: server.token(email), ...options }, "comments");
const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]), jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1]), webp = new TextEncoder().encode("RIFF1234WEBPVP8 ");
const html = "<title>Tab title</title><h1>Tide table</h1><p>Low <b>water</b>, at noon.</p><p>High water at six. Low water again at midnight.</p>";
/** A folder of Ann that everybody can open, with a page, a picture, a PDF and a text. */
async function fixture(server: FakeServer) {
  const c = new ReslopeClient({ baseUrl: server.url, token: server.token(ann) }), { slug } = await c.createPaste(html, "Tide");
  await c.setVisibility(slug, "public");
  server.token(ben);
  const [version] = server.state.sites.get(slug)!.versions;
  Object.assign(version.files, { "map.png": png, "guide.pdf": new TextEncoder().encode("%PDF"), "notes.md": new TextEncoder().encode("Notes") });
  server.state.people = [{ id: me(ann), email: ann, name: "Ann" }, { id: me(ben), email: ben, name: "Ben" }];
  server.state.requests = [];
  return { c, slug, version };
}
const sent = (server: FakeServer) => server.state.requests.filter(row => row.method !== "GET").map(({ method, path }) => (method + path.split("/comments")[1]).replace(/cat_\w+|cth_\w+/g, "ID"));
const last = (server: FakeServer) => server.state.threads.at(-1)!;
const lose = (): never => { throw new TypeError("socket closed"); };

const older = (server: FakeServer) => { server.state.features = server.state.features.filter(name => name !== "comments-unique-quote"); };

it("the server looks for the quote as the website reads the page, and writes only if it is there once", async ({ server, dir }) => {
  const { slug } = await fixture(server), cli = comments(server), quote = (text: string, ...more: string[]) => cli("add", slug, "Unit?", "--quote", text, "--json", ...more);
  for (const text of ["Low  water,\nat noon.", "at noon. High"]) {
    const exact = text.replace(/\s+/g, " ");
    expect(await quote(text), text).toMatchObject({ code: 0, value: { file: "index.html", passage: exact } });
    expect(last(server).anchor).toEqual({ kind: "html", schemaVersion: 1, filePath: "index.html", selector: "html>body:nth-of-type(1)", viewport: { width: 1, height: 1 }, quote: { exact, prefix: "", suffix: "" } });
  }
  expect(server.state.requests.filter(row => row.path.endsWith("/text"))).toEqual([]);

  server.state.requests = [];
  expect(await quote("Tab title")).toMatchObject({ code: 1, value: undefined, error: { code: "quote_not_found", message: expect.stringContaining("Nothing was written. The text of index.html does not have this passage") } });
  // A picture that went up before the answer does not stay.
  const twice = await quote("Low water", "--image", put(dir, "a.png", png));
  expect(twice).toMatchObject({ code: 2, value: undefined, error: { code: "usage", message: expect.stringMatching(/2 times[^]*longer quote[^]*…Tide table Low water, at noon[^]*six\. Low water again/) } });
  expect(sent(server)).toEqual(["POST", "POST/attachments", "POST", "DELETE/attachments/ID"]);
  expect(server.state.threads).toHaveLength(2);
});

it("an older server gives its text, and a quote that stands there once becomes a place", async ({ server }) => {
  const { slug, version } = await fixture(server), cli = comments(server);
  older(server);
  server.state.textPage = 7;
  const add = async (quote: string) => { expect(await cli("add", slug, "Unit?", "--quote", quote, "--json")).toMatchObject({ code: 0, value: { file: "index.html", versionId: version.id, passage: quote.trim().replace(/\s+/g, " ") } }); return last(server).anchor; };
  expect(await add("High  water\nat six")).toEqual({ kind: "html", schemaVersion: 1, filePath: "index.html", selector: "html>body:nth-of-type(1)", viewport: { width: 1, height: 1 }, quote: { exact: "High water at six", prefix: "", suffix: "" } });
  // A quote can go on in the next paragraph.
  expect((await add("at noon. High")).quote).toEqual({ exact: "at noon. High", prefix: "", suffix: "" });
  // This is only in the title of the tab.
  const hidden = await cli("add", slug, "Unit?", "--quote", "Tab title");
  expect(hidden).toMatchObject({ code: 0, out: expect.stringContaining("the website cannot mark it") });
});

it("a quote that is not there, stands there twice, is empty or too long writes nothing, with an older server", async ({ server }) => {
  older(server);
  const { slug } = await fixture(server), quote = (text: string) => comments(server)("add", slug, "x", "--quote", text, "--json");
  expect(await quote("low water")).toMatchObject({ code: 1, value: undefined, error: { code: "quote_not_found" } });
  for (const text of ["Lo w water", "Highwater", "atnoon", "water, at noon", "water , at noon"]) expect(await quote(text), text).toMatchObject({ code: 1, error: { code: "quote_not_found" } });
  const twice = await quote("Low water");
  expect(twice).toMatchObject({ code: 2, value: undefined, error: { code: "usage", message: expect.stringMatching(/2 times[^]*longer quote[^]*…Tab title Tide table Low water , at noon[^]*six\. Low water again/) } });
  // The page may show the second one without the space that the server puts after "cost".
  const { slug: costs } = await new ReslopeClient({ baseUrl: server.url, token: server.token(ann) }).createPaste("<p>Total cost. <b>Total cost</b>.</p>", "Costs");
  server.state.requests = [];
  expect(await comments(server)("add", costs, "x", "--quote", "Total cost.")).toMatchObject({ code: 2, err: expect.stringContaining("2 times") });
  for (const text of [" ", "x".repeat(2001)]) expect(await quote(text)).toMatchObject({ code: 2 });
  expect(sent(server)).toEqual([]);
});

it("reads and comments on the same version when somebody publishes meanwhile", async ({ server }) => {
  const { slug, version } = await fixture(server), page = server.state.sites.get(slug)!;
  older(server);
  const cli = comments(server, ann, { intercept: (_, url) => { if (url.pathname.endsWith("/text") && page.versions.length === 1) page.versions.push({ ...version, id: "ver_new", files: { "index.html": new Uint8Array() } }); } });
  expect(await cli("add", slug, "x", "--quote", "Tide table", "--json")).toMatchObject({ code: 0, value: { versionId: version.id } });
});

it("--at and --page are for pictures and PDFs, and each kind of file names what fits", async ({ server }) => {
  const { slug } = await fixture(server), cli = comments(server), add = (...args: string[]) => cli("add", slug, "x", ...args, "--json");
  const target = (filePath: string) => ({ schemaVersion: 1, filePath }), whole = { kind: "rect", rect: { x: 0, y: 0, width: 1, height: 1 } };
  expect((await add("--file", "map.png", "--at", "40, 25.5")).value).toMatchObject({ file: "map.png", at: [40, 25.5] });
  expect(last(server).anchor).toEqual({ kind: "image", ...target("map.png"), region: { kind: "point", point: { x: .4, y: .255 } } });
  await add("--file", "map.png", "--at", "70,10,30,20");
  expect(last(server).anchor.region).toEqual({ kind: "rect", rect: { x: .7, y: .1, width: expect.closeTo(.3), height: .2 } });
  expect(last(server).anchor.region.rect.width + .7).toBeLessThanOrEqual(1);
  await add("--file", "guide.pdf", "--page", "3");
  expect(last(server).anchor).toEqual({ kind: "pdf", ...target("guide.pdf"), page: 3, region: whole });
  await add("--file", "guide.pdf", "--page", "3", "--at", "0,100");
  expect(last(server).anchor.region).toEqual({ kind: "point", point: { x: 0, y: 1 } });

  server.state.requests = [];
  for (const [args, names] of [[["--at", "1,1"], "--quote"], [["--page", "1"], "--quote"], [["--file", "map.png", "--quote", "x"], "--at"], [["--file", "map.png", "--page", "1", "--at", "1,1"], "--at only"], [["--file", "guide.pdf", "--at", "1,1"], "--page"],
    [["--file", "notes.md", "--quote", "Notes"], "all of it"], [["--quote", "x", "--page", "1"], "--page"], [["--quote", "x", "--at", "1,1"], "--at"]] as const)
    expect(await add(...args), args.join(" ")).toMatchObject({ code: 2, value: undefined, error: { code: "usage", message: expect.stringContaining(names) } });
  for (const at of ["101,1", "-1,5", "1", "1,2,3", "a,b", ",", "1e1,2", "1,1,0,5", "80,1,30,5"]) expect(await add("--file", "map.png", "--at=" + at), at).toMatchObject({ code: 2 });
  for (const page of ["0", "1.5"]) expect(await add("--file", "guide.pdf", "--page", page)).toMatchObject({ code: 2 });
  expect(sent(server)).toEqual([]);
});

it("--page of a document finds its PDF", async ({ server }) => {
  const { slug, version } = await fixture(server), page = server.state.sites.get(slug)!, cli = comments(server);
  page.kind = "document";
  version.files = { "index.html": new Uint8Array(), "preview.pdf": png };
  expect((await cli("add", slug, "x", "--page", "2", "--json")).value).toMatchObject({ file: "preview.pdf", page: 2 });
  expect(await cli("add", slug, "x", "--quote", "Tide", "--json")).toMatchObject({ code: 2, error: { message: expect.stringContaining("--page") } });
  version.files = { "index.html": new Uint8Array(), "original/talk.docx": png };
  expect(await cli("add", slug, "x", "--page", "2", "--json")).toMatchObject({ code: 2, error: { message: expect.stringContaining("no PDF pages") } });
});

it("pictures are checked before anything is sent, then uploaded, then written", async ({ server, dir }) => {
  const { slug } = await fixture(server), cli = comments(server), a = put(dir, "a.txt", png), b = put(dir, "b.jpg", jpeg), c = put(dir, "c", webp);
  for (const [files, says] of [[[a, put(dir, "fake.png", "<svg/>")], "no PNG, JPEG or WebP"], [[put(dir, "big.png", new Uint8Array(5 * 1024 * 1024 + 1))], "at most 5 MB"], [[join(dir, "none.png")], "cannot be read"], [[dir], "not a file"], [[a, a, a, a, a], "at most 4"], [[put(dir, "empty.png", "")], "no PNG"]] as const)
    expect(await cli("add", slug, "x", ...files.flatMap(file => ["--image", file]), "--json"), says).toMatchObject({ code: 2, value: undefined, error: { message: expect.stringContaining(says) } });
  expect(server.state.requests).toEqual([]);

  const { value } = await cli("add", slug, "Look", "--image", a, "--image", b, "--image", c, "--json"), [first] = last(server).messages;
  expect(value).toMatchObject({ images: 3 });
  expect(first.images.map(row => server.state.images.get(row))).toMatchObject([{ name: "a.txt", type: "image/png", bytes: png, message: first.id }, { name: "b.jpg", type: "image/jpeg" }, { name: "c", type: "image/webp" }]);
  expect(sent(server)).toEqual(["POST/attachments", "POST/attachments", "POST/attachments", "POST"]);
  expect((await cli("reply", slug, value.threadId, "This", "--image", a, "--json")).value).toMatchObject({ images: 1 });
  expect(last(server).messages[1].images).toHaveLength(1);
});

it.skipIf(process.platform === "win32")("a pipe or a device is no picture, and nothing waits for it", async ({ server, dir }) => {
  const { slug } = await fixture(server), pipe = join(dir, "pipe.png"), device = join(dir, "device.png");
  execFileSync("mkfifo", [pipe]);
  symlinkSync("/dev/zero", device);
  for (const file of [pipe, device]) expect(await comments(server)("add", slug, "x", "--image", file, "--json"), file).toMatchObject({ code: 2, error: { message: expect.stringContaining("not a file") } });
  expect(server.state.requests).toEqual([]);
});

it("pictures go again if the comment is refused, and stay if its answer is lost", async ({ server, dir }) => {
  const { c, slug } = await fixture(server), a = put(dir, "a.png", png), bad = put(dir, "broken.png", png), { threadId } = (await comments(server)("add", slug, "x", "--json")).value;
  const drafts = () => [...server.state.images.values()].filter(row => !row.message).length, writing = (url: URL) => /comments$|messages$/.test(url.pathname);
  for (const args of [["add", slug, "Look"], ["reply", slug, threadId, "Look"]]) {
    server.state.requests = [];
    const refused = comments(server, ann, { intercept: (method, url) => method === "POST" && writing(url) ? Response.json({ error: "no" }, { status: 403 }) : undefined });
    expect(await refused(...args, "--image", a, "--image", a, "--json")).toMatchObject({ code: 1, value: undefined, error: { code: "forbidden" } });
    expect(sent(server)).toEqual(["POST/attachments", "POST/attachments", "DELETE/attachments/ID", "DELETE/attachments/ID"]);
    expect(await comments(server)(...args, "--image", a, "--image", bad, "--json")).toMatchObject({ code: 1, value: undefined, error: { code: "image_invalid", message: expect.stringMatching(/Nothing was written.*broken\.png.*Invalid/) } });
    expect(drafts()).toBe(0);
  }
  const lost = await comments(server, ann, { after: (method, url) => { if (method === "POST" && writing(url)) lose(); } })("reply", slug, threadId, "Lost", "--image", a, "--request-id", id, "--json");
  expect(lost).toMatchObject({ code: 1, value: undefined, error: { message: expect.stringMatching(/may have been written[^]*ends with exit code 4/) } });
  expect(last(server).messages).toMatchObject([{}, { body: "Lost", images: [expect.any(String)] }]);
  // The comment is there. A repeat has other pictures, so it writes nothing and takes them back.
  expect(await comments(server)("reply", slug, threadId, "Lost", "--image", a, "--request-id", id, "--json")).toMatchObject({ code: 4, value: undefined, error: { message: expect.stringContaining("Pictures get a new ID") } });
  expect([last(server).messages.length, drafts(), server.state.images.size]).toEqual([2, 0, 1]);
  // An upload without an answer is not repeated.
  server.state.requests = [];
  expect(await comments(server, ann, { after: (_, url) => { if (url.pathname.endsWith("/attachments")) lose(); } })("add", slug, "x", "--image", a, "--json")).toMatchObject({ code: 1, error: { message: expect.stringContaining("Nothing was written") } });
  expect(sent(server)).toEqual(["POST/attachments"]);
  await c.setCommentPolicy(slug, "off");
  expect(await comments(server, ben)("add", slug, "x", "--image", a, "--json")).toMatchObject({ code: 1, error: { code: "forbidden", message: expect.stringContaining("Comments may also be off") } });
});

it("--mention finds one person by whole address or ID, and their @name in the text", async ({ server }) => {
  const { slug } = await fixture(server), cli = comments(server), cat = { id: "account_cat", email: "cat@example.com", name: "Ben Lee" };
  server.state.people.push(cat);
  const body = "mail a@Ben.com, @Benny: ask @Ben Lee and @Ben";
  const { value, err: said } = await cli("add", slug, `  ${body}\n`, "--mention", ben.toUpperCase(), "--mention", cat.id, "--mention", ben, "--json");
  expect(said).toBe("");
  expect(value.mentioned).toEqual([cat.id, me(ben)]);
  expect(last(server).messages[0]).toMatchObject({ body, mentions: [{ userId: cat.id, label: "Ben Lee", start: 28, end: 36 }, { userId: me(ben), label: "Ben", start: 41, end: 45 }] });
  expect((await cli("reply", slug, last(server).id, "@Ben, see this", "--mention", ben, "--json")).value).toMatchObject({ mentioned: [me(ben)] });

  server.state.requests = [];
  Object.assign(server.state.people[1], { confirmed: false });
  for (const [who, text, code, says] of [["ben@example", "@Ben", 1, "Nobody in your workspaces"], [ben, "@Ben", 1, "has confirmed it"], ["ben", "@Ben", 1, "cannot be mentioned"], [ann, "@Ann", 1, "somebody else than you"], ["nobody", "@x", 1, "cannot be mentioned"], [cat.id, "Ben Lee", 2, "Write @Ben Lee in the text"], [cat.id, "@ben lee", 2, "Write @Ben Lee"], [cat.id, "@Ben Lee\u0301", 2, "Write @Ben Lee"], [" ", "x", 2, "--mention needs"]] as const)
    expect(await cli("add", slug, text, "--mention", who, "--json"), who).toMatchObject({ code, value: undefined, error: { message: expect.stringContaining(says) } });
  Object.assign(server.state.people[1], { confirmed: undefined });
  cat.name = "Ben";
  expect(await cli("add", slug, "@Ben and @Ben", "--mention", cat.id, "--mention", ben, "--json")).toMatchObject({ code: 2, error: { message: expect.stringContaining("the same name") } });
  cat.name = nasty;
  const { err } = await cli("add", slug, "x", "--mention", cat.id);
  expect(err).toContain("Write @Eve");
  expect(err).not.toMatch(controls);
  server.state.people.push(...Array.from({ length: 30 }, (_, n) => ({ id: "account_" + n, email: n + "@example.com", name: "Member " + n })));
  expect(await cli("add", slug, "@Member 29", "--mention", "account_29", "--json")).toMatchObject({ code: 1, error: { message: expect.stringContaining("Use the email address") } });
  expect((await cli("add", slug, "@Member 29", "--mention", "29@example.com", "--json")).value).toMatchObject({ mentioned: ["account_29"] });
  expect(sent(server)).toEqual(["POST"]);
});

it("--share-id writes on the version of the link, only where the server allows it without the token", async ({ server, dir }) => {
  const { c, slug, version } = await fixture(server), page = server.state.sites.get(slug)!, a = put(dir, "a.png", png);
  page.versions.push({ ...version, id: "ver_new", files: { "other.html": version.files["index.html"] } });
  const { share: pinned } = await c.createShare(slug, { policy: "public", mode: "comment", versionId: version.id }), { share: latest, token } = await c.createShare(slug, { policy: "public", mode: "comment" }), { share: viewing } = await c.createShare(slug, { policy: "public", mode: "view" });
  expect((await comments(server)("add", slug, "Ask @Ben", "--share-id", pinned.id, "--quote", "Tide table", "--image", a, "--mention", ben, "--json")).value).toMatchObject({ shareId: pinned.id, versionId: version.id, file: "index.html", images: 1 });
  expect(last(server).scope).toEqual({ siteId: "site_" + slug, versionId: version.id, entry: { kind: "share", shareId: pinned.id } });
  expect((await comments(server)("add", slug, "x", "--share-id", latest.id, "--json")).value).toMatchObject({ versionId: "ver_new", file: "other.html" });
  const lost = await comments(server, ann, { intercept: method => method === "POST" ? new Response("{}") : undefined })("add", slug, "x", "--share-id", pinned.id, "--json");
  expect(lost.error.next).toMatch(new RegExp(` comments list --version-id=${version.id} --share-id=${pinned.id} --aggregate ${slug}$`));

  server.state.requests = [];
  expect(await comments(server)("add", slug, "x", "--share-id", viewing.id, "--json")).toMatchObject({ code: 1, error: { code: "forbidden", message: expect.stringContaining("without its token") } });
  expect(await comments(server, ben)("add", slug, "x", "--share-id", latest.id, "--json")).toMatchObject({ code: 1, error: { message: expect.stringContaining("without its token") } });
  expect(await comments(server)("add", slug, "x", "--share-id", "shr_none", "--json")).toMatchObject({ code: 1, error: { code: "not_found" } });
  expect(await administrator(server, { token: server.token(ann) }, "--share-token=" + token)("comments", "add", slug, "x", "--share-id", latest.id, "--json")).toMatchObject({ code: 2 });
  server.state.shares.find(row => row.id === latest.id)!.revoked = true;
  expect(await comments(server)("add", slug, "x", "--share-id", latest.id, "--json")).toMatchObject({ code: 1, error: { code: "forbidden" } });
  expect(sent(server)).toEqual([]);
});

it("image saves one picture to a new file, and never through a link or under the server's name", async ({ server, dir }) => {
  const { slug } = await fixture(server), cli = comments(server), a = put(dir, "a.png", png), b = put(dir, "b.jpg", jpeg), out = join(dir, "saved"), { threadId, messageId } = (await cli("add", slug, "x", "--image", a, "--json")).value;
  const [first] = last(server).messages[0].images;
  server.state.images.get(first)!.name = "../../" + nasty;
  expect((await comments(server, ben)("image", slug, threadId, "--out", out, "--json")).value).toEqual({ slug, threadId, messageId, imageId: first, file: out, type: "image/png", bytes: png.length, originalName: "../../" + nasty });
  expect(new Uint8Array(readFileSync(out))).toEqual(png);
  expect(lstatSync(out).mode & 0o777).toBe(0o600);
  const target = put(dir, "target", "mine"), link = join(dir, "link");
  symlinkSync(target, link);
  for (const file of [out, link, dir]) expect(await cli("image", slug, threadId, "--out", file, "--json"), file).toMatchObject({ code: 2, value: undefined, error: { message: expect.stringContaining("exists already") } });
  const forced = await cli("image", slug, threadId, "--out", link, "--force");
  expect(forced).toMatchObject({ code: 0, out: expect.stringContaining("image/png") });
  expect(forced.out).not.toMatch(controls);
  expect([readFileSync(target, "utf8"), lstatSync(link).isSymbolicLink()]).toEqual(["mine", false]);

  // The second one is on a later page of messages.
  for (let n = 0; n < 40; n++) last(server).messages.push({ ...last(server).messages[0], id: "cmsg_" + n, images: [] });
  await cli("reply", slug, threadId, "y", "--image", b);
  const [second] = last(server).messages.at(-1)!.images, file = join(dir, "second");
  const both = await cli("image", slug, threadId, "--out", file);
  expect(both).toMatchObject({ code: 2, out: "", err: expect.stringMatching(new RegExp(`2 pictures[^]*${first}[^]*${second}  b\\.jpg`)) });
  expect(both.err).not.toMatch(controls);
  expect((await cli("image", slug, threadId, second, "--out", file, "--json")).value).toMatchObject({ type: "image/jpeg", imageId: second });
  expect(await cli("image", slug, threadId, "cat_none", "--out", join(dir, "none"), "--json")).toMatchObject({ code: 1, error: { code: "not_found" } });
  server.state.images.get(first)!.bytes = new TextEncoder().encode("<script>");
  expect(await cli("image", slug, threadId, first, "--out", join(dir, "none"), "--json")).toMatchObject({ code: 1, value: undefined, error: { message: expect.stringContaining("Nothing was saved") } });
  const plain = (await cli("add", slug, "x", "--json")).value.threadId;
  expect(await cli("image", slug, plain, "--out", join(dir, "none"), "--json")).toMatchObject({ code: 1, error: { code: "no_picture" } });
  expect(() => lstatSync(join(dir, "none"))).toThrow();
});

it("result shows, links and clears the version that answers a thread", async ({ server }) => {
  const { slug, version } = await fixture(server), page = server.state.sites.get(slug)!, { threadId } = (await comments(server, ben)("add", slug, "x", "--json")).value, stored = last(server);
  page.versions.push({ ...version, id: "ver_new" });
  server.state.requests = [];
  const result = (...args: string[]) => comments(server)("result", slug, threadId, ...args, "--json"), none = { slug, threadId, versionId: null, version: null, linkedBy: null, linkedAt: null };
  expect((await result()).value).toEqual(none);
  expect((await result("--clear")).value).toEqual({ ...none, changed: false });
  expect(sent(server)).toEqual([]);
  const linked = { slug, threadId, versionId: "ver_new", version: 2, linkedBy: me(ann), linkedAt: 5000 };
  expect((await result("--version-id", "ver_new")).value).toEqual({ ...linked, changed: true });
  expect((await result("--version-id", "ver_new")).value).toEqual({ ...linked, changed: false });
  expect((await comments(server, ben)("result", slug, threadId)).out).toMatch(/^Version 2 \(ver_new\) answers this thread, linked on 1970/);
  expect(sent(server)).toEqual(["PATCH/ID/result"]);
  expect(stored).toMatchObject({ status: "open", resultVersionId: "ver_new" });

  const next = expect.stringMatching(new RegExp(` comments read ${slug} ${threadId}$`)), first = (then: () => Response | void) => { let calls = 0; return { intercept: (method: string) => method === "PATCH" && ++calls === 1 ? then() : undefined }; };
  server.state.requests = [];
  expect(await comments(server, ann, first(() => { stored.revision++; }))("result", slug, threadId, "--clear", "--json")).toMatchObject({ code: 4, value: undefined, error: { code: "conflict", next } });
  expect(await result("--version-id", "ver_none")).toMatchObject({ code: 1, error: { code: "not_found", next: expect.stringContaining("versions list") } });
  for (const broken of [lose, () => new Response("{}"), () => Response.json({ id: threadId, revision: 3, resultVersionId: "ver_new" })]) expect(await comments(server, ann, first(broken))("result", slug, threadId, "--clear", "--json")).toMatchObject({ code: 1, value: undefined, error: { message: expect.stringContaining("may have been saved"), next } });
  expect(sent(server)).toEqual(["PATCH/ID/result", "PATCH/ID/result"]);
  expect(await result("--version-id", "ver_new", "--clear")).toMatchObject({ code: 2 });
  expect(await result("--version-id", "")).toMatchObject({ code: 2 });
  expect(await comments(server, ben)("result", slug, threadId, "--clear", "--json")).toMatchObject({ code: 1, error: { code: "forbidden", message: expect.stringContaining("Whoever edits") } });
  expect(await administrator(server, {}, "comments")("result", slug, threadId, "--clear", "--json")).toMatchObject({ code: 2, error: { message: expect.stringContaining("operator token") } });
  expect((await result("--clear")).value).toEqual({ ...none, changed: true });
});

it("says in one place why nothing can be written, before a picture is uploaded", async ({ server, dir }) => {
  const { slug } = await fixture(server), a = put(dir, "a.png", png), extras = ["--image", a, "--json"];
  expect(await administrator(server, {}, "comments")("add", slug, "x", ...extras)).toMatchObject({ code: 2, error: { message: expect.stringContaining("operator token has no name") } });
  expect(sent(server)).toEqual([]);
  server.state.silenced.add(me(ann));
  expect(await comments(server)("add", slug, "x", ...extras)).toMatchObject({ code: 1, error: { code: "forbidden", message: expect.stringContaining("this sign-in may only read") } });
  expect(sent(server)).toEqual(["POST/attachments"]);
});
