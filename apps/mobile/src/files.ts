import { File, Paths } from "expo-file-system";

/** One JSON file that the app keeps on the phone. The phone's backup may hold it, so it is never the place for a secret. */
export function jsonFile(name: string) {
  const place = (at: string) => new File(Paths.document, at);
  const beside = `${name}.new`;
  return {
    /** What was written last, or `null`. */
    read(): string | null {
      // Moving a file over another deletes that one first. If the app was ended in between, the new one is complete and alone.
      const kept = [name, beside].map(place).find(file => file.exists);
      return kept ? kept.textSync() : null;
    },
    write(json: string) {
      const next = place(beside);
      // It is all there is after such an end, so it must not be written over.
      if (next.exists && !place(name).exists) place(beside).moveSync(place(name));
      next.writeSync(json);
      next.moveSync(place(name), { overwrite: true });
    },
    /** Writes the first text on an iPhone. If there is a file, also one that seems to be missing because the app cannot read it, this fails and leaves it alone. */
    claim(json: string) {
      // Not the file beside, because `read` would take what a refused move leaves there. Not `create`, because it deletes a file that it cannot see.
      const first = place(`${name}.claim`);
      first.writeSync(json);
      first.moveSync(place(name));
    },
    /** Works on a phone without space too. */
    remove() {
      for (const file of [name, beside].map(place)) if (file.exists) file.delete();
    },
  };
}
