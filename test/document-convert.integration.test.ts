import { describe, expect, it } from "vitest";
import { gotenberg } from "@/lib/convert";
import { servePreviewFile } from "@/lib/preview";
import { createSite } from "@/lib/sites";
import { makeZip, readVersionFile } from "./helpers";

const url = process.env.RESLOPE_GOTENBERG_URL?.replace(/\/+$/, "");
const schemas = "http://schemas.openxmlformats.org/";
const packageXml = schemas + "package/2006/";
const main = "word/document.xml";

function itinerary() {
  const runs = ["旅行计划", "Platform 12", "东站见。"].map(line => `<w:p><w:r><w:t>${line}</w:t></w:r></w:p>`);
  return makeZip({
    "[Content_Types].xml": `<Types xmlns="${packageXml}content-types">
      <Default Extension="xml" ContentType="application/xml"/>
      <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
      <Override PartName="/${main}" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
    </Types>`,
    "_rels/.rels": `<Relationships xmlns="${packageXml}relationships">
      <Relationship Id="itinerary" Target="${main}" Type="${schemas}officeDocument/2006/relationships/officeDocument"/>
    </Relationships>`,
    [main]: `<w:document xmlns:w="${schemas}wordprocessingml/2006/main"><w:body>${runs.join("")}</w:body></w:document>`,
  });
}

function expectPdf(bytes: Uint8Array) {
  expect(bytes.byteLength).toBeGreaterThan(1000);
  expect(new TextDecoder().decode(bytes.subarray(0, 5))).toBe("%PDF-");
}

describe.skipIf(!url)("Office preview service", () => {
  it("renders a Word document with Chinese and Latin text", async () => {
    const bytes = await gotenberg(url!).toPdf("旅行记录.docx", itinerary(), AbortSignal.timeout(60_000));
    expectPdf(bytes);
  }, 90_000);

  it("publishes the original and serves a PDF to the viewer", async () => {
    const filename = "行程表.docx", bytes = itinerary();
    const { site, version } = await createSite({ mode: "file", filename, bytes });
    expect(site.kind).toBe("document");
    expect(version.fileCount).toBe(3);
    const wrapper = await readVersionFile(site.id, version.id, "index.html");
    expect(wrapper).toContain("<iframe");
    expect(wrapper).toContain('src="preview.pdf?__artifact_inline=1"');
    const pdf = await servePreviewFile(site.slug, ["preview.pdf"], { navigation: true, inlinePdf: true });
    expect(pdf.status).toBe(200);
    expect(pdf.headers["content-type"]).toBe("application/pdf");
    expectPdf(pdf.body as Uint8Array);
    const original = await servePreviewFile(site.slug, ["original", filename]);
    expect(original.status).toBe(200);
    expect(Buffer.from(original.body as Uint8Array).equals(bytes)).toBe(true);
  }, 90_000);
});
