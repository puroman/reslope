import assert from "node:assert/strict";
import { afterEach, beforeEach, it, mock } from "node:test";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { Platform } from "react-native";
import type { WebViewProps } from "react-native-webview";
import { ArtifactView, type Edges } from "../src/parts/artifact-view.tsx";
import { setAllowsHttp } from "../src/settings.ts";

const address = "https://team.example.test/api/preview/report~key/";
let root: Root;
let links: string[];
let stops: number;
let fails: string[];
let shows: number;
let edges: Edges[];
const draw = (to = address, name = "ver_1") => act(async () => root.render(<ArtifactView address={to} page={name} onFail={why => fails.push(why)} onLink={link => links.push(link)} onShow={() => { shows++; }} onEdges={each => edges.push(each)} onStop={() => { stops++; }} />));
const page = () => document.querySelector("iframe");
const finger = (type: string, pageX = 100, pageY = 100) => act(async () => { page()!.dispatchEvent(Object.assign(new window.Event(type, { bubbles: true }), { pageX, pageY })); });
const tap = async () => { await finger("touchstart"); await finger("touchend"); };
/** The patched library has looked at what is on the screen. */
const look = (top: string, bottom = top) => act(async () => (webView.told as { onPageEdges: (event: object) => void }).onPageEdges({ nativeEvent: { top, bottom } }));
/** The patched library reports a link that it refused to load. */
const report = (targetUrl: string) => act(async () => webView.told.onOpenWindow!({ nativeEvent: { targetUrl } } as Parameters<NonNullable<WebViewProps["onOpenWindow"]>>[0]));

beforeEach(() => {
  links = [];
  stops = 0;
  fails = [];
  shows = 0;
  edges = [];
  webView.told = {};
  webView.scripts.length = 0;
  webView.made = 0;
  announced.length = 0;
  root = createRoot(document.body.appendChild(document.createElement("main")));
});
afterEach(async () => {
  await act(async () => root.unmount());
  document.body.replaceChildren();
  setAllowsHttp(false);
  phone.files.clear();
});

// Each of these closes something. Look at `bun run --cwd apps/mobile hostile` on both systems before you change one.
it("tells the library exactly this", async () => {
  await draw();
  const { ref: _view, onFileDownload, onOpenWindow, onContentProcessDidTerminate, onRenderProcessGone, onLoad, onLoadStart, onLoadProgress, onPageEdges, onError, onHttpError, renderError, ...told } = webView.told as WebViewProps & { ref: unknown; onPageEdges: unknown };
  for (const handler of [onFileDownload, onOpenWindow, onContentProcessDidTerminate, onRenderProcessGone, onLoad, onLoadStart, onLoadProgress, onPageEdges, onError, onHttpError, renderError]) assert.equal(typeof handler, "function");
  assert.deepEqual(told, {
    source: { uri: address },
    dialogTitle: "Message from this artifact",
    incognito: true,
    cacheEnabled: false,
    domStorageEnabled: false,
    saveFormDataDisabled: true,
    sharedCookiesEnabled: false,
    thirdPartyCookiesEnabled: false,
    allowFileAccess: false,
    allowFileAccessFromFileURLs: false,
    allowUniversalAccessFromFileURLs: false,
    allowsInlineMediaPlayback: true,
    allowsPictureInPictureMediaPlayback: false,
    allowsProtectedMedia: false,
    enableApplePay: false,
    geolocationEnabled: false,
    mediaCapturePermissionGrantType: "deny",
    paymentRequestEnabled: false,
    javaScriptCanOpenWindowsAutomatically: false,
    setSupportMultipleWindows: false,
    allowsBackForwardNavigationGestures: false,
    allowsLinkPreview: false,
    autoManageStatusBarEnabled: false,
    mixedContentMode: "never",
    webviewDebuggingEnabled: false,
    originWhitelist: ["*"],
  });
});

it("loads a preview of a server and nothing else", async () => {
  for (const wrong of ["", "nonsense", "javascript:alert(1)", "file:///api/preview/x/", "data:text/html,/api/preview/", "https://team.example.test/", "https://team.example.test/settings?to=/api/preview/", "https://me@team.example.test/api/preview/x/", "https://:secret@team.example.test/api/preview/x/", "https://team.example.test/api/preview/", "https://team.example.test/api/preview/x", "https://team.example.test/api/preview//x"]) {
    await draw(wrong);
    assert.equal(page(), null, wrong);
  }
  await draw("https://team.example.test/base/api/preview/x/?v=2");
  assert.deepEqual(webView.told.source, { uri: "https://team.example.test/base/api/preview/x/?v=2" });
});

it("keeps to http only with the person's yes", async () => {
  const plain = "http://team.example.test/api/preview/x/";
  await draw(plain);
  assert.equal(page(), null);
  setAllowsHttp(true);
  await draw(`${plain}?again`);
  assert.ok(page());
});

