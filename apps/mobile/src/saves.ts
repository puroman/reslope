import { uuid } from "expo";
import { Directory, File, Paths } from "expo-file-system";
import { startActivityAsync } from "expo-intent-launcher";
import { Platform, Share } from "react-native";
import type { Saving } from "@/artifact-bridge";

// A file of an artifact lies here only until the person has put it somewhere, and nothing in the app opens it.
const saves = new Directory(Paths.cache, "saves");

/** Also at the start: the app can have ended in the middle of one. */
export function dropSaves() {
  try { if (saves.exists) saves.delete(); } catch { /* The next time does it. */ }
}

/** `src/artifact-bridge.ts` lets only a plain file name through. */
export function beginSave(name: string): Saving {
  dropSaves();
  // What could not be deleted may have the same name, and this one must not go on from there.
  const folder = new Directory(saves, uuid.v4());
  folder.create({ intermediates: true, idempotent: true });
  const file = new File(folder, name);
  return {
    add: base64 => file.writeSync(base64, { encoding: "base64", append: true }),
    async keep() { try { return await (Platform.OS === "ios" ? handOver(file) : put(file)); } finally { dropSaves(); } },
    drop: dropSaves,
  };
}

/** An iPhone's sheet has "Save to Files" and the other apps, and says when it closes. */
const handOver = async ({ uri }: File) => (await Share.share({ url: uri })).action === Share.sharedAction;

/** Android's sheet offers only other apps and does not say what became of the file, so there the system asks for a place. */
async function put(file: File) {
  // Only with the type that the system itself has for this ending does a second file of the same name keep it. It finds none for a name with spaces.
  const { type } = new File(saves, `file${file.name.slice(file.name.lastIndexOf("."))}`);
  const { resultCode, data } = await startActivityAsync("android.intent.action.CREATE_DOCUMENT", {
    type: type || "application/octet-stream", category: "android.intent.category.OPENABLE", extra: { "android.intent.extra.TITLE": file.name },
  });
  if (resultCode !== -1 || !data) return false;
  const place = new File(data);
  try { await place.write(await file.bytes()); } catch (error) {
    // Half a file would look like a whole one.
    place.delete();
    throw error;
  }
  return true;
}
