import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it, mock } from "node:test";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { Platform } from "react-native";
import type { WebViewProps } from "react-native-webview";
import { pageAround, type FromPage, type ToPage } from "../src/artifact-bridge.ts";
import type { OpenCopy } from "../src/copy.ts";
import { ArtifactView, type Edges } from "../src/parts/artifact-view.tsx";
import type { PageAnswer, PageQuestion } from "../src/page-comments.ts";
import { keepsPlace } from "@reslope/contracts/page-place";
import { setAllowsHttp } from "../src/settings.ts";
import { at, fromScript, heading, toScript } from "./page-script.ts";

const system = Platform.OS;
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
const look = (top: string, bottom = top) => act(async () => (webView.told as { onPageEdges: (event: object) => void }).onPageEdges({ nativeEvent: { top, bottom, left: "", right: "#c2185b" } }));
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
  Platform.OS = system;
});

// Each of these closes something. Look at `bun run --cwd apps/mobile hostile` on both systems before you change one.
it("tells the library exactly this", async () => {
  await draw();
  const { ref: _view, onFileDownload, onOpenWindow, onContentProcessDidTerminate, onRenderProcessGone, onLoad, onLoadStart, onLoadProgress, onPageEdges, onError, onHttpError, onMessage, renderError, ...told } = webView.told as WebViewProps & { ref: unknown; onPageEdges: unknown };
  for (const handler of [onFileDownload, onOpenWindow, onContentProcessDidTerminate, onRenderProcessGone, onLoad, onLoadStart, onLoadProgress, onPageEdges, onError, onHttpError, onMessage, renderError]) assert.equal(typeof handler, "function");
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

const copy: OpenCopy = { folder: "file:///documents/copies/1/", server: "https://team.example.test", path: "/api/preview/report~key/", kept: "what is in it" };
const drawCopy = (which = copy) => act(async () => root.render(<ArtifactView copy={which} onFail={why => fails.push(why)} onLink={link => links.push(link)} />));

/** What the library would run in every page. */
const scripts = () => Object.entries(webView.told).filter(([key]) => /^injected/.test(key));

it("opens a kept copy with the same locks, under a new name each time", async () => {
  await draw();
  const locks = Object.keys(webView.told).filter(key => key !== "onMessage");
  for (const [system, name] of [["ios", /^reslope-copy:\/\/[0-9a-f]{32}\/api\/preview\/report~key\/$/], ["android", /^https:\/\/[0-9a-f]{32}\.invalid\/api\/preview\/report~key\/$/]] as const) {
    Platform.OS = system;
    const seen = new Set<string>(), made = webView.made;
    for (const which of [copy, copy, { ...copy, folder: "file:///documents/copies/2/" }, copy]) {
      await drawCopy(which);
      const { uri } = webView.told.source as { uri: string };
      assert.match(uri, name);
      seen.add(uri);
    }
    assert.deepEqual([seen.size, webView.made - made], [3, 3]);
    // No way for messages, and no script but the fixed one.
    assert.deepEqual(Object.keys(webView.told).filter(key => !locks.includes(key) && !key.startsWith("injected")), ["keptCopy", "onMessage"]);
    assert.deepEqual(scripts(), system === "ios" ? [["injectedJavaScriptBeforeContentLoaded", keepsPlace], ["injectedJavaScriptBeforeContentLoadedForMainFrameOnly", false]] : []);
    assert.deepEqual([(webView.told as { keptCopy?: string }).keptCopy, webView.told.onMessage, webView.scripts], ["what is in it", undefined, []]);
    await act(async () => root.render(null));
  }
});

it("opens another copy after one that failed, also if it begins at the same path", async () => {
  await drawCopy();
  const { made } = webView;
  await act(async () => webView.told.onError!({} as never));
  assert.deepEqual([page(), fails], [null, ["unreachable"]]);
  await drawCopy({ ...copy, folder: "file:///documents/copies/2/" });
  assert.equal(webView.made, made + 1);
  assert.ok(page());
});

it("passes on a tapped link of a copy, but none to a preview of its server or to a copy", async () => {
  await drawCopy();
  for (const to of [address, "https://team.example.test/api/preview/other~key/", `https://${"0".repeat(32)}.invalid/s/x`, "https://a.INVALID./"]) {
    await tap();
    await report(to);
  }
  assert.deepEqual(links, []);
  for (const to of ["https://team.example.test/s/other", "https://example.test/"]) {
    await tap();
    await report(to);
  }
  assert.deepEqual(links, ["https://team.example.test/s/other", "https://example.test/"]);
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
  assert.deepEqual(edges, [{ top: "#0b1020", bottom: "#ffffff", left: "", right: "#c2185b" }]);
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

it("begins with another file of the artifact if it is told to, and the whole artifact stays open to its links", async () => {
  const next = "https://team.example.test/api/preview/report~key2/";
  const drawFile = (file: string, to = address) => act(async () => root.render(<ArtifactView address={to} page="ver_1" file={file} onFail={why => fails.push(why)} onLink={() => {}} />));
  for (const [file, path] of [["more/b c.html", "more/b%20c.html"], ["what?#.html", "what%3F%23.html"], ["%2e%2e/a.html", "%252e%252e/a.html"], ["more/plan.PNG", "more/plan.PNG?__artifact_image=1"]] as const) {
    await act(async () => root.render(null));
    webView.scripts.length = 0;
    await drawFile(file);
    assert.deepEqual(webView.told.source, { uri: new URL(address).href + path });
    await answered();
    // With the patch this loads nothing, and the page may go anywhere in this folder.
    assert.deepEqual(webView.told.source, { uri: new URL(address).href });
    assert.deepEqual(webView.scripts, []);
  }
  webView.made = 0;
  await drawFile("more/plan.PNG", next);
  assert.deepEqual([webView.made, webView.told.source], [0, { uri: next }]);
  assert.ok(webView.scripts.at(-1)!.includes(JSON.stringify([new URL(address).href])));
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

describe("a question to the page about its comments", () => {
  const ask = {}, answers: PageAnswer[] = [], asks = (question?: PageQuestion, to = address) => act(async () => root.render(<ArtifactView address={to} page="ver_1" ask={question} onAnswer={said => answers.push(said)} onFail={() => {}} onLink={() => {}} />));
  const chosen = { type: "selected", anchor: heading, position: { x: 1, y: 2 } } as const, goes = () => webView.scripts.filter(script => /reslopeComments|reslope-mark/.test(script)).length;
  beforeEach(() => { answers.length = 0; mock.timers.enable({ apis: ["setInterval"] }); });
  afterEach(() => mock.timers.reset());

  it("puts something into the page only from the question to its end, and hears nothing else", async () => {
    await asks();
    await act(async () => webView.told.onMessage!({ nativeEvent: { data: "[]" } } as never));
    mock.timers.tick(1000);
    assert.equal(webView.scripts.length, 0);
    await asks(ask);
    assert.equal(toScript()[0]!.command.type, "markers");
    mock.timers.tick(300);
    assert.equal(webView.scripts.filter(script => script.includes("said.splice(0)")).length, 3);
    // Another address for the same page is not another question.
    const { length } = toScript();
    await asks(ask, "https://team.example.test/api/preview/report~key2/");
    assert.equal(toScript().length, length);
    await asks();
    assert.deepEqual([toScript().at(-1)!.command.type, webView.scripts.at(-1)!.includes("reslopeComments.end()")], ["cancel", true]);
    const last = goes();
    mock.timers.tick(1000);
    assert.equal(goes(), last);
    await fromScript({ type: "ready", filePath: "index.html" }, chosen);
    assert.deepEqual(answers, []);
  });

  it("is answered with a place only after a tap, which it marks", async () => {
    await asks(ask);
    await fromScript({ type: "ready", filePath: "index.html" });
    await fromScript(chosen);
    assert.equal(toScript().at(-1)!.command.type, "select");
    await tap();
    await fromScript(chosen);
    const { command } = toScript().at(-1)!;
    assert.ok(command.type === "locate");
    await fromScript(at(command.threadId));
    await act(() => new Promise(done => setTimeout(done, 170)));
    assert.match(webView.scripts.findLast(script => script.includes("reslope-mark"))!, /top:40px/);
    await act(() => new Promise(done => setTimeout(done, 320)));
    assert.deepEqual(answers, [{ place: heading }]);
  });
});

describe("a file that a page of an uploaded folder offers", () => {
  const next = "https://team.example.test/api/preview/report~key2/", files: string[] = [];
  const show = (to = address) => act(async () => root.render(<ArtifactView address={to} page="ver_1" onFile={path => { files.push(path); }} onFail={() => {}} onLink={() => {}} />));
  const loads = () => act(async () => webView.told.onLoad!({} as never)), says = (said: unknown) => act(async () => webView.told.onMessage!({ nativeEvent: { data: JSON.stringify(said) } } as never));
  const looks = () => webView.scripts.filter(script => script.includes("delete offer.file")).length;
  /** In steps, as Bun sets the clock to the end before it runs a timer. */
  const passes = (time: number) => act(async () => { for (let past = 0; past < time; past += 100) mock.timers.tick(100); });
  beforeEach(() => { files.length = 0; mock.timers.enable({ apis: ["setInterval", "Date"], now: 1e12 }); });
  afterEach(() => { mock.timers.reset(); screenReader.on = false; });

  it("is looked for only after a tap, for a second, in a page that can offer one", async () => {
    await show();
    await loads();
    assert.equal(webView.scripts.filter(script => script.includes("reslopeOffer={}")).length, 1);
    await tap();
    await passes(2000);
    assert.equal(looks(), 0);
    await says({ files: true });
    await passes(2000);
    assert.equal(looks(), 0);
    await tap();
    await passes(5000);
    assert.equal(looks(), 9);
    // The next page has to say it for itself.
    await loads();
    await tap();
    await passes(2000);
    assert.equal(looks(), 9);
  });

  it("comes to the app once for each tap, from the folders that the page has had and no other place", async () => {
    await show();
    await loads();
    await says({ files: true });
    await show(next);
    await answered();
    await says({ file: `${address}a.csv` });
    assert.deepEqual(files, []);
    await tap();
    await says({ file: "https://team.example.test/api/preview/other~key/a.csv" });
    await says({ file: `${address}data/a%20b.csv` });
    await says({ file: `${next}b.csv` });
    await tap();
    await says({ file: `${next}b.csv` });
    assert.deepEqual(files, ["data/a b.csv", "b.csv"]);
  });

  it("needs no touch while VoiceOver or TalkBack is on, which press without one", async () => {
    screenReader.on = true;
    await show();
    await loads();
    await passes(1000);
    assert.equal(looks(), 0);
    await says({ files: true });
    await passes(1000);
    assert.equal(looks(), 2);
    await says({ file: `${address}a.csv` });
    assert.deepEqual(files, ["a.csv"]);
    await act(async () => root.render(null));
    await passes(5000);
    assert.equal(looks(), 2);
  });

  it("is nothing in a copy that the phone keeps", async () => {
    await drawCopy();
    await loads();
    await tap();
    await passes(2000);
    assert.deepEqual([webView.told.onMessage, webView.scripts], [undefined, []]);
  });
});

describe("an artifact with shared data", () => {
  const baseUrl = "https://team.example.test/reslope", first = `${baseUrl}/api/preview/votes~key/`, next = `${baseUrl}/api/preview/votes~key2/`;
  let composes: string[], saves: string[], offers: string[], opens: boolean, unable: number, asked: { address: string; signal: AbortSignal }[], ids: number;
  const open = (to = first, { version = "ver_1", binding = "b1", file }: { version?: string; binding?: string; file?: string } = {}) => act(async () => root.render(
    <ArtifactView address={to} page={version} file={file} onFail={why => fails.push(why)} onLink={link => links.push(link)} onCompose={file => { composes.push(file); return opens; }} onSave={async name => { saves.push(name); return undefined; }} onFile={path => { offers.push(path); }} onShow={() => { shows++; }} onEdges={each => edges.push(each)} onStop={() => { stops++; }}
      shared={{ baseUrl, slug: "votes", binding, onUnable: () => { unable++; }, send: (address, init) => { asked.push({ address: String(address), signal: init!.signal! }); return new Promise(() => {}); } }} />));
  /** What the app told its page. */
  const heard = () => webView.scripts.map(script => { let message; new Function("artifactPage", script)((each: ToPage) => { message = each; }); return message as unknown as ToPage; });
  const start = () => heard().flatMap(each => "start" in each ? [each.start] : []).at(-1)!;
  const loads = () => act(async () => webView.told.onLoad!({} as never));
  const says = (message: FromPage, nonce = start().nonce) => act(async () => webView.told.onMessage!({ nativeEvent: { data: JSON.stringify({ nonce, id: ++ids, ...message }) } } as never));
  const comes = async () => { await open(); await loads(); await says({ op: "shown" }); };
  beforeEach(() => { [composes, saves, offers, opens, unable, asked, ids] = [[], [], [], true, 0, [], 0]; });

  it("tells the library as much as for every other page, and gives it the app's own page once", async () => {
    await draw();
    const { source: _uri, ref: _ref, onOpenWindow: _window, onLoadStart: _begun, onLoadProgress: _progress, onHttpError: _status, onLoad: _load, onError: _error, onFileDownload: _file, onPageEdges: _edges, onContentProcessDidTerminate: _end, onRenderProcessGone: _gone, onMessage: _message, ...same } = webView.told as WebViewProps & { ref: unknown; onPageEdges: unknown };
    await open();
    const { source, ref: _view, onMessage, onLoad, onError, onHttpError, onFileDownload, onPageEdges, onContentProcessDidTerminate, onRenderProcessGone, ...told } = webView.told as WebViewProps & { ref: unknown; onPageEdges: unknown };
    for (const handler of [onMessage, onLoad, onError, onHttpError, onFileDownload, onPageEdges, onContentProcessDidTerminate, onRenderProcessGone]) assert.equal(typeof handler, "function");
    assert.deepEqual(told, same);
    assert.deepEqual(source, { html: pageAround(baseUrl), baseUrl: "https://team.example.test/" });
    await open(next);
    assert.equal(webView.told.source, source);
    // The keys to the artifact are not in what the system gets as a page.
    assert.ok(!JSON.stringify(source).includes("votes~"));
  });

  it("starts the page once it is there, with a new one-time value for every view", async () => {
    await open();
    assert.deepEqual(webView.scripts, []);
    await loads();
    const { nonce, ...rest } = start();
    assert.match(nonce, /^[0-9a-f]{32}$/);
    assert.deepEqual([rest, webView.scripts.length], [{ address: first, binding: "b1", part: 192 * 1024 }, 1]);
    await open(first, { version: "ver_2" });
    await loads();
    assert.notEqual(start().nonce, nonce);
    assert.equal(webView.made, 2);
  });

  it("starts with another file of the artifact, and is told of a renewed address only", async () => {
    await open(first, { file: "more/b c.html" });
    await loads();
    assert.deepEqual([start().address, webView.scripts.length], [`${first}more/b%20c.html`, 1]);
    await open(next, { file: "more/b c.html" });
    assert.deepEqual([heard().at(-1), webView.made], [{ renew: next }, 1]);
  });

  it("is on the screen when the artifact says so, and has its colors from then on", async () => {
    await open();
    await loads();
    await look("#ffffff");
    assert.deepEqual([shows, edges], [0, []]);
    await says({ op: "shown" });
    await look("#0b1020", "#ffffff");
    await look("");
    assert.deepEqual([shows, edges], [1, [["#ffffff", "#ffffff"], ["#0b1020", "#ffffff"]].map(([top, bottom]) => ({ top, bottom, left: "", right: "#c2185b" }))]);
  });

  it("answers for what was opened, and hears nobody without the one-time value", async () => {
    await comes();
    await says({ op: "discover" }, "somebody");
    assert.deepEqual(asked, []);
    await says({ op: "discover" });
    assert.deepEqual(asked.map(({ address }) => address), [`${baseUrl}/api/v1/artifacts/votes/data?version_id=ver_1`]);
  });

  it("goes on under a renewed address, also if that came before the page was there", async () => {
    await open();
    await open(next);
    assert.deepEqual(webView.scripts, []);
    await loads();
    assert.deepEqual([start().address, heard().at(-1)], [first, { renew: next }]);
    await open(first);
    await open(`${next}?again`);
    assert.deepEqual([heard().at(-1), webView.made], [{ renew: `${next}?again` }, 1]);
  });

  it("gets a new view, and an end to what was asked, for another version or another reader", async () => {
    for (const [count, other] of [{ version: "ver_2" }, { version: "ver_2", binding: "b2" }].entries()) {
      if (!count) await comes();
      await says({ op: "events" });
      await open(first, other);
      assert.deepEqual([webView.made, asked.at(-1)!.signal.aborted], [count + 2, true]);
      await loads();
    }
    await says({ op: "events" });
    await act(async () => root.render(null));
    assert.equal(asked.at(-1)!.signal.aborted, true);
  });

  it("is empty and says so if nothing of the artifact came, soon or after 20 seconds", async () => {
    await open();
    await loads();
    await says({ op: "empty", left: false });
    assert.deepEqual([fails, page(), shows], [["missing"], null, 0]);
    mock.timers.enable({ apis: ["setTimeout"] });
    try {
      await open(next);
      await loads();
      await act(async () => mock.timers.tick(20_000));
      assert.deepEqual([fails, page()], [["missing", "missing"], null]);
    } finally {
      mock.timers.reset();
    }
  });

  const answers = (statusCode: number) => act(async () => webView.told.onHttpError!({ nativeEvent: { statusCode } } as never));
  const empties = (left = false) => says({ op: "empty", left });

  it("says why a later page of the artifact did not come, once", async () => {
    for (const [status, why] of [[404, "missing"], [410, "missing"], [503, "problem"], [0, "unreachable"]] as const) {
      fails.length = 0;
      await act(async () => root.render(null));
      ids = 0;
      await comes();
      await answers(status);
      // It can be about a frame in the artifact.
      assert.deepEqual(fails, []);
      const { nonce } = start(), told = webView.told;
      await act(async () => { for (const id of [8, 9]) told.onMessage!({ nativeEvent: { data: JSON.stringify({ nonce, id, op: "empty", left: false }) } } as never); });
      assert.deepEqual([fails, page()], [[why], null]);
    }
  });

  it("leaves a plain file of the artifact on the screen, also after an answer of long ago", async () => {
    await comes();
    await empties();
    mock.timers.enable({ apis: ["Date"], now: Date.now() });
    try {
      await answers(404);
      mock.timers.tick(6000);
      await empties();
    } finally {
      mock.timers.reset();
    }
    assert.deepEqual(fails, []);
    assert.ok(page());
  });

  it("gives up an artifact that left its place, and not on an iPhone, which leaves it there", async () => {
    const was = Platform.OS;
    try {
      for (const [os, expected] of [["ios", []], ["android", ["missing"]]] as const) {
        Platform.OS = os;
        await act(async () => root.render(null));
        ids = 0;
        await comes();
        await empties(true);
        assert.deepEqual(fails, expected);
      }
    } finally {
      Platform.OS = was;
    }
  });

  it("leaves it to its owner if this web view cannot do it", async () => {
    await open();
    await act(async () => webView.told.onError!({} as never));
    assert.deepEqual([unable, fails], [1, []]);
  });

  it("passes on one web link for each tap, and never one with a key", async () => {
    await comes();
    const link = "https://news.example.test/a";
    await says({ op: "link", address: link });
    assert.deepEqual(links, []);
    await tap();
    await says({ op: "link", address: next });
    await says({ op: "link", address: "tel:123" });
    await says({ op: "link", address: link });
    await says({ op: "link", address: link });
    assert.deepEqual(links, [link]);
  });

  it("asks to save a file only after a tap, which then counts for nothing else", async () => {
    await comes();
    const asks = async () => { await says({ op: "save", name: "votes.csv", size: 9 }); return saves.length; };
    assert.equal(await asks(), 0);
    await tap();
    assert.deepEqual([await asks(), await asks()], [1, 1]);
    await says({ op: "compose", file: "index.html" });
    assert.deepEqual(composes, []);
  });

  it("passes on one file of its folder for each tap, and asks the server nothing", async () => {
    await comes();
    const asks = async () => { await says({ op: "file", path: "data/a.csv" }); return offers.length; };
    assert.equal(await asks(), 0);
    await tap();
    assert.deepEqual([await asks(), await asks(), asked], [1, 1, []]);
    // The page's own check counts for nothing here, and such a word does not use up the tap.
    await tap();
    for (const path of ["", "/a.csv", "../a.csv", "a/../b", "a//b", ".env", "a/.env", "a\\b", "a\nb", "a\u202efdp.exe"]) await says({ op: "file", path });
    assert.deepEqual([offers.length, await asks()], [1, 2]);
  });

  it("asks for a comment once for each tap of the last five seconds, whatever came of it", async () => {
    await comes();
    const asks = async () => { await says({ op: "compose", file: "index.html" }); return (heard().at(-1) as { status?: number }).status; };
    assert.deepEqual([await asks(), composes], [undefined, []]);
    await tap();
    assert.deepEqual([await asks(), await asks(), composes], [200, undefined, ["index.html"]]);
    opens = false;
    await tap();
    assert.equal(await asks(), undefined);
    opens = true;
    assert.deepEqual([await asks(), composes.length], [undefined, 2]);
    const now = mock.method(Date, "now"), ended = Date.now();
    try {
      for (const [later, status, open] of [[4900, 200, 0], [5100, undefined, 0], [1100, undefined, 1]] as const) {
        now.mock.mockImplementation(() => ended);
        await tap();
        now.mock.mockImplementation(() => ended + later);
        // A link has less time, and does not take the tap then.
        if (open) await says({ op: "link", address: "https://news.example.test/" });
        else assert.equal(await asks(), status);
      }
    } finally { now.mock.restore(); }
    assert.deepEqual(links, []);
  });

  it("says that the system ended the page, and starts anew under the last address", async () => {
    await comes();
    await open(next);
    await says({ op: "events" });
    await act(async () => (webView.told.onRenderProcessGone as () => void)());
    assert.match(document.body.textContent!, /This page stopped/);
    assert.deepEqual([stops, asked.at(-1)!.signal.aborted], [1, true]);
    await act(async () => document.querySelector<HTMLElement>('[role="button"]')!.click());
    await loads();
    assert.equal(start().address, next);
  });
});

it("checks a pin only at handoff and accepts only coordinates from the copy", async () => {
  const checkPinRef: import("../src/pin-handoff").CheckPin = {};
  await act(async () => root.render(<ArtifactView copy={copy} checkPinRef={checkPinRef} onLink={() => {}} onFail={assert.fail} />));
  await look("#ffffff");
  await tap();
  const results: unknown[] = [];
  for (const data of ["[0,712]", "null", '[0,"bad"]']) {
    checkPinRef.current!(offset => results.push(offset));
    await act(async () => webView.told.onMessage!({ nativeEvent: { data } } as never));
  }
  assert.deepEqual(results, [[0, 712], undefined, undefined]);
});
