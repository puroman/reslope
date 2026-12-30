const { withEntitlementsPlist, withInfoPlist, withXcodeProject } = require("expo/config-plugins");

const root = "../modules/apple-shortcuts";
const name = "ReslopeWidget", bundleIdentifier = "dev.reslope.app.widget";
const groups = "com.apple.security.application-groups", group = "group.dev.reslope.app";

function addWidget(project, config) {
  const objects = project.hash.project.objects;
  let id = project.findTargetKey(name);
  if (!id) {
    // xcode only writes dependencies if these sections already exist.
    objects.PBXTargetDependency ??= {};
    objects.PBXContainerItemProxy ??= {};
    const target = project.addTarget(name, "app_extension", name, bundleIdentifier);
    id = target.uuid;
    target.pbxNativeTarget.name = name;
    project.addBuildPhase([], "PBXSourcesBuildPhase", "Sources", id);
    project.addBuildPhase([], "PBXFrameworksBuildPhase", "Frameworks", id);
    project.addBuildPhase([], "PBXResourcesBuildPhase", "Resources", id);
    const main = project.getFirstProject().firstProject.mainGroup;
    project.addSourceFile(`${root}/targets/ArtifactWidget.swift`, { target: id }, main);
    project.addSourceFile(`${root}/ios/ShortcutStore.swift`, { target: id }, main);
    // Share the file reference with the app but keep separate build entries.
    const entity = project.hasFile(`${root}/targets/ArtifactEntity.swift`);
    const fileRef = Object.keys(objects.PBXFileReference).find(key => objects.PBXFileReference[key] === entity);
    const file = { fileRef, basename: "ArtifactEntity.swift", group: "Sources", target: id, uuid: project.generateUuid() };
    project.addToPbxBuildFileSection(file);
    project.addToPbxSourcesBuildPhase(file);
  }

  const list = objects.PBXNativeTarget[id].buildConfigurationList;
  for (const { value } of objects.XCConfigurationList[list].buildConfigurations) {
    const settings = objects.XCBuildConfiguration[value].buildSettings;
    if (settings.PRODUCT_BUNDLE_IDENTIFIER?.replaceAll('"', "") !== bundleIdentifier) {
      throw new Error("ReslopeWidget already exists with a different bundle identifier.");
    }
    Object.assign(settings, {
      APPLICATION_EXTENSION_API_ONLY: "YES",
      CODE_SIGN_ENTITLEMENTS: `"${root}/targets/ReslopeWidget.entitlements"`,
      CODE_SIGN_STYLE: "Automatic",
      CURRENT_PROJECT_VERSION: config.ios.buildNumber ?? "1",
      INFOPLIST_FILE: `"${root}/targets/Info.plist"`,
      IPHONEOS_DEPLOYMENT_TARGET: "17.0",
      MARKETING_VERSION: config.version ?? "1.0",
      SWIFT_ACTIVE_COMPILATION_CONDITIONS: '"$(inherited) RESLOPE_WIDGET"',
      SWIFT_VERSION: "5.0",
      TARGETED_DEVICE_FAMILY: '"1,2"',
    });
    if (config.ios.appleTeamId) settings.DEVELOPMENT_TEAM = config.ios.appleTeamId;
  }
}

module.exports = (config, { widget = process.env.RESLOPE_ARTIFACT_WIDGET === "1" } = {}) => {
  if (typeof widget !== "boolean") throw new Error("The widget option must be a boolean.");
  if (config.scheme !== "dev.reslope.app" || config.ios?.bundleIdentifier !== "dev.reslope.app") {
    throw new Error("Apple shortcuts require the Reslope app scheme and bundle identifier.");
  }
  if (widget) {
    // Declare the new target for EAS only on explicit opt-in. The host must
    // already have the group from the share extension.
    const extra = config.extra ??= {};
    const eas = extra.eas ??= {};
    const build = eas.build ??= {};
    const experimental = build.experimental ??= {};
    const ios = experimental.ios ??= {};
    const extensions = ios.appExtensions ??= [];
    const existing = extensions.find(item => item.targetName === name);
    if (!existing) {
      extensions.push({ targetName: name, bundleIdentifier, entitlements: { [groups]: [group] } });
    } else if (existing.bundleIdentifier !== bundleIdentifier || !existing.entitlements?.[groups]?.includes(group)) {
      throw new Error("ReslopeWidget has a conflicting EAS bundle identifier or app group.");
    }
    config = withEntitlementsPlist(config, all => {
      if (!all.modResults[groups]?.includes(group)) throw new Error(`ReslopeWidget requires the existing ${group} app group. Configure the share plugin after this plugin.`);
      return all;
    });
  }
  config = withInfoPlist(config, all => {
    if (widget && all.modResults.ExpoShareIntoAppGroupId !== group) throw new Error("ReslopeWidget requires the Reslope share extension's app group.");
    all.modResults.ReslopeShortcuts = widget ? "widget" : "action";
    return all;
  });
  return withXcodeProject(config, all => {
    const project = all.modResults, target = project.getFirstTarget().uuid;
    const main = project.getFirstProject().firstProject.mainGroup;
    for (const file of ["ArtifactEntity.swift", "OpenArtifact.swift"]) {
      project.addSourceFile(`${root}/targets/${file}`, { target }, main);
    }
    if (widget) addWidget(project, all);
    else if (project.findTargetKey(name)) throw new Error("Run a clean iOS prebuild to remove the existing ReslopeWidget target.");
    return all;
  });
};
