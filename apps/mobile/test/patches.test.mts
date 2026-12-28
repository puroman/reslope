import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { describe, it } from "node:test";
import { setTimeout as wait } from "node:timers/promises";
import { fileURLToPath } from "node:url";
// @ts-expect-error jsdom ships no types
import { JSDOM } from "jsdom";

// The web view is safe for an untrusted page only with its patch, and Expo's share extension takes a page only with its own. Bun installs another version without a word about it.
const app = dirname(dirname(fileURLToPath(import.meta.url))), repository = join(app, "../..");
const json = async (path: string) => JSON.parse(await readFile(path, "utf8"));
const folderOf = (name: string) => dirname(createRequire(join(app, "package.json")).resolve(`${name}/package.json`));
const library = folderOf("react-native-webview");
const patches = (await json(join(repository, "package.json"))).patchedDependencies as Record<string, string>;

for (const [name, files] of [["react-native-webview", 6], ["expo-sharing", 2], ["@expo/ui", 3]] as const) {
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
  assert.match(setup, /^.*\{\n.*removeAllUserScripts\];\n {2}if \(_ownPage\) \[self letOwnPageSpeak:.*\];\n {2}return;/);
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

describe("the script that keeps an iPhone's page at its place while the phone turns", async () => {
  const source = await readFile(join(library, "apple/RNCWebViewImpl.m"), "utf8"), start = source.indexOf("- (void)keepPlace\n");
  const own = source.slice(start, source.indexOf("\n}\n", start)), script = [...own.matchAll(/^ {4}@"(.*)"$/gm)].map(([, line]) => line!.replaceAll('\\"', '"')).join("");
  /** Where a paragraph is in the page, how high it and the page are, and the size of the screen. */
  type Layout = { from: number; high: number; page: number; screen: [number, number] };
  const upright: Layout = { from: 1090, high: 40, page: 5000, screen: [400, 800] };
  const turned: Layout = { from: 590, high: 20, page: 3000, screen: [800, 400] };
  /** Turned, an iPhone makes the text larger a moment later. */
  const grown: Layout = { from: 890, high: 30, page: 4000, screen: [800, 400] };
  /** An upright page that is scrolled to 900, so the line at a quarter of the screen is a quarter into the paragraph. */
  const open = () => {
    const { window: page } = new JSDOM("<p>Text</p>", { runScripts: "outside-only", pretendToBeVisual: true }), root = page.document.documentElement, text = page.document.querySelector("p")!;
    let now = upright, at = 900, moves = 0;
    const scroll = (to: number) => { at = Math.max(0, Math.min(to, now.page - now.screen[1])); };
    Object.defineProperties(root, {
      scrollTop: { get: () => at, set: scroll }, scrollHeight: { get: () => now.page }, clientHeight: { get: () => now.screen[1] },
      scrollBy: { value: ({ top }: { top: number }) => { if (Math.abs(top) > 1) moves++; scroll(at + top); } },
    });
    Object.defineProperties(page, { innerWidth: { get: () => now.screen[0] }, innerHeight: { get: () => now.screen[1] } });
    page.document.elementFromPoint = () => text;
    text.getBoundingClientRect = () => ({ top: now.from - at, height: now.high }) as DOMRect;
    return {
      page, text, scroll, keep: () => page.eval(script), moves: () => moves,
      lay: (next: Layout) => { const wide = now.screen[0]; now = next; scroll(at); if (wide !== next.screen[0]) page.dispatchEvent(new page.Event("resize")); },
      /** How far the place in the paragraph is from the line. */
      off: () => Math.round(now.from + now.high / 4 - at - now.screen[1] / 4),
    };
  };

  it("brings back what was there, also after the text has grown and after a second change of the width", async () => {
    const one = open();
    one.keep();
    one.lay(turned);
    assert.equal(one.off(), 0);
    await wait(100);
    one.lay(grown);
    await wait(100);
    assert.equal(one.off(), 0);
    // The app makes room for the notch. The place is still the one from before the turn.
    one.keep();
    one.lay({ ...grown, from: 910, screen: [700, 400] });
    await wait(400);
    assert.equal(one.off(), 0);
    // It has rested, so what comes later is the page's own.
    one.lay({ ...grown, from: 1200, screen: [700, 400] });
    await wait(100);
    assert.equal(one.off(), 290);
    one.page.close();
  });

  it("leaves the page alone after a touch, a move of the page's own or a fault", async () => {
    const after = async (act: (one: ReturnType<typeof open>) => void) => {
      const one = open();
      one.keep();
      one.lay(turned);
      const moves = one.moves();
      act(one);
      one.lay(grown);
      await wait(100);
      const more = one.moves() - moves;
      one.page.close();
      return more;
    };
    assert.equal(await after(() => {}), 1);
    for (const own of ["touchstart", "touchmove", "wheel", "keydown"]) assert.equal(await after(({ page }) => page.dispatchEvent(new page.Event(own))), 0, own);
    assert.equal(await after(({ scroll }) => scroll(100)), 0);
    assert.equal(await after(({ text }) => { text.getBoundingClientRect = () => { throw new Error("Gone"); }; }), 0);
  });

  it("ends after a second, however long the page goes on changing", async () => {
    const one = open();
    one.keep();
    one.lay(turned);
    for (let step = 1; step <= 13; step++) { one.lay({ ...turned, from: 590 + step }); await wait(100); }
    const moves = one.moves();
    assert.ok(moves > 0);
    one.lay({ ...turned, from: 900 });
    await wait(100);
    assert.equal(one.moves(), moves);
    one.page.close();
  });

  it("is in a world of its own without a way to the app, says nothing, and runs only for another width", () => {
    assert.match(own, /inContentWorld:\[WKContentWorld worldWithName:@"reslope-place"\] completionHandler:nil\];$/);
    assert.equal(source.split('@"reslope-place"').length, 2);
    assert.doesNotMatch(script, /webkit|postMessage|text|html|value|location|cookie|fetch/i);
    assert.equal(source.split("[self keepPlace]").length, 2);
    assert.match(source, /_webView\.frame\.size\.width != self\.bounds\.size\.width\) \[self keepPlace\];\n\n.*\n {2}_webView\.frame = self\.bounds;/);
  });
});
