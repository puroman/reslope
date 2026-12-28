import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { it } from "node:test";
import { words } from "../scripts/emoji.mjs";

const file = await readFile(new URL("../src/emoji/words.json", import.meta.url), "utf8");

it("has the words of the web's picker. After a change there: `bun run emoji`", () => {
  assert.deepEqual(JSON.parse(file), words());
});

it("is small in the bundle, where a letter that is not ASCII would double it", () => {
  assert.ok(/^[\n -~]*$/.test(file));
  assert.ok(file.length < 100 * 1024, String(file.length));
});
