import { packageCss, packageHtml } from "@/lib/viewing/package-links";
import { expect, it } from "vitest";

const preview = "/api/preview/site~version/";

it("keeps source and fallback candidates in order when a data image contains a comma", () => {
  const source = ["/small.png 1x", "../large.png 2x"];
  const fallback = ["data:image/png;base64,AAAA 1x", "/large.png 2x"];
  const picture = '<picture><source srcset="' + source.join(", ") + '"><img srcset="' + fallback.join(", ") + '"></picture>';
  const { html, base } = packageHtml(picture, "pages/index.html", preview);
  expect(base).toBe(preview + "pages/");
  const candidates = Array.from(html.matchAll(/<(source|img) srcset="([^"]+)"/g), match => match.slice(1));
  expect(candidates).toEqual([
    ["source", preview + "small.png 1x, " + preview + "large.png 2x"],
    ["img", "data:image/png;base64,AAAA 1x, " + preview + "large.png 2x"],
  ]);
});

it.each([
  ['url("/images/my chart.png")', 'url("' + preview + 'images/my%20chart.png")'],
  ["url('icons/save as.svg#mark')", "url('" + preview + "css/icons/save%20as.svg#mark')"],
  ["url(../paper.png?v=2)", "url(" + preview + "paper.png?v=2)"],
])("resolves %s from a packaged stylesheet", (authored, rendered) => {
  const background = (value: string) => "body{background:" + value + "}";
  expect(packageCss(background(authored), preview + "css/", preview)).toBe(background(rendered));
});
