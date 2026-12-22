import { afterEach, expect, it, vi } from "vitest";
import MoreMenu from "@reslope/ui/more-menu";
import { renderToString } from "react-dom/server";
import { createElement } from "react";

afterEach(() => { vi.unstubAllGlobals(); });

function closedMenu(iconOnly: boolean) {
  const item = createElement("button", { role: "menuitem" }, "Download");
  const menu = createElement(MoreMenu, { children: item, iconOnly, label: "More" });
  return renderToString(menu);
}

it.each([true, false])("renders the same closed trigger before hydration with iconOnly=%s", iconOnly => {
  const initial = closedMenu(iconOnly);
  expect(initial).toContain('aria-haspopup="menu"');
  expect(initial).toContain('aria-expanded="false"');
  expect(initial).toContain("More");
  expect(initial).not.toContain('role="menu"');
  expect(initial).not.toContain("Download");

  vi.stubGlobal("document", { body: { nodeType: 1 } });
  expect(closedMenu(iconOnly)).toBe(initial);
});
