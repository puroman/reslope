/** The parts of the release workflow that can be tried without GitHub, and its rules. */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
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

it("loads nothing from npm before the secrets are out of the environment", () => {
  // A copy where npm has only the two packages that sign, and each of them says what it sees.
  const copy = join(work, "copy"), desktop = join(copy, "apps/desktop");
  for (const folder of ["package", "parts"]) cpSync(join(root, "apps/desktop", folder), join(desktop, folder), { recursive: true, filter: path => !/\/(dist|licenses)$/.test(path) });
  for (const name of ["notarize", "osx-sign"]) {
    mkdirSync(join(copy, "node_modules/@electron", name), { recursive: true });
    writeFileSync(join(copy, "node_modules/@electron", name, "index.js"), `console.log("${name}", JSON.stringify(process.env).includes("a secret")); export const notarize = 0, sign = 0;`);
  }
  const secrets = Object.fromEntries(["DESKTOP_CERT_P12", "DESKTOP_CERT_PASSWORD", "NOTARY_KEY_P8", "NOTARY_KEY_ID", "NOTARY_ISSUER_ID"].map(name => [name, "a secret"]));
  // It ends there, because the copy has no version.
  const { stdout, stderr } = spawnSync(process.execPath, ["--no-install", join(desktop, "package/release-mac.mjs"), "app.zip", "signed"], { cwd: copy, encoding: "utf8", env: { PATH: "/usr/bin:/bin", GITHUB_ACTIONS: "true", ...secrets } });
  assert.deepEqual(stdout.trim().split("\n").sort(), ["notarize false", "osx-sign false"], stderr);
});

type Step = { id?: string; if?: string; uses?: string; run?: string; env?: Record<string, string>; with?: { name?: string; pattern?: string; ref?: string; path?: string; "retention-days"?: number } };
type Job = { if?: string; uses?: string; needs?: string | string[]; permissions?: unknown; environment?: unknown; secrets?: unknown; steps?: Step[]; outputs?: Record<string, string>; with?: Record<string, string> };
type Workflow = { on: Record<string, unknown>; env: Record<string, string>; permissions: unknown; jobs: Record<string, Job> };

it("hands only encrypted files to readers of public workflow runs, even before signing", () => {
  const uploads: string[] = [], downloads: string[] = [];
  for (const file of ["desktop-postgres.yml", "desktop-release.yml", "desktop-mac.yml"]) {
    const { jobs } = Bun.YAML.parse(readFileSync(join(root, ".github/workflows", file), "utf8")) as Workflow;
    for (const [name, job] of Object.entries(jobs)) {
      const steps = job.steps ?? [];
      for (const [i, step] of steps.entries()) {
        if (step.uses?.startsWith("actions/upload-artifact@")) {
          uploads.push(name);
          assert.equal(step.with!.path, "encrypted/*.gpg", name);
          assert.equal(step.with!["retention-days"], 1);
          const before = steps[i - 1];
          assert.equal(before.if, step.if);
          assert.equal(before.env?.RECIPIENT, "${{ vars.DESKTOP_TRANSFER_PUBLIC_KEY }}");
          assert.match(before.run!, /bash apps\/desktop\/package\/encrypt\.sh /);
          if (file === "desktop-postgres.yml") assert.equal(step.if, "inputs.commit != ''");
        }
        if (step.uses?.startsWith("actions/download-artifact@")) {
          downloads.push(name);
          assert.equal(step.with!.path, "incoming", name);
          assert.deepEqual(steps[i + 1].env, { TRANSFER_KEY: "${{ secrets.DESKTOP_TRANSFER_KEY }}" });
          assert.match(steps[i + 1].run!, /--decrypt/);
        }
      }
    }
  }
  assert.deepEqual(uploads.sort(), ["build", "gather", "sign"]);
  assert.deepEqual(downloads.sort(), ["draft", "gather", "sign"]);
});

