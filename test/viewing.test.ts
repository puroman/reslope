import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { GET } from "@/lib/application/preview-file";
import { closeDbForTests } from "@/lib/db";
import { authorizePreview } from "@/lib/preview-access";
import { publicationPolicy } from "@/lib/publication-policy";
import { policy } from "@/lib/settings";
import { createSite } from "@/lib/sites";
import { openFile, type OpenVersion } from "@/lib/viewing/files";
import { insertVersion } from "./fixtures/stored";
import { folderFiles } from "./helpers";

const origin = "https://view.example";
beforeEach(() => { vi.stubEnv("RESLOPE_PUBLIC_URL", origin); vi.stubEnv("RESLOPE_DEFAULT_VISIBILITY", "public"); });
afterEach(async () => { await closeDbForTests(); vi.restoreAllMocks(); vi.unstubAllEnvs(); });

const open = (slug: string, file: string, headers: HeadersInit = {}) => GET(
  new Request(`${origin}/api/preview/${slug}/${file}`, { headers }),
  { params: Promise.resolve({ slug, path: file ? file.split("?")[0].split("/") : undefined }) },
);
const website = async (files: Record<string, string>) => (await createSite({ mode: "folder", files: folderFiles(files) })).site;

it("limits network access for every file a reader can open as a page", async () => {
  vi.stubEnv("RESLOPE_CSP_CONNECT_SRC", "https://api.example");
  const script = "fetch('https://elsewhere.example')";
  const { slug } = await website({
    "index.html": "<h1>Entry</h1>",
    "old.htm": `<html><head></head><body><script>${script}</script></body></html>`,
    "chart.svg": `<svg xmlns="http://www.w3.org/2000/svg"><script>${script}</script></svg>`,
    "feed.xml": `<html xmlns="http://www.w3.org/1999/xhtml"><script>${script}</script></html>`,
  });
  for (const file of ["index.html", "old.htm", "chart.svg", "feed.xml"]) {
    const response = await open(slug, file, { "sec-fetch-dest": "iframe" });
    expect(response.status, file).toBe(200);
    expect(response.headers.get("content-security-policy"), file).toMatch(/^sandbox [^;]*; connect-src https:\/\/api\.example$/);
  }
});

it("prepares .htm pages like .html pages", async () => {
  const { slug } = await website({ "index.html": "<h1>Entry</h1>", "old.htm": "<html><head></head><body><script>localStorage.setItem('a', 'b')</script></body></html>" });
  const page = await open(slug, "old.htm");
  expect(page.headers.get("cache-control")).toBe("no-store");
  expect(await page.text()).toContain(`<base href="/api/preview/${slug}/">`);
  expect(await (await open(slug, "old.htm?__artifact_thumb=1")).text()).not.toContain("<script");
});

it("lets the pages of a site find their files from their own folder, as on its domain", async () => {
  const page = '<!doctype html><head></head><link rel="stylesheet" href="site.css">';
  const files = { "public/index.html": page, "public/site.css": "h1{}", "public/app/page one/index.html": page, "public/app/page one/site.css": "p{}" };
  const plain = await website({ ...files, "notes.txt": "Notes" }), site = await website({ ...files, "reslope.site.json": '{"schemaVersion":1}' });
  const style = async (slug: string, file: string) => {
    const html = await (await open(slug, file)).text(), base = /<base href="([^"]+)">/.exec(html)![1];
    expect(html).toContain('href="site.css"');
    return open(slug, decodeURIComponent(new URL("site.css", origin + base).pathname).slice(`/api/preview/${slug}/`.length));
  };
  expect(await (await style(site.slug, "")).text()).toBe("h1{}");
  expect(await (await style(site.slug, "public/app/page one/index.html")).text()).toBe("p{}");
  // An ordinary website keeps the address that its pages were written for.
  expect((await style(plain.slug, "public/index.html")).status).toBe(404);
});

