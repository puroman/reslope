import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect } from "vitest";
import { ReslopeClient } from "../src/client.js";
import { administrator, controls, nasty } from "./administrator.js";
import type { FakeServer } from "./fake-server.js";
import { it, put } from "./workspace.js";

type Options = Omit<NonNullable<Parameters<typeof administrator>[1]>, "token">;
const email = "ann@example.com", me = "account_" + email;
/** Runs a command as Ann. */
const ann = (server: FakeServer, options: Options = {}) => {
  const token = server.token(email);
  return (group: string, ...args: string[]) => administrator(server, { ...options, token }, group)(...args);
};
async function publish(server: FakeServer, titles: string[], owner = email) {
  const c = new ReslopeClient({ baseUrl: server.url, token: server.token(owner) }), slugs: string[] = [];
  for (const title of titles) slugs.push((await c.createPaste("<p>Tide</p>", title)).slug);
  server.state.requests = [];
  return slugs;
}
const file = (server: FakeServer, folders: Record<string, string>, assign: Record<string, string> = {}) =>
  server.state.filing.set(me, { folders: Object.entries(folders).map(([id, name]) => ({ id, name, createdAt: 1 })), assign });
const filed = (server: FakeServer) => server.state.filing.get(me)?.assign;
const names = (server: FakeServer) => server.state.filing.get(me)?.folders.map(row => row.name);
const sent = (server: FakeServer) => server.state.requests.filter(row => row.method !== "GET").map(row => row.method + " " + row.path.replace("/api/v1/", ""));
const share = (server: FakeServer, id: string, audience = "login", comments = false) => server.state.scopes.set(id, { audience, comments, enabled: true, token: "tok_old" });
const follow = (server: FakeServer, slug: string, source: string, audience: string, comments = true) => server.state.followed.set(slug, { source, audience, comments });
/** Does this in place of the second change, the one with the confirmation; with `after`, when the server has done it. */
function second(server: FakeServer, then: () => Response | void, after = false) {
  let calls = 0;
  const hook = (method: string, url: URL) => { if (method === "POST" && url.pathname.includes("/me/sharing/") && ++calls === 2) return then(); };
  return ann(server, after ? { after: hook } : { intercept: hook });
}
/** The server does it, and only its answer is lost. */
const lost = (method: string, end: string): Options => ({ after: (sent, url) => { if (sent === method && url.pathname.endsWith(end)) throw new TypeError("socket closed"); } });

it("folders list counts what is in each folder and in none, over a long list", async ({ server }) => {
  const slugs = await publish(server, Array.from({ length: 230 }, (_, i) => "Tide " + i));
  file(server, { fld_a: "Atlases", fld_b: nasty }, Object.fromEntries(slugs.slice(0, 210).map(slug => [slug, "fld_a"])));
  expect((await ann(server)("folders", "list", "--json")).value).toEqual({ scope: "mine", unfiled: 20, libraryShared: false,
    folders: [{ id: "fld_a", name: "Atlases", createdAt: 1, artifactCount: 210, shared: false }, { id: "fld_b", name: nasty, createdAt: 1, artifactCount: 0, shared: false }] });
  const { out } = await ann(server)("folders", "list");
  expect(out.split("\n")).toEqual(["My folders (2):", "fld_a  Atlases  (210 artifacts)", expect.stringContaining("fld_b  Eve"), "In no folder: 20"]);
  expect(out).not.toMatch(controls);
  share(server, "fld_a");
  share(server, "");
  expect((await ann(server)("folders", "list", "--json")).value).toMatchObject({ libraryShared: true, folders: [{ shared: true }, { shared: false }] });
  expect((await ann(server)("folders", "list")).out).toMatch(/\(210 artifacts, shared\)[^]*Your whole library is shared\./);
});

it("folders create makes one folder, and none for a name that exists or is too long", async ({ server }) => {
  const cli = ann(server), { value } = await cli("folders", "create", "  Sea \t charts ", "--json");
  expect(value).toEqual({ folder: { id: expect.stringMatching(/^fld_/), name: "Sea charts", createdAt: 1, tags: [] }, changed: true });
  expect(await cli("folders", "create", "SEA charts", "--json")).toMatchObject({ code: 1, value: undefined, error: { code: "folder_exists", message: expect.stringContaining(value.folder.id) } });
  for (const name of ["x".repeat(41), "  "]) expect(await cli("folders", "create", name, "--json")).toMatchObject({ code: 2, error: { code: "usage" } });
  expect((await cli("folders", "create", "x".repeat(40))).code).toBe(0);
  expect(names(server)).toEqual(["Sea charts", "x".repeat(40)]);
});

