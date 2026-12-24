import { expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { Button, Card } from "@reslope/ui/design";

it("renders Delete as a native danger button for the confirmation dialog", async () => {
  const { default: SiteDeleteAction } = await import("@reslope/ui/reader/site-delete-action");
  const html = renderToStaticMarkup(createElement(SiteDeleteAction, { slug: "q3", title: "Q3", onDeleted: () => {} }));
  expect(html).toMatch(/^<button\b[^>]* type="button"/);
  expect(html).not.toContain('role="menuitem"');
  expect(html).toMatch(/class="ds-pressable ds-button [^"]* reader-menu-action text-destructive /);
  expect(html).toContain('aria-haspopup="dialog"');
  expect(html).toContain("Delete");
  expect(html).not.toContain("<dialog");
});

it("keeps the feed card's ⋯ visible and tappable on phones", () => {
  const html = renderToStaticMarkup(createElement(Card, { title: "Q3", cover: null, actions: "⋯" }));
  const actions = html.match(/class="(ds-card-actions [^"]*)"/)![1].replaceAll("&gt;", ">").replaceAll("&amp;", "&").split(" ");
  expect(actions.filter(name => name.endsWith(":opacity-0"))).toEqual([
    "[@media(hover:hover)_and_(pointer:fine)]:[&>:not([data-persist],[data-popup-open])]:opacity-0"]);
  expect(actions.filter(name => name.includes(":hidden"))).toEqual([
    "[@media(hover:none)]:[&>:not([data-persist],[data-touch],[data-popup-open])]:hidden"]);
  expect(renderToStaticMarkup(createElement(Button, { iconOnly: true, "aria-label": "More" }))).toContain("pointer-coarse:before:min-h-11");
});
