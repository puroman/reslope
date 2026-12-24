// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { EditorPicker, EditorSource } from "@reslope/contracts/editor";
import { EDITOR_PROTOCOL } from "@reslope/contracts/editor/protocol";
import type { TextPatch } from "@reslope/contracts/editor/text-writeback";
import { ConfirmProvider } from "@reslope/ui/design";
import Editor from "@reslope/ui/editor/editor";
import { EditorProvider } from "@reslope/ui/editor/runtime";
import VersionPicker from "@reslope/ui/editor/version-picker";
import { UiProvider } from "@reslope/ui/runtime";

const PAGE = "<body><h1>Title</h1><p>Text</p></body>";
const NONCE = "nonce_screen";
const source: EditorSource = {
  slug: "a", title: "A", kind: "single", entry: "index.html", versionId: "v2", latestVersionId: "v2", officialBase: false,
  canEdit: true, canPickVersion: true, connectSrc: [], files: [{ path: "index.html", content: PAGE, editable: true }],
};

let root: Root;
let frames: string[], writes: { url: string; body: Record<string, unknown> }[], navigated: string[], sent: Record<string, unknown>[];
let answerWrite: (() => Response | Promise<Response>);
let patches: TextPatch[];
let page: MessagePort | undefined;

const request: typeof fetch = async (input, init) => {
  const url = String(input);
  if (url.includes("/edit-frame")) {
    frames.push(url);
    return new Response(PAGE, { headers: { "x-reslope-editor-nonce": NONCE, "x-reslope-editor-version": new URL(url, "http://x").searchParams.get("version") ?? "v2" } });
  }
  if (url.includes("/edit?")) {
    writes.push({ url, body: JSON.parse(String(init?.body)) });
    return answerWrite();
  }
  if (url.endsWith("/fork")) return Response.json({ slug: "copy" });
  return Response.json({});
};
const services = { request, navigate: (href: string) => { navigated.push(href); }, replaceUrl: () => {}, bindPreviewData: () => undefined };
const say = (message: object) => page!.postMessage({ protocol: EDITOR_PROTOCOL, nonce: NONCE, ...message });

/** The frame as the editor sees it: it answers the ping, and a save with whatever `patches` holds. */
const fakePage = { postMessage(_ping: unknown, _origin: string, [port]: MessagePort[]) {
  page = port;
  port.onmessage = ({ data }) => { sent.push(data); if (data.type === "save") say({ type: "patch", patches }); };
  say({ type: "ready" });
  say({ type: "stats", editable: 2, script: 0, structure: 0, copied: 0 });
} };

const settle = () => act(async () => { for (let i = 0; i < 6; i++) await new Promise(resolve => setTimeout(resolve, 5)); });
const button = (text: string) => [...document.querySelectorAll("button")].find(element => element.textContent!.includes(text))!;
const press = async (text: string) => { await act(async () => button(text).click()); await settle(); };
const english = (text: string, values?: Record<string, unknown>) => text.replace(/\{(\w+)\}/g, (_all, key) => String(values?.[key]));

