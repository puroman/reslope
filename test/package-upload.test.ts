import { createHash } from "node:crypto";
import { strFromU8, unzipSync } from "fflate";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PACKAGE_ENTRY, PACKAGE_ORIGINAL, savedFile, type PackageMeta } from "@reslope/contracts/package-contract";
import { options as discussion } from "@/lib/application/discussions/routes";
import { GET as download } from "@/lib/application/download";
import { GET as preview } from "@/lib/application/preview-file";
import { PUT as sendFile } from "@/lib/application/upload-file";
import { POST as start } from "@/lib/application/uploads";
import { prepareCommentEvidence } from "@/lib/comments/evidence";
import { rbacQuery } from "@/lib/db";
import { upsertUser } from "@/lib/db-accounts";
import { getSite, getVersion } from "@/lib/db-sites";
import { getUploadSessionRow } from "@/lib/db-uploads";
import { createId } from "@/lib/metadata-model";
import { writePackageDirectory } from "@/lib/package-directory";
import { preparePackage } from "@/lib/package-processing";
import { servePreviewFile } from "@/lib/preview";
import { authorizePreview } from "@/lib/preview-access";
import { mintSession } from "@/lib/session";
import { commitUploadedVersion, createSite, editSite, exportSiteZip, forkSite, replaceSiteContent, rollbackTo } from "@/lib/sites";
import { getDownloads, getPublisher } from "@/lib/storage";
import { claimUpload, createUploadSession, recordUploadedFile } from "@/lib/upload-session";
import { packageHtml, packageReference } from "@/lib/viewing/package-links";
import { updateSiteVisibility } from "./fixtures/stored";
import { committed, folderFiles, testAudit, u8 } from "./helpers";
import { putUserSiteRole } from "./site-role";
import { buildCommentPdf } from "./fixtures/comment-pdf";

const origin = "http://localhost";
const root = "/api/preview/atlas~pass/";
const atlas = {
  "coast/index.html": '<img src="./bay.png">',
  "coast/key.htm": "Scale",
  "coast/bay.png": "shore",
  "tides.txt": "noon",
};
const original = u8("field notebook");
const context = (slug: string) => ({ params: Promise.resolve({ slug }) });
const read = async (site: string, version: string, path: string) =>
  strFromU8(await getPublisher().read(site, version, path));

async function publish(files: Record<string, string> = atlas, options: {
  format?: "rar" | "7z" | "zip";
  target?: { siteId: string; targetSlug: string; ownerKey: string };
  folder?: { directories?: string[] };
  store?: ReturnType<typeof getPublisher>;
} = {}) {
  const { store = getPublisher(), target, format, folder = { directories: ["inland", ".reserve"] } } = options;
  const retainedOnly = format && !Object.keys(files).length;
  const session = await createUploadSession(retainedOnly ? { ownerKey: "a:survey", ...target } : {
    ownerKey: "a:survey", title: "Atlas", packageOptions: { source: "folder", ...folder }, ...target,
  });
  const { siteId, versionId } = session;
  for (const { relpath, bytes } of folderFiles(files)) {
    await store.writeFileToVersion(siteId, versionId, relpath, bytes);
    await recordUploadedFile(session, relpath, bytes.length);
  }
  // Start at the output of extraction. Native readers have their own integration suite.
  let packageMeta: PackageMeta = retainedOnly
    ? { source: "archive", directories: ["empty"], files: [], ignored: [] }
    : await preparePackage(session);
  if (format) {
    const sha256 = createHash("sha256").update(original).digest("hex");
    packageMeta = { ...packageMeta, source: "archive", archive: {
      format, name: "潮汐." + format, size: original.length, sha256,
    } };
    await store.writeFileToVersion(siteId, versionId, PACKAGE_ORIGINAL, original);
    await writePackageDirectory(siteId, versionId, packageMeta, "Atlas");
  }
  const { slug, editToken } = await commitUploadedVersion(new Request(target ? origin : origin + "/api/v1/uploads"), {
    entry: PACKAGE_ENTRY, session, packageMeta, ctx: testAudit(),
  });
  return {
    siteId, slug, versionId, editToken, packageMeta,
    edit: (base: string, change: Parameters<typeof editSite>[1]) => editSite(slug, change, testAudit(), base),
    zip: async (...version: [string?]) => unzipSync((await exportSiteZip(slug, ...version))!.bytes),
  };
}

