import { join } from "node:path";
import { zipSync } from "fflate";
import { expect, vi } from "vitest";
import { inspect, skippedLastWalk, walkDir } from "../src/archive.js";
import { ReslopeClient } from "../src/client.js";
import { publishHtml, publishPath, updateFromPath } from "../src/publish.js";
import { it, put } from "./workspace.js";
import type { FakeServer } from "./fake-server.js";

const html = "<html><body>Coastal path</body></html>";
const home = "index.html";
const raw = Buffer.alloc(100 * 1024, 37);

function sources(dir: string) {
  const small = join(dir, "walk");
  put(small, home, html);
  put(small, "assets/route.css", "svg {}");
  for (const name of [".DS_Store", ".env", ".git/HEAD", "node_modules/tool/main.js", "assets/.draft.css"]) put(small, name, "omitted");
  const large = join(dir, "aerial");
  put(large, home, html);
  put(large, "coast.bin", raw);
  return {
    small, large, page: put(dir, "route.html", html), slides: put(dir, "route.pptx", Buffer.from("504b03040909", "hex")),
    pdf: put(dir, "map.pdf", Buffer.concat([Buffer.from("%PDF"), raw])),
    archive: put(dir, "trail.zip", zipSync({ "output/index.html": Buffer.from(html), "output/trail.js": Buffer.from("1") })),
  };
}

function fixture(dir: string, server: FakeServer) {
  vi.stubEnv("RESLOPE_ONE_SHOT_LIMIT", String(64 * 1024));
  const client = new ReslopeClient({ baseUrl: server.url, token: server.token(), sleep: async () => {} });
  const logs: string[] = [];
  const send = (path: string) => publishPath(client, path, { share: false, onProgress: message => logs.push(message) });
  const saved = (slug: string) => server.state.sites.get(slug)!.versions.at(-1)!.files;
  return { ...sources(dir), client, send, logs, saved };
}

it("excludes hidden entries at every depth and lists each omission", async ({ dir }) => {
  const files = await walkDir(sources(dir).small);
  expect(files.map(file => file.relpath)).toEqual(["assets/route.css", home]);
  expect(skippedLastWalk.sort()).toEqual([".DS_Store", ".env", ".git", "assets/.draft.css", "node_modules"]);
});

it("classifies a page, slides, ZIP and directory", async ({ dir }) => {
  const { small, page, slides, archive } = sources(dir);
  for (const [file, type] of [[page, "html"], [slides, "document"], [archive, "zip"], [small, "dir"]]) {
    expect((await inspect(file)).type).toBe(type);
  }
});

it("refuses standalone CSS", async ({ dir }) => {
  await expect(inspect(join(sources(dir).small, "assets/route.css"))).rejects.toThrow(/Unsupported file type/);
});

it("uses a file for HTML on disk with no implicit reader link", async ({ dir, server }) => {
  const { client, page } = fixture(dir, server);
  const result = await publishPath(client, page);
  expect(result.route).toBe("file");
  expect(result.site.kind).toBe("single");
  expect(result.share).toBeUndefined();
  expect(result.readerUrl).toBe(result.siteUrl);
  expect(result.siteUrl).toBe(server.url + "/s/" + result.site.slug);
});

it("sends only the walked files in a small archive and reports exclusions", async ({ dir, server }) => {
  const { client, small, logs, saved } = fixture(dir, server);
  const result = await publishPath(client, small, { share: false, title: "Trail", onProgress: line => logs.push(line) });
  expect(logs[0]).toMatch(/skipped 5 path\(s\).*\.env/);
  expect(result.route).toBe("zip");
  expect(result.readerUrl).toBe(result.siteUrl);
  expect(Object.keys(saved(result.site.slug)).sort()).toEqual(["assets/route.css", home]);
});

it("removes one enclosing directory from a supplied ZIP", async ({ dir, server }) => {
  const { send, archive, saved } = fixture(dir, server);
  const result = await send(archive);
  expect(Object.keys(saved(result.site.slug)).sort()).toEqual([home, "trail.js"]);
});

it("publishes slides with a login link", async ({ dir, server }) => {
  const { client, slides } = fixture(dir, server);
  const result = await publishPath(client, slides, { share: "login" });
  expect(result.site.kind).toBe("document");
  expect(result.share?.share.policy).toBe("login");
});

