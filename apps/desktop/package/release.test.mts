/** The parts of the release workflow that can be tried without GitHub, and its rules. */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { after, it } from "node:test";
import { makeImage } from "./mac.mjs";
import { check, files, gather, notes } from "./release.mjs";
import { notarize, takeSecrets } from "./release-mac.mjs";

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

it("takes the notes of a release from the changelog, with links that work there", () => {
  const log = "# Changelog\n\n## 0.4.0 (2026-01-02)\n\nNew. ([how](docs/API.md), [why](https://example.com/a), [below](#b))\n\n### Added\n\n- A.\n\n## 0.3.0 (2026-01-01)\n\nOld.\n";
  writeFileSync(join(work, "CHANGELOG.md"), log);
  assert.equal(notes("0.4.0", work), "New. ([how](https://github.com/puroman/reslope/blob/v0.4.0/docs/API.md), [why](https://example.com/a), [below](#b))\n\n### Added\n\n- A.\n");
  assert.equal(notes("0.3.0", work), "Old.\n");
  assert.throws(() => notes("0.4.1", work), /has nothing about 0\.4\.1/);
});

it("makes the disk image again when the disk was busy, and stops with the reason on any other error", { skip: process.platform === "win32" }, async () => {
  const program = join(work, "hdiutil"), count = join(work, "count"), calls = () => readFileSync(count, "utf8").length;
  const says = (text: string, fails: number) => {
    writeFileSync(count, "");
    writeFileSync(program, `#!/bin/sh\nprintf x >> "${count}"\n[ "$(wc -c < "${count}")" -gt ${fails} ] && exit 0\necho "hdiutil: create failed - ${text}" >&2\nexit 1\n`);
    chmodSync(program, 0o755);
  };
  says("Resource busy", 1);
  await makeImage([], { program, wait: 1 });
  assert.equal(calls(), 2);
  says("Resource busy", 9);
  await assert.rejects(makeImage([], { program, tries: 3, wait: 1 }), /Resource busy/);
  assert.equal(calls(), 3);
  says("No space left on device", 1);
  await assert.rejects(makeImage([], { program, wait: 1 }), /No space left on device/);
  assert.equal(calls(), 1);
});

it("asks Apple again when no answer comes, and takes a no for a no", async () => {
  const ask = async (...answers: (string | number)[]) => {
    const calls: string[] = [];
    const call = (...values: string[]) => {
      calls.push(values[0] === "stapler" ? "staple" : values[1]);
      const answer = answers.shift();
      return typeof answer === "number" ? { status: answer, stdout: "", stderr: "Could not find the ticket" } : { status: 0, stdout: answer, stderr: "" };
    };
    const error = await notarize("Reslope.dmg", ["--key", "k"], work, { call, wait: 1 }).then(() => "", ({ message }) => message);
    return [calls.join(" "), error];
  };
  const yes = `{"status":"Accepted","id":"1"}`, late = `{"status":"In Progress","id":"1"}`;
  assert.deepEqual(await ask(yes, 0), ["submit staple", ""]);
  assert.deepEqual(await ask(late, "", yes, 65, 0), ["submit submit submit staple staple", ""]);
  assert.deepEqual(await ask(late, late, late), ["submit submit submit", `No answer from Apple about Reslope.dmg: ${late}`]);
  assert.deepEqual(await ask(`{"status":"Invalid","id":"1"}`, "the signature is missing"), ["submit log", "Apple refused Reslope.dmg: the signature is missing"]);
});

it("signs nothing without all five secrets, and hands them to no other program", () => {
  const env: Record<string, string | undefined> = { PATH: "/bin", DESKTOP_CERT_P12: "1", DESKTOP_CERT_PASSWORD: " ", NOTARY_KEY_P8: "3", NOTARY_KEY_ID: "4" };
  assert.throws(() => takeSecrets({ ...env }), /^Error: The environment desktop-release has no DESKTOP_CERT_PASSWORD, no NOTARY_ISSUER_ID\. /);
  Object.assign(env, { DESKTOP_CERT_PASSWORD: "2", NOTARY_ISSUER_ID: "5" });
  assert.deepEqual(takeSecrets(env), ["1", "2", "3", "4", "5"]);
  assert.deepEqual(env, { PATH: "/bin" });
});

it("loads nothing from npm before the secrets are out of the environment", () => {
  // A copy where npm has only the package that signs, and it says what it sees.
  const copy = join(work, "copy"), desktop = join(copy, "apps/desktop");
  for (const folder of ["package", "parts"]) cpSync(join(root, "apps/desktop", folder), join(desktop, folder), { recursive: true, filter: path => !/\/(dist|licenses)$/.test(path) });
  mkdirSync(join(copy, "node_modules/@electron/osx-sign"), { recursive: true });
  writeFileSync(join(copy, "node_modules/@electron/osx-sign/index.js"), `console.log("osx-sign", JSON.stringify(process.env).includes("a secret")); export const sign = 0;`);
  const secrets = Object.fromEntries(["DESKTOP_CERT_P12", "DESKTOP_CERT_PASSWORD", "NOTARY_KEY_P8", "NOTARY_KEY_ID", "NOTARY_ISSUER_ID"].map(name => [name, "a secret"]));
  // It ends there, because the copy has no version.
  const { stdout, stderr } = spawnSync(process.execPath, ["--no-install", join(desktop, "package/release-mac.mjs"), "app.zip", "signed"], { cwd: copy, encoding: "utf8", env: { PATH: "/usr/bin:/bin", GITHUB_ACTIONS: "true", ...secrets } });
  assert.equal(stdout.trim(), "osx-sign false", stderr);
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
  assert.deepEqual(downloads.sort(), ["gather", "publish", "sign"]);
});

