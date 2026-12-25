const { AndroidConfig, withAndroidManifest } = require("expo/config-plugins");

/** Lets Android send requests without encryption, which a release build may not do by itself. `src/request.ts` decides
    whether one is sent. `app.json` has a setting for this on an iPhone, but none for Android. */
module.exports = config => withAndroidManifest(config, android => {
  AndroidConfig.Manifest.getMainApplicationOrThrow(android.modResults).$["android:usesCleartextTraffic"] = "true";
  return android;
});
