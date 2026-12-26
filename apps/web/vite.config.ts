import { copyFileSync, mkdirSync } from "node:fs";
import platformAssets from "./src/platform-assets.json" with { type: "json" };
import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "vite";

export default defineConfig(({ isSsrBuild }) => ({
  base: "./",
  plugins: isSsrBuild ? [] : [tailwindcss(), {
    name: "platform-assets",
    closeBundle() {
      const root = new URL("../../", import.meta.url);
      const destination = new URL("./dist/client/" + platformAssets.directory + "/", import.meta.url);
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
    rolldownOptions: { input: isSsrBuild ? undefined : "src/entry.client.tsx" },
  },
  ssr: { noExternal: ["@reslope/artifact-host", "@reslope/client", "@reslope/contracts", "@reslope/ui"] },
}));
