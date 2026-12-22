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
    css: { include: [/\.css\?raw(?:$|&)/] },
    include: ["test/**/*.test.ts"],
    setupFiles: ["./test/setup.ts"],
    fileParallelism: false,
    maxWorkers: 1,
    sequence: { concurrent: false },
    testTimeout: 60_000,
  },
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
    },
  },
});
