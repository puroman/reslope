import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const read = path => readFileSync(path, "utf8");
const json = path => JSON.parse(read(path));
execFileSync(process.execPath, ["scripts/package-inventory.mjs", "--check"], { stdio: "inherit" });
const license = read("LICENSE");
assert.match(license, /^MIT License[\s\S]+Copyright \(c\)/);
for (const prefix of ["", "cli/"]) {
  assert.equal(json(prefix + "package.json").license, "MIT");
  assert.equal(read(prefix + "LICENSE"), license);
  assert.ok(read(prefix + "NOTICE").includes(license.split("\n")[2].replace("(c) ", "")));
}
const pdf = "public/vendor/pdfjs/";
const terms = readdirSync("node_modules/pdfjs-dist", { recursive: true })
  .filter(path => /(^|\/)LICENSE/.test(path));
assert.ok(terms.length >= 11);
for (const file of terms) assert.equal(read(pdf + file), read("node_modules/pdfjs-dist/" + file));
assert.equal(read("licenses/emoji-picker-react.txt"), read("node_modules/emoji-picker-react/LICENSE"));
assert.ok(!readdirSync(pdf + "wasm").some(file => file.startsWith("quickjs-eval.")));

const client = "apps/web/dist/client/";
const notices = read(client + "THIRD-PARTY.txt");
const bundled = json(client + "licenses.json");
for (const file of ["LICENSE", "NOTICE", "licenses/shadcn-ui.txt", "licenses/t3code.txt", "licenses/coss-ui.txt", "node_modules/inter-ui/LICENSE.txt"])
  assert.ok(notices.includes(read(file).trim()), file);
for (const { name, text } of bundled) assert.ok(text.trim() && notices.includes(text.trim()), name);
const assets = readdirSync(client + "assets").filter(file => file.endsWith(".woff2"));
for (const font of ["InterVariable", "InterVariable-Italic"]) {
  const source = readFileSync("node_modules/inter-ui/variable/" + font + ".woff2");
  assert.ok(assets.some(file => readFileSync(client + "assets/" + file).equals(source)), font);
}

const temp = mkdtempSync(join(tmpdir(), "reslope-pack-"));
try {
  execFileSync(process.execPath, ["pm", "pack", "--destination", temp], { cwd: "cli" });
  const [archive] = readdirSync(temp);
  const unpack = file => execFileSync("tar", ["-xOf", join(temp, archive), "package/" + file], { encoding: "utf8" });
  assert.equal(unpack("LICENSE"), license);
  assert.equal(unpack("NOTICE"), read("cli/NOTICE"));
  const report = unpack("THIRD-PARTY.txt");
  for (const name of Object.keys(json("cli/package.json").dependencies)) assert.ok(report.includes(name + "@"), name);
  assert.equal(report, read("cli/THIRD-PARTY.txt"));
} finally {
  rmSync(temp, { recursive: true, force: true });
}
console.log("Verified CLI archive, %d PDF.js notices, %d web packages and both Inter fonts.", terms.length, bundled.length);