it("carries a file between two jobs with a disposable key and stops on missing input", { skip: !Bun.which("gpg") || !Bun.which("gpgconf") || !Bun.which("bash") }, () => {
  const { jobs } = Bun.YAML.parse(readFileSync(join(root, ".github/workflows/desktop-release.yml"), "utf8")) as Workflow;
  const decrypt = jobs.draft.steps!.find(step => step.env?.TRANSFER_KEY)!.run!;
  // GnuPG's agent on macOS needs a short path for its socket.
  const home = mkdtempSync("/tmp/reslope-test."), cwd = join(work, "transfer");
  mkdirSync(cwd);
  const run = (command: string, args: string[], env = {}) => spawnSync(command, args, { cwd, env: { PATH: process.env.PATH, ...env } });
  function gpg(...args: string[]) {
    const result = run("gpg", ["--batch", "--pinentry-mode", "loopback", "--passphrase", "", ...args], { GNUPGHOME: home });
    assert.equal(result.status, 0, result.stderr.toString());
    return result.stdout;
  }
  try {
    gpg("--quick-generate-key", "Reslope transfer test", "future-default", "default", "1d");
    const RECIPIENT = gpg("--armor", "--export").toString(), TRANSFER_KEY = gpg("--export-secret-keys").toString("base64");
    const encrypt = [join(root, "apps/desktop/package/encrypt.sh"), "test.zip"];
    writeFileSync(join(cwd, "test.zip"), "A sample for the release");
    assert.notEqual(run("bash", encrypt).status, 0);
    assert.equal(run("bash", encrypt, { RECIPIENT }).status, 0);
    renameSync(join(cwd, "encrypted"), join(cwd, "incoming"));
    assert.deepEqual(readdirSync(join(cwd, "incoming")), ["test.zip.gpg"]);
    assert.notEqual(run("bash", ["-c", decrypt]).status, 0);
    const result = run("bash", ["-c", decrypt], { TRANSFER_KEY });
    assert.equal(result.status, 0, result.stderr.toString());
    assert.equal(readFileSync(join(cwd, "files/test.zip"), "utf8"), "A sample for the release");
    renameSync(join(cwd, "files"), join(cwd, "restored"));
    writeFileSync(join(cwd, "incoming/test.zip.gpg"), "");
    assert.notEqual(run("bash", ["-c", decrypt], { TRANSFER_KEY }).status, 0);
  } finally {
    run("gpgconf", ["--kill", "gpg-agent"], { GNUPGHOME: home });
    rmSync(home, { recursive: true, force: true });
  }
});

it("rehearses only an explicit request on main and stops before uploading the signed app", () => {
  const { on, env, jobs } = Bun.YAML.parse(readFileSync(join(root, ".github/workflows/desktop-release.yml"), "utf8")) as Workflow;
  const { inputs } = on.workflow_dispatch as { inputs: Record<string, { type: string; required?: boolean; default?: boolean }> };
  assert.equal(inputs.tag.required, false);
  assert.equal(inputs.rehearse.type, "boolean");
  assert.equal(inputs.rehearse.default, false);
  assert.equal(env.TAG, "${{ github.event_name == 'push' && github.ref_name || inputs.tag }}");
  const source = jobs.check.steps!.find(step => step.id === "source")!;
  assert.equal(source.env!.REHEARSE, "${{ inputs.rehearse }}");

  // Run the workflow's own shell with stand-ins. No repository, network or credentials.
  const output = join(work, "source-output");
  const script = `
    git() {
      case "$*" in
        "rev-parse --verify refs/tags/v0.4.1^{commit}") echo tagged ;;
        "merge-base --is-ancestor dispatched origin/main"|"merge-base --is-ancestor tagged origin/main"|"checkout --quiet tagged") ;;
        *) return 1 ;;
      esac
    }
    gh() { echo "$PUBLISHED"; }
    bun() { [ "$*" = "apps/desktop/package/release.mjs check v0.4.1" ]; }
    ${source.run}
  `;
  function run(tag: string, rehearse: boolean, extra: Record<string, string> = {}) {
    writeFileSync(output, "");
    const result = spawnSync("/bin/bash", ["-ec", script], { cwd: work, env: {
      PATH: work, TAG: tag, REHEARSE: String(rehearse), GITHUB_EVENT_NAME: "workflow_dispatch",
      GITHUB_REF: "refs/heads/main", GITHUB_SHA: "dispatched", GITHUB_OUTPUT: output, ...extra,
    } });
    return result.status === 0 ? readFileSync(output, "utf8").trim().split("\n") : null;
  }
  const tag = "v0.4.1", push = { GITHUB_EVENT_NAME: "push", GITHUB_REF: "refs/tags/" + tag };
  assert.deepEqual(run("", true), ["commit=dispatched"]);
  assert.equal(run("", false), null);
  assert.equal(run(tag, true), null);
  assert.equal(run("", true, { GITHUB_REF: "refs/heads/other" }), null);
  assert.equal(run("", true, { GITHUB_REF: "refs/tags/main" }), null);
  assert.equal(run("", true, { GITHUB_SHA: "off-main" }), null);
  assert.equal(run("", true, { GITHUB_EVENT_NAME: "push" }), null);
  assert.deepEqual(run(tag, false), ["commit=tagged", "release=true"]);
  assert.deepEqual(run(tag, false, push), ["commit=tagged", "release=true"]);
  assert.equal(run(tag, false, { PUBLISHED: tag }), null);

  assert.deepEqual(jobs.check.outputs, { commit: "${{ steps.source.outputs.commit }}", release: "${{ steps.source.outputs.release }}" });
  assert.equal(jobs.build.with!.commit, "${{ needs.check.outputs.commit }}");
  assert.equal(jobs.build.with!.runners, `\${{ needs.check.outputs.release != 'true' && '["macos-15"]' || '' }}`);
  assert.equal(jobs.sign.steps![0].with!.ref, jobs.build.with!.commit);
  const upload = jobs.sign.steps!.find(step => step.uses?.includes("upload-artifact"))!;
  for (const part of [upload, jobs.gather, jobs.draft]) assert.equal(part.if, "needs.check.outputs.release == 'true'");
});

