/* Builds the real app for the frames of the website: the web app, the desktop app and the phone apps, with sample data
   instead of a server. Every file works from a folder without a web server, so each page is one classic script. */
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import tailwindcss from "@tailwindcss/vite";
import { build, type Plugin } from "vite";
import { writePreviews } from "./shared/previews.ts";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "../..");
const at = (path: string) => resolve(root, path);
const web = (path: string) => at("apps/web/src/" + path);

/** Puts one module in the place of another. A replacement that nothing imports any more stops the build. */
function replace(pairs: [string, string][], except?: string): Plugin {
  const modules = new Map(pairs), unused = new Set(modules.keys());
  return {
    name: "replace-modules",
    enforce: "pre",
    async resolveId(source, importer, options) {
      if (!importer || except && importer.startsWith(except)) return;
      const original = (await this.resolve(source, importer, { ...options, skipSelf: true }))?.id.split("?")[0], other = original && modules.get(original);
      if (!other || importer === other) return;
      unused.delete(original);
      return other;
    },
    buildEnd(error) {
      if (!error && unused.size) this.error("Nothing imports " + [...unused].join(", "));
    },
  };
}

/** The emoji picker can also draw emoji as pictures from a CDN. The interface uses the font, so those addresses go. */
const localEmoji: Plugin = {
  name: "local-emoji",
  transform(code, id) {
    if (!id.includes("/node_modules/emoji-picker-react/") || !code.includes("https://cdn.jsdelivr.net/npm/")) return;
    return { code: code.replaceAll("https://cdn.jsdelivr.net/npm/", ""), map: null };
  },
};

