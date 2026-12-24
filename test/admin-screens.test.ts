// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { ConfirmProvider } from "@reslope/ui/design";
import ReasonDialog from "../packages/ui/admin/reason-dialog";
import System from "../packages/ui/admin/system";
import { TagGroupSettings } from "../packages/ui/admin/tag-group-settings";
import { formatBytes } from "../packages/ui/admin/format";

it("keeps the selected action log when a slower request for all events finishes", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  let finish!: (response: Response) => void;
  const delayed = new Promise<Response>(resolve => { finish = resolve; });
  const log = (targetId: string) => Response.json({ entries: [
    { id: "entry", targetId, action: "site.restore", actorKind: "token", createdAt: 1 },
  ] });
  vi.stubGlobal("fetch", async (url: string) => {
    if (url === "/api/v1/admin/overview") return Response.json({ runtime: { lines: [] } });
    return url.includes("target=second") ? log("second") : delayed;
  });
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  try {
    await act(async () => root.render(createElement(ConfirmProvider, { children: createElement(System) })));
    const input = host.querySelector("input")!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "second");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(host.querySelector("tbody code")?.textContent).toBe("second");
    await act(async () => finish(log("first")));
    expect(host.querySelector("tbody code")?.textContent).toBe("second");
  } finally {
    await act(async () => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});

it("keeps the quota display precision and caps the suffix at TB", () => {
  expect([NaN, -1, 1023, 1024, 10240, 1024 ** 5].map(formatBytes))
    .toEqual(["0 B", "0 B", "1023 B", "1.0 KB", "10 KB", "1024 TB"]);
});

it("lets the reason dialog finish its closing animation and opens it empty the next time", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const running = { finished: new Promise(() => {}), playState: "running", effect: null };
  Object.defineProperty(Element.prototype, "getAnimations", { configurable: true, value: () => [running] });
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const show = (open: boolean) => act(async () => root.render(createElement(ReasonDialog, {
    open, title: "Remove", body: "Explain why.", confirmLabel: "Remove", onConfirm: async () => {}, onClose: () => { void show(false); },
  })));
  const popup = () => document.querySelector(".ds-dialog"), field = () => document.querySelector("textarea")!;
  try {
    await show(true);
    const opened = popup();
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(field(), "For the first person");
      field().dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(field().value).toBe("For the first person");
    await act(async () => [...document.querySelectorAll("button")].find(button => button.textContent === "Cancel")!.click());
    expect(popup()).toBe(opened);
    expect(opened?.hasAttribute("data-ending-style")).toBe(true);
    await show(true);
    expect(field().value).toBe("");
  } finally {
    await act(async () => root.unmount());
    host.remove();
    Reflect.deleteProperty(Element.prototype, "getAnimations");
    vi.unstubAllGlobals();
  }
});

it("submits a tag group once when Enter is pressed twice before the reply", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  let finish!: (response: Response) => void;
  const result = new Promise<Response>(resolve => { finish = resolve; });
  const add = vi.fn(() => result);
  vi.stubGlobal("fetch", (_: string, init?: RequestInit) =>
    init?.method === "POST" ? add() : Promise.resolve(Response.json({ groups: [] })));
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  try {
    await act(async () => root.render(createElement(TagGroupSettings)));
    const name = host.querySelector<HTMLInputElement>('input[aria-label="Group name"]')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(name, "project");
      name.dispatchEvent(new Event("input", { bubbles: true }));
    });
    const enter = () => act(async () => {
      name.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
    });
    await enter();
    await enter();
    expect(add).toHaveBeenCalledOnce();
    await act(async () => finish(Response.json({ groups: [{ name: "project", label: "Project" }] })));
    expect(host.textContent).toContain("Project");
    expect(name.value).toBe("");
  } finally {
    await act(async () => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});
