import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { it } from "node:test";
import { fileURLToPath } from "node:url";

it("uses only values that the web interface or the app defines", () => {
  const own = readFileSync(new URL("../src/app/app.css", import.meta.url), "utf8");
  const tokens = readFileSync(fileURLToPath(import.meta.resolve("@reslope/ui/design/tokens.css")), "utf8");
  const defined = new Set(Array.from((own + tokens).matchAll(/(--[\w-]+)\s*:/g), match => match[1]));
  assert.deepEqual(Array.from(own.matchAll(/var\((--[\w-]+)/g), match => match[1]).filter(name => !defined.has(name)), []);
});
