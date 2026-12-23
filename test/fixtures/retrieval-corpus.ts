import { createHash, randomUUID } from "node:crypto";
import { updateSiteVisibility } from "./stored";
import { deflateSync } from "node:zlib";
import { formatLocator, type RetrievalLocator, type RetrievalSource, type TextKind } from "@reslope/contracts/retrieval";
import { rbacQuery } from "@/lib/db";
import { upsertUser } from "@/lib/db-accounts";
import { createSite } from "@/lib/sites";
import { flushAfterResponseForTests as flushTextIndexForTests } from "@/lib/deferred-work";
import { htmlToText, pdfToText } from "@/lib/retrieval/extract";
import { getDataStore } from "@/lib/data/store";
import { mintSession } from "@/lib/session";
import { createComment } from "@/lib/comments/service";
import type { UploadFile } from "@/lib/types";
import { folderFiles, u8 } from "../helpers";

export interface CorpusArtifact {
  key: string;
  slug: string;
  siteId: string;
  versionId: string;
  kind: string;
  sources: Record<string, string>;
}

export interface CorpusMarker {
  id: string;
  phrase: string;
  query: string;
  artifactKey: string;
  slug: string;
  file: string;
  source: RetrievalSource;
  chars: number;
  byteOffset: number;
  locator: RetrievalLocator;
  at: string;
}

export interface RetrievalCorpus {
  ownerId: string;
  artifacts: Record<string, CorpusArtifact>;
  markers: CorpusMarker[];
  marker(id: string): CorpusMarker;
  locatorFor(id: string): string;
}

const page = (title: string, body: string, description?: string) =>
  `<!doctype html><html><head><title>${title}</title>${description ? `<meta name="description" content="${description}">` : ""}</head><body>${body}</body></html>`;

function hash6(text: string): string {
  return createHash("sha256").update(text, "utf8").digest("hex").slice(0, 6);
}

function textLocator(kind: TextKind, path: string, text: string, needle: string): RetrievalLocator {
  const chars = text.indexOf(needle);
  return { scope: "text", kind, path, chars: Math.max(0, chars), hash6: hash6(text) };
}