describe("A package version", () => {
  it("exports exactly the submitted tree, including the empty directory", async () => {
    const { zip, versionId } = await publish();
    expect(await getVersion(versionId)).toMatchObject({
      entry: PACKAGE_ENTRY, fileCount: 4, packageMeta: { directories: ["inland", ".reserve"] },
    });
    expect(Object.keys(await zip()).sort()).toEqual([...Object.keys(atlas), "inland/", ".reserve/"].sort());
  });

  it("is not replaced by a pasted page, even with one page in it", async () => {
    const { slug, versionId } = await publish({ "report.html": "Report" }, { folder: {} });
    expect(await getVersion(versionId)).toMatchObject({ fileCount: 1 });
    await expect(replaceSiteContent(slug, { mode: "paste", html: "Small" }, testAudit(), versionId)).rejects.toThrow(/shape cannot change/);
  });

  it("is called like its only file when nobody gives it a name", async () => {
    const titleOf = async (files: Record<string, string>) => (await getSite((await publish(files, { folder: {} })).siteId))!.title;
    expect(await titleOf({ "trip/Bay.png": "1" })).toBe("Bay.png");
    expect(await titleOf({ "Bay.png": "1", "Cape.png": "2" })).toBe("Files");
  });

  it("rejects a folder with neither files nor directories", async () => {
    const upload = await createUploadSession({ ownerKey: "a:survey", packageOptions: { source: "folder" } });
    await expect(preparePackage(upload)).rejects.toThrow(/no files or folders/);
  });

  it("normalizes directory separators and Unicode even without any files", async () => {
    const upload = await createUploadSession({
      ownerKey: "a:survey", packageOptions: { source: "folder", directories: ["maps\\north", "cafe\u0301", ".reserve"] },
    });
    expect((await preparePackage(upload)).directories).toEqual(["maps/north", "café", ".reserve"]);
    expect(await read(upload.siteId, upload.versionId, PACKAGE_ENTRY)).not.toContain("maps\\north");
  });

  describe.each(["archive", "folder"])("Editing a %s", source => {
    const open = () => publish(atlas, source === "archive" ? { format: "zip" } : {});

    it.each(["six", "high at six"])("patches %s and adds a file without changing the source", async match => {
      const { siteId, versionId, edit, zip, packageMeta } = await open();
      const replace = committed(await edit(versionId, { path: "tides.txt", content: "high at six" }));
      const patch = committed(await edit(replace.version.id, {
        path: "tides.txt", edits: [{ old_str: match, new_str: match.replace("six", "seven") }],
      }));
      const path = "node_modules/clock.js";
      const { version } = committed(await edit(patch.version.id, { path, content: "tick()" }));

      expect(version).toMatchObject({
        entry: PACKAGE_ENTRY, fileCount: 5, packageMeta: { source: "folder", directories: ["inland", ".reserve"] },
      });
      expect(version.packageMeta?.archive).toBeUndefined();
      const files = await zip(version.id);
      expect(strFromU8(files[path])).toBe("tick()");
      expect(strFromU8(files["tides.txt"])).toBe("high at seven");
      expect(strFromU8(files["coast/bay.png"])).toBe("shore");
      expect(await read(siteId, version.id, PACKAGE_ENTRY)).toContain("clock.js");
      expect(await edit(versionId, { path: "tides.txt", content: "late" }))
        .toEqual({ conflict: true, currentVersionId: version.id });
      await expect(edit(version.id, { path: PACKAGE_ENTRY, content: "blank" })).rejects.toThrow(/reserved/);
      expect(strFromU8((await zip(versionId))["tides.txt"])).toBe("noon");
      expect((await getVersion(versionId))?.packageMeta).toEqual(packageMeta);
      if (source === "archive") expect(await read(siteId, versionId, PACKAGE_ORIGINAL)).toBe(strFromU8(original));
    });

    it("returns the winning version when two edits start from the same copy", async () => {
      const { edit, versionId } = await open();
      const { version } = committed(await edit(versionId, { path: "tides.txt", content: "dawn" }));
      expect(await edit(versionId, { path: "tides.txt", content: "dusk" }))
        .toEqual({ conflict: true, currentVersionId: version.id });
    });

    it("refuses to overwrite the generated directory", async () => {
      const { edit, versionId } = await open();
      await expect(edit(versionId, { path: PACKAGE_ENTRY, content: "blank" })).rejects.toThrow(/reserved/);
    });
  });
});

describe("Links inside an uploaded page", () => {
  const base = root + "coast/";
  it.each([
    ["/assets/reef.png", root + "assets/reef.png"],
    ["../assets/reef.png", root + "assets/reef.png"],
    ["../tides.txt", root + "tides.txt"],
    ["/node_modules/map/key.css", root + "node_modules/map/key.css"],
    ["bay%20map.png?v=1#west", base + "bay%20map.png?v=1#west"],
    ["#scale", "#scale"],
  ])("resolves %s from the page or package root", (link, expected) => {
    expect(packageReference(link, base, root)).toBe(expected);
  });

  it.each(["../../../api/v1/auth/me", "../../admin", "%2e%2e/../sites", "bad%xx"])("disables %s", link => {
    expect(packageReference(link, base, root)).toBe("about:blank");
  });

  it("uses the page directory when no base was specified", () => {
    expect(packageHtml(atlas["coast/index.html"], "coast/index.html", root).html).toContain(base + "bay.png");
  });

  it("uses the same base for inline styles, images and high resolution alternatives", () => {
    const page = packageHtml('<base href="../tiles/"><img src="a" srcset="b 2x, c 3x" style="background:url(d)">',
      "coast/key.htm", root);
    const tiles = root + "tiles/";
    expect(page.base).toBe(tiles);
    expect(page.html).toContain(`src="${tiles}a"`);
    expect(page.html).toContain(`srcset="${tiles}b 2x, ${tiles}c 3x"`);
    expect(page.html).toContain("url(" + tiles + "d)");
  });
});

