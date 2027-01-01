import { afterEach, describe, expect, it, vi } from "vitest";
import { drainAfterResponseWork } from "@/lib/deferred-work";
import { documentFormatOf, documentTitleOf, looksLikeOpcPackage } from "@/lib/documents/formats";
import { buildDocumentFiles, buildDocumentWrapperFiles, hasViewer, refreshDocumentWrapper } from "@/lib/documents/pages";
import { servePreviewFile } from "@/lib/preview";
import { createSite, editSite, listVersions, replaceDocument } from "@/lib/sites";
import { getPublisher } from "@/lib/storage";
import type { DocumentFormat, UploadFile } from "@/lib/types";
import { normalizeUpload } from "@/lib/upload";
import { isolatePostgres } from "./fixtures/isolated-postgres";
import { makeZip, readVersionFile, testAudit, u8 } from "./helpers";

isolatePostgres();
afterEach(async () => {
  await drainAfterResponseWork();
  vi.unstubAllEnvs();
});

const pdf = u8("%PDF-1.7\nMap sheet");
const office = u8("PK\x03\x04 stations");
const compound = Uint8Array.of(208, 207, 17, 224, 161, 177, 26, 225, 1, 0, 3);
const rtf = u8("{\\rtf1\\ansi 车票}");
const file = (filename: string, bytes: Uint8Array = pdf) => ({ mode: "file" as const, filename, bytes });
const metadata = (format: DocumentFormat, originalName: string, originalRelpath = "original/" + originalName) =>
  ({ format, originalName, originalRelpath });
const markup = ([entry]: UploadFile[]) => new TextDecoder().decode(entry.bytes);
const paths = (files: UploadFile[]) => files.map(item => item.relpath);
const renderer = "<iframe";
const entry = "index.html";

function viewer(html: string) {
  expect(html).toContain(renderer);
  expect(html).not.toContain('id="play"');
  expect(html).toContain("?__artifact_inline=1");
  expect(html).toContain("Download original");
  const record = html.match(/<script type="application\/json" id="doc-config">([^<]+)<\/script>/)?.[1];
  expect(record).toBeDefined();
  return JSON.parse(record!);
}

function card(html: string) {
  expect(html).toContain("Download file");
  expect(html).not.toContain("<iframe");
  expect(html).not.toContain('id="play"');
}

