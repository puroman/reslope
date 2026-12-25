import { expect, vi } from "vitest";
import { ReslopeClient } from "../src/client.js";
import { administrator, controls, nasty } from "./administrator.js";
import type { FakeServer } from "./fake-server.js";
import { it } from "./workspace.js";

const email = "ann@example.com", me = "account_" + email;
type Change = Partial<{ visibility: string; kind: string; status: { draft?: boolean; state?: "retired" | "superseded" }; tags: string[]; updatedAt: number }>;
async function publish(server: FakeServer, title: string, change: Change = {}, owner = email) {
  const { slug } = await new ReslopeClient({ baseUrl: server.url, token: server.token(owner) }).createPaste("<p>Tide</p>", title);
  Object.assign(server.state.sites.get(slug)!, change);
  server.state.requests = [];
  return slug;
}
const file = (server: FakeServer, folders: Record<string, string>, assign: Record<string, string>) =>
  server.state.filing.set(me, { folders: Object.entries(folders).map(([id, name]) => ({ id, name, createdAt: 1 })), assign });
/** `find` as Ann, or as somebody else, and what it asks the feed for. */
function finder(server: FakeServer, token: string | null = server.token(email)) {
  if (!token) vi.stubEnv("RESLOPE_TOKEN", undefined);
  const asked: Record<string, string>[] = [], find = administrator(server, { token, intercept: (_, url) => { if (url.pathname.endsWith("/feed") || url.pathname.endsWith("/search")) asked.push(Object.fromEntries(url.searchParams)); } }, "find");
  const titles = async (...args: string[]) => {
    const { code, value, err } = await find(...args, "--json");
    expect(code, args.join(" ") + ": " + err).toBe(0);
    return value.artifacts.map((row: { title: string }) => row.title);
  };
  return { find, titles, asked };
}

it("find filters my library by folder, kind, pin and access, and sorts it", async ({ server }) => {
  const [tide, paper, chart, theirs] = [await publish(server, "Tide", { updatedAt: 3 }), await publish(server, "Paper", { kind: "document", visibility: "team", updatedAt: 2 }),
    await publish(server, "Chart", { kind: "folder", updatedAt: 1 }), await publish(server, "Wind", { visibility: "team", updatedAt: 9 }, "bob@example.com")];
  file(server, { fld_a: "Atlases", fld_b: "Board" }, { [tide]: "fld_a", [theirs]: "fld_a", [paper]: "fld_b" });
  server.state.pins.set(me, [theirs, chart]);
  const { titles, asked } = finder(server);
  expect(await titles("--folder", "fld_a")).toEqual(["Wind", "Tide"]);
  expect(await titles("--unfiled")).toEqual(["Chart"]);
  expect(await titles("--pinned")).toEqual(["Wind", "Chart"]);
  expect(await titles("--kind", "document")).toEqual(["Paper"]);
  expect(await titles("--kind", "page")).toEqual(["Tide"]);
  expect(await titles("--kind", "files")).toEqual(["Chart"]);
  expect(await titles("--shared")).toEqual(["Paper"]);
  expect(await titles("--private")).toEqual(["Tide", "Chart"]);
  expect(await titles("--shared-with-me")).toEqual(["Wind"]);
  expect(await titles("--sort", "title")).toEqual(["Chart", "Paper", "Tide"]);
  expect(await titles("--sort", "updated")).toEqual(["Tide", "Paper", "Chart"]);
  expect(await titles("ti", "--private", "--sort", "title")).toEqual(["Tide"]);
  expect(await titles("--pinned", "--folder", "fld_a", "--kind", "page")).toEqual(["Wind"]);
  expect(asked.at(-1)).toEqual({ scope: "pinned", pageSize: "48", folder: "fld_a", kind: "single", page: "0" });
});