it("folders rename keeps the same name rules, and says when nothing changes", async ({ server }) => {
  file(server, { fld_a: "Atlases", fld_b: "Board" });
  const cli = ann(server);
  expect((await cli("folders", "rename", "fld_a", "Atlases", "--json")).value).toMatchObject({ changed: false });
  expect(await cli("folders", "rename", "fld_a", "board", "--json")).toMatchObject({ code: 1, error: { code: "folder_exists", message: expect.stringContaining("fld_b") } });
  expect(await cli("folders", "rename", "fld_a", "x".repeat(41))).toMatchObject({ code: 2 });
  expect(await cli("folders", "rename", "fld_c", "Charts", "--json")).toMatchObject({ code: 1, error: { code: "not_found" } });
  expect(sent(server)).toEqual([]);
  expect((await cli("folders", "rename", "fld_a", "ATLASES", "--json")).value).toMatchObject({ changed: true, folder: { id: "fld_a", name: "ATLASES" }, before: { name: "Atlases" } });
  expect(names(server)).toEqual(["ATLASES", "Board"]);
});

it("folders tags shows and replaces the tags, and folders list finds a folder by them", async ({ server }) => {
  file(server, { fld_a: "Atlases", fld_b: "Board" });
  const cli = ann(server);
  expect((await cli("folders", "tags", "fld_a", "--json")).value).toEqual({ folder: { id: "fld_a", name: "Atlases", createdAt: 1, tags: [] }, changed: false });
  expect((await cli("folders", "tags", "fld_a", "sea", "maps", "--json")).value).toMatchObject({ changed: true, folder: { tags: ["maps", "sea"] }, before: { id: "fld_a" } });
  expect((await cli("folders", "tags", "fld_a", "maps", "sea", "--json")).value).toMatchObject({ changed: false });
  expect((await cli("folders", "tags", "fld_a")).out).toBe('Tags of "Atlases" (fld_a): maps, sea');
  expect((await cli("folders", "list")).out).toContain("fld_a  Atlases  (0 artifacts)  maps, sea");
  expect((await cli("folders", "list", "--tag", "#Maps", "--tag", "sea", "--json")).value.folders.map((row: { id: string }) => row.id)).toEqual(["fld_a"]);
  expect((await cli("folders", "list", "--tag", "winds", "--json")).value.folders).toEqual([]);
  expect((await cli("folders", "tags", "fld_a", "--clear")).out).toBe('Tags of "Atlases" (fld_a): none');
  server.state.requests = [];
  expect(await cli("folders", "tags", "fld_a", "maps", "--clear")).toMatchObject({ code: 2 });
  expect(await cli("folders", "list", "--tag", "!!!")).toMatchObject({ code: 2 });
  expect(await cli("folders", "tags", "fld_c", "maps", "--json")).toMatchObject({ code: 1, error: { code: "not_found" } });
  expect(sent(server)).toEqual([]);
});

it("sends no tags of folders to a server that would drop them", async ({ dir, server }) => {
  server.state.features = server.state.features.filter(name => name !== "folder-tags");
  file(server, { fld_a: "Atlases" });
  for (const args of [["tags", "fld_a", "maps"], ["tags", "fld_a"], ["list", "--tag", "maps"]]) expect(await ann(server)("folders", ...args, "--json")).toMatchObject({ code: 1, error: { code: "not_supported" } });
  expect(sent(server)).toEqual([]);
  const path = put(dir, "folders.json", JSON.stringify({ v: 1, folders: [{ id: "1", name: "Winds", tags: ["maps"] }], assign: {} }));
  expect(await ann(server)("folders", "import", path, "--json")).toMatchObject({ code: 5, value: { created: ["Winds"], tagsNotSaved: ["Winds"] } });
});

it("folders import brings the tags of a new folder back, and refuses broken ones", async ({ dir, server }) => {
  file(server, { fld_a: "Atlases" });
  const broken = put(dir, "broken.json", JSON.stringify({ v: 1, folders: [{ id: "1", name: "Winds", tags: ["!!!"] }], assign: {} }));
  expect(await ann(server)("folders", "import", broken, "--json")).toMatchObject({ code: 2, error: { message: expect.stringContaining("folders[0]: tags") } });
  const path = put(dir, "folders.json", JSON.stringify({ v: 1, folders: [{ id: "1", name: "Winds", tags: ["Sea Air"] }, { id: "2", name: "Atlases", tags: ["other"] }], assign: {} }));
  expect(await ann(server)("folders", "import", path, "--json")).toMatchObject({ code: 0, value: { created: ["Winds"], tagsNotSaved: [] } });
  expect(server.state.filing.get(me)?.folders.map(({ name, tags }) => [name, tags])).toEqual([["Atlases", undefined], ["Winds", ["sea-air"]]]);
});

