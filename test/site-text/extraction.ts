import { zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { BadRequestError } from "@/lib/errors";
import { htmlToText, officeToText, pdfToText } from "@/lib/retrieval/extract";
import { cutText, queryTokens, tokenize } from "@/lib/retrieval/tokens";
import { minimalPdf, u8 } from "../helpers";

describe("Search vocabulary", () => {
  it.each([
    ["Field Notes", ["field", "notes"]],
    ["déjà Façade_9", ["deja", "facadex5f9"]],
    ["ＭＡＰ", ["map"]],
    [" -- ", []],
    ["地", ["z05730"]],
    ["𠀀", ["z20000"]],
    ["海上日出", ["z06d7704e0a", "z04e0a065e5", "z065e5051fa"]],
    ["v3日出Sky", ["v3", "z065e5051fa", "sky"]],
    ["zabbed", ["x7aabbed"]],
    ["ZABBED", ["x7aabbed"]],
  ] as const)("encodes %s for either store", (input, terms) => {
    expect(tokenize(input)).toEqual(terms);
  });

  it("uses prefix search only for an isolated unspaced character", () => {
    expect(queryTokens("日 map map 日出 zombie zenith zipper zabbed")).toEqual([
      { text: "z065e5", prefix: true },
      ...["map", "z065e5051fa", "zombie", "zenith", "zipper", "x7aabbed"].map(text => ({ text, prefix: false })),
    ]);
  });

  it.each([[0, ""], [3, "go"], [4, "go🚋"], [10, "go🚋!"]] as const)("cuts at %i UTF-16 units", (budget, value) => {
    expect(cutText("go🚋!", budget)).toBe(value);
  });
});

describe("Readable content", () => {
  it("puts page metadata before visible blocks and excludes code, CSS and comments", () => {
    const source = `<html><head><title>Rail &amp; Sea</title><meta name="description" content="Timetable">
      <style>li{display:block}</style></head><body><script>start()</script><h1>Port</h1><p>Platform&nbsp;2</p><ul><li>Ferry</li><li>Train</li></ul><!-- annotation --></body></html>`;
    expect(htmlToText(source)).toBe("Rail & Sea\nTimetable\n\nPort\nPlatform 2\nFerry\nTrain");
  });

  it("decodes text on a PDF page", async () => {
    expect(await pdfToText(minimalPdf("Station map"))).toContain("Station map");
  });

  it("keeps paragraph boundaries and ignores embedded media in a Word file", () => {
    const paragraphs = ["In &amp; out", "Arrivals"].map(text => `<w:p><w:r><w:t>${text}</w:t></w:r></w:p>`).join("");
    const bytes = zipSync({
      "word/media/image1.png": new Uint8Array(1024),
      "word/document.xml": u8(`<w:document><w:body>${paragraphs}</w:body></w:document>`),
    });
    expect(officeToText(bytes, "docx")).toBe("In & out\nArrivals");
  });

  it("reads an unwrapped Word paragraph alongside an image", () => {
    const parts = { "word/media/photo.png": new Uint8Array(1024), "word/document.xml": u8("<w:p><w:t>Ticket</w:t></w:p>") };
    expect(officeToText(zipSync(parts), "docx")).toBe("Ticket");
  });

  it("orders slides by number and skips speaker notes", () => {
    const slide = (name: string) => u8(`<p:sld><a:p><a:r><a:t>${name}</a:t></a:r></a:p></p:sld>`);
    expect(officeToText(zipSync({
      "ppt/slides/slide10.xml": slide("Harbour"),
      "ppt/notesSlides/notesSlide1.xml": u8("<p:notes><a:t>Aside</a:t></p:notes>"),
      "ppt/slides/slide2.xml": slide("Pier"),
    }), "pptx")).toBe("Pier\n\nHarbour");
  });

  it("rejects a small archive when the expanded document exceeds the text limit", () => {
    const archive = zipSync({ "word/document.xml": u8(`<w:t>${"rail".repeat(10 * 1024 ** 2)}</w:t>`) }, { level: 9 });
    expect(archive.length).toBeLessThan(200_000);
    expect(() => officeToText(archive, "docx")).toThrow(BadRequestError);
  });
});