it("find includes drafts and retired work of others only when asked, and marks whose it is", async ({ server }) => {
  const bob = "bob@example.com", draft = await publish(server, "Draft " + nasty, { visibility: "team", status: { draft: true } }, bob);
  await publish(server, "Old", { visibility: "public", status: { state: "retired" } }, bob);
  await publish(server, "New", { visibility: "public" }, bob);
  await publish(server, "Mine", { status: { draft: true, state: "retired" } });
  const { find, titles } = finder(server);
  expect(await titles("--shared-with-me")).toEqual(["New"]);
  expect(await titles("--shared-with-me", "--drafts", "--sort", "title")).toEqual(["Draft " + nasty, "New"]);
  expect(await titles("--shared-with-me", "--include-drafts", "--sort", "title")).toEqual(["Draft " + nasty, "New"]);
  expect(await titles("--shared-with-me", "--retired", "--sort", "title")).toEqual(["New", "Old"]);
  expect(await titles("--public", "--sort", "title")).toEqual(["New"]);
  expect(await titles("--private")).toEqual(["Mine"]);
  file(server, { fld_a: nasty }, { [draft]: "fld_a" });
  const { out } = await find("--folder", "fld_a", "--drafts"), [head, row] = out.split("\n");
  expect(head).toBe("In this folder: 1 of 1");
  expect(row).toMatch(/ · Draft · shared by bob · in Eve/);
  expect(out).not.toMatch(controls);
  expect((await find("--public", "--kind", "page")).out).toContain("public, by bob");
  expect((await find("--folder", "fld_a", "--drafts", "--json")).value.artifacts[0]).toMatchObject({ slug: draft, relationship: "shared", authorName: "bob", pinned: false, access: "team", folder: { id: "fld_a", name: nasty } });
});

it("find lists every page once, and its next command repeats every filter", async ({ server }) => {
  const slugs: string[] = [];
  for (let i = 0; i < 101; i++) slugs.push(await publish(server, "O'Tide " + String(i).padStart(3, "0"), { tags: ["project:sea"] }));
  file(server, { fld_a: "Atlases" }, Object.fromEntries(slugs.map(slug => [slug, "fld_a"])));
  const { find, asked } = finder(server), filters = ["O'Tide", "--folder", "fld_a", "--private", "--kind", "page", "--sort", "title", "-t", "project:sea"];
  const seen: string[] = [];
  let args = [...filters, "--limit", "30", "--json"], pages = 0;
  for (;;) {
    const { code, value, err } = await find(...args);
    expect(code).toBe(0);
    expect(value.total).toBe(101);
    seen.push(...value.artifacts.map((row: { slug: string }) => row.slug));
    pages++;
    if (!value.next) { expect(value).toMatchObject({ hasMore: false, nextCursor: null }); break; }
    expect(err).toBe(value.next);
    expect(value.next).toBe(`reslope --base=${server.url} find --private --folder=fld_a --kind=page --sort=title --tag=project:sea --limit=30 --cursor=${pages * 30} --json 'O'\\''Tide'`);
    args = [...filters, "--limit", "30", "--cursor", value.nextCursor, "--json"];
  }
  expect([pages, seen]).toEqual([4, slugs]);
  expect((await find(...filters, "--limit", "200", "--json")).value.artifacts).toHaveLength(101);
  expect(asked.slice(-3).map(query => query.page)).toEqual(["0", "1", "2"]);
  // Behind the end the server sends its last page again.
  for (const cursor of ["101", "144", "999999999"]) expect((await find(...filters, "--cursor", cursor, "--json")).value).toMatchObject({ artifacts: [], total: 101, nextCursor: null });
  expect((await find("--private", "--cursor", "101")).out).toBe("Nothing more: the list has 101.");
  expect((await find("--shared")).out).toBe("No artifact fits these filters.");
});

it("find says that a folder does not exist, also when it goes in between", async ({ server }) => {
  await publish(server, "Tide");
  file(server, { fld_a: "Atlases" }, {});
  const { find, asked } = finder(server);
  for (const id of ["fld_x", "unfiled", "all"]) expect(await find("--folder", id, "--json")).toMatchObject({ code: 1, value: undefined, error: { code: "not_found", next: expect.stringContaining("folders list") } });
  expect(asked).toEqual([]);
  const late = administrator(server, { token: server.token(email), after: (_, url) => { if (url.pathname.endsWith("/me/folders")) file(server, {}, {}); } }, "find");
  expect(await late("--folder", "fld_a", "--json")).toMatchObject({ code: 1, value: undefined, error: { code: "not_found" } });
});

