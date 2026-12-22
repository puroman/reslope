// @ts-expect-error jsdom ships without TypeScript declarations.
import { JSDOM } from "jsdom";
import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ViewerBrand from "@reslope/ui/editor/viewer-brand";
import { expect, it } from "vitest";

it("names the brand tile and hides the single back arrow from assistive technology", () => {
  const fragment: HTMLTemplateElement = new JSDOM().window.document.createElement("template");
  fragment.innerHTML = renderToStaticMarkup(createElement(ViewerBrand));
  const icons = fragment.content.querySelectorAll("svg");
  expect(icons).toHaveLength(2);
  expect(icons[0].matches('.lucide-arrow-left[aria-hidden="true"]')).toBe(true);
  expect(icons[1].getAttribute("class")).toBe("brand-sparkle");
  const tile = icons[1].closest('[role="img"]');
  expect(tile?.getAttribute("aria-label")).toBe("Reslope");
  expect(tile?.parentElement?.getAttribute("class")).toBe("viewer-brand-logo");
});

it.each([
  "packages/ui/editor/editor.tsx",
  "packages/ui/editor/version-picker.tsx",
  "apps/web/src/notification-target.tsx",
])("%s renders the shared viewer identity", path => {
  const component = readFileSync(path, "utf8");
  expect(component).toContain("<ViewerBrand />");
  expect(component).not.toContain("<b>reslope</b>");
});