describe("Choosing the document upload path", () => {
  it.each([
    ["线路.PDF", "pdf"], ["pitch.pptx", "pptx"], ["talk.PPT", "ppt"], ["agenda.docx", "docx"], ["pages.doc", "doc"],
    ["home.html", null], ["slides.zip", null], ["README", null],
  ])("identifies %s", (name, format) => {
    expect(documentFormatOf(name!)).toBe(format);
  });

  it.each([["v3.2 交通.docx", "v3.2 交通"], ["README", "README"], ["notes/run.2.ppt", "run.2"]])(
    "derives a title for %s", (name, expected) => expect(documentTitleOf(name)).toBe(expected),
  );

  it("retains an explicit presentation title", () => {
    expect(normalizeUpload({ ...file("stops.pptx", office), title: "换乘指南" }).title).toBe("换乘指南");
  });

  it("prepares an encoded viewer link to the unchanged Chinese PDF", () => {
    const name = "交通地图.pdf", original = "original/" + encodeURIComponent(name);
    const upload = normalizeUpload(file(name));
    expect(upload).toMatchObject({ entry, kind: "document", title: "交通地图" });
    expect(upload.document).toEqual(metadata("pdf", name));
    expect(paths(upload.files)).toEqual([entry, "original/" + name]);
    expect(upload.files[1].bytes).toEqual(pdf);
    expect(viewer(markup(upload.files))).toEqual({ name, file: original, original });
  });

  it("offers an unconverted PowerPoint for download", () => {
    const upload = normalizeUpload(file("route.pptx", office));
    expect(upload).toMatchObject({ kind: "document", document: { format: "pptx" } });
    card(markup(upload.files));
    expect(markup(upload.files)).toContain("PowerPoint");
  });

  it.each([
    ["旧车票.doc", compound], ["旧路线.ppt", compound], ["笔记.doc", rtf], ["笔记.ppt", rtf],
    ["重命名.doc", office], ["重命名.ppt", office],
  ] as const)("accepts legacy content under %s", (name, bytes) => {
    const upload = normalizeUpload(file(name, bytes));
    expect(upload.kind).toBe("document");
    expect(upload.files[1]).toEqual({ relpath: "original/" + name, bytes });
  });

  it.each(["pdf", "pptx", "docx", "ppt", "doc"])("rejects unrelated bytes named .%s", suffix => {
    expect(() => normalizeUpload(file("station." + suffix, u8("plain notes")))).toThrow(`This file is not a valid .${suffix} document. It is damaged, perhaps since it was sent, or its name has the wrong ending`);
  });

  it.each([
    ["slides.pdf", office, /is not a valid/],
    ["print.docx", pdf, /is not a valid/],
    ["rich.docx", rtf, /is not a valid/],
    ["blank.pdf", new Uint8Array(), /empty file/],
  ] as const)("refuses %s with a specific reason", (name, bytes, message) => {
    expect(() => normalizeUpload(file(name, bytes))).toThrow(message);
  });

  it("reports the upload per-file limit for an oversized PDF", () => {
    vi.stubEnv("RESLOPE_MAX_FILE_BYTES", "1024");
    const bytes = new Uint8Array(2048);
    bytes.set(pdf);
    expect(() => normalizeUpload(file("poster.pdf", bytes))).toThrow(/exceeds the per-file limit/);
  });

  it("recognizes Office parts and explains how to submit a misdirected ZIP", () => {
    const parts = {
      "[Content_Types].xml": "<Types/>", "_rels/.rels": "<Relationships/>", "ppt/presentation.xml": "<p:presentation/>",
    };
    expect(looksLikeOpcPackage(["[Content_Types].xml", "ppt/x.xml"])).toBe(true);
    expect(looksLikeOpcPackage(["index.html", "app.js"])).toBe(false);
    expect(() => normalizeUpload({ mode: "zip", bytes: makeZip(parts) })).toThrow(/Office document/);
  });

  it("escapes markup in filenames in both the page and the JSON record", () => {
    const name = '">交通<img src=x onerror=alert(1)>.pdf';
    const page = markup(normalizeUpload(file(name)).files);
    expect(page).not.toContain("<img src=x");
    expect(page).toContain("&lt;img");
    expect(viewer(page).name).toBe(name);
  });
});

describe("Generated files for streamed and in-memory uploads", () => {
  const slides = metadata("pptx", "stops.pptx");
  const standalone = metadata("pdf", "line.pdf", "line.pdf");

  it("leaves a streamed PDF in place and includes it last for a buffered upload", () => {
    const generated = buildDocumentWrapperFiles(standalone, 4096, null);
    expect(paths(generated)).toEqual([entry]);
    expect(viewer(markup(generated))).toMatchObject({ file: "line.pdf", original: "line.pdf" });
    const bytes = Uint8Array.of(2, 7, 8, 9);
    expect(buildDocumentFiles(standalone, bytes, null)).toEqual([...generated, { relpath: "line.pdf", bytes }]);
    const named = buildDocumentFiles(metadata("pdf", "车站.pdf"), pdf, null);
    expect(viewer(markup(named)).name).toBe("车站.pdf");
    expect(hasViewer(paths(buildDocumentFiles(metadata("pdf", "MAP.PDF"), pdf, null)))).toBe(true);
  });

  it("displays the preview and downloads the original presentation", () => {
    const preview = Uint8Array.of(1, 2, 3);
    const generated = buildDocumentWrapperFiles(slides, 4096, preview);
    expect(paths(generated)).toEqual([entry, "preview.pdf"]);
    expect(generated[1].bytes).toEqual(preview);
    const full = buildDocumentFiles(slides, office, pdf);
    expect(paths(full)).toEqual([entry, "preview.pdf", slides.originalRelpath]);
    expect(hasViewer(paths(full))).toBe(true);
    expect(viewer(markup(full))).toEqual({ name: slides.originalName, original: slides.originalRelpath, file: "preview.pdf" });
  });

  it("puts the reason on the card when no preview exists", () => {
    const generated = buildDocumentWrapperFiles(slides, 4096, null, "转换失败");
    expect(paths(generated)).toEqual([entry]);
    card(markup(generated));
    expect(markup(generated)).toContain("转换失败");
    const full = buildDocumentFiles(slides, office, null, "Conversion timed out");
    card(markup(full));
    expect(hasViewer(paths(full))).toBe(false);
    expect(markup(full)).toContain("Conversion timed out");
  });
});