describe("Opening the package link", () => {
  const home = () => publish({ ...atlas, "index.html": "<h1>Harbour</h1>" }, { folder: { directories: [] } });

  it("opens the keyed directory collapsed and keeps nested previews separate from downloads", async () => {
    const { siteId, slug, versionId } = await publish();
    const grant = await authorizePreview(new Request(origin + "/api/preview/" + slug), (await getSite(siteId))!, null);
    expect(grant).toMatchObject({ versionId, key: expect.any(String) });
    expect(grant?.key).toBeTruthy();
    const saved = await read(siteId, versionId, PACKAGE_ENTRY);
    expect(saved.match(/<details>/g)!.length).toBeGreaterThan(1);
    await getPublisher().writeFileToVersion(siteId, versionId, PACKAGE_ENTRY, u8(saved.replaceAll("<details>", "<details open>")));
    const listing = await servePreviewFile(slug, []);
    expect(listing.status).toBe(200);
    expect(String(listing.body)).toContain("tides.txt");
    expect(String(listing.body)).not.toContain("<details open>");
    expect(listing.headers["content-security-policy"]).not.toContain("allow-downloads");
    for (const mount of ["/api/preview/test/", root]) {
      const nested = await servePreviewFile(slug, ["coast", "index.html"], { root: mount });
      expect(String(nested.body)).toContain(`<base href="${mount}coast/">`);
      expect(String(nested.body)).toContain(`src="${mount}coast/bay.png"`);
    }
    expect((await servePreviewFile(slug, PACKAGE_ORIGINAL.split("/"))).status).toBe(404);
    expect((await servePreviewFile(slug, ["missing"])).status).toBe(404);
    const lost = await servePreviewFile(slug, ["coast", "<i>.html"], { root, navigation: true });
    expect([lost.status, lost.headers["content-type"], String(lost.body).includes("no page coast/&lt;i&gt;.html"), String(lost.body).includes(`<a href="${root}">`)]).toEqual([404, "text/html; charset=utf-8", true, true]);
    expect((await servePreviewFile(slug, ["coast", "index.html"], { root: "/", download: true })).status).toBe(403);
  });

  it("redirects to a top-level index and still offers the full directory", async () => {
    const { slug, versionId } = await home();
    expect(await servePreviewFile(slug, [], { root })).toMatchObject({ status: 307, headers: { location: root + "index.html" } });
    for (const page of [await servePreviewFile(slug, ["index.html"]), await servePreviewFile(slug, [], { root, thumbnail: true })]) {
      expect(page.status).toBe(200);
      expect(String(page.body)).toMatch(/^<!doctype html><html><head>/i);
      expect(String(page.body)).toContain("Harbour");
    }
    const listing = await servePreviewFile(slug, [], { listing: true });
    expect(listing.status).toBe(200);
    expect(String(listing.body)).toContain("tides.txt");
    for (const query of ["filter=recent", "zoom=5"]) {
      const url = `${origin}/api/preview/${slug}/?v=${versionId}&${query}`;
      const response = await preview(new Request(url), context(slug));
      expect(response.status).toBe(307);
      expect(response.headers.get("location")).toMatch(new RegExp(`^/api/preview/${slug}~[^/]+/index\\.html\\?${query}$`));
    }
    const nested = await publish();
    expect(String((await servePreviewFile(nested.slug, [])).body)).toContain("tides.txt");
  });

  it.each(["folder", "archive"])("blocks the internal original path in a %s preview", async source => {
    const { slug } = await publish(atlas, source === "archive" ? { format: "rar" } : {});
    expect((await servePreviewFile(slug, PACKAGE_ORIGINAL.split("/"))).status).toBe(404);
  });

  it("refuses an absent path", async () => {
    const { slug } = await publish();
    expect((await servePreviewFile(slug, ["ocean"])).status).toBe(404);
  });

  it("refuses requests to download just one page", async () => {
    const { slug } = await publish();
    expect((await servePreviewFile(slug, ["coast", "index.html"], { root, download: true })).status).toBe(403);
  });
});

