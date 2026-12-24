import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, symlinkSync } from "node:fs";
import { createHash } from "node:crypto";
import { join } from "node:path";
import { expect } from "vitest";
import { run } from "../src/cli.js";
import { ReslopeClient } from "../src/client.js";
import { writeStoredConfig, writeToken } from "../src/config.js";
import { LINK_FILE } from "../src/link.js";
import { it, put } from "./workspace.js";
import type { FakeServer } from "./fake-server.js";

function connected(server: FakeServer) {
  writeStoredConfig({ baseUrl: server.url });
  writeToken(server.url, server.token());
  return async (status: number, ...args: string[]) => {
    const output: string[] = [], errors: string[] = [];
    const code = await run(["--json", ...args], { out: line => output.push(line), err: line => errors.push(line), stdin: async () => "", openUrl: async () => {} },
      (baseUrl, token) => new ReslopeClient({ baseUrl, token, sleep: async () => {} }));
    expect(code, errors.join("\n")).toBe(status);
    return { json: () => JSON.parse(output.at(-1)!), error: errors.join("\n") };
  };
}

const site = (dir: string, body: string) => {
  put(dir, "index.html", `<html><body>${body}</body></html>`);
  put(dir, "style.css", "body {}");
  return dir;
};
const link = (dir: string) => JSON.parse(readFileSync(join(dir, LINK_FILE), "utf8"));
const sha256 = (file: string) => createHash("sha256").update(readFileSync(file)).digest("hex");
const latest = (server: FakeServer, slug: string) => server.state.sites.get(slug)!.versions.at(-1)!;

it("publishes a folder once and pushes later changes as new versions of the same artifact", async ({ dir, server }) => {
  const cli = connected(server), folder = site(join(dir, "report"), "Draft");
  const first = (await cli(0, "push", folder, "--title", "Tides")).json();
  expect(first).toMatchObject({ created: true });
  expect(link(folder)).toEqual({ base: server.url, slug: first.slug, versionId: first.versionId, kind: first.kind,
    files: { "index.html": sha256(join(folder, "index.html")), "style.css": sha256(join(folder, "style.css")) } });
  expect(Object.keys(latest(server, first.slug).files)).not.toContain(LINK_FILE);

  site(folder, "Final");
  const second = (await cli(0, "push", folder)).json();
  expect(second).toMatchObject({ created: false, slug: first.slug });
  expect(second.versionId).not.toBe(first.versionId);
  expect(link(folder).versionId).toBe(second.versionId);
});

it("pulls an artifact into a linked folder that pushes back to it", async ({ dir, server }) => {
  const cli = connected(server);
  const { slug } = (await cli(0, "push", site(join(dir, "source"), "Tides"))).json();
  const copy = join(dir, "copy");
  expect((await cli(0, "pull", slug, copy)).json()).toMatchObject({ slug, dir: copy });
  expect(readFileSync(join(copy, "index.html"), "utf8")).toContain("Tides");
  expect(link(copy)).toMatchObject({ slug, versionId: latest(server, slug).id });

  put(copy, "index.html", "<html><body>Edited</body></html>");
  expect((await cli(0, "push", copy)).json()).toMatchObject({ created: false, slug });
});

it("refuses to overwrite a newer version and keeps the link unchanged", async ({ dir, server }) => {
  const cli = connected(server), mine = site(join(dir, "mine"), "Mine");
  const { slug, versionId } = (await cli(0, "push", mine)).json();
  await cli(0, "pull", slug, join(dir, "theirs"));
  put(join(dir, "theirs"), "index.html", "<html><body>Theirs</body></html>");
  await cli(0, "push", join(dir, "theirs"));

  put(mine, "index.html", "<html><body>Mine again</body></html>");
  expect((await cli(4, "push", mine)).error).toMatch(/newer version/);
  expect(link(mine).versionId).toBe(versionId);

  const { currentVersionId } = (await cli(0, "status", mine)).json();
  const kept = (await cli(0, "push", mine, "--expected-version", currentVersionId)).json();
  expect(link(mine).versionId).toBe(kept.versionId);
  expect(text(latest(server, slug).files["index.html"])).toContain("Mine again");
  expect((await cli(0, "status", mine)).json().state).toBe("same");
});

