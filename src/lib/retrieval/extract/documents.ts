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
  const { PDFiumLibrary } = await import("@hyzyla/pdfium");
  const library = await PDFiumLibrary.init();
  try {
    const book = await library.loadDocument(bytes);
    try {
      const count = book.getPageCount(), pages = [];
      for (let index = 0; index < Math.min(count, limit); index++) {
        const page = book.getPage(index);
        try { pages.push(collapse(page.getText())); }
        finally { page.close(); }
      }
      return { body: paragraphs(pages), truncated: count > limit };
    } finally { book.destroy(); }
  } finally { library.destroy(); }
}

export const pdfToText = async (bytes: Uint8Array, limit?: number) => (await pdfText(bytes, limit)).body;
