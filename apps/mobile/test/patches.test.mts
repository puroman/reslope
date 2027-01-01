import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { it } from "node:test";
import { fileURLToPath } from "node:url";

// The web view is safe for an untrusted page only with its patch, and Expo's share extension takes a page only with its own. Bun installs another version without a word about it.
const app = dirname(dirname(fileURLToPath(import.meta.url))), repository = join(app, "../..");
const json = async (path: string) => JSON.parse(await readFile(path, "utf8"));
const folderOf = (name: string) => dirname(createRequire(join(app, "package.json")).resolve(`${name}/package.json`));
const library = folderOf("react-native-webview");
const patches = (await json(join(repository, "package.json"))).patchedDependencies as Record<string, string>;

for (const [name, files] of [["react-native-webview", 6], ["expo-sharing", 2], ["expo-navigation-bar", 1], ["@expo/ui", 3]] as const) {
  const library = folderOf(name), { version } = await json(join(library, "package.json"));

  it(`patches exactly the installed version of ${name}, which is Expo's`, async () => {
    assert.deepEqual(Object.keys(patches).filter(key => key.startsWith(`${name}@`)), [`${name}@${version}`],
      "Look at every line of the patch again for a new version, then try it on both systems");
    const { [name]: asked } = (await json(join(app, "package.json"))).dependencies;
    assert.equal(asked.replace("~", ""), version);
    assert.equal((await json(createRequire(join(app, "package.json")).resolve("expo/bundledNativeModules.json")))[name], asked);
  });

  it(`has every line of the patch in the installed ${name}`, async () => {
    const parts = (await readFile(join(repository, patches[`${name}@${version}`]!), "utf8")).split(/^diff --git .*$/m).slice(1);
    assert.ok(parts.length >= files);
    for (const file of parts) {
      const path = file.match(/^\+\+\+ b\/(.+)$/m)![1]!, installed = await readFile(join(library, path), "utf8");
      // Each hunk as it has to look afterwards: with what was added and without what was taken out.
      for (const hunk of file.split(/^@@ .*$/m).slice(1)) {
        const after = hunk.split("\n").slice(1).filter(line => /^[ +]/.test(line)).map(line => line.slice(1)).join("\n");
        assert.ok(installed.includes(after), `${path} is not patched:\n${after}`);
      }
    }
  });
}

