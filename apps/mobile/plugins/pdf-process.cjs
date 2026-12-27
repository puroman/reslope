const { withMainApplication } = require("expo/config-plugins");

/** Android starts the app's own class in every process, also in the one that reads a PDF nobody vouches for (`PdfPages.kt` in
    `patches/react-native-webview@….patch`). Nothing of React Native and Expo starts there. */
module.exports = config => withMainApplication(config, app => {
  const start = "    super.onCreate()\n", { contents } = app.modResults;
  if (contents.split(start).length !== 2) throw new Error("Expo's MainApplication has changed: look for the start of onCreate");
  app.modResults.contents = contents.replace(start, `${start}    // The user of a process without rights.\n    if (android.os.Process.myUid() % 100_000 >= 90_000) return\n`);
  return app;
});
