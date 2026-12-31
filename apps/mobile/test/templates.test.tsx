import assert from "node:assert/strict";
import { afterEach, beforeEach, it } from "node:test";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import Templates from "../src/app/templates.tsx";
import Folder from "../src/app/folder/[id].tsx";
import { DrawerHost } from "../src/parts/drawer.tsx";
import Start from "../src/app/index.tsx";
import { DataProvider, type Data } from "../src/data.ts";
import { sampleData, studio, team } from "../src/samples/data.ts";
import { press } from "./press.ts";

const item = { id: "t-1", title: "Project plan", description: "Track tasks.", instructions: "Edit the dates.", scope: "personal",
  kind: "single", aliases: [], matches: [], capabilities: [], canManage: true, versionId: "v1", files: ["index.html", "tasks.csv", "costs\u202ecsv.exe", "\u200b"], entry: "index.html", byteSize: 1024, fileCount: 4,
  previewHtml: "<p>Never render this</p>" };
const workspace = { workspaceName: "Team", workspaceId: "space", canPublishWorkspace: true };
let asksFor: string[], shared: string[];
let root: Root, writes: { method?: string; body: Record<string, unknown>; workspace: string | null }[], features: string[];
const sendFor: Data["sendFor"] = library => async (address, init) => {
  assert.equal(library.id, team.id);
  const url = new URL(address);
  if (url.pathname.endsWith("/instance")) return Response.json({ displayName: "Team", features });
  if (init?.method !== "GET") {
    writes.push({ method: init?.method, body: JSON.parse(String(init?.body ?? "{}")), workspace: new Headers(init?.headers).get("x-artifact-tenant") });
    if (url.pathname.endsWith("/use")) return writes.length === 1 ? new Response(null, { status: 503 }) : Response.json({ templateId: item.id, title: item.title, slug: "copy", versionId: "v2", url: "https://invalid.example/" });
    if (init?.method === "DELETE") return Response.json({ ok: true, grantRetained: true });
    return Response.json(item);
  }
  if (url.pathname.endsWith("/templates")) {
    const workspaces = [workspace, { workspaceId: "other", workspaceName: "Product" }];
    const second = new Headers(init?.headers).get("x-artifact-tenant") === "other";
    return Response.json({ ...workspace, ...(second && workspaces[1]), workspaces, templates: second ? [] : [item], total: second ? 0 : 1 });
  }
  if (url.pathname.endsWith("/t-2")) return Response.json({ ...item, id: "t-2", scope: "workspace" });
  return Response.json({ ...workspace, ...item, sourceSlug: "plan" });
};
const draw = async (params: string, current = team) => {
  window.history.replaceState(null, "", "?library=team&" + params);
  await act(async () => root.render(<DataProvider value={{ ...sampleData, sendFor, share: (title, address) => void shared.push(title, address), loadCover: async (_, { slug, cover }) => { asksFor.push(`${slug} ${cover}`); return undefined; }, accounts: { current, libraries: [team, studio] }, allowsHttp: false, setAllowsHttp() {}, openLibrary() {} }}>
    {params === "home" ? <DrawerHost><Start /></DrawerHost> : params.includes("id=finance") ? <Folder /> : <Templates />}
  </DataProvider>));
  await act(() => new Promise(resolve => setTimeout(resolve, 25)));
};
const find = (name: string) => [...document.querySelectorAll<HTMLElement>("button, [role=button], [role=tab]")].find(el => (el.getAttribute("aria-label") ?? el.textContent) === name);
const tap = (name: string) => press(() => find(name));
beforeEach(() => {
  features = ["template-library"]; writes = []; asksFor = []; shared = [];
  root = createRoot(document.body.appendChild(document.createElement("main")));
});
afterEach(async () => { await act(async () => root.unmount()); document.body.replaceChildren(); });

it("opens templates for the current account from the sidebar only on supported servers", async () => {
  const sidebar = async () => {
    await draw("home");
    await press(() => document.querySelector<HTMLElement>('[aria-label^="Open sidebar"]')!);
    assert.ok(document.querySelector("nav"));
  };
  await sidebar();
  await tap("Templates");
  assert.match(phone.went.at(-1)!, /"pathname":"\/templates","params":\{"library":"team"\}/);
  assert.ok(!document.querySelector("nav"));
  features = [];
  await act(async () => root.render(null));
  await sidebar();
  assert.ok(!find("Templates"));
});

it("offers templates on supported servers and only saves the owner's artifacts", async () => {
  await draw("home");
  const actions = Object.entries(cardActions);
  assert.ok(actions.some(([name, actions]) => name.startsWith("Q3 revenue") && actions.names.includes("Save as template")));
  assert.ok(!actions.some(([name, actions]) => name.startsWith("Onboarding") && actions.names.includes("Save as template")));
  features = [];
  await act(async () => root.render(null));
  await draw("home");
  assert.ok(!Object.values(cardActions).some(actions => actions.names.includes("Save as template")));
});

