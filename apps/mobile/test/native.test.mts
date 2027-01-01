import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { it } from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

type Entry = { $: Record<string, string> };

// Works out the native projects as `expo prebuild` writes them, without writing them. What a library adds in the build
// itself is not in here: README.md says how to look at a finished one.
const app = dirname(dirname(fileURLToPath(import.meta.url)));
const { stdout } = await promisify(execFile)("bunx", ["expo", "config", "--type", "introspect", "--json"], { cwd: app, maxBuffer: 2 ** 26 });
const { ios: { privacyManifests }, _internal: { modResults: { ios: { infoPlist, entitlements }, android: { manifest: { manifest } } } } } = JSON.parse(stdout);

it("asks Android only for the permissions that the app uses", () => {
  const permissions = manifest["uses-permission"] as Entry[];
  const kept = permissions.filter(({ $ }) => $["tools:node"] !== "remove").map(({ $ }) => $["android:name"]);
  assert.deepEqual(kept, ["android.permission.INTERNET"]);
  // Libraries bring these. The build leaves them out only if they are named.
  assert.deepEqual(permissions.filter(({ $ }) => $["tools:node"] === "remove").map(({ $ }) => $["android:name"]!.replace("android.permission.", "")).sort(),
    ["READ_EXTERNAL_STORAGE", "SYSTEM_ALERT_WINDOW", "USE_BIOMETRIC", "USE_FINGERPRINT", "VIBRATE", "WRITE_EXTERNAL_STORAGE"]);
});

it("keeps the app's data out of Android's backup", () => {
  const { $ } = manifest.application[0];
  assert.equal($["android:allowBackup"], "false");
  // These also hold for a move to a new phone by cable, and leave out the secure store.
  assert.equal($["android:dataExtractionRules"], "@xml/secure_store_data_extraction_rules");
  assert.equal($["android:fullBackupContent"], "@xml/secure_store_backup_rules");
});

it("starts nothing of the app in the process that reads a PDF", async () => {
  const add = createRequire(import.meta.url)("../plugins/pdf-process.cjs"), change = async (contents: string) => (await add({ name: "a", slug: "a" }).mods.android.mainApplication({ modResults: { contents }, modRequest: { nextMod: (app: unknown) => app } })).modResults.contents as string;
  assert.match(await change("  override fun onCreate() {\n    super.onCreate()\n    loadReactNative(this)\n"), /super\.onCreate\(\)\n.*\n    if \(android\.os\.Process\.myUid\(\) % 100_000 >= 90_000\) return\n    loadReactNative/);
  await assert.rejects(change("  override fun onCreate() {}"), /MainApplication has changed/);
  const said = await readFile(join(dirname(createRequire(import.meta.url).resolve("react-native-webview/package.json")), "android/src/main/AndroidManifestNew.xml"), "utf8");
  assert.match(said, /<service android:name="\.PdfPages" android:process=":pdf" android:isolatedProcess="true" android:exported="false" \/>/);
});

it("can reach a server without encryption on both systems", () => {
  assert.equal(manifest.application[0].$["android:usesCleartextTraffic"], "true");
  // An iPhone ignores this one as soon as any other exception stands beside it.
  assert.deepEqual(infoPlist.NSAppTransportSecurity, { NSAllowsArbitraryLoads: true });
});

it("asks an iPhone for nothing but the local network", () => {
  const texts = Object.keys(infoPlist).filter(key => key.endsWith("UsageDescription"));
  assert.deepEqual(texts, ["NSLocalNetworkUsageDescription"]);
});

