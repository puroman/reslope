/** Signs the packed app for macOS, from the inside out, and checks each signature. */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync, realpathSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import { basename, join } from "node:path";
import { list, processorOf } from "../parts/files.mjs";

const right = name => "com.apple.security.cs." + name;
/** The programs that make code while they run. macOS allows that to no other program here. */
const makers = ["Contents/MacOS/Reslope", ...["GPU", "Renderer"].map(name => `Contents/Frameworks/Reslope Helper (${name}).app/Contents/MacOS/Reslope Helper (${name})`), "Contents/Resources/local/bin/bun"];
/** What a program may do beyond the rules of macOS's hardened runtime. Without the name of a developer, macOS cannot see that a program and its libraries belong together. */
const rightsOf = (path, named) => [...makers.includes(path) ? [right("allow-jit")] : [], ...named ? [] : [right("disable-library-validation")]];

/** Every program and library in the app, with true for a program, and the hash of every other file. */
export function contents(app) {
  const code = new Map(), others = new Map(), real = realpathSync(app);
  for (const { path, link } of list(app)) {
    // A framework has a second name for its folder.
    if (link || realpathSync(join(app, path)) !== join(real, path)) continue;
    const bytes = readFileSync(join(app, path)), processor = processorOf(bytes);
    // Where the first bytes say whether it is a program, a file for several processors has their number.
    if (processor && processor !== "darwin arm64") throw Error(`${path}: for ${processor}`);
    if (processor) code.set(path, bytes.readUInt32LE(12) === 2);
    // The signatures themselves.
    else if (!path.endsWith("/_CodeSignature/CodeResources")) others.set(path, createHash("sha256").update(bytes).digest("hex"));
  }
  return { code, others };
}

/** The options for @electron/osx-sign. `identity` is the name of a certificate, or "-" for a signature without a name, which is good for this computer only. `folder` is for files that codesign reads. */
export async function signing(identity, folder) {
  const named = identity !== "-", file = path => join(folder, makers.includes(path) ? "maker.plist" : "other.plist");
  for (const path of [makers[0], ""]) {
    const keys = rightsOf(path, named).map(name => `<key>${name}</key><true/>`).join("");
    await writeFile(file(path), `<?xml version="1.0" encoding="UTF-8"?><plist version="1.0"><dict>${keys}</dict></plist>`);
  }
  return {
    identity, identityValidation: named, continueOnError: false, preAutoEntitlements: false, preEmbedProvisioningProfile: false,
    // It would also sign pictures, fonts and time zones.
    ignore: path => !/\.(app|framework)$/.test(path) && !processorOf(readFileSync(path)),
    optionsForFile(path) {
      const [, inner] = path.split(/\.app(?=\/|$)(.*)/s), program = /\.app$/.test(path) ? `${inner}/Contents/MacOS/${basename(path, ".app")}` : inner;
      return { entitlements: file(program.slice(1)), hardenedRuntime: true, timestamp: named ? undefined : "none" };
    },
  };
}

const codesign = (...values) => execFileSync("codesign", values, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
/** Says what is wrong with the signatures. `before` is what `contents` said before the signing, and `team` the developer's, or nothing for signatures without a name. */
export function checkSignature(app, before, team) {
  const faults = [], { code, others } = contents(app);
  // Apple's answer about a signed app, which `stapler` has put beside the signature. Gatekeeper checks it, and in an app without a developer it is a file too many.
  if (team) others.delete("Contents/CodeResources");
  try { codesign("--verify", "--deep", "--strict", app); } catch (error) { faults.push(String(error.stderr)); }
  if ([...code].join() !== [...before.code].join()) faults.push("Other programs than before");
  for (const path of new Set([...others.keys(), ...before.others.keys()])) if (others.get(path) !== before.others.get(path)) faults.push(path + " has changed");
  for (const [path, runs] of code) {
    const file = join(app, path);
    // For the app as a whole, what lies in Resources is only a file, so its own signature needs its own look.
    try { codesign("--verify", "--strict", file); } catch (error) { faults.push(`${path} is not as it was signed: ${String(error.stderr).trim()}`); }
    const about = execFileSync("sh", ["-c", 'codesign -dvvv "$1" 2>&1', "sh", file], { encoding: "utf8" });
    const given = [...codesign("-d", "--entitlements", "-", "--xml", file).matchAll(/<key>(.+?)<\/key>(<true\/>)?/g)].map(([, name, on]) => on ? name : name + " with a value");
    const wanted = runs ? rightsOf(path, !!team) : []; // A library has the rights of the program that loads it.
    if (given.sort().join() !== wanted.sort().join()) faults.push(`${path} may do ${given.join(", ") || "nothing"} and not ${wanted.join(", ") || "nothing"}`);
    if (!/flags=0x[\da-f]+\((.*,)?runtime(,.*)?\)/.test(about)) faults.push(path + " has no hardened runtime");
    if (!about.includes("\nTeamIdentifier=" + (team ?? "not set") + "\n")) faults.push(path + " is signed by somebody else");
    if (team && !/\nTimestamp=/.test(about)) faults.push(path + " has no time of the signature");
  }
  return faults;
}
