import assert from "node:assert/strict";
import { afterEach, beforeEach, it } from "node:test";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import Templates from "../src/app/templates.tsx";
import Start from "../src/app/index.tsx";
import { DataProvider, type Data } from "../src/data.ts";
import { sampleData, studio, team } from "../src/samples/data.ts";
import { press } from "./press.ts";

const item = { id: "t-1", title: "Project plan", description: "Track tasks.", instructions: "Edit the dates.", scope: "personal",
  kind: "single", aliases: [], matches: [], capabilities: [], canManage: true, versionId: "v1", files: ["index.html", "tasks.csv"], entry: "index.html", byteSize: 1024, fileCount: 2,
  previewHtml: "<p>Never render this</p>" };
const workspace = { workspaceName: "Team", workspaceId: "space", canPublishWorkspace: true };
let root: Root, writes: { method?: string; body: Record<string, unknown>; workspace: string | null }[], features: string[];
const sendFor: Data["sendFor"] = library => async (address, init) => {
  assert.equal(library.id, team.id);
  const url = new URL(address);
  if (url.pathname.endsWith("/instance")) return Response.json({ displayName: "Team", features });
  if (init?.method !== "GET") {
    writes.push({ method: init?.method, body: JSON.parse(String(init?.body ?? "{}")), workspace: new Headers(init?.headers).get("x-artifact-tenant") });
    if (url.pathname.endsWith("/use")) return writes.length === 1 ? new Response(null, { status: 503 }) : Response.json({ templateId: item.id, title: item.title, slug: "copy", versionId: "v2", url: "https://invalid.example/" });
    if (init?.method === "DELETE") return Response.json({ ok: true });
    return Response.json(item);
  }
  if (url.pathname.endsWith("/templates")) return Response.json({ ...workspace, templates: [item], total: 1 });
  return Response.json({ ...workspace, ...item, sourceSlug: "plan" });
};
const draw = async (params: string, current = team) => {
  window.history.replaceState(null, "", "?library=team&" + params);
  await act(async () => root.render(<DataProvider value={{ ...sampleData, sendFor, accounts: { current, libraries: [team, studio] }, allowsHttp: false, setAllowsHttp() {}, openLibrary() {} }}>
    {params === "home" ? <Start /> : <Templates />}
  </DataProvider>));
  await act(() => new Promise(resolve => setTimeout(resolve, 25)));
};
const find = (name: string) => [...document.querySelectorAll<HTMLElement>("button, [role=button], [role=tab]")].find(el => (el.getAttribute("aria-label") ?? el.textContent) === name);
const tap = (name: string) => press(() => find(name));
beforeEach(() => {
  features = ["template-library"]; writes = [];
  root = createRoot(document.body.appendChild(document.createElement("main")));
});
afterEach(async () => { await act(async () => root.unmount()); document.body.replaceChildren(); });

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
  const toggle = () => document.querySelector<HTMLElement>('[role="switch"]')!;
  await press(toggle);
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
  await tap("Cancel");
  assert.equal(writes.length, 0);
  await tap("Remove template");
  await tap("Remove");
  assert.equal(writes[0]!.method, "DELETE");
});
