// @ts-expect-error jsdom ships without TypeScript declarations.
import { JSDOM } from "jsdom";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ViewerBrand from "@reslope/ui/reader/viewer-brand";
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
