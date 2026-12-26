import { defineConfig } from "vitest/config";
import { fileURLToPath } from "node:url";

export default defineConfig({
  plugins: [{
    name: "publication-fixtures",
    enforce: "pre",
    resolveId(id, importer) {
      if (id === "./authorized-commit" && importer?.endsWith("/src/lib/publication-service.ts")) {
        return fileURLToPath(new URL("./test/publication-writer.ts", import.meta.url));
      }
    },
  }],
  test: {
    environment: "node",
    // Bun resolves the CommonJS build of zod, which has no `z` export for Vitest.
    server: { deps: { inline: ["zod"] } },
    css: { include: [/\.css\?raw(?:$|&)/] },
    include: ["test/**/*.test.ts"],
    setupFiles: ["./test/setup.ts"],
    fileParallelism: false,
    maxWorkers: 1,
    sequence: { concurrent: false },
    testTimeout: 60_000,
    // Tests write to the console directly. Otherwise a line in the last moment of a file can fail a run in which every test passed.
    disableConsoleIntercept: true,
  },
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
    },
  },
});
