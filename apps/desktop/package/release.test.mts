/** The parts of the release workflow that can be tried without GitHub, and its rules. */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { after, it } from "node:test";
import { check, files, gather } from "./release.mjs";
import { takeSecrets } from "./release-mac.mjs";

const work = mkdtempSync(join(tmpdir(), "reslope-")), root = resolve(import.meta.dirname, "../../..");
after(() => rmSync(work, { recursive: true, force: true }));

it("takes a tag only for the version of its code", () => {
  writeFileSync(join(work, "package.json"), `{ "version": "0.4.0" }`);
  assert.equal(check("v0.4.0", work), "0.4.0");
  assert.throws(() => check("v0.3.9", work), /has the version 0\.4\.0/);
  assert.throws(() => check("0.4.0", work), /has the version 0\.4\.0/);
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

it("signs nothing without all five secrets, and hands them to no other program", () => {
  const env: Record<string, string | undefined> = { PATH: "/bin", DESKTOP_CERT_P12: "1", DESKTOP_CERT_PASSWORD: " ", NOTARY_KEY_P8: "3", NOTARY_KEY_ID: "4" };
  assert.throws(() => takeSecrets({ ...env }), /^Error: The environment desktop-release has no DESKTOP_CERT_PASSWORD, no NOTARY_ISSUER_ID\. /);
  Object.assign(env, { DESKTOP_CERT_PASSWORD: "2", NOTARY_ISSUER_ID: "5" });
  assert.deepEqual(takeSecrets(env), ["1", "2", "3", "4", "5"]);
  assert.deepEqual(env, { PATH: "/bin" });
});

it("builds a release with free computers and pinned actions, and gives the secrets only to the step that signs", () => {
  type Step = { uses?: string; run?: string; env?: Record<string, string>; with?: { name?: string; pattern?: string } };
  type Job = { uses?: string; needs?: string | string[]; permissions?: unknown; environment?: unknown; secrets?: unknown; steps?: Step[] };
  type Workflow = { on: Record<string, unknown>; permissions: unknown; jobs: Record<string, Job> };
  const secrets = ["DESKTOP_CERT_P12", "DESKTOP_CERT_PASSWORD", "NOTARY_KEY_P8", "NOTARY_KEY_ID", "NOTARY_ISSUER_ID"];
  for (const name of ["desktop-release.yml", "desktop-postgres.yml", "desktop-mac.yml"]) {
    const text = readFileSync(join(root, ".github/workflows", name), "utf8"), { on, permissions, jobs } = Bun.YAML.parse(text) as Workflow, release = name === "desktop-release.yml";
    if (release) {
      assert.deepEqual(Object.keys(on).sort(), ["push", "workflow_dispatch"]);
      assert.deepEqual(on.push, { tags: ["v*"] });
      // What was tried and signed goes into the draft, and the app without a developer does not.
      assert.deepEqual([jobs.gather.needs, jobs.draft.needs], [["check", "build", "sign"], ["check", "gather"]]);
      assert.equal(jobs.gather.steps!.find(({ uses }) => uses?.includes("download-artifact"))!.with!.pattern, "installers-*");
      assert.equal(jobs.sign.steps!.find(({ uses }) => uses?.includes("download-artifact"))!.with!.name, "unsigned-macOS-ARM64");
    }
    assert.deepEqual(permissions, { contents: "read" }, name);
    assert.doesNotMatch(text, /pull_request_target|self-hosted/, name);
    // Each secret once, by its name, in one step of one job. GitHub gives them only to a job in the environment.
    assert.deepEqual([...text.matchAll(/\bsecrets\b[^\s}]*/g)].map(([word]) => word), release ? secrets.map(secret => "secrets." + secret) : [], name);
    for (const [image, digest] of text.matchAll(/\bubuntu:[\w.]+(@sha256:[0-9a-f]{64})?/g)) assert.ok(digest, `${name}: ${image}`);
    for (const [runner] of text.matchAll(/\b(ubuntu|macos|windows)-[\w.-]+/g)) assert.ok(["ubuntu-24.04", "ubuntu-24.04-arm", "macos-15"].includes(runner), `${name}: ${runner}`);
    for (const [title, job] of Object.entries(jobs)) {
      // Only the last job may write, and it runs nothing from the repository.
      const writes = release && title === "draft", signs = release && title === "sign";
      assert.deepEqual(job.permissions, writes ? { contents: "write" } : undefined, title);
      if (writes) assert.ok(!job.steps!.some(({ uses, run }) => uses?.includes("checkout") || run?.includes("bun ")), title);
      assert.equal(job.environment, signs ? "desktop-release" : undefined, title);
      if (signs) {
        const [step, ...others] = job.steps!.filter(({ env }) => env);
        assert.deepEqual(others, []);
        assert.deepEqual(step.env, Object.fromEntries(secrets.map(secret => [secret, `\${{ secrets.${secret} }}`])));
        assert.equal(step.run, "bun apps/desktop/package/release-mac.mjs unsigned/*.zip signed");
      }
      for (const { uses } of [job, ...job.steps ?? []]) if (uses) assert.match(uses, /^\.\/|@[0-9a-f]{40}$/, title);
      // A shell would run what somebody has typed there, or what a tag is called.
      for (const { run } of job.steps ?? []) assert.doesNotMatch(run ?? "", /\$\{\{[^}]*\b(inputs|ref_name|secrets)\b/, title);
    }
  }
});