it("folders delete asks, previews, and keeps the artifacts", async ({ server }) => {
  const [a, b] = await publish(server, ["A", "B"]), asked: string[] = [];
  file(server, { fld_a: "Atlases" }, { [a]: "fld_a", [b]: "fld_a" });
  expect(await ann(server)("folders", "delete", "fld_a", "--json")).toMatchObject({ code: 2, error: { code: "usage" } });
  expect(server.state.requests).toEqual([]);
  expect((await ann(server)("folders", "delete", "fld_a", "--dry-run", "--json")).value).toMatchObject({ deleted: false, dryRun: true, shared: false, unfiled: [a, b].sort() });
  const answer = (reply: string, meanwhile = () => {}) => ann(server, { ask: async question => { asked.push(question); meanwhile(); return reply; } });
  expect(await answer("n")("folders", "delete", "fld_a")).toMatchObject({ code: 1, err: "Nothing was changed." });
  expect(asked[0]).toMatch(/"Atlases" \(fld_a\)[^]*2 artifacts will be in no folder[^]*No artifact is deleted/);
  expect(await answer("y", () => { delete filed(server)![b]; })("folders", "delete", "fld_a")).toMatchObject({ code: 4, out: "" });
  expect(sent(server)).toEqual([]);
  expect((await answer("y")("folders", "delete", "fld_a")).code).toBe(0);
  expect([names(server), filed(server), server.state.sites.get(a)!.deleted]).toEqual([[], {}, undefined]);
});

it("folders delete stops the sharing of a shared folder in the same step, after it has shown what changes", async ({ server }) => {
  const [a, b] = await publish(server, ["A", "B"]), asked: string[] = [];
  const again = () => { file(server, { fld_a: "Atlases" }, { [a]: "fld_a", [b]: "fld_a" }); share(server, "fld_a"); follow(server, a, "fld_a", "login", false); follow(server, b, "manual", "public"); server.state.requests = []; };
  again();
  expect((await ann(server)("folders", "delete", "fld_a", "--dry-run", "--json")).value).toMatchObject({ shared: true, deleted: false, dryRun: true, unfiled: [a, b].sort(), changing: 1, openToMore: 0, unchanged: 1,
    artifacts: [{ slug: a, before: { audience: "login", source: "folder" }, after: { audience: "private", source: "default" } }] });
  expect(await ann(server, { ask: async question => { asked.push(question); return "no"; } })("folders", "delete", "fld_a")).toMatchObject({ code: 1, err: "Nothing was changed." });
  expect(asked[0]).toMatch(/^Stop sharing and delete the folder "Atlases" \(fld_a\)\?\nArtifacts whose access or comments change: 1\.[^]*stops working for good/);
  expect(names(server)).toEqual(["Atlases"]);
  server.state.requests = [];
  expect((await ann(server)("folders", "delete", "fld_a", "--yes", "--json")).value).toMatchObject({ shared: true, deleted: true, artifacts: [{ slug: a }] });
  expect(sent(server)).toEqual(["POST me/sharing/scopes", "POST me/sharing/scopes"]);
  expect([names(server), filed(server), server.state.followed.get(a)?.audience, server.state.followed.get(b)?.audience, server.state.scopes.get("fld_a")?.enabled]).toEqual([[], {}, "private", "public", false]);
  again();
  // Done by the server, but nobody has said so.
  expect(await second(server, () => { throw new TypeError("socket closed"); }, true)("folders", "delete", "fld_a", "--yes", "--json")).toMatchObject({ code: 1, value: undefined, error: { message: expect.stringContaining("may have been saved"), next: expect.stringMatching(/ folders list$/) } });
  expect(names(server)).toEqual([]);
  // Shared only after the command has looked: the server refuses the plain deletion.
  file(server, { fld_b: "Board" });
  expect(await ann(server, { intercept: method => { if (method === "DELETE") share(server, "fld_b"); } })("folders", "delete", "fld_b", "--yes", "--json")).toMatchObject({ code: 4, value: undefined, error: { message: expect.stringMatching(/^Nothing was deleted/) } });
});

