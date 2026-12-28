import { uuid } from "expo";
import { CryptoDigestAlgorithm, digest as hash } from "expo-crypto";
import { FileMode, type File } from "expo-file-system";
import { keptTexts } from "@/kept-texts";

/** What the upload core keeps of uploads whose outcome is not known: a key for each, never a token. It decides itself how long one counts. */
export const uploads = keptTexts("uploads", 32, 24 * 60 * 60 * 1000);

const STEP = 4 * 1024 * 1024;

/** A file of the phone, or a part of one, as `packages/ui/upload/core` and Expo's `fetch` take it. It is read only when it is asked for:
    `slice` of Expo's own file reads all of it each time, and then fails. */
class Part {
  /** The content tells files apart. Each share is a new copy with a time of its own. */
  readonly lastModified = 0;
  constructor(private file: File, readonly name: string, private from: number, readonly size: number, readonly type = "") {}
  slice(start = 0, end = this.size) {
    const first = Math.min(start, this.size);
    return new Part(this.file, this.name, this.from + first, Math.max(Math.min(end, this.size) - first, 0));
  }
  async bytes() {
    const all = new Uint8Array(this.size), handle = this.file.open(FileMode.ReadOnly);
    try {
      handle.offset = this.from;
      for (let at = 0; at < this.size;) {
        const some = await handle.readBytes(Math.min(STEP, this.size - at));
        if (!some.length) throw new Error("The file has become shorter");
        all.set(some, at);
        at += some.length;
      }
    } finally { handle.close(); }
    return all;
  }
  async arrayBuffer() { return (await this.bytes()).buffer; }
}
export const fileToSend = (file: File, { name, size, type }: { name: string; size: number; type?: string }) => new Part(file, name, 0, size, type) as unknown as globalThis.File;

/** SHA-256 in hex. React Native's own blobs, which hold a text, can only be read with a reader. */
export async function digest(data: Blob): Promise<string> {
  const bytes = typeof data.arrayBuffer === "function" ? await data.arrayBuffer() : await new Promise<ArrayBuffer>((done, fail) => {
    const reader = new FileReader();
    reader.onload = () => done(reader.result as ArrayBuffer);
    reader.onerror = () => fail(reader.error);
    reader.readAsArrayBuffer(data);
  });
  return Array.from(new Uint8Array(await hash(CryptoDigestAlgorithm.SHA256, bytes)), byte => byte.toString(16).padStart(2, "0")).join("");
}

/** The body of a form with files in it. Expo's own form writes "K%C3%A4se.pdf" for the name of a file, and the server would keep that. */
export async function formBody(parts: Record<string, string | globalThis.File>) {
  const boundary = `form-${uuid.v4()}`, text = (part: string) => new TextEncoder().encode(part), all: Uint8Array[] = [];
  for (const [name, value] of Object.entries(parts)) {
    // As a browser writes it.
    const file = typeof value === "string" ? "" : `; filename="${value.name.replace(/["\r\n]/g, encodeURIComponent)}"`;
    all.push(text(`--${boundary}\r\nContent-Disposition: form-data; name="${name}"${file}\r\n\r\n`), typeof value === "string" ? text(value) : new Uint8Array(await value.arrayBuffer()), text("\r\n"));
  }
  all.push(text(`--${boundary}--\r\n`));
  const body = new Uint8Array(all.reduce((size, part) => size + part.length, 0));
  all.reduce((at, part) => (body.set(part, at), at + part.length), 0);
  return { body, headers: { "content-type": `multipart/form-data; boundary=${boundary}` } };
}
