import { appendFile, readFile, stat } from "node:fs/promises";
import { replaceFile } from "../store";

/** Who wrote a line: the app, the database or the server. */
export type Part = "app" | "db" | "web";

/** One file for this user only. When it grows past `limit`, its older half goes. A log that cannot be written, as on a full disk, stops nothing. */
export function createLog(path: string, limit = 1_000_000) {
  let waiting = "", work: Promise<unknown> = Promise.resolve();
  async function flush() {
    const text = waiting;
    waiting = "";
    if (!text) return;
    await appendFile(path, text, { mode: 0o600 });
    if ((await stat(path)).size <= limit) return;
    const kept = (await readFile(path)).subarray(-limit / 2);
    await replaceFile(path, kept.subarray(kept.indexOf("\n") + 1));
  }
  return {
    path,
    write(part: Part, text: string) {
      // Swedish writes a time as 2026-12-25 14:22:07.
      const time = new Date().toLocaleString("sv");
      for (const line of text.split("\n")) {
        const words = line.replace(/[\u0000-\u001f\u007f]+/g, " ").trim().slice(0, 500);
        if (words && waiting.length < limit) waiting += `${time}  ${part.padEnd(3)}  ${words}\n`;
      }
      work = work.then(flush).catch(() => {});
    },
    /** After everything so far is in the file. */
    written: () => work,
  };
}
export type Log = ReturnType<typeof createLog>;
