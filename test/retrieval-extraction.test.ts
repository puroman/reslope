import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { strToU8, zipSync } from "fflate";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { retrievalLimits } from "@/lib/config";
import { closeDbForTests, rbacQuery } from "@/lib/db";
import { CONTENT_EXTRACTOR_VERSION, pruneContentTexts } from "@/lib/db-content-index";
import { flushAfterResponseForTests } from "@/lib/deferred-work";
import {
  decodeTokenText, extractFile, extractionGate, extractorFor, htmlContentText, htmlToText,
  isExtractablePath, isSkippedExtractionPath, MAX_DOCUMENT_BYTES, replaceLongBase64Runs,
} from "@/lib/retrieval/extract";
import { tokenize } from "@/lib/retrieval/tokens";
import { createSite } from "@/lib/sites";
import { __resetStorageForTests } from "@/lib/storage";
import { folderFiles, minimalPdf, u8 } from "./helpers";

const live = Boolean(process.env.RESLOPE_DATABASE_URL);
let dir: string;
let siteIds: string[];

beforeEach(() => {
  if (live) vi.stubEnv("RESLOPE_DB_DRIVER", "postgres");
  dir = mkdtempSync(join(tmpdir(), "retrieval-extraction-"));
  vi.stubEnv("RESLOPE_DATA_DIR", dir);
  siteIds = [];
});
afterEach(async () => {
  await flushAfterResponseForTests();
  for (const id of siteIds) await rbacQuery("DELETE FROM sites WHERE id=$1", [id]);
  if (siteIds.length) await pruneContentTexts(500);
  await closeDbForTests();
  // It keeps the directory of whoever used it first. The next test would write into this one and so bring it back.
  __resetStorageForTests();
  rmSync(dir, { recursive: true, force: true });
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

async function createFolder(files: ReturnType<typeof folderFiles>, extra: { relpath: string; bytes: Uint8Array }[] = []) {
  const created = await createSite({ mode: "folder", files: [...files, ...extra] });
  siteIds.push(created.site.id);
  await flushAfterResponseForTests();
  expect(existsSync(join(dir, "sites", created.site.id)), "it lies in this test's own directory").toBe(true);
  return created;
}

type IndexRow = { kind: string; path: string; hash: string; gate: string; body: string };

function snapshot(siteId: string): Promise<IndexRow[]> {
  const columns = live ? "t.tokens AS pg_tokens," : "";
  return rbacQuery(`SELECT f.kind, f.path, f.hash, f.gate, ${columns} t.body
    FROM site_files f JOIN texts t ON t.hash=f.hash WHERE f.site_id=$1 ORDER BY f.kind,f.path`, [siteId]) as Promise<IndexRow[]>;
}

async function tokenIndexed(hash: string, word: string): Promise<boolean> {
  if (live) {
    const [row] = await rbacQuery("SELECT tokens::text AS tokens FROM texts WHERE hash=$1", [hash]);
    return String(row.tokens).includes(`'${word}'`);
  }
  const rows = await rbacQuery(
    `SELECT t.hash FROM texts_fts JOIN texts t ON t.rowid=texts_fts.rowid WHERE t.hash=$1 AND texts_fts MATCH $2`,
    [hash, word]);
  return rows.length > 0;
}

const byPath = (rows: IndexRow[]) => new Map(rows.map((r) => [r.path, r]));

describe("html wider extraction", () => {
  const html = `<html><head><title>Tale</title><style>.x{color:red}</style></head><body>`
    + `<p>prose words here</p>`
    + `<script type="application/json">{"note":"jsonmarker"}</script>`
    + `<template><p>templatemarker</p></template>`
    + `<noscript><p>noscriptmarker</p></noscript>`
    + `<svg viewBox="0 0 10 10"><title>svgtitleword</title><text x="0">svgtextword</text><desc>svgdescword</desc></svg>`
    + `<script>const x = "jsmarker";\nsecondLine();</script>`
    + `</body></html>`;

  it("htmlContentText: prose first, then script, template, noscript and SVG text in document order", () => {
    const text = htmlContentText(html);
    const order = ["prose words here", "jsonmarker", "templatemarker", "noscriptmarker", "svgtitleword", "svgtextword", "svgdescword", "jsmarker"];
    let at = -1;
    for (const needle of order) {
      const found = text.indexOf(needle);
      expect(found, needle).toBeGreaterThan(at);
      at = found;
    }
    expect(text).toContain("Tale"); // title still heads the prose
    expect(text).not.toContain("color:red"); // styles stay out
    expect(text).toContain('const x = "jsmarker";\nsecondLine();'); // JavaScript as written
  });

  it("htmlContentText: template entities are decoded, and plain text types keep their words", () => {
    expect(htmlContentText(`<body><template><p>fish &amp; chips</p></template><script type="text/plain">plainmarker</script></body>`))
      .toContain("fish & chips");
    expect(htmlContentText(`<body><script type="text/plain">plainmarker</script></body>`)).toContain("plainmarker");
  });

  it("preserves comment-shaped text inside scripts and skips HTML comments", () => {
    const text = htmlContentText([
      "<!-- <script>hiddenmarker</script> -->",
      "<script><!-- const legacy = 'legacymarker'; // --></script>",
      '<script type="application/json">{"note":"<!-- inventorymarker -->"}</script>',
      "<template><!-- hiddentemplate --><p>visiblemarker</p></template>",
    ].join("\n"));
    expect(text).toContain("<!-- const legacy = 'legacymarker'; // -->");
    expect(text).toContain('{"note":"<!-- inventorymarker -->"}');
    expect(text).toContain("visiblemarker");
    expect(text).not.toContain("hiddenmarker");
    expect(text).not.toContain("hiddentemplate");
  });

  it("keeps text after a less-than sign that starts no tag", () => {
    expect(htmlToText("<p>5 < 10</p><p>next</p>")).toBe("5 < 10\nnext");
    expect(htmlToText("<tr><td>p <0.05</td><td>yes</td></tr>")).toBe("p <0.05\nyes");
    expect(htmlContentText("<template><p>a < b</p></template>")).toBe("a < b");
  });

  it("htmlToText keeps its prose-only meaning for legacy callers", () => {
    const text = htmlToText(html);
    expect(text).toContain("prose words here");
    for (const needle of ["jsonmarker", "templatemarker", "noscriptmarker", "svgtextword", "jsmarker"]) {
      expect(text, needle).not.toContain(needle);
    }
  });

  it("a 2 MB one-line inline script extracts in linear time", async () => {
    htmlContentText("<p>warmup</p>"); // compile the regexes first
    const entries: string[] = [];
    let joined = 0;
    for (let i = 0; joined < 2_000_000; i++) {
      const entry = `"row${i}":{"label":"depot ledger entry ${i} with measured weights","value":${i}}`;
      entries.push(entry);
      joined += entry.length;
    }
    const page = `<html><head><title>Big</title></head><body><p>opening</p><script>const DATA={${entries.join(",")}};</script></body></html>`;
    const started = performance.now();
    const text = htmlContentText(page);
    expect(performance.now() - started).toBeLessThan(200);
    expect(text).toContain("depot ledger entry");
    expect((await extractFile("html", u8(page))).body).toContain("row19999");
  });
});

describe("registry, selection and gates", () => {
  it("extractorFor maps documents anywhere, html to html, the rest to plain", () => {
    expect(extractorFor("index.html")).toBe("html");
    expect(extractorFor("page.HTM")).toBe("html");
    expect(extractorFor("docs/attached.pdf")).toBe("pdf");
    expect(extractorFor("deck.docx")).toBe("docx");
    expect(extractorFor("slides.pptx")).toBe("pptx");
    for (const path of ["data.js", "rows.json", "table.csv", "feed.xml", "icon.svg", "conf.yml", "notes.md"]) {
      expect(extractorFor(path), path).toBe("plain");
    }
  });

  it("isExtractablePath takes text-like and script/data files and folder documents, and skips minified and maps", () => {
    for (const path of ["index.html", "notes.md", "a.txt", "data.js", "mod.mjs", "x.cjs", "rows.json", "t.csv", "t.tsv", "f.xml", "i.svg", "c.yml", "c.yaml", "attached.pdf", "a.docx", "a.pptx", "dir/Data.JS"]) {
      expect(isExtractablePath(path), path).toBe(true);
    }
    for (const path of ["app.min.js", "vendor.MIN.JS", "bundle.js.map", "styles.css.map", "image.png", "styles.css", "font.woff2"]) {
      expect(isExtractablePath(path), path).toBe(false);
      if (path.endsWith(".map") || path.toLowerCase().endsWith(".min.js")) expect(isSkippedExtractionPath(path), path).toBe(true);
    }
  });

  it("extractionGate: text scope for prose and an uploaded document, source for script/data and folder documents", () => {
    expect(extractionGate("index.html", false)).toBe("text");
    expect(extractionGate("notes.md", false)).toBe("text");
    expect(extractionGate("data.js", false)).toBe("source");
    expect(extractionGate("rows.json", false)).toBe("source");
    expect(extractionGate("table.csv", false)).toBe("source");
    expect(extractionGate("icon.svg", false)).toBe("source");
    expect(extractionGate("attached.pdf", false)).toBe("source");
    expect(extractionGate("attached.docx", false)).toBe("source");
    expect(extractionGate("original/finding.pdf", true)).toBe("text");
    expect(extractionGate("preview.pdf", true)).toBe("text");
  });

  it("text-like files extract as they are, without running code", async () => {
    expect((await extractFile("plain", u8('export const note = "js as written";\n'))).body)
      .toBe('export const note = "js as written";');
    expect((await extractFile("plain", u8('{"note":"json as written"}'))).body).toContain("json as written");
    expect((await extractFile("plain", u8("a,b\ncsv as written,1"))).body).toContain("csv as written");
  });
});

describe("storing rules: long media runs, token-only decoding, long tokens", () => {
  const payload = "QUJD".repeat(60); // 240 base64 characters, 180 decoded bytes

  it("replaceLongBase64Runs turns data: URIs and bare runs over 200 characters into placeholders", () => {
    expect(replaceLongBase64Runs(`const img = "data:image/png;base64,${payload}";`))
      .toBe('const img = "[base64 180 bytes]";');
    expect(replaceLongBase64Runs(`const s = "${payload}";`)).toBe('const s = "[base64 180 bytes]";');
    expect(replaceLongBase64Runs(`url(data:text/plain,${"a".repeat(210)})`)).toBe("url([base64 210 bytes])");
  });

  it("replaceLongBase64Runs leaves short runs and ordinary text alone", () => {
    const short = "QUJD".repeat(10);
    expect(replaceLongBase64Runs(`const s = "${short}"; data:image/png;base64,${short}`))
      .toBe(`const s = "${short}"; data:image/png;base64,${short}`);
    expect(replaceLongBase64Runs("ordinary prose with several words in it")).toBe("ordinary prose with several words in it");
  });

  it("decodeTokenText decodes \\uXXXX escapes and HTML entities for tokens only", () => {
    expect(tokenize(decodeTokenText("caf\\u00e9 &quot;entityword&quot; &#233;"))).toEqual(["cafe", "entityword", "e"]);
    expect(decodeTokenText("caf\\u00e9")).toBe("café");
  });

  it("the Q1 setting defaults on and can be turned off", () => {
    expect(retrievalLimits.searchSourceFiles).toBe(true);
    vi.stubEnv("RESLOPE_RETRIEVAL_SEARCH_SOURCE_FILES", "off");
    expect(retrievalLimits.searchSourceFiles).toBe(false);
    vi.stubEnv("RESLOPE_RETRIEVAL_SEARCH_SOURCE_FILES", "on");
    expect(retrievalLimits.searchSourceFiles).toBe(true);
    vi.stubEnv("RESLOPE_RETRIEVAL_SEARCH_SOURCE_FILES", "banana");
    expect(retrievalLimits.searchSourceFiles).toBe(true); // an unrecognised value keeps the approved default
  });
});

describe("index coverage (C7 rows, at the index layer)", () => {
  it("a folder: script, data and attached documents enter the index with source gate; minified and maps are skipped", async () => {
    const docx = zipSync({ "word/document.xml": strToU8("<w:document><w:body><w:p><w:r><w:t>docxdata ploverword</w:t></w:r></w:p></w:body></w:document>") });
    const { site } = await createFolder(folderFiles({
      "index.html": "<html><head><title>Pack</title></head><body><p>prose willowgate marker</p></body></html>",
      "data.js": 'export const note = "scriptdata junipergate";\n',
      "rows.json": '{"note":"jsondata kestrelgate"}\n',
      "table.csv": "item,note\nalpha,csvdata falcongale\n",
      "feed.xml": "<note>xmldata herongale</note>\n",
      "conf.yaml": "note: yamldata ibisgale\n",
      "notes.md": "# Md\n\nmdtext railgate\n",
      "app.min.js": 'const m = "minifiedshouldnotappear";\n',
      "bundle.js.map": '{"mappings":"mapshouldnotappear"}\n',
      "image.png": "not a text file",
    }), [
      { relpath: "attached.pdf", bytes: minimalPdf("pdfdata ospreyword") },
      { relpath: "attached.docx", bytes: docx },
    ]);
    const rows = byPath(await snapshot(site.id));
    const expectRow = async (path: string, gate: string, phrase: string, word: string) => {
      const row = rows.get(path);
      expect(row, path).toBeTruthy();
      expect(row).toMatchObject({ kind: "file", gate });
      expect(String(row!.body), path).toContain(phrase);
      expect(await tokenIndexed(String(row!.hash), word), `${path} token ${word}`).toBe(true);
    };
    await expectRow("index.html", "text", "prose willowgate marker", "willowgate");
    await expectRow("notes.md", "text", "mdtext railgate", "railgate");
    await expectRow("data.js", "source", "scriptdata junipergate", "junipergate");
    await expectRow("rows.json", "source", "jsondata kestrelgate", "kestrelgate");
    await expectRow("table.csv", "source", "csvdata falcongale", "falcongale");
    await expectRow("feed.xml", "source", "xmldata herongale", "herongale");
    await expectRow("conf.yaml", "source", "yamldata ibisgale", "ibisgale");
    await expectRow("attached.pdf", "source", "pdfdata ospreyword", "ospreyword");
    await expectRow("attached.docx", "source", "docxdata ploverword", "ploverword");
    for (const skipped of ["app.min.js", "bundle.js.map", "image.png"]) expect(rows.has(skipped), skipped).toBe(false);
    const bodies = [...rows.values()].map((r) => String(r.body)).join("\n");
    expect(bodies).not.toContain("minifiedshouldnotappear");
    expect(bodies).not.toContain("mapshouldnotappear");
  });

  it("a single-file page: inline script, template and SVG markers are indexed after the prose", async () => {
    const html = `<html><head><title>Mixed</title></head><body><p>visible introduction words</p>`
      + `<template><p>templatemarker words</p></template>`
      + `<script type="application/json">{"note":"jsonscriptmarker"}</script>`
      + `<svg viewBox="0 0 10 10"><text>svgmarker words</text></svg>`
      + `<script>const DATA = {"label":"bigscriptmarker"};</script>`
      + `</body></html>`;
    const created = await createSite({ mode: "paste", html });
    siteIds.push(created.site.id);
    await flushAfterResponseForTests();
    const rows = byPath(await snapshot(created.site.id));
    const row = rows.get("index.html");
    expect(row).toMatchObject({ kind: "file", gate: "text" });
    const body = String(row!.body);
    let at = -1;
    for (const needle of ["visible introduction words", "templatemarker words", "jsonscriptmarker", "svgmarker words", "bigscriptmarker"]) {
      const found = body.indexOf(needle);
      expect(found, needle).toBeGreaterThan(at);
      at = found;
    }
    expect(await tokenIndexed(String(row!.hash), "bigscriptmarker")).toBe(true);
    expect(await tokenIndexed(String(row!.hash), "svgmarker")).toBe(true);
  });

  it("stored bodies keep escapes and entities as written; tokens decode them, drop words over 40 characters, and media runs become placeholders", async () => {
    const payload = "QUJD".repeat(60);
    const longWord = `${"z".repeat(50)}longtokenword`;
    const { site } = await createFolder(folderFiles({
      "index.html": "<html><head><title>Tokens</title></head><body><p>opening</p></body></html>",
      "data.js": `const a = "caf\\u00e9 tokenescape";\nconst b = "&quot;entityword&quot;";\nconst c = "${longWord}";\nconst img = "data:image/png;base64,${payload}";\n`,
    }));
    const rows = byPath(await snapshot(site.id));
    const row = rows.get("data.js");
    expect(row).toMatchObject({ gate: "source" });
    const body = String(row!.body);
    expect(body).toContain("caf\\u00e9 tokenescape"); // as written in the stored body
    expect(body).toContain("&quot;entityword&quot;");
    expect(body).toContain("[base64 180 bytes]");
    expect(body).not.toContain("data:image/png");
    expect(body).not.toContain(payload);
    expect(await tokenIndexed(String(row!.hash), "cafe")).toBe(true);
    expect(await tokenIndexed(String(row!.hash), "tokenescape")).toBe(true);
    expect(await tokenIndexed(String(row!.hash), "entityword")).toBe(true);
    expect(await tokenIndexed(String(row!.hash), longWord)).toBe(false); // over 40 characters: no token
    expect(await tokenIndexed(String(row!.hash), "qujd")).toBe(false);
  });

  it("indexes non-Latin words within the length limit", async () => {
    const word = "производительность";
    const { site } = await createFolder(folderFiles({ "index.html": "<p>Opening</p>", "data.txt": word }));
    const row = byPath(await snapshot(site.id)).get("data.txt")!;
    const token = Array.from(word, ch => `x${ch.codePointAt(0)!.toString(16)}`).join("");
    expect(await tokenIndexed(String(row.hash), token)).toBe(true);
  });

  it("a folder document past the document cap is skipped without losing the files after it", async () => {
    const oversized = new Uint8Array(MAX_DOCUMENT_BYTES + 1);
    oversized.set(u8("%PDF-1.4\n"));
    const { site } = await createFolder(folderFiles({
      "index.html": "<html><head><title>Big</title></head><body><p>opening words</p></body></html>",
      "zdata.js": 'export const note = "afterbigfile marker";\n',
    }), [{ relpath: "attached.pdf", bytes: oversized }]);
    const rows = byPath(await snapshot(site.id));
    expect(rows.has("attached.pdf")).toBe(false);
    expect(String(rows.get("zdata.js")?.body)).toContain("afterbigfile marker");
  }, 60_000);

  it("maintenance re-indexes rows written by the previous extractor version", async () => {
    const { maintainContentIndex } = await import("@/lib/retrieval/content-index");
    const { site } = await createFolder(folderFiles({
      "index.html": "<html><head><title>Re</title></head><body><p>opening</p></body></html>",
      "data.js": 'export const note = "reindexed junipergate";\n',
    }));
    await rbacQuery("DELETE FROM site_files WHERE site_id=$1 AND path='data.js'", [site.id]);
    await rbacQuery("UPDATE site_index SET extractor_version=$1 WHERE site_id=$2", [CONTENT_EXTRACTOR_VERSION - 1, site.id]);
    await maintainContentIndex();
    const [index] = await rbacQuery("SELECT extractor_version FROM site_index WHERE site_id=$1", [site.id]);
    expect(Number(index.extractor_version)).toBe(CONTENT_EXTRACTOR_VERSION);
    const after = byPath(await snapshot(site.id));
    expect(after.get("data.js")).toMatchObject({ gate: "source" });
    expect(String(after.get("data.js")!.body)).toContain("reindexed junipergate");
  });
});
