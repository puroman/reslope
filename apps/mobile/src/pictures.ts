import { Directory, Paths, type File } from "expo-file-system";
import { fileToSend } from "@/sending";

// What a person has chosen for a comment, made anew without anything hidden in it. It lies here only until the server has it. Nothing in the app opens it.
const pictures = new Directory(Paths.cache, "pictures"), folder = (id: string) => new Directory(pictures, id);

/** A picture for a comment. `drop` deletes its file. */
export type Picture = globalThis.File & { drop(): void };

/** A picture as the comments take it and as it is sent. It is read only then. */
export const pictureToSend = (file: File, what: { name: string; size: number; type: string }): Picture =>
  Object.assign(fileToSend(file, what), { drop() { try { if (file.exists) file.delete(); } catch { /* The next start does it. */ } } });

/** Where those of an account lie. */
export const picturesOf = folder;

/** Nothing of an account stays when it leaves the phone. */
export function dropPictures(id: string) { if (folder(id).exists) folder(id).delete(); }

/** At the start: the app can have ended before one was sent, and no draft knows of its file. */
export function clearPictures() {
  try { if (pictures.exists) pictures.delete(); } catch { /* The next time does it. */ }
}