/** What React Native and Expo are to the phone apps, in a browser. */
function phone(platform: "ios" | "android"): Plugin {
  const mobileRoot = at("apps/mobile/src");
  const shimsDir = join(here, "phone/shims");

  const exactMap: Record<string, string> = {
    "react-native": join(shimsDir, "react-native.tsx"),
    "expo-router": join(shimsDir, "expo-router.tsx"),
    "expo-router/react-navigation": join(shimsDir, "expo-router.tsx"),
    "@expo/ui": join(shimsDir, "expo-ui.tsx"),
    "@expo/ui/community/segmented-control": join(shimsDir, "expo-ui.tsx"),
    "@expo/ui/swift-ui": join(shimsDir, "expo-ui.tsx"),
    "@expo/ui/jetpack-compose": join(shimsDir, "expo-ui.tsx"),
    "expo": join(shimsDir, "expo-native.tsx"),
    "expo-safe-area-context": join(shimsDir, "expo-native.tsx"),
    "react-native-safe-area-context": join(shimsDir, "expo-native.tsx"),
    "react-native-screens/experimental": join(shimsDir, "expo-native.tsx"),
    "uniwind": join(shimsDir, "expo-native.tsx"),
    "react-native-worklets": join(shimsDir, "expo-native.tsx"),
    "react-native-gesture-handler": join(shimsDir, "expo-native.tsx"),
    "react-native-webview": join(shimsDir, "expo-native.tsx"),
    "expo-asset": join(shimsDir, "expo-native.tsx"),
  };

  return {
    name: `phone-${platform}`,
    enforce: "pre",
    async resolveId(source, importer, options) {
      // Virtual wrappers for subpaths & default exports
      if (source === "@expo/ui/swift-ui/modifiers") return "\0swift-ui-modifiers";
      if (source === "@expo/ui/jetpack-compose/modifiers") return "\0compose-modifiers";
      if (source === "react-native-svg") return "\0svg";
      if (source === "react-native-reanimated") return "\0reanimated";
      if (source === "react-native-gesture-handler/ReanimatedSwipeable") return "\0swipeable";
      if (source === "expo-status-bar") return "\0expo-status-bar";
      if (source === "expo-navigation-bar") return "\0expo-navigation-bar";
      if (source === "expo-constants") return "\0expo-constants";
      if (source === "expo-system-ui") return "\0expo-system-ui";
      if (source === "expo-web-browser") return "\0expo-web-browser";
      if (source === "expo-intent-launcher") return "\0expo-intent-launcher";
      if (source === "expo-crypto") return "\0expo-crypto";
      if (source === "expo-secure-store") return "\0expo-secure-store";
      if (source === "expo-file-system") return "\0expo-file-system";
      if (source === "expo/fetch") return "\0expo-fetch";
      if (source.startsWith("@expo/material-symbols/")) return at(source.replace("@expo/material-symbols/", "node_modules/@expo/material-symbols/icons/"));

      if (exactMap[source]) {
        if (importer && importer.startsWith(shimsDir) && source === "react-native") return;
        return exactMap[source];
      }

      // Resolve @/ inside apps/mobile/src/
      if (source.startsWith("@/")) {
        const rel = source.slice(2);
        const base = join(mobileRoot, rel);
        const candidates = platform === "android"
          ? [`${base}.android.tsx`, `${base}.android.ts`, `${base}.tsx`, `${base}.ts`, `${base}/index.android.tsx`, `${base}/index.tsx`, `${base}/index.ts`, `${base}.json`]
          : [`${base}.ios.tsx`, `${base}.ios.ts`, `${base}.tsx`, `${base}.ts`, `${base}/index.tsx`, `${base}/index.ts`, `${base}.json`];
        for (const c of candidates) {
          if (existsSync(c)) return c;
        }
      }

      // Relative imports inside apps/mobile/src/ on Android prefer .android.tsx/.android.ts
      if (platform === "android" && importer && importer.startsWith(mobileRoot) && source.startsWith(".")) {
        const base = resolve(dirname(importer), source);
        for (const ext of [".android.tsx", ".android.ts"]) {
          const candidate = base.replace(/\.(tsx?|mjs)$/, "") + ext;
          if (existsSync(candidate) && candidate !== importer) return candidate;
        }
      }
      return;
    },
    // Expo's own build does the same: an icon's file is there with the app and does not come later.
    transform(code, id) {
      if (!id.endsWith("/parts/icons.ts")) return;
      const files = [...new Set(code.match(/(?<=import\()"@expo\/material-symbols\/[^"]+"(?=\))/g))];
      return files.map((file, i) => `import * as file${i} from ${file};\n`).join("") + code.replace(/import\(("[^"]+")\)/g, (_, file) => "file" + files.indexOf(file));
    },
    load(id) {
      const uiPath = JSON.stringify(join(shimsDir, "expo-ui.tsx"));
      const natPath = JSON.stringify(join(shimsDir, "expo-native.tsx"));
      if (id === "\0swift-ui-modifiers") return `import { swiftUiModifiers as m } from ${uiPath}; export const { accessibilityAddTraits, accessibilityElement, accessibilityHidden, accessibilityHint, accessibilityLabel, background, buttonBorderShape, buttonStyle, contentShape, controlSize, disabled, font, foregroundStyle, frame, glassEffect, ignoreSafeArea, labelStyle, lineLimit, listRowBackground, listRowInsets, menuOrder, menuStyle, multilineTextAlignment, offset, padding, pickerStyle, presentationBackground, presentationBackgroundInteraction, presentationDetents, presentationDragIndicator, scrollContentBackground, scrollEdgeEffectStyle, shapes, tag, tint } = m;`;
      if (id === "\0compose-modifiers") return `import { composeModifiers as m } from ${uiPath}; export const { animateContentSize, fillMaxHeight, fillMaxSize, fillMaxWidth, height, width, size, padding, clickable, toggleable, background, clip, weight, verticalScroll, testID, semantics, IntrinsicSize, Shapes } = m;`;
      if (id === "\0svg") return 'export default "svg"; export const Path = "path";';
      if (id === "\0reanimated") return `export { ReanimatedDefault as default, useSharedValue, useDerivedValue, useAnimatedStyle, withTiming, withSpring, interpolate, FadeIn, FadeOut, FadeInDown, FadeOutDown, Keyframe, ReduceMotion, useReducedMotion } from ${natPath};`;
      if (id === "\0swipeable") return `export { ReanimatedSwipeable as default } from ${natPath};`;
      if (id === "\0expo-status-bar") return `export { StatusBarExpo as StatusBar } from ${natPath};`;
      if (id === "\0expo-navigation-bar") return `export { NavigationBarExpo as NavigationBar } from ${natPath};`;
      if (id === "\0expo-constants") return `export { ConstantsDefault as default } from ${natPath};`;
      if (id === "\0expo-system-ui") return `export { setBackgroundColorAsync } from ${natPath};`;
      if (id === "\0expo-web-browser") return `export { openAuthSessionAsync, openBrowserAsync, dismissBrowser } from ${natPath};`;
      if (id === "\0expo-intent-launcher") return `export { startActivityAsync } from ${natPath};`;
      if (id === "\0expo-crypto") return `export { CryptoDigestAlgorithm, digest, getRandomValues, randomUUID } from ${natPath};`;
      if (id === "\0expo-secure-store") return `import { SecureStore } from ${natPath}; export const { AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY, getItemAsync, setItemAsync, deleteItemAsync } = SecureStore;`;
      if (id === "\0expo-file-system") return `import { FileSystem } from ${natPath}; export const { FileMode, Paths, Directory, File } = FileSystem;`;
      if (id === "\0expo-fetch") return `export { expoFetch as fetch } from ${natPath};`;
      if (id.endsWith(".xml")) return { code: `export const path = ${JSON.stringify(/pathData="([^"]+)"/.exec(readFileSync(id, "utf8"))![1])};`, moduleType: "js" };
    },
  };
}

/** The drawings that the desktop app's own page uses, as listed in apps/desktop/build.mjs. */
async function desktopIcons() {
  const names = /const icons = \[([^\]]+)\]/.exec(readFileSync(at("apps/desktop/build.mjs"), "utf8"))?.[1].match(/[a-z\d-]+/g);
  if (!names) throw new Error("apps/desktop/build.mjs has no list of icons");
  return Object.fromEntries(await Promise.all(names.map(async name => [name, (await import(at(`node_modules/lucide-react/dist/esm/icons/${name}.mjs`))).__iconData.node])));
}

/** What the parts of the site are made of, for the list of licenses. */
export type License = { name: string; version: string; identifier: string; text: string };

/** One script and one style sheet from one entry. Returns the licenses of what is inside. */
export async function bundle(entry: string, out: string, name: string, plugins: Plugin[] = [], define: Record<string, string> = {}): Promise<License[]> {
  await build({
    configFile: false,
    logLevel: "warn",
    root: here,
    base: "./",
    publicDir: false,
    // The apps ask for their server's address. A page opened from a file has none, so it is the one of the sample server.
    define: { "process.env.NODE_ENV": '"production"', "window.location.origin": '"https://studio.reslope.test"', ...define },
    plugins,
    build: {
      outDir: out,
      emptyOutDir: false,
      cssCodeSplit: false,
      chunkSizeWarningLimit: 8000,
      modulePreload: false,
      license: { fileName: name + ".licenses.json" },
      rolldownOptions: {
        input: entry,
        // Nothing here asks for the address of its module, and "use client" is for servers.
        onLog: (level, log, tell) => { if (log.code !== "EMPTY_IMPORT_META" && log.code !== "MODULE_LEVEL_DIRECTIVE") tell(level, log); },
        output: { format: "iife", codeSplitting: false, entryFileNames: name + ".js", assetFileNames: asset => asset.names.some(each => each.endsWith(".css")) ? name + ".css" : "assets/[name]-[hash][extname]" },
      },
    },
  });
  // Our apps keep the fallback until the next visit if their font is late. A frame has no next visit.
  const styles = join(out, name + ".css");
  if (existsSync(styles)) writeFileSync(styles, readFileSync(styles, "utf8").replaceAll("font-display:optional", "font-display:swap"));
  const list = join(out, name + ".licenses.json"), licenses = JSON.parse(readFileSync(list, "utf8")) as License[];
  rmSync(list);
  return licenses;
}

const html = (name: string, title: string, attributes = "") => `<!doctype html>
<html lang="en"${attributes}>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>${title}</title>
<link rel="stylesheet" href="./${name}.css">
<div id="app"></div>
<script src="./${name}.js"></script>
</html>
`;

/** Writes the four apps into `out`. */
export async function buildApps(out: string): Promise<License[]> {
  mkdirSync(out, { recursive: true });
  writePreviews(join(out, "previews"));
  const shared = (path: string) => join(here, "shared", path), desktop = web("desktop/");
  const paths: [string, string] = [web("paths.ts"), shared("web-paths.ts")];
  const licenses: License[] = [];
  const page = async (name: string, title: string, entry: string, plugins: Plugin[], define?: Record<string, string>, attributes?: string) => {
    console.log("Building app/" + name + ".html");
    licenses.push(...await bundle(join(here, entry), out, name, plugins, define));
    writeFileSync(join(out, name + ".html"), html(name, title, attributes));
  };

  await page("web", "Reslope", "web/main.tsx", [replace([[web("document.tsx"), web("desktop/document.tsx")], paths]), ...tailwindcss(), localEmoji]);
  // The same modules as in apps/web/vite.desktop.config.ts. Five of them ask Electron, and here a message to the window does it.
  await page("desktop-page", "Reslope for macOS", "desktop/page.tsx", [replace([
    ...["document.tsx", "browser-analytics.tsx", "agent-page.tsx", "approval.tsx", "device-approval.tsx", "passcode-submit.ts", "sidebar-controls.tsx", "reader-bar.tsx"]
      .map((file): [string, string] => [web(file), web("desktop/" + file)]),
    [web("moves.ts"), shared("desktop-moves.tsx")],
    paths,
    [at("packages/ui/comments/draft-storage.ts"), web("desktop/draft-storage.ts")],
    [at("packages/contracts/src/instance.ts"), web("desktop/instance.ts")],
    [at("packages/ui/reader/new-tabs.ts"), web("desktop/new-tabs.ts")],
    [at("packages/ui/sharing/only-here.ts"), shared("desktop-only-here.ts")],
    [at("packages/ui/sharing/share-panel.tsx"), web("desktop/share-panel.tsx")],
    [at("packages/ui/user-avatar.tsx"), web("desktop/user-avatar.tsx")],
    [at("packages/ui/account/switch-account.ts"), shared("desktop-switch.ts")],
  ], desktop), ...tailwindcss(), localEmoji], { "import.meta.env.VITE_DESKTOP": "true" },
    // As in apps/web/src/desktop/index.html. With it, the bar of the page leaves room for the buttons of the window.
    ` data-window="mac"`);

  const font = at("node_modules/inter-ui/variable/InterVariable.woff2");
  await page("desktop", "Reslope for macOS", "desktop/window.ts", [{
    name: "desktop-font", enforce: "pre",
    resolveId: source => /^(?:\.\/)?InterVariable\.woff2$/.test(source) ? font : undefined,
  }], { ICONS: JSON.stringify(await desktopIcons()) });
  copyFileSync(font, join(out, "InterVariable.woff2"));

  for (const platform of ["ios", "android"] as const) await page(platform, platform === "ios" ? "Reslope on iPhone" : "Reslope on Android", "phone/main.tsx",
    [phone(platform), ...tailwindcss()], { __MOBILE_PLATFORM__: JSON.stringify(platform), __DEV__: "false" }, ` data-platform="${platform}"`);
  return licenses;
}

if (import.meta.main) await buildApps(resolve(process.argv[2] ?? join(here, "../dist/app")));
