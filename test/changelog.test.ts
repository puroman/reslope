import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, onTestFinished } from "vitest";
import { check, release } from "../scripts/changelog.mjs";

const read = (path: string) => readFileSync(path, "utf8");

it("describes the current version, and every place names the same one", () => {
  const { version } = JSON.parse(read("package.json"));
  expect(read("CHANGELOG.md").match(/^## (\d\S*) \(\d{4}-\d{2}-\d{2}\)$/m)?.[1]).toBe(version);
  const cli = JSON.parse(read("cli/package.json"));
  expect(cli.version).toBe(version);
  expect(JSON.parse(read("server.json"))).toMatchObject({
    name: cli.mcpName, version,
    packages: [{ identifier: cli.name, version, registryType: "npm", transport: { type: "stdio" }, packageArguments: [{ value: "mcp" }] }],
  });
  for (const path of ["scripts/migration/openapi.mjs", "src/lib/mcp/server.ts"]) expect(read(path), path).toContain(`version: "${version}"`);
});

describe("entries for the next release", () => {
  const old = "# Changelog\n\nIntro.\n\n## 0.1.0 (2026-01-01)\n\nFirst.\n";
  function project(files: Record<string, string>, log = old) {
    const root = mkdtempSync(join(tmpdir(), "changelog-"));
    onTestFinished(() => rmSync(root, { recursive: true }));
    mkdirSync(join(root, "changelog"));
    mkdirSync(join(root, "cli"));
    for (const file of ["package.json", "cli/package.json", "server.json"]) {
      writeFileSync(join(root, file), read(file));
    }
    writeFileSync(join(root, "CHANGELOG.md"), log);
    for (const [name, text] of Object.entries({ "README.md": "# How\n", ...files })) writeFileSync(join(root, "changelog", name), text);
    return root;
  }

  it("join into one section, breaking changes first, and leave the released ones alone", () => {
    const root = project({ "b.md": "### Added\n\n- B.\n", "a.md": "### Added\n\n- A.\n\n  ```sh\n# Run it\n  ```\n", "c.md": "### Fixed\n\n- C.\n", "d.md": "### Breaking changes\n\n- D.\n",
      "e.md": "### Upgrade steps\n\nBack up.\n", "f.md": "### Upgrade steps\n\n- F.\n" });
    release(root, "0.2.0", "2026-02-02", "Second.");
    expect(readFileSync(join(root, "CHANGELOG.md"), "utf8")).toBe(old.replace("## 0.1.0", () =>
      "## 0.2.0 (2026-02-02)\n\nSecond.\n\n### Breaking changes\n\n- D.\n\n### Added\n\n- A.\n\n  ```sh\n# Run it\n  ```\n- B.\n\n### Fixed\n\n- C.\n\n### Upgrade steps\n\nBack up.\n\n- F.\n\n## 0.1.0"));
    for (const file of ["package.json", "cli/package.json", "server.json"]) {
      expect(JSON.parse(read(join(root, file))).version).toBe("0.2.0");
    }
    expect(JSON.parse(read(join(root, "server.json"))).packages[0].version).toBe("0.2.0");
    expect(readdirSync(join(root, "changelog"))).toEqual(["README.md"]);
  });

  it.each([
    ["an unknown section", { "a.md": "### News\n\n- A.\n" }, old],
    ["no text", { "a.md": "### Added\n\n" }, old],
    ["a second section", { "a.md": "### Added\n\n- A.\n\n### Fixed\n\n- B.\n" }, old],
    ["a hidden file", { ".a.md": "- A.\n" }, old],
    ["another kind of file", { "a.txt": "### Added\n\n- A.\n" }, old],
    ["a line under Unreleased", {}, old.replace("## 0.1.0", "## Unreleased\n\n- A.\n\n## 0.1.0")],
  ])("are refused with %s, and nothing changes", (_, files, log) => {
    const root = project(files, log);
    expect(() => check(root)).toThrow(/changelog\//);
    expect(() => release(root, "0.2.0", "2026-02-02", "Second.")).toThrow();
    expect(readFileSync(join(root, "CHANGELOG.md"), "utf8")).toBe(log);
  });

  it("need a version, a date and a summary, once", () => {
    const root = project({ "a.md": "### Added\n\n- A.\n" });
    expect(() => release(root, "0.2.0", "2026-02-02")).toThrow(/Usage/);
    expect(() => release(root, "0.1.0", "2026-02-02", "Again.")).toThrow(/already/);
    expect(() => release(project({}), "0.2.0", "2026-02-02", "Empty.")).toThrow(/no entries/);
  });
});