it("streams every path above the one-shot ceiling", async ({ dir, server }) => {
  const { send, large, logs, saved } = fixture(dir, server);
  const result = await send(large);
  expect(result.route).toBe("chunked");
  expect(logs[0]).toMatch(/chunked upload/);
  const paths = server.state.requests.flatMap(({ path, method }) => method === "PUT" && path.includes("/files/") ? [path.split("/files/")[1]] : []);
  expect(paths.sort()).toEqual(["coast.bin", home]);
  expect(Buffer.from(saved(result.site.slug)["coast.bin"]).equals(raw)).toBe(true);
});

it("streams a large PDF as a document", async ({ dir, server }) => {
  const { send, pdf } = fixture(dir, server);
  expect(await send(pdf)).toMatchObject({ route: "chunked", site: { kind: "document" } });
});

it("sends a title with pasted HTML", async ({ dir, server }) => {
  const { client } = fixture(dir, server);
  expect(await publishHtml(client, html, { title: "Trail", share: false })).toMatchObject({ route: "paste", site: { title: "Trail" } });
});

for (const limit of [100000, 1]) {
  it("drops hidden ZIP paths with a one-shot limit of " + limit, async ({ dir, server }) => {
    const { client, logs, saved } = fixture(dir, server);
    vi.stubEnv("RESLOPE_ONE_SHOT_LIMIT", String(limit));
    const path = put(dir, "static.zip", zipSync({
      [home]: Buffer.from(html), ".env": Buffer.from("local"), ".nojekyll": Buffer.alloc(0), ".well-known/data": Buffer.from("omitted"),
    }));
    const result = await publishPath(client, path, { operationKey: "static-" + limit, share: false, onProgress: line => logs.push(line) });
    expect(Object.keys(saved(result.site.slug))).toEqual([home]);
    expect(logs.some(line => line.includes("skipped 3"))).toBe(true);
  });
}

it("replays a page edit but refuses a fresh operation with the same stale base", async ({ dir, server }) => {
  const { client, page } = fixture(dir, server);
  const { site } = await publishHtml(client, "<p>Earlier</p>", { share: false });
  const expectedVersion = (await client.listVersions(site.slug)).currentVersionId;
  const edit = (operationKey?: string) => updateFromPath(client, site.slug, page, { expectedVersion, operationKey });
  const revision = await edit();
  expect(revision.kind).toBe("single");
  expect(revision.versionId).not.toBe(expectedVersion);
  expect((await edit()).versionId).toBe(revision.versionId);
  await expect(edit("second-attempt")).rejects.toMatchObject({ status: 409 });
});

it("keeps one folder across archive and streamed replacements", async ({ dir, server }) => {
  const { client, send, small, archive, large } = fixture(dir, server);
  const { slug } = (await send(small)).site;
  expect((await updateFromPath(client, slug, archive)).kind).toBe("folder");
  expect((await updateFromPath(client, slug, large)).slug).toBe(slug);
  expect((await client.listVersions(slug)).versions).toHaveLength(3);
});

it("updates a slide deck in place", async ({ dir, server }) => {
  const { client, send, slides } = fixture(dir, server);
  const { slug } = (await send(slides)).site;
  expect((await updateFromPath(client, slug, slides)).kind).toBe("document");
});

for (const [from, to, message] of [
  ["page", "small", /single-page site/], ["small", "page", /file-tree site/], ["slides", "small", /document site/],
] as const) {
  it("refuses to replace " + from + " with " + to, async ({ dir, server }) => {
    const disk = fixture(dir, server);
    const { slug } = (await disk.send(disk[from])).site;
    await expect(updateFromPath(disk.client, slug, disk[to])).rejects.toThrow(message);
  });
}

async function oneFile(dir: string, server: FakeServer) {
  const { client, page, send } = fixture(dir, server);
  put(dir, "standalone/route.html", "<p>Previous</p>");
  const { slug } = (await send(join(dir, "standalone"))).site;
  const record = server.state.sites.get(slug)!;
  record.kind = "folder";
  const expectedVersion = record.versions[0].id;
  const update = (source: string, operationKey?: string) => updateFromPath(client, slug, source, { expectedVersion, operationKey });
  return { update, record, page };
}

it("refuses a different filename in a single-file tree", async ({ dir, server }) => {
  const { update } = await oneFile(dir, server);
  await expect(update(put(dir, "changed.html", html))).rejects.toThrow(/file-tree site/);
});

it("retains the original filename and refuses a stale second tree edit", async ({ dir, server }) => {
  const { update, record, page } = await oneFile(dir, server);
  expect((await update(page)).kind).toBe("folder");
  const files = record.versions.at(-1)!.files;
  expect(Object.keys(files)).toEqual(["route.html"]);
  expect(Buffer.from(files["route.html"]).toString()).toBe(html);
  await expect(update(page, "repeat-tree")).rejects.toMatchObject({ status: 409 });
});
