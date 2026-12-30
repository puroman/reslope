import { expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import xcode from "xcode";
import plugin from "../app.plugin.cjs";
import share from "../../../plugins/share.cjs";

const config = () => ({ _internal: { projectRoot: join(import.meta.dir, "..", "..", "..") }, name: "Reslope", scheme: "dev.reslope.app", version: "2.1.0", ios: { bundleIdentifier: "dev.reslope.app", buildNumber: "37" } });
const groups = "com.apple.security.application-groups";

async function checkProject(widget: boolean) {
  const root = mkdtempSync(join(tmpdir(), "apple-shortcuts-"));
  try {
    const file = join(root, "project.pbxproj");
    writeFileSync(file, execFileSync("tar", ["-xOf", require.resolve("expo/template.tgz"), "package/ios/HelloWorld.xcodeproj/project.pbxproj"]));
    const app = share(plugin(config(), widget ? { widget: true } : undefined));
    const run = async (name, modResults) => (await app.mods.ios[name]({ ...app, modResults, modRequest: { platformProjectRoot: root } })).modResults;
    await run("dangerous", {});
    expect((await run("infoPlist", {})).ReslopeShortcuts).toBe(widget ? "widget" : "action");
    expect((await run("entitlements", {}))[groups]).toEqual(["group.dev.reslope.app"]);
    const read = () => xcode.project(file).parseSync();
    const first = await run("xcodeproj", read());
    writeFileSync(file, first.writeSync());
    // A second prebuild must keep both extensions and avoid duplicate files.
    const second = await run("xcodeproj", read());
    writeFileSync(file, second.writeSync());
    const project = read(), objects = project.hash.project.objects;
    const target = name => objects.PBXNativeTarget[project.findTargetKey(name)];
    const host = project.getFirstTarget().firstTarget;
    const files = (of, phase) => of.buildPhases.flatMap(({ value }) => objects[phase]?.[value]?.files ?? [])
      .map(({ value }) => objects.PBXFileReference[objects.PBXBuildFile[value].fileRef].path.replaceAll('"', "").split("/").pop());
    const sources = of => files(of, "PBXSourcesBuildPhase");
    expect(sources(host).filter(file => ["OpenArtifact.swift", "ArtifactEntity.swift"].includes(file)).sort()).toEqual(["ArtifactEntity.swift", "OpenArtifact.swift"]);
    expect(sources(host)).not.toContain("ArtifactWidget.swift");
    expect(sources(target("expo-sharing-extension"))).not.toContain("ArtifactEntity.swift");
    const embedded = files(host, "PBXCopyFilesBuildPhase");
    expect(embedded).toContain("expo-sharing-extension.appex");
    const extension = target("ReslopeWidget");
    if (!widget) {
      expect(extension).toBeUndefined();
      expect(embedded).toHaveLength(1);
      return;
    }
    expect(embedded.filter(file => file === "ReslopeWidget.appex")).toHaveLength(1);
    expect(host.dependencies.some(({ value }) => objects.PBXTargetDependency[value].target === project.findTargetKey("ReslopeWidget"))).toBe(true);
    expect(sources(extension).sort()).toEqual(["ArtifactEntity.swift", "ArtifactWidget.swift", "ShortcutStore.swift"]);
    for (const { value } of objects.XCConfigurationList[extension.buildConfigurationList].buildConfigurations) {
      const settings = objects.XCBuildConfiguration[value].buildSettings;
      expect(settings.PRODUCT_BUNDLE_IDENTIFIER.replaceAll('"', "")).toBe("dev.reslope.app.widget");
      expect(settings.IPHONEOS_DEPLOYMENT_TARGET).toBe("17.0");
      expect(String(settings.CURRENT_PROJECT_VERSION)).toBe("37");
      expect(settings.MARKETING_VERSION).toBe("2.1.0");
      expect(settings.TARGETED_DEVICE_FAMILY).toBe('"1,2"');
      expect(settings.APPLICATION_EXTENSION_API_ONLY).toBe("YES");
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

test("action does not provision anything", () => {
  const app = plugin(config(), { widget: false });
  expect(app.ios.entitlements).toBeUndefined();
  expect(app.extra).toBeUndefined();
  expect(() => plugin(config(), { widget: "false" })).toThrow(/boolean/);
  expect(() => plugin({ ...config(), scheme: "other" })).toThrow(/scheme/);
});
test("app.json builds the action by default and opts into the extension only on request", () => {
  const before = process.env.RESLOPE_ARTIFACT_WIDGET;
  try {
    delete process.env.RESLOPE_ARTIFACT_WIDGET;
    expect(plugin(config()).extra).toBeUndefined();
    process.env.RESLOPE_ARTIFACT_WIDGET = "1";
    expect(plugin(config()).extra.eas.build.experimental.ios.appExtensions[0].targetName).toBe("ReslopeWidget");
    expect(plugin(config(), { widget: false }).extra).toBeUndefined();
  } finally {
    if (before === undefined) delete process.env.RESLOPE_ARTIFACT_WIDGET;
    else process.env.RESLOPE_ARTIFACT_WIDGET = before;
  }
});
test("only the explicit widget build adds an EAS extension", () => {
  const app = plugin(config(), { widget: true });
  expect(app.ios.entitlements).toBeUndefined();
  expect(app.extra.eas.build.experimental.ios.appExtensions).toEqual([{
    targetName: "ReslopeWidget", bundleIdentifier: "dev.reslope.app.widget", entitlements: { [groups]: ["group.dev.reslope.app"] },
  }]);
});
test("action coexists with sharing", () => checkProject(false));
test("widget shares only an existing group and embeds exactly once", () => checkProject(true));
test("widget refuses a missing app group", async () => {
  const app = plugin(config(), { widget: true });
  await expect(app.mods.ios.entitlements({ ...app, modRequest: {}, modResults: {} })).rejects.toThrow(/group/);
});
