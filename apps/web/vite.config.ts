import { fileURLToPath } from "node:url";
import { copyFileSync, mkdirSync } from "node:fs";
import platformAssets from "./src/platform-assets.json" with { type: "json" };
import sharp from "sharp";
import { iconPath, shortcutArtwork, shortcutIcons } from "./src/shortcut-icons.ts";
import tailwindcss from "@tailwindcss/vite";
import { build, defineConfig } from "vite";

export default defineConfig(({ isSsrBuild }) => ({
  base: "./",
  plugins: isSsrBuild ? [] : [tailwindcss(), {
    name: "platform-assets",
    async closeBundle() {
      // A cold shortcut cannot import chunks from the network. Embed one standalone reader in its worker.
      await build({ configFile: false, build: { outDir: "dist/client", emptyOutDir: false, lib: {
        entry: "src/launch-unlock.ts", formats: ["iife"], name: "offlineReader", fileName: () => "launch-unlock.js",
      } } });
      const root = new URL("../../", import.meta.url);
      const destination = new URL("./dist/client/" + platformAssets.directory + "/", import.meta.url);
      for (const icon of shortcutIcons) for (const size of [192, 512] as const) {
        const output = new URL(iconPath(icon, size).slice(1), destination);
        mkdirSync(new URL(".", output), { recursive: true });
        await sharp(Buffer.from(shortcutArtwork(icon, size))).png().toFile(fileURLToPath(output));
      }
      for (const [path, asset] of Object.entries(platformAssets.files)) {
        const output = new URL(path.slice(1), destination);
        mkdirSync(new URL(".", output), { recursive: true });
        copyFileSync(new URL(asset.source, root), output);
      }
    },
  }],
  build: {
    license: !isSsrBuild && { fileName: "licenses.json" },
    outDir: isSsrBuild ? "dist/server" : "dist/client",
    manifest: !isSsrBuild,
    rolldownOptions: { input: isSsrBuild ? { "entry.server": "src/entry.server.tsx", "site-worker": "../../packages/sites/src/worker.ts" } : "src/entry.client.tsx" },
  },
  ssr: { noExternal: ["@reslope/sites", "@reslope/artifact-host", "@reslope/client", "@reslope/contracts", "@reslope/ui"] },
}));