it("a lost answer to a change of a folder is not reported as undone, and is not repeated", async ({ server }) => {
  file(server, { fld_a: "Atlases" });
  for (const [method, end, ...args] of [["POST", "/folders", "create", "Board"], ["PATCH", "/fld_a", "rename", "fld_a", "Charts"], ["DELETE", "/fld_a", "delete", "fld_a", "--yes"]]) {
    server.state.requests = [];
    const { code, value, error } = await ann(server, lost(method, end))("folders", ...args, "--json");
    expect([code, value, sent(server).length], args[0]).toEqual([1, undefined, 1]);
    expect(error).toMatchObject({ message: expect.stringMatching(/may have been saved.*folders list/), next: expect.stringMatching(/ folders list$/) });
  }
  expect(names(server)).toEqual(["Board"]);
  const gateway = await ann(server, { intercept: method => method === "POST" ? new Response("", { status: 502 }) : undefined })("folders", "create", "Drafts", "--json");
  expect(gateway).toMatchObject({ code: 1, error: { message: expect.stringContaining("may have been saved") } });
  expect(gateway.error.message).not.toMatch(/rerun|resume/);
});

it("folders export and import bring folders and what is in them back", async ({ dir, server }) => {
  const [a, b] = await publish(server, ["A", "B"]), cli = ann(server), path = join(dir, "folders.json");
  file(server, { fld_a: "Atlases", fld_b: "Board" }, { [a]: "fld_a", [b]: "fld_b" });
  const content = JSON.parse((await cli("folders", "export")).out);
  expect(content).toMatchObject({ v: 1, folders: [{ id: "fld_a", name: "Atlases" }, { id: "fld_b", name: "Board" }], assign: { [a]: "fld_a", [b]: "fld_b" } });
  expect((await cli("folders", "export", "--json")).value).toEqual(content);
  expect((await cli("folders", "export", "--out", path, "--json")).value).toEqual({ file: path, folders: 2, artifacts: 2 });
  expect(await cli("folders", "export", "--out", path)).toMatchObject({ code: 2, err: expect.stringContaining("--force") });
  expect((await cli("folders", "export", "--out", path, "--force")).code).toBe(0);
  expect(JSON.parse(readFileSync(path, "utf8"))).toEqual(content);

  file(server, { fld_z: "BOARD" });
  expect((await cli("folders", "import", path, "--dry-run", "--json")).value).toMatchObject({ dryRun: true, changed: true, created: ["Atlases"], filed: [{ slug: a }, { slug: b }], notFiled: [] });
  expect(sent(server)).toEqual([]);
  expect(await cli("folders", "import", path, "--json")).toMatchObject({ code: 0, value: { changed: true, created: ["Atlases"], alreadyFiled: 0, notFiled: [], notCreated: [] } });
  expect(filed(server)).toEqual({ [a]: expect.stringMatching(/^fld_0/), [b]: "fld_z" });
  expect(await cli("folders", "import", path, "--json")).toMatchObject({ code: 0, value: { changed: false, created: [], filed: [], alreadyFiled: 2 } });
  expect(sent(server)).toEqual(["POST me/folders/import"]);
});

it("folders import names what was not filed as the file says", async ({ dir, server }) => {
  const [a, b, c] = await publish(server, ["A", "B", "C"]), [foreign] = await publish(server, ["D"], "ben@example.com");
  file(server, { fld_a: "Atlases", fld_s: "Shared" }, { [a]: "fld_s" });
  share(server, "fld_s");
  const path = put(dir, "folders.json", JSON.stringify({ v: 1, folders: [{ id: "1", name: "Atlases" }, { id: "2", name: "Shared" }], assign: { [a]: "1", [b]: "1", [c]: "2", [foreign]: "1" } }));
  const { code, value, error } = await ann(server)("folders", "import", path, "--json");
  expect([code, error.code]).toEqual([5, "partly_done"]);
  expect(value).toMatchObject({ changed: true, filed: [{ slug: b, folder: "Atlases" }], notFiled: [
    { slug: a, folder: "Atlases", reason: expect.stringContaining('"Shared"') }, { slug: c, folder: "Shared", reason: expect.stringContaining("may be shared") }, { slug: foreign, reason: expect.stringContaining("not in your library") }] });
  expect(await ann(server)("folders", "import", path)).toMatchObject({ code: 5, out: expect.stringContaining(`Not filed: ${foreign} in "Atlases"`) });
});

it("folders import checks again what was filed already, and names a new folder as the server does", async ({ dir, server }) => {
  const [a, b] = await publish(server, ["A", "B"]);
  file(server, { fld_w: "Work", fld_o: "Other" }, { [a]: "fld_w" });
  const path = put(dir, "folders.json", JSON.stringify({ v: 1, folders: [{ id: "1", name: "Work" }, { id: "2", name: "Tide" }, { id: "3", name: "TIDE" }], assign: { [a]: "1", [b]: "3" } }));
  const meanwhile = ann(server, { after: method => { if (method === "POST") filed(server)![a] = "fld_o"; } });
  expect(await meanwhile("folders", "import", path, "--json")).toMatchObject({ code: 5, value: { created: ["Tide"], filed: [{ slug: b }], alreadyFiled: 0, notFiled: [{ slug: a, reason: expect.stringContaining('"Other"') }] } });
  expect(names(server)).toEqual(["Work", "Other", "Tide"]);
});

