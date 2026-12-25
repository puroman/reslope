#!/usr/bin/env bun
import { readFileSync, statSync } from "node:fs";
import { dirname, resolve } from "node:path";

function* prose(path) {
  let skip = false;
  for (const line of readFileSync(path, "utf8").split("\n")) {
    if (line.trimStart().startsWith("```")) skip = !skip;
    else if (!skip) yield line;
  }
}

function* references(file) {
  for (const line of prose(file)) {
    for (const [, url] of line.matchAll(/!?\[[^\]]*\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g)) yield url;
    for (const [, url] of line.matchAll(/\b(?:href|src)="([^"]+)"/g)) yield url;
    for (const [, set] of line.matchAll(/\bsrcset="([^"]+)"/g)) {
      for (const entry of set.split(",")) yield entry.trim().split(/\s+/, 1)[0];
    }
  }
}

function* anchors(file) {
  const counts = new Map();
  for (const line of prose(file)) {
    const heading = line.match(/^#{1,6}\s+(.*?)\s*#*\s*$/) ?? line.match(/<h[1-6][^>]*>(.*?)<\/h[1-6]>/);
    if (!heading) continue;
    const key = heading[1].replace(/!\[[^\]]*\]\([^)]*\)/g, "").replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
      .replace(/<[^>]+>/g, "").replace(/`([^`]*)`/g, "$1").replace(/[*_]{1,3}([^*_]+)[*_]{1,3}/g, "$1")
      .trim().toLowerCase().replace(/[^\p{L}\p{N}\p{M}\s_-]/gu, "").replace(/\s/g, "-");
    const index = counts.get(key) ?? 0;
    counts.set(key, index + 1);
    yield index ? key + "-" + index : key;
  }
}

// An entry's links start where CHANGELOG.md is.
const root = resolve(import.meta.dirname, ".."), entries = resolve(root, "changelog");
const folder = file => dirname(file) === entries ? root : dirname(file);
const headings = new Map();
function problem(file, url) {
  const [local, id] = url.split("#");
  const destination = local ? resolve(folder(file), decodeURI(local)) : file;
  const info = statSync(destination, { throwIfNoEntry: false });
  if (!info) return "missing target";
  if (id === undefined) return;
  if (info.isDirectory()) return "anchor on a directory";
  if (!headings.has(destination)) headings.set(destination, new Set(anchors(destination)));
  if (!headings.get(destination).has(id)) return "no heading for anchor";
}

let checked = 0, errors = 0;
const inputs = process.argv.slice(2);
for (const name of inputs.length ? inputs : ["README.md"]) {
  const file = resolve(root, name);
  const before = errors;
  let count = 0;
  for (const href of references(file)) {
    count++;
    if (/^(?:https?|mailto|data):/.test(href)) continue;
    checked++;
    const reason = problem(file, href);
    if (reason) { errors++; console.log("✗ " + name + ": " + reason + " " + href); }
  }
  console.log(errors === before ? "✓" : "✗", name + ":", count, "references");
}
console.log(checked, "relative references checked,", errors, "problem(s)");
process.exitCode = Number(errors > 0);
