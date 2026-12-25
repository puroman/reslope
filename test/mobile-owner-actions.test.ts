import { expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { Button, Card } from "@reslope/ui/design";

it("keeps the feed card's ⋯ visible and tappable on phones", () => {
  const html = renderToStaticMarkup(createElement(Card, { title: "Q3", cover: null, actions: "⋯" }));
  const actions = html.match(/class="(ds-card-actions [^"]*)"/)![1].replaceAll("&gt;", ">").replaceAll("&amp;", "&").split(" ");
  expect(actions.filter(name => name.endsWith(":opacity-0"))).toEqual([
    "[@media(hover:hover)_and_(pointer:fine)]:[&>:not([data-persist],[data-popup-open])]:opacity-0"]);
  expect(actions.filter(name => name.includes(":hidden"))).toEqual([
    "[@media(hover:none)]:[&>:not([data-persist],[data-touch],[data-popup-open])]:hidden"]);
  expect(renderToStaticMarkup(createElement(Button, { iconOnly: true, "aria-label": "More" }))).toContain("pointer-coarse:before:min-h-11");
});