it("makes a new web view for another page or server", async () => {
  await draw();
  await draw();
  assert.equal(webView.made, 1);
  await draw("https://team.example.test/api/preview/other/", "ver_2");
  assert.equal(webView.made, 2);
  await draw("https://other.example.test/api/preview/other/", "ver_2");
  assert.deepEqual([webView.made, webView.scripts], [3, []]);
});

/** What the scripts of the app make of a page's `<base>`. */
const base = (href: string | undefined) => {
  const element = href === undefined ? null : { href }, document = { querySelector: () => element };
  const answers = webView.scripts.map(script => (0, eval)(`document => eval(${JSON.stringify(script)})`)(document));
  assert.deepEqual(new Set(answers), new Set([undefined]));
  return element?.href;
};

const answered = () => act(async () => webView.told.onLoadProgress!({ nativeEvent: { progress: 0.5 } } as never));

it("lets the first load go on when its address is renewed meanwhile, even twice", async () => {
  const [second, third] = ["key2", "key3"].map(key => `https://team.example.test/api/preview/report~${key}/`);
  await draw();
  await draw(second);
  await draw(third);
  assert.deepEqual([webView.told.source, webView.scripts, webView.made], [{ uri: address }, [], 1]);
  await answered();
  assert.deepEqual([webView.told.source, webView.made], [{ uri: third }, 1]);
  assert.equal(base(`${address}part/`), `${third}part/`);
});

it("knows the folder that the page has, however often it was renewed before the page was there", async () => {
  const [second, third] = ["key2", "key3"].map(key => `https://team.example.test/api/preview/report~${key}/`);
  await draw();
  await answered();
  await draw(second);
  await draw(third);
  webView.scripts.length = 0;
  await act(async () => webView.told.onLoad!({} as never));
  assert.equal(base(address), third);
});

it("says once for each web view that a page can be seen, and never for one that did not come", async () => {
  await draw();
  await answered();
  assert.equal(shows, 0);
  await look("");
  await look("#ffffff");
  await act(async () => webView.told.onLoad!({} as never));
  await draw("https://team.example.test/api/preview/report~key2/");
  assert.equal(shows, 1);
  await draw(address, "ver_2");
  await act(async () => {
    webView.told.onHttpError!({ nativeEvent: { statusCode: 404 } } as never);
    webView.told.onLoad!({} as never);
  });
  assert.deepEqual([shows, fails], [1, ["missing"]]);
});

it("shows a page that has nothing to see too, once it is there", async () => {
  await draw();
  await act(async () => webView.told.onLoad!({} as never));
  assert.equal(shows, 1);
});

it("passes on the colors at the edges of the page, but not that they are not known yet", async () => {
  await draw();
  await look("");
  await look("#0b1020", "#ffffff");
  assert.deepEqual(edges, [{ top: "#0b1020", bottom: "#ffffff" }]);
});

it("gives an open page its renewed address, and loads nothing again", async () => {
  const next = "https://team.example.test/api/preview/report~$&'\"key2/", last = "https://team.example.test/api/preview/report~key3/";
  await draw();
  await answered();
  await act(async () => webView.told.onLoad!({} as never));
  assert.deepEqual(webView.scripts, []);
  await draw(next);
  assert.deepEqual([webView.made, webView.told.source], [1, { uri: new URL(next).href }]);
  assert.equal(webView.scripts.length, 1);
  assert.equal(base(`${address}part/`), `${new URL(next).href}part/`);
  assert.equal(base("https://elsewhere.example.test/"), "https://elsewhere.example.test/");
  assert.equal(base(undefined), undefined);
  // Its next page may have been on the way with the old address.
  webView.scripts.length = 0;
  await act(async () => webView.told.onLoad!({} as never));
  assert.equal(base(address), new URL(next).href);
  await draw(last);
  assert.equal(base(new URL(next).href), last);
  assert.equal(webView.made, 1);
});

it("says why a page did not come, and is empty until it gets another address", async () => {
  const answer = (statusCode: number) => webView.told.onHttpError!({ nativeEvent: { statusCode } } as never);
  for (const [count, [fail, why]] of ([[() => answer(404), "missing"], [() => answer(410), "missing"], [() => answer(503), "problem"], [() => answer(403), "problem"], [() => webView.told.onError!({} as never), "unreachable"]] as const).entries()) {
    await draw(`${address}?${count}`);
    assert.ok(page());
    await act(async () => fail());
    await draw(`${address}?${count}`);
    assert.deepEqual([fails.at(-1), fails.length, page(), document.body.textContent], [why, count + 1, null, ""]);
  }
});

it("takes a page that is a download for a problem, also one that its server sent on", async () => {
  await draw();
  await act(async () => webView.told.onFileDownload!({ nativeEvent: { downloadUrl: `${address}file.zip` } } as never));
  assert.deepEqual([fails, page()], [["problem"], null]);
});

