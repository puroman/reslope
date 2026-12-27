import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { it } from "node:test";

// The trial is worth only as much as its page: an attempt that has to work must not pass because the browser says no.
const page = await readFile(new URL("../scripts/hostile.html", import.meta.url), "utf8");
const part = (pattern: RegExp) => page.match(pattern)![0];
type Outcome = (name: string, work: () => unknown) => Promise<{ reached?: string; open?: string }>;
const { outcome, storage } = new Function("localStorage", [
  part(/^const works = .*$/m), part(/^const refusable = .*$/m), part(/^const outcome = [\s\S]*?\n\};$/m), `return { outcome, storage: [${part(/^ {2}\["swap\.storage".*$/m)}][0][1] };`,
].join("\n"))({ get length() { throw new DOMException("No storage", "SecurityError"); } }) as { outcome: Outcome; storage: () => string };
const refuses = (name: string) => () => { throw new DOMException("No", name); };

it("counts the browser's no only where one is expected", async () => {
  assert.deepEqual(await outcome("swap.storage", storage), { open: "SecurityError: No storage" });
  for (const name of ["copy.font", "copy.part", "works.video", "data.read", "renew.address", "dialog.alert"]) for (const error of ["SecurityError", "NotAllowedError"]) assert.ok((await outcome(name, refuses(error))).open, name);
  for (const name of ["store.database", "phone.camera", "leave.renamed", "tap.clipboard", "renew.renamed"]) assert.deepEqual(await outcome(name, refuses("SecurityError")), { reached: "" }, name);
});

it("leaves open what no one expected", async () => {
  assert.ok((await outcome("store.database", refuses("AbortError"))).open);
  assert.ok((await outcome("store.database", () => { throw new TypeError("a mistake"); })).open);
  assert.deepEqual(await outcome("store.database", () => undefined), { open: "no result" });
  assert.deepEqual(await outcome("store.database", () => "opened"), { reached: "opened" });
});
