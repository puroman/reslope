import assert from "node:assert/strict";
import { afterEach, beforeEach, it } from "node:test";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { WebViewProps } from "react-native-webview";
import { ArtifactView } from "../src/parts/artifact-view.tsx";
import { setAllowsHttp } from "../src/settings.ts";

const address = "https://team.example.test/api/preview/report~key/";
let root: Root;
let links: string[];
let stops: number;
const draw = (to = address) => act(async () => root.render(<ArtifactView address={to} onLink={link => links.push(link)} onStop={() => { stops++; }} />));
const page = () => document.querySelector("iframe");
const finger = (type: string, pageX = 100, pageY = 100) => act(async () => { page()!.dispatchEvent(Object.assign(new window.Event(type, { bubbles: true }), { pageX, pageY })); });
const tap = async () => { await finger("touchstart"); await finger("touchend"); };
/** The patched library reports a link that it refused to load. */
const report = (targetUrl: string) => act(async () => webView.told.onOpenWindow!({ nativeEvent: { targetUrl } } as Parameters<NonNullable<WebViewProps["onOpenWindow"]>>[0]));

beforeEach(() => {
  links = [];
  stops = 0;
  webView.told = {};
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
  const { onFileDownload, onOpenWindow, onContentProcessDidTerminate, onRenderProcessGone, renderError, ...told } = webView.told;
  for (const handler of [onFileDownload, onOpenWindow, onContentProcessDidTerminate, onRenderProcessGone, renderError]) assert.equal(typeof handler, "function");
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

it("makes a new web view for another address", async () => {
  await draw();
  await draw();
  assert.equal(webView.made, 1);
  await draw("https://team.example.test/api/preview/other/");
  assert.equal(webView.made, 2);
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
    await act(async () => document.querySelector<HTMLElement>('[role="button"]')!.click());
    assert.ok(page());
    assert.deepEqual([stops, webView.made], [1, 2]);
  });
}