it("folders import refuses a file that the server would only take in part", async ({ dir, server }) => {
  const folder = (id: unknown, name: unknown = "Atlases") => ({ id, name }), many = (n: number) => Array.from({ length: n }, (_, i) => folder("f" + i, "Folder " + i));
  const assign = Object.fromEntries(Array.from({ length: 501 }, (_, i) => ["slug" + i, "f0"]));
  for (const [content, problem] of [
    ["{", "not valid JSON"], ["null", "folders export"], [{ v: 2, folders: [], assign: {} }, "folders export"], [{ v: 1, folders: {}, assign: {} }, "folders export"], [{ v: 1, folders: [], assign: [] }, "folders export"],
    [{ v: 1, folders: [null, folder(" f")], assign: {} }, "folders[1]"], [{ v: 1, folders: [folder("f"), folder("f")], assign: {} }, "twice"], [{ v: 1, folders: [folder("f", "x".repeat(41))], assign: {} }, "folders[0]"],
    [{ v: 1, folders: [folder("f", " ")], assign: {} }, "folders[0]"], [{ v: 1, folders: [folder("f")], assign: { tide: "g" } }, "tide"], [{ v: 1, folders: many(51), assign: {} }, "51"], [{ v: 1, folders: many(1), assign }, "501"],
  ] as [unknown, string][]) {
    const path = put(dir, "broken.json", typeof content === "string" ? content : JSON.stringify(content));
    expect(await ann(server)("folders", "import", path, "--json"), problem).toMatchObject({ code: 2, value: undefined, error: { code: "invalid_file", message: expect.stringContaining(problem) } });
  }
  expect(server.state.requests).toEqual([]);
  file(server, { fld_a: "Atlases" });
  expect(await ann(server)("folders", "import", put(dir, "full.json", JSON.stringify({ v: 1, folders: many(50), assign: {} })), "--json")).toMatchObject({ code: 2, error: { code: "invalid_file" } });
  expect(sent(server)).toEqual([]);
});

it("folders import does not claim more than it knows after a lost answer or a failed check", async ({ dir, server }) => {
  const path = put(dir, "folders.json", JSON.stringify({ v: 1, folders: [{ id: "1", name: "Atlases" }], assign: {} }));
  expect(await ann(server, lost("POST", "/import"))("folders", "import", path, "--json")).toMatchObject({ code: 1, value: undefined, error: { message: expect.stringContaining("may have been saved"), next: expect.stringContaining("folders import --dry-run") } });
  expect(names(server)).toEqual(["Atlases"]);
  expect(await administrator(server, { ...lost("POST", "/import"), token: server.token(email), stdin: readFileSync(path, "utf8").replace("Atlases", "Board") }, "folders")("import", "-", "--json"))
    .toMatchObject({ code: 1, error: { next: expect.stringMatching(/ folders export$/) } });
  file(server, {});
  let reads = 0;
  const unread = ann(server, { intercept: (method, url) => method === "GET" && url.pathname.endsWith("/me/folders") && ++reads > 1 ? Response.json({ error: "busy" }, { status: 500 }) : undefined });
  expect(await unread("folders", "import", path, "--json")).toMatchObject({ code: 1, value: undefined, error: { code: "not_checked", message: expect.stringMatching(/^The server accepted the import/) } });
});

it("folders export says when a file is too long for one import", async ({ server }) => {
  const slugs = await publish(server, Array.from({ length: 501 }, (_, i) => "Tide " + i));
  file(server, { fld_a: "Atlases" }, Object.fromEntries(slugs.map(slug => [slug, "fld_a"])));
  expect(await ann(server)("folders", "export", "--json")).toMatchObject({ code: 0, value: { v: 1 }, err: expect.stringContaining("at most 500") });
});