it("refuses a folder linked to another server and a non-empty pull target", async ({ dir, server }) => {
  const cli = connected(server), folder = site(join(dir, "elsewhere"), "Tides");
  put(folder, LINK_FILE, JSON.stringify({ base: "https://other.example.test", slug: "x", versionId: "v" }));
  expect((await cli(2, "push", folder)).error).toMatch(/other\.example\.test/);
  const { slug } = (await cli(0, "push", site(join(dir, "fresh"), "Tides"))).json();
  expect((await cli(1, "pull", slug, folder)).error).toMatch(/not empty/);
});

const text = (bytes: Uint8Array) => new TextDecoder().decode(bytes);
const bytes = (files: Record<string, string>) => Object.fromEntries(Object.entries(files).map(([name, body]) => [name, new TextEncoder().encode(body)]));
/** Someone else publishes a version. */
function publish(server: FakeServer, slug: string, files: Record<string, string>) {
  const id = "ver_theirs" + server.state.sites.get(slug)!.versions.length;
  server.state.sites.get(slug)!.versions.push({ id, createdAt: 0, source: "upload", files: bytes(files) });
  return id;
}
/** The current server accepts hidden files; the plain fixture stands for an older one. */
function acceptPackages(server: FakeServer) {
  const respond = server.state.respond.bind(server.state);
  server.state.respond = async request => {
    const reply = await respond(request);
    if (!request.url.endsWith("/auth/me") || !reply.ok) return reply;
    return Response.json({ ...await reply.json(), uploadLimits: { maxBytes: 1e8, maxFileBytes: 1e8, maxFiles: 100, packagePaths: 1 } });
  };
}
/** The current server checks a folder in a job after it accepted the upload, and reports a conflict there. */
function failJobs(server: FakeServer, error: string) {
  const respond = server.state.respond.bind(server.state);
  server.state.respond = async request => {
    const { pathname } = new URL(request.url), id = pathname.match(/\/uploads\/([^/]+)\/commit$/)?.[1];
    if (id) return Response.json({ versionId: id, status: "failed", retryable: false, stage: "failed", processedFiles: 0, totalFiles: 0, error });
    if (/\/uploads\/[^/]+$/.test(pathname)) return Response.json({ status: "failed", retryable: false, stage: "failed", processedFiles: 0, totalFiles: 0, error });
    const reply = await respond(request);
    if (!pathname.endsWith("/auth/me") || !reply.ok) return reply;
    return Response.json({ ...await reply.json(), uploadLimits: { maxBytes: 1e8, maxFileBytes: 1e8, maxFiles: 100, packagePaths: 1, packageUploads: 1, asyncPackages: 1 } });
  };
}
/** What the CLI 0.3.0 wrote. */
function forget(dir: string) {
  const { files: _, ...old } = link(dir);
  put(dir, LINK_FILE, JSON.stringify(old));
}
const tree = (dir: string) => Object.fromEntries((readdirSync(dir, { recursive: true, withFileTypes: true })).filter(e => e.isFile())
  .map(e => join(e.parentPath, e.name)).sort().map(file => [file.slice(dir.length + 1), readFileSync(file, "utf8")]));

it("tells the four states apart and changes nothing", async ({ dir, server }) => {
  const cli = connected(server), folder = site(join(dir, "report"), "Draft");
  const { slug, versionId } = (await cli(0, "push", folder)).json();
  const status = async () => (await cli(0, "status", folder)).json();
  expect(await status()).toEqual({ state: "same", slug, dir: folder, linkedVersionId: versionId, currentVersionId: versionId,
    changes: { changed: [], added: [], removed: [] } });

  put(folder, "style.css", "body { color: red }");
  put(folder, "new/page.html", "New");
  renameSync(join(folder, "index.html"), join(folder, "home.html"));
  const before = tree(folder);
  expect(await status()).toMatchObject({ state: "changed-here", changes: { changed: ["style.css"], added: ["home.html", "new/page.html"], removed: ["index.html"] } });

  const theirs = publish(server, slug, { "index.html": "Theirs", "style.css": "body {}" });
  expect(await status()).toMatchObject({ state: "changed-on-both", linkedVersionId: versionId, currentVersionId: theirs });
  expect(tree(folder)).toEqual(before);

  const other = join(dir, "other");
  await cli(0, "pull", slug, other);
  publish(server, slug, { "index.html": "Again" });
  expect((await cli(0, "status", other)).json()).toMatchObject({ state: "newer-on-server" });
});