it("shows who made a template, when and its picture, in the list and on its page", async () => {
  Object.assign(item, { sourceSlug: "plan", authorName: "Mei Tanaka", versionCreatedAt: Date.now() - 2 * 86_400_000, thumbnailVersion: "v7" });
  try {
    await draw("");
    assert.match(readable(), /Personal · Mei Tanaka · 2d/);
    await draw("id=t-1&workspace=space");
    assert.match(readable(), /Personal · Mei Tanaka · 2d/);
    assert.deepEqual(asksFor, ["plan v7", "plan v7"]);
  } finally { for (const name of ["sourceSlug", "authorName", "versionCreatedAt", "thumbnailVersion"]) delete (item as Record<string, unknown>)[name]; }
});

it("shares the address of a template that others can open, if the server has one", async () => {
  await draw("id=t-2&workspace=space");
  assert.ok(!find("Share"));
  features.push("template-address");
  await act(async () => root.render(null));
  await draw("id=t-1&workspace=space");
  assert.ok(!find("Share"));
  await draw("id=t-2&workspace=space");
  await tap("Share");
  assert.deepEqual(shared, ["Project plan", `${team.baseUrl}/#templates/t-2`]);
});

it("opens a template by its id alone, and stays in the workspace that the server names", async () => {
  await draw("id=t-1");
  await tap("Create private copy");
  assert.equal(writes[0]!.workspace, "space");
});

it("opens a new private artifact in the same account and reuses the id on retry", async () => {
  await draw("id=t-1&workspace=space");
  assert.doesNotMatch(readable(), /Never render this/);
  await tap("Create private copy");
  await tap("Create private copy");
  assert.deepEqual(writes[0], writes[1]);
  assert.equal(writes[0]!.workspace, "space");
  assert.match(phone.went.at(-1)!, /"slug":"copy"/);
  await draw("id=t-1&workspace=space", studio);
  assert.doesNotMatch(readable(), /Project plan/);
});

it("shows all files and requires a fresh confirmation before publishing to the workspace", async () => {
  await draw("slug=plan");
  assert.match(readable(), /tasks.csv/);
  assert.doesNotMatch(readable(), /\u202e/);
  assert.match(readable(), /hidden or unusual characters/);
  assert.match(readable(), /Hidden filename/);
  assert.ok(readable().includes("costs\\u{202e}csv.exe"));
  const toggle = () => document.querySelector<HTMLElement>('[role="checkbox"]')!;
  assert.equal(document.querySelectorAll('[role="checkbox"]').length, 1);
  assert.match(toggle().getAttribute("aria-label")!, /reviewed the files/);
  await press(toggle);
  assert.equal(toggle().getAttribute("aria-checked"), "true");
  await tap("Workspace");
  assert.equal(toggle().getAttribute("aria-checked"), "false");
  assert.match(readable(), /All workspace members/);
  await press(toggle);
  await tap("Save template");
  assert.equal(writes[0]!.body.scope, "workspace");
  assert.equal(writes[0]!.body.versionId, "v1");
  assert.equal(writes[0]!.body.confirmFiles, true);
  assert.equal(writes[0]!.workspace, "space");
});

it("removes a template only after confirming", async () => {
  await draw("id=t-1&workspace=space");
  await tap("Remove template");
  assert.match(readable(), /personal library/);
  assert.doesNotMatch(readable(), /Workspace access/);
  await tap("Cancel");
  assert.equal(writes.length, 0);
  await draw("id=t-2&workspace=space");
  await tap("Remove template");
  assert.match(readable(), /Workspace access to the snapshot ends/);
  await tap("Remove");
  assert.equal(writes[0]!.method, "DELETE");
  assert.match(readable(), /Review its sharing settings/);
});

it("offers Save as template on owned artifacts inside folders", async () => {
  await draw("id=finance&name=Finance");
  assert.ok(Object.entries(cardActions).some(([name, actions]) => name.startsWith("Q3 revenue") && actions.names.includes("Save as template")));
});

it("keeps unsaved text across Back, Cancel and a session renewal on the same account", async () => {
  await draw("slug=plan");
  const field = () => document.querySelector<HTMLInputElement>('input[aria-label="Template name"]')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")!.set!.call(field(), "New plan");
    field().dispatchEvent(new window.Event("input", { bubbles: true }));
  });
  await act(async () => { assert.equal(wayBack.at(-1)!(), true); });
  await tap("Keep editing");
  assert.equal(field().value, "New plan");
  await draw("slug=plan", { ...team, expired: true });
  assert.match(readable(), /Your session has expired/);
  assert.ok(field().closest('[aria-hidden=true]'));
  await draw("slug=plan");
  assert.equal(field().value, "New plan");
  assert.equal(field().closest('[aria-hidden=true]'), null);
  await tap("Cancel");
  await tap("Discard");
  assert.equal(phone.went.at(-1), "back");
  assert.equal(writes.length, 0);
});

it("switches the pinned workspace and clears the previous result", async () => {
  await draw("");
  assert.match(readable(), /Project plan/);
  await tap("Product");
  await act(() => new Promise(resolve => setTimeout(resolve, 25)));
  assert.doesNotMatch(readable(), /Project plan/);
  assert.match(readable(), /No templates found/);
});
