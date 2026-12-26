import { Directory, File, Paths } from "expo-file-system";
import type { Artifact, Library } from "@/data";

// Covers are pictures of other people's pages. Only `src/parts/picture.tsx` ever shows one. They lie in the system's cache, one
// folder for each account, where the phone can delete them when it needs the space.
const folder = (id: string) => new Directory(Paths.cache, "covers", id);
/** Accounts that are leaving or gone. A late picture can still come. */
const gone = new Set<string>();

/** Both names come from the server: `src/artifacts.ts` lets only letters, digits and `.`, `_`, `-` through. */
const place = (id: string, { slug, cover }: Artifact) => new File(folder(id), `${slug}.${cover}`);

export function keptCover({ id }: Library, artifact: Artifact) {
  const file = artifact.cover && place(id, artifact);
  return file && file.exists ? file.uri : undefined;
}

/** `undefined` if the phone cannot keep it. */
export function keepCover({ id }: Library, artifact: Artifact, bytes: Uint8Array) {
  if (gone.has(id)) return;
  try {
    const file = place(id, artifact), part = new File(folder(id), `${file.name}.part`);
    folder(id).create({ intermediates: true, idempotent: true });
    part.writeSync(bytes);
    part.moveSync(file, { overwrite: true });
    return file.uri;
  } catch { return undefined; }
}

/** Nothing of an account stays when it leaves the phone. */
export function dropCovers(id: string) {
  gone.add(id);
  if (folder(id).exists) folder(id).delete();
}

/** The account could not leave after all. */
export function allowCovers(id: string) {
  gone.delete(id);
}

/** Every new version brings a new picture, so once in a while the folder starts again. */
export function tidyCovers({ id }: Library, most = 400) {
  try { if (folder(id).exists && folder(id).list().length > most) folder(id).delete(); } catch { /* The system does it one day. */ }
}
