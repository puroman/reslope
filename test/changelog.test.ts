import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, onTestFinished } from "vitest";
import { check, release, setVersion } from "../scripts/changelog.mjs";

const read = (path: string) => readFileSync(path, "utf8");

it("describes the current version, and every place names the same one", () => {
  const { version } = JSON.parse(read("package.json"));
  expect(read("CHANGELOG.md").match(/^## (\d\S*) \(\d{4}-\d{2}-\d{2}\)$/m)?.[1]).toBe(version);
  expect(JSON.parse(read("cli/package.json")).version).toBe(version);
  for (const path of ["scripts/migration/openapi.mjs", "src/lib/mcp/server.ts"]) expect(read(path), path).toContain(`version: "${version}"`);
});

it("sets the next version in every place, or in none", () => {
  const root = mkdtempSync(join(tmpdir(), "version-"));
  onTestFinished(() => rmSync(root, { recursive: true }));
  writeFileSync(join(root, "package.json"), '{ "version": "0.1.0", "other": "10.1.0" }');
  writeFileSync(join(root, "a.md"), "Install reslope_0.1.0_amd64.deb");
  writeFileSync(join(root, "b.md"), "Nothing");
  const both = () => ["package.json", "a.md"].map(name => readFileSync(join(root, name), "utf8")).join("\n"), before = both();
  expect(() => setVersion(root, "0.2.0", ["package.json", "a.md", "b.md"])).toThrow("b.md does not name 0.1.0");
  expect(both()).toBe(before);
  setVersion(root, "0.2.0", ["package.json", "a.md"]);
  expect(both()).toBe('{ "version": "0.2.0", "other": "10.1.0" }\nInstall reslope_0.2.0_amd64.deb');
});

describe("entries for the next release", () => {
  const old = "# Changelog\n\nIntro.\n\n## 0.1.0 (2026-01-01)\n\nFirst.\n";
  function project(files: Record<string, string>, log = old) {
    const root = mkdtempSync(join(tmpdir(), "changelog-"));
    onTestFinished(() => rmSync(root, { recursive: true }));
    mkdirSync(join(root, "changelog"));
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