it("says only once why a page did not come", async () => {
  await draw();
  await act(async () => {
    const { onHttpError, onFileDownload, onError } = webView.told;
    onHttpError!({ nativeEvent: { statusCode: 404 } } as never);
    onFileDownload!({ nativeEvent: { downloadUrl: address } } as never);
    onError!({} as never);
  });
  assert.deepEqual(fails, ["missing"]);
});

it("takes a page that Android ends without a beginning for a problem", async () => {
  const system = Platform.OS, done = () => act(async () => webView.told.onLoadProgress!({ nativeEvent: { progress: 1 } } as never));
  Platform.OS = "android";
  try {
    await draw();
    await act(async () => webView.told.onLoadStart!({} as never));
    await done();
    assert.deepEqual(fails, []);
    await draw(address, "ver_2");
    await done();
    assert.deepEqual([fails, page()], [["problem"], null]);
  } finally {
    Platform.OS = system;
  }
});

it("does not wait for ever for an answer, but for a slow page", async () => {
  const progress = (value: number) => act(async () => webView.told.onLoadProgress!({ nativeEvent: { progress: value } } as never));
  mock.timers.enable({ apis: ["setTimeout"] });
  try {
    await draw();
    // How Android writes a tenth.
    await progress(Math.fround(0.1));
    await act(async () => mock.timers.tick(19_000));
    assert.deepEqual(fails, []);
    await act(async () => mock.timers.tick(1_000));
    assert.deepEqual([fails, page()], [["unreachable"], null]);
    await draw(`${address}?again`);
    await progress(0.3);
    await act(async () => mock.timers.tick(90_000));
    assert.deepEqual(fails, ["unreachable"]);
    assert.ok(page());
  } finally {
    mock.timers.reset();
  }
});

it("passes on a web link that a person tapped, and no other", async () => {
  await draw();
  await report("https://example.test/script");
  assert.deepEqual(links, []);
  await tap();
  for (const other of ["tel:123", "javascript:alert(1)", "dev.reslope.app:/signed-in", "intent://x", "about:blank", "", "https://reslope.app@evil.test/", "https://:reslope.app@evil.test/"]) await report(other);
  assert.deepEqual(links, []);
  await report("https://example.test/tapped");
  assert.deepEqual(links, ["https://example.test/tapped"]);
  // The same tap opens nothing more.
  await report("https://example.test/script");
  assert.equal(links.length, 1);
});

it("keeps the address of a preview to itself", async () => {
  await draw("https://team.example.test/base/api/preview/report~key/");
  await draw("https://team.example.test/base/api/preview/report~key2/");
  const server = "https://team.example.test";
  for (const secret of ["/base/api/preview/report~key/part.html", "/base/api/preview/report~key2/", "/base/api/preview/other/", "/base/api/%70review/report~key/", "/base/api//preview/report~key/", "/base/api/preview/report~key/%"]) {
    await tap();
    await report(server + secret);
    await report(server.replace("https", "http") + secret);
    await report(`${server}.${secret}`);
  }
  assert.deepEqual(links, []);
  for (const link of [`${server}/base/a/report`, "https://example.test/api/preview/x/"]) {
    await tap();
    await report(link);
  }
  assert.deepEqual(links, [`${server}/base/a/report`, "https://example.test/api/preview/x/"]);
});

it("takes a link for a script's until the touch has ended", async () => {
  await draw();
  await tap();
  await finger("touchstart");
  await report("https://example.test/script");
  assert.deepEqual(links, []);
  await finger("touchend");
  await report("https://example.test/tapped");
  assert.deepEqual(links, ["https://example.test/tapped"]);
});

it("takes a link during scrolling for a script's", async () => {
  await draw();
  await finger("touchstart");
  await finger("touchmove", 104, 104);
  await finger("touchend", 104, 104);
  await report("https://example.test/tapped");
  assert.equal(links.length, 1);
  for (const how of ["touchmove", "touchcancel"]) {
    await finger("touchstart");
    await finger(how, 100, 130);
    await report("https://example.test/script");
    await finger("touchend", 100, 130);
    await report("https://example.test/script");
  }
  assert.equal(links.length, 1);
});

for (const event of ["onContentProcessDidTerminate", "onRenderProcessGone"] as const) {
  it(`says that a page stopped and opens it again (${event})`, async () => {
    await draw();
    await act(async () => (webView.told[event] as () => void)());
    assert.equal(page(), null);
    assert.match(document.body.textContent!, /This page stopped/);
    assert.deepEqual([stops, announced], [1, ["This page stopped"]]);
    // A renewed address does not open it by itself.
    await draw("https://team.example.test/api/preview/report~key2/");
    assert.equal(page(), null);
    await act(async () => document.querySelector<HTMLElement>('[role="button"]')!.click());
    assert.ok(page());
    assert.deepEqual([stops, webView.made], [1, 2]);
  });
}
