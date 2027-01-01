import { isPackageInternal } from "@reslope/contracts/package-contract";
import { Zip, ZipPassThrough } from "fflate";
import { BadRequestError } from "@/lib/errors";
import { getStorage, safeRelativePath } from "@/lib/storage";
import type { Version } from "@/lib/types";

const DATA_DIRECTORY = ".artifact-data";
const DATA_FILE = `${DATA_DIRECTORY}/snapshot.sqlite`;
/** A file that goes next to the data, such as the records of a site. */
export interface Extra { path: string; size: number; read(): Promise<Uint8Array> }
const CHUNK_BYTES = 1024 * 1024;

export async function prepareArtifactDataZip(siteId: string, version: Version) {
  const mode = version.packageMeta ? "package" : "website";
  const storage = getStorage(mode);
  const files = version.packageMeta
    ? version.packageMeta.files.filter(file => !isPackageInternal(file.path))
    : (await storage.list(siteId, version.id)).map(path => ({ path, size: undefined }));
  const directories = version.packageMeta?.directories ?? [];
  const safePath = (path: string) => {
    const safe = safeRelativePath(path, mode);
    if (safe.split("/")[0].toLowerCase() === DATA_DIRECTORY) {
      throw new BadRequestError(`Source uses the reserved ZIP export directory ${DATA_DIRECTORY}`);
    }
    return safe;
  };
  const source = files.map(file => ({ ...file, path: safePath(file.path) }));
  const folders = directories.map(safePath);
  const pathCount = source.length + folders.length;
  async function* chunks(data: Uint8Array, more: readonly Extra[]) {
    const pending: Uint8Array[] = [];
    const zip = new Zip((error, bytes) => {
      if (error) throw error;
      pending.push(bytes);
    });
    function add(name: string) {
      const entry = new ZipPassThrough(name);
      zip.add(entry);
      return entry;
    }
    try {
      for (const { path: name, size } of source) {
        const length = size ?? await storage.sizeOf(siteId, version.id, name);
        if (length === null) throw new Error("Stored file is missing from the export");
        const entry = add(name);
        yield* pending.splice(0);
        for (let offset = 0; offset < length;) {
          const { bytes, total } = await storage.readRange(siteId, version.id, name, offset, Math.min(offset + CHUNK_BYTES, length) - 1);
          if (!bytes.length || total !== length) throw new Error("Stored file changed during export");
          offset += bytes.length;
          entry.push(bytes, offset === length);
          yield* pending.splice(0);
        }
        if (length === 0) {
          entry.push(new Uint8Array(), true);
          yield* pending.splice(0);
        }
      }
      for (const directory of folders) {
        add(`${directory}/`).push(new Uint8Array(), true);
        yield* pending.splice(0);
      }
      for (const extra of more) {
        add(`${DATA_DIRECTORY}/${extra.path}`).push(await extra.read(), true);
        yield* pending.splice(0);
      }
      add(DATA_FILE).push(data, true);
      zip.end();
      yield* pending.splice(0);
    } finally {
      zip.terminate();
    }
  }

  return (data: Uint8Array, more: readonly Extra[] = []) => {
    if (pathCount + more.length >= 0xffff || version.byteSize + data.length + more.reduce((sum, { size }) => sum + size, 0) + (pathCount + more.length + 1) * 4096 > 0xffffffff) {
      throw new BadRequestError("This version and its data exceed the ZIP size limit");
    }

    const output = chunks(data, more);
    return new ReadableStream<Uint8Array>({
      async pull(controller) {
        const next = await output.next();
        if (next.done) controller.close();
        else controller.enqueue(next.value);
      },
      async cancel() { await output.return(undefined); },
    });
  };
}
