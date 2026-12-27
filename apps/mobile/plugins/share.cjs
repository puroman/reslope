const { withAndroidManifest, withPlugins } = require("expo/config-plugins");

/** What another app can hand to Reslope. Android's file managers often do not know a page or an archive, and call it `octet-stream`. Its own names are
    `rar` and `gtar-compressed`. */
const android = ["text/html", "application/xhtml+xml", "application/pdf", "application/msword", "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/vnd.ms-powerpoint", "application/vnd.openxmlformats-officedocument.presentationml.presentation", "application/zip", "application/x-zip-compressed", "application/rar", "application/vnd.rar",
  "application/x-rar-compressed", "application/x-7z-compressed", "application/x-tar", "application/x-gtar", "application/x-gtar-compressed", "application/gzip", "application/x-gzip", "application/octet-stream"];
/** The last one is what an iPhone calls a RAR archive as long as no app has given it a name. */
const iphone = ["public.html", "public.xhtml", "com.adobe.pdf", "com.microsoft.word.doc", "org.openxmlformats.wordprocessingml.document", "com.microsoft.powerpoint.ppt",
  "org.openxmlformats.presentationml.presentation", "public.zip-archive", "org.7-zip.7-zip-archive", "public.tar-archive", "org.gnu.gnu-zip-archive", "com.rarlab.rar-archive", "dyn.ah62d4rv4ge81e2pw"];
const oneFile = `SUBQUERY(extensionItems, $item, $item.attachments.@count == 1 AND SUBQUERY($item.attachments, $file, ${
  iphone.map(type => `ANY $file.registeredTypeIdentifiers UTI-CONFORMS-TO "${type}"`).join(" OR ")}).@count == 1).@count == 1 AND extensionItems.@count == 1`;

/** Puts Reslope into the share sheets of both systems, for one file at a time. Only with SHARE_TO_RESLOPE=1 until the app can publish such a
    file: an iPhone also needs an app group for it, and a second signature. */
module.exports = config => {
  if (process.env.SHARE_TO_RESLOPE !== "1") return config;
  config = withAndroidManifest(config, all => {
    const named = (name, more) => ({ $: { "android:name": name, ...more } });
    all.modResults.manifest.application[0].activity.push({
      ...named("dev.reslope.sharedfile.ShareActivity", { "android:exported": "true", "android:requireContentUriPermissionFromCaller": "read", "android:theme": "@android:style/Theme.NoDisplay" }),
      "intent-filter": [{ action: [named("android.intent.action.SEND")], category: [named("android.intent.category.DEFAULT")], data: android.map(type => ({ $: { "android:mimeType": type } })) }],
    });
    return all;
  });
  return withPlugins(config, [["expo-sharing", { ios: { enabled: true, extensionBundleIdentifier: `${config.ios.bundleIdentifier}.share`, appGroupId: `group.${config.ios.bundleIdentifier}`, activationRule: oneFile } }]]);
};
