const { withAndroidManifest, withPlugins, withXcodeProject } = require("expo/config-plugins");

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

const extension = "expo-sharing-extension", reasons = "../plugins/share-extension/PrivacyInfo.xcprivacy";

/** Puts Reslope into the share sheets of both systems, for one file at a time. */
module.exports = config => {
  config = withAndroidManifest(config, all => {
    const named = (name, more) => ({ $: { "android:name": name, ...more } });
    // Prebuild and config introspection may both start from a generated manifest.
    const app = all.modResults.manifest.application[0], activity = "dev.reslope.sharedfile.ShareActivity";
    app.activity = (app.activity ?? []).filter(item => item.$["android:name"] !== activity);
    app.activity.push({
      ...named(activity, { "android:exported": "true", "android:requireContentUriPermissionFromCaller": "read", "android:theme": "@android:style/Theme.NoDisplay" }),
      "intent-filter": [{ action: [named("android.intent.action.SEND")], category: [named("android.intent.category.DEFAULT")], data: android.map(type => ({ $: { "android:mimeType": type } })) }],
    });
    return all;
  });
  // The iPhone's extension is a program of its own, so it also says for itself why it reads what Apple asks about. This runs after Expo has made it.
  config = withXcodeProject(config, all => {
    const project = all.modResults, target = project.findTargetKey(extension), file = project.addFile(reasons, project.getFirstProject().firstProject.mainGroup);
    if (!target) throw new Error("expo-sharing has changed: the share extension is not where plugins/share.cjs looks for it.");
    if (!file) return all;
    file.uuid = project.generateUuid();
    project.addToPbxBuildFileSection(file);
    const { buildPhases } = project.pbxNativeTargetSection()[target], phases = project.hash.project.objects.PBXResourcesBuildPhase;
    phases[buildPhases.find(({ value }) => phases[value]).value].files.push({ value: file.uuid, comment: `${file.basename} in Resources` });
    return all;
  });
  return withPlugins(config, [["expo-sharing", { ios: { enabled: true, extensionBundleIdentifier: `${config.ios.bundleIdentifier}.share`, appGroupId: `group.${config.ios.bundleIdentifier}`, activationRule: oneFile } }]]);
};
