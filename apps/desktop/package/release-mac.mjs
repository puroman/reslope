/**
 * Makes what people download for macOS from the app that the workflow has packed and tried: `bun package/release-mac.mjs <its ZIP> <folder for the result>`.
 * It signs that app in the name of its developer, and Apple looks through the app and the disk image. Only the job `sign` of .github/workflows/desktop-release.yml has what this needs.
 */
import { execFileSync, spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";
import { setTimeout as pause } from "node:timers/promises";
import { checkApp, forMac } from "./mac.mjs";
import { checkSignature, contents, signing } from "./sign.mjs";

const names = ["DESKTOP_CERT_P12", "DESKTOP_CERT_PASSWORD", "NOTARY_KEY_P8", "NOTARY_KEY_ID", "NOTARY_ISSUER_ID"];
/** Takes the secrets out of the environment, so that no program that starts from here gets them with it. */
export function takeSecrets(env) {
  const missing = names.filter(name => !env[name]?.trim()), secrets = names.map(name => env[name]);
  for (const name of names) delete env[name];
  if (missing.length) throw Error(`The environment desktop-release has no ${missing.join(", no ")}. Without all five secrets nobody can sign the app. Add them there and run the failed job again.`);
  return secrets;
}

const run = (command, ...values) => execFileSync(command, values, { stdio: ["ignore", "ignore", "inherit"] });
/** Never with the values in what it says about a failure, because a password can be one of them. */
function security(...values) {
  const { status, stdout, stderr } = spawnSync("security", values, { encoding: "utf8" });
  if (status !== 0) throw Error(`security ${values[0]}: ${stderr.trim()}`);
  return stdout;
}
/** Does some work while the certificate is in a keychain of its own, which is gone after it. */
export async function withKeychain(certificate, password, work) {
  const folder = await mkdtemp(join(tmpdir(), "reslope-")), keychain = join(folder, "release.keychain-db"), file = join(folder, "certificate.p12"), lock = randomUUID();
  const others = [...security("list-keychains", "-d", "user").matchAll(/"(.+)"/g)].map(([, path]) => path);
  try {
    await writeFile(file, Buffer.from(certificate, "base64"), { mode: 0o600 });
    security("create-keychain", "-p", lock, keychain);
    // It does not lock itself while Apple takes its time.
    security("set-keychain-settings", keychain);
    security("unlock-keychain", "-p", lock, keychain);
    security("import", file, "-k", keychain, "-f", "pkcs12", "-P", password, "-T", "/usr/bin/codesign");
    // Without this, macOS shows a question to a person who is not there.
    security("set-key-partition-list", "-S", "apple-tool:,apple:", "-s", "-k", lock, keychain);
    // codesign looks only into the keychains of this list.
    security("list-keychains", "-d", "user", "-s", keychain, ...others);
    return await work(keychain);
  } finally {
    security("list-keychains", "-d", "user", "-s", ...others);
    // Says an error if there is none yet, and that is no news then.
    spawnSync("security", ["delete-keychain", keychain]);
    await rm(folder, { recursive: true, force: true });
  }
}
/** The certificate for apps outside the App Store, and the team in its name. */
export function developerIn(keychain) {
  const found = [...security("find-identity", "-v", "-p", "codesigning", keychain).matchAll(/^ *\d+\) ([\dA-F]{40}) "Developer ID Application: .+ \((\w{10})\)"$/gm)];
  if (found.length !== 1) throw Error(`DESKTOP_CERT_P12 has ${found.length || "no"} valid certificates of the kind "Developer ID Application", and not one`);
  const [[, identity, team]] = found;
  return { identity, team };
}

const xcrun = (...values) => spawnSync("xcrun", values, { encoding: "utf8", timeout: 20 * 60_000 });
/**
 * Has Apple look at an app or a disk image, and puts the answer into it.
 * Apple mostly answers within minutes. Once it said nothing about a disk image for three hours, and took the same one at once when asked again. So this asks again and does not wait on.
 */