it("pins adds, moves to the top, lists with titles and removes", async ({ server }) => {
  const [a, b] = await publish(server, ["A", nasty]), [other] = await publish(server, ["C"], "ben@example.com"), cli = ann(server);
  expect((await cli("pins", "add", a, b, a, other, "--json")).value).toEqual({ pinned: [a, b, other], pinnedBefore: [], unclear: [], stillPinned: [], notPinned: [], changed: true });
  expect((await cli("pins", "add", a, "--json")).value).toMatchObject({ pinned: [a], pinnedBefore: [a], changed: true });
  server.state.requests = [];
  expect((await cli("pins", "list", "--json")).value).toEqual({ pins: [{ slug: a, title: "A" }, { slug: other, title: null }, { slug: b, title: nasty }] });
  expect(server.state.requests).toHaveLength(2);
  expect((await cli("pins", "list")).out).not.toMatch(controls);
  expect((await cli("pins", "remove", b, "nowhere", "--json")).value).toEqual({ removed: [b], wasNotPinned: ["nowhere"], unclear: [], notRemoved: [], changed: true });
  expect((await cli("pins", "remove", "nowhere", "--json")).value).toMatchObject({ removed: [], wasNotPinned: ["nowhere"], changed: false });
  expect((await cli("pins", "remove", "nowhere")).out).toBe("Was not pinned: nowhere");
  expect(sent(server)).toEqual(["DELETE me/pins/" + b]);
});

it("pins stops at the first that fails, and says what is pinned", async ({ server }) => {
  const [a, b] = await publish(server, ["A", "B"]);
  expect(await ann(server)("pins", "add", a, "nowhere", b, "--json")).toMatchObject({ code: 5, value: { pinned: [a], notPinned: ["nowhere", b], changed: true }, error: { code: "partly_done", message: expect.stringContaining("nowhere") } });
  expect(await ann(server)("pins", "add", b, "--json")).toMatchObject({ code: 0 });
  expect(await ann(server)("pins", "add", a, "nowhere", b, "--json")).toMatchObject({ code: 5, value: { pinnedBefore: [a], stillPinned: [b], notPinned: ["nowhere"] } });
  // The answer is lost, and a repeat would be refused: the first request may still have pinned it.
  let answers = 0;
  const once = ann(server, { intercept: method => method === "PUT" && answers ? Response.json({ error: "Please sign in first" }, { status: 401 }) : undefined, after: method => { if (method === "PUT" && !answers++) throw new TypeError("socket closed"); } });
  expect(await once("pins", "add", a, b, "--json")).toMatchObject({ code: 5, value: { pinned: [], unclear: [a], stillPinned: [b], notPinned: [], changed: null }, error: { next: expect.stringMatching(/ pins list$/) } });
  const nothing = await ann(server)("pins", "add", "nowhere", "--json");
  expect(nothing).toMatchObject({ code: 1, value: undefined, error: { code: "not_found", message: "Nothing was changed. nowhere: it is not there, or you cannot open it" } });
  expect(await ann(server, lost("DELETE", a))("pins", "remove", a, "--json")).toMatchObject({ code: 5, value: { removed: [], unclear: [a], changed: null }, error: { next: expect.stringMatching(/ pins list$/) } });
  expect((await ann(server)("pins", "add", a, "nowhere", b)).out).toContain("Still pinned as before: " + b);
  expect(server.state.pins.get(me)).toEqual([a, b]);
});

it("set files several artifacts together, and out again", async ({ server }) => {
  const slugs = await publish(server, ["A", "B"]), [foreign] = await publish(server, ["C"], "ben@example.com"), cli = ann(server);
  file(server, { fld_a: "Atlases" }, { [slugs[0]]: "fld_a" });
  expect((await cli("set", ...slugs, foreign, slugs[1], "--folder", "fld_a", "--json")).value).toEqual(
    { folderId: "fld_a", folder: "Atlases", moved: [slugs[1], foreign], alreadyThere: [slugs[0]], ownedByOthers: 1, changed: true });
  expect(sent(server)).toEqual(["POST me/sharing/move", "POST me/sharing/move"]);
  server.state.requests = [];
  expect((await cli("set", ...slugs, "--folder", "fld_a", "--json")).value).toMatchObject({ moved: [], changed: false });
  expect(sent(server)).toEqual(["POST me/sharing/move"]);
  expect(await cli("set", ...slugs, "--folder", "none")).toMatchObject({ code: 0, out: expect.stringContaining("Moved out of their folders: " + slugs.join(", ")) });
  expect(filed(server)).toEqual({ [foreign]: "fld_a" });
});

