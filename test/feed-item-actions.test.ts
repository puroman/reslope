// @vitest-environment jsdom
import { act, createElement as h, useState } from "react";
import { createRoot } from "react-dom/client";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ToastRegion } from "@reslope/ui/design";
import { UiProvider } from "@reslope/ui/runtime";
import { translatorFor } from "@reslope/contracts/i18n";
import { useFeedItemActions } from "../apps/web/src/feed-item-actions";

// The menu and the question have tests of their own. Here only what they ask for matters.
vi.mock("@reslope/ui/feed-actions-menu", () => ({ default: ({ slug, onPin, onFile }: { slug: string; onPin(): void; onFile(id: string): void }) =>
  h("p", null, h("button", { onClick: onPin }, "Pin " + slug), h("button", { onClick: () => onFile("folder") }, "Move " + slug)) }));
vi.mock("@reslope/ui/sharing/move-dialog", () => ({ default: function Question({ slugs, onClose }: { slugs: string[]; onClose(): void }) {
  const [asked] = useState(slugs);
  return h("dialog", null, asked.join(), h("button", { onClick: onClose }, "Done"));
} }));

const host = document.createElement("div");
let root: ReturnType<typeof createRoot>, calls: string[], answers: (() => void)[], shared: boolean, filed: { folders: { id: string; name: string }[]; assign: Record<string, string> };
beforeEach(async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  calls = []; answers = []; shared = false; filed = { folders: [{ id: "folder", name: "Folder" }], assign: {} };
  vi.stubGlobal("fetch", async (url: RequestInfo | URL, init?: RequestInit) => {
    if (String(url).endsWith("/me/folders")) return Response.json(filed);
    const body = init?.body ? JSON.parse(String(init.body)) as { slugs: string[]; confirmation?: string } : null;
    calls.push(`${init?.method} ${String(url).split("/").slice(-2).join("/")}${body ? ` ${body.slugs.join()}${body.confirmation ? " confirmed" : ""}` : ""}`);
    if (!body?.confirmation) await new Promise<void>(answer => { answers.push(answer); });
    return Response.json(body && !body.confirmation ? { items: shared ? [{}] : [], confirmation: "yes" } : {});
  });
  function Cards() {
    const { render, dialogs } = useFeedItemActions({ folders: [{ id: "folder", name: "Folder" }], viewer: { id: "ada" }, anonymous: false } as never);
    return h("main", null, ["one", "two"].map(id => h("div", { key: id }, render({ id, title: id, pinned: false, relationship: "own" } as never))), dialogs);
  }
  document.body.append(host);
  root = createRoot(host);
  const router = createMemoryRouter([{ path: "/", element: h(UiProvider, { t: translatorFor("en"), path: route => route, children: h(ToastRegion, null, h(Cards)) }) }]);
  await act(async () => root.render(h(RouterProvider, { router })));
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});
const press = (name: string) => act(async () => [...host.querySelectorAll("button")].find(({ textContent }) => textContent === name)!.click());
const answer = () => act(async () => { for (const go of answers.splice(0)) go(); });

it("pins and moves a second card while the first one is still on its way, and no card twice", async () => {
  for (const name of ["Pin one", "Pin one", "Pin two"]) await press(name);
  expect(calls).toEqual(["PUT pins/one", "PUT pins/two"]);
  await answer();
  calls = [];
  for (const name of ["Move one", "Move one", "Move two"]) await press(name);
  await answer();
  expect(calls.sort()).toEqual(["POST sharing/move one", "POST sharing/move one confirmed", "POST sharing/move two", "POST sharing/move two confirmed"]);
});

it("asks about one move after another", async () => {
  shared = true;
  await press("Move one");
  await press("Move two");
  await answer();
  expect(host.querySelector("dialog")!.textContent).toBe("oneDone");
  await press("Done");
  expect(host.querySelector("dialog")!.textContent).toBe("twoDone");
  await press("Done");
  expect(host.querySelector("dialog")).toBeNull();
});

it.each([
  ["renamed the folder", { folders: [{ id: "folder", name: "Reports" }], assign: {} }, "Moved to Reports"],
  ["moved the artifact", { folders: [{ id: "folder", name: "Folder" }, { id: "other", name: "Drafts" }], assign: { one: "other" } }, "Moved from Drafts to Folder"],
])("says where an artifact went when another tab has %s", async (_what, now, words) => {
  filed = now;
  await press("Move one");
  await answer();
  expect(document.body.textContent).toContain(words);
});
