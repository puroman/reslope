// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ConfirmProvider } from "@reslope/ui/design";
import { WearableDialog } from "../apps/web/src/wearables/dialog";
import type { LinkedFile } from "../apps/web/src/wearables/connection";
import type { Wearables } from "../apps/web/src/wearables/model";

let root: Root;
let saved: Wearables | null;
let writes: unknown[];
const viewer = "u_abcdefghijklmnopqrstuv";
const scope = { basePath: "", siteId: "site", account: "alice", slug: "cup", versionId: "v1" };
const local = vi.hoisted(() => new Map<string, LinkedFile>());
vi.mock("../apps/web/src/wearables/connection", async importOriginal => ({
  ...await importOriginal<typeof import("../apps/web/src/wearables/connection")>(),
  linkStore: () => ({
    get: async (link: string | null) => { if (!link) local.clear(); return link && local.get(link); },
    set: async (link: string, file: LinkedFile) => local.set(link, file),
  }),
}));
const request = async (_url: string, init: RequestInit) => {
  const body = JSON.parse(String(init.body));
  if (body.action === "me") return Response.json({ id: viewer });
  if (body.action === "can") return Response.json(true);
  if (body.action === "get") return Response.json({ document: saved && { path: body.path, version: writes.length, data: saved } });
  writes.push(body);
  saved = body.data;
  return Response.json({ writes: [{ path: body.path, version: writes.length }] });
};

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  root = createRoot(document.body.appendChild(document.createElement("div")));
  writes = [];
  saved = null;
  local.clear();
});

afterEach(async () => {
  await act(() => root.unmount());
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
});

async function settle() {
  for (let i = 0; i < 3; i++) await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });
}
async function mount() {
  await act(() => root.render(createElement(ConfirmProvider, null, createElement(WearableDialog,
    { ...scope, title: "My club", close: vi.fn(), request: request as unknown as typeof fetch }))));
  await settle();
}
function button(label: string) {
  const control = [...document.querySelectorAll("button")].find(element => element.textContent === label);
  if (!control) throw new Error("Missing " + label + " in " + document.body.textContent);
  return control;
}
async function click(control: string | HTMLElement) {
  await act(() => (typeof control === "string" ? button(control) : control).click());
  await settle();
}
const file = (minutes: number) => ({ name: "private.csv", size: 80, text: async () => "sport,start,minutes\nrunning,2026-01-14T14:15:00Z," + minutes });

it("offers one-off import even without a picker and sends only a reviewed workout", async () => {
  await mount();
  expect(document.body.textContent).not.toContain("Connect file");
  const input = document.querySelector<HTMLInputElement>("input[type=file]")!;
  Object.defineProperty(input, "files", { value: [file(18)] });
  await act(() => { input.dispatchEvent(new Event("change", { bubbles: true })); });
  await settle();
  expect(button("Import selected").disabled).toBe(true);
  expect(writes).toEqual([]);
  await click(document.querySelector<HTMLInputElement>("input[type=checkbox]")!);
  await click("Import selected");
  expect(writes).toEqual([{ action: "set", path: "data/users/" + viewer + "/wearables",
    data: { link: null, activities: [{ source: "csv", sport: "Run", id: "wearable-1768400100000", start: "2026-01-14T14:15:00.000Z", minutes: 18 }] } }]);
});

it("requires consent to remember the file, reopens without reading it, refreshes only on request and disconnects", async () => {
  const handle = { getFile: vi.fn().mockResolvedValueOnce(file(18)).mockResolvedValue(file(22)), requestPermission: async () => "granted" };
  vi.stubGlobal("showOpenFilePicker", async () => [handle]);
  await mount();
  await click("Connect file");
  expect(local.size).toBe(0);
  expect(writes).toEqual([]);
  await click(document.querySelector<HTMLInputElement>("input[type=checkbox]")!);
  await click("Connect and import");
  expect(local.size).toBe(1);
  await act(() => root.render(null));
  await mount();
  expect(handle.getFile).toHaveBeenCalledTimes(1);
  await click("Refresh file");
  expect(handle.getFile).toHaveBeenCalledTimes(2);
  expect(writes).toHaveLength(1);
  await click(document.querySelector<HTMLInputElement>("input[type=checkbox]")!);
  await click("Import selected");
  expect(saved?.activities.map(a => a.minutes)).toEqual([22]);
  await click("Disconnect");
  await click("Disconnect file");
  expect(local.size).toBe(0);
  expect(saved?.link).toBeNull();
  expect(saved?.activities).toHaveLength(1);
  await click("Remove imports");
  await click("Remove workouts");
  expect(saved?.activities).toEqual([]);
});