it("asks the publication rule before showing a version, with or without a data session", async () => {
  const site = await website({ "index.html": "<h1>Withheld</h1>" });
  vi.spyOn(publicationPolicy, "allowsRequestVersion").mockResolvedValue(false);
  for (const binding of [undefined, "reader-binding"]) {
    expect(await authorizePreview(new Request(origin), site, null, false, binding)).toBeNull();
  }
  expect((await open(site.slug, "index.html")).status).toBe(404);
});

it("closes an older version to an anonymous creator's key when anonymous artifacts become read-only", async () => {
  const site = await website({ "index.html": "<h1>Draft</h1>" });
  await insertVersion({ id: "older", siteId: site.id, entry: "index.html", fileCount: 1, byteSize: 1, source: "upload" });
  const older = new Request(`${origin}/?v=older`, { headers: { "x-edit-token": site.editToken } });
  const { key } = (await authorizePreview(older, site, null))!;
  expect(await authorizePreview(new Request(origin), site, key)).toMatchObject({ versionId: "older" });
  vi.spyOn(policy, "anonymousSites", "get").mockReturnValue("read-only");
  expect(await authorizePreview(new Request(origin), site, key)).toBeNull();
  expect(await authorizePreview(older, site, null)).toBeNull();
});

it("sends every refusal with the sandbox and without type guessing", async () => {
  const { slug } = await website({ "index.html": "<h1>Entry</h1>", "clip.mp4": "0123456789" });
  for (const [file, status, range] of [["missing.json", 404, ""], ["..\\secret", 400, ""], ["clip.mp4", 416, "bytes=99-"]] as const) {
    const response = await open(slug, file, range ? { range } : {});
    expect(response.status, file).toBe(status);
    expect(response.headers.get("x-content-type-options"), file).toBe("nosniff");
    expect(response.headers.get("content-security-policy"), file).toMatch(/^sandbox /);
    expect(response.headers.get("cache-control"), file).toBe("no-store");
  }
});

it("finds a file in as few storage lookups as its address allows", async () => {
  const stored: Record<string, "file" | "directory"> = {
    "index.html": "file", "page.html": "file", docs: "directory", "docs/index.html": "file", empty: "directory", "v1.2": "directory", ".env": "file",
  };
  const asks = async (path: string, version: Partial<OpenVersion> = {}) => {
    const lookups: string[] = [], reads: string[] = [];
    const { status } = await openFile({
      kind: "folder", entry: "index.html", capabilities: {}, ...version,
      files: {
        stat: async name => { lookups.push(name); return stored[name] ?? "missing"; },
        read: async name => { reads.push(name); return Buffer.from("<p>page</p>"); },
        size: async () => null, digest: async () => undefined, readRange: async () => { throw new Error("not asked for"); },
      },
    }, { root: "/view/", mount: "/view/", reader: "https://view.example", path: path.split("/") });
    return [status, reads.join(), lookups.length];
  };
  expect(await asks("page.html")).toEqual([200, "page.html", 1]);
  expect(await asks("docs")).toEqual([200, "docs/index.html", 2]);
  expect(await asks("app/route")).toEqual([200, "index.html", 2]);
  expect(await asks("empty")).toEqual([200, "index.html", 3]);
  expect(await asks("missing.html")).toEqual([404, "", 1]);
  expect(await asks("v1.2")).toEqual([404, "", 2]);
  for (const path of [".env", "docs/.env", "../index.html"]) expect(await asks(path), path).toEqual([400, "", 0]);
  const packageMeta = { files: [{ path: "page.html" }] } as OpenVersion["packageMeta"];
  expect(await asks("page.html", { packageMeta })).toEqual([200, "page.html", 1]);
  expect(await asks("app/route", { packageMeta })).toEqual([404, "", 1]);
  expect(await asks("docs", { packageMeta })).toEqual([404, "", 2]);
});