const archivedName = "交通培训.pptx";
const archivedConfig = { name: archivedName, original: "original/" + encodeURIComponent(archivedName), file: "preview.pdf" };
const record = (data: string) => `<script type="application/json" id="doc-config">${data}</script>`;
const archived = (file = "preview.pdf") =>
  `<!doctype html><html><body><div id="stage"></div>${record(JSON.stringify({ ...archivedConfig, file }))}<script type="module">/* archived */</script></body></html>`;

describe("Stored viewer upgrades", () => {
  it("embeds the PDF while preserving the archived record", () => {
    const upgraded = refreshDocumentWrapper(archived());
    expect(viewer(upgraded!)).toEqual(archivedConfig);
    expect(upgraded).toContain(archivedName);
  });

  it("round-trips a newly generated viewer exactly", () => {
    const source = markup(buildDocumentFiles(metadata("pptx", archivedName), office, pdf));
    expect(refreshDocumentWrapper(source)).toBe(source);
    expect(source).toContain(archivedConfig.original);
  });

  it.each([
    ["no record", "<html><body>Download card</body></html>"],
    ["invalid JSON", record("{invalid")],
    ["invalid fields", record('{"file":1}')],
  ])("declines to rebuild a page with %s", (_, source) => expect(refreshDocumentWrapper(source)).toBeNull());

  it("gives an older download page the colors of today and keeps its words", () => {
    const [{ bytes }] = buildDocumentWrapperFiles({ format: "docx", originalName: "Plan.docx", originalRelpath: "original/Plan.docx" } as never, 2048, null, "No preview.");
    const today = new TextDecoder().decode(bytes), older = today.replace(/<style>[\s\S]*?<\/style>/, "<style>\nbody { background: navy; }\n</style>");
    expect(refreshDocumentWrapper(older)).toBe(today);
  });

  it("upgrades an archived entry at read time and injects its base", async () => {
    const name = "渡轮.pdf";
    const { site, version } = await createSite(file(name));
    const page = archived("original/" + encodeURIComponent(name));
    await getPublisher().writeFileToVersion(site.id, version.id, entry, u8(page));
    const response = await servePreviewFile(site.slug, undefined);
    expect(response.status).toBe(200);
    expect(response.body.toString()).toContain('src="original/' + encodeURIComponent(name) + '?__artifact_inline=1"');
    expect(response.body.toString()).toContain("<base href=");
    expect(await readVersionFile(site.id, version.id, entry)).toBe(page);
  });
});

