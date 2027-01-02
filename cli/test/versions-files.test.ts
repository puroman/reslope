import { existsSync, mkdirSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { zipSync } from "fflate";
import { expect, vi } from "vitest";
import { run } from "../src/cli.js";
import { ReslopeClient } from "../src/client.js";
import { changedLines } from "../src/line-diff.js";
import { controls, nasty } from "./administrator.js";
import type { FakeServer } from "./fake-server.js";
import { it, put } from "./workspace.js";

/** While true, the disk is full after half of each file. */
let full = false;
vi.mock("node:fs/promises", async original => {
  const fs = await original<typeof import("node:fs/promises")>();
  return { ...fs, writeFile: async (file: string, data: Uint8Array, options: object) => {
    if (!full) return fs.writeFile(file, data, options);
    await fs.writeFile(file, data.slice(0, data.length / 2), options);
    throw new Error("ENOSPC: no space left on device");
  } };
});

type Intercept = (url: URL, init: RequestInit) => Response | Promise<Response> | void;
/** A terminal signed in as this person, or with null as nobody. */
function terminal(server: FakeServer, { token = server.token(), intercept, browser = async () => {} }: { token?: string | null; intercept?: Intercept; browser?: ((url: string) => Promise<void>) | null } = {}) {
  const pauses: number[] = [], opened: string[] = [];
  const cli = async (...args: string[]) => {
    vi.stubEnv("RESLOPE_URL", server.url);
    vi.stubEnv("RESLOPE_TOKEN", token ?? undefined);
    const out: string[] = [], err: string[] = [];
    const code = await run(args, { out: line => out.push(line), err: line => err.push(line), stdin: async () => "<p>New</p>", ...browser && { openUrl: async (url: string) => { opened.push(url); await browser(url); } } },
      (baseUrl, token) => new ReslopeClient({ baseUrl, token, retries: 0, sleep: async ms => { pauses.push(ms); },
        fetch: (async (input: string, init: RequestInit) => await intercept?.(new URL(input), init) ?? fetch(input, init)) as typeof fetch }));
    const json = args.includes("--json");
    return { code, out: out.join("\n"), err: err.join("\n"), value: json && out.length ? JSON.parse(out.join("\n")) : undefined, error: json && code && err.length ? JSON.parse(err.at(-1)!).error : undefined };
  };
  return { cli, pauses, opened, client: new ReslopeClient({ baseUrl: server.url, token }) };
}
type Files = Record<string, string | Uint8Array>;
/** An artifact with these versions, oldest first. */
async function versions(server: FakeServer, token: string, ...contents: Files[]) {
  const c = new ReslopeClient({ baseUrl: server.url, token }), zip = (files: Files) => zipSync(Object.fromEntries(Object.entries(files).map(([name, data]) => [name, typeof data === "string" ? Buffer.from(data) : data])));
  const { slug } = await c.createZip(zip(contents[0]), "Tide");
  for (const files of contents.slice(1)) await c.replaceWithZip(slug, zip(files));
  const page = server.state.sites.get(slug)!;
  return { slug, page, ids: page.versions.map(row => row.id) };
}
const page = "<p>Tide</p>";
const reads = (server: FakeServer) => server.state.requests.every(({ method }) => method === "GET");

it("shows who made each version, and unknown without a name", async ({ server }) => {
  const token = server.token(), { cli } = terminal(server, { token }), { slug, ids, page: { versions: rows } } = await versions(server, token, { "index.html": page, "a.txt": "1" }, { "index.html": page }, { "index.html": page });
  Object.assign(rows[0], { by: nasty }); Object.assign(rows[1], { by: null });
  const { value } = await cli("versions", slug, "--json");
  expect(value.versions).toMatchObject([{ id: ids[2], author: null }, { id: ids[1], author: null }, { id: ids[0], author: nasty }]);
  const { out } = await cli("versions", "list", slug);
  expect(out).not.toMatch(controls);
  expect(out.split("\n").map(line => line.split("\t").slice(3))).toEqual([["current", "unknown"], ["", "unknown"], ["", "Eve [2J 31m root "]]);

  const earlier = await cli("info", slug, "--version-id", ids[0], "--json");
  expect(earlier.value).toMatchObject({ currentVersionId: ids[2], files: ["index.html", "a.txt"], version: { id: ids[0], fileCount: 2, author: nasty } });
  expect((await cli("info", slug, "--version-id", ids[0])).out).toMatch(new RegExp(`current version: ${ids[2]}.*\n(.*\n)*this version: ${ids[0]}, 20.*, upload, by Eve`));
  expect((await cli("info", slug, "--json")).value.version).not.toHaveProperty("author");
  expect(await cli("info", slug, "--version-id", "ver_none", "--json")).toMatchObject({ code: 1, error: { code: "not_found" } });
  const old = terminal(server, { token, intercept: url => { url.searchParams.delete("version_id"); return fetch(url, { headers: { authorization: "Bearer " + token } }); } });
  expect(await old.cli("info", slug, "--version-id", ids[0])).toMatchObject({ code: 1, out: "", err: "The server did not show this version" });
});

it("compares two versions, by default the last two, and writes nothing", async ({ dir, server }) => {
  const token = server.token(), { cli } = terminal(server, { token }), binary = new Uint8Array([0, 1, 2]);
  const { slug, ids } = await versions(server, token,
    { "index.html": page, "gone.txt": "old", "logo.png": binary, "same.txt": "x" },
    { "index.html": "<p>Tide</p>\n<p>Two \u001b[31m</p>", "new.txt": "new!", "logo.png": new Uint8Array([0, 9]), "same.txt": "x" },
    { "index.html": "<p>Three</p>", "new.txt": "new!", "logo.png": new Uint8Array([0, 9]), "same.txt": "x" });
  server.state.requests.length = 0;
  const both = await cli("versions", "diff", slug, ids[0], ids[1], "--json");
  expect(both).toMatchObject({ code: 6, err: "" });
  expect(both.value).toEqual({ slug, from: ids[0], to: ids[1], same: false, added: [{ path: "new.txt", bytes: 4 }], removed: [{ path: "gone.txt", bytes: 3 }], changed: [
    { path: "index.html", bytesBefore: 11, bytes: 28, lines: ["@@ -1 +1 @@", " <p>Tide</p>", "+<p>Two \u001b[31m</p>"], linesLeftOut: 0 }, { path: "logo.png", bytesBefore: 3, bytes: 2 }] });
  const { out } = await cli("versions", "diff", slug, ids[0], ids[1]);
  expect(out).not.toMatch(controls);
  expect(out).toContain("\nindex.html\n@@ -1 +1 @@\n <p>Tide</p>\n+<p>Two  [31m</p>");
  expect((await cli("versions", "diff", slug, "--json")).value).toMatchObject({ from: ids[1], to: ids[2] });
  expect((await cli("versions", "diff", slug, ids[0], "--json")).value).toMatchObject({ from: ids[0], to: ids[2] });
  const stat = await cli("versions", "diff", slug, "--stat", "--json");
  expect(stat).toMatchObject({ code: 6, value: { changed: [{ path: "index.html" }] } });
  expect(stat.value.changed[0]).not.toHaveProperty("lines");
  expect(await cli("versions", "diff", slug, ids[1], ids[1])).toMatchObject({ code: 0, out: `No difference between ${ids[1]} and ${ids[1]}` });
  expect(await cli("versions", "diff", slug, ids[1], "ver_none", "--json")).toMatchObject({ code: 1, value: undefined, error: { code: "not_found" } });
  expect(reads(server)).toBe(true);
  expect(readdirSync(dir)).toEqual([]);
});

it("stops a comparison without an earlier version, over the limits or with a bad identifier", async ({ server }) => {
  const token = server.token(), { slug, ids: [id] } = await versions(server, token, { "index.html": page }), limits = { maxBytes: 5, maxFileBytes: 5, maxFiles: 5 };
  const { cli } = terminal(server, { token, intercept: url => url.pathname.endsWith("/auth/me") ? Response.json({ user: { id: "u" }, uploadLimits: limits }) : undefined });
  expect(await cli("versions", "diff", slug, "--json")).toMatchObject({ code: 1, error: { code: "no_earlier_version" } });
  expect((await cli("versions", "diff", slug, id, id)).err).toContain("too large to compare");
  server.state.requests.length = 0;
  for (const args of [["versions", "diff", ".."], ["versions", "diff", slug, ""], ["versions", "wait", "."], ["versions", "wait", slug, "--after", ""], ["open", ".."], ["open", slug, "--version-id", " "],
    ["info", slug, "--version-id", ""], ["export", "..", "--original"], ["preview", "..", "--save", "x.png"], ["edit", slug, "-", "--file", "index.html", "--expected-version", id, "--from-version", ""]])
    expect(await cli(...args), args.join(" ")).toMatchObject({ code: 2, out: "", err: expect.stringContaining("empty or only dots") });
  expect(server.state.requests).toEqual([]);
});

it("shows a fixed number of lines and counts the rest", async ({ server }) => {
  const token = server.token(), many = (word: string) => Array.from({ length: 400 }, (_, n) => word + n).join("\n");
  const { slug } = await versions(server, token, { "index.html": page, "a.txt": many("a"), "b.txt": "x" }, { "index.html": page, "a.txt": many("b"), "b.txt": "y".repeat(600) });
  const { cli } = terminal(server, { token }), { value: { changed: [a, b] } } = await cli("versions", "diff", slug, "--json");
  expect([a.lines.length, a.linesLeftOut, b.lines.length, b.linesLeftOut]).toEqual([500, 301, 0, 3]);
  expect((await cli("versions", "diff", slug)).out).toContain("(301 more lines left out)");
});

it("finds the shortest change between two texts", () => {
  expect(changedLines("a\nb\nc\na\nb\nb\na", "c\nb\na\nb\na\nc").filter(line => /^[+-]/.test(line))).toHaveLength(5);
  const lines = Array.from({ length: 30 }, (_, n) => "l" + n), changed = lines.with(5, "X").with(25, "Y");
  expect(changedLines(lines.join("\n"), changed.join("\n"))).toEqual(["@@ -3 +3 @@", " l2", " l3", " l4", "-l5", "+X", " l6", " l7", " l8", "@@ -23 +23 @@", " l22", " l23", " l24", "-l25", "+Y", " l26", " l27", " l28"]);
  expect(changedLines("a", "a\n")).toEqual(["@@ -1 +1 @@", " a", "+"]);
});

const stream = (...parts: string[]) => new Response(new ReadableStream({ start(out) { for (const part of parts) out.enqueue(new TextEncoder().encode(part)); } }), { headers: { "content-type": "text/event-stream" } });

it("waits for the announcement of a new version, and looks no more often than every five seconds", async ({ server }) => {
  const token = server.token(), { slug, ids: [first] } = await versions(server, token, { "index.html": page }), asked: string[] = [];
  const { cli, pauses, client } = terminal(server, { token, intercept: async url => {
    if (!url.pathname.endsWith("/events")) return;
    asked.push(url.search);
    // The first connection breaks, the second announces the version in two parts, and stays open.
    if (asked.length === 1) return new Response("bad gateway", { status: 502 });
    await client.replaceWithZip(slug, zipSync({ "index.html": Buffer.from("<p>Next</p>") }));
    return stream("event: hello\ndata: {}\n\nevent: ver", "sion\ndata: {}\n\n");
  } });
  const { code, value } = await cli("versions", "wait", slug, "--json"), second = server.state.sites.get(slug)!.versions[1].id;
  expect({ code, value }).toEqual({ code: 0, value: { slug, changed: "version", versionId: second, after: first } });
  expect(asked).toEqual(["?version=" + first, "?version=" + first]);
  expect(pauses).toHaveLength(2);
  for (const ms of pauses) expect(ms).toBeGreaterThan(4000);

  // Known already: it ends at once, without a connection.
  expect(await cli("versions", "wait", slug, "--after", first)).toMatchObject({ code: 0, out: second });
  expect(asked).toHaveLength(2);
  expect(await cli("versions", "wait", slug, "--after", "ver_none", "--json")).toMatchObject({ code: 1, error: { code: "not_found" } });
});

it("gives up after the time with the command that goes on, and stops when access ends", async ({ server }) => {
  const token = server.token(), { slug, ids: [id] } = await versions(server, token, { "index.html": page });
  const { cli } = terminal(server, { token });
  expect(await cli("versions", "wait", slug, "--timeout", "1", "--json")).toMatchObject({ code: 1, value: undefined, error: { code: "timeout", next: expect.stringMatching(new RegExp(` versions wait --after=${id} ${slug}$`)) } });
  let looks = 0;
  const down = terminal(server, { token, intercept: url => url.pathname.endsWith("/versions") && looks++ ? Response.json({ error: "restarting" }, { status: 503 }) : undefined });
  expect((await down.cli("versions", "wait", slug, "--timeout", "1")).err).toMatch(/No new version .* The last look failed, so there may be one/);
  const gone = terminal(server, { token, intercept: url => { if (url.pathname.endsWith("/events")) server.state.sites.get(slug)!.deleted = true; } });
  expect(await gone.cli("versions", "wait", slug, "--json")).toMatchObject({ code: 1, error: { code: "not_found" } });
  for (const value of ["0", "x", "86401"]) expect((await cli("versions", "wait", slug, "--timeout", value)).code).toBe(2);
});

it("waits for the shared data only when asked", async ({ server }) => {
  const token = server.token(), { slug, ids: [id] } = await versions(server, token, { "index.html": page });
  const { cli } = terminal(server, { token, intercept: url => {
    if (!url.pathname.endsWith("/events")) return;
    server.state.dataTimes.set(slug, 2);
    return stream("event: data\ndata: {}\n\n");
  } });
  expect(await cli("versions", "wait", slug, "--data", "--json")).toMatchObject({ code: 1, error: { code: "no_shared_data" } });
  server.state.dataTimes.set(slug, 1);
  expect((await cli("versions", "wait", slug, "--data", "--json")).value).toEqual({ slug, changed: "data", versionId: id, after: id });
  server.state.requests.length = 0;
  expect((await terminal(server, { token }).cli("versions", "wait", slug, "--timeout", "1", "--json")).error.code).toBe("timeout");
  expect(server.state.requests.some(({ path }) => path.includes("/data"))).toBe(false);
});

it("exports the original file byte for byte, under a name the server cannot choose", async ({ dir, server }) => {
  vi.spyOn(process, "cwd").mockReturnValue(dir);
  const token = server.token(), { cli, client } = terminal(server, { token }), pdf = Buffer.from([37, 80, 68, 70, 0, 255]), out = join(dir, "saved");
  const { slug } = await client.createFile("Report.pdf", pdf);
  expect((await cli("export", slug, "--original", "-o", out, "--json")).value).toMatchObject({ slug, file: out, bytes: 6, originalName: "Report.pdf" });
  expect(readFileSync(out)).toEqual(pdf);
  const single = await client.createFile("page.html", Buffer.from(page));
  await cli("export", single.slug, "--original", "-o", out);
  expect(readFileSync(out, "utf8")).toBe(page);

  const { slug: packed, page: { versions: [version] }, ids: [id] } = await versions(server, token, { "index.html": page, "a.txt": "a" });
  expect(await cli("export", packed, "--original", "-o", join(dir, "none"), "--json")).toMatchObject({ code: 1, error: { code: "no_original" } });
  version.archive = { name: "../../.evil/x.tar.gz", bytes: Buffer.from("tar") };
  const { value } = await cli("export", packed, "--original", "--version-id", id, "--json");
  try { expect(value).toMatchObject({ file: packed + ".tar.gz", versionId: id }); }
  finally { const { rm } = await import("node:fs/promises"); await rm(packed + ".tar.gz", { force: true }); }
  expect(existsSync(join(dir, "none"))).toBe(false);
  expect((await cli("export", packed, "--original", "--manifest")).code).toBe(2);

  // A name that cannot be read is no name.
  const odd = terminal(server, { token, intercept: url => url.pathname.endsWith("/download") ? new Response(new Uint8Array(zipSync({ "page.html": Buffer.from(page) })), { headers: { "content-disposition": "attachment; filename*=UTF-8''%E0%A4", "x-artifact-version": server.state.sites.get(single.slug)!.versions[0].id } }) : undefined });
  expect((await odd.cli("export", single.slug, "--original", "-o", out, "--json")).value).toMatchObject({ originalName: "page.html" });
});

it("leaves the old file and nothing half-written after an error", async ({ dir, server }) => {
  const token = server.token(), { cli, client } = terminal(server, { token }), { slug } = await client.createFile("page.html", Buffer.from(page)), folder = join(dir, "out");
  mkdirSync(folder);
  const file = put(folder, "page.html", "before");
  server.state.pictures.set("/api/thumbnails/" + slug, { type: "image/png", bytes: "picture" });
  full = true;
  try { for (const args of [["export", slug, "--original", "-o", file], ["preview", slug, "--save", file]]) expect(await cli(...args)).toMatchObject({ code: 1, out: "", err: expect.stringContaining("ENOSPC") }); }
  finally { full = false; }
  expect(readdirSync(folder)).toEqual(["page.html"]);
  expect(readFileSync(file, "utf8")).toBe("before");
  await cli("preview", slug, "--save", file);
  expect(readFileSync(file, "utf8")).toBe("picture");
});

it("exports a public artifact without a sign-in, and asks for one otherwise", async ({ dir, server }) => {
  const { client } = terminal(server), { slug } = await client.createFile("page.html", Buffer.from(page)), visitor = terminal(server, { token: null }).cli, out = join(dir, "page.zip");
  for (const more of [["-o", out], ["-o", out, "--original"], ["--manifest"]]) expect(await visitor("export", slug, ...more, "--json")).toMatchObject({ code: 3, error: { code: "sign_in_required", message: expect.stringContaining("reslope login") } });
  expect(existsSync(out)).toBe(false);
  await client.setVisibility(slug, "public");
  expect(await visitor("export", slug, "-o", out, "--json")).toMatchObject({ code: 0, value: { slug, file: out } });
  expect(await visitor("export", slug, "--original", "-o", out, "--json")).toMatchObject({ code: 0, value: { originalName: "page.html" } });
});

it("saves the picture of the library, or the one that chats show", async ({ dir, server }) => {
  const { cli, client } = terminal(server), { slug } = await client.createPaste(page), file = join(dir, "card.png"), { pictures } = server.state;
  for (const more of [[], ["--for", "link"]]) expect(await cli("preview", slug, "--save", file, ...more, "--json")).toMatchObject({ code: 1, error: { code: "no_picture" } });
  pictures.set(`/s/${slug}/og-image.png`, { type: "text/html", bytes: "<p>Sign in</p>" });
  expect((await cli("preview", slug, "--save", file, "--for", "link", "--json")).error.code).toBe("no_picture");
  expect(existsSync(file)).toBe(false);
  for (const [path, more] of [["/api/thumbnails/" + slug, []], [`/s/${slug}/og-image.png`, ["--for", "link"]], ["/v/shr_1/og-image.png", ["--for", "link", "--share-token", "shr_1"]]] as [string, string[]][]) {
    pictures.set(path, { type: "image/png", bytes: path });
    expect((await cli("preview", slug, "--save", file, ...more, "--json")).value).toEqual({ slug, file, type: "image/png", bytes: path.length, for: more.length ? "link" : "library" });
    expect(readFileSync(file, "utf8")).toBe(path);
  }
  for (const args of [["--for", "link"], ["--save", file, "--auto"], ["--save", file, "--expected-version", "ver_1"], ["--save", ""]]) expect((await cli("preview", slug, ...args)).code, args.join(" ")).toBe(2);
  expect(await cli("preview", "nowhere", "--save", file, "--json")).toMatchObject({ code: 1, error: { code: "not_found" } });
  expect(server.state.requests.filter(({ method }) => method === "PUT")).toEqual([]);
});

it("opens an artifact in the browser, or prints its address without any token", async ({ server }) => {
  const token = server.token(), { slug, ids: [first] } = await versions(server, token, { "index.html": page }, { "index.html": page }), address = `${server.url}/s/${slug}`;
  const { cli, opened } = terminal(server, { token });
  expect((await cli("open", slug, "--json")).value).toEqual({ slug, url: address, opened: true });
  expect((await cli("open", slug, "--version-id", first)).out).toBe(`${address}?version=${first}`);
  expect(opened).toEqual([address, `${address}?version=${first}`]);
  const shared = await cli("--share-token", "shr_secret", "open", slug, "--print");
  expect(shared).toMatchObject({ code: 0, out: address, err: expect.stringContaining("leaves out the share token") });
  expect(shared.err + JSON.stringify(opened)).not.toMatch(new RegExp("shr_secret|" + token));
  expect(opened).toHaveLength(2);
  for (const browser of [null, async () => { throw new Error("no display"); }]) expect((await terminal(server, { token, browser }).cli("open", slug, "--json")).value).toEqual({ slug, url: address, opened: false });
  expect((await cli("open", slug, "--version-id", "ver_none", "--json")).error.code).toBe("not_found");
  expect(opened).toHaveLength(2);
});

it("prints a temporary address of one version, says that it is secret, and renews it", async ({ server }) => {
  const token = server.token(), { slug, ids: [first, second] } = await versions(server, token, { "index.html": page }, { "index.html": page }), { cli } = terminal(server, { token });
  const shown = await cli("preview-url", slug);
  expect(shown).toMatchObject({ code: 0, out: `${server.url}/api/preview/${slug}~v3.key/`, err: expect.stringContaining("Keep this address secret. It ends at 1970-01-02T00:00:00.000Z.") });
  expect((await cli("preview-url", slug, "--json")).value).toMatchObject({ versionId: second, binding: "binding-1" });
  expect((await cli("preview-url", slug, "--version-id", first, "--binding", "binding-0", "--json")).value).toMatchObject({ versionId: first, binding: "binding-0" });
  expect((await cli("preview-url", slug, "--version-id", "ver_none", "--json")).error.code).toBe("not_found");
});

it("edits on top of an earlier version, and still needs the current one", async ({ server }) => {
  const token = server.token(), { cli } = terminal(server, { token }), { slug, page: { versions: rows }, ids: [first, second] } = await versions(server, token, { "index.html": page, "a.txt": "first" }, { "index.html": page, "a.txt": "second" });
  const edit = (...more: string[]) => cli("edit", slug, "-", "--file", "index.html", ...more, "--json");
  expect(await edit("--expected-version", first, "--from-version", first)).toMatchObject({ code: 4, error: { code: "version_conflict" } });
  expect(rows).toHaveLength(2);
  const { value } = await edit("--expected-version", second, "--from-version", first);
  expect(value).toMatchObject({ fromVersion: first, notIncluded: expect.stringContaining("What came after that is not in it") });
  expect(Object.values(rows[2].files).map(bytes => Buffer.from(bytes).toString())).toEqual(["<p>New</p>", "first"]);
  expect((await edit("--expected-version", value.versionId, "--from-version", value.versionId)).value).not.toHaveProperty("notIncluded");
  server.state.requests.length = 0;
  expect(await cli("edit", slug, "index.html", "--old", "New", "--new", "Old", "--expected-version", second, "--from-version", first)).toMatchObject({ code: 2, err: expect.stringContaining("--from-version needs a complete file") });
  expect(server.state.requests).toEqual([]);
});

it("reaches an artifact that is named like a command", async ({ server }) => {
  const token = server.token(), { page: found } = await versions(server, token, { "index.html": page });
  for (const name of ["diff", "wait"]) {
    server.state.sites.set(name, { ...found, slug: name });
    expect((await terminal(server, { token }).cli("versions", "list", name, "--json")).value.slug).toBe(name);
    expect((await terminal(server, { token }).cli("versions", name)).code).toBe(2);
  }
  expect((await terminal(server).cli("versions", "--help")).out).toContain("reslope versions list diff");
});
