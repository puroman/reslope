import { mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Session } from "electron";

/** The dictionaries in the packed app, which package/spelling.mjs puts there. */
export const languages = ["en-US", "en-GB", "en-CA", "en-AU"];

/**
 * The dictionary for somebody whose system has these languages, the preferred one first.
 * With another first language there is none, because every word of it would count as a mistake.
 */
export function languageFor([first = ""]: string[]) {
  const [language, ...more] = first.split(/[-_]/), region = more.at(-1)?.toUpperCase();
  // A Linux without any language says "c".
  if (!/^(?:en|c)$/i.test(language)) return undefined;
  if (!region || ["US", "PH", "PR"].includes(region)) return "en-US";
  return languages.find(name => name.endsWith("-" + region)) ?? "en-GB";
}

/** Copies the dictionary to where Chromium looks for it before it would load it from the network. */
export function placeDictionary(from: string, data: string, language: string) {
  const name = readdirSync(from).find(name => name.startsWith(language + "-") && /^-\d+-\d+\.bdic$/.test(name.slice(language.length)));
  if (!name) throw new Error("There is no dictionary for " + language);
  const folder = join(data, "Dictionaries"), to = join(folder, name), bytes = readFileSync(join(from, name));
  try { if (readFileSync(to).equals(bytes)) return; } catch { /* Not there yet. */ }
  mkdirSync(folder, { recursive: true });
  writeFileSync(to + ".new", bytes);
  renameSync(to + ".new", to);
}

/**
 * Gives every session the dictionary inside the app, and none of them one from the network. Without `from`, or after a fault, they check no spelling.
 * This has to run before the app is ready, because a new session looks for the dictionary of the system's language at once.
 */
export function createSpelling(from: string | undefined, data: string, system: string[]) {
  const language = from && languageFor(system), chosen: string[] = [];
  if (language) try {
    placeDictionary(from, data, language);
    chosen.push(language);
  } catch { /* The app works without it. */ }
  return (session: Pick<Session, "setSpellCheckerDictionaryDownloadURL" | "setSpellCheckerLanguages">) => {
    // Chromium takes a dictionary that it does not find, or finds damaged, from a Google server. This address leads nowhere.
    session.setSpellCheckerDictionaryDownloadURL("reslope-nowhere://none/");
    session.setSpellCheckerLanguages(chosen);
  };
}
