import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import ts from "typescript";
import { build, type Rolldown } from "vite";
import { beforeAll, expect, it, vi } from "vitest";
import type { PageName } from "../apps/web/src/presentation";
import { sha256Hex } from "../apps/web/src/sha256";

const modules = new Map<string, string>();
let bundle = "";

beforeAll(async () => {
  const output = await build({
    root: fileURLToPath(new URL("../apps/web", import.meta.url)),
    configFile: false,
    logLevel: "error",
    plugins: [{
      name: "record-modules",
      enforce: "post",
      transform(code, id) { modules.set(id, code); },
    }],
    build: {
      write: false,
      minify: false,
      lib: { entry: "src/page-loader.ts", formats: ["iife"], name: "loader" },
    },
    define: { "process.env.NODE_ENV": '"production"' },
  }) as Rolldown.RolldownOutput[];
  bundle = output[0].output[0].code;
});

/** The globals of a page on a plain `http:` address: no Node.js, no `crypto.subtle` and no `crypto.randomUUID`. */
function openPage(answers: Record<string, unknown>) {
  const requests: string[] = [];
  const page = vm.createContext({
    AbortController, AbortSignal, DOMException, Headers, Request, Response, TextEncoder, TextDecoder, URL, URLSearchParams,
    crypto: { getRandomValues: (block: Uint8Array<ArrayBuffer>) => crypto.getRandomValues(block) },
    client: Object.fromEntries(Object.entries(answers).map(([name, answer]) => [name, async (...args: unknown[]) => {
      requests.push(name);
      return typeof answer === "function" ? answer(...args) : answer;
    }])),
  });
  vm.runInContext(bundle, page);
  const load = vm.runInContext(`loader.createPageLoader({ apiClient: client, readLaunch: client.readLaunch, basePath: "/team",
    publicBase: new URL("http://reslope.example.test/team"), requestLocale: () => "en" })`, page);
  return { requests, load: (path: string, page: PageName, id?: string) => load(new Request("http://reslope.example.test/team" + path), page, id) };
}

it("needs nothing from Node.js or the web server", () => {
  const ours = [...modules].filter(([id]) => !/\/node_modules\/|^\0/.test(id))
    .map(([id, code]) => [id, ts.transpileModule(code, { compilerOptions: { target: ts.ScriptTarget.ESNext, removeComments: true } }).outputText]);
  expect(ours.map(([id]) => id)).toContainEqual(expect.stringMatching(/\/page-loader\.ts$/));
  expect([...modules.keys()].filter(id => /^node:|__vite-browser-external|\/(entry\.server|config|metadata-response|card-image-proxy)\.tsx?$/.test(id))).toEqual([]);
  expect(ours.filter(([, code]) => /\b(process|Buffer|subtle)\b/.test(code)).map(([id]) => id)).toEqual([]);
});

it("loads the library in a page without a secure context", async () => {
  const { load, requests } = openPage({
    instance: { displayName: "Reslope", signInEnabled: true },
    feed: { sites: Array.from({ length: 40_000 }, (_, n) => ({ slug: `s${n}`, title: "One of many" })), total: 40_000, query: {}, viewer: { userId: "member", displayName: "Member", guest: false }, permissions: {},
      folders: { folders: [], assign: {} }, kindCounts: { single: 0, folder: 0, document: 0 }, counts: { all: 0, unfiled: 0, byId: {} } },
  });
  const { data } = await load("/", "home");
  expect(data).toMatchObject({ page: "home", locale: "en", canonicalUrl: "http://reslope.example.test/team" });
  expect(data.presentation).toMatchObject({ total: 40_000,
    viewer: { identityDigest: createHash("sha256").update("member").digest("hex"), name: "Member" } });
  expect(data.presentation.items, "a server that sends more than was asked for does not freeze the browser").toHaveLength(12);
  expect((await load("/?pageSize=24", "home")).data.presentation.items).toHaveLength(24);
  expect(requests.sort()).toEqual(["feed", "feed", "instance", "instance"]);
});