it("carries a file between two jobs with a disposable key and stops on missing input", { skip: !Bun.which("gpg") || !Bun.which("gpgconf") || !Bun.which("bash") }, () => {
  const { jobs } = Bun.YAML.parse(readFileSync(join(root, ".github/workflows/desktop-release.yml"), "utf8")) as Workflow;
  const decrypt = jobs.publish.steps!.find(step => step.env?.TRANSFER_KEY)!.run!;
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
  // Started again after it was published: nothing to build, and no failure.
  assert.deepEqual(run(tag, false, { PUBLISHED: tag }), ["published=true"]);
  assert.equal(jobs.build.if, "needs.check.outputs.published != 'true'");

  assert.deepEqual(jobs.check.outputs, Object.fromEntries(["commit", "release", "published"].map(name => [name, `\${{ steps.source.outputs.${name} }}`])));
  assert.equal(jobs.build.with!.commit, "${{ needs.check.outputs.commit }}");
  assert.equal(jobs.build.with!.runners, `\${{ needs.check.outputs.release != 'true' && '["macos-15"]' || '' }}`);
  assert.equal(jobs.sign.steps![0].with!.ref, jobs.build.with!.commit);
  const upload = jobs.sign.steps!.find(step => step.uses?.includes("upload-artifact"))!;
  for (const part of [upload, jobs.gather, jobs.publish]) assert.equal(part.if, "needs.check.outputs.release == 'true'");
});

it("publishes once, whatever a run before has left", { skip: !Bun.which("sha256sum") }, () => {
  const { jobs } = Bun.YAML.parse(readFileSync(join(root, ".github/workflows/desktop-release.yml"), "utf8")) as Workflow;
  const publish = jobs.publish.steps!.find(step => step.env?.GH_TOKEN)!.run!, cwd = join(work, "publish"), log = join(cwd, "log");
  mkdirSync(join(cwd, "files"), { recursive: true });
  writeFileSync(join(cwd, "files/a"), "abc");
  // GitHub as a function: it notes what would change something, and answers the questions.
  const script = `
    gh() {
      case "$*" in
        "release create "*|"release edit "*|"api --method DELETE "*) echo "$*" >> log ;;
        *commits/refs/tags/*) echo "$AT" ;;
        *releases/latest*) [ -n "$LATEST" ] && echo "$LATEST" ;;
        "api --paginate "*) [ "$RELEASES" != fails ] && printf '%b' "$RELEASES" ;;
        "release view "*assets*) echo "$DIGEST  a" ;;
        "release view "*) echo url ;;
        *) return 1 ;;
      esac
    }
    ${publish}
  `;
  const abc = "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad";
  const run = (env: Record<string, string>) => {
    writeFileSync(log, "");
    const { status } = spawnSync("bash", ["-ec", script], { cwd, env: { PATH: process.env.PATH!, TAG: "v0.10.0", GH_REPO: "o/r", COMMIT: "c", AT: "c", LATEST: "v0.9.0", RELEASES: "", DIGEST: abc, GITHUB_STEP_SUMMARY: "/dev/null", ...env } });
    return [status === 0, ...readFileSync(log, "utf8").trim().split("\n").filter(Boolean).map(line => line.replace(/ --verify-tag.*/, ""))];
  };
  const create = "release create v0.10.0 --draft", latest = "release edit v0.10.0 --draft=false --latest=";
  assert.deepEqual(run({}), [true, create, latest + "true"]);
  assert.deepEqual(run({ LATEST: "" }), [true, create, latest + "true"]);
  assert.deepEqual(run({ LATEST: "v0.11.0" }), [true, create, latest + "false"]);
  assert.deepEqual(run({ RELEASES: "true 7\\ntrue 8\\n" }), [true, "api --method DELETE repos/o/r/releases/7", "api --method DELETE repos/o/r/releases/8", create, latest + "true"]);
  assert.deepEqual(run({ RELEASES: "false 7\\n" }), [true]);
  assert.deepEqual(run({ RELEASES: "false 7\\n", DIGEST: "other" }), [false]);
  assert.deepEqual(run({ RELEASES: "fails" }), [false]);
  assert.deepEqual(run({ AT: "moved" }), [false]);
  assert.deepEqual(run({ DIGEST: "other" }), [false, create]);
});

