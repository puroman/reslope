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
  val copy = KeptCopy(told[0]) { file, words -> object : KeptCopy.Pages {
    override fun read(page: Int) = if (page < 3) "$words $page of \${file.name}".byteInputStream() else null
    override fun close() {}
  } }; val asked = JSONArray(told[1])
  println(JSONArray(List(asked.length()) { at ->
    val each = asked.getJSONArray(at); val answer = copy.answer(each.getString(0), each.getString(1), each.optString(2, null), each.optString(3, null))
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

it("answers for Android with the file, a part of it, or the right refusal", { skip: !process.env.KEPT_COPY_TEST, timeout: 60_000 }, async () => {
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
    const askOf = (more: object, ...asked: [method: string, path: string, range?: string | null, query?: string][]) => JSON.parse(execFileSync(java, ["-cp", [join(work, "out"), needed].join(delimiter), "com.reactnativecommunity.webview.MainKt",
      JSON.stringify({ folder: pathToFileURL(folder).href, roots: [root], files: { "a b.txt": file, "": page }, ...more }), JSON.stringify(asked)], { encoding: "utf8" })) as [number, Record<string, string>, string][];
    const at = `${root}a%20b.txt`, got = askOf({}, ["GET", at, null], ["GET", at, "bytes=2-4"], ["GET", at, "bytes=7-"], ["GET", at, "bytes=-3"], ["GET", at, "bytes=8-99"], ["GET", at, "bytes=10-"], ["GET", at, "bytes=99999999-"], ["GET", at, "bytes=4-2"], ["GET", root, "bytes=2-4"],
      ["POST", at, null], ["GET", `${root}0`, null], ["GET", `${root}copy.json`, null], ["GET", `${root}..%2fcopy.json`, null], ["GET", "/api/preview/b/a%20b.txt", null]);
    // For a part the web view itself leaves out what comes before it, so the body starts at the file's beginning.
    assert.deepEqual(got.map(([status, headers, body]) => [status, headers["content-range"], headers["content-length"], body]), [
      [200, undefined, "10", "0123456789"], [206, "bytes 2-4/10", "3", "01234"], [206, "bytes 7-9/10", "3", "0123456789"], [206, "bytes 7-9/10", "3", "0123456789"], [206, "bytes 8-9/10", "2", "0123456789"],
      [416, "bytes */10", undefined, ""], [416, "bytes */10", undefined, ""], [416, "bytes */10", undefined, ""], [200, undefined, "10", "0123456789"],
      [405, undefined, undefined, ""], [404, undefined, undefined, ""], [404, undefined, undefined, ""], [404, undefined, undefined, ""], [404, undefined, undefined, ""],
    ]);
    assert.equal(got[0]![1]["x-content-type-options"], "nosniff");
    // Of a document nothing but what the other process has made of it, under rules of the app's own.
    const pdf = askOf({ pdf: "Page", files: { "a.pdf": [0, { "content-type": "application/pdf", "content-security-policy": "sandbox allow-popups" }] } }, ...[undefined, "1", "2", "3", "0", "-1", "x", ""].map(query => ["GET", `${root}a.pdf`, null, query] as [string, string, null, string?]), ["GET", `${root}b.pdf`], ["POST", `${root}a.pdf`]);
    assert.deepEqual(pdf.map(([status, headers, body]) => [status, headers["content-type"], body]), [
      [200, "text/html; charset=utf-8", "Page 0 of 0"], [200, "image/jpeg", "Page 1 of 0"], [200, "image/jpeg", "Page 2 of 0"], ...Array(5).fill([415, "text/plain; charset=utf-8", ""]), [404, "text/plain; charset=utf-8", ""], [405, "text/plain; charset=utf-8", ""],
    ]);
    for (const [status, headers] of pdf) assert.deepEqual([headers["content-security-policy"], headers["x-content-type-options"]], [status === 200 ? "sandbox allow-scripts; default-src 'none'; img-src 'self'; style-src 'unsafe-inline'" : "sandbox", "nosniff"]);
  } finally { await rm(work, { recursive: true }); }
});