it("builds with free computers and pinned actions, and gives Apple's credentials only to the step that signs", () => {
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
      const lines = (title: string) => jobs[title].steps!.flatMap(({ run }) => run?.trim().split("\n").map(line => line.trim()) ?? []);
      const uses = (title: string) => jobs[title].steps!.flatMap(({ uses }) => uses ?? []);
      const decrypt = jobs.sign.steps!.find(step => step.env?.TRANSFER_KEY)!;
      assert.deepEqual(decrypt.env, { TRANSFER_KEY: "${{ secrets.DESKTOP_TRANSFER_KEY }}" });
      for (const title of ["sign", "gather", "draft"]) {
        assert.deepEqual(jobs[title].steps!.filter(step => step.env?.TRANSFER_KEY), [decrypt]);
      }
      assert.ok(!("env" in jobs.draft));
      assert.deepEqual(jobs.draft.steps!.filter(step => step.env?.GH_TOKEN).map(step => step.run?.includes("gh release upload")), [true]);
      assert.ok(lines("draft").includes("sha256sum --check --strict SHA256SUMS"));
      assert.ok(lines("check").includes(`git merge-base --is-ancestor "$commit" origin/main || { echo "::error::$TAG is not on main"; exit 1; }`));
      // The only job that may write. None of this publishes the draft, and a new line or action has to be a decision.
      assert.deepEqual(uses("draft"), ["actions/download-artifact@d3f86a106a0bac45b974a628896c90dbdf5c8093"]);
      assert.deepEqual(lines("draft").filter(line => /\b(gh|curl|wget)\b/.test(line)), [
        `[ "$(gh api "repos/$GH_REPO/commits/refs/tags/$TAG" --jq .sha)" = "$COMMIT" ] || { echo "::error::$TAG has moved since the build"; exit 1; }`,
        `drafts=$(gh api --paginate "repos/$GH_REPO/releases" --jq '.[] | select(.tag_name == env.TAG) | .draft')`,
        `"") gh release create "$TAG" --draft --verify-tag --title "Reslope \${TAG#v}" --notes "" --latest=false ;;`,
        `gh release upload "$TAG" --clobber files/*`,
        `gh release view "$TAG" --json assets --jq '.assets[] | (.digest | ltrimstr("sha256:")) + "  " + .name' | sort | diff built -`,
        `echo "The draft: $(gh release view "$TAG" --json url --jq .url)" >> "$GITHUB_STEP_SUMMARY"`,
      ]);
      // Everything that runs beside the secrets. A new line here has to be a decision.
      assert.deepEqual(uses("sign"), [
        "actions/checkout@11d5960a326750d5838078e36cf38b85af677262",
        "oven-sh/setup-bun@0c5077e51419868618aeaa5fe8019c62421857d6",
        "actions/download-artifact@d3f86a106a0bac45b974a628896c90dbdf5c8093",
        "actions/upload-artifact@ea165f8d65b6e75b540449e92b4886f43607fa02",
      ]);
      assert.deepEqual(lines("sign"), [
        "bun install --frozen-lockfile --ignore-scripts",
        "set -euo pipefail",
        "key=${TRANSFER_KEY:?Set DESKTOP_TRANSFER_KEY in desktop-release}",
        "unset TRANSFER_KEY",
        "umask 077",
        "GNUPGHOME=$(mktemp -d /tmp/reslope-gpg.XXXXXXXX)",
        "export GNUPGHOME",
        `trap 'gpgconf --kill gpg-agent || true; rm -rf "$GNUPGHOME"' EXIT`,
        `printf '%s' "$key" | base64 --decode | gpg --batch --quiet --import`,
        "unset key",
        "mkdir files",
        "for file in incoming/*; do",
        `[[ -s "$file" && "$file" == *.gpg ]] || exit 1`,
        "name=${file##*/}",
        `gpg --batch --quiet --output "files/\${name%.gpg}" --decrypt -- "$file"`,
        `test -s "files/\${name%.gpg}" || exit 1`,
        "done",
        "bun apps/desktop/package/release-mac.mjs files/*.zip signed",
        `hdiutil attach -quiet -nobrowse -readonly -mountpoint "$RUNNER_TEMP/image" signed/*.dmg`,
        `ditto "$RUNNER_TEMP/image/Reslope.app" /Applications/Reslope.app`,
        `hdiutil detach -quiet "$RUNNER_TEMP/image"`,
        "cd apps/desktop",
        "bun test --timeout 60000 ./package/installed.test.mts",
        `RESLOPE_PARTS=/Applications/Reslope.app/Contents/Resources/local bun test --timeout 60000 ./parts/parts.test.mts -t "^(reads every kind of archive|runs the server with nothing but the folder)$"`,
        "bash apps/desktop/package/encrypt.sh signed/*.dmg signed/*.zip",
      ]);
    }
    if (name === "desktop-postgres.yml") {
      const kept = jobs.build.steps!.filter(({ uses }) => uses?.includes("upload-artifact"));
      assert.deepEqual(kept.map(step => step.with!.name), ["${{ runner.os == 'macOS' && 'unsigned' || 'installers' }}-${{ runner.os }}-${{ runner.arch }}"]);
    }
    assert.deepEqual(permissions, { contents: "read" }, name);
    assert.doesNotMatch(text, /pull_request_target|self-hosted/, name);
    // One reference per secret. Only the decryption step is reused across jobs.
    assert.deepEqual([...text.matchAll(/\bsecrets\b[^\s}]*/g)].map(([word]) => word), release ? ["DESKTOP_TRANSFER_KEY", ...secrets].map(secret => "secrets." + secret) : [], name);
    for (const [image, digest] of text.matchAll(/\bubuntu:[\w.]+(@sha256:[0-9a-f]{64})?/g)) assert.ok(digest, `${name}: ${image}`);
    for (const [runner] of text.matchAll(/(?<!\/)\b(ubuntu|macos|windows)-[\w.-]+/g)) assert.ok(["ubuntu-24.04", "ubuntu-24.04-arm", "macos-15", "windows-2022"].includes(runner), `${name}: ${runner}`);
    for (const [title, job] of Object.entries(jobs)) {
      // Only the last job may write, and it runs nothing from the repository.
      const writes = release && title === "draft", signs = release && title === "sign";
      assert.deepEqual(job.permissions, writes ? { contents: "write" } : undefined, title);
      if (writes) assert.ok(!job.steps!.some(({ uses, run }) => uses?.includes("checkout") || run?.includes("bun ")), title);
      assert.equal(job.environment, release && ["sign", "gather", "draft"].includes(title) ? "desktop-release" : undefined, title);
      if (signs) {
        const [decrypt, step, encrypt, ...others] = job.steps!.filter(({ env }) => env);
        assert.deepEqual([decrypt.env, encrypt.env, ...others], [{ TRANSFER_KEY: "${{ secrets.DESKTOP_TRANSFER_KEY }}" }, { RECIPIENT: "${{ vars.DESKTOP_TRANSFER_PUBLIC_KEY }}" }]);
        assert.deepEqual(step.env, Object.fromEntries(secrets.map(secret => [secret, `\${{ secrets.${secret} }}`])));
        assert.equal(step.run, "bun apps/desktop/package/release-mac.mjs files/*.zip signed");
      }
      for (const { uses } of [job, ...job.steps ?? []]) if (uses) assert.match(uses, /^\.\/|@[0-9a-f]{40}$/, title);
      // A shell would run what somebody has typed there, or what a tag is called.
      for (const { run } of job.steps ?? []) assert.doesNotMatch(run ?? "", /\$\{\{[^}]*\b(inputs|ref_name|secrets)\b/, title);
    }
  }
});
