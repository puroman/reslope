/** The parts of the release workflow that can be tried without GitHub, and its rules. */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { after, it } from "node:test";
import { check, files, gather } from "./release.mjs";

const work = mkdtempSync(join(tmpdir(), "reslope-")), root = resolve(import.meta.dirname, "../../..");
after(() => rmSync(work, { recursive: true, force: true }));

it("takes a tag only for the version of its code, with the notes of that version", () => {
  writeFileSync(join(work, "package.json"), `{ "version": "0.4.0" }`);
  writeFileSync(join(work, "CHANGELOG.md"), "# Changelog\n\nIntro.\n\n## 0.4.0 (2027-01-02)\n\nNew.\n\n### Added\n\n- One.\n\n## 0.3.9 (2026-12-25)\n\nOld.\n");
  const { version, notes } = check("v0.4.0", work);
  assert.equal(version, "0.4.0");
  assert.ok(notes.endsWith("\n\nNew.\n\n### Added\n\n- One.\n"), notes);
  assert.throws(() => check("v0.3.9", work), /has the version 0\.4\.0/);
  assert.throws(() => check("0.4.0", work), /has the version 0\.4\.0/);
  writeFileSync(join(work, "package.json"), `{ "version": "0.4.1" }`);
  assert.throws(() => check("v0.4.1", work), /nothing about 0\.4\.1/);
});

it("writes the sums and the list of versions only when every file is there and no other", () => {
  const folder = join(work, "files"), names = files("0.4.0");
  mkdirSync(folder);
  for (const name of names.slice(1)) writeFileSync(join(folder, name), name);
  assert.throws(() => gather("0.4.0", folder), /and not Reslope-0\.4\.0-mac-arm64\.dmg/);
  writeFileSync(join(folder, names[0]), "abc");
  assert.throws(() => gather("0.4.1", folder), /The files are/);
  gather("0.4.0", folder);
  const sums = readFileSync(join(folder, "SHA256SUMS"), "utf8");
  assert.equal(sums.split("\n").length, names.length + 1);
  assert.ok(sums.startsWith("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad  " + names[0] + "\n"), sums);
  const list = JSON.parse(readFileSync(join(folder, "releases.json"), "utf8")), [{ version, updateTo }] = list.releases;
  assert.deepEqual([list.currentRelease, version, updateTo.version], ["0.4.0", "0.4.0", "0.4.0"]);
  // The address of a file in a release. The name is one of those that are there.
  assert.equal(updateTo.url, "https://github.com/puroman/reslope/releases/download/v0.4.0/" + names.find(name => name.endsWith(".zip")));
  assert.throws(() => gather("0.4.0", folder), /SHA256SUMS, .*releases\.json/);
});

it("builds a release with free computers, pinned actions and no secrets, and starts only by hand", () => {
  type Job = { uses?: string; permissions?: unknown; steps?: { uses?: string; run?: string }[] };
  type Workflow = { on: object; permissions: unknown; jobs: Record<string, Job> };
  for (const name of ["desktop-release.yml", "desktop-postgres.yml", "desktop-mac.yml"]) {
    const text = readFileSync(join(root, ".github/workflows", name), "utf8"), { on, permissions, jobs } = Bun.YAML.parse(text) as Workflow, release = name === "desktop-release.yml";
    if (release) assert.deepEqual(Object.keys(on), ["workflow_dispatch"]);
    assert.deepEqual(permissions, { contents: "read" }, name);
    assert.doesNotMatch(text, /\bsecrets\b|pull_request_target|self-hosted/, name);
    for (const [image, digest] of text.matchAll(/\bubuntu:[\w.]+(@sha256:[0-9a-f]{64})?/g)) assert.ok(digest, `${name}: ${image}`);
    for (const [runner] of text.matchAll(/\b(ubuntu|macos|windows)-[\w.-]+/g)) assert.ok(["ubuntu-24.04", "ubuntu-24.04-arm", "macos-15"].includes(runner), `${name}: ${runner}`);
    for (const [title, job] of Object.entries(jobs)) {
      // Only the last job may write, and it runs nothing from the repository.
      const writes = release && title === "draft";
      assert.deepEqual(job.permissions, writes ? { contents: "write" } : undefined, title);
      if (writes) assert.ok(!job.steps!.some(({ uses, run }) => uses?.includes("checkout") || run?.includes("bun ")), title);
      for (const { uses } of [job, ...job.steps ?? []]) if (uses) assert.match(uses, /^\.\/|@[0-9a-f]{40}$/, title);
      // A shell would run what somebody has typed there.
      for (const { run } of job.steps ?? []) assert.doesNotMatch(run ?? "", /\$\{\{[^}]*\binputs\b/, title);
    }
  }
});