it("is in Android's share sheet for one file at a time", () => {
  type Activity = Entry & { "intent-filter"?: { action: Entry[]; data?: Entry[] }[] };
  const [send, ...more] = (manifest.application[0].activity as Activity[]).flatMap(({ $, "intent-filter": filters = [] }) =>
    filters.filter(({ action }) => action.some(({ $ }) => $["android:name"]!.includes("SEND"))).map(({ action, data }) => ({ at: $["android:name"], action, data })));
  // Android starts the app's own activity again with what it was started with before, so an old file would come back.
  assert.deepEqual([send!.at, send!.action.map(({ $ }) => $["android:name"]), more], ["dev.reslope.sharedfile.ShareActivity", ["android.intent.action.SEND"], []]);
  const types = send!.data!.map(({ $ }) => $["android:mimeType"]!);
  // What Android itself calls the endings that a server takes, asked on Android 16.
  for (const type of ["text/html", "application/xhtml+xml", "application/pdf", "application/zip", "application/rar", "application/x-7z-compressed", "application/x-tar", "application/x-gtar-compressed", "application/gzip", "application/octet-stream"]) assert.ok(types.includes(type), type);
  assert.ok(!types.some(type => /\*|^image|^text\/plain$/.test(type)));
});

it("shares with its extension on an iPhone a folder, and never the secrets", async () => {
  // With a group of the keychain, a program that other apps start with their files could read the sign-in of every server.
  assert.deepEqual(entitlements, { "com.apple.security.application-groups": ["group.dev.reslope.app"] });
  assert.equal(infoPlist.ExpoShareIntoAppGroupId, "group.dev.reslope.app");
  assert.doesNotMatch(await readFile(join(app, "src/secrets.ts"), "utf8"), /accessGroup/);
});

it("declares shared settings for the app and the disk checks of its extension", async () => {
  // The build adds the app's other reasons to this one. The extension has only its own list, and there also the age of old files.
  assert.deepEqual(privacyManifests.NSPrivacyAccessedAPITypes, [{ NSPrivacyAccessedAPIType: "NSPrivacyAccessedAPICategoryUserDefaults", NSPrivacyAccessedAPITypeReasons: ["1C8F.1"] }]);
  const said = await readFile(join(app, "plugins/share-extension/PrivacyInfo.xcprivacy"), "utf8");
  assert.deepEqual([...said.matchAll(/Category(\w+)<|<string>(\w+\.\d)</g)].map(([, api, reason]) => api ?? reason), ["DiskSpace", "E174.1", "FileTimestamp", "C617.1"]);
});

it("lets the app's own code alone read what another app hands over", async () => {
  // Expo's module for Android opens every address and also asks the network for one.
  const { expo } = JSON.parse(await readFile(join(app, "package.json"), "utf8"));
  assert.deepEqual(expo.autolinking.android.exclude, ["expo-sharing"]);
  const { stdout } = await promisify(execFile)("bunx", ["expo-modules-autolinking", "resolve", "-p", "android", "--json"], { cwd: app, maxBuffer: 2 ** 26 });
  const names = (JSON.parse(stdout).modules as { packageName: string }[]).map(({ packageName }) => packageName);
  assert.deepEqual(names.filter(name => /shar/.test(name)), ["shared-file"]);
});

it("has Android know the app's own light or dark, and follow the phone again", async () => {
  const source = await readFile(join(app, "modules/night-mode/android/src/main/java/dev/reslope/nightmode/NightModeModule.kt"), "utf8");
  assert.match(source, /SDK_INT >= 31\)/);
  for (const line of [/"dark" -> UiModeManager\.MODE_NIGHT_YES\n/, /"light" -> UiModeManager\.MODE_NIGHT_NO\n/, /else -> UiModeManager\.MODE_NIGHT_AUTO\n/, /\.setApplicationNightMode\(/]) assert.match(source, line);
  // The other one is for the whole phone.
  assert.doesNotMatch(source, /\bsetNightMode/);
  const { stdout } = await promisify(execFile)("bunx", ["expo-modules-autolinking", "resolve", "-p", "android", "--json"], { cwd: app, maxBuffer: 2 ** 26 });
  assert.ok((JSON.parse(stdout).modules as { packageName: string }[]).some(({ packageName }) => packageName === "night-mode"));
});