async function show(over: Partial<EditorSource> = {}, t = english) {
  await act(async () => root.render(createElement(UiProvider, { t, path: (path: string) => path } as never,
    createElement(ConfirmProvider, null, createElement(EditorProvider, { value: services } as never, createElement(Editor, { ...source, ...over }))))));
  await vi.waitFor(async () => { await settle(); if (over.canEdit === false) return; expect(document.querySelector(".ve-loading, .editor-textarea")).toBeNull(); }, { timeout: 10_000 }); // the parser is loaded on first use
}
async function type(value: string) {
  const area = document.querySelector("textarea")!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(area, value);
    area.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.spyOn(HTMLIFrameElement.prototype, "contentWindow", "get").mockReturnValue(fakePage as never);
  frames = []; writes = []; navigated = []; sent = []; patches = [];
  answerWrite = () => Response.json({ versionId: `v${writes.length + 2}` });
  root = createRoot(document.body.appendChild(document.createElement("div")));
});
afterEach(async () => {
  await act(async () => root.unmount());
  page?.close();
  document.body.replaceChildren();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("editing in the page", () => {
  it("saves every change against the source the page was loaded with, each time on the newest version", async () => {
    await show({ baseVersion: { id: "v1", label: "v1", createdAt: 0 } });
    patches = [{ el: 1, i: 0, before: "Title", text: "One" }];
    say({ type: "dirty", count: 1 });
    await settle();
    await press("Save new version");
    patches = [{ el: 1, i: 0, before: "Title", text: "One", saved: "One" }, { el: 2, i: 0, before: "Text", text: "", saved: "Text" }];
    say({ type: "dirty", count: 1 });
    await settle();
    await press("Save new version");
    expect(writes).toEqual([
      { url: "/api/v1/artifacts/a/edit?expected_version=v2", body: { content: PAGE.replace("Title", "One"), method: "visual", baseVersionId: "v1" } },
      { url: "/api/v1/artifacts/a/edit?expected_version=v3", body: { content: "<body><h1>One</h1><p></p></body>", method: "visual" } },
    ]);
    expect(sent.filter(message => message.type === "saved").map(message => (message.patches as unknown[]).length)).toEqual([1, 2]);
    expect(frames).toHaveLength(1);
  });

  it("keeps the page, with whatever is typed in it, when the language changes", async () => {
    await show();
    await show({}, (text, values) => english(text, values));
    expect(frames).toHaveLength(1);
  });

  it("does not tell the page its text was saved when the save was refused", async () => {
    await show();
    answerWrite = () => Response.json({ currentVersionId: "v9" }, { status: 409 });
    patches = [{ el: 1, i: 0, before: "Title", text: "Mine" }];
    say({ type: "dirty", count: 1 });
    await settle();
    await press("Save new version");
    expect(document.querySelector(".visual-editor-error")!.textContent).toContain("Your edits are still here");
    expect(sent.some(message => message.type === "saved")).toBe(false);
    expect(document.querySelector(".ve-pill")).not.toBeNull();
  });

  it("does not open the source while a save is about to replace it", async () => {
    await show();
    let finish = () => {};
    answerWrite = () => new Promise(resolve => { finish = () => resolve(Response.json({ versionId: "v3" })); });
    patches = [{ el: 1, i: 0, before: "Title", text: "Mine" }];
    say({ type: "dirty", count: 1 });
    await settle();
    await press("Save new version");
    expect(button("Edit source").disabled).toBe(true);
    finish();
    await settle();
    expect(button("Edit source").disabled).toBe(false);
  });

  it("asks once, not twice, before unsaved text is left behind", async () => {
    await show();
    say({ type: "dirty", count: 1 });
    await settle();
    const leave = () => { const event = new Event("beforeunload", { cancelable: true }); window.dispatchEvent(event); return event.defaultPrevented; };
    expect(leave()).toBe(true);
    await press("Save as new site");
    await act(async () => [...document.querySelectorAll<HTMLButtonElement>("[role=alertdialog] button, [role=dialog] button")].at(-1)!.click());
    await settle();
    expect(navigated).toEqual(["/s/copy/edit"]);
    expect(leave()).toBe(false);
  });
});

describe("the one bar", () => {
  const all = (selector: string) => [...document.querySelectorAll<HTMLElement>(selector)];
  const names = (selector: string) => all(selector).map(element => element.textContent!.trim());

  it("holds where you are, Edit or Preview, and the way out, and the page adds no controls of its own", async () => {
    await show({ baseVersion: { id: "v1", label: "v1 · Jan 1", createdAt: 0 } });
    expect(all(".editor-bar > *").map(element => element.classList[0])).toEqual(["editor-bar-left", "ve-mode", "editor-bar-right"]);
    expect(document.querySelector(".editor-bar-left")!.textContent).toContain("Based on v1 · Jan 1");
    // Edit and Preview keep the middle column whatever stands beside them.
    expect(document.querySelector(".editor-bar")!.classList).toContain("lg:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)]");
    expect(all(".editor-bar > *").map((element, index) => element.classList.contains(`sm:col-start-${index + 1}`))).toEqual([true, true, true]);
    expect(names("button").filter(name => name === "Save new version")).toHaveLength(1);
    expect(all(".visual-editor button")).toEqual([]);
    expect(all(".visual-editor > *").map(element => element.classList[0])).toEqual(["visual-editor-stage", "visual-editor-foot"]);
    expect(document.querySelector(".visual-editor-foot")!.textContent).toContain("Double-click any text to rewrite it");
    await press("Edit source");
    expect(all(".ve-mode")).toEqual([]);
    expect(names("button").filter(name => name === "Save new version")).toHaveLength(1);
  });

  it("switches the page between Edit and Preview, and shows what the page answers", async () => {
    await show();
    const pressed = () => all(".ve-mode button").map(element => element.getAttribute("aria-pressed"));
    expect(pressed()).toEqual(["true", "false"]);
    await press("Preview");
    expect(sent.at(-1)).toMatchObject({ type: "mode", preview: true });
    expect(pressed()).toEqual(["true", "false"]);
    say({ type: "mode", preview: true });
    await settle();
    expect(pressed()).toEqual(["false", "true"]);
  });

  it("offers saving only with something to save, and says so ahead of the quieter actions", async () => {
    await show();
    expect(button("Save new version").disabled).toBe(true);
    expect(document.querySelector(".ve-pill")).toBeNull();
    say({ type: "dirty", count: 1 });
    await settle();
    expect(button("Save new version").disabled).toBe(false);
    expect(document.querySelector(".editor-bar-right")!.firstElementChild!.classList.contains("ve-pill")).toBe(true);
    for (const item of ["Open in new tab", "Save as new site", "Switch version"]) expect(names("[role=menuitem]").join("|")).toContain(item);
  });

  it("names the version being edited", async () => {
    await show();
    expect(document.querySelector(".editor-bar-left")!.textContent).toContain("Editing version v2");
  });
});

describe("editing the source", () => {
  it("keeps what was typed while a save was under way as unsaved", async () => {
    await show();
    await press("Edit source");
    await type("<p>first</p>");
    let finish = () => {};
    answerWrite = () => new Promise(resolve => { finish = () => resolve(Response.json({ versionId: "v3" })); });
    await press("Save new version");
    await type("<p>second</p>");
    expect(button("Edit visually").disabled).toBe(true);
    finish();
    await settle();
    expect(document.querySelector("textarea")!.value).toBe("<p>second</p>");
    expect(document.querySelector(".ve-pill")).not.toBeNull();
    expect(writes.map(write => write.body.content)).toEqual(["<p>first</p>"]);
  });

  it("returns to the page with only the entry file's draft dropped", async () => {
    await show({ kind: "folder", files: [...source.files, { path: "app.js", content: "let a = 1;", editable: true }] });
    await press("Edit source");
    await press("app.js");
    await type("let a = 2;");
    await press("Edit visually");
    expect(document.querySelector("[role=alertdialog], [role=dialog]")).toBeNull();
    await press("Edit source");
    expect(document.querySelector("textarea")!.value).toBe("let a = 2;");
  });

  it("shows no editor when the server did not allow it, whatever token the browser holds", async () => {
    localStorage.setItem("sites:editToken:a", "tok");
    await show({ canEdit: false });
    localStorage.clear();
    expect(document.querySelector("iframe, textarea, [data-ui-action=update]")).toBeNull();
    expect(frames).toEqual([]);
  });
});

it("says that every file of a folder comes from the chosen version", async () => {
  const version = { id: "v2", number: 2, current: true, official: false, source: "edit", fileCount: 2, createdAt: 2, entry: "index.html", byteSize: 10 } as const;
  const picker: EditorPicker = { slug: "a", title: "A", kind: "folder", currentVersionId: "v2", currentEntry: "index.html", notice: null,
    versions: [version, { ...version, id: "v1", number: 1, current: false, createdAt: 1 }] };
  await act(async () => root.render(createElement(EditorProvider, { value: services } as never, createElement(VersionPicker, picker))));
  expect(document.body.textContent).toContain("every file comes from the version you choose");
});
