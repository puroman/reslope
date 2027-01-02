/** The English dictionaries for the spell checker on Linux and Windows, from the release of the Electron that is packed. macOS has a spell checker of its own. */
import { downloadArtifact } from "@electron/get";
import { strFromU8, unzipSync } from "fflate";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { languages } from "../src/spelling.ts";

/** Writes them into a new folder, with their terms. `checksums` are those of the installed Electron. */
export async function spelling(folder, version, checksums) {
  const archive = await downloadArtifact({ version, artifactName: "hunspell_dictionaries.zip", isGeneric: true, checksums });
  const files = unzipSync(await readFile(archive), { filter: ({ name }) => name === "LICENSE" || languages.some(language => new RegExp(`^${language}-\\d+-\\d+\\.bdic$`).test(name)) });
  const { LICENSE: terms, ...dictionaries } = files, names = Object.keys(dictionaries);
  if (!terms || names.length !== languages.length) throw Error("Electron's dictionaries have changed: " + Object.keys(files).join(", "));
  await mkdir(folder);
  for (const name of names) await writeFile(join(folder, name), dictionaries[name]);
  await writeFile(join(folder, "LICENSES.txt"), [await readFile(join(import.meta.dirname, "spelling.txt"), "utf8"), strFromU8(terms)].join("\n\n--------\n\n"));
}
