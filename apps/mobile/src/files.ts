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
      next.writeSync(json);
      next.moveSync(place(name), { overwrite: true });
    },
  };
}
