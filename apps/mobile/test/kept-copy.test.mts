import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { globSync } from "node:fs";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { homedir, tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { it } from "node:test";
import { pathToFileURL } from "node:url";

// Android's web view hides a 416 behind an error of its own, so the handler itself is asked here. It is compiled with what an Android build has left in
// Gradle's cache, which takes some seconds: only with KEPT_COPY_TEST=1, after `bun run build:android`.
const program = `package com.reactnativecommunity.webview
import org.json.JSONArray
import org.json.JSONObject
fun main(told: Array<String>) {
  val copy = KeptCopy(told[0]); val asked = JSONArray(told[1])
  println(JSONArray(List(asked.length()) { at ->
    val each = asked.getJSONArray(at); val answer = copy.answer(each.getString(0), each.getString(1), if (each.isNull(2)) null else each.getString(2))
    JSONArray(listOf(answer.status, JSONObject(answer.headers), String(answer.body.readBytes())))
  }))
}
`;
/** The newest of each. */
const jar = (...names: string[]) => names.map(name => {
  const found = globSync(join(homedir(), ".gradle/caches/modules-2/files-2.1", name.replace(":", "/"), "*/*", `${name.split(":")[1]}-*.jar`)).filter(file => !/-sources\.jar$/.test(file)).sort((a, b) => a.localeCompare(b, "en", { numeric: true })).at(-1);
  assert.ok(found, `${name} is not in Gradle's cache: build the Android app first`);
  return found;
}).join(delimiter);

it("answers for Android with the file, a part of it, or the right refusal", { skip: !process.env.KEPT_COPY_TEST }, async () => {
  const work = await mkdtemp(join(tmpdir(), "kept-copy-")), java = process.env.JAVA_HOME ? join(process.env.JAVA_HOME, "bin/java") : "java";
  try {
    const library = dirname(createRequire(import.meta.url).resolve("react-native-webview/package.json")), root = "/api/preview/a/", folder = join(work, "copy");
    await mkdir(folder);
    await writeFile(join(folder, "0"), "0123456789");
    await writeFile(join(folder, "copy.json"), "not for a page");
    await writeFile(join(work, "Main.kt"), program);
    const needed = jar("org.jetbrains.kotlin:kotlin-stdlib", "org.json:json");
    execFileSync(java, ["-cp", jar("org.jetbrains.kotlin:kotlin-compiler-embeddable", "org.jetbrains.kotlin:kotlin-stdlib", "org.jetbrains.kotlin:kotlin-script-runtime", "org.jetbrains.kotlin:kotlin-reflect", "org.jetbrains.kotlin:kotlin-daemon-embeddable", "org.jetbrains.kotlinx:kotlinx-coroutines-core-jvm", "org.jetbrains:annotations"),
      "org.jetbrains.kotlin.cli.jvm.K2JVMCompiler", "-no-stdlib", "-no-reflect", "-nowarn", "-cp", needed, "-d", join(work, "out"),
      join(library, "android/src/main/java/com/reactnativecommunity/webview/KeptCopy.kt"), join(work, "Main.kt")], { stdio: "pipe" });
    const file = [0, { "content-type": "text/plain", "x-content-type-options": "nosniff" }], page = [0, { "content-type": "text/html; charset=utf-8" }];
    const ask = (...asked: [method: string, path: string, range: string | null][]) => JSON.parse(execFileSync(java, ["-cp", [join(work, "out"), needed].join(delimiter), "com.reactnativecommunity.webview.MainKt",
      JSON.stringify({ folder: pathToFileURL(folder).href, roots: [root], files: { "a b.txt": file, "": page } }), JSON.stringify(asked)], { encoding: "utf8" })) as [number, Record<string, string>, string][];
    const at = `${root}a%20b.txt`, got = ask(["GET", at, null], ["GET", at, "bytes=2-4"], ["GET", at, "bytes=7-"], ["GET", at, "bytes=-3"], ["GET", at, "bytes=8-99"], ["GET", at, "bytes=10-"], ["GET", at, "bytes=99999999-"], ["GET", at, "bytes=4-2"], ["GET", root, "bytes=2-4"],
      ["POST", at, null], ["GET", `${root}0`, null], ["GET", `${root}copy.json`, null], ["GET", `${root}..%2fcopy.json`, null], ["GET", "/api/preview/b/a%20b.txt", null]);
    // For a part the web view itself leaves out what comes before it, so the body starts at the file's beginning.
    assert.deepEqual(got.map(([status, headers, body]) => [status, headers["content-range"], headers["content-length"], body]), [
      [200, undefined, "10", "0123456789"], [206, "bytes 2-4/10", "3", "01234"], [206, "bytes 7-9/10", "3", "0123456789"], [206, "bytes 7-9/10", "3", "0123456789"], [206, "bytes 8-9/10", "2", "0123456789"],
      [416, "bytes */10", undefined, ""], [416, "bytes */10", undefined, ""], [416, "bytes */10", undefined, ""], [200, undefined, "10", "0123456789"],
      [405, undefined, undefined, ""], [404, undefined, undefined, ""], [404, undefined, undefined, ""], [404, undefined, undefined, ""], [404, undefined, undefined, ""],
    ]);
    assert.equal(got[0]![1]["x-content-type-options"], "nosniff");
  } finally { await rm(work, { recursive: true }); }
});
