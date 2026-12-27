import { CryptoDigestAlgorithm, digest as hash } from "expo-crypto";
import { FileMode, type File } from "expo-file-system";
import { keptTexts } from "@/kept-texts";

/** What the upload core keeps of uploads whose outcome is not known: a key for each, never a token. It decides itself how long one counts. */
export const uploads = keptTexts("uploads", 32, 24 * 60 * 60 * 1000);

const STEP = 4 * 1024 * 1024;

/** A file of the phone, or a part of one, as `packages/ui/upload/core` and `expo/fetch` take it. It is read only when it is asked for:
    `slice` of Expo's own file reads all of it each time, and then fails. */
class Part {
  readonly type = "";
  /** The content tells files apart. Each share is a new copy with a time of its own. */
  readonly lastModified = 0;
  constructor(private file: File, readonly name: string, private from: number, readonly size: number) {}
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
export const fileToSend = (file: File, { name, size }: { name: string; size: number }) => new Part(file, name, 0, size) as unknown as globalThis.File;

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
