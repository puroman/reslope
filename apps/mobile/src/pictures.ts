import { requireOptionalNativeModule } from "expo";
import { Directory, File, Paths } from "expo-file-system";
import { fileToSend } from "@/sending";

// What a person has chosen for a comment, made anew without anything hidden in it. It lies here only until the server has it. Nothing in the app opens it.
const pictures = new Directory(Paths.cache, "pictures"), folder = (id: string) => new Directory(pictures, id);

/** A picture for a comment. `drop` deletes its file, which is at `uri`. */
export type Picture = globalThis.File & { uri: string; drop(): void };

/** A picture as the comments take it and as it is sent. It is read only then. */
export const pictureToSend = (file: File, what: { name: string; size: number; type: string }): Picture =>
  Object.assign(fileToSend(file, what), { uri: file.uri, drop() { try { if (file.exists) file.delete(); } catch { /* The next start does it. */ } } });

/** Where those of an account lie. */
export const picturesOf = folder;

/** `modules/photo-picker`: the system's own list of photos. Each that the person takes is written anew into the folder. Null for one that cannot be read. */
const picker = () => requireOptionalNativeModule<{ choose(most: number, folder: string): Promise<({ file: string; size: number; type: string } | null)[]> }>("PhotoPicker");

/** How the person chooses pictures for this account, if the app can do that. The name that a photo has on the phone stays there. */
export const chooserOf = (id: string) => picker() ? async (most: number) => {
  const to = folder(id);
  to.create({ intermediates: true, idempotent: true });
  return (await picker()!.choose(most, to.uri)).map(each => each ? pictureToSend(new File(to, each.file), { ...each, name: each.type === "image/png" ? "photo.png" : "photo.jpg" }) : undefined);
} : undefined;

/** Nothing of an account stays when it leaves the phone. */
export function dropPictures(id: string) { if (folder(id).exists) folder(id).delete(); }

/** At the start: the app can have ended before one was sent, and no draft knows of its file. */
export function clearPictures() {
  try { if (pictures.exists) pictures.delete(); } catch { /* The next time does it. */ }
}
