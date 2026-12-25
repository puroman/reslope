import { access, readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import type { Secret, SecretStore } from "@reslope/connections";
import { safeStorage } from "electron";
import { replaceFile } from "./store";

/**
 * Keeps the tokens of each connection in a file of its own, encrypted with a key from the system's keychain.
 * Electron's newer asynchronous calls say "available" on a Linux without a password store too, and then use a key that everybody knows.
 */
export function secretFiles(folder: string): SecretStore & { available(): boolean; has(id: string): Promise<boolean> } {
  const at = (id: string) => join(folder, id);
  const available = () => safeStorage.isEncryptionAvailable();
  function ready() {
    if (!available()) throw new Error("The system's keychain is not available");
  }
  return {
    available,
    /** Without the keychain, so also true for a file that nobody can read any more. */
    has: id => access(at(id)).then(() => true, () => false),
    async read(id) {
      let file: Buffer;
      try { file = await readFile(at(id)); } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
        throw error;
      }
      ready();
      // Damaged, or from a keychain that was reset. Nobody can read it any more, so the person signs in again.
      try { return JSON.parse(safeStorage.decryptString(file)) as Secret; } catch { return null; }
    },
    async write(id, secret) {
      ready();
      await replaceFile(at(id), safeStorage.encryptString(JSON.stringify(secret)));
    },
    /** Also what a write left behind when the app ended in the middle of it. */
    async remove(id) {
      for (const path of [at(id), at(id) + ".next"]) await rm(path, { force: true });
    },
  };
}