export async function notarize(path, credentials, work, { call = xcrun, tries = 3, wait = 30_000 } = {}) {
  let file = path;
  if (path.endsWith(".app")) run("ditto", "-c", "-k", "--sequesterRsrc", "--keepParent", path, file = join(work, "notarize.zip"));
  const again = async (what, ask) => {
    for (let left = tries; ; await pause(wait)) {
      const problem = ask();
      if (!problem) return;
      if (!--left) throw Error(`${what} ${basename(path)}: ${problem}`);
      console.log(`${what} ${basename(path)}. Trying again: ${problem}`);
    }
  };
  await again("No answer from Apple about", () => {
    const { stdout, stderr, error } = call("notarytool", "submit", file, ...credentials, "--wait", "--timeout", "15m", "--output-format", "json");
    let answer = {};
    try { answer = JSON.parse(stdout); } catch { /* No connection, or an error of the tool. */ }
    if (answer.status === "Accepted") return;
    // That is an answer, and it stays the same for the same file.
    if (["Invalid", "Rejected"].includes(answer.status)) throw Error(`Apple refused ${basename(path)}: ${call("notarytool", "log", answer.id, ...credentials).stdout}`);
    return [error?.message, stdout, stderr].filter(Boolean).join(" ").trim() || "nothing";
  });
  // The ticket can take a moment to reach the servers that stapler asks.
  await again("No ticket for", () => {
    const { status, stdout, stderr } = call("stapler", "staple", path);
    if (status !== 0) return (stdout + stderr).trim() || "nothing";
  });
}

/** Says why macOS would not open an app or a disk image that somebody has downloaded, or nothing. Apple's answer has to be in the file, because a Mac can be offline. */
export function refused(path) {
  const kind = path.endsWith(".dmg") ? ["open", "--context", "context:primary-signature"] : ["execute"];
  const said = spawnSync("spctl", ["--assess", "--verbose=2", "--type", ...kind, path], { encoding: "utf8" }).stderr.replaceAll(path + ": ", "").trim();
  if (said !== "accepted\nsource=Notarized Developer ID") return "Gatekeeper: " + said.replaceAll("\n", ", ");
  const ticket = spawnSync("xcrun", ["stapler", "validate", path], { encoding: "utf8" });
  if (ticket.status !== 0) return "stapler: " + (ticket.stdout + ticket.stderr).trim();
}

/** Looks at the files as somebody gets them. */
async function checkDownloads(name, before, team, work) {
  const image = join(work, "opened"), unpacked = join(work, "unpacked"), faults = [refused(name + ".dmg")];
  const look = app => faults.push(refused(app), ...checkSignature(app, before, team));
  run("ditto", "-x", "-k", name + ".zip", unpacked);
  look(join(unpacked, "Reslope.app"));
  await mkdir(image);
  run("hdiutil", "attach", "-quiet", "-nobrowse", "-readonly", "-mountpoint", image, name + ".dmg");
  try { look(join(image, "Reslope.app")); } finally { run("hdiutil", "detach", "-quiet", image); }
  return faults.filter(Boolean);
}

async function release(zip, out, [certificate, password, key, appleApiKeyId, appleApiIssuer]) {
  // Only now, when the secrets are out of the environment. An import at the top of this file would run before that.
  const { sign } = await import("@electron/osx-sign");
  const { version } = await Bun.file(resolve(import.meta.dirname, "../../../package.json")).json();
  const work = await mkdtemp(join(tmpdir(), "reslope-")), folder = join(work, "app"), app = join(folder, "Reslope.app"), appleApiKey = join(work, "key.p8");
  try {
    run("ditto", "-x", "-k", zip, folder);
    await checkApp(folder, version);
    const before = contents(app);
    await mkdir(out, { recursive: true });
    await writeFile(appleApiKey, key.trim() + "\n", { mode: 0o600 });
    await withKeychain(certificate, password, async keychain => {
      const { identity, team } = developerIn(keychain), ask = path => notarize(path, ["--key", appleApiKey, "--key-id", appleApiKeyId.trim(), "--issuer", appleApiIssuer.trim()], work);
      await sign({ app, keychain, ...await signing(identity, work) });
      console.log("The app is signed. Now Apple looks at it, mostly for a few minutes.");
      await ask(app);
      const name = await forMac(folder, work, out, version);
      run("codesign", "--sign", identity, "--keychain", keychain, "--timestamp", name + ".dmg");
      console.log("Now Apple looks at the disk image.");
      await ask(name + ".dmg");
      const faults = await checkDownloads(name, before, team, work);
      if (faults.length) throw Error("The signed app is not as expected:\n" + faults.join("\n"));
    });
  } catch (error) {
    await rm(out, { recursive: true, force: true });
    throw error;
  } finally { await rm(work, { recursive: true, force: true }); }
}

if (import.meta.main) {
  const [zip, out] = process.argv.slice(2);
  try {
    if (!process.env.GITHUB_ACTIONS) throw Error("Only the workflow signs a release. It would change the keychains of the person at this computer.");
    await release(resolve(zip), resolve(out), takeSecrets(process.env));
  } catch (error) {
    // The first line as GitHub shows it at the top of the run.
    console.error("::error::" + error.message);
    process.exitCode = 1;
  }
}
