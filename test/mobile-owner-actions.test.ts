import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { Button } from "@reslope/ui/design";

it("renders Delete as a native danger button for the confirmation dialog", async () => {
  const { default: SiteDeleteAction } = await import("@reslope/ui/reader/site-delete-action");
  const html = renderToStaticMarkup(createElement(SiteDeleteAction, { slug: "q3", title: "Q3", onDeleted: () => {} }));
  expect(html).toMatch(/^<button\b[^>]* type="button"/);
  expect(html).not.toContain('role="menuitem"');
  expect(html).toMatch(/class="ds-pressable ds-button [^"]* reader-menu-action danger"/);
  expect(html).toContain('aria-haspopup="dialog"');
  expect(html).toContain("Delete");
  expect(html).not.toContain("<dialog");
});

it("keeps the feed card's ⋯ visible and tappable on phones", () => {
  const css = readFileSync("packages/ui/design/card.css", "utf8");
  const hiding = css.slice(css.indexOf("@media (hover: hover) and (pointer: fine)"));
  expect(hiding).toContain(".ds-card-actions > :not([data-persist], [data-popup-open])");
  expect(css.slice(0, css.indexOf("@media (hover: hover)"))).not.toMatch(/ds-card-actions[^}]*opacity: 0/);
  expect(renderToStaticMarkup(createElement(Button, { iconOnly: true, "aria-label": "More" }))).toContain("max-sm:before:min-h-11");
});