describe("Files in the manifest", () => {
  const theme = "node_modules/ink/style.css";
  const repository = {
    "index.html": `<link rel="stylesheet" href="/${theme}">`,
    [theme]: "body{color:navy}",
    ".git/config": "survey settings",
    ".git/log.html": "<h1>Soundings</h1>",
  };
  const hidden = {
    ".draft/index.html": "Field notes", ".draft/pen.css": "h1{color:blue}", ".signing.key": "sample", ".empty.lock": "",
  };

  it("opens listed dotfiles only while the site serves the package", async () => {
    const { slug, packageMeta, siteId, versionId } = await publish(hidden, { folder: { directories: [".reserve"] } });
    expect(packageMeta.directories).toContain(".reserve");
    expect(packageMeta.files).toHaveLength(4);
    expect(packageMeta.files).toContainEqual({ path: ".empty.lock", size: 0 });
    expect(String((await servePreviewFile(slug, [])).body)).toContain(".signing.key");
    const page = await servePreviewFile(slug, [".draft", "index.html"]);
    expect(page.status).toBe(200);
    expect(page.headers["content-security-policy"]).not.toContain("allow-downloads");
    expect((await servePreviewFile(slug, [".draft", "pen.css"])).status).toBe(200);
    expect((await servePreviewFile(slug, [".signing.key"])).status).toBe(415);
    await getPublisher().writeFileToVersion(siteId, versionId, ".unlisted.html", u8("unpublished"));
    expect((await servePreviewFile(slug, [".unlisted.html"])).status).toBe(404);
    expect((await servePreviewFile(slug, PACKAGE_ORIGINAL.split("/"))).status).toBe(404);

    const website = {
      mode: "folder" as const,
      files: folderFiles({ "index.html": "Compass", ".draft.html": "draft", ".draft/index.html": "Field notes" }),
    };
    const { version } = committed(await replaceSiteContent(slug, website, testAudit(), versionId));
    expect(version.packageMeta).toBeUndefined();
    expect((await servePreviewFile(slug, [".draft", "index.html"])).status).toBe(400);
    expect((await servePreviewFile(slug, [".draft.html"])).status).toBe(400);

    const files = folderFiles({ "index.html": "legacy", ".hidden.html": "hidden" });
    const fresh = await createSite({ mode: "folder", files });
    expect((await servePreviewFile(fresh.site.slug, [".hidden.html"])).status).toBe(400);
  });

  it.each([[".signing.key", hidden], [".git/config", repository]] as const)("lists %s without rendering it", async (name, files) => {
    const { slug } = await publish(files, { store: getPublisher("package") });
    const listing = await servePreviewFile(slug, [], { listing: true });
    expect(String(listing.body)).toContain(name.split("/")[0]);
    expect((await servePreviewFile(slug, name.split("/"))).status).toBe(415);
  });

  it("ignores HTML added to storage after publication", async () => {
    const { siteId, versionId, slug } = await publish(hidden);
    await getPublisher("package").writeFileToVersion(siteId, versionId, ".late.html", u8("unpublished"));
    expect((await servePreviewFile(slug, [".late.html"])).status).toBe(404);
  });

  it("keeps repository files through comments, preview, export, fork and rollback", async () => {
    const { siteId, slug, versionId, zip, packageMeta } = await publish(repository, { folder: {}, store: getPublisher("package") });
    expect(packageMeta.files).toHaveLength(4);
    const evidence = await prepareCommentEvidence((await getSite(siteId))!, (await getVersion(versionId))!, {
      kind: "html", schemaVersion: 1, filePath: ".git/log.html", quote: { exact: "Soundings" },
      viewport: { width: 640, height: 480 }, selector: "h1",
    });
    expect(evidence.excerpt).toContain("Soundings");
    expect(String((await servePreviewFile(slug, [], { listing: true })).body)).toContain(".git");
    expect((await servePreviewFile(slug, theme.split("/"))).status).toBe(200);
    expect((await servePreviewFile(slug, [".git", "config"])).status).toBe(415);
    expect(packageReference("/" + theme, root, root)).toBe(root + theme);
    expect(strFromU8((await zip())[".git/config"])).toBe("survey settings");
    const copy = committed(await forkSite(slug, {}, testAudit()));
    expect(strFromU8(await getPublisher("package").read(copy.site.id, copy.version.id, ".git/config"))).toBe("survey settings");
    const restored = committed(await rollbackTo(slug, versionId, testAudit()));
    expect((await servePreviewFile(slug, theme.split("/"), { versionId: restored.version.id })).status).toBe(200);
  });
});

