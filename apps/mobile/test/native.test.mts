import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { dirname } from "node:path";
import { it } from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

type Entry = { $: Record<string, string> };

// Works out the native projects as `expo prebuild` writes them, without writing them. What a library adds in the build
// itself is not in here: README.md says how to look at a finished one.
const app = dirname(dirname(fileURLToPath(import.meta.url)));
const { stdout } = await promisify(execFile)("bunx", ["expo", "config", "--type", "introspect", "--json"], { cwd: app, maxBuffer: 2 ** 26 });
const { ios: { infoPlist }, android: { manifest: { manifest } } } = JSON.parse(stdout)._internal.modResults;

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

it("can reach a server without encryption on both systems", () => {
  assert.equal(manifest.application[0].$["android:usesCleartextTraffic"], "true");
  // An iPhone ignores this one as soon as any other exception stands beside it.
  assert.deepEqual(infoPlist.NSAppTransportSecurity, { NSAllowsArbitraryLoads: true });
});

it("asks an iPhone for nothing but the local network", () => {
  const texts = Object.keys(infoPlist).filter(key => key.endsWith("UsageDescription"));
  assert.deepEqual(texts, ["NSLocalNetworkUsageDescription"]);
});