it("refuses status and pull in a folder without a link, or linked to another server", async ({ dir, server }) => {
  const cli = connected(server), folder = site(join(dir, "plain"), "Tides");
  expect((await cli(2, "status", folder)).error).toMatch(/not linked/);
  expect((await cli(2, "pull", folder)).error).toMatch(/not linked/);
  expect((await cli(2, "pull", "slug", folder, "--take-server")).error).toMatch(/linked folder/);
  expect((await cli(2, "push", folder, "--expected-version", "ver_1")).error).toMatch(/linked folder/);
  put(folder, LINK_FILE, JSON.stringify({ base: "https://other.example.test", slug: "x", versionId: "v" }));
  expect((await cli(2, "status", folder)).error).toMatch(/other\.example\.test/);
  expect((await cli(2, "pull", folder)).error).toMatch(/other\.example\.test/);
});

it("replaces an unchanged folder with the newer version", async ({ dir, server }) => {
  const cli = connected(server), folder = site(join(dir, "report"), "Draft");
  put(folder, "old/deep/page.html", "Old");
  put(folder, "notes", "A file that becomes a folder");
  put(folder, ".env", "SECRET=1");
  const { slug, versionId } = (await cli(0, "push", folder)).json();
  expect((await cli(0, "pull", folder)).json()).toMatchObject({ updated: false, state: "same", versionId });

  const theirs = publish(server, slug, { "index.html": "Theirs", "style.css": "body {}", "notes/a.html": "A" });
  expect((await cli(0, "pull", folder)).json()).toMatchObject({ updated: true, slug, versionId: theirs, files: 3, kept: [] });
  const { [LINK_FILE]: record, ...files } = tree(folder);
  expect(files).toEqual({ ".env": "SECRET=1", "index.html": "Theirs", "notes/a.html": "A", "style.css": "body {}" });
  expect(existsSync(join(folder, "old"))).toBe(false);
  expect(JSON.parse(record)).toMatchObject({ base: server.url, slug, versionId: theirs });
  expect((await cli(0, "status", folder)).json().state).toBe("same");
});

it("stops when both sides changed, unless told to take the server's side", async ({ dir, server }) => {
  const cli = connected(server), folder = site(join(dir, "report"), "Draft");
  const { slug } = (await cli(0, "push", folder)).json();
  put(folder, "index.html", "Mine");
  put(folder, "extra.html", "Mine too");
  expect((await cli(0, "pull", folder)).json()).toMatchObject({ updated: false, state: "changed-here" });

  const theirs = publish(server, slug, { "index.html": "Theirs" }), before = tree(folder);
  const { error } = await cli(4, "pull", folder);
  expect(error).toMatch(/changed {2}index\.html/);
  expect(error).toMatch(/added {4}extra\.html/);
  expect(error).toContain("--take-server");
  expect(error).toContain("--expected-version " + theirs);
  expect(tree(folder)).toEqual(before);

  await cli(0, "pull", "--take-server", folder);
  const { [LINK_FILE]: record, ...files } = tree(folder);
  expect(files).toEqual({ "index.html": "Theirs" });
  expect(JSON.parse(record).versionId).toBe(theirs);
});

it("compares a folder linked by 0.3.0 with the version it was linked to", async ({ dir, server }) => {
  const cli = connected(server), folder = site(join(dir, "report"), "Draft");
  const { slug } = (await cli(0, "push", folder)).json();
  forget(folder);
  const status = async () => (await cli(0, "status", folder)).json().state;
  expect(await status()).toBe("same");
  put(folder, "index.html", "Mine");
  expect(await status()).toBe("changed-here");
  publish(server, slug, { "index.html": "Theirs" });
  expect(await status()).toBe("changed-on-both");
  await cli(4, "pull", folder);

  site(folder, "Draft");
  expect(await status()).toBe("newer-on-server");
  await cli(0, "pull", folder);
  expect(link(folder).files).toEqual({ "index.html": sha256(join(folder, "index.html")) });
  expect(await status()).toBe("same");

  forget(folder);
  server.state.sites.get(slug)!.versions.splice(0, 2);
  publish(server, slug, { "index.html": "Later" });
  expect((await cli(1, "status", folder)).error).toMatch(/unknown/);
  await cli(0, "pull", folder, "--take-server");
  expect(await status()).toBe("same");
});