describe("Media on a package page", () => {
  it.each(["film.mov", "sound.m4a"])("serves an inclusive byte range of %s", async file => {
    const { slug } = await publish({ [file]: "abcdefghij" });
    const part = await servePreviewFile(slug, [file], { range: "bytes=2-5" });
    expect(part.status).toBe(206);
    expect(part.headers["content-range"]).toBe("bytes 2-5/10");
  });

  it("opens a picture, a video and a sound in a page of the package, and serves their ranges", async () => {
    const bytes = "0123456789";
    const { slug } = await publish({ "clip.mov": bytes, "voice.m4a": bytes, "chart.png": bytes }, { folder: {} });
    for (const file of ["clip.mov", "voice.m4a"]) {
      const part = await servePreviewFile(slug, [file], { range: "bytes=2-5" });
      expect(part.status).toBe(206);
      expect(part.headers["content-range"]).toBe("bytes 2-5/10");
    }
    for (const [file, tag, ask] of [["chart.png", "img", {}], ["chart.png", "img", { image: true }], ["clip.mov", "video", {}], ["voice.m4a", "audio", {}]] as const) {
      const page = await servePreviewFile(slug, [file], { navigation: true, ...ask });
      expect(page.status).toBe(200);
      expect(page.headers["content-type"]).toContain("text/html");
      expect(page.headers["content-security-policy"]).toBe("sandbox allow-forms allow-modals allow-popups allow-scripts");
      expect(String(page.body)).toContain(`<${tag} src="${file}"`);
    }
  });

  it("opens a package of one picture, video or sound on it, and keeps its list", async () => {
    for (const [file, tag] of [["my chart.png", "img"], ["clip.mov", "video"], ["voice.m4a", "audio"]]) {
      const { slug } = await publish({ [file]: "0123456789" }, { folder: {} }), link = encodeURIComponent(file);
      for (const ask of [{}, { navigation: true }, { thumbnail: true }]) {
        const page = await servePreviewFile(slug, [], ask);
        expect(page.status).toBe(200);
        expect(String(page.body)).toContain(`<${tag} src="${link}"`);
        if ("thumbnail" in ask) expect(String(page.body)).not.toContain("<script");
      }
      expect(String((await servePreviewFile(slug, [], { listing: true })).body)).toContain(`href="${link}"`);
      expect(String((await servePreviewFile(slug, [file])).body)).not.toContain("<html");
    }
    for (const files of [{ "a.png": "1", "b.png": "2" }, { "data.bin": "1" }] as Record<string, string>[]) {
      expect(String((await servePreviewFile((await publish(files, { folder: {} })).slug, [])).body)).toContain('id="file-tree"');
    }
  });

  it("writes the name of a file into its page as text", async () => {
    const name = '"><script>x.png', { slug } = await publish({ [name]: "1" }, { folder: {} });
    expect(String((await servePreviewFile(slug, [])).body)).not.toContain(name);
  });

  it("opens a PDF in the viewer and text as it is written, without offering the single file", async () => {
    const written = "\n# Tides\n<script>alert(1)</script> & more";
    const { slug } = await publish({ "index.html": "x", "docs/notes.pdf": "%PDF", "docs/Read me.md": written, "data.json": "{}" }, { folder: {} });
    const pdf = await servePreviewFile(slug, ["docs", "notes.pdf"], { navigation: true });
    expect(pdf.status).toBe(200);
    expect(String(pdf.body)).toContain('id="stage"');
    expect(String(pdf.body)).not.toMatch(/Download|\?dl=|download=/);
    const bytes = await servePreviewFile(slug, ["docs", "notes.pdf"]);
    expect([bytes.status, bytes.headers["content-type"]]).toEqual([200, "application/pdf"]);
    expect((await servePreviewFile(slug, ["docs", "notes.pdf"], { download: true })).status).toBe(403);

    const text = await servePreviewFile(slug, ["docs", "Read me.md"], { navigation: true });
    expect([text.status, text.headers["content-type"], text.headers["content-security-policy"]])
      .toEqual([200, "text/html; charset=utf-8", "sandbox allow-forms allow-modals allow-popups allow-scripts"]);
    expect(String(text.body)).toContain("<pre>\n\n# Tides\n&lt;script&gt;alert(1)&lt;/script&gt; &amp; more</pre>");
    expect((await servePreviewFile(slug, ["docs", "Read me.md"])).status).toBe(415);
    expect(String((await servePreviewFile(slug, ["data.json"], { navigation: true })).body)).toContain("<pre>\n{}</pre>");
    expect((await servePreviewFile(slug, ["data.json"])).headers["content-type"]).toContain("application/json");
  });

  it("takes comments on a PDF page and on a text file of a package", async () => {
    const { siteId, versionId } = await publish({ "docs/notes.pdf": new TextDecoder().decode(buildCommentPdf(2)), "docs/plan.md": "# Tides" }, { folder: {} });
    const comment = async (anchor: Parameters<typeof prepareCommentEvidence>[2]) => prepareCommentEvidence((await getSite(siteId))!, (await getVersion(versionId))!, anchor);
    expect(await comment({ kind: "pdf", schemaVersion: 1, filePath: "docs/notes.pdf", page: 2, region: { kind: "rect", rect: { x: 0, y: 0, width: 1, height: 1 } } }))
      .toMatchObject({ excerpt: "Page 2 of 2", rendition: { filePath: "docs/notes.pdf" } });
    expect(await comment({ kind: "document", schemaVersion: 1, filePath: "docs/plan.md" })).toMatchObject({ excerpt: null });
  });

  it("refuses page navigation straight to a file that no page shows", async () => {
    const { slug } = await publish({ "index.html": "x", "notes.docx": "%PDF", ".env": "1,2", ".aws/keys.json": "1,2", "server.key": "1,2", "a<i>.csv": "1,2\0" }, { folder: {} });
    for (const [file, shown] of [["notes.docx", "notes.docx"], [".env", ".env"], [".aws/keys.json", "keys.json"], ["server.key", "server.key"], ["a<i>.csv", "a&lt;i&gt;.csv"]]) {
      const page = await servePreviewFile(slug, file.split("/"), { navigation: true }), text = String(page.body);
      expect([page.status, page.headers["content-type"], page.headers["content-security-policy"]])
        .toEqual([415, "text/html; charset=utf-8", "sandbox allow-forms allow-modals allow-popups allow-scripts"]);
      expect(text).toContain(`${shown} does not open here. It is in the download of the whole artifact.`);
      expect(text).toContain(`<a href="/api/preview/${slug}/">Open the start page</a>`);
      expect(text).not.toMatch(/%PDF|1,2/);
    }
    expect((await servePreviewFile(slug, ["notes.docx"])).headers["content-type"]).toContain("application/json");
  });
});