it.for([
  ["--folder", "fld_a", "--unfiled"], ["--shared", "--private"], ["--pinned", "--shared"], ["--pinned", "--shared-with-me"], ["--shared-with-me", "--private"], ["--public", "--pinned"],
  ["--public", "--folder", "fld_a"], ["--public", "--unfiled"], ["words", "--public", "--kind", "page"], ["-t", "a", "--public", "--kind", "page"],
  ["--drafts"], ["--retired"], ["--pinned", "--drafts"], ["--private", "--retired"], ["words", "--shared-with-me", "--retired"], ["-t", "a", "--shared-with-me", "--retired"],
  ["--current"], ["", "-t", "sea", "--current"], ["words", "--current", "--pinned"], ["words", "--current", "--drafts"], ["words", "--current", "--include-drafts"],
  ["--folder", ""], ["--folder="], ["", "--pinned"], ["-t", "", "--pinned"], ["-t", "a:", "--pinned"], ["-t", "!", "--pinned"], ["-t", "project\uff1a", "--pinned"], ["-t", "\ufb03".repeat(17), "--pinned"], ["words", "--current", "-t", "!"], ["words", "--drafts", "-t", "project\uff1a"], ["x".repeat(201), "--pinned"], ["--pinned", ...Array.from({ length: 11 }, (_, i) => ["-t", "t" + i]).flat()],
  ["--kind", "folder"], ["--kind", ""], ["--sort", "size"], ["--sort", ""], ["--pinned", "--cursor", "abc"], ["--pinned", "--cursor", ""], ["--pinned", "--limit", "0"], ["words", "--pinned", "--passages", "1"], ["words", "--pinned", "--max-chars", "900"],
  ["--collection", ""], ["--collection", "tok", "--pinned"], ["--collection", "tok", "--limit", "5"], ["--collection", "tok", "--sort", "title"], ["--collection", "tok", "--public"], ["--collection", "tok", "--folder", "a", "--unfiled"], ["--collection", "tok", ""],
])("find refuses %j before it asks the server", async (args, { server }) => {
  expect(await finder(server).find(...args, "--json")).toMatchObject({ code: 2, value: undefined, error: { code: "usage", message: expect.not.stringContaining("unknown option") } });
  expect(server.state.requests).toEqual([]);
});

it("find --current shows everything the server sends, my drafts too, and --drafts is what --include-drafts was", async ({ server }) => {
  const results = [{ slug: "a", title: "A", status: { draft: true } }, { slug: "b", title: "B", status: { draft: false } }].map(row => ({ kind: "single", url: "/s/" + row.slug, snippet: "", ...row, status: { lifecycle: { state: "active" }, official: null, recommended: null, ...row.status } }));
  const asked: string[] = [], find = administrator(server, { token: server.token(email), intercept: (_, url) => { if (!url.pathname.endsWith("/search")) return; asked.push(url.search); return Response.json({ results, next: "10.abc" }); } }, "find");
  const current = await find("tide", "--current", "--json");
  expect(current.value.results.map((row: { slug: string }) => row.slug)).toEqual(["a", "b"]);
  expect(current.value.results[0].status.draft).toBe(true);
  expect(current.err).toContain("--current");
  expect((await find("tide", "--current")).out).toMatch(/^a .*\n    Draft$/m);
  asked.pop();
  expect((await find("-t", "Sea", "--current", "--json")).value.results).toHaveLength(2);
  expect(asked.pop()).toBe("?q=&tag=Sea&active_only=1");
  await find("tide", "--current", "-t", "Sea");
  expect(asked.pop()).toBe("?q=tide&tag=Sea&active_only=1");
  for (const word of ["--drafts", "--include-drafts"]) expect((await find("tide", word, "--json")).value.results).toHaveLength(2);
  expect(asked).toEqual(["?q=tide&active_only=1", "?q=tide&include_drafts=1", "?q=tide&include_drafts=1"]);
});

it("find --collection opens a shared folder or library by its link, also without a sign-in", async ({ server }) => {
  const item = (slug: string, title: string, folderId: string | null) => ({ slug, title, folderId, tenantName: "Design", updatedAt: 1, comments: slug === "a" });
  server.state.collections.set("tok_1", () => ({ state: "ready", name: "Sea " + nasty, owner: "Bob", folders: [{ id: "fld_b", name: "Charts", count: 1 }], items: [item("a", "Tide", null), item("b", "Wind " + nasty, "fld_b")] }));
  for (const token of [server.token(email), null]) for (const link of ["tok_1", server.url + "/c/tok_1", server.url + "/c/tok_1/?from=mail"]) {
    const { code, value } = await finder(server, token).find("--collection", link, "--json");
    expect(code).toBe(0);
    expect(value).toMatchObject({ scope: "collection", state: "ready", owner: "Bob", total: 2, artifacts: [{ slug: "a", workspace: "Design", folder: null, comments: true }, { slug: "b", folder: "Charts" }] });
  }
  const { find, titles } = finder(server, null), { out } = await find("--collection", "tok_1");
  expect(out).toMatch(/^Sea Eve.*, shared by Bob: 2 artifacts\n/);
  expect(out).not.toMatch(controls);
  expect(await titles("TID", "--collection", "tok_1")).toEqual(["Tide"]);
  expect(await titles("--collection", "tok_1", "--unfiled")).toEqual(["Tide"]);
  expect(await titles("--collection", "tok_1", "--folder", "fld_b")).toEqual(["Wind " + nasty]);
  expect(await find("--collection", "tok_1", "--folder", "fld_x", "--json")).toMatchObject({ code: 1, error: { code: "not_found" } });
});

