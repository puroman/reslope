import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

const read = (path: string) => readFileSync(path, "utf8");

it("describes the current version, and every place names the same one", () => {
  const { version } = JSON.parse(read("package.json"));
  expect(read("CHANGELOG.md").match(/^## (\d\S*) \(\d{4}-\d{2}-\d{2}\)$/m)?.[1]).toBe(version);
  expect(JSON.parse(read("cli/package.json")).version).toBe(version);
  for (const path of ["scripts/migration/openapi.mjs", "src/lib/mcp/server.ts"]) expect(read(path), path).toContain(`version: "${version}"`);
});
