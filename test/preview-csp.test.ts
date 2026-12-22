// Custom HTML previews render outside the sandbox, so the no-network CSP must land in the real <head>.
import { expect, it, vi } from "vitest";
import { parse } from "parse5";
vi.mock("server-only", () => ({}));

type Node = { nodeName: string; tagName?: string; attrs?: { name: string; value: string }[]; childNodes?: Node[] };
function headMetas(html: string) {
  const doc = parse(html) as unknown as Node;
  const htmlEl = doc.childNodes!.find(n => n.nodeName === "html")!;
  const head = htmlEl.childNodes!.find(n => n.nodeName === "head")!;
  return head.childNodes!.filter(n => n.tagName === "meta").map(n => Object.fromEntries(n.attrs!.map(a => [a.name, a.value])));
}

it("puts the policy in the parsed head whatever the document contains", async () => {
  const { withPreviewCsp, PREVIEW_HTML_CSP } = await import("@/lib/thumbnails");
  const cases = [
    "<!-- <head> --><html><head><title>x</title></head><body><img src=http://internal/x></body></html>",
    "<!DOCTYPE html><html lang=en><head><meta charset=utf-8></head><body>ok</body></html>",
    "\uFEFF  <!doctype html><body><p>no head</p></body>",
    "<p>fragment</p>",
    '<html><body><div data-x="<head>">x</div></body></html>',
  ];
  for (const html of cases) {
    const out = withPreviewCsp(html);
    expect(out.startsWith("<!doctype html><meta http-equiv=")).toBe(true);
    expect(headMetas(out)[0], html).toEqual({ "http-equiv": "Content-Security-Policy", content: PREVIEW_HTML_CSP });
  }
});
