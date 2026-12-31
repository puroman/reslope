import sharp from "sharp";
import { shortcutArtwork, shortcutIcons } from "./src/shortcut-icons.ts";
import { fileURLToPath } from "node:url";
import { previewLoadTrackerScript } from "@reslope/ui/comments/preview-load";
import { THEME_INIT_SCRIPT } from "@reslope/ui/theme";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig, type Plugin } from "vite";

const at = (path: string) => fileURLToPath(new URL(path, import.meta.url));
const desktop = at("src/desktop/");
/** Modules that need the web server or another host, and what the desktop app has in their place. */
const replacements = new Map([
  [at("src/document.tsx"), desktop + "document.tsx"],
  [at("src/browser-analytics.tsx"), desktop + "browser-analytics.tsx"],
  [at("src/agent-page.tsx"), desktop + "agent-page.tsx"],
  [at("src/approval.tsx"), desktop + "approval.tsx"],
  [at("src/device-approval.tsx"), desktop + "device-approval.tsx"],
  [at("src/passcode-submit.ts"), desktop + "passcode-submit.ts"],
  [at("src/moves.ts"), desktop + "moves.tsx"],
  [at("src/sidebar-controls.tsx"), desktop + "sidebar-controls.tsx"],
  [at("src/reader-group.tsx"), desktop + "reader-group.tsx"],
  [at("../../packages/ui/comments/draft-storage.ts"), desktop + "draft-storage.ts"],
  [at("../../packages/ui/comments/reader-actions.tsx"), desktop + "reader-actions.tsx"],
  [at("../../packages/contracts/src/instance.ts"), desktop + "instance.ts"],
  [at("../../packages/ui/reader/new-tabs.ts"), desktop + "new-tabs.ts"],
  [at("../../packages/ui/sharing/only-here.ts"), desktop + "only-here.ts"],
  [at("../../packages/ui/sharing/share-panel.tsx"), desktop + "share-panel.tsx"],
  [at("../../packages/ui/user-avatar.tsx"), desktop + "user-avatar.tsx"],
  [at("../../packages/ui/account/switch-account.ts"), desktop + "switch-account.ts"],
]);

const emojiPictures = "https://cdn.jsdelivr.net/npm/";

function desktopModules(): Plugin {
  const unused = new Set(replacements.keys());
  return {
    name: "desktop-modules",
    enforce: "pre",
    async resolveId(source, importer, options) {
      if (source === "virtual:page-start") return "\0page-start";
      if (!importer || importer.startsWith(desktop)) return;
      const original = (await this.resolve(source, importer, { ...options, skipSelf: true }))?.id;
      if (!original || !replacements.has(original)) return;
      unused.delete(original);
      return replacements.get(original);
    },
    load(id) {
      if (id === "\0page-start") return { code: THEME_INIT_SCRIPT + "\n" + previewLoadTrackerScript, moduleSideEffects: true };
    },
    // The emoji picker can also draw emoji as pictures from a CDN. The interface uses the font, so those addresses go.
    transform(code, id) {
      if (!id.includes("/node_modules/emoji-picker-react/") || !code.includes(emojiPictures)) return;
      return { code: code.replaceAll(emojiPictures, ""), map: null };
    },
    buildEnd(error) {
      if (!error && unused.size) this.error("Nothing imports " + [...unused].join(", "));
    },
  };
}

/** The interface that the desktop app ships and loads from its own files. */
export default defineConfig({
  root: desktop,
  base: "./",
  publicDir: false,
  define: { "import.meta.env.VITE_DESKTOP": "true" },
  plugins: [desktopModules(), tailwindcss(), {
    name: "shortcut-icons",
    async generateBundle() {
      for (const icon of shortcutIcons) {
        const source = await sharp(Buffer.from(shortcutArtwork(icon, 512))).png().toBuffer();
        this.emitFile({ type: "asset", fileName: "assets/shortcut-" + icon + "-512.png", source });
      }
    },
  }],
  build: {
    license: { fileName: "licenses.json" },
    outDir: at("dist/desktop"),
    emptyOutDir: true,
    rolldownOptions: { input: desktop + "index.html" },
    // Chromium preloads modules itself, and the page may fetch only from the server's API.
    modulePreload: { polyfill: false },
  },
});
