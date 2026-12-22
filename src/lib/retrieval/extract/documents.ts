import { unzip } from "@/lib/archives/zip";
import { collapse } from "./characters";
import { paragraphs, prose } from "./markup";

const limits = { maxFiles: 2000, maxFileBytes: 16 << 20, maxBytes: 32 << 20 };
const slide = /^ppt\/slides\/slide(\d+)\.xml$/;
const order = (name: string) => Number(slide.exec(name)?.[1] ?? 0);

export function officeToText(data: Uint8Array, type: "docx" | "pptx") {
  const parts = unzip(data, limits, path => type === "docx" ? path === "word/document.xml" : slide.test(path));
  const decoder = new TextDecoder();
  return paragraphs(parts.sort((x, y) => order(x.name) - order(y.name)).map(part =>
    prose(decoder.decode(part.bytes).replace(/<\/[wa]:p>|<[wa]:br\/?>/g, "\n").replaceAll("<w:tab/>", "\t").replace(/<[^>]+>/g, ""))));
}

export async function pdfText(bytes: Uint8Array, limit = 200) {
  const { getDocument } = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const data = new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const reader = getDocument({ verbosity: 0, disableFontFace: true, data });
  try {
    const book = await reader.promise;
    const pages = [];
    for (let index = 1; index <= book.numPages && index <= limit; index++) {
      const page = await book.getPage(index);
      const { items } = await page.getTextContent();
      const words = items.map(item => {
        if (!("str" in item)) return "";
        const separator = item.hasEOL ? "\n" : item.str && !item.str.endsWith(" ") ? " " : "";
        return item.str + separator;
      });
      pages.push(collapse(words.join("")));
      page.cleanup();
    }
    return { body: paragraphs(pages), truncated: book.numPages > limit };
  } finally { await reader.destroy(); }
}

export const pdfToText = async (bytes: Uint8Array, limit?: number) => (await pdfText(bytes, limit)).body;
