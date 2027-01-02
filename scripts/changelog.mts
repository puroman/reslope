#!/usr/bin/env bun
// Joins the files in changelog/ into a new section of CHANGELOG.md and deletes them. `--check` only reads.
// Stopped half way? `git restore CHANGELOG.md changelog package.json cli/package.json server.json` and run it again.
import { readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { syncRelease } from "./release-manifests.mjs";

const SECTIONS = ["Breaking changes", "Faster and smaller", "Added", "Changed", "Removed", "Fixed", "Upgrade steps"];
const USAGE = 'Usage: bun run changelog X.Y.Z YYYY-MM-DD "What the release is about."';

function readEntries(root: string) {
  const folder = join(root, "changelog");
  const names = readdirSync(folder).filter(name => name !== "README.md" && name !== ".DS_Store").sort();
  return names.map(name => {
    const [, section, text] = readFileSync(join(folder, name), "utf8").replaceAll("\r\n", "\n").match(/^### (.+)\n\n(\S[^]*)$/) ?? ["", "", ""];
    if (!name.endsWith(".md") || !SECTIONS.includes(section) || /^#{2,3} /m.test(text)) {
      throw new Error(`changelog/${name}: a .md file that starts with "### " and one of ${SECTIONS.join(", ")}, then an empty line and the entry`);
    }
    return { path: join(folder, name), section, text: text.trimEnd() };
  });
}

export function check(root: string) {
  if (/^## Unreleased/m.test(readFileSync(join(root, "CHANGELOG.md"), "utf8"))) {
    throw new Error("CHANGELOG.md: put entries for the next release into changelog/, see changelog/README.md");
  }
  return readEntries(root);
}

export function release(root: string, version?: string, date?: string, summary?: string) {
  if (!/^\d+\.\d+\.\d+$/.test(version ?? "") || !/^\d{4}-\d{2}-\d{2}$/.test(date ?? "") || !summary?.trim()) throw new Error(USAGE);
  const entries = check(root), file = join(root, "CHANGELOG.md"), log = readFileSync(file, "utf8");
  if (!entries.length) throw new Error("changelog/ has no entries");
  if (log.includes(`\n## ${version} (`)) throw new Error(`CHANGELOG.md already has ${version}`);
  const sections = SECTIONS.map(name => ({ name, own: entries.filter(entry => entry.section === name) })).filter(({ own }) => own.length);
  // A list stays one list; paragraphs and numbered steps keep an empty line between them.
  const joined = (own: typeof entries) => own.map(entry => entry.text).join(own.every(entry => entry.text.startsWith("- ")) ? "\n" : "\n\n");
  const parts = [`## ${version} (${date})`, summary.trim(), ...sections.map(({ name, own }) => `### ${name}\n\n${joined(own)}`)];
  const start = log.search(/^## /m);
  syncRelease(root, version);
  writeFileSync(file, log.slice(0, start) + parts.join("\n\n") + "\n\n" + log.slice(start));
  for (const { path } of entries) rmSync(path);
  return entries;
}

if (import.meta.main) {
  const root = resolve(import.meta.dirname, ".."), args = process.argv.slice(2);
  try {
    const count = (args[0] === "--check" ? check(root) : release(root, ...args)).length;
    console.log(`${count} changelog ${count === 1 ? "entry" : "entries"}`);
  } catch (error) { console.error(error instanceof Error ? error.message : error); process.exit(1); }
}
