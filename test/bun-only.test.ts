import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

const read = (path: string) => readFileSync(path, "utf8");
const tracked = (...patterns: string[]) => execFileSync("git", ["ls-files", "--", ...patterns], { encoding: "utf8" }).trim().split("\n").filter(Boolean);
const manifests = tracked("package.json", "*/package.json").map(path => ({ path, ...JSON.parse(read(path)) }));

it("uses Bun for development, images and CI outside npm distribution", () => {
  const retired = /(?:^|[\s"'`;&|(])(?:node|npm|npx|yarn|pnpm)(?=\s+[-\w./$"']|"\s*,)|setup-node|\bnode:\d/;
  const commands = [
    ...manifests.flatMap(({ path, scripts = {} }) => Object.entries(scripts).map(([name, command]) => `${path} ${name}: ${command}`)),
    ...tracked("Dockerfile", "Makefile", "docker-compose.yml", "compose", ".github/workflows", "*.sh", "scripts/*.mjs")
      .filter(path => path !== ".github/workflows/publish-cli.yml")
      .flatMap(path => read(path).split("\n").filter(line => !line.trimStart().startsWith("#")).map(line => `${path}: ${line.trim()}`)),
  ];
  expect(commands.filter(line => retired.test(line))).toEqual([]);
  // A package binary names node in its first line, so Bun runs it only when told to.
  expect(commands.filter(line => /(?<!--bun )\b(?:vitest|vite|stylelint|eslint) /.test(line))).toEqual([]);
});

it("keeps retired files and packages out", () => {
  expect(tracked("*package-lock.json", "*yarn.lock", "*pnpm-lock.yaml", ".nvmrc", ".node-version")).toEqual([]);
  const packages = manifests.flatMap(({ dependencies, devDependencies }) => Object.keys({ ...dependencies, ...devDependencies }));
  expect(packages.filter(name => ["@hono/node-server", "esbuild", "tsx", "ts-node"].includes(name))).toEqual([]);
});

it("uses one Bun version everywhere", () => {
  const version = manifests.find(({ path }) => path === "package.json")!.packageManager.replace("bun@", "");
  for (const path of ["Dockerfile", "docker-compose.yml", ".env.example"]) {
    const images = [...read(path).matchAll(/oven\/bun:([\d.]+)/g)].map(([, tag]) => tag);
    expect(images.length, path).toBeGreaterThan(0);
    expect(new Set(images), path).toEqual(new Set([version]));
  }
});

it("limits the linter's threads", () => {
  expect(manifests.find(({ path }) => path === "package.json")!.scripts.lint).toMatch(/^bun lint --threads=\d+ /);
});

it("uses Node for the npm executable so it ignores local Bun config", () => {
  expect(read("cli/bin/reslope.js").split("\n")[0]).toBe("#!/usr/bin/env node");
});
