import type { TemplateDetail } from "@reslope/contracts/templates";
import { useState } from "react";
import { DataProvider, useData, type Data } from "@/data";
import { team } from "@/samples/data";
import { TemplatePage } from "@/screens/templates";

/** The same screens and client as a real library, with all changes confined to this sample. */
function sampleServer(): Data["sendFor"] {
  const workspace = { workspaceId: "sample", workspaceName: "Team", canPublishWorkspace: true };
  const plan: TemplateDetail = {
    id: "plan", title: "Launch plan", scope: "personal", kind: "folder", canManage: true, versionId: "v1",
    description: "Track owners and deadlines.", instructions: "Edit the dates in tasks.csv.",
    files: ["index.html", "tasks.csv"], entry: "index.html", fileCount: 2, byteSize: 4096, capabilities: [], aliases: [], matches: [],
  };
  let items: TemplateDetail[] = [
    { ...plan, id: "builtin-crm", title: "Sales pipeline", description: "Track sales opportunities from first contact to close.",
      instructions: "Replace the sample accounts with your own.", files: ["index.html"], fileCount: 1, kind: "single", scope: "builtin", canManage: false },
    plan,
    { ...plan, id: "deck", title: "Quarterly review", scope: "workspace", description: "Present performance and agree on next steps.", instructions: "Edit the slides in index.html." },
  ];
  return () => async (address, init) => {
    const url = new URL(address), id = url.pathname.split("/").pop(), method = init?.method;
    const reply = (data: unknown) => new Response(JSON.stringify(data), { headers: { "content-type": "application/json" } });
    if (url.pathname.includes("/source/")) return reply({ ...plan, id: "", sourceSlug: "launch", ...workspace });
    const body = JSON.parse(String(init?.body ?? "{}"));
    if (method === "DELETE") { items = items.filter(item => item.id !== id); return reply({ ok: true }); }
    if (method === "PATCH") items = items.map(item => item.id === id ? { ...item, ...body } : item);
    if (id === "use") return reply({ title: body.title, slug: "copy", versionId: "v1", templateId: url.pathname.split("/").at(-2), url: "/s/copy" });
    if (id !== "templates") return reply(items.find(item => item.id === id));
    if (method === "POST") {
      const saved = { ...plan, ...body, id: "saved" };
      items.unshift(saved);
      return reply(saved);
    }
    const workspaces = [workspace, { workspaceId: "studio", workspaceName: "Studio" }];
    if (new Headers(init?.headers).get("x-artifact-tenant") === "studio") {
      return reply({ ...workspace, ...workspaces[1], workspaces, templates: [], total: 0 });
    }
    const q = url.searchParams.get("q")?.toLowerCase(), scope = url.searchParams.get("scope");
    const templates = items.filter(item => (!q || (item.title + " " + item.description).toLowerCase().includes(q)) && (!scope || scope === item.scope));
    return reply({ ...workspace, workspaces, templates, total: templates.length });
  };
}

export function TemplateSample({ initial }: { initial?: string }) {
  const data = useData(), [sendFor] = useState(sampleServer), [choice, setChoice] = useState(initial);
  return <DataProvider value={{ ...data, sendFor }}>
    <TemplatePage key={choice ?? "list"} library={team} workspace="sample" id={choice === "save" ? undefined : choice} slug={choice === "save" ? "launch" : undefined}
      select={id => setChoice(id)} close={() => setChoice(undefined)} created={() => setChoice(undefined)} />
  </DataProvider>;
}