function fetchSource(slug: string, query = "", headers: HeadersInit = {}) {
  return download(new Request(`${origin}/api/v1/artifacts/${slug}/download${query}`, { headers }), context(slug));
}

async function expectOriginal(response: Response) {
  expect(response.status).toBe(200);
  expect(new Uint8Array(await response.arrayBuffer())).toEqual(original);
}

describe("Downloading a retained archive", () => {
  it("preserves the original through local and signed downloads, fork and rollback", async () => {
    const { slug, siteId, editToken, versionId, packageMeta } = await publish({}, { format: "rar" });
    const query = "?version=" + versionId;
    await expectOriginal(await fetchSource(slug, query));
    const editor = { "x-edit-token": editToken! };
    const response = await fetchSource(slug, query, editor);
    expect(response.headers.get("content-disposition")).toContain(encodeURIComponent("潮汐.rar"));
    expect(response.headers.get("content-type")).toBe("application/vnd.rar");
    await expectOriginal(response);
    await expectOriginal(await fetchSource(slug, query + "&delivery=direct", editor));

    const url = "https://files.example.test/survey.rar?signature=test";
    const store = getDownloads();
    store.downloadUrl = vi.fn().mockResolvedValue(url);
    try {
      const signed = await fetchSource(slug, query + "&delivery=direct");
      expect(await signed.json()).toEqual({ url, expiresIn: 300 });
      expect(signed.headers.get("cache-control")).toBe("private, no-store");
      expect(store.downloadUrl).toHaveBeenCalledWith(siteId, versionId, PACKAGE_ORIGINAL, "潮汐.rar", "application/vnd.rar");
      await expectOriginal(await fetchSource(slug, query, editor));
      expect(store.downloadUrl).toHaveBeenCalledOnce();
    } finally {
      delete store.downloadUrl;
    }

    async function checkCopy({ site, version }: Awaited<ReturnType<typeof createSite>>) {
      expect(version.fileCount).toBe(0);
      expect(version.packageMeta).toEqual(packageMeta);
      expect(new Uint8Array(await getPublisher().read(site.id, version.id, PACKAGE_ORIGINAL))).toEqual(original);
    }
    await checkCopy(committed(await forkSite(slug, {}, testAudit())));
    await checkCopy(committed(await rollbackTo(slug, versionId, testAudit())));
  });
});

async function member() {
  const subject = createId("cartographer");
  const { id } = await upsertUser({
    authProvider: "survey", providerSubject: subject, email: subject + "@example.test", emailVerified: true,
  });
  const { cookie } = await mintSession(new Request(origin), id);
  return { id, cookie: cookie.split(";")[0] };
}

