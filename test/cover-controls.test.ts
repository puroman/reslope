// @vitest-environment jsdom
import { act, createElement as h } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ConfirmProvider } from "@reslope/ui/design";
import { CoverEditor } from "../apps/web/src/cover-editor";
import { artworkNames } from "@reslope/contracts/covers";

vi.mock("@reslope/ui/feed/cover-preference", () => ({ useIllustratedCovers: () => true }));

const host = document.createElement("div");
const original = { template: "research", headline: "Migration", artwork: "wetland",
  edition: 12, colors: { paper: "#004f3a", accent: "#fcc718" } };
let root: ReturnType<typeof createRoot>;
const saved = vi.fn(), write = vi.fn();
function button(name: string) {
  const found = [...document.querySelectorAll("button")].find(el => el.textContent?.trim() === name);
  if (!found) throw new Error("Missing button " + name);
  return found;
}
const click = (name: string) => act(async () => button(name).click());
function edit(node: HTMLInputElement | HTMLTextAreaElement, value: string) {
  return act(async () => {
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(node), "value")!.set!.call(node, value);
    node.dispatchEvent(new Event("input", { bubbles: true }));
    node.dispatchEvent(new Event("change", { bubbles: true }));
  });
}

beforeEach(async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("fetch", async (url: RequestInfo | URL, options?: RequestInit) => {
    if (options?.method === "PUT") {
      write(JSON.parse(String(options.body)).card);
      return Response.json({ revision: 4 });
    }
    return Response.json(String(url).endsWith("/preview")
      ? { source: "card", card: original, revision: 3, coverVersionId: "v1" }
      : { slug: "birds", title: "Birds", kind: "single", permissions: { canRename: true }, version: { id: "v1" },
        status: { lifecycle: { state: "active" }, recommended: { slug: "birds", versionId: "v1", basis: "latest" } } });
  });
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root.render(h(ConfirmProvider, { children: h(CoverEditor, {
    slug: "birds", anchor: host, onClose: vi.fn(), onSaved: saved,
  }) })));
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

it("lets the reader see and change the artwork, composition and paper separately", async () => {
  await click("Wetland");
  const picker = document.querySelector('[aria-label="Choose artwork"]')!;
  expect(picker.querySelectorAll("svg")).toHaveLength(artworkNames.length);
  expect(picker.querySelector('[aria-pressed="true"]')?.textContent).toBe("Wetland");
  await click("Night sky");
  expect(button("Night sky").getAttribute("aria-expanded")).toBe("false");
  await click("Redraw");
  await edit(document.querySelector<HTMLInputElement>('input[aria-label="Paper"]')!, "#123456");
  expect(write).not.toHaveBeenCalled();
  await click("Save cover");
  expect(write).toHaveBeenCalledWith({ ...original, edition: 13, artwork: "astronomy",
    colors: { paper: "#123456", accent: original.colors.accent } });
  expect(saved).toHaveBeenCalledOnce();
});

it("does not save invalid or pending imports and preserves an agent's marks after trying a preset", async () => {
  const design = { ...original, artwork: [{ x: 42, y: 11, w: 60, h: 40, fill: "ink", radius: 17 }] };
  await click("Paste a cover from an agent");
  const box = document.querySelector("textarea")!;
  await edit(box, JSON.stringify({ ...original, artwork: "<svg/>" }));
  expect(button("Preview this cover").disabled).toBe(true);
  await edit(box, JSON.stringify(design));
  expect(button("Save cover").disabled).toBe(true);
  expect(write).not.toHaveBeenCalled();
  await click("Preview this cover");
  await click("Custom drawing");
  await click("Sailboat");
  await click("Sailboat");
  await click("Custom drawing");
  await click("Save cover");
  expect(write).toHaveBeenCalledWith(design);
});

it("starts Redraw from the displayed subject and keeps its colors", async () => {
  await click("Paste a cover from an agent");
  const card = { template: "research", summary: "Water lilies", colors: original.colors };
  await edit(document.querySelector("textarea")!, JSON.stringify(card));
  await click("Preview this cover");
  await click("Redraw");
  await click("Save cover");
  expect(write).toHaveBeenCalledWith({ ...card, edition: expect.any(Number) });
  expect(write.mock.calls[0][0].edition % 8).toBe(3);
});
