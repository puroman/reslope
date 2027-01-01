// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { keepsPlace } from "@reslope/contracts/page-place";
import { ARTIFACT_CANVAS_FIELD } from "@/lib/preview-canvas";
import tokens from "@/lib/server-tokens.generated.json" with { type: "json" };
import { bridgeOverlay } from "@/lib/comment-bridge/overlay";
import { authoredSource, framePage } from "@/lib/viewing/page";

const READER = "https://hub.example.net";
const page = `<!doctype html><html lang="en"><head><title>Board</title><base target="_blank"></head><body>
<h1 data-theme="own">Board</h1><template><p>Row</p></template><script>const name = "data-artifact-bootstrap";</script></body></html>`;

function open(html: string) {
  const iframe = document.createElement("iframe");
  document.body.append(iframe);
  const frame = iframe.contentWindow!;
  vi.spyOn(frame.parent, "postMessage").mockImplementation(() => {});
  // The app's page takes its theme from a dark phone. jsdom has no such setting.
  Object.assign(frame, { matchMedia: () => Object.assign(new EventTarget(), { matches: true }) });
  frame.document.open();
  frame.document.write(html);
  frame.document.close();
  const theme = (value: string) => frame.dispatchEvent(new MessageEvent("message", { source: frame.parent, origin: READER, data: { [ARTIFACT_CANVAS_FIELD]: value } }));
  return { root: frame.document.documentElement, theme };
}
const framed = (html: string, forApp = false) => framePage(html, {
  root: "/api/preview/board~key/", mount: "", path: "index.html", reader: READER, readerBinding: "binding", database: true, comments: true, forApp,
});
/** What the reader draws while somebody comments. */
function comment(root: HTMLElement) {
  const overlay = bridgeOverlay({} as never, () => ({}) as never, tokens.comment);
  root.append(...[overlay.layer, (overlay.mount(), overlay.layer.nextElementSibling!)]);
  root.dataset.artifactCommentSelect = "true";
}

afterEach(() => { document.documentElement.removeAttribute("data-artifact-comment-select"); document.body.replaceChildren(); vi.restoreAllMocks(); });

it.each([false, true])("gives a page that publishes its own HTML back what its author wrote (in an app: %s)", forApp => {
  const { root, theme } = open(framed(page, forApp));
  if (!forApp) theme("dark");
  comment(root);
  const own = root.outerHTML;
  for (const added of ["board~key", "binding", "data-artifact-comment-overlay", 'data-theme="dark"']) expect(own).toContain(added);
  // Only an app has the script that keeps the place, and only on Android does it do anything.
  expect(own.includes(`<script data-artifact-bootstrap="">/Android/.test(navigator.userAgent)&&${keepsPlace}</script>`)).toBe(forApp);
  expect(own.includes(keepsPlace)).toBe(forApp);
  expect(authoredSource(own)).toBe(open(page).root.outerHTML);
});

it("keeps a theme that the page chose itself", async () => {
  const { root, theme } = open(framed(page));
  theme("dark");
  root.dataset.theme = "sepia";
  await Promise.resolve();
  expect(authoredSource(root.outerHTML)).toContain('<html lang="en" data-theme="sepia">');
});

it("takes out what an earlier version stored, and leaves every other text as it is", () => {
  expect(authoredSource(framed(framed(page)))).toBe(page);
  for (const text of [page, "<h1>Board</h1>", "", '<base href="/a/"><script src="a.js"></script>']) expect(authoredSource(text)).toBe(text);
});