describe("Downloading one file of a package", () => {
  /** Where a system breaks a line at U+0085, the question would show only the first name. */
  const broken = "report.pdf" + "\u0085".repeat(40) + ".exe";
  const files = { "index.html": "x", "data/Tide table é.csv": "1,2", "empty.txt": "", ".env": "SECRET", ".git/config": "x", "bad\u202efdp.exe": "x", [broken]: "x" };
  const one = (slug: string, file: string, query = "", headers: HeadersInit = {}) => fetchSource(slug, `?file=${encodeURIComponent(file)}${query}`, headers);

  it("sends a listed file under its own name, and refuses every other path", async () => {
    const { slug, siteId, versionId } = await publish(files, { folder: {}, store: getPublisher("package") });
    const response = await one(slug, "data/Tide table é.csv");
    expect([response.status, response.headers.get("content-type"), response.headers.get("content-disposition"), response.headers.get("x-artifact-version")])
      .toEqual([200, "application/octet-stream", "attachment; filename*=UTF-8''Tide%20table%20%C3%A9.csv", versionId]);
    expect(await response.text()).toBe("1,2");
    expect(await (await one(slug, "empty.txt", "&delivery=direct")).text()).toBe("");
    await getPublisher("package").writeFileToVersion(siteId, versionId, "late.txt", u8("unpublished"));
    for (const path of ["", "late.txt", ".env", ".git/config", "bad\u202efdp.exe", broken, "data", "data/", "/index.html", "./index.html", "data/../index.html", "../index.html", PACKAGE_ENTRY, PACKAGE_ORIGINAL]) {
      const refused = await one(slug, path);
      expect([path, refused.status, await refused.json()]).toEqual([path, 404, { error: "file not found" }]);
    }
    // They still come with the whole download.
    expect(Object.keys(unzipSync(new Uint8Array(await (await fetchSource(slug, "")).arrayBuffer())))).toEqual(expect.arrayContaining(["bad\u202efdp.exe", broken]));
    const website = await createSite({ mode: "folder", files: folderFiles({ "index.html": "x" }) });
    expect((await one(website.site.slug, "index.html")).status).toBe(404);
  });

  it("offers no name with a control character, wherever a page asks for the file", () => {
    for (let code = 0; code < 0xa1; code++) {
      const path = `data/a${String.fromCharCode(code)}b.csv`, refused = code < 0x20 || code >= 0x7f && code < 0xa0 || path.includes("\\");
      expect([code, savedFile(path)]).toEqual([code, refused ? null : path]);
    }
  });

  it("lets storage sign the address of the one file", async () => {
    const { slug, siteId, versionId } = await publish(files, { folder: {}, store: getPublisher("package") }), store = getDownloads(), url = "https://files.example.test/x?signature=test";
    store.downloadUrl = vi.fn().mockResolvedValue(url);
    try {
      expect(await (await one(slug, "data/Tide table é.csv", "&delivery=direct")).json()).toEqual({ url, expiresIn: 300 });
      expect(store.downloadUrl).toHaveBeenCalledExactlyOnceWith(siteId, versionId, "data/Tide table é.csv", "Tide table é.csv", "application/octet-stream");
      expect((await one(slug, ".env", "&delivery=direct")).status).toBe(404);
      expect(store.downloadUrl).toHaveBeenCalledOnce();
    } finally { delete store.downloadUrl; }
  });

  it("asks for the same access as the whole download", async () => {
    const owner = await member(), stranger = await member();
    const { site } = await createSite({ mode: "folder", files: folderFiles({ "index.html": "Survey" }) }, { ownerId: owner.id });
    await updateSiteVisibility(site.id, "private");
    const target = { siteId: site.id, targetSlug: site.slug, ownerKey: "u:" + owner.id };
    const first = await publish({ "a.txt": "first" }, { folder: {}, target }), second = await publish({ "a.txt": "second" }, { folder: {}, target });
    const headers = { cookie: owner.cookie };
    expect(await (await one(site.slug, "a.txt", "&version=" + first.versionId, headers)).text()).toBe("first");
    expect(await (await one(site.slug, "a.txt", "&version=" + second.versionId, headers)).text()).toBe("second");
    for (const other of [undefined, { cookie: stranger.cookie }]) for (const query of ["", "&version=" + first.versionId, "&delivery=direct"]) {
      expect((await one(site.slug, "a.txt", query, other)).status).toBe(404);
      expect((await fetchSource(site.slug, query.replace("&", "?"), other)).status).toBe(404);
    }
    await putUserSiteRole(rbacQuery, site.id, stranger.id, "viewer", owner.id);
    expect(await (await one(site.slug, "a.txt", "", { cookie: stranger.cookie })).text()).toBe("second");
  });
});

describe("Replacing a website with an archive", () => {
  async function replace(visibility: "private" | "unlisted" | "public" | "default" = "private") {
    const owner = await member();
    const { site, version } = await createSite({ mode: "folder", files: folderFiles({ "index.html": "Survey" }) }, { ownerId: owner.id });
    if (visibility !== "default") await updateSiteVisibility(site.id, visibility);
    const next = await publish({}, { format: "7z", target: { siteId: site.id, targetSlug: site.slug, ownerKey: "u:" + owner.id } });
    return { owner, site, previous: version.id, current: next.versionId };
  }

  it.each(["default", "private", "unlisted", "public"] as const)("keeps owner and collaborator downloads across versions with %s visibility", async visibility => {
    const { owner, site, previous, current } = await replace(visibility);
    const headers = { cookie: owner.cookie };
    await expectOriginal(await fetchSource(site.slug, "", headers));
    const url = `${origin}/api/v1/artifacts/${site.slug}/comments/options`;
    const response = await discussion.GET(new Request(url, { headers }), context(site.slug));
    expect(response.status).toBe(200);
    expect((await response.json()).versions).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: previous, packagePaths: false }),
      expect.objectContaining({ id: current, packagePaths: true }),
    ]));
    const reader = await member();
    for (const role of ["viewer", "commenter", "editor", "admin"]) {
      await putUserSiteRole(rbacQuery, site.id, reader.id, role, owner.id);
      await expectOriginal(await fetchSource(site.slug, "", { cookie: reader.cookie }));
    }
  });

  it.each(["viewer", "commenter", "editor", "admin"])("allows the %s role to retrieve the original", async role => {
    const { site, owner } = await replace();
    const reader = await member();
    await putUserSiteRole(rbacQuery, site.id, reader.id, role, owner.id);
    await expectOriginal(await fetchSource(site.slug, "", { cookie: reader.cookie }));
  });

  it("withholds the archive from an unrelated signed-in reader", async () => {
    const { site } = await replace();
    expect((await fetchSource(site.slug, "", { cookie: (await member()).cookie })).status).toBe(404);
  });
});