it("updates a pulled document and pushes the document itself back", async ({ dir, server }) => {
  const cli = connected(server), folder = join(dir, "paper");
  const { slug } = (await cli(0, "publish", put(dir, "paper.pdf", "%PDF-1"))).json();
  const version = (body: string) => ({ "index.html": "viewer for " + body, "original/paper.pdf": body });
  publish(server, slug, version("%PDF-1"));
  await cli(0, "pull", slug, folder);
  expect(link(folder).kind).toBe("document");
  publish(server, slug, version("%PDF-2"));
  expect((await cli(0, "status", folder)).json().state).toBe("newer-on-server");
  await cli(0, "pull", folder);
  expect(readFileSync(join(folder, "original/paper.pdf"), "utf8")).toBe("%PDF-2");

  put(folder, "original/paper.pdf", "%PDF-3");
  expect((await cli(0, "status", folder)).json().state).toBe("changed-here");
  await cli(0, "push", folder);
  expect(Object.keys(latest(server, slug).files)).toEqual(["paper.pdf"]);
  expect((await cli(0, "status", folder)).json().state).toBe("same");
});

it("never uploads the link file, and keeps hidden files the newer version lacks", async ({ dir, server }) => {
  acceptPackages(server);
  const cli = connected(server), folder = site(join(dir, "report"), "Draft");
  const { slug } = (await cli(0, "push", folder)).json();
  site(folder, "Second");
  await cli(0, "push", folder);
  expect(Object.keys(latest(server, slug).files)).not.toContain(LINK_FILE);

  // A version the CLI 0.3.0 published can hold its link file.
  publish(server, slug, { "index.html": "Theirs", ".env": "A=1", [LINK_FILE]: "{}" });
  await cli(0, "pull", folder);
  expect(readFileSync(join(folder, ".env"), "utf8")).toBe("A=1");
  expect(link(folder).slug).toBe(slug);
  expect((await cli(0, "status", folder)).json().state).toBe("same");

  publish(server, slug, { "index.html": "Without it" });
  expect((await cli(0, "pull", folder)).json().kept).toEqual([".env"]);
  expect(existsSync(join(folder, ".env"))).toBe(true);
  expect((await cli(0, "status", folder)).json()).toMatchObject({ state: "changed-here", changes: { added: [".env"] } });
});

it("puts the folder back when the newer version cannot be written", async ({ dir, server }) => {
  const cli = connected(server), folder = site(join(dir, "report"), "Draft"), outside = join(dir, "outside");
  put(folder, "gone/page.html", "Old");
  const { slug } = (await cli(0, "push", folder)).json();
  mkdirSync(outside);
  symlinkSync(outside, join(folder, "linked"));
  const before = tree(folder);
  publish(server, slug, { "index.html": "Theirs", "added/a.html": "A", "linked/escape.html": "Out" });
  expect((await cli(1, "pull", folder)).error).toMatch(/folder is as it was.*in the way/);
  expect(tree(folder)).toEqual(before);
  expect(readdirSync(folder).sort()).toEqual([LINK_FILE, "gone", "index.html", "linked", "style.css"].sort());
  expect(readdirSync(outside)).toEqual([]);

  publish(server, slug, { "index.html": "Theirs", "../escape.html": "Out" });
  expect((await cli(1, "pull", folder)).error).toMatch(/Unsafe relative path/);
  expect(tree(folder)).toEqual(before);
});

it("pulls in the current folder when nothing is named", async ({ dir, server }) => {
  const cli = connected(server), folder = site(join(dir, "report"), "Draft"), home = process.cwd();
  const { slug } = (await cli(0, "push", folder)).json();
  publish(server, slug, { "index.html": "Theirs" });
  try {
    process.chdir(folder);
    await cli(0, "pull");
    expect((await cli(0, "status")).json()).toMatchObject({ state: "same", dir: "." });
  } finally { process.chdir(home); }
  expect(readFileSync(join(folder, "index.html"), "utf8")).toBe("Theirs");
});

it("recognises a conflict that a package job reports", async ({ dir, server }) => {
  const cli = connected(server), folder = site(join(dir, "report"), "Draft");
  const { slug } = (await cli(0, "push", folder)).json();
  site(folder, "Mine");
  failJobs(server, "Not accepted");
  expect((await cli(1, "push", folder)).error).toMatch(/Not accepted/);
  const theirs = publish(server, slug, { "index.html": "Theirs", "style.css": "" });
  site(folder, "Mine again");
  expect((await cli(4, "push", folder)).error).toContain("newer version " + theirs);
});
