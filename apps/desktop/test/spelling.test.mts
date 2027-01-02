import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it } from "node:test";
import { createSpelling, languageFor, placeDictionary } from "../src/spelling.ts";

it("checks the spelling only when the first language of the system is English", () => {
  const cases = { "en-US": "en-US", en: "en-US", c: "en-US", en_PH: "en-US", "en-GB": "en-GB", "en-Latn-GB": "en-GB", "en-IE": "en-GB", "en-CA": "en-CA", "en-AU": "en-AU", "de-DE": undefined, "ca-ES": undefined, "": undefined };
  for (const [system, language] of Object.entries(cases)) assert.equal(languageFor([system, "en-US"]), language, system);
  assert.equal(languageFor([]), undefined);
});

it("puts its dictionary in place once, again after damage, and never asks the network", () => {
  const folder = mkdtempSync(join(tmpdir(), "reslope-spelling-")), from = join(folder, "app"), data = join(folder, "data"), name = "en-GB-10-2.bdic", placed = join(data, "Dictionaries", name);
  try {
    mkdirSync(from);
    for (const file of [name, "en-GB-oxendict-10-2.bdic", "en-US-10-2.bdic"]) writeFileSync(join(from, file), file);
    for (let times = 0; times < 2; times++) {
      placeDictionary(from, data, "en-GB");
      assert.deepEqual(readdirSync(join(data, "Dictionaries")), [name]);
      assert.equal(readFileSync(placed, "utf8"), name);
      writeFileSync(placed, "damaged");
    }

    const asked: unknown[] = [], session = { setSpellCheckerDictionaryDownloadURL: (address: string) => { asked.push(address); }, setSpellCheckerLanguages: (names: string[]) => { asked.push(names); } };
    const nowhere = "reslope-nowhere://none/";
    for (const [inside, system, expected] of [[from, "en-GB", ["en-GB"]], [from, "fr-FR", []], [undefined, "en-GB", []], [join(folder, "missing"), "en-GB", []]] as const) {
      const give = createSpelling(inside, data, [system]);
      give(session);
      give(session);
      assert.deepEqual(asked.splice(0), [nowhere, expected, nowhere, expected]);
    }
    assert.equal(readFileSync(placed, "utf8"), name);
  } finally { rmSync(folder, { recursive: true, force: true }); }
});
