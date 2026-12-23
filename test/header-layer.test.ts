import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createMemoryRouter, RouterProvider } from "react-router";
import { expect, it } from "vitest";
import { UiProvider } from "@reslope/ui/runtime";
import { WorkspaceLayout } from "../apps/web/src/workspace-layout";

it("pins the workspace header at the overlay layer for its menus", () => {
  const account = { oidcEnabled: false, isAdmin: false, user: null };
  const router = createMemoryRouter([{ path: "*", element: createElement(WorkspaceLayout, { account, children: "page" }) }]);
  const html = renderToStaticMarkup(createElement(UiProvider, { t: text => text, path: url => url, children:
    createElement(RouterProvider, { router }) }));
  const header = html.match(/<header class="([^"]*)"/)?.[1].split(" ");
  expect(header).toEqual(expect.arrayContaining(["site-header", "sticky", "top-0", "z-(--layer-overlay)"]));
});