it("set lists what a move changes in the sharing, and moves only with a yes", async ({ server }) => {
  const slugs = await publish(server, ["A", nasty]), [a, b] = slugs, asked: string[] = [];
  file(server, { fld_a: "Board" });
  share(server, "fld_a");
  follow(server, a, "manual", "private");
  for (const names of [slugs, [a]]) {
    const { code, value, error } = await ann(server)("set", ...names, "--folder", "fld_a", "--json");
    expect([code, value, error.code]).toEqual([2, undefined, "sharing_would_change"]);
    expect(error.message).toMatch(new RegExp(`add --confirm\\.\\nArtifacts whose access or comments change: ${names.length}\\. Open to more people than before: ${names.length}\\.[^]*Set by hand before[^]*${a} "A": private, comments on \\(set by hand\\) -> signed-in people, comments off \\(follows the folder "Board"\\); open to more people`));
  }
  expect((await ann(server)("set", ...slugs, "--folder", "fld_a")).err).not.toMatch(controls);
  expect((await ann(server)("set", ...slugs, "--folder", "fld_a", "--dry-run", "--json")).value).toMatchObject({ dryRun: true, changed: true, moved: slugs, sharing: { changing: 2, openToMore: 2, setByHand: [a] } });
  const reply = (word: string) => ann(server, { ask: async question => { asked.push(question); return word; } });
  expect((await reply("no")("set", ...slugs, "--folder", "fld_a")).code).toBe(1);
  expect(asked[0]).toMatch(/^Move to "Board" \(fld_a\): [^]*Independent links/);
  expect(filed(server)).toEqual({});
  expect((await reply("yes")("set", b, "--folder", "fld_a")).out).toContain("Moved to \"Board\" (fld_a): " + b);
  expect((await ann(server)("set", ...slugs, "--folder", "fld_a", "--confirm", "--json")).value).toMatchObject({ moved: [a], alreadyThere: [b], changed: true, sharing: { artifacts: [{ slug: a }] } });
  expect([filed(server), server.state.followed.get(a)]).toEqual([{ [a]: "fld_a", [b]: "fld_a" }, { audience: "login", comments: false, source: "fld_a" }]);
  // Out of the folder they follow the library or the defaults, which can be more open.
  share(server, "", "public");
  expect((await ann(server)("set", a, "--folder", "none", "--confirm")).out).toMatch(/-> public, comments off \(follows your whole library\); open to more people/);
  server.state.scopes.delete("");
  expect((await ann(server)("set", b, "--folder", "none", "--confirm", "--json")).value).toMatchObject({ slug: b, sharing: { openToMore: 0, artifacts: [{ after: { audience: "private", source: "default" } }] } });
  expect(filed(server)).toEqual({});
});

it("set moves without a question what a shared folder does not open", async ({ server }) => {
  const [foreign] = await publish(server, ["A"], "ben@example.com"), [a] = await publish(server, ["B"]);
  file(server, { fld_a: "Board", fld_b: "Charts" });
  share(server, "fld_a");
  expect((await ann(server, { intercept: (method) => method === "PUT" ? Response.json({ error: "Review sharing changes before moving or deleting this folder" }, { status: 409 }) : undefined })("set", foreign, "--folder", "fld_a", "--json")).value)
    .toMatchObject({ slug: foreign, folderId: "fld_a", moved: [foreign], ownedByOthers: 1 });
  expect((await ann(server)("set", a, "--folder", "fld_b", "--json")).value).toEqual({ ok: true, slug: a, folderId: "fld_b", failures: [] });
  for (const args of [["--title", "New", "--folder", "fld_a", "--confirm"], ["--title", "New", "--dry-run"]]) expect(await ann(server)("set", a, ...args, "--json")).toMatchObject({ code: 2, error: { code: "usage" } });
});

it("set refuses several artifacts with other options, too many, unknown ones and an unknown folder", async ({ server }) => {
  const [a] = await publish(server, ["A"]), cli = ann(server);
  for (const args of [[a, "b", "--title", "New"], [a, "b", "--folder", "none", "--tags", ""], [a, "b"], [...Array.from({ length: 101 }, (_, i) => "s" + i), "--folder", "none"]])
    expect(await cli("set", ...args, "--json")).toMatchObject({ code: 2, error: { code: "usage" } });
  expect(server.state.requests).toEqual([]);
  expect(await cli("set", a, "nowhere", "--folder", "none", "--json")).toMatchObject({ code: 1, error: { code: "not_found", message: "Nothing was moved. Not in your library: nowhere" } });
  expect(await cli("set", a, "nowhere", "--folder", "fld_x", "--json")).toMatchObject({ code: 1, error: { code: "not_found", message: expect.stringContaining("fld_x") } });
});

it("set tells a change meanwhile from a lost answer", async ({ server }) => {
  const slugs = await publish(server, ["A", "B"]);
  file(server, { fld_a: "Atlases" });
  expect(await second(server, () => { server.state.sites.get(slugs[0])!.title = "New"; })("set", ...slugs, "--folder", "fld_a", "--json")).toMatchObject({ code: 4, value: undefined, error: { message: expect.stringMatching(/^Nothing was moved/) } });
  expect(filed(server)).toEqual({});
  for (const [reply, after] of [[() => Response.json({})], [() => { throw new TypeError("socket closed"); }, true]] as const)
    expect(await second(server, reply, after)("set", ...slugs, "--folder", "fld_a", "--json")).toMatchObject({ code: 1, value: undefined, error: { message: expect.stringContaining("may have been saved"), next: expect.stringMatching(/ folders export$/) } });
  expect(filed(server)).toEqual(Object.fromEntries(slugs.map(slug => [slug, "fld_a"])));
});

