import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { it } from "node:test";
import configure from "../app.config.js";

const { version } = JSON.parse(readFileSync(new URL("../../../package.json", import.meta.url), "utf8"));

it("only TestFlight builds check for compatible updates without waiting at startup", () => {
  const previous = process.env.RESLOPE_TESTFLIGHT;
  const config = { platforms: ["ios", "android"], extra: { eas: { build: {} } } };
  try {
    delete process.env.RESLOPE_TESTFLIGHT;
    const local = configure({ config });
    assert.deepEqual(local.updates, { enabled: false });
    assert.deepEqual(local.platforms, config.platforms);
    // Settings shows it.
    assert.equal(local.version, version);
    assert.deepEqual(local.runtimeVersion, { policy: "fingerprint" });
    process.env.RESLOPE_TESTFLIGHT = "1";
    const release = configure({ config });
    assert.deepEqual(release.platforms, ["ios"]);
    assert.equal(release.version, version);
    assert.deepEqual(release.extra.eas.build, {});
    assert.equal(release.updates.url, "https://u.expo.dev/" + release.extra.eas.projectId);
    assert.equal(release.updates.enabled, true);
    assert.equal(release.updates.requestHeaders["expo-channel-name"], "testflight");
    assert.equal(release.updates.checkAutomatically, "ON_LOAD");
    assert.equal(release.updates.fallbackToCacheTimeout, 0);
    assert.equal(release.runtimeVersion.policy, "fingerprint");
  } finally {
    if (previous === undefined) delete process.env.RESLOPE_TESTFLIGHT;
    else process.env.RESLOPE_TESTFLIGHT = previous;
  }
});