describe("Reading a published document", () => {
  it("keeps the viewer and source on disk and serves the entry as HTML", async () => {
    const { site, version } = await createSite(file("环线.pdf"));
    expect(site).toMatchObject({ kind: "document", title: "环线" });
    expect(version).toMatchObject({ entry, fileCount: 2 });
    expect(await readVersionFile(site.id, version.id, entry)).toContain(renderer);
    expect(await readVersionFile(site.id, version.id, "original/环线.pdf")).toBe(new TextDecoder().decode(pdf));
    const page = await servePreviewFile(site.slug, undefined);
    expect(page.status).toBe(200);
    expect(page.headers["content-type"]).toContain("text/html");
    expect(page.body.toString()).toContain("doc-config");
    const inline = await servePreviewFile(site.slug, ["original", "环线.pdf"], { navigation: true, inlinePdf: true });
    expect(inline.headers["content-type"]).toBe("application/pdf");
    expect(inline.headers["content-disposition"]).toBeUndefined();
    expect(new Uint8Array(inline.body as Uint8Array)).toEqual(pdf);
  });

  it.each([
    ["环线.pdf", pdf, "application/pdf"],
    ["tour.pptx", office, "application/vnd.openxmlformats-officedocument.presentationml.presentation"],
  ] as const)("downloads %s on request with its original MIME type", async (name, bytes, mime) => {
    const { site } = await createSite(file(name, bytes));
    const response = await servePreviewFile(site.slug, ["original", name]);
    expect(response.status).toBe(200);
    expect(response.headers["content-type"]).toBe(mime);
    expect(response.headers["content-disposition"]).toContain("attachment");
    expect(response.headers["content-disposition"]).toContain(`filename*=UTF-8''${encodeURIComponent(name)}`);
  });

  it("does not force downloads from an ordinary site's original directory", async () => {
    const { site } = await createSite({ mode: "folder", files: [
      { relpath: entry, bytes: u8("<html><head><title>Rail</title></head><body>Map</body></html>") },
      { relpath: "original/line.pdf", bytes: pdf },
    ] });
    const response = await servePreviewFile(site.slug, ["original", "line.pdf"]);
    expect(response.status).toBe(200);
    expect(response.headers["content-type"]).toBe("application/pdf");
    expect(response.headers["content-disposition"]).toBeUndefined();
  });
});

describe("Whole-file revisions", () => {
  it("keeps the slug, title and history while switching both served files", async () => {
    const initial = await createSite(file("首版.pdf", u8("%PDF-1.7 draft")));
    const { slug } = initial.site;
    const next = await replaceDocument(slug, file("再版.pdf", u8("%PDF-1.7 final")), testAudit());
    expect(next?.site).toMatchObject({ slug, title: "首版" });
    expect(await listVersions(slug)).toMatchObject([
      { id: next!.version.id, current: true }, { id: initial.version.id, current: false },
    ]);
    const page = await servePreviewFile(slug, undefined);
    expect(page.body.toString()).toContain(encodeURIComponent("再版.pdf"));
    const current = await servePreviewFile(slug, ["original", "再版.pdf"]);
    expect(current.status).toBe(200);
    expect(current.body.toString()).toBe("%PDF-1.7 final");
  });

  it("turns an Office card into a PDF viewer on replacement", async () => {
    const { site } = await createSite(file("train.pptx", office));
    card((await servePreviewFile(site.slug, undefined)).body.toString());
    expect(await replaceDocument(site.slug, file("train 终稿.pdf"), testAudit())).not.toBeNull();
    const page = (await servePreviewFile(site.slug, undefined)).body.toString();
    expect(page).toContain(renderer);
    expect(page).toContain(encodeURIComponent("train 终稿.pdf"));
  });

  it("requires a new upload for an online edit", async () => {
    const { site } = await createSite(file("rules.docx", office));
    await expect(editSite(site.slug, { content: "Revision" }, testAudit())).rejects.toThrow(/re-upload the whole file/);
  });

  const html = "<html><head><title>Schedules</title></head><body>North</body></html>";
  it("refuses to replace an HTML site with a PDF", async () => {
    const { site } = await createSite({ mode: "paste", html });
    await expect(replaceDocument(site.slug, file("east.pdf"), testAudit())).rejects.toThrow(/Only document sites/);
  });

  it("refuses a page without a body as a file and then as pasted text", async () => {
    const { site } = await createSite(file("trains.docx", office));
    const bare = "<html><head><title>Departures</title></head></html>";
    for (const input of [file("board.html", u8(bare)), { mode: "paste" as const, html: bare }]) {
      await expect(replaceDocument(site.slug, input, testAudit())).rejects.toThrow(/must still be a single/);
    }
  });

  it("reports an absent slug without creating a site", async () => {
    expect(await replaceDocument("closed-branch-line", file("transfer.pdf"), testAudit())).toBeNull();
  });
});