it("asks for collections among the artifacts only in the whole library of a server that names them", async () => {
  const site = (slug: string) => ({ slug, title: slug });
  const page = { sites: [site("plan")], total: 2, query: {}, viewer: { userId: "member", displayName: "Member", guest: false }, permissions: {},
    folders: { folders: [{ id: "work", name: "Work", createdAt: 1, tags: [] }], assign: { notes: "work" } }, kindCounts: { single: 0, folder: 0, document: 0 }, counts: { all: 2, unfiled: 1, byId: { work: 1 } } };
  const entries = [{ kind: "collection", id: "work", name: "Work", count: 1, updatedAt: 2, previews: [site("notes")] }, { kind: "artifact", slug: "plan" }];
  let features: string[] | undefined;
  const asked: (string | null)[] = [];
  const { load } = openPage({ instance: () => ({ displayName: "Reslope", features }),
    feed: (params: URLSearchParams) => { asked.push(params.get("entries")); return params.has("entries") ? { ...page, entries } : page; } });
  const list = async (path: string) => (await load(path, "home")).data.presentation;
  expect((await list("/?entries=mixed")).entries, "an older server").toBeUndefined();
  features = ["mixed-feed"];
  await list("/"); // It says so now.
  asked.length = 0;
  expect((await list("/?sort=title&page=1")).entries).toEqual([
    { folder: { id: "work", name: "Work", count: 1, tags: [] }, items: [expect.objectContaining({ id: "notes", folderId: "work" })] }, "plan"]);
  for (const narrowed of ["scope=pinned", "scope=public", "scope=collections", "tab=recent", "folder=work", "q=plan&scope=owned", "tag=type:report", "kind=single", "sharing=private", "include_drafts=1"]) await list("/?" + narrowed);
  expect(asked).toEqual(["mixed", ...Array.from({ length: 10 }, () => null)]);
  asked.length = 0;
  for (const part of ["scope=owned", "scope=collab", "scope=feed", "tab=owned"]) await list("/?" + part);
  expect(asked).toEqual(["mixed", "mixed", "mixed", "mixed"]);
  asked.length = 0;
  await list("/?q=plan"); // This one cannot search for all of them.
  features = ["mixed-feed", "library-search"];
  await list("/");
  await list("/?q=plan");
  await list("/?q=plan&tag=type:report");
  expect(asked).toEqual([null, "mixed", "search", null]);
});

it("opens a person's own artifacts at the bare address, and everything where an address only narrows down", async () => {
  const asked: (string | null)[] = [];
  const page = { sites: [], total: 0, query: {}, viewer: { userId: "member", displayName: "Member", guest: false }, permissions: {},
    folders: { folders: [], assign: {} }, kindCounts: { single: 0, folder: 0, document: 0 }, counts: { all: 0, unfiled: 0, byId: {} } };
  const { load } = openPage({ instance: { displayName: "Reslope" }, feed: (params: URLSearchParams) => { asked.push(params.get("scope")); return page; } });
  for (const path of ["/", "/?sort=title&page=1", "/?tab=unknown", "/?q=plan", "/?tag=type:report", "/?folder=work", "/?scope=feed", "/?scope=collab"]) await load(path, "home");
  expect(asked).toEqual(["owned", "owned", "owned", null, null, null, "feed", "collab"]);
});

it("asks a server that names it for all collections alone, whatever the address narrows", async () => {
  const site = (slug: string) => ({ slug, title: slug });
  const folders = [{ id: "work", name: "Work", createdAt: 1, tags: ["type:report"] }, { id: "ideas", name: "Ideas", createdAt: 2, tags: [] }];
  const page = { sites: [], total: 2, query: {}, viewer: { userId: "member", displayName: "Member", guest: false }, permissions: {},
    folders: { folders, assign: { notes: "work" } }, kindCounts: { single: 0, folder: 0, document: 0 }, counts: { all: 1, unfiled: 0, byId: { work: 1 } } };
  const entries = [{ kind: "collection", id: "work", name: "Work", count: 1, updatedAt: 2, previews: [site("notes")] }, { kind: "collection", id: "ideas", name: "Ideas", count: 0, updatedAt: 1, previews: [] }];
  let features = ["mixed-feed", "library-search"];
  const asked: string[] = [];
  const { load } = openPage({ instance: () => ({ displayName: "Reslope", features }),
    feed: (params: URLSearchParams) => { asked.push(String(params)); return params.get("entries") === "collections" ? { ...page, entries } : page; } });
  const list = async (path: string) => (await load(path, "home")).data.presentation;
  expect((await list("/?scope=collections&tag=type:report")).entries, "an older server").toBeUndefined();
  features = [...features, "collection-entries"];
  await list("/"); // It says so now.
  expect(asked.splice(0)).toEqual(["scope=collections", "scope=owned&entries=mixed"]);
  for (const path of ["/?scope=collections", "/?tab=collections&tag=type:report&page=2&q=plan&kind=single"]) expect((await list(path)).entries).toEqual([
    { folder: { id: "work", name: "Work", count: 1, tags: ["type:report"] }, items: [expect.objectContaining({ id: "notes", folderId: "work" })] },
    { folder: { id: "ideas", name: "Ideas", count: 0, tags: [] }, items: [] }]);
  await list("/?scope=collections&sort=title");
  await list("/?scope=collections&folder=work"); // These are artifacts.
  expect(asked).toEqual(["sort=&pageSize=48&entries=collections", "sort=&pageSize=48&entries=collections", "sort=title&pageSize=48&entries=collections", "scope=collections&folder=work"]);
});