it("builds what is patched for Android from its source", async () => {
  const { buildFromSource } = (await json(join(app, "package.json"))).expo.autolinking.android, missing = [];
  for (const [key, path] of Object.entries(patches)) {
    if (!/^diff --git a\/android\//m.test(await readFile(join(repository, path), "utf8"))) continue;
    const name = key.replace(/@[^@]+$/, ""), { android } = await json(join(folderOf(name), "expo-module.config.json")).catch(() => ({}));
    // Expo brings such a package ready built, and Gradle would take that without a word.
    if (android?.publication && !buildFromSource.includes(name.replace(/^@/, "").replace("/", "-"))) missing.push(name);
  }
  assert.deepEqual(missing, []);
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
  assert.match(sources.get("RNCWebViewManagerImpl.kt")!, /if \(source\.hasKey\("uri"\)\) \{\n.*\n +if \(client\.ownPage \|\| client\.copy != null\) return\b/);
  // Once the page is there, no later load counts as the app's.
  assert.match(locked, /fun onPageCommitVisible\(.*\{\n {4}expected\.set\(false\)\n/);
  const iphone = await readFile(join(library, "apple/RNCWebViewImpl.m"), "utf8"), setup = iphone.split("- (void)resetupScripts:")[1]!;
  // After the `return` comes what the library would add to every page.
  assert.match(setup, /^.*\{\n.*removeAllUserScripts\];\n {2}if \(_ownPage\) \[self letOwnPageSpeak:.*\];\n {2}if \(self\.atStartScript\) .*\];\n {2}return;/);
  assert.equal(iphone.split("letOwnPageSpeak:").length, 3);
  assert.match(iphone, /didReceiveScriptMessage:.*\n\{\n {2}if \(!_ownPage \|\| message\.webView != _webView \|\| !message\.frameInfo\.isMainFrame \|\| .*\) return;/);
  // Without a place in the history, going back in an artifact would mean the page around it.
  assert.match(iphone, /\[_webView loadSimulatedRequest:\[NSURLRequest requestWithURL:baseURL\] responseHTMLString:html\];/);
  assert.equal(iphone.includes("[_webView loadHTMLString:"), false);
});

it("answers for a kept copy from the phone alone, and only with the one that the view began with", async () => {
  const read = (path: string) => readFile(join(library, path), "utf8"), android = "android/src/main/java/com/reactnativecommunity/webview";
  const [locked, manager, copy, iphone, handler] = await Promise.all([`${android}/LockedWebView.kt`, `${android}/RNCWebViewManagerImpl.kt`, `${android}/KeptCopy.kt`, "apple/RNCWebViewImpl.m", "apple/RNCKeptCopy.m"].map(read));
  // Every view, also one of a server, leaves nothing under such a name to the network.
  assert.match(locked!, /\n {4}else if \(KeptCopy\.owns\(request\.url\.host\)\) answered\(request\) else null\n/);
  assert.match(locked!, /private fun answered\(request: WebResourceRequest\): WebResourceResponse \{\n/);
  assert.match(copy!, /fun owns\(host: String\?\) = .*\.endsWith\("\.invalid", ignoreCase = true\)/);
  assert.match(locked!, /web\.lockedTo\) && copy\?\.has\(request\.url\.encodedPath \?: "\/"\) != false\)/);
  // It is there before anything loads, and no later one takes its place.
  assert.equal(manager!.split("KeptCopy(").length, 2);
  assert.ok(manager!.indexOf("client.copy = KeptCopy(it)") < manager!.indexOf("view.loadUrl(url!!, headerMap)"));
  assert.match(manager!, /if \(open\) return .*\n +view\.keptCopy\?\.let \{\n/);
  assert.equal(iphone!.split("[[RNCKeptCopy alloc]").length, 2);
  assert.match(iphone!, /_copy = \[\[RNCKeptCopy alloc\].*\n +\[wkWebViewConfig setURLSchemeHandler:_copy forURLScheme:RNCKeptCopy\.scheme\];\n {2}\}\n {2}\[self resetupScripts:wkWebViewConfig\];/);
  assert.match(iphone!, /\n +\|\| \(_copy && !\[_copy opens:action\.request\.URL\]\);\n/);
  // Both end with the view, and refuse all that is not a GET.
  assert.match(iphone!, /\n {2}\[_copy close\];\n {2}_copy = nil;/);
  assert.match(copy!, /\n {4}if \(method != "GET"\) return none\(405,/);
  assert.match(handler!, /isEqualToString:@"GET"\]\) return \[self answer:task status:405 headers:nil\];/);
});

it("answers each of a page's three dialogs once on an iPhone, also when the page is left", async () => {
  const source = await readFile(join(library, "apple/RNCWebViewImpl.m"), "utf8");
  const body = (start: string, end: string) => { const from = source.indexOf(start); assert.ok(from > 0, start); return source.slice(from, source.indexOf(end, from)); };
  // The system ends the app if a page gets no answer, or two.
  for (const kind of ["AlertPanelWithMessage", "ConfirmPanelWithMessage", "TextInputPanelWithPrompt"]) {
    const asked = body(`webView runJavaScript${kind}:`, "#else").split("\n").filter(line => /completionHandler/.test(line)).slice(1);
    assert.match(asked[0]!, /if \(\[self refusesDialog\]\) return /);
    assert.match(asked[1]!, /once\)\(dispatch_block_t\) = \[self answerOf:alert orLeft:/);
    for (const line of asked.slice(2)) assert.match(line, /^ +once\(/);
  }
  assert.match(body("- (void)didMoveToWindow\n", "\n}"), /if \(self\.window == nil\) \[self leaveDialog\];/);
  assert.match(body("- (void)destroyWebView\n", "\n}"), /\[self leaveDialog\];/);
});

it("is used in one part only", async () => {
  const source = join(app, "src"), users = [];
  for (const file of await readdir(source, { recursive: true })) {
    if (/\.tsx?$/.test(file) && (await readFile(join(source, file), "utf8")).includes("react-native-webview")) users.push(file);
  }
  // The second one is not in a release, and shows that the patch holds without the part.
  assert.deepEqual(users.sort(), ["parts/artifact-view.tsx", "samples/hostile.tsx"]);
});

it("reads the sides of a turned page from the one picture that is taken for its other edges", async () => {
  const [iphone, bridge, android] = await Promise.all(["apple/RNCWebViewImpl.m", "apple/RNCWebView.mm", "android/src/main/java/com/reactnativecommunity/webview/PageEdges.kt"].map(path => readFile(join(library, path), "utf8")));
  // One place takes pictures, and nothing new asks for one or waits for the next.
  assert.deepEqual([iphone!, android!].map(source => source.match(/takeSnapshotWithConfiguration:|PixelCopy\.request\(/g)?.length), [1, 1]);
  assert.deepEqual([iphone!.split("[self look:").length, iphone!.split("[me look:").length, iphone!.split("performSelector:@selector(lookAtEdge)").length, android!.split("postDelayed").length], [2, 2, 3, 2]);
  // A new width brings the waiting look forward, in place of it, and a look that is under way then does not put it off again.
  assert.match(iphone!, /if \(_edges && _webView\.frame\.size\.width != self\.bounds\.size\.width\) \{\n +_resized = NSProcessInfo\.processInfo\.systemUptime;\n +\[NSObject cancelPreviousPerformRequestsWithTarget:self selector:@selector\(lookAtEdge\) object:nil\];\n +\[self performSelector:@selector\(lookAtEdge\) withObject:nil afterDelay:0\.25\];\n +\}\n[^}]*?_webView\.frame = self\.bounds;/);
  // While the phone turns, the picture is empty where the page has not grown to yet. That is no black: such a picture says nothing, and the next look comes soon.
  assert.ok(iphone!.includes(`NSString *name = most && at[3] < 255 ? @"" :`));
  assert.match(iphone!, /if \(sides && !\(left\.length && right\.length\)\) return then\(me, nil, nil\);\n +NSString \*top = /);
  assert.match(iphone!, /afterDelay:[^\n]+\n +if \(!color\) return;\n/);
  // Only beside a page that does not fill the screen. Upright all is as before.
  assert.match(iphone!, /BOOL beside = wide < page\.window\.bounds\.size\.width - 1,/);
  assert.match(iphone!, /\[self look:beside \? page\.bounds : starts \? CGRectMake\(0, top, 2, 2\) : CGRectMake\(0, 0, wide, MAX\(page\.safeAreaInsets\.top, 20\)\) sides:beside then:/);
  assert.match(iphone!, /strip\.snapshotWidth = sides \? @64 : @16;/);
  assert.match(android!, /if \(web\.width < web\.rootView\.width\) picture\(0, web\.height, 64\) \{ all ->\n/);
  assert.match(android!, /\} else picture\(0, 1, 1\) \{ top -> picture\(web\.height - 1, 1, 1\) \{ bottom ->\n/);
  // All four go to the app.
  for (const side of ["left", "right"]) {
    assert.ok(iphone!.includes(`@"${side}": edges[`));
    assert.ok(bridge!.includes(`.${side} = nullSafeString([dictionary valueForKey:@"${side}"])`));
    assert.ok(android!.includes(`"${side}"`));
  }
});

it("looks again soon after a turn, and once a second at most when no picture comes", async () => {
  const source = await readFile(join(library, "apple/RNCWebViewImpl.m"), "utf8"), [, delay] = /\[me performSelector:@selector\(lookAtEdge\) withObject:nil afterDelay:(.+)\];/.exec(source)!;
  assert.ok(source.includes("NSTimeInterval since = NSProcessInfo.processInfo.systemUptime - me->_resized;"));
  // It reads as JavaScript too, so it runs here with a clock of its own.
  const wait = new Function("loads", "loading", "color", "since", `return ${delay!.replace("me->_webView.loading", "loading").replace("NSProcessInfo.processInfo.systemUptime - me->_resized", "since")}`) as (loads: boolean, loading: boolean, color: boolean, since: number) => number;
  /** When it looks in ten seconds, in hundredths of a second after `width`, the time of the last new width. */
  const looks = (from: number, color: boolean, width = 0) => { const all = []; for (let now = from; now < from + 1000; now += Math.round(100 * wait(false, false, color, (now - width) / 100))) { all.push(now); assert.ok(all.length < 500); } return all; };
  // A new width brings the first one after a quarter of a second. Without a picture it is quick only in the first second.
  assert.deepEqual(looks(25, false), [25, 35, 45, 55, 65, 75, 85, 95, 105, 205, 305, 405, 505, 605, 705, 805, 905, 1005]);
  assert.deepEqual(looks(0, false, -1e6), [0, 100, 200, 300, 400, 500, 600, 700, 800, 900]);
  assert.deepEqual([wait(false, false, false, 0.3), wait(true, true, false, 0.3)], [0.1, 0.1]);
  // With one it is as it was.
  assert.deepEqual([looks(10, true).slice(0, 4), looks(30, true).slice(0, 3)], [[10, 35, 135, 235], [30, 130, 230]]);
  // The end of loading comes first, with a picture or without.
  assert.deepEqual([true, false].map(color => [wait(true, false, color, 0.1), wait(true, false, color, 100)]), [[0, 0], [0, 0]]);
});

it("gives an iPhone's pages one script of the app, in a world that no page sees and that has no way to the app", async () => {
  const source = await readFile(join(library, "apple/RNCWebViewImpl.m"), "utf8"), of = (start: string) => source.split(`\n- (void)${start}`)[1]!.split("\n}\n")[0]!;
  // The only place that makes it, and always in that world.
  assert.equal(source.split("self.atStartScript =").length, 2);
  assert.match(of("setInjectedJavaScriptBeforeContentLoaded:"), /self\.atStartScript = source == nil \? nil : \[\[WKUserScript alloc\] initWithSource:source\n[^;]*\n +inContentWorld:\[WKContentWorld worldWithName:@"reslope-place"\]\];/);
  // Before the `return` there is nothing else, and the world's name is nowhere near a message handler.
  const [added] = of("resetupScripts:").split("\n  return;");
  assert.equal(added!.split("addUserScript:").length, 2);
  assert.match(added!, /\n {2}if \(self\.atStartScript\) \[wkWebViewConfig\.userContentController addUserScript:self\.atStartScript\];$/);
  assert.equal(source.split('@"reslope-place"').length, 2);
  // Handlers are for the page's own world, which the patch never gets to, or for the one of the app's own page.
  for (const [, world] of source.matchAll(/addScriptMessageHandler:[^;]*contentWorld:(\S+)/g)) assert.equal(world, "apart");
  assert.match(source, /WKContentWorld \*apart = \[WKContentWorld worldWithName:@"reslope"\];/);
});

it("puts only the app's own fixed text there, and only on an iPhone", async () => {
  const source = join(app, "src"), found = [];
  for (const file of await readdir(source, { recursive: true })) {
    if (!/\.tsx?$/.test(file)) continue;
    for (const [line] of (await readFile(join(source, file), "utf8")).matchAll(/.*\binjectedJavaScript.*/g)) found.push([file, line]);
  }
  assert.deepEqual(found, [["parts/artifact-view.tsx", 'const placed = (): WebViewProps => Platform.OS === "ios" ? { injectedJavaScriptBeforeContentLoaded: keepsPlace, injectedJavaScriptBeforeContentLoadedForMainFrameOnly: false } : {};']]);
  // Nothing is put into the text.
  const text = await readFile(join(app, "../../packages/contracts/src/page-place.ts"), "utf8");
  assert.match(text, /^\/\*\*[^`]*\*\/\nexport const keepsPlace = `[^`]*`;\n$/);
  assert.equal(text.includes("${"), false);
});