async function begin(body: object) {
  const response = await start(new Request(origin + "/api/v1/uploads", {
    method: "POST", headers: { origin, "content-type": "application/json" }, body: JSON.stringify(body),
  }));
  expect(response.status).toBe(201);
  const { versionId } = await response.json();
  return { versionId, cookie: response.headers.get("set-cookie")!.split(";")[0] };
}

describe("Receiving an archive over HTTP", () => {
  afterEach(() => vi.unstubAllEnvs());

  async function uploader(limit = "5") {
    const { cookie, versionId } = await begin({ package: { source: "archive", name: "survey.zip" } });
    vi.stubEnv("RESLOPE_ARCHIVE_MAX_BYTES", limit);
    return (body: string, path = "original") => sendFile(new Request(
      `${origin}/api/v1/uploads/${versionId}/files/${path}`, { method: "PUT", headers: { origin, cookie }, body },
    ), { params: Promise.resolve({ versionId, relpath: [path] }) });
  }

  it("keeps the first accepted bytes after an oversized attempt and repeated writes", async () => {
    const put = await uploader("8");
    const attempts = [
      ["oversized first write", "123456789", 400],
      ["at the limit", "12345678", 200],
      ["identical retry", "12345678", 200],
      ["oversized replacement", "different", 400],
      ["same length, new bytes", "87654321", 400],
    ] as const;
    for (const [step, body, status] of attempts) {
      expect(await put(body), step).toHaveProperty("status", status);
    }
  });

  it("accepts identical retries at the byte limit", async () => {
    const put = await uploader();
    for (const response of [await put("coast"), await put("coast")]) {
      expect(response.status).toBe(200);
      expect(await response.json()).toMatchObject({ relpath: PACKAGE_ORIGINAL, bytes: 5 });
    }
  });

  it("rejects another upload path", async () => {
    const put = await uploader();
    expect((await put("bay", "bay.txt")).status).toBe(400);
  });

  it("counts actual bytes even when no length was declared and permits a smaller retry", async () => {
    const put = await uploader();
    expect((await put("island")).status).toBe(400);
    expect((await put("coast")).status).toBe(200);
  });

  it.each([["larger than the limit", "shores"], ["shorter", "bay"], ["different at equal length", "delta"]])(
    "refuses a second archive that is %s", async (_, body) => {
      const put = await uploader();
      expect((await put("coast")).status).toBe(200);
      expect((await put(body)).status).toBe(400);
      expect((await put("coast")).status).toBe(200);
    },
  );
});

describe("Processing a single upload", () => {
  const pending = () => createUploadSession({ ownerKey: "a:fleet", packageOptions: { source: "folder" } });

  it("releases the upload after both contention and worker failure", async () => {
    const upload = await pending();
    const second = vi.fn();
    await claimUpload(upload, () => expect(claimUpload(upload, second)).rejects.toThrow(/in progress/));
    expect(second).not.toHaveBeenCalled();
    await expect(claimUpload(upload, async () => { throw new Error("interrupted"); })).rejects.toThrow("interrupted");
    await expect(claimUpload(upload, async () => "ready")).resolves.toBe("ready");
  });
});

describe("Uploads without a package", () => {
  it("retains a full 200-character title", async () => {
    const title = "West".repeat(50);
    expect((await getUploadSessionRow((await begin({ title })).versionId))?.title).toBe(title);
  });

  it.each(["build", "dist"])("unwraps %s and falls back to its entry for client routes", async directory => {
    const { site, version } = await createSite({ mode: "folder", files: folderFiles({ [directory + "/index.html"]: "Compass" }) });
    expect(version.entry).toBe("index.html");
    expect(version.packageMeta).toBeUndefined();
    expect((await servePreviewFile(site.slug, ["bearings"])).status).toBe(200);
  });

  it("builds the website ZIP before delivering a signed export link", async () => {
    const { site } = await createSite({ mode: "folder", files: folderFiles({ "index.html": "<p>Low water</p>" }) });
    const url = "https://files.example.test/shore.zip?signature=test";
    const store = getDownloads();
    store.exportDownloadUrl = vi.fn(async (_site, _version, _name, build) => {
      expect(strFromU8(unzipSync(await build())["index.html"])).toContain("Low water");
      return url;
    });
    try {
      const response = await fetchSource(site.slug, "?delivery=direct");
      expect(response.status).toBe(200);
      expect(await response.json()).toMatchObject({ url });
      expect(store.exportDownloadUrl).toHaveBeenCalledOnce();
    } finally {
      delete store.exportDownloadUrl;
    }
  });
});