it("find reads and counts tags as the server does", async ({ server }) => {
  await publish(server, "Tide", { tags: ["project:sea"] });
  const { titles, asked } = finder(server);
  expect(await titles("--private", "-t", " Project\uff1aSEA ", ...Array.from({ length: 10 }, () => ["-t", "#project:sea"]).flat())).toEqual(["Tide"]);
  expect(asked[0]).toMatchObject({ tag: "project:sea" });
});

/** Changes the library after the feed has answered this many times in all, and says how often it was asked. */
function changing(server: FakeServer, change: (answers: number) => void) {
  let answers = 0;
  const find = administrator(server, { token: server.token(email), after: (_, url) => { if (url.pathname.endsWith("/feed")) change(++answers); } }, "find");
  return { find, answers: () => answers };
}
it("find starts again when the list changes between two pages, and gives up when it keeps changing", async ({ server }) => {
  const slugs: string[] = [];
  for (let i = 0; i < 60; i++) slugs.push(await publish(server, "Tide " + i, { updatedAt: 1000 - i }));
  const listed = (value: { artifacts: { slug: string }[] }) => value.artifacts.map(row => row.slug);
  // One goes, so the next page would start one too late.
  const gone = changing(server, answers => { if (answers === 1) server.state.sites.get(slugs[0])!.deleted = true; });
  const first = await gone.find("--private", "--json");
  expect(first.value).toMatchObject({ total: 59, hasMore: true, nextCursor: "50" });
  expect([listed(first.value), gone.answers()]).toEqual([slugs.slice(1, 51), 4]);
  // One moves to the top. The number stays the same, and one comes twice.
  const moved = changing(server, answers => { if (answers === 1) server.state.sites.get(slugs[59])!.updatedAt = 2000; });
  expect(listed((await moved.find("--private", "--limit", "200", "--json")).value)).toEqual([slugs[59], ...slugs.slice(1, 59)]);
  expect(moved.answers()).toBe(4);
  const restless = changing(server, answers => { const page = server.state.sites.get(slugs[1])!; page.deleted = answers % 2 === 1; });
  expect(await restless.find("--private", "--json")).toMatchObject({ code: 1, value: undefined, error: { code: "failed", message: "The list changed while it was read. Repeat the command." } });
  expect(restless.answers()).toBe(8);
});

it("find --collection shows what the page shows for a link that was copied with a folder or words", async ({ server }) => {
  const item = (slug: string, title: string, folderId: string | null) => ({ slug, title, folderId, tenantName: "Design", updatedAt: 1, comments: false });
  server.state.collections.set("tok_1", () => ({ state: "ready", name: "All", owner: "Bob", folders: [{ id: "fld_a", name: "A", count: 1 }, { id: "fld_b", name: "B", count: 1 }],
    items: [item("a", "Tide", "fld_a"), item("b", "Wind", "fld_b"), item("c", "Tide two", null)] }));
  const { titles } = finder(server), link = (query: string) => ["--collection", server.url + "/c/tok_1?" + query];
  expect(await titles(...link("folder=fld_a&q=TIDE"))).toEqual(["Tide"]);
  expect(await titles(...link("q=tide"))).toEqual(["Tide", "Tide two"]);
  expect(await titles(...link("folder=unfiled"))).toEqual(["Tide two"]);
  expect(await titles(...link("folder=fld_gone&q=wind"))).toEqual(["Wind"]);
  expect(await titles(...link("folder=fld_a&q=tide"), "--folder", "fld_b")).toEqual(["Wind"]);
  expect(await titles(...link("folder=fld_a&q=tide"), "wind")).toEqual(["Wind"]);
  expect(await titles(...link("folder=fld_a&q=tide"), "--unfiled")).toEqual(["Tide two"]);
});
