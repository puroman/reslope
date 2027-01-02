import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const read = path => readFileSync(path, "utf8");
const json = path => JSON.parse(read(path));
// Its output is one JSON object per violation, so add no stack trace.
const inventory = spawnSync(process.execPath, ["scripts/package-inventory.mjs", "--check"], { stdio: "inherit" });
if (inventory.status !== 0) process.exit(inventory.status || 1);
const license = read("LICENSE");
assert.match(license, /^MIT License[\s\S]+Copyright \(c\)/);
for (const prefix of ["", "cli/"]) {
  assert.equal(json(prefix + "package.json").license, "MIT");
  assert.equal(read(prefix + "LICENSE"), license);
  assert.ok(read(prefix + "NOTICE").includes(license.split("\n")[2].replace("(c) ", "")));
}
assert.equal(read("licenses/emoji-picker-react.txt"), read("node_modules/emoji-picker-react/LICENSE"));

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
console.log("Verified CLI archive, %d web packages and both Inter fonts.", bundled.length);
