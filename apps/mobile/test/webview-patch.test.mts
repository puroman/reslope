import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { it } from "node:test";
import { fileURLToPath } from "node:url";

// The library is safe for an untrusted page only with its patch. Bun installs another version without a word about it.
const app = dirname(dirname(fileURLToPath(import.meta.url))), repository = join(app, "../..");
const name = "react-native-webview";
const json = async (path: string) => JSON.parse(await readFile(path, "utf8"));
const library = dirname(createRequire(join(app, "package.json")).resolve(`${name}/package.json`));
const { version } = await json(join(library, "package.json"));
const patches = (await json(join(repository, "package.json"))).patchedDependencies as Record<string, string>;

it("patches exactly the installed version, which is Expo's", async () => {
  assert.deepEqual(Object.keys(patches).filter(key => key.startsWith(`${name}@`)), [`${name}@${version}`],
    "Look at every line of the patch again for a new version, then run the hostile page on both systems");
  assert.equal((await json(join(app, "package.json"))).dependencies[name], version);
  assert.equal((await json(createRequire(join(app, "package.json")).resolve("expo/bundledNativeModules.json")))[name], version);
});

it("has every line of the patch in the installed library", async () => {
  const patch = await readFile(join(repository, patches[`${name}@${version}`]!), "utf8");
  const files = patch.split(/^diff --git .*$/m).slice(1);
  assert.ok(files.length > 5);
  for (const file of files) {
    const path = file.match(/^\+\+\+ b\/(.+)$/m)![1]!, installed = await readFile(join(library, path), "utf8");
    // Each hunk as it has to look afterwards: with what was added and without what was taken out.
    for (const hunk of file.split(/^@@ .*$/m).slice(1)) {
      const after = hunk.split("\n").slice(1).filter(line => /^[ +]/.test(line)).map(line => line.slice(1)).join("\n");
      assert.ok(installed.includes(after), `${path} is not patched:\n${after}`);
    }
  }
});

it("keeps the main frame to the host and the folder of its address", async () => {
  const rules: (string | undefined)[] = [];
  for (const path of ["android/src/main/java/com/reactnativecommunity/webview/RNCWebViewManagerImpl.kt", "apple/RNCWebViewImpl.m"]) {
    rules.push((await readFile(join(library, path), "utf8")).match(/"(\^https\?:[^"]+)"/)?.[1]);
  }
  assert.ok(rules[0]);
  assert.equal(rules[0], rules[1]);
  // Both systems load what starts with this. The slash at its end keeps out a host or a port that only begins the same.
  const lock = (address: string) => { const found = address.match(new RegExp(rules[0]!)); return found && `${found[0]}/`; };
  for (const [address, expected] of [
    ["https://team.example.test/api/preview/key/page.html?a=/b/#/c/", "https://team.example.test/api/preview/key/"],
    ["https://team.example.test/page.html", "https://team.example.test/"],
    ["https://team.example.test/", "https://team.example.test/"],
    ["https://team.example.test", "https://team.example.test/"],
    ["https://team.example.test?a=/b/", "https://team.example.test/"],
    ["https://team.example.test#/b/", "https://team.example.test/"],
    ["http://127.0.0.1:4781?a", "http://127.0.0.1:4781/"],
    ["https://", null], ["https:///a/", null], ["", null], ["/api/preview/key/", null], ["file:///a/b", null], ["javascript:a/b/", null],
  ] as const) assert.equal(lock(address), expected, address);
});

it("gives the way to the app to no page but the app's own", async () => {
  const android = "android/src/main/java/com/reactnativecommunity/webview", all = (await readdir(join(library, android))).filter(file => /\.(kt|java)$/.test(file)).sort();
  const sources = new Map(await Promise.all(all.map(async file => [file, await readFile(join(library, android, file), "utf8")] as const)));
  const inside = (what: string) => [...sources].flatMap(([file, text]) => text.split(what).slice(1).map(() => file));
  // The library's own way reaches every frame. It is still written there, and nothing calls it.
  assert.deepEqual([inside("addWebMessageListener("), inside("createRNCWebViewBridge("), inside("addJavascriptInterface(")], [["LockedWebView.kt", "RNCWebView.java"], ["RNCWebView.java"], ["RNCWebView.java"]]);
  assert.deepEqual([inside("fun openOwnPage("), inside(".openOwnPage(")], [["LockedWebView.kt"], ["RNCWebViewManagerImpl.kt"]]);
  // Without one of these two nothing loads. A view that shows one kind of page never shows the other.
  const locked = sources.get("LockedWebView.kt")!, own = locked.split("fun openOwnPage(")[1]!.split("\n  }\n")[0]!;
  assert.match(own, /^.*\{\n {4}if \(ownPage \|\| web\.lockedTo != "nothing"\) return\b/);
  assert.match(own, /if \(!\S+\(WebViewFeature\.WEB_MESSAGE_LISTENER\) \|\| !\S+\(WebViewFeature\.DELETE_BROWSING_DATA\)\) \{\n.*onReceivedError\(.*\n {6}return\n/);
  assert.match(sources.get("RNCWebViewManagerImpl.kt")!, /if \(source\.hasKey\("uri"\)\) \{\n.*\.ownPage\) return\b/);
  // Once the page is there, no later load counts as the app's.
  assert.match(locked, /fun onPageCommitVisible\(.*\{\n {4}expected\.set\(false\)\n/);
  const iphone = await readFile(join(library, "apple/RNCWebViewImpl.m"), "utf8"), setup = iphone.split("- (void)resetupScripts:")[1]!;
  // After the `return` comes what the library would add to every page.
  assert.match(setup, /^.*\{\n.*removeAllUserScripts\];\n {2}if \(_ownPage\) \[self letOwnPageSpeak:.*\];\n {2}return;/);
  assert.equal(iphone.split("letOwnPageSpeak:").length, 3);
  assert.match(iphone, /didReceiveScriptMessage:.*\n\{\n {2}if \(!_ownPage \|\| message\.webView != _webView \|\| !message\.frameInfo\.isMainFrame \|\| .*\) return;/);
  // Without a place in the history, going back in an artifact would mean the page around it.
  assert.match(iphone, /\[_webView loadSimulatedRequest:\[NSURLRequest requestWithURL:baseURL\] responseHTMLString:html\];/);
  assert.equal(iphone.includes("[_webView loadHTMLString:"), false);
});

it("is used in one part only", async () => {
  const source = join(app, "src"), users = [];
  for (const file of await readdir(source, { recursive: true })) {
    if (/\.tsx?$/.test(file) && (await readFile(join(source, file), "utf8")).includes(name)) users.push(file);
  }
  // The second one is not in a release, and shows that the patch holds without the part.
  assert.deepEqual(users.sort(), ["parts/artifact-view.tsx", "samples/hostile.tsx"]);
});