it("set refuses an empty folder ID, which the server takes for none", async ({ server }) => {
  const [a, b] = await publish(server, ["A", "B"]);
  for (const id of ["", "  "]) for (const args of [["set", a], ["set", a, b], ["set", a, "--confirm"], ["set", a, "--title", "New"]])
    expect(await ann(server)(args[0], ...args.slice(1), "--folder", id, "--json"), args.join(" ")).toMatchObject({ code: 2, value: undefined, error: { code: "usage" } });
  expect(server.state.requests).toEqual([]);
});

it("delete asks before it deletes several, and not for one", async ({ server }) => {
  const [a, b, c] = await publish(server, ["A", nasty, "C"]), asked: string[] = [], gone = () => [a, b, c].map(slug => !!server.state.sites.get(slug)!.deleted);
  expect(await ann(server)("delete", a, b, "--json")).toMatchObject({ code: 2, error: { code: "usage" } });
  expect((await ann(server)("delete", a, b, "--dry-run", "--json")).value).toMatchObject({ dryRun: true, artifacts: [{ slug: a, title: "A" }, { slug: b }], deleted: [], notDeleted: [a, b] });
  expect((await ann(server)("delete", a, "--dry-run", "--json")).value).toMatchObject({ dryRun: true, notDeleted: [a] });
  const answer = (reply: string) => ann(server, { ask: async question => { asked.push(question); return reply; } });
  expect((await answer("no")("delete", a, b)).code).toBe(1);
  expect(asked[0]).toMatch(new RegExp(`Delete these 2 artifacts\\?\\n {2}${a} {2}A\\n[^]*admin artifacts undelete`));
  expect(asked[0]).not.toMatch(controls);
  expect(gone()).toEqual([false, false, false]);
  expect((await answer("y")("delete", a, b, a)).out).toContain(`Deleted: ${a}, ${b}`);
  expect((await ann(server)("delete", c, "--json")).value).toEqual({ deleted: true, slug: c });
  expect([gone(), sent(server)]).toEqual([[true, true, true], [a, b, c].map(slug => "DELETE artifacts/" + slug)]);
});

it("delete sends nothing if one is missing or not mine", async ({ server }) => {
  const [a] = await publish(server, ["A"]), [foreign] = await publish(server, ["B"], "ben@example.com");
  const { code, value, error } = await ann(server)("delete", a, "nowhere", foreign, "--yes", "--json");
  expect([code, value, error.code]).toEqual([1, undefined, "not_deletable"]);
  expect(error.message).toBe(`Nothing was deleted.\nnowhere: it is not there, or you cannot open it\n${foreign}: it is not yours to delete`);
  expect(sent(server)).toEqual([]);
});

it("delete stops at the first failure and says what is deleted, what is not and what is unclear", async ({ server }) => {
  const [a, b, c, d] = await publish(server, ["A", "B", "C", "D"]);
  const refused = ann(server, { intercept: (method, url) => method === "DELETE" && url.pathname.endsWith(b) ? Response.json({ error: "site not found" }, { status: 404 }) : undefined });
  const some = await refused("delete", a, b, c, "--yes", "--json");
  expect(some).toMatchObject({ code: 5, value: { deleted: [a], unclear: [], notDeleted: [b, c], changed: true }, error: { code: "partly_done" } });
  expect(some.error.message).not.toMatch(/\bsite\b/);
  expect(await ann(server, lost("DELETE", c))("delete", c, d, "--yes", "--json")).toMatchObject({ code: 5, value: { deleted: [], unclear: [c], notDeleted: [d], changed: null }, error: { message: expect.stringContaining("may have been saved"), next: expect.stringContaining(" info " + c) } });
  expect([c, d].map(slug => !!server.state.sites.get(slug)!.deleted)).toEqual([true, false]);
});

it("the operator token has no folders and pins", async ({ server }) => {
  for (const [group, ...args] of [["folders", "list"], ["folders", "create", "A"], ["pins", "list"], ["pins", "add", "a"], ["set", "a", "b", "--folder", "none"]]) {
    const { code, value } = await administrator(server, {}, group)(...args, "--json");
    expect([code, value], group).toEqual([1, undefined]);
  }
});