it("starts only failed jobs again, and not for ever", () => {
  const { on, permissions, jobs } = Bun.YAML.parse(readFileSync(join(root, ".github/workflows/release-retry.yml"), "utf8")) as Workflow;
  const { name } = Bun.YAML.parse(readFileSync(join(root, ".github/workflows/desktop-release.yml"), "utf8")) as { name: string };
  assert.deepEqual(on, { workflow_run: { workflows: [name], types: ["completed"] } });
  assert.deepEqual(permissions, { actions: "write" });
  assert.match(jobs.retry.if!, /"failure", "timed_out".* && github\.event\.workflow_run\.run_attempt < 3$/);
  assert.deepEqual(jobs.retry.steps!.map(({ uses, run }) => uses ?? run), [`gh run rerun "$RUN" --failed`]);
});

it("builds with free computers and pinned actions, and gives Apple's credentials only to the step that signs", () => {
  const secrets = ["DESKTOP_CERT_P12", "DESKTOP_CERT_PASSWORD", "NOTARY_KEY_P8", "NOTARY_KEY_ID", "NOTARY_ISSUER_ID"];
  for (const name of ["desktop-release.yml", "desktop-postgres.yml", "desktop-mac.yml"]) {
    const text = readFileSync(join(root, ".github/workflows", name), "utf8"), { on, permissions, jobs } = Bun.YAML.parse(text) as Workflow, release = name === "desktop-release.yml";
    if (release) {
      assert.deepEqual(Object.keys(on).sort(), ["push", "workflow_dispatch"]);
      assert.deepEqual(on.push, { tags: ["v*"] });
      // What was tried and signed is published, and the app without a developer does not.
      assert.deepEqual([jobs.gather.needs, jobs.publish.needs], [["check", "build", "sign"], ["check", "gather"]]);
      assert.equal(jobs.gather.steps!.find(({ uses }) => uses?.includes("download-artifact"))!.with!.pattern, "installers-*");
      assert.equal(jobs.sign.steps!.find(({ uses }) => uses?.includes("download-artifact"))!.with!.name, "unsigned-macOS-ARM64");
      const lines = (title: string) => jobs[title].steps!.flatMap(({ run }) => run?.trim().split("\n").map(line => line.trim()) ?? []);
      const uses = (title: string) => jobs[title].steps!.flatMap(({ uses }) => uses ?? []);
      const decrypt = jobs.sign.steps!.find(step => step.env?.TRANSFER_KEY)!;
      assert.deepEqual(decrypt.env, { TRANSFER_KEY: "${{ secrets.DESKTOP_TRANSFER_KEY }}" });
      for (const title of ["sign", "gather", "publish"]) {
        assert.deepEqual(jobs[title].steps!.filter(step => step.env?.TRANSFER_KEY), [decrypt]);
      }
      assert.ok(!("env" in jobs.publish));
      assert.deepEqual(jobs.publish.steps!.filter(step => step.env?.GH_TOKEN).map(step => step.run?.includes("gh release create")), [true]);
      assert.ok(lines("publish").includes("sha256sum --check --strict SHA256SUMS"));
      assert.ok(lines("check").includes(`git merge-base --is-ancestor "$commit" origin/main || { echo "::error::$TAG is not on main"; exit 1; }`));
      // The only job that may write. A new line or action here has to be a decision.
      assert.deepEqual(uses("publish"), ["actions/download-artifact@d3f86a106a0bac45b974a628896c90dbdf5c8093"]);
      assert.deepEqual(lines("publish").filter(line => /\b(gh|curl|wget)\b/.test(line)), [
        `[ "$(gh api "repos/$GH_REPO/commits/refs/tags/$TAG" --jq .sha)" = "$COMMIT" ] || { echo "::error::$TAG has moved since the build"; exit 1; }`,
        `there() { gh release view "$TAG" --json assets --jq '.assets[] | (.digest | ltrimstr("sha256:")) + "  " + .name' | sort; }`,
        `releases=$(gh api --paginate "repos/$GH_REPO/releases" --jq '.[] | select(.tag_name == env.TAG) | "\\(.draft) \\(.id)"')`,
        `while read -r _ id; do [ -z "$id" ] || gh api --method DELETE "repos/$GH_REPO/releases/$id"; done <<< "$releases"`,
        `gh release create "$TAG" --draft --verify-tag --title "Reslope \${TAG#v}" --notes-file notes.md --latest=false files/*`,
        `latest=$(gh api "repos/$GH_REPO/releases/latest" --jq .tag_name) || latest=`,
        `gh release edit "$TAG" --draft=false --latest="$latest"`,
        `echo "Published: $(gh release view "$TAG" --json url --jq .url)" >> "$GITHUB_STEP_SUMMARY"`,
        `get() { curl --fail --silent --show-error --location --retry 8 --retry-delay 5 --retry-all-errors "$@"; }`,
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
      const writes = release && title === "publish", signs = release && title === "sign";
      assert.deepEqual(job.permissions, writes ? { contents: "write" } : undefined, title);
      if (writes) assert.ok(!job.steps!.some(({ uses, run }) => uses?.includes("checkout") || run?.includes("bun ")), title);
      assert.equal(job.environment, release && ["sign", "gather", "publish"].includes(title) ? "desktop-release" : undefined, title);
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