function minimalPdf(text: string): Uint8Array {
  const content = `BT /F1 18 Tf 40 700 Td (${text.replace(/[()\\]/g, (c) => `\\${c}`)}) Tj ET`;
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
    `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ];
  let out = "%PDF-1.4\n";
  const offsets: number[] = [];
  objects.forEach((o, i) => { offsets.push(out.length); out += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const xref = out.length;
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const off of offsets) out += `${String(off).padStart(10, "0")} 00000 n \n`;
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return new TextEncoder().encode(out);
}

const GLYPHS: Record<string, string[]> = {
  P: ["####.", "#...#", "#...#", "####.", "#....", "#....", "#...."],
  U: ["#...#", "#...#", "#...#", "#...#", "#...#", "#...#", ".###."],
  R: ["####.", "#...#", "#...#", "####.", "#.#..", "#..#.", "#...#"],
  L: ["#....", "#....", "#....", "#....", "#....", "#....", "#####"],
  E: ["#####", "#....", "#....", "####.", "#....", "#....", "#####"],
  C: [".####", "#....", "#....", "#....", "#....", "#....", ".####"],
  A: [".###.", "#...#", "#...#", "#####", "#...#", "#...#", "#...#"],
  N: ["#...#", "##..#", "#.#.#", "#..##", "#...#", "#...#", "#...#"],
  Y: ["#...#", "#...#", ".#.#.", "..#..", "..#..", "..#..", "..#.."],
  O: [".###.", "#...#", "#...#", "#...#", "#...#", "#...#", ".###."],
  "8": [".###.", "#...#", "#...#", ".###.", "#...#", "#...#", ".###."],
  "1": ["..#..", ".##..", "..#..", "..#..", "..#..", "..#..", ".###."],
  " ": [".....", ".....", ".....", ".....", ".....", ".....", "....."],
};

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (const b of bytes) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function pngChunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length);
  out.set(u8(type), 4);
  out.set(data, 8);
  view.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
  return out;
}

export function textImagePng(text: string): Uint8Array {
  const scale = 3;
  const pad = 6;
  const glyphW = 5 * scale;
  const gap = 3;
  const width = pad * 2 + text.length * glyphW + Math.max(0, text.length - 1) * gap;
  const height = pad * 2 + 7 * scale;
  const raw = new Uint8Array(height * (1 + width * 3)).fill(255);
  for (let y = 0; y < height; y++) raw[y * (1 + width * 3)] = 0;
  const ink = (x: number, y: number) => {
    const at = y * (1 + width * 3) + 1 + x * 3;
    raw[at] = raw[at + 1] = raw[at + 2] = 0;
  };
  [...text].forEach((ch, i) => {
    const glyph = GLYPHS[ch];
    if (!glyph) throw new Error(`no glyph for ${JSON.stringify(ch)}`);
    const x0 = pad + i * (glyphW + gap);
    glyph.forEach((row, gy) => {
      [...row].forEach((cell, gx) => {
        if (cell !== "#") return;
        for (let dy = 0; dy < scale; dy++) for (let dx = 0; dx < scale; dx++) ink(x0 + gx * scale + dx, pad + gy * scale + dy);
      });
    });
  });
  const ihdr = new Uint8Array(13);
  const ihdrView = new DataView(ihdr.buffer);
  ihdrView.setUint32(0, width);
  ihdrView.setUint32(4, height);
  ihdr[8] = 8;
  ihdr[9] = 2;
  const parts = [
    Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a),
    pngChunk("IHDR", ihdr),
    pngChunk("IDAT", deflateSync(raw)),
    pngChunk("IEND", new Uint8Array(0)),
  ];
  const png = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const part of parts) { png.set(part, at); at += part.length; }
  return png;
}

interface Planted {
  id: string;
  phrase: string;
  query?: string;
  artifactKey: string;
  file: string;
  source: RetrievalSource;
  locator: RetrievalLocator;
  byteOffset?: number;
}

export async function publishRetrievalCorpus(ownerId?: string): Promise<RetrievalCorpus> {
  ownerId ??= (await upsertUser({
    authProvider: "retrieval-corpus",
    providerSubject: "corpus-owner",
    email: "corpus-owner@example.test",
    emailVerified: true,
  })).id;
  const owner = ownerId;
  const artifacts: Record<string, CorpusArtifact> = {};
  const planted: Planted[] = [];
  const add = (key: string, created: Awaited<ReturnType<typeof createSite>>, sources: Record<string, string> = {}) => {
    artifacts[key] = {
      key, slug: created.site.slug, siteId: created.site.id, versionId: created.version.id,
      kind: created.site.kind, sources,
    };
    return artifacts[key];
  };
  const plant = (p: Planted) => { planted.push(p); };

  const proseHtml = page(
    "Quadrant Field Notes",
    "<p>The survey team recorded weather, soil and access notes for the northern valley.</p>"
      + "<p>Final entry: quasar harbor mosaic.</p>",
    "solstice instrument calibration log",
  );
  add("prose", await createSite({ mode: "paste", html: proseHtml }, { ownerId }));
  plant({
    id: "prose", phrase: "quasar harbor mosaic", artifactKey: "prose", file: "index.html", source: "file",
    locator: textLocator("file", "index.html", htmlToText(proseHtml), "quasar harbor mosaic"),
  });

  const scriptMarker = "tundra velvet archive";
  const entries: string[] = [];
  for (let i = 0; entries.join("").length < 700_000; i++) {
    entries.push(`"row${i}":{"label":"depot ledger entry ${i} with measured weights","value":${i}}`);
  }
  entries.push(`"zzfinal":{"label":"${scriptMarker}","value":0}`);
  const scriptObject = `const DATA={${entries.join(",")}};`;
  const bigHtml = "<!doctype html><html><head><title>Depot Ledger</title></head><body><main id=\"out\"></main>"
    + `<script>${scriptObject}document.getElementById("out").textContent=DATA.zzfinal.label;</script></body></html>`;
  add("script-page", await createSite({ mode: "paste", html: bigHtml }, { ownerId }), { "index.html": bigHtml });
  const bigFileText = `${htmlToText(bigHtml)}\n${scriptObject}`;
  plant({
    id: "script-page", phrase: scriptMarker, artifactKey: "script-page", file: "index.html", source: "file",
    locator: textLocator("file", "index.html", bigFileText, scriptMarker),
    byteOffset: bigHtml.indexOf(scriptMarker),
  });

  const folderIndex = page("Season Pack", "<p>Weather notes and packing lists for the season. cobalt meadow signal.</p>");
  const folderSources: Record<string, string> = {
    "index.html": folderIndex,
    "data.js": "export const notes = [{ note: \"fable copper delta\" }];\n",
    "rows.json": "{\n  \"note\": \"garnet prairie vector\",\n  \"rows\": [1, 2, 3]\n}\n",
    "table.csv": "item,note,count\nalpha,harpoon saffron ledger,7\n",
  };
  const folderPdf = minimalPdf("monsoon ticket orbit");
  add("folder", await createSite({
    mode: "folder",
    files: [
      ...folderFiles(folderSources),
      { relpath: "attached.pdf", bytes: folderPdf },
    ],
  }, { ownerId }), folderSources);
  plant({
    id: "folder-index", phrase: "cobalt meadow signal", artifactKey: "folder", file: "index.html", source: "file",
    locator: textLocator("file", "index.html", htmlToText(folderIndex), "cobalt meadow signal"),
  });
  for (const [id, file] of [["folder-js", "data.js"], ["folder-json", "rows.json"], ["folder-csv", "table.csv"]] as const) {
    const phrase = folderSources[file].includes("fable") ? "fable copper delta"
      : file.endsWith("json") ? "garnet prairie vector" : "harpoon saffron ledger";
    plant({
      id, phrase, artifactKey: "folder", file, source: "file",
      locator: textLocator("file", file, folderSources[file], phrase),
    });
  }
  plant({
    id: "folder-pdf", phrase: "monsoon ticket orbit", artifactKey: "folder", file: "attached.pdf", source: "file",
    locator: textLocator("file", "attached.pdf", await pdfToText(folderPdf), "monsoon ticket orbit"),
  });

  const mdSources: Record<string, string> = {
    "index.html": page("Guides", "<p>Guides for the field season.</p>"),
    "notes.md": "# Packing notes\n\nwillow quartz beacon\n\nBring the spare batteries.\n",
    "appendix.txt": "Appendix list: summit cinder papertrail.\n",
  };
  add("markdown", await createSite({ mode: "folder", files: folderFiles(mdSources) }, { ownerId }), mdSources);
  plant({
    id: "markdown", phrase: "willow quartz beacon", artifactKey: "markdown", file: "notes.md", source: "file",
    locator: textLocator("file", "notes.md", mdSources["notes.md"], "willow quartz beacon"),
  });
  plant({
    id: "text-file", phrase: "summit cinder papertrail", artifactKey: "markdown", file: "appendix.txt", source: "file",
    locator: textLocator("file", "appendix.txt", mdSources["appendix.txt"], "summit cinder papertrail"),
  });

  const manySources: Record<string, string> = { "index.html": page("Archive Box", "<p>Box inventory.</p>") };
  for (let i = 1; i <= 60; i++) {
    const name = `f${String(i).padStart(2, "0")}.txt`;
    manySources[name] = i === 55 ? "inventory note: zephyr almond sigma\n" : `inventory note ${i}:spare parts list\n`;
  }
  add("many-files", await createSite({ mode: "folder", files: folderFiles(manySources) }, { ownerId }), manySources);
  plant({
    id: "past-fiftieth-file", phrase: "zephyr almond sigma", artifactKey: "many-files", file: "f55.txt", source: "file",
    locator: textLocator("file", "f55.txt", manySources["f55.txt"], "zephyr almond sigma"),
  });

  const docPdf = minimalPdf("ember tapestry longitude");
  add("pdf-doc", await createSite({ mode: "file", filename: "finding.pdf", bytes: docPdf }, { ownerId }));
  plant({
    id: "pdf-doc", phrase: "ember tapestry longitude", artifactKey: "pdf-doc", file: "original/finding.pdf", source: "file",
    locator: textLocator("file", "original/finding.pdf", await pdfToText(docPdf), "ember tapestry longitude"),
  });

  const templateHtml = page("Mixed Signals",
    "<p>Visible introduction to the exhibits.</p>"
    + "<template><p>prism harvest kettle</p></template>"
    + "<script type=\"application/json\">{\"note\":\"sable orchard pinwheel\"}</script>"
    + "<svg viewBox=\"0 0 100 20\"><text x=\"0\" y=\"15\">topaz fjord marble</text></svg>");
  add("template-page", await createSite({ mode: "paste", html: templateHtml }, { ownerId }));
  const scriptAndSvgText = "prism harvest kettle\nsable orchard pinwheel\ntopaz fjord marble";
  for (const [id, phrase] of [["template", "prism harvest kettle"], ["json-script", "sable orchard pinwheel"], ["svg-text", "topaz fjord marble"]] as const) {
    plant({
      id, phrase, artifactKey: "template-page", file: "index.html", source: "file",
      locator: textLocator("file", "index.html", scriptAndSvgText, phrase),
    });
  }

  const sentence = "The northern depot kept careful records of every shipment and season. ";
  const longBody = `<p>${sentence.repeat(6200)}</p><p>Closing entry: obsidian walnut pinnacle.</p>`;
  const longHtml = page("Long Prose", longBody);
  add("long-prose", await createSite({ mode: "paste", html: longHtml }, { ownerId }));
  plant({
    id: "long-prose", phrase: "obsidian walnut pinnacle", artifactKey: "long-prose", file: "index.html", source: "file",
    locator: textLocator("file", "index.html", htmlToText(longHtml), "obsidian walnut pinnacle"),
  });

  const cjkHtml = page("灯塔记录", "<p>气象站设在山顶，记录每日的风速与能见度。</p><p>沿岸的紫色灯塔七十四号负责指引夜间航线。</p>");
  add("cjk", await createSite({ mode: "paste", html: cjkHtml }, { ownerId }));
  plant({
    id: "cjk", phrase: "紫色灯塔七十四", query: "紫色灯塔七十四", artifactKey: "cjk", file: "index.html", source: "file",
    locator: textLocator("file", "index.html", htmlToText(cjkHtml), "紫色灯塔七十四"),
  });

  const dataHtml = page("Field Log", "<p>Shared field log. Entries arrive through the data API.</p>");
  const dataArtifact = add("data-page", await createSite(
    { mode: "paste", html: dataHtml, capabilities: { db: {} } },
    { ownerId },
  ));
  const dataDoc: Record<string, string> = { status: "open", summary: "crimson badger atlas" };
  await getDataStore().write(dataArtifact.siteId, {
    writes: [{ action: "set", path: "notes/entry", data: dataDoc }],
    updatedBy: "agent",
  });
  const dataText = JSON.stringify(dataDoc, Object.keys(dataDoc).sort());
  plant({
    id: "live-data", phrase: "crimson badger atlas", artifactKey: "data-page", file: "notes/entry", source: "data",
    locator: textLocator("data", "notes/entry", dataText, "crimson badger atlas"),
  });

  const commentHtml = page("Review Draft", "<p>Draft under review. Comments are welcome.</p>");
  const commentArtifact = add("comment-page", await createSite({ mode: "paste", html: commentHtml }, { ownerId }));
  await updateSiteVisibility(commentArtifact.siteId, "public"); // the discussion is open on a public artifact
  await rbacQuery("UPDATE site_comment_settings SET reader_access=0 WHERE site_id=$1", [commentArtifact.siteId]);
  const { cookie } = await mintSession(new Request("https://corpus.example"), owner);
  const commentBody = "Reviewer note: desert compass alloy should be checked before release.";
  const created = await createComment(
    new Request("https://corpus.example/api/comments", {
      method: "POST",
      headers: { cookie: cookie.split(";")[0], origin: "https://corpus.example", "content-type": "application/json" },
      body: JSON.stringify({}),
    }),
    commentArtifact.slug,
    {
      scope: { siteId: commentArtifact.siteId, versionId: commentArtifact.versionId, entry: { kind: "main" as const } },
      anchor: { kind: "document" as const, schemaVersion: 1 as const, filePath: "index.html" },
      body: commentBody,
      clientRequestId: randomUUID(),
    },
  );
  plant({
    id: "comment", phrase: "desert compass alloy", artifactKey: "comment-page", file: created.detail.thread.id, source: "comment",
    locator: textLocator("comment", created.detail.thread.id, commentBody, "desert compass alloy"),
  });

  const runtimeHtml = page("Computed Output",
    "<main id=\"out\"></main><p>Static caption for the computed panel below.</p>"
    + "<script>const f=[\"syn\",\"thetic lant\",\"ern mira\",\"ge\"];"
    + "document.getElementById(\"out\").textContent=f.join(\"\");</script>");
  add("runtime-page", await createSite({ mode: "paste", html: runtimeHtml }, { ownerId }));
  plant({
    id: "runtime", phrase: "synthetic lantern mirage", artifactKey: "runtime-page", file: "index.html", source: "rendered",
    locator: textLocator("rendered", "index.html", "synthetic lantern mirage", "synthetic lantern mirage"),
  });

  const imageText = "PURPLE CANYON 81";
  const imageHtml = page("Chart Room", "<p>Quarterly chart. The figures are in the image.</p><img src=\"chart.png\" alt=\"Bar chart\">");
  add("image-page", await createSite({
    mode: "folder",
    files: [
      { relpath: "index.html", bytes: u8(imageHtml) },
      { relpath: "chart.png", bytes: textImagePng(imageText) },
    ],
  }, { ownerId }), { "index.html": imageHtml });
  plant({
    id: "image", phrase: imageText, query: "purple canyon 81", artifactKey: "image-page", file: "chart.png", source: "file",
    locator: textLocator("file", "chart.png", imageText, imageText),
  });

  await flushTextIndexForTests();

  const markers: CorpusMarker[] = planted.map((p) => ({
    id: p.id,
    phrase: p.phrase,
    query: p.query ?? p.phrase,
    artifactKey: p.artifactKey,
    slug: artifacts[p.artifactKey].slug,
    file: p.file,
    source: p.source,
    chars: p.locator.scope === "text" ? p.locator.chars : 0,
    byteOffset: p.byteOffset ?? 0,
    locator: p.locator,
    at: formatLocator(p.locator),
  }));
  const byId = new Map(markers.map((m) => [m.id, m]));
  const marker = (id: string): CorpusMarker => {
    const found = byId.get(id);
    if (!found) throw new Error(`unknown corpus marker: ${id}`);
    return found;
  };
  return {
    ownerId: owner,
    artifacts,
    markers,
    marker,
    locatorFor: (id: string) => marker(id).at,
  };
}