it("opens an artifact with a reader binding and no cookie of its own", async () => {
  const artifact = vi.fn().mockReturnValue({ slug: "plan" });
  const { load } = openPage({ instance: { displayName: "Reslope" }, artifact });
  const { data } = await load("/s/plan", "artifact", "plan");
  expect(data).toMatchObject({ page: "artifact", canonicalUrl: "http://reslope.example.test/team/s/plan",
    readerBinding: expect.stringMatching(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/) });
  expect(artifact.mock.calls[0][1]).not.toHaveProperty("credential");
});

it("sends somebody without an account to the page on the share domain, and nobody who asked for more than the page", async () => {
  const publicAddress = "https://abc.shares.example.net/";
  const { load } = openPage({ instance: { displayName: "Reslope" }, artifact: { slug: "plan", publicAddress }, share: { kind: "read", publicAddress } });
  for (const [path, page, id] of [["/s/plan", "artifact", "plan"], ["/v/token", "share", "token"]] as const) {
    const answer: Response = await load(path, page, id);
    expect([answer.status, answer.headers.get("location"), answer.headers.get("cache-control")]).toEqual([302, publicAddress, "no-store"]);
    for (const query of ["version=v1", "comments=all", "thread=one"]) expect((await load(`${path}?${query}`, page, id)).data, query).toMatchObject({ page });
  }
});

it("gives a notification the reader's artifact, and its discussion alone to whoever may not open that", async () => {
  const answers = { instance: { displayName: "Reslope" }, browserAccount: { oidcEnabled: true, user: { id: "member" } },
    notificationTarget: { slug: "plan", title: "Plan", scope: { siteId: "site", versionId: "v1", entry: { kind: "main" } } } };
  const artifact = vi.fn().mockReturnValue({ slug: "plan", permissions: {} });
  const { data } = await openPage({ ...answers, artifact }).load("/notifications/one", "notification-target", "one");
  expect(data.target).toMatchObject({ slug: "plan", userId: "member", artifact: { permissions: {} }, readerBinding: expect.any(String) });
  expect(artifact.mock.calls[0]).toEqual(["plan", expect.objectContaining({ version: "v1", controls: "reader" })]);
  for (const user of [null, { id: "member" }]) {
    const nobody = await openPage({ ...answers, artifact, browserAccount: { oidcEnabled: true, user }, ...(user && { notificationTarget: () => { throw new Error("down"); } }) })
      .load("/notifications/one", "notification-target", "one");
    expect(nobody.data).toMatchObject(user ? { page: "unavailable" } : { page: "notification-target", target: null });
  }
});

/** What the server answers for each kind of page. A new kind does not compile until it is here. */
const pages: Record<PageName, { path: string; id?: string; answers?: Record<string, unknown> }> = {
  home: { path: "/", answers: { feed: { sites: [], total: 0, query: {}, viewer: { userId: "member" }, permissions: {}, folders: { folders: [], assign: {} } } } },
  artifact: { path: "/s/plan", id: "plan", answers: { artifact: { slug: "plan" } } },
  launch: { path: "/launch/site_1/" + "a".repeat(64), answers: { readLaunch: { state: "denied" } } },
  share: { path: "/v/token", id: "token", answers: { share: { kind: "read" } } },
  collection: { path: "/c/token", id: "token" },
  "notification-target": { path: "/notifications/one", id: "one", answers: { notificationTarget: { slug: "plan", scope: { versionId: "v1" } }, artifact: { slug: "plan" } } },
  inbox: { path: "/inbox" },
  account: { path: "/account" },
  administration: { path: "/administration" },
  activate: { path: "/activate?code=ABCD-EFGH" },
  authorize: { path: "/oauth/authorize", answers: { oauthAuthorization: { kind: "consent" } } },
  "agent-setup": { path: "/for-agents" },
  "agent-reference": { path: "/for-agents/reference", answers: { publishingGuide: "---\nname: publish\n---\n## First *steps*" } },
  "not-found": { path: "/nothing" },
};

it.each(Object.entries(pages) as [PageName, typeof pages[PageName]][])("loads the page %s without Node.js", async (page, { path, id, answers }) => {
  const { load } = openPage({ instance: { displayName: "Reslope", signInEnabled: true },
    browserAccount: { oidcEnabled: true, user: { id: "member", displayName: "Member", email: null } }, ...answers });
  // Whatever goes wrong in the loader ends as the page "unavailable".
  const { data } = await load(path, page, id);
  expect(data).toMatchObject({ page, locale: "en" });
  if (page === "agent-reference") expect(data.html).toContain('<h2 id="first-steps">First <em>steps</em></h2>');
});

it("hashes like Node.js at every padding length", () => {
  for (const text of [...Array.from({ length: 200 }, (_, length) => "x".repeat(length)), "Имя 🦆 \ud800"]) {
    expect(sha256Hex(text)).toBe(createHash("sha256").update(text).digest("hex"));
  }
});
