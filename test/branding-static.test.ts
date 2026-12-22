import { expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";

it("ships /favicon.ico as a real ICO", () => {
  const ico = readFileSync("public/favicon.ico");
  expect([...ico.subarray(0, 4)]).toEqual([0, 0, 1, 0]);
  expect(ico.readUInt16LE(4)).toBeGreaterThanOrEqual(1);
});

it("keeps old command and tool names out of the public interfaces", () => {
  const result = spawnSync("git", ["grep", "-niE", "artifact[-_ ]site", "--", "src", "packages", "apps", "skills", "cli/src", "cli/README.md", "cli/package.json"], { encoding: "utf8" });
  expect(result.stdout.trim()).toBe("");
  expect(result.status).toBe(1);
}, 15_000);
