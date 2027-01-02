import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { afterEach, beforeEach, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { act, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { AccessibilityInfo, Platform } from "react-native";
import { BRAND_MARK } from "@reslope/client";
import { accountsNow, loadAccounts, openLibrary, signOut, useAccounts } from "../src/accounts.ts";
import { ago } from "../src/ago.ts";
import ArtifactScreen from "../src/app/artifact/[slug].tsx";
import FolderScreen from "../src/app/folder/[id].tsx";
import Start from "../src/app/index.tsx";
import { findFile, loadCover, loadIcon, openArtifact, openLinked, previewAddress, readArtifacts, readDetails, readFolders, readPiles, readVersions, search as searchAll, changeFolder, setPinned } from "../src/artifacts.ts";
import { connections, requests } from "../src/connections.ts";
import { keepCover, keepIcons, keptCover, keptIcon, tidyCovers } from "../src/covers.ts";
import { DrawerHost } from "../src/parts/drawer.tsx";
import { Picture } from "../src/parts/picture.tsx";
import type { Copy } from "../src/copies.ts";
import { DataProvider, type Artifact, type Data, type Library } from "../src/data.ts";
import { collectionPins, filterPins, pinsOf } from "../src/pins.ts";
import { recentsOf, rememberOpened, rememberWord, renewOpened } from "../src/recents.ts";
import { sampleComments } from "../src/samples/comments.ts";
import { sampleData } from "../src/samples/data.ts";
import { CollectionEdit } from "../src/screens/collection-edit.tsx";
import { createFeed } from "../src/screens/feed.ts";
import { FolderPage } from "../src/screens/folder.tsx";
import { setAllowsHttp, setLayout, useAllowsHttp, useLayouts, useLayoutSetting } from "../src/settings.ts";

const team = "https://team.example.test";
const png = "\x89PNG\r\n\x1a\n", jpeg = "\xff\xd8\xff\xe0", webp = "RIFF\x10\0\0\0WEBPVP8 ";
const bytes = (text: string) => Uint8Array.from(text, letter => letter.charCodeAt(0));

/** What the server has for each person, and the pictures by slug. */
let sites: Record<string, { slug: string }[]>, pins: Record<string, object[]>, folders: Record<string, { folders: object[]; assign: Record<string, string> }>, covers: Record<string, [body: string, headers?: Record<string, string>]>;
/** The icons by person, slug and version. */
let icons: Record<string, string>;
let asked: { path: string; method?: string; person?: string; url: URL; headers: Headers }[];
/** Holds back the answers for these paths. `away`: the server does not answer. */
let held: Record<string, Promise<void>>, away: boolean;
/** The status of the answer for the address of an artifact, by slug and the version asked for. */
let refuses: Record<string, number>;
/** What every artifact uses of the server, or nothing from a server that does not say. */
let uses: unknown;
/** What the server says that it can do. */
let features: string[] | undefined;
/** What a search of everything finds, page by page, and the status for a change of a collection. */
let found: object[][], refusal: number;
const site = (slug: string, more = {}) => ({ slug, title: `Title of ${slug}`, kind: "single", relationship: "shared", authorName: "Priya Nair", updatedAt: Date.now() - 4 * 3_600_000, ...more });

const real = phone.fetch;
beforeEach(() => {
  icons = {};
  [sites, pins, folders, covers, asked, held, away, refuses, uses, features] = [{}, {}, {}, {}, [], {}, false, {}, undefined, ["preview-frame"]];
  [found, refusal] = [[], 200];
  phone.fetch = async (address, init) => {
    const url = new URL(address), headers = new Headers(init.headers), path = url.pathname;
    const person = headers.get("authorization")?.slice(7) ?? headers.get("cookie")?.split("=")[1];
    asked.push({ path, method: init.method, person, url, headers });
    await held[`${person} ${path}`];
    await held[url.searchParams.get("q")!];
    if (away) throw new Error("No route");
    const json = (value: object, more = {}) => new Response(JSON.stringify(value), { headers: { "content-type": "application/json", "reslope-account": headers.get("reslope-account") ?? "", ...more } });
    if (path === "/api/v1/auth/app-session") return json({ account: { id: person }, expiresAt: Date.now() + 1e6 }, { "set-cookie": `${url.protocol === "https:" ? "__Host-" : ""}reslope_session=${person}; Path=/` });
    if (path === "/api/v1/instance") return json({ displayName: "Team", version: "0.3.3", features });
    if (path === "/api/v1/auth/me") return json({ user: person ? { id: person } : null });
    if (path === "/api/v1/feed") {
      const mine = folders[person!], folder = mine?.folders.some(each => "id" in each && each.id === url.searchParams.get("folder")) ? url.searchParams.get("folder")! : "all";
      const all = (sites[person!] ?? []).filter(({ slug }) => folder === "all" || mine?.assign[slug] === folder).filter(each => (each as { title?: string }).title!.includes(url.searchParams.get("q") ?? "")), page = Number(url.searchParams.get("page"));
      const pinned = pins[person!] ?? [], scope = url.searchParams.get("scope"), results = scope === "pinned" ? pinned : all;
      if (scope === "pinned") await held["more pins"];
      if (url.searchParams.get("entries") === "search" && features?.includes("library-search")) return json({ viewer: { userId: person, guest: false, displayName: null }, total: 24 * (found.length - 1) + (found.at(-1)?.length ?? 0),
        query: { page, folder, scope }, sites: sites[person!], entries: found[page] ?? [], nextCursor: null });
      if (url.searchParams.get("entries") === "collections" && features?.includes("collection-entries")) {
        const entries = mine!.folders.map(each => ({ kind: "collection", ...each, previews: all.filter(({ slug }) => mine!.assign[slug] === (each as { id: string }).id).slice(0, 3) })), size = Number(url.searchParams.get("pageSize"));
        return json({ viewer: { userId: person, guest: false, displayName: null }, total: entries.length, query: { page, folder, scope }, sites: [], entries: entries.slice(page * size, (page + 1) * size), nextCursor: entries.length > (page + 1) * size ? "next" : null });
      }
      if (url.searchParams.get("entries") === "mixed" && features?.includes("mixed-feed")) {
        const of = (id: string) => all.filter(({ slug }) => mine?.assign[slug] === id);
        const single = all.filter(({ slug }) => !mine?.assign[slug]), filed = [...new Set(all.flatMap(({ slug }) => mine?.assign[slug] ?? []))];
        const last = filed.pop(), pile = (id: string) => ({ kind: "collection", id, name: id, count: of(id).length, updatedAt: 1, previews: of(id).slice(0, 3) });
        // The last collection comes after everything that is in none.
        const entries = [...filed.map(pile), ...single.map(({ slug }) => ({ kind: "artifact", slug })), ...(last ? [pile(last)] : [])];
        return json({ viewer: { userId: person, guest: false, displayName: null }, total: entries.length, query: { page, folder, scope }, sites: [], entries: entries.slice(0, Number(url.searchParams.get("pageSize"))), nextCursor: null });
      }
      return json({ viewer: { userId: person, guest: false, displayName: null }, total: results.length, query: { page, folder, scope },
        sites: results.slice(page * 24, page * 24 + 24), pinnedSites: pinned.slice(0, 12), scopeCounts: { pinned: pinned.length } });
    }
    if (path.startsWith("/api/v1/me/pins/")) {
      const slug = path.split("/").pop()!, mine = pins[person!] ??= [], artifact = sites[person!]?.find(each => each.slug === slug);
      if (!artifact) return new Response("{}", { status: 404, headers: { "content-type": "application/json" } });
      pins[person!] = init.method === "PUT" ? [artifact, ...mine] : mine.filter(each => each !== artifact);
      return json({ pinned: init.method === "PUT" });
    }
    if (path.endsWith("/preview-address")) {
      const slug = path.split("/").at(-2)!, version = url.searchParams.get("v") ?? "newest", status = refuses[`${slug} ${version}`];
      if (status) return new Response("{}", { status, headers: { "content-type": "application/json" } });
      return json({ url: `${url.origin}/api/preview/${slug}~key${asked.length}/`, versionId: version, binding: url.searchParams.get("binding") ?? "b1", expiresAt: Date.now() + 30 * 60_000, uses });
    }
    if (path.startsWith("/api/v1/me/folders/")) {
      if (refusal === 200) folders[person!]!.folders = folders[person!]!.folders.map(each => (each as { id: string }).id === decodeURIComponent(path.split("/").pop()!) ? { ...each, ...JSON.parse(String(init.body)) } : each);
      return new Response("{}", { status: refusal, headers: { "content-type": "application/json", "reslope-account": headers.get("reslope-account") ?? "" } });
    }
    if (path === "/api/v1/me/folders") return json(folders[person!] ?? { folders: [], assign: {} });
    if (path.startsWith("/api/icons/")) {
      const version = url.searchParams.get("v")!, body = icons[`${person} ${path.split("/").pop()} ${version}`];
      return body === undefined ? new Response(null, { status: 404, headers: { "cache-control": "no-store" } }) : new Response(bytes(body), { headers: { "content-type": "image/png", "x-icon-version": version } });
    }
    const [body, more] = covers[path.split("/").pop()!] ?? [];
    return body === undefined ? new Response(null, { status: 404 }) : new Response(bytes(body), { headers: { "content-type": "image/png", ...more } });
  };
});
afterEach(async () => {
  phone.stuck = phone.full = false;
  for (const { id } of await connections.list()) {
    await requests.signOut(id);
    await connections.remove(id);
  }
  phone.fetch = real;
  phone.files.clear();
  setAllowsHttp(false);
  setLayout("large");
  for (const view of ["artifacts", "collections"]) setLayout("large", view);
  await loadAccounts();
});

/** Somebody who is signed in already. */
async function add(person: string, baseUrl = team) {
  const { id } = await connections.add({ baseUrl, allowInsecureHttp: baseUrl.startsWith("http:"), label: "Team", account: { subject: person, email: `${person}@example.test` } }, { accessToken: person, refreshToken: person });
  await loadAccounts();
  openLibrary(id);
  return accountsNow()!.libraries.find(library => library.id === id)!;
}
const never = new AbortController().signal;
const settled = () => new Promise(done => setTimeout(done, 20));
const art = (slug: string, cover = "v1") => ({ slug, title: slug, kind: "single" as const, own: true, pinned: false, updatedAt: 0, official: false, page: "", cover });
const kept = () => [...phone.files.keys()].filter(name => name.startsWith("cache/"));
const addresses = () => asked.filter(({ path }) => path.endsWith("/preview-address")).map(({ person, path, url }) => `${person} ${path.split("/").at(-2)}${url.search}`);
const feeds = () => asked.filter(({ path }) => path === "/api/v1/feed");
const pictures = () => asked.filter(({ path }) => path.startsWith("/api/thumbnails/"));

describe("a page of artifacts", () => {
  it("is the browser's All, page by page", async () => {
    sites.alex = Array.from({ length: 30 }, (_, n) => site(`a${n}`));
    const alex = await add("alex"), first = await readArtifacts(alex, 0, never), second = await readArtifacts(alex, 1, never);
    assert.deepEqual(feeds().map(({ url }) => url.search), ["?page=0&pageSize=24&scope=feed&controls=cards", "?page=1&pageSize=24&scope=feed&controls=cards"]);
    assert.ok(first.ok && second.ok);
    assert.deepEqual([first.items.length, first.more, second.items.length, second.more], [24, true, 6, false]);
  });

  it("opens the official version, with its own picture only", async () => {
    const status = (lifecycle: string, draft = false) => ({ lifecycle: { state: lifecycle }, official: { versionId: "v 3", number: 3 }, recommended: { slug: "a", versionId: "v 3", basis: "official" }, draft });
    sites.alex = [site("a", { status: status("active"), thumbnailVersion: "v4" }), site("b", { thumbnailVersion: "v4" }), site("c", { status: { ...status("retired"), recommended: null } }),
      site("d", { status: { lifecycle: { state: "active" }, official: null, recommended: null }, thumbnailVersion: "../../secret" })];
    const page = await readArtifacts(await add("alex"), 0, never);
    assert.deepEqual(page.ok && page.items.map(({ page, official, cover }) => [page, official, cover]),
      [["/s/a?version=v%203", true, undefined], ["/s/b", false, "v4"], ["/s/c", false, undefined], ["/s/d", false, undefined]]);
  });

  it("leaves out what cannot be an artifact's address", async () => {
    sites.alex = [site("good_-1"), site(".."), site("a/b"), site("a%2fb"), site("")];
    const page = await readArtifacts(await add("alex"), 0, never);
    assert.deepEqual(page.ok && page.items.map(({ slug }) => slug), ["good_-1"]);
  });

  it("has no title or name in it that hides or turns the text around it", async () => {
    const bad = "Q3\u202e\r\n\u2028plan", long = "x".repeat(200);
    sites.alex = [site("a", { title: bad, authorName: bad }), site("b", { title: "\u200b\u3164", authorName: "\u2800" }), site("c", { title: long, authorName: long })];
    const page = await readArtifacts(await add("alex"), 0, never);
    assert.deepEqual(page.ok && page.items.map(({ title, author }) => [title, author]), [["Q3 plan", "Q3 plan"], ["b", undefined], [long, "x".repeat(60)]]);
  });

  it("says whether there was no answer or another one", async () => {
    const alex = await add("alex");
    await settled();
    phone.fetch = async () => new Response("{}", { status: 500, headers: { "content-type": "application/json" } });
    assert.deepEqual(await readArtifacts(alex, 0, never), { ok: false, reason: "refused" });
    away = true;
    phone.fetch = async () => { throw new Error("No route"); };
    assert.deepEqual(await readArtifacts(alex, 0, never), { ok: false, reason: "offline" });
  });
});

describe("the address of a preview", () => {
  it("is asked for as the account, and renewed for the same page", async () => {
    const alex = await add("alex");
    await add("sam");
    const first = await previewAddress(alex, "a", never, {});
    assert.ok(first.ok);
    const { versionId, binding, url } = first.address;
    assert.match(url, /^https:\/\/team\.example\.test\/api\/preview\/a~key\d+\/$/);
    const next = await previewAddress(alex, "a", never, { version: versionId, binding });
    assert.ok(next.ok && next.address.url !== url);
    assert.deepEqual(addresses(), ["alex a", "alex a?v=newest&binding=b1"]);
  });

  it("tells an artifact that is not there from a server that does not answer or fails", async () => {
    const alex = await add("alex"), why = async (slug: string) => { const answer = await previewAddress(alex, slug, never, {}); return answer.ok ? "" : answer.reason; };
    refuses = { "gone newest": 404, "down newest": 410, "busy newest": 503, "wrong newest": 400 };
    assert.deepEqual(await Promise.all(["gone", "down", "busy", "wrong"].map(why)), ["missing", "missing", "problem", "problem"]);
    away = true;
    assert.equal(await why("a"), "unreachable");
  });

  it("says whether the version has a file, and looks nowhere else", async () => {
    const alex = await add("alex"), address = { url: `${team}/api/preview/a~key/`, versionId: "v1", binding: "b1", expiresAt: 0 }, seen: string[] = [];
    let status = 200;
    phone.fetch = async (to, init = {}) => { seen.push(`${init.method} ${String(to)} ${new Headers(init.headers as HeadersInit).get("authorization")}`); return new Response(null, { status }); };
    const find = (path: string) => findFile(alex, address, path, never);
    assert.deepEqual([await find("more/b c?.html"), seen.splice(0)], [true, [`HEAD ${team}/api/preview/a~key/more/b%20c%3F.html null`]]);
    for (const path of ["../b~key/index.html", "more/../../b", "/etc", "a//b", "https://evil.test/", "..\\b", "", "."]) assert.equal(await find(path), false);
    assert.deepEqual(seen, []);
    for (const [next, answer] of [[404, false], [410, false], [307, undefined], [500, undefined]] as const) { status = next; assert.equal(await find("a.html"), answer); }
    phone.fetch = async () => { throw new Error("No route"); };
    assert.equal(await find("a.html"), undefined);
  });

  it("is nowhere but in memory", async () => {
    const alex = await add("alex"), [before, went] = [new Map(phone.files), phone.went.length];
    await previewAddress(alex, "a", never, {});
    assert.deepEqual([phone.files, phone.went.length], [before, went]);
  });
});

describe("what the server says beside the page of an artifact", () => {
  /** Signing in goes on as before. */
  const says = (value: unknown, status = 200) => {
    const before = phone.fetch;
    phone.fetch = async (address, init) => {
      const url = new URL(address);
      if (!url.pathname.startsWith("/api/v1/artifacts/")) return before(address, init);
      asked.push({ path: url.pathname, url, headers: new Headers(init.headers), person: new Headers(init.headers).get("cookie")?.split("=")[1] });
      return new Response(typeof value === "string" ? value : JSON.stringify(value), { status, headers: { "content-type": "application/json", "reslope-account": new Headers(init.headers).get("reslope-account") ?? "" } });
    };
  };
  const version = { id: "v2", number: 2, current: true, official: false, createdAt: 5, actor: { name: "Mei Tanaka", own: false, avatar: "https://elsewhere.example.test/a.png" } };

  it("is its versions, asked for as the account, with names that hide nothing", async () => {
    const alex = await add("alex");
    says({ versions: [version, { id: "v1", createdAt: 4, official: true, number: "1", current: "yes", actor: { name: "Mei\u202e\nTan", own: true } }], currentVersionId: "v2" });
    assert.deepEqual(await readVersions(alex, "a b", never), { ok: true, versions: [
      { id: "v2", number: 2, current: true, official: false, createdAt: 5, own: false, author: "Mei Tanaka" }, { id: "v1", current: false, official: true, createdAt: 4, own: true, author: "Mei Tan" },
    ] });
    const { url, person } = asked.at(-1)!;
    assert.deepEqual([url.href, person], [`${team}/api/v1/artifacts/a%20b/versions?activity`, "alex"]);
  });

  it("is nothing that the app could stumble over", async () => {
    const alex = await add("alex");
    says({ versions: [null, 7, {}, { ...version, id: "../../me" }, { ...version, id: 5 }, { ...version, createdAt: "today" }, { ...version, actor: 3 }] });
    assert.deepEqual(await readVersions(alex, "a", never), { ok: true, versions: [{ id: "v2", number: 2, current: true, official: false, createdAt: 5, own: false, author: undefined }] });
    for (const wrong of ["no json", "null", {}, { versions: {} }]) {
      says(wrong);
      assert.deepEqual(await readVersions(alex, "a", never), { ok: false, reason: "problem" });
    }
    says({ error: "site not found" }, 404);
    assert.deepEqual(await readVersions(alex, "a", never), { ok: false, reason: "missing" });
    says({ versions: [version] }, 500);
    assert.deepEqual(await readVersions(alex, "a", never), { ok: false, reason: "problem" });
    phone.fetch = async () => { throw new Error("No route"); };
    assert.deepEqual([await readVersions(alex, "a", never), await readDetails(alex, "a", never)], [{ ok: false, reason: "unreachable" }, undefined]);
  });

  it("is who can open it and its card, and nothing if it says something else", async () => {
    const alex = await add("alex"), details = { audience: "tenant", visibility: "private", pinned: false, tags: [], tagGroups: [], participants: [] };
    const metadata = { slug: "a", title: "A", description: null, kind: "single", version: { id: "v2" }, details };
    says(metadata);
    assert.deepEqual(await readDetails(alex, "a", never), { audience: "tenant", card: undefined });
    for (const wrong of [{ ...metadata, details: { ...details, audience: "everybody" } }, { ...metadata, details: undefined }]) {
      says(wrong);
      assert.deepEqual(await readDetails(alex, "a", never), { audience: undefined, card: undefined });
    }
    says({});
    assert.equal(await readDetails(alex, "a", never), undefined);
    says({ ...metadata, details: { ...details, pinned: true }, visit: { entry: "index.html", versionCount: 2, createdAt: 3, updatedAt: 5, authorName: "Mei Tanaka" } });
    assert.deepEqual((await readDetails(alex, "a", never))?.card,
      { slug: "a", title: "A", kind: "single", updatedAt: 5, own: false, pinned: true, author: "Mei Tanaka", official: false, page: "/s/a", cover: undefined });
  });

  it("of one version comes only if the person can read that one, and the question counts as no visit", async () => {
    const alex = await add("alex"), details = { audience: "tenant", visibility: "private", pinned: false, tags: [], tagGroups: [], participants: [] };
    const metadata = { slug: "a", title: "A", description: null, kind: "single", version: { id: "v2" }, details, visit: { entry: "index.html", versionCount: 2, createdAt: 3, updatedAt: 5, authorName: "Mei Tanaka" } };
    const ask = async (version: string) => (await readDetails(alex, "a", never, version))?.card?.title;
    says(metadata);
    // An older server may not know the question and answer with the newest.
    assert.deepEqual([await ask("v2"), await ask("v1")], ["A", undefined]);
    // Only the browser's own `view=reader` is counted.
    assert.deepEqual(asked.filter(({ path }) => path === "/api/v1/artifacts/a").map(({ url }) => url.search), ["v2", "v1"].map(version => `?view=metadata&controls=reader&version=${version}`));
    for (const [status, code] of [[403, "main_passcode_required"], [403, "reader_forbidden"], [404, "reader_version_missing"], [410, "taken_down"]] as const) {
      says({ error: "No", code }, status);
      assert.equal(await ask("v2"), undefined, code);
    }
    // Only these words of the server's own mean a passcode.
    for (const [status, code, passcode] of [[403, "main_passcode_required", true], [403, "reader_forbidden", undefined], [404, "main_passcode_required", undefined], [410, "taken_down", undefined], [500, "main_passcode_required", undefined]] as const) {
      says({ error: "No", code }, status);
      assert.deepEqual(await readDetails(alex, "a", never), passcode && { passcode }, `${status} ${code}`);
    }
    phone.fetch = async () => { throw new Error("No route"); };
    assert.equal(await ask("v2"), undefined);
    assert.deepEqual(recentsOf(alex).opened, []);
  });
});

describe("folders", () => {
  const mine = { folders: [{ id: "f/1", name: "Harbour", createdAt: 1 }, { id: "f2", name: " ", createdAt: 2 }], assign: { a: "f/1", b: "f/1", c: "gone" } };

  it("come in one answer with how many artifacts each one holds", async () => {
    folders.alex = mine;
    const answer = await readFolders(await add("alex"), never);
    assert.deepEqual(answer, { ok: true, more: false, pinned: [], items: [{ id: "f/1", name: "Harbour", tags: undefined, count: 2 }, { id: "f2", name: "Untitled collection", tags: undefined, count: 0 }] });
    assert.deepEqual(asked.filter(({ path }) => path.includes("folder")).map(({ path, person }) => [path, person]), [["/api/v1/me/folders", "alex"]]);
  });

  it("have tags only on a server that keeps them, also while there are none", async () => {
    folders.alex = { folders: [{ id: "f1", name: "Harbour", tags: ["legal"] }, { id: "f2", name: "Empty", tags: [] }], assign: {} };
    const answer = await readFolders(await add("alex"), never);
    assert.deepEqual(answer.ok && answer.items.map(({ tags }) => tags), [["legal"], []]);
  });

  it("have no name that hides or turns the text around it", async () => {
    folders.alex = { folders: ["Har\u202e\nbour", "\u200b\u3164"].map((name, n) => ({ id: `f${n}`, name })), assign: {} };
    const answer = await readFolders(await add("alex"), never);
    assert.deepEqual(answer.ok && answer.items.map(({ name }) => name), ["Har bour", "Untitled collection"]);
  });

  it("are not taken for none if the server says something else", async () => {
    const alex = await add("alex");
    folders.alex = { error: "Busy" } as never;
    assert.deepEqual(await readFolders(alex, never), { ok: false, reason: "refused" });
    away = true;
    assert.deepEqual(await readFolders(alex, never), { ok: false, reason: "offline" });
  });

  it("hold their pinned artifacts too, and nothing once they are gone", async () => {
    folders.alex = mine;
    sites.alex = [site("a"), site("b"), site("c")];
    pins.alex = [site("a"), site("c")];
    const alex = await add("alex"), [there, gone] = [await readArtifacts(alex, 0, never, { folder: "f/1" }), await readArtifacts(alex, 0, never, { folder: "f3" })];
    assert.deepEqual(feeds().map(({ url }) => url.search), ["?page=0&pageSize=24&scope=feed&folder=f%2F1&controls=cards", "?page=0&pageSize=24&scope=feed&folder=f3&controls=cards"]);
    assert.ok(there.ok && gone.ok);
    assert.deepEqual([there.pinned.length, there.items.map(({ slug }) => slug), gone.items, gone.more], [0, ["a", "b"], [], false]);
  });
});

describe("a cover", () => {
  it("is a picture by its first bytes, whatever the server calls it", async () => {
    const alex = await add("alex");
    covers = { png: [png], jpeg: [jpeg, { "content-type": "text/html" }], webp: [webp], page: ["<svg onload=alert(1)>"], empty: [""], big: [png + "x".repeat(4 * 1024 * 1024)] };
    for (const slug of ["png", "jpeg", "webp"]) assert.equal(await loadCover(alex, art(slug), never), `file:///cache/covers/${alex.id}/${slug}.v1`);
    for (const slug of ["page", "empty", "big", "missing"]) assert.equal(await loadCover(alex, art(slug), never), undefined);
    assert.equal(kept().length, 3);
  });

  it("stays on the phone under its own version", async () => {
    const alex = await add("alex");
    covers = { a: [png] };
    assert.equal(keptCover(alex, art("a")), undefined);
    await loadCover(alex, art("a"), never);
    assert.equal(keptCover(alex, art("a")), `file:///cache/covers/${alex.id}/a.v1`);
    assert.equal(keptCover(alex, art("a", "v2")), undefined);
    assert.equal(pictures()[0].url.search, "?v=v1");
  });

  it("never lies on the phone if it shows shared data, or if there is no space", async () => {
    const alex = await add("alex");
    covers = { a: [png, { "cache-control": "private, no-store" }], b: [png] };
    assert.match((await loadCover(alex, art("a"), never))!, /^data:image\/png;base64,iVBORw0KGgo/);
    assert.deepEqual(kept(), []);
    phone.full = true;
    assert.match((await loadCover(alex, art("b"), never))!, /^data:image\/png/);
    assert.equal(keptCover(alex, art("b")), undefined);
  });

  it("belongs to the account that asked, and goes with it", async () => {
    const alex = await add("alex"), sam = await add("sam");
    covers = { a: [png] };
    for (const library of [alex, sam]) await loadCover(library, art("a"), never);
    assert.deepEqual(pictures().map(({ person }) => person), ["alex", "sam"]);
    const late = Promise.withResolvers<void>();
    held = { "alex /api/thumbnails/a": late.promise };
    const running = loadCover(alex, art("a", "v2"), never);
    await signOut(alex.id);
    late.resolve();
    await assert.rejects(running);
    assert.deepEqual(kept(), [`cache/covers/${sam.id}/a.v1`]);
  });

  it("is not written any more once the account is gone, even if the picture was there already", async () => {
    const alex = await add("alex");
    covers = { a: [png] };
    const body = Promise.withResolvers<void>(), { fetch } = phone;
    phone.fetch = async (address, init) => {
      const response = await fetch(address, init);
      return address.includes("thumbnails") ? new Response(new ReadableStream({ async start(stream) { await body.promise; stream.enqueue(bytes(png)); stream.close(); } }), { headers: response.headers }) : response;
    };
    const running = loadCover(alex, art("a"), never);
    await settled();
    await signOut(alex.id);
    body.resolve();
    await running;
    assert.deepEqual(kept(), []);
  });

  it("is no cover if the server has a newer one, which a later list names", async () => {
    const alex = await add("alex");
    covers = { a: [png, { "x-thumbnail-version": "v2" }] };
    assert.equal(await loadCover(alex, art("a", "v1"), never), undefined);
    assert.deepEqual(kept(), []);
    assert.equal(await loadCover(alex, art("a", "v2"), never), `file:///cache/covers/${alex.id}/a.v2`);
  });

  it("is kept again if the account could not leave the phone", async t => {
    const alex = await add("alex");
    t.mock.method(connections, "remove", async () => { throw new Error("The list is locked"); }, { times: 1 });
    assert.equal(await signOut(alex.id), false);
    assert.ok(keepCover(alex, art("a"), bytes(png)));
    phone.stuck = true;
    assert.equal(await signOut(alex.id), false);
    phone.stuck = false;
    assert.ok(keepCover(alex, art("a"), bytes(png)));
  });

  it("keeps the account in the list if the phone cannot delete it", async () => {
    const alex = await add("alex");
    covers = { a: [png] };
    await loadCover(alex, art("a"), never);
    phone.stuck = true;
    assert.equal(await signOut(alex.id), false);
    assert.equal(accountsNow()!.libraries.length, 1);
    phone.stuck = false;
    assert.equal(await signOut(alex.id), true);
    assert.deepEqual(kept(), []);
  });

  it("makes room when there are too many old ones", async () => {
    const alex = await add("alex");
    covers = { a: [png], b: [png] };
    for (const slug of "ab") await loadCover(alex, art(slug), never);
    tidyCovers(alex, 2);
    assert.equal(kept().length, 2);
    tidyCovers(alex, 1);
    assert.equal(kept().length, 0);
  });

  it("is shown by one part of the app, which gets no address of a server", async () => {
    const folder = fileURLToPath(new URL("../src/", import.meta.url)), places = [];
    for (const name of await readdir(folder, { recursive: true })) {
      if (/\.tsx?$/.test(name) && /\bImage(Background)?\b[^;]*from "react-native"|expo-image|Image\.(prefetch|getSize)/.test(await readFile(folder + name, "utf8"))) places.push(name);
    }
    assert.deepEqual(places, ["parts/picture.tsx"]);
    const shown = ["https://elsewhere.example.test/a.png", "//elsewhere.example.test/data:", "file:///cache/a", "data:image/png;base64,"].filter(address => Picture({ address }));
    assert.deepEqual(shown, ["file:///cache/a", "data:image/png;base64,"]);
  });
});

describe("an artifact's own icon", () => {
  const own = (slug: string, icon?: string) => ({ ...art(slug), icon }), names = () => kept().map(name => name.split("/").at(-1));

  it("is named by the list, and only by a version that can be a file's name", async () => {
    sites.alex = [site("a", { iconVersion: "v1.i2" }), site("b"), site("c", { iconVersion: "../../secret" }), site("d", { iconVersion: "" })];
    const page = await readArtifacts(await add("alex"), 0, never);
    assert.deepEqual(page.ok && page.items.map(({ icon }) => icon), ["v1.i2", undefined, undefined, undefined]);
  });

  it("belongs to one account, artifact and version, beside the cover", async () => {
    const alex = await add("alex"), sam = await add("sam"), studio = await add("alex", "https://studio.example.test");
    icons = { "alex a v1": png + "alex", "sam a v1": png + "sam", "alex a v2": png + "newer" };
    covers = { a: [png] };
    await loadCover(alex, art("a"), never);
    const [first, other, newer] = [await loadIcon(alex, own("a", "v1"), never), await loadIcon(sam, own("a", "v1"), never), await loadIcon(alex, own("a", "v2"), never)];
    assert.deepEqual([first, other, newer], [`file:///cache/covers/${alex.id}/~a.v1`, `file:///cache/covers/${sam.id}/~a.v1`, `file:///cache/covers/${alex.id}/~a.v2`]);
    assert.deepEqual([keptIcon(studio, own("a", "v1")), keptIcon(alex, own("a", "v3")), keptIcon(alex, own("a"))], [undefined, undefined, undefined]);
    assert.deepEqual(asked.filter(({ path }) => path.startsWith("/api/icons/")).map(({ person, url }) => [person, url.origin, url.pathname + url.search]),
      [["alex", team, "/api/icons/a?v=v1"], ["sam", team, "/api/icons/a?v=v1"], ["alex", team, "/api/icons/a?v=v2"]]);
    await signOut(alex.id);
    assert.deepEqual(kept(), [`cache/covers/${sam.id}/~a.v1`]);
  });

  it("is a small PNG of the version asked for and nothing else", async () => {
    const alex = await add("alex"), { fetch } = phone;
    icons = { "alex svg v1": "<svg onload=alert(1)>", "alex jpeg v1": jpeg, "alex big v1": png + "x".repeat(64 * 1024), "alex other v1": png };
    phone.fetch = async (address, init) => {
      const response = await fetch(address, init);
      if (address.includes("/icons/other")) response.headers.set("x-icon-version", "v2");
      return response;
    };
    for (const slug of ["svg", "jpeg", "big", "other", "missing"]) assert.equal(await loadIcon(alex, own(slug, "v1"), never), undefined, slug);
    assert.deepEqual(kept(), []);
  });

  it("is not asked for without a version, and once only if the server has none", async () => {
    const alex = await add("alex");
    const count = () => asked.filter(({ path }) => path.startsWith("/api/icons/")).length;
    for (const icon of [undefined, "v1", "v1"]) assert.equal(await loadIcon(alex, own("none", icon), never), undefined);
    assert.equal(count(), 1);
    away = true;
    icons = { "alex later v1": png };
    await assert.rejects(loadIcon(alex, own("later", "v1"), never));
    away = false;
    assert.ok(await loadIcon(alex, own("later", "v1"), never));
  });

  it("goes when its artifact leaves the pins or has another version, and covers stay", async () => {
    const alex = await add("alex"), sam = await add("sam");
    icons = { "alex a v1": png, "alex b v1": png, "alex c v1": png, "sam a v1": png };
    covers = { a: [png] };
    await loadCover(alex, art("a"), never);
    for (const slug of "abc") await loadIcon(alex, own(slug, "v1"), never);
    await loadIcon(sam, own("a", "v1"), never);
    keepIcons(alex, [own("a", "v1"), own("b", "v2")]);
    assert.deepEqual(names().sort(), ["a.v1", "~a.v1", "~a.v1"]);
  });
});

describe("what both systems keep of an answer", () => {
  it("is nothing, because their cache belongs to all accounts together", async () => {
    await readArtifacts(await add("alex"), 0, never);
    assert.deepEqual([...new Set(asked.map(({ headers }) => headers.get("cache-control")))], ["no-cache, no-store"]);
  });
});

it("says how long ago something was, for the eye and the ear", () => {
  const now = Date.UTC(2026, 11, 25, 12), [minute, hour, day] = [60_000, 3_600_000, 86_400_000];
  for (const [age, short, words] of [[-hour, "Just now", "Just now"], [59_000, "Just now", "Just now"], [minute, "1m", "1 minute ago"], [4 * hour, "4h", "4 hours ago"], [day, "1d", "1 day ago"], [29 * day, "29d", "29 days ago"], [40 * day, "11/15/2026", "11/15/2026"]] as const) {
    assert.deepEqual(ago(now - age, now), { short, words });
  }
});

describe("the page of a library", () => {
  let root: Root;
  const went: string[] = [];
  const shared: string[][] = [];
  let page = <Start />, world: Partial<Data> = {};
  function App() {
    const accounts = useAccounts(), allowsHttp = useAllowsHttp(), layout = useLayoutSetting(), layouts = useLayouts();
    return accounts && <DataProvider value={{ ...sampleData, commentServer: () => sampleComments("none"), readArtifacts, search: searchAll, readFolders, changeFolder, readPiles, collectionPins, filterPins, openArtifact, previewAddress, keptCover, loadCover, keptIcon, loadIcon, keepIcons, accounts, openLibrary, allowsHttp, setAllowsHttp, layout, layouts, setLayout, setPinned, recents: recentsOf, rememberOpened, rememberWord, readVersions: async () => ({ ok: false, reason: "problem" }), share: (...link) => { shared.push(link); }, openInBrowser: (base, page) => { went.push(base + page); }, ...world }}><DrawerHost>{page}</DrawerHost></DataProvider>;
  }
  const draw = () => act(async () => { root.render(<App />); await settled(); });
  const wait = () => act(settled);
  const text = readable;
  const button = (name: string) => [...document.querySelectorAll<HTMLElement>("button, [role=button]")].find(each => (each.getAttribute("aria-label") ?? each.textContent!).includes(name))!;
  const press = (name: string) => act(async () => { button(name).click(); await settled(); });
  const images = () => [...document.querySelectorAll("img")].map(({ src }) => src);
  const pull = () => act(async () => { lists.list.refreshControl!.props.onRefresh!(); await settled(); });

  const drawer = () => act(async () => { window.dispatchEvent(new window.CustomEvent("drawer", { detail: true })); await settled(); });
  const chooseDestination = async (name: string) => {
    await drawer();
    const target = [...document.querySelectorAll<HTMLElement>("nav [role=button]")].find(each => each.getAttribute("aria-label") === name)!;
    await act(async () => { target.click(); await settled(); });
  };

  beforeEach(() => {
    page = <Start />;
    world = {};
    went.length = shared.length = 0;
    root = createRoot(document.body.appendChild(document.createElement("main")));
  });
  afterEach(async () => {
    await act(async () => root.unmount());
    document.body.replaceChildren();
  });

  it("shows each artifact as one button that says everything, and opens it in the app", async () => {
    sites.alex = [site("a", { status: { lifecycle: { state: "active" }, official: { versionId: "v3", number: 3 }, recommended: { slug: "a", versionId: "v3", basis: "official" } } }), site("b", { relationship: "owned" }), site("c", { authorName: null, kind: "folder" })];
    pins.alex = [site("c")];
    await add("alex");
    await draw();
    assert.deepEqual([...document.querySelectorAll("article [role=button]")].map(each => each.getAttribute("aria-label")),
      ["Title of c", "Title of a, Priya Nair, 4 hours ago, Has an official version", "Title of b, You, 4 hours ago"]);
    assert.equal([...document.querySelectorAll("[role=heading]")].at(-1)!.textContent, "Pinned");
    await press("Title of a");
    assert.equal(phone.went.at(-1), 'navigate {"pathname":"/artifact/[slug]","params":{"slug":"a","title":"Title of a","kind":"single","version":"v3"}}');
    await press("Title of c");
    assert.equal(phone.went.at(-1), 'navigate {"pathname":"/artifact/[slug]","params":{"slug":"c","title":"Title of c","kind":"single"}}');
    assert.deepEqual(went, []);
  });

  it("opens the sidebar from the server symbol alone in the iPhone toolbar", async () => {
    const was = Platform.OS;
    Platform.OS = "ios";
    try {
      await add("alex");
      await draw();
      const control = document.querySelector('button[aria-label^="Open sidebar"]')!;
      assert.equal(control.querySelectorAll("svg path").length, BRAND_MARK.length);
      assert.equal(control.textContent, "");
      await press("Open sidebar");
      assert.match(document.querySelector("nav")!.textContent!, /All artifacts/);
    } finally { Platform.OS = was; }
  });

  it("narrows the list from its menu, and keeps a pinned filter in the sidebar of that account", async () => {
    sites.alex = [site("a"), site("b")];
    const alex = await add("alex");
    await draw();
    const last = () => feeds().at(-1)!.url.searchParams;
    await press("Shared with you");
    assert.equal(last().get("scope"), "collab");
    await press("Pin to sidebar");
    assert.deepEqual(filterPins.of(alex), [{ part: "collab", tags: [] }]);
    await press("Clear filters");
    assert.equal(document.querySelector('[aria-label="Clear filters"]'), null);
    await chooseDestination("Shared with you");
    assert.equal(last().get("scope"), "collab");
    await press("Unpin from sidebar");
    await drawer();
    assert.equal(document.querySelector('nav [aria-label="Shared with you"]'), null);
    assert.ok(document.querySelector('[aria-label="Clear filters"]'));
  });

  it("opens the current library’s pins directly and shows which destination is selected without tabs", async () => {
    sites.alex = [site("a"), site("b")];
    pins.alex = [site("a", { pinned: true })];
    await add("alex");
    await draw();
    const inside = (name: string) => [...document.querySelectorAll<HTMLElement>("nav [role=button]")].find(each => (each.getAttribute("aria-label") ?? each.textContent!) === name);
    const choose = async (name: string) => act(async () => { inside(name)!.click(); await settled(); });
    assert.equal(document.querySelector("[role=tab]"), null);
    assert.equal(inside("Title of a"), undefined);
    await press("Title of a");
    assert.match(phone.went.at(-1)!, /artifact.*"slug":"a".*"pin":/);
    await press("Open sidebar");
    assert.equal(inside("All artifacts")!.getAttribute("aria-selected"), "true");
    await choose("Collections");
    assert.equal(document.querySelector("nav"), null);
    await press("Open sidebar");
    assert.equal(inside("Collections")!.getAttribute("aria-selected"), "true");
    await choose("Title of a");
    assert.equal(document.querySelector("nav"), null);
    assert.match(phone.went.at(-1)!, /artifact.*"slug":"a".*"pin":/);
    assert.equal(recentsOf(accountsNow()!.current!).opened[0]?.slug, "a");
    await press("Open sidebar");
    await act(async () => { window.dispatchEvent(new window.Event("leave")); });
    assert.equal(document.querySelector("nav"), null);
  });

  describe("the pins in the sidebar", () => {
    const row = (name: string) => [...document.querySelectorAll<HTMLElement>("nav [role=button]")].find(each => each.getAttribute("aria-label") === name)!;
    const picture = (name: string) => row(name).querySelector("img")?.getAttribute("src") ?? undefined;
    /** What stands before the title. */
    const mark = (name: string) => row(name).textContent!.slice(0, -name.length);
    const asks = () => asked.filter(({ path }) => path.startsWith("/api/icons/")).map(({ person, path, url }) => `${person} ${path.split("/").pop()} ${url.searchParams.get("v")}`);
    const pin = (slug: string, more = {}) => site(slug, { pinned: true, ...more });
    const reopen = async () => { await act(async () => { window.dispatchEvent(new window.Event("leave")); }); await press("Open sidebar"); };

    it("have their own icons, or the first letter of the title", async () => {
      pins.alex = [pin("board", { title: "Project board", iconVersion: "v1" }), pin("old", { title: "été 2026" }), pin("broken", { title: "7 ideas", iconVersion: "v1" }), pin("signs", { title: "→ Next" })];
      icons = { "alex board v1": png };
      const alex = await add("alex");
      await draw();
      assert.deepEqual(asks(), []);
      await press("Open sidebar");
      assert.equal(picture("Project board"), `file:///cache/covers/${alex.id}/~board.v1`);
      assert.deepEqual(["Project board", "été 2026", "7 ideas"].map(mark), ["", "É", "7"]);
      assert.equal(picture("→ Next"), undefined);
      assert.doesNotMatch(mark("→ Next"), /→/);
      await reopen();
      assert.deepEqual(asks(), ["alex board v1", "alex broken v1"]);
    });

    it("never show the icon of another account or of an earlier version", async () => {
      [pins.alex, pins.sam] = [[pin("a", { iconVersion: "v1" })], [pin("a", { iconVersion: "v1" })]];
      icons = { "alex a v1": png, "alex a v2": png };
      const sam = await add("sam"), alex = await add("alex");
      await draw();
      await press("Open sidebar");
      assert.equal(picture("Title of a"), `file:///cache/covers/${alex.id}/~a.v1`);
      const late = Promise.withResolvers<void>();
      held["sam /api/icons/a"] = late.promise;
      await act(async () => { openLibrary(sam.id); await settled(); });
      assert.deepEqual([picture("Title of a"), mark("Title of a")], [undefined, "T"]);
      await act(async () => { openLibrary(alex.id); late.resolve(); await settled(); });
      assert.equal(picture("Title of a"), `file:///cache/covers/${alex.id}/~a.v1`);
      pins.alex = [pin("a", { iconVersion: "v2" })];
      held["alex /api/icons/a"] = new Promise(() => {});
      await pull();
      assert.deepEqual([picture("Title of a"), kept()], [undefined, []]);
    });

    it("keep their icons while the server cannot be reached", async () => {
      icons = { "alex a v1": png, "alex b v1": png };
      const alex = await add("alex");
      for (const slug of ["a", "b"]) await loadIcon(alex, { ...art(slug), icon: "v1" }, never);
      const copy = (slug: string, version: string): Copy => ({ account: alex.id, name: slug, slug, title: "Title of " + slug, kind: "folder", version, uses: [], person: "alex", size: 10, keptAt: 0, pin: { updatedAt: 1 } });
      world = { copies: { ...sampleData.copies, pins: async () => [copy("a", "v1"), copy("b", "v2")] } };
      [away, asked.length] = [true, 0];
      await draw();
      await press("Open sidebar");
      assert.equal(picture("Title of a"), `file:///cache/covers/${alex.id}/~a.v1`);
      assert.deepEqual([picture("Title of b"), mark("Title of b"), asks()], [undefined, "T", []]);
    });

    it("leave no icon behind when the person may not open the artifact any more", async () => {
      pins.alex = [pin("a", { iconVersion: "v1" })];
      icons = { "alex a v1": png };
      await add("alex");
      await draw();
      await press("Open sidebar");
      assert.equal(kept().length, 1);
      pins.alex = [];
      await pull();
      assert.deepEqual([row("Title of a"), kept()], [undefined, []]);
    });

    it("show the letter if the phone cannot draw the picture", async () => {
      pins.alex = [pin("a", { iconVersion: "v1" })];
      icons = { "alex a v1": png };
      await add("alex");
      await draw();
      await press("Open sidebar");
      await act(async () => { row("Title of a").querySelector("img")!.dispatchEvent(new window.Event("error")); await settled(); });
      assert.deepEqual([picture("Title of a"), mark("Title of a")], [undefined, "T"]);
    });
  });

  it("opens the shelf immediately and prepares every pin, including those past the first twelve", async () => {
    pins.alex = Array.from({ length: 27 }, (_, n) => site("p" + n, { pinned: true }));
    const more = Promise.withResolvers<void>(), prepared: string[][] = [];
    held["more pins"] = more.promise;
    world = { copies: { ...sampleData.copies, async prepare(_, pins) { prepared.push(pins.map(each => each.slug)); } } };
    await add("alex");
    await draw();
    await press("Open sidebar");
    const names = () => [...document.querySelectorAll("nav [role=button]")].map(each => each.getAttribute("aria-label")).filter(name => name?.startsWith("Title of p"));
    assert.equal(names().length, 12);
    assert.deepEqual(prepared, []);
    await act(async () => { more.resolve(); await settled(); });
    assert.deepEqual(names(), Array.from({ length: 27 }, (_, n) => "Title of p" + n));
    assert.deepEqual(prepared.at(-1), Array.from({ length: 27 }, (_, n) => "p" + n));
    assert.deepEqual(feeds().map(({ url }) => url.searchParams.get("scope")), ["feed", "pinned", "pinned"]);
  });

  it("keeps preparing the same pins through pagination and tries them again on refresh", async () => {
    pins.alex = [site("p", { pinned: true })];
    sites.alex = Array.from({ length: 30 }, (_, n) => site("a" + n));
    let runs = 0;
    world = { copies: { ...sampleData.copies, async prepare() { runs++; } } };
    await add("alex");
    await draw();
    assert.equal(runs, 1);
    await act(async () => { lists.list.onEndReached!({ distanceFromEnd: 0 }); await settled(); });
    assert.match(text(), /Title of a29/);
    assert.equal(runs, 1);
    await pull();
    assert.equal(runs, 2);
  });

  it("opens a document like every other artifact", async () => {
    sites.alex = [site("a", { kind: "document" })];
    await add("alex");
    await draw();
    await press("Title of a");
    assert.equal(phone.went.at(-1), 'navigate {"pathname":"/artifact/[slug]","params":{"slug":"a","title":"Title of a","kind":"document"}}');
    assert.deepEqual(went, []);
  });

  describe("the page of an artifact", () => {
    const visit = async (query: string) => {
      window.history.replaceState(null, "", `/?${query}`);
      page = <ArtifactScreen />;
      await draw();
    };
    const frame = () => document.querySelector("iframe") && (webView.told.source as { uri: string }).uri;
    /** The page is there, with these colors at its edges. */
    const comes = async (top = "", bottom = top) => {
      await act(async () => {
        webView.told.onLoadStart!({} as never);
        webView.told.onLoadProgress!({ nativeEvent: { progress: 1 } } as never);
        (webView.told as { onPageEdges: (event: object) => void }).onPageEdges({ nativeEvent: { top, bottom } });
      });
      // It opens below a bar.
      if (document.querySelector('[aria-label="Full screen"]')) await press("Full screen");
    };
    const fails = (statusCode: number) => act(async () => { webView.told.onHttpError!({ nativeEvent: { statusCode } } as never); await settled(); });
    afterEach(() => window.history.replaceState(null, "", "/"));

    it("shows on the full screen the artifact and nothing of the app but one button without words", async () => {
      await add("alex");
      await visit("slug=a&title=Title+of+a&version=v3");
      await comes();
      assert.match(frame()!, /\/api\/preview\/a~key/);
      const buttons = [...document.querySelectorAll("button, [role=button]")].filter(each => !each.closest("[aria-hidden=true]")).map(each => [each.getAttribute("aria-label"), each.textContent]);
      assert.deepEqual([text(), buttons, addresses()], ["Title of a", [["Show controls", ""]], ["alex a?v=v3"]]);
    });

    it("opens over the page with a link to it, with that page's account", async () => {
      const alex = await add("alex");
      await add("sam");
      phone.went.length = 0;
      openLinked(alex, { ...art("b"), title: "Lunch" }, "v2");
      assert.deepEqual(phone.went, [`push ${JSON.stringify({ pathname: "/artifact/[slug]", params: { slug: "b", title: "Lunch", kind: "single", library: alex.id, version: "v2" } })}`]);
      await visit(`slug=b&title=Lunch&kind=single&library=${alex.id}&version=v2`);
      assert.deepEqual(addresses(), ["alex b?v=v2"]);
    });

    it("opens the newest version if the one on the card is not there any more", async () => {
      await add("alex");
      refuses = { "a v3": 404 };
      await visit("slug=a&title=A&version=v3");
      assert.ok(frame());
      assert.deepEqual(addresses(), ["alex a?v=v3", "alex a"]);
    });

    it("checks for removal of a refused pin even without a manual download", async () => {
      const checked: string[] = [];
      world = { async isGone(_, slug) { checked.push(slug); return true; } };
      await add("alex");
      refuses = { "a newest": 404 };
      await visit("slug=a&title=A&pin=12");
      assert.match(text(), /This artifact isn’t here/);
      assert.deepEqual(checked, ["a"]);
    });

    it("says that it is not here, without its title, and leads back", async () => {
      await add("alex");
      refuses = { "a newest": 404 };
      await visit("slug=a&title=Title+of+a");
      assert.equal(text(), "This artifact isn’t hereIt was deleted, or it isn’t shared with alex@example.test.Back to the library");
      phone.went.length = 0;
      await press("Back to the library");
      assert.deepEqual(phone.went, ["dismissTo /"]);
    });

    it("tries again when it did not open", async () => {
      await add("alex");
      refuses = { "a newest": 500 };
      await visit("slug=a&title=A");
      assert.match(text(), /This artifact didn’t open.*Try again$/);
      away = true;
      await press("Try again");
      assert.match(text(), /Team can’t be reached.*Try again$/);
      [away, refuses] = [false, {}];
      await press("Try again");
      assert.ok(frame());
    });

    for (const system of ["ios", "android"] as const) it(`has a clock that can be read on the page, and the app's own without one, on ${system}`, async () => {
      const was = Platform.OS;
      Platform.OS = system;
      try {
        await add("alex");
        await visit("slug=a&title=A");
        assert.equal(bars.clock, "dark");
        await comes("#0b1020", "#ffffff");
        assert.equal(bars.clock, "light");
        if (system === "android") assert.equal(bars.buttons, "dark");
        await fails(500);
        assert.deepEqual([bars.clock, text().includes("This artifact didn’t open")], ["dark", true]);
      } finally {
        Platform.OS = was;
      }
    });

    it("ends above Android's keyboard, which would hide the field that the person types in", async () => {
      const was = Platform.OS;
      Platform.OS = "android";
      try {
        await add("alex");
        await visit("slug=a&title=A");
        await comes();
        const space = () => Math.max(...[...document.querySelectorAll("div")].filter(each => each.querySelector("iframe")).map(each => Number.parseInt(getComputedStyle(each).paddingBottom) || 0));
        assert.equal(space(), 0);
        await act(async () => keyboard.keyboardDidShow!({ endCoordinates: { height: 300, screenY: 0 } }));
        assert.equal(space(), 300);
        await act(async () => keyboard.keyboardDidHide!({ endCoordinates: { height: 300, screenY: 0 } }));
        assert.equal(space(), 0);
      } finally {
        Platform.OS = was;
      }
    });

    it("opens whatever an artifact uses of the server, and never the browser by itself", async () => {
      await add("alex");
      const opens = async (names?: string[], kind = "single") => {
        phone.went.length = went.length = asked.length = 0;
        uses = names;
        await visit(`slug=a&title=A&version=v3&kind=${kind}&${names}`);
        const { html, uri } = webView.told.source as { html?: string; uri?: string };
        const here = !document.querySelector("iframe") ? text() : html ? "the app's own page" : /\/api\/preview\/a~key/.exec(uri!)?.[0];
        await act(async () => root.render(null));
        assert.deepEqual([went, phone.went], [[], []]);
        return here;
      };
      const plain = "/api/preview/a~key";
      for (const nothing of [undefined, []]) assert.equal(await opens(nothing), plain);
      // One that uses nothing needs nothing of the server, which is not asked then.
      assert.ok(!asked.some(({ path }) => path === "/api/v1/instance"));
      for (const names of [["db", "user"], ["connectors"], ["comments"], ["downloads"], ["artifact"], ["db", "something-new"]]) assert.equal(await opens(names), "the app's own page", `${names}`);
      assert.match((await opens(["downloads"], "document"))!, /^AThis file can’t be shown hereOpen in browser/);
      assert.equal(await opens(undefined, "document"), plain);
      // An older server does not know how to be in the app's page.
      for (const old of [undefined, [], ["app-session"]]) {
        features = old;
        assert.equal(await opens(["db"]), plain);
      }
    });

    it("opens shared data as a plain page on a server that has only an IPv6 number", async () => {
      await add("alex", "https://[2001:db8::7]");
      went.length = 0;
      uses = ["db"];
      await visit("slug=a&title=A");
      assert.match(frame()!, /^https:\/\/\[2001:db8::7\]\/api\/preview\/a~key/);
      await comes();
      assert.match(text(), /Its live data needs the browser/);
      assert.deepEqual(went, []);
    });

    it("leads back with VoiceOver's gesture on an iPhone, also from inside the page", async () => {
      const was = Platform.OS;
      Platform.OS = "ios";
      try {
        await add("alex");
        await visit("slug=a&title=A");
        await comes();
        phone.went.length = 0;
        voiceOverBack!();
        assert.deepEqual(phone.went, ["back"]);
      } finally {
        Platform.OS = was;
      }
    });

    it("leads from a dead link to the first page", async () => {
      await add("alex");
      await visit("slug=a&title=A");
      await comes();
      await fails(404);
      assert.match(text(), /This page isn’t here.*Go to the first page$/);
      await press("Go to the first page");
      assert.ok(frame());
    });

    it("leads to the first page of an artifact with shared data that went away, and never by itself", async () => {
      const was = Platform.OS;
      Platform.OS = "android";
      try {
        uses = ["db"];
        await add("alex");
        await visit("slug=a&title=A");
        const says = (id: number, message: object) => act(async () => {
          const { nonce } = JSON.parse(/"start":(\{.*?\})/.exec(webView.scripts.join())![1]!) as { nonce: string };
          webView.told.onMessage!({ nativeEvent: { data: JSON.stringify({ nonce, id, ...message }) } } as never);
          await settled();
        });
        const asks = () => asked.filter(({ path }) => path.endsWith("/preview-address")).length;
        const starts = new Set<string>();
        for (const time of [1, 2, 3]) {
          webView.scripts.length = 0;
          await act(async () => { webView.told.onLoad!({} as never); await settled(); });
          await says(1, { op: "shown" });
          assert.doesNotMatch(text(), /needs the browser/);
          starts.add(/a~key\d+/.exec(webView.scripts.join())![0]);
          // Each time under an address of its own.
          assert.equal(starts.size, time);
          await says(2, { op: "empty", left: true });
          assert.match(text(), /This page isn’t here.*Go to the first page$/);
          assert.equal(document.querySelector("iframe"), null);
          // Once to open it, and once to know that it is still there.
          assert.equal(asks(), 2 * time);
          await press("Go to the first page");
          assert.ok(document.querySelector("iframe"));
        }
      } finally {
        Platform.OS = was;
      }
    });

    it("closes when its account does not have the screen any more, and asks for nothing more", async () => {
      const sam = await add("sam");
      await add("alex");
      await visit("slug=a&title=A");
      phone.went.length = 0;
      await act(async () => { openLibrary(sam.id); await settled(); });
      assert.deepEqual([phone.went, frame(), text(), addresses()], [["dismissTo /"], null, "", ["alex a"]]);
    });
  });

  it("keeps what a name does to the direction of writing in a text of its own", async () => {
    sites.alex = [site("a", { authorName: "דנה לוי" })];
    await add("alex");
    await draw();
    const own = [...document.querySelectorAll("article *")].filter(each => !each.children.length && each.textContent).map(each => each.textContent);
    assert.deepEqual(own.slice(-2), ["דנה לוי", " · 4h"]);
  });

  it("shows pictures from the phone only, and the title where there is none", async () => {
    sites.alex = [site("a", { thumbnailVersion: "v1" }), site("b", { thumbnailVersion: "v1" }), site("c")];
    covers = { a: [png] };
    const { id } = await add("alex");
    await draw();
    assert.deepEqual(images(), [`file:///cache/covers/${id}/a.v1`]);
    assert.deepEqual(["a", "b", "c"].map(slug => text().split(`Title of ${slug}`).length - 1), [1, 2, 2]);
    // It is made meanwhile.
    covers.b = [webp];
    await pull();
    assert.deepEqual([images().length, pictures().length], [2, 3]);
  });

  it("asks once for a picture that the phone keeps, also after the page was closed", async () => {
    sites.alex = [site("a", { thumbnailVersion: "v1" })];
    covers = { a: [png] };
    await add("alex");
    await draw();
    await pull();
    await act(async () => root.unmount());
    root = createRoot(document.querySelector("main")!);
    await draw();
    assert.deepEqual([images().length, pictures().length, feeds().length], [1, 1, 3]);
  });

  it("asks once in each round for a picture that the system cannot draw", async () => {
    sites.alex = [site("a", { thumbnailVersion: "v1" })];
    covers = { a: [png] };
    await add("alex");
    await draw();
    const damaged = async () => {
      for (let n = 0; n < 4; n++) await act(async () => { document.querySelector("img")?.dispatchEvent(new window.Event("error")); await settled(); });
    };
    await damaged();
    assert.deepEqual([images(), pictures().length], [[], 1]);
    await pull();
    await damaged();
    assert.deepEqual([images(), pictures().length], [[], 2]);
    // The file from before is as bad. The new page only learns that from the system.
    await act(async () => root.unmount());
    root = createRoot(document.querySelector("main")!);
    await draw();
    await damaged();
    assert.deepEqual([images(), pictures().length], [[], 3]);
  });

  it("asks again for a picture of shared data with each new list, and shows the earlier one until then", async () => {
    const shared = { "cache-control": "private, no-store" };
    sites.alex = [site("a", { thumbnailVersion: "v1" })];
    covers = { a: [png, shared] };
    await add("alex");
    await draw();
    const [first] = images();
    const answer = Promise.withResolvers<void>();
    held = { "alex /api/thumbnails/a": answer.promise };
    covers = { a: [`${png}new`, shared] };
    await pull();
    assert.deepEqual([images(), pictures().length], [[first], 2]);
    answer.resolve();
    await wait();
    const [second] = images();
    assert.notEqual(second, first);
    // No answer says nothing about the picture, a 404 does.
    const { fetch } = phone;
    phone.fetch = (address, init) => address.includes("thumbnails") ? Promise.reject(new Error("No route")) : fetch(address, init);
    await pull();
    assert.deepEqual(images(), [second]);
    phone.fetch = fetch;
    covers = {};
    await pull();
    assert.deepEqual([images(), pictures().length], [[], 3]);
  });

  it("shows nothing of one account under another on the same server, not even a late answer", async () => {
    sites = { alex: [site("a", { title: "Only for Alex", thumbnailVersion: "v1" })], sam: [site("s", { title: "Only for Sam", thumbnailVersion: "v1" })] };
    covers = { a: [png], s: [png] };
    const alex = await add("alex"), sam = await add("sam");
    const [list, cover] = [Promise.withResolvers<void>(), Promise.withResolvers<void>()];
    held = { "alex /api/v1/feed": list.promise, "alex /api/thumbnails/a": cover.promise };
    openLibrary(alex.id);
    await draw();
    await act(async () => { openLibrary(sam.id); await settled(); });
    list.resolve();
    await wait();
    assert.match(text(), /Only for Sam/);
    assert.doesNotMatch(text(), /Only for Alex/);
    await act(async () => { openLibrary(alex.id); await settled(); });
    assert.match(text(), /Only for Alex/);
    await act(async () => { openLibrary(sam.id); await settled(); });
    cover.resolve();
    await wait();
    assert.deepEqual(images(), [`file:///cache/covers/${sam.id}/s.v1`]);
    assert.deepEqual(new Set(feeds().map(({ person }) => person)), new Set(["alex", "sam"]));
  });

  it("sends nothing while http is switched off, not for a list and not for a cover", async () => {
    setAllowsHttp(true);
    sites.alex = [site("a", { thumbnailVersion: "v1" })];
    const alex = await add("alex", "http://10.0.4.12");
    await settled();
    setAllowsHttp(false);
    asked = [];
    await draw();
    assert.match(text(), /isn’t encrypted/);
    await assert.rejects(loadCover(alex, art("a"), never));
    assert.equal((await readArtifacts(alex, 0, never)).ok, false);
    assert.deepEqual(asked, []);
  });

  it("shows nothing for a moment, and that it is loading only after that", async t => {
    const answer = Promise.withResolvers<void>();
    held = { "alex /api/v1/feed": answer.promise };
    await add("alex");
    await draw();
    await wait();
    assert.equal(document.querySelector("[role=progressbar]"), null);
    await act(() => new Promise(done => setTimeout(done, 520)));
    assert.equal(document.querySelector("[role=progressbar]")!.getAttribute("aria-label"), "Loading…");
    answer.resolve();
    await wait();
    assert.match(text(), /Nothing here yetPublish from your agent, or in the browser at team\.example\.test\.$/);
  });

  it("says that the server cannot be reached, and tries again", async () => {
    sites.alex = [site("a")];
    await add("alex");
    await settled();
    away = true;
    await draw();
    assert.match(text(), /Team can’t be reachedYour phone may be offline, or the server may be down\./);
    away = false;
    const { fetch } = phone;
    phone.fetch = (address, init) => address.includes("/feed") ? Promise.resolve(new Response("{}", { status: 500, headers: { "content-type": "application/json" } })) : fetch(address, init);
    await press("Try again");
    assert.match(text(), /Team didn’t openThe server had a problem\. Try again in a moment\./);
    phone.fetch = fetch;
    await press("Try again");
    assert.match(text(), /Title of a/);
  });

  it("shows what the phone keeps while the list does not come, opens it from the phone, and has the list again with a pull", async () => {
    sites.alex = [site("a")];
    const { id } = await add("alex");
    await settled();
    away = true;
    const copy: Copy = { account: id, name: "one", slug: "a", title: "Title of a", kind: "folder", number: 4, version: "v4", uses: [], person: "alex", size: 2.4 * 1024 ** 2, keptAt: 0 };
    world = { copies: { ...sampleData.copies, all: async library => library.id === id ? [copy] : [] } };
    await draw();
    assert.match(text(), /Team can’t be reached\. These copies still open\.Title of av4 · 2\.4 MB$/);
    await press("Title of a, Version 4, 2.4 MB");
    assert.equal(phone.went.at(-1), 'navigate {"pathname":"/artifact/[slug]","params":{"slug":"a","title":"Title of a","kind":"folder","copy":"1"}}');
    await pull();
    assert.match(text(), /No answer from Team/);
    away = false;
    await pull();
    assert.match(text(), /Title of aPriya Nair/);
    assert.doesNotMatch(text(), /still open|No answer/);
  });

  it("opens a copy at once from there, before the server says anything", async () => {
    const { id } = await add("alex"), copy: Copy = { account: id, name: "one", slug: "a", title: "Title of a", kind: "folder", version: "v4", uses: [], person: "alex", size: 10, keptAt: 0 };
    away = true;
    asked.length = 0;
    world = { copies: { ...sampleData.copies, find: async () => copy, open: () => ({ folder: "one", server: team, path: "/index.html", kept: "{}" }) } };
    window.history.replaceState(null, "", "/?slug=a&title=A&copy=1");
    page = <ArtifactScreen />;
    let release = () => {};
    held["alex /api/v1/artifacts/a/preview-address"] = new Promise(done => { release = done; });
    await draw();
    // An iPhone and Android each have their own address for a copy, and neither is the server.
    assert.match((webView.told.source as { uri: string }).uri, /^(reslope-copy:|https:\/\/\w+\.invalid\/)/);
    release();
    window.history.replaceState(null, "", "/");
  });

  it("keeps the list when the end or a refresh gets no answer, and says so in place", async () => {
    sites.alex = Array.from({ length: 30 }, (_, n) => site(`a${n}`));
    await add("alex");
    await draw();
    away = true;
    await act(async () => { lists.list.onEndReached!({ distanceFromEnd: 0 }); await settled(); });
    assert.match(text(), /Title of a23.*The rest didn’t load\.Try again/);
    await pull();
    assert.match(text(), /Title of a0.*No answer from Team/);
    away = false;
    await press("Try again");
    assert.match(text(), /Title of a29/);
    assert.doesNotMatch(text(), /didn’t load/);
  });

  it("remembers a pinned collection per account, opens it in one tap, and follows a rename or deletion", async () => {
    const costs = { id: "c", name: "Costs" };
    folders.alex = { folders: [costs], assign: {} };
    const sam = await add("sam"), alex = await add("alex");
    await draw();
    await chooseDestination("Collections");
    await press("Pin Costs to sidebar");
    assert.deepEqual(collectionPins(alex).map(each => each.id), ["c"]);
    await chooseDestination("Costs");
    assert.equal(phone.went.at(-1), 'navigate {"pathname":"/folder/[id]","params":{"id":"c","name":"Costs"}}');
    await act(async () => { openLibrary(sam.id); await settled(); });
    await drawer();
    assert.doesNotMatch(document.querySelector("nav")!.textContent!, /Costs/);
    costs.name = "Budget";
    await act(async () => { openLibrary(alex.id); await settled(); });
    assert.equal(collectionPins(alex)[0]?.name, "Budget");
    await chooseDestination("Collections");
    await press("Unpin Budget from sidebar");
    assert.deepEqual(collectionPins(alex), []);
    await press("Pin Budget to sidebar");
    folders.alex.folders = [];
    await act(async () => { openLibrary(sam.id); await settled(); });
    await act(async () => { openLibrary(alex.id); await settled(); });
    assert.deepEqual(collectionPins(alex), []);
  });

  it("loads collections on the first visit and leaves both lists where they were", async () => {
    sites.alex = [site("a"), site("b")];
    folders.alex = { folders: [{ id: "f1", name: "Harbour" }, { id: "f2", name: "Legal" }], assign: { a: "f1" } };
    await add("alex");
    await draw();
    const list = document.querySelector("article"), loaded = () => [feeds().length, asked.filter(({ path }) => path.includes("folders")).length];
    assert.deepEqual(loaded(), [1, 0]);
    await chooseDestination("Collections");
    assert.deepEqual([...document.querySelectorAll("[role=button]")].filter(each => !each.closest("[aria-hidden=true]")).map(each => each.getAttribute("aria-label")).filter(label => /artifacts?$/.test(label!)), ["Harbour, 1 artifact", "Legal, 0 artifacts"]);
    await chooseDestination("All artifacts");
    await chooseDestination("Collections");
    // The second one is of the picture of Harbour. Legal is empty and has none.
    assert.deepEqual([loaded(), document.querySelector("article") === list], [[2, 1], true]);
    await press("Harbour");
    assert.equal(phone.went.at(-1), 'navigate {"pathname":"/folder/[id]","params":{"id":"f1","name":"Harbour"}}');
  });

  it("shows the three newest artifacts of a large collection on its pile", async () => {
    sites.alex = Array.from({ length: 30 }, (_, n) => site(`a${n}`, { thumbnailVersion: "v1" }));
    covers = Object.fromEntries(sites.alex.map(({ slug }) => [slug, [png]]));
    folders.alex = { folders: [{ id: "f1", name: "Harbour" }], assign: Object.fromEntries(sites.alex.map(({ slug }) => [slug, "f1"])) };
    await add("alex");
    await draw();
    await chooseDestination("Collections");
    await wait();
    const pile = button("Harbour, 30 artifacts");
    assert.deepEqual([...pile.querySelectorAll("img")].map(({ src }) => /a\d+(?=\.v1)/.exec(src)?.[0]), ["a2", "a1", "a0"]);
  });

  it("can open a folder whose long name the server cut in the middle of an emoji", async () => {
    folders.alex = { folders: [{ id: "f1", name: `${"x".repeat(39)}\ud83d` }, { id: "f2", name: "Harbour 🙂" }], assign: {} };
    const read = await readFolders(await add("alex"), never), names = read.ok ? read.items.map(({ name }) => name) : [];
    assert.deepEqual(names, ["x".repeat(39), "Harbour 🙂"]);
    assert.doesNotThrow(() => names.map(encodeURIComponent));
  });

  describe("with a server that lists collections and artifacts together", () => {
    /** Two collections that changed last, one that did not for long, and an empty one. */
    beforeEach(async () => {
      features = ["mixed-feed"];
      const old = Array.from({ length: 50 }, (_, n) => site(`single${n}`));
      sites.alex = [...["a", "b", "c", "d", "e"].map(slug => site(slug, { thumbnailVersion: "v1" })), site("../x"), ...old, site("z", { thumbnailVersion: "v1" })];
      covers = Object.fromEntries(["a", "b", "c", "d", "e", "z"].map(slug => [slug, [png]]));
      folders.alex = { folders: [{ id: "f1", name: "Harbour" }, { id: "f2", name: "Legal" }, { id: "f3", name: "Archive" }, { id: "f4", name: "Empty" }], assign: { a: "f1", b: "f1", c: "f1", d: "f1", e: "f2", "../x": "f2", z: "f3" } };
      await add("alex");
    });
    const pile = (name: string) => [...button(name).querySelectorAll("img")].map(({ src }) => /\w+(?=\.v1)/.exec(src)?.[0]);
    const questions = () => feeds().map(({ url }) => url.searchParams.get("entries") ?? url.searchParams.get("folder"));

    it("gets all piles with one question, and asks only about a collection that is not in the answer", async () => {
      await draw();
      asked = [];
      await chooseDestination("Collections");
      await wait();
      assert.deepEqual(["Harbour, 4", "Legal, 2", "Archive, 1", "Empty, 0"].map(pile), [["c", "b", "a"], ["e"], ["z"], []]);
      assert.deepEqual(questions(), ["mixed", "f3"]);
      sites.alex!.unshift(site("n", { thumbnailVersion: "v1" }));
      [covers.n, folders.alex!.assign.n, asked] = [[png], "f1", []];
      await pull();
      await wait();
      assert.deepEqual([pile("Harbour, 5"), questions().filter(each => each !== "f3")], [["b", "a", "n"], ["mixed"]]);
    });

    it("gets the piles of all collections from a server that lists them, page by page", async () => {
      features = ["mixed-feed", "collection-entries"];
      folders.alex!.folders.splice(3, 0, ...Array.from({ length: 46 }, (_, n) => ({ id: `more${n}`, name: `More ${n}` })));
      await draw();
      asked = [];
      await chooseDestination("Collections");
      await wait();
      assert.deepEqual([["Harbour, 4", "Archive, 1"].map(pile), questions()], [[["c", "b", "a"], ["z"]], ["collections", "collections"]]);
    });

    it("asks about each collection if there is no such answer", async () => {
      const before = phone.fetch;
      phone.fetch = async (address, init) => String(address).includes("entries=mixed") ? new Response("{}", { status: 500, headers: { "content-type": "application/json" } }) : before(address, init);
      await draw();
      asked = [];
      await chooseDestination("Collections");
      await wait();
      assert.deepEqual([pile("Harbour, 4"), questions()], [["c", "b", "a"], ["f1", "f2", "f3"]]);
    });

    it("asks for no pictures that the rows do not show", async () => {
      setLayout("table", "collections");
      await draw();
      asked = [];
      await chooseDestination("Collections");
      await wait();
      assert.deepEqual(questions(), []);
    });
  });

  it("does not ask an older server for collections and artifacts together", async () => {
    sites.alex = [site("a")];
    folders.alex = { folders: [{ id: "f1", name: "Harbour" }], assign: { a: "f1" } };
    await add("alex");
    await draw();
    await chooseDestination("Collections");
    await wait();
    assert.deepEqual(feeds().map(({ url }) => [url.searchParams.has("entries"), url.searchParams.get("folder")]), [[false, null], [false, "f1"]]);
  });

  it("hides the tab strip and has a useful empty state for collections", async () => {
    await add("alex");
    await draw();
    assert.equal(document.querySelector("[role=tab]"), null);
    sites.alex = [site("a")];
    await act(async () => root.unmount());
    root = createRoot(document.querySelector("main")!);
    await draw();
    await chooseDestination("Collections");
    assert.match(text(), /No collections yetYou can create them at team\.example\.test$/);
  });

  for (const system of ["ios", "android"] as const) it(`leaves a way back to the list if the folders do not come, on ${system}`, async t => {
    t.mock.property(Platform, "OS", system);
    sites.alex = [site("a")];
    await add("alex");
    await draw();
    away = true;
    await chooseDestination("Collections");
    assert.match(text(), /Team can’t be reached/);
    await chooseDestination("All artifacts");
    assert.equal(button("Title of a").closest("[aria-hidden=true]"), null);
  });

  it("shows no folder of one account under another on the same server, not even a late one", async () => {
    sites = { alex: [site("a")], sam: [site("s")] };
    folders = { alex: { folders: [{ id: "f1", name: "Only for Alex" }], assign: {} }, sam: { folders: [{ id: "f2", name: "Only for Sam" }], assign: {} } };
    const alex = await add("alex"), sam = await add("sam"), late = Promise.withResolvers<void>();
    held = { "alex /api/v1/me/folders": late.promise };
    openLibrary(alex.id);
    await draw();
    await chooseDestination("Collections");
    await act(async () => { openLibrary(sam.id); await settled(); });
    late.resolve();
    await chooseDestination("Collections");
    assert.match(text(), /Only for Sam/);
    assert.doesNotMatch(text(), /Only for Alex/);
  });

  it("shows a folder as rows, and goes back to the first page when its account does not have the screen any more", async () => {
    sites = { alex: [site("a"), site("b")], sam: [site("s")] };
    folders.alex = { folders: [{ id: "f1", name: "Harbour" }], assign: { a: "f1" } };
    const sam = await add("sam");
    await add("alex");
    window.history.replaceState(null, "", "/?id=f1&name=Harbour");
    page = <FolderScreen />;
    await draw();
    assert.deepEqual([...document.querySelectorAll("article [role=button]")].map(each => each.getAttribute("aria-label")), ["Title of a, Priya Nair, 4 hours ago"]);
    assert.equal(document.querySelector("[role=heading]")!.textContent, "Harbour");
    folders.alex.assign = {};
    await pull();
    assert.match(text(), /This collection is emptyYou can add artifacts to it at team\.example\.test$/);
    phone.went.length = 0;
    await act(async () => { openLibrary(sam.id); await settled(); });
    assert.deepEqual([phone.went, text()], [["dismissTo /"], ""]);
    window.history.replaceState(null, "", "/");
  });

  it("says that a folder was deleted elsewhere, takes it out of the list, and leads back", async () => {
    sites.alex = [site("a")];
    const harbour = { id: "f1", name: "Harbour" }, legal = { id: "f2", name: "Legal" };
    folders.alex = { folders: [harbour, legal], assign: { a: "f1" } };
    await add("alex");
    window.history.replaceState(null, "", "/?id=f1&name=Harbour");
    await draw();
    await chooseDestination("Collections");
    folders.alex = { folders: [legal], assign: {} };
    const rows = () => [...document.querySelectorAll("[role=button]")].map(each => each.getAttribute("aria-label")).filter(name => /artifacts?$/.test(name!));
    assert.deepEqual(rows(), ["Harbour, 1 artifact", "Legal, 0 artifacts"]);
    page = <><Start /><FolderScreen /></>;
    await draw();
    assert.match(text(), /“Harbour” was deletedIts artifacts are still in your library, under All artifacts\.Back to the library$/);
    assert.deepEqual(rows(), ["Legal, 0 artifacts"]);
    phone.went.length = 0;
    await press("Back to the library");
    assert.deepEqual(phone.went, ["dismissTo /"]);
    window.history.replaceState(null, "", "/");
  });

  it("notices that a folder was deleted when the next page is asked for, too", async () => {
    const harbour = { id: "f1", name: "Harbour" };
    sites.alex = Array.from({ length: 30 }, (_, n) => site(`a${n}`));
    folders.alex = { folders: [harbour], assign: Object.fromEntries(sites.alex.map(({ slug }) => [slug, "f1"])) };
    const alex = await add("alex"), feed = createFeed((page, stop) => readArtifacts(alex, page, stop, { folder: "f1" }), ({ slug }) => slug);
    await feed.refresh();
    assert.deepEqual([feed.now().items.length, feed.now().gone], [24, undefined]);
    folders.alex = { folders: [], assign: {} };
    await feed.more();
    assert.deepEqual([feed.now().items.length, feed.now().next, feed.now().gone], [0, undefined, true]);
  });

  it("claims nothing about an empty folder if the person's folders do not come", async () => {
    sites.alex = [site("a")];
    const alex = await add("alex");
    const read = () => readArtifacts(alex, 0, never, { folder: "f1" });
    const { fetch } = phone;
    phone.fetch = (address, init) => address.includes("/folders") ? Promise.reject(new Error("No route")) : fetch(address, init);
    assert.deepEqual(await read(), { ok: true, pinned: [], items: [], more: false, gone: false });
    phone.fetch = fetch;
    assert.deepEqual(await read(), { ok: true, pinned: [], items: [], more: false, gone: true });
    folders.alex = { folders: [{ id: "f1", name: "Harbour" }], assign: {} };
    assert.deepEqual(await read(), { ok: true, pinned: [], items: [], more: false, gone: false });
  });

  it("rounds the first row and the last one, and has no last one as long as more can come", async () => {
    const many = Array.from({ length: 25 }, (_, index) => site(`s${index}`));
    sites.alex = many;
    folders.alex = { folders: [{ id: "f1", name: "Harbour" }], assign: Object.fromEntries(many.map(({ slug }) => [slug, "f1"])) };
    await add("alex");
    window.history.replaceState(null, "", "/?id=f1&name=Harbour");
    page = <FolderScreen />;
    setLayout("table");
    await draw();
    /** The number of rows, and which of them have a round top and a round bottom. */
    const ends = () => {
      const rows = [...document.querySelectorAll<HTMLElement>("article [role=button]")], round = (side: string) => rows.flatMap(({ dataset }, index) => dataset.class!.includes(`android:rounded-${side}-`) ? [index] : []);
      return [rows.length, round("t"), round("b")];
    };
    assert.deepEqual(ends(), [24, [0], []]);
    await act(async () => { lists.list.onEndReached!(null as never); await settled(); });
    assert.deepEqual(ends(), [25, [0], [24]]);
    for (const left of [2, 1]) {
      folders.alex.assign = Object.fromEntries(many.slice(0, left).map(({ slug }) => [slug, "f1"]));
      await pull();
      assert.deepEqual(ends(), [left, [0], [left - 1]]);
    }
    window.history.replaceState(null, "", "/");
  });

  it("keeps the room below the rows when the last page has come, and has none there with a single page", async () => {
    sites.alex = Array.from({ length: 25 }, (_, n) => site(`s${n}`));
    await add("alex");
    await draw();
    const room = () => (lists.list.ListFooterComponent as ReactElement<{ className: string }> | undefined)?.props.className, waiting = room();
    assert.match(waiting!, /min-h-18/);
    await act(async () => { lists.list.onEndReached!(null as never); await settled(); });
    assert.deepEqual([document.querySelectorAll("article").length, document.querySelector("[role=progressbar]"), room()], [25, null, waiting]);
    sites.alex.length = 24;
    await pull();
    assert.equal(room(), undefined);
  });

  /** Chooses in the menu of a card, which is found by the start of what a screen reader says. */
  const choose = (card: string, item: string) => act(async () => { Object.entries(cardMenus).findLast(([name]) => name.startsWith(card))![1][item](); await settled(); });
  const labels = () => [...document.querySelectorAll("article [role=button]")].map(each => each.getAttribute("aria-label")!.split(",")[0]);

  it("pins with one request for the account, moves the card at once and says it if there is no answer", async () => {
    sites.alex = [site("a"), site("b")];
    const alex = await add("alex");
    await draw();
    const answer = Promise.withResolvers<void>();
    held["alex /api/v1/me/pins/b"] = answer.promise;
    await choose("Title of b", "Pin");
    assert.deepEqual(labels(), ["Title of b", "Title of a"]);
    answer.resolve();
    await wait();
    const sent = () => asked.filter(({ path }) => path.includes("/pins/")).map(({ path, method, person }) => [method, path, person]);
    assert.deepEqual([sent(), feeds().length], [[["PUT", "/api/v1/me/pins/b", "alex"]], 1]);
    away = true;
    await choose("Title of b", "Unpin");
    assert.deepEqual([labels(), sent().at(-1)], [["Title of b", "Title of a"], ["DELETE", "/api/v1/me/pins/b", "alex"]]);
    assert.match(text(), /Couldn’t unpin “Title of b”/);
    away = false;
    sites.alex = [site("a")];
    await choose("Title of a", "Pin");
    assert.deepEqual(labels(), ["Title of a", "Title of b"]);
    assert.equal(await setPinned(alex, art("gone"), true), false);
  });

  it("says which one the server did not pin", async () => {
    sites.alex = [site("a", { title: `Title of a ${"x".repeat(80)}` })];
    await add("alex");
    await draw();
    sites.alex = [];
    await choose("Title of a", "Pin");
    // A long title leaves two lines.
    assert.match(text(), /Couldn’t pin “Title of a x{48}…”/);
    assert.deepEqual(labels(), [`Title of a ${"x".repeat(80)}`]);
  });

  it("says on the page that is on top, once, that the server did not pin, also if the other page is closed", async () => {
    sites.alex = [site("a")];
    folders.alex = { folders: [{ id: "f1", name: "Harbour" }], assign: { a: "f1" } };
    await add("alex");
    page = <><Start /></>;
    await draw();
    const go = (way: string) => act(async () => { window.dispatchEvent(new window.Event(way)); await settled(); });
    await go("leave");
    window.history.replaceState(null, "", "/?id=f1&name=Harbour");
    page = <><Start /><FolderScreen /></>;
    await draw();
    const answer = Promise.withResolvers<void>();
    held["alex /api/v1/me/pins/a"] = answer.promise;
    await choose("Title of a", "Pin");
    page = <><Start /></>;
    await draw();
    sites.alex = [];
    answer.resolve();
    await wait();
    assert.doesNotMatch(text(), /Couldn’t/);
    await go("back");
    assert.match(text(), /Couldn’t pin “Title of a”/);
    await act(async () => root.unmount());
    root = createRoot(document.querySelector("main")!);
    await draw();
    assert.doesNotMatch(text(), /Couldn’t/);
    window.history.replaceState(null, "", "/");
  });

  it("says it over the folders if the person looks at those meanwhile, also if they did not come, and speaks once", async () => {
    sites.alex = [site("a")];
    await add("alex");
    await draw();
    away = true;
    const { announceForAccessibility } = AccessibilityInfo, spoken: string[] = [];
    AccessibilityInfo.announceForAccessibility = words => { spoken.push(words); };
    try {
      await choose("Title of a", "Pin");
      for (const name of ["Collections", "All artifacts", "Collections"]) await chooseDestination(name);
    } finally { AccessibilityInfo.announceForAccessibility = announceForAccessibility; }
    const said = [...document.querySelectorAll("*")].filter(each => !each.children.length && each.textContent!.startsWith("Couldn’t pin"));
    assert.deepEqual([said.map(each => each.closest("[aria-hidden=true]")), spoken], [[null], ["Couldn’t pin “Title of a”"]]);
  });

  it("shows no pin of one account in another on the same server, also if its answer comes later", async () => {
    sites = { alex: [site("a"), site("b")], sam: [site("a"), site("b")] };
    const sam = await add("sam"), alex = await add("alex"), answer = Promise.withResolvers<void>();
    await draw();
    held["alex /api/v1/me/pins/b"] = answer.promise;
    await choose("Title of b", "Pin");
    await act(async () => { openLibrary(sam.id); await settled(); });
    assert.doesNotMatch(text(), /Pinned/);
    answer.resolve();
    await wait();
    assert.deepEqual([labels(), pins.sam], [["Title of a", "Title of b"], undefined]);
    await act(async () => { openLibrary(alex.id); await settled(); });
    assert.deepEqual(labels(), ["Title of b", "Title of a"]);
  });

  it("forgets the pins of an account that has signed out", async () => {
    const alex = await add("alex"), pins = pinsOf(alex.id);
    await pins.set(art("a"), true, async () => true);
    assert.deepEqual([pinsOf(alex.id) === pins, pins.wishes().length], [true, 1]);
    await signOut(alex.id);
    assert.deepEqual(pinsOf(alex.id).wishes(), []);
  });

  it("does not pin while http is switched off", async () => {
    setAllowsHttp(true);
    const alex = await add("alex", "http://10.0.4.12");
    await settled();
    setAllowsHttp(false);
    asked = [];
    assert.equal(await setPinned(alex, art("a"), true), false);
    assert.deepEqual(asked, []);
  });

  it("gives title and link of the page to the system's share sheet, and gives the same menu to a screen reader", async () => {
    sites.alex = [site("a")];
    pins.alex = [site("p", { pinned: true })];
    await add("alex");
    await draw();
    await choose("Title of a", "Share");
    assert.deepEqual(shared, [["Title of a", `${team}/s/a`]]);
    assert.deepEqual(Object.values(cardMenus).map(items => Object.keys(items)), [["Unpin", "Keep offline", "Share"], ["Pin", "Keep offline", "Share"]]);
    assert.deepEqual(Object.values(cardActions).map(({ names }) => names), [["Unpin", "Keep offline", "Share"], ["Pin", "Keep offline", "Share"]]);
    const card = () => Object.entries(cardActions).find(([name]) => name.startsWith("Title of a"))![1];
    await act(async () => { card().choose("Share"); card().choose("Pin"); await settled(); });
    assert.deepEqual([shared.length, card().names, labels()], [2, ["Unpin", "Keep offline", "Share"], ["Title of a", "Title of p"]]);
  });

  it("has two columns if the person wants them, with every picture", async () => {
    sites.alex = [site("a", { thumbnailVersion: "v1" }), site("b", { thumbnailVersion: "v1" }), site("c")];
    covers = { a: [png], b: [png] };
    await add("alex");
    await draw();
    assert.equal(lists.list.numColumns, undefined);
    await act(async () => { setLayout("small", "artifacts"); await settled(); });
    assert.deepEqual([lists.list.numColumns, images().length, labels(), feeds().length], [2, 2, ["Title of a", "Title of b", "Title of c"], 1]);
  });

  it("holds what is on the screen in its place only away from the top", async () => {
    sites.alex = [site("a")];
    await add("alex");
    await draw();
    const scroll = (y: number) => act(async () => { lists.list.onScroll!({ nativeEvent: { contentOffset: { y } } } as never); });
    await scroll(500);
    assert.deepEqual(lists.list.maintainVisibleContentPosition, { minIndexForVisible: 0 });
    await scroll(0);
    assert.equal(lists.list.maintainVisibleContentPosition, undefined);
  });

  const search = {
    open: () => act(async () => { searchBar.onFocus!(null as never); await settled(); }),
    type: (text: string) => act(async () => { searchBar.onChangeText!({ nativeEvent: { text } } as never); }),
    send: () => act(async () => { searchBar.onSearchButtonPress!(null as never); await settled(); }),
    close: () => act(async () => { searchBar.onCancelButtonPress!(null as never); await settled(); }),
    pause: () => act(() => new Promise(done => setTimeout(done, 290))),
  };
  const words = () => feeds().map(({ url }) => url.searchParams.get("q")).filter(q => q !== null);
  /** The names on the buttons that a person can reach. */
  const shown = () => [...document.querySelectorAll("[role=button]")].filter(each => !each.closest("[aria-hidden=true], [role=heading]")).map(each => (each.getAttribute("aria-label") ?? each.textContent!).split(",")[0]);

  it("searches for what the person has typed after a short pause, with one request", async () => {
    sites.alex = [site("one"), site("two", { pinned: true })];
    // The server names the pinned ones with every answer, and a found one has to stay in the list.
    pins.alex = [site("two", { pinned: true })];
    await add("alex");
    await draw();
    assert.equal(searchBar.placeholder, "Search Team");
    await search.open();
    for (const text of ["t", "tw", " two "]) await search.type(text);
    assert.deepEqual(words(), []);
    await search.pause();
    assert.deepEqual([words(), feeds().at(-1)!.url.search, shown()], [["two"], "?page=0&pageSize=24&q=two&scope=feed&controls=cards", ["Title of two"]]);
    await search.type("nothing <b>");
    await search.pause();
    assert.deepEqual([shown(), text().endsWith("No results for “nothing <b>”")], [[], true]);
  });

  it("finds collections and templates among the artifacts, in the order of a server that searches everything", async () => {
    features = ["library-search"];
    sites.alex = [site("one"), site("two")];
    folders.alex = { folders: [{ id: "f1", name: "Harbour" }], assign: {} };
    const template = { id: "t-1", title: "Harbour plan", description: "", scope: "workspace", kind: "single", sourceSlug: "plan", authorName: "Mei Tanaka", versionCreatedAt: Date.now() - 2 * 86_400_000, thumbnailVersion: "v7" };
    found = [[{ kind: "collection", id: "f1", name: "Harbour", count: 3, updatedAt: 1, previews: [] }, { kind: "artifact", slug: "two" }, { kind: "template", template, workspaceId: "w1" },
      { kind: "template", template: { ...template, id: "../x" }, workspaceId: "w1" }, { kind: "something newer" }], [{ kind: "artifact", slug: "one" }]];
    covers = { plan: [png, { "x-thumbnail-version": "v7" }] };
    const alex = await add("alex");
    await draw();
    await search.open();
    await search.type("harbour");
    await search.pause();
    await act(async () => { lists.list.onViewableItemsChanged?.({ viewableItems: (lists.list.data as object[]).map(item => ({ item })) } as never); lists.list.onEndReached!({ distanceFromEnd: 0 }); await settled(); });
    const names = () => [...document.querySelectorAll("[role=button]")].filter(each => !each.closest("[aria-hidden=true], [role=heading]")).map(each => each.getAttribute("aria-label") ?? each.textContent);
    assert.deepEqual(names(), ["Harbour, 3 artifacts", "Title of two, Priya Nair, 4 hours ago", "Harbour plan, Template, Workspace, Mei Tanaka, 2 days ago", "Title of one, Priya Nair, 4 hours ago"]);
    assert.deepEqual(feeds().filter(({ url }) => url.searchParams.has("entries")).map(({ url }) => url.searchParams.get("page")), ["0", "1"]);
    assert.deepEqual(pictures().map(({ url }) => url.pathname + url.search), ["/api/thumbnails/plan?v=v7"]);
    await press("Harbour plan");
    assert.match(phone.went.at(-1)!, /"\/templates","params":\{"library":"[^"]+","id":"t-1","workspace":"w1"\}/);
    await press("Harbour, 3");
    assert.match(phone.went.at(-1)!, /"\/folder\/\[id\]","params":\{"id":"f1","name":"Harbour"\}/);
    assert.deepEqual(recentsOf(alex).words, ["harbour"]);
  });

  it("changes the name and the tags of a collection where the server keeps tags, and sends only what is new", async () => {
    folders.alex = { folders: [{ id: "f1", name: "Harbour", tags: ["legal"] }], assign: {} };
    const alex = await add("alex");
    const edited: object[] = [];
    page = <FolderPage library={alex} folder={{ id: "f1", name: "Old name" }} onBack={() => {}} onOffline={() => {}} onEdit={folder => { edited.push(folder); }} />;
    await draw();
    await press("Name and tags");
    assert.deepEqual(edited, [{ id: "f1", name: "Harbour", tags: ["legal"], count: 0 }]);
    let done = 0;
    page = <CollectionEdit library={alex} folder={{ id: "f1", name: "Harbour", tags: ["legal"] }} done={() => { done++; }} />;
    await draw();
    const write = (label: string, text: string) => act(async () => {
      const field = document.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`)!;
      Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")!.set!.call(field, text);
      field.dispatchEvent(new window.Event("input", { bubbles: true }));
    });
    const sent = () => asked.filter(({ method }) => method === "PATCH").length;
    await press("Save");
    assert.deepEqual([done, sent()], [1, 0]);
    await write("Tags", "legal, Big Plan,#q3");
    refusal = 500;
    await press("Save");
    assert.deepEqual([done, text().includes("The server had a problem")], [1, true]);
    refusal = 200;
    await press("Save");
    assert.deepEqual([done, folders.alex.folders], [2, [{ id: "f1", name: "Harbour", tags: ["legal", "big", "plan", "q3"] }]]);
    folders.alex = { folders: [{ id: "f1", name: "Harbour" }], assign: {} };
    page = <FolderPage library={alex} folder={{ id: "f1", name: "Harbour" }} onBack={() => {}} onOffline={() => {}} onEdit={() => {}} />;
    await draw();
    assert.equal(button("Name and tags"), undefined);
  });

  it("ends the request for an older word, and keeps the last results until there are new ones", async () => {
    sites.alex = [site("one"), site("two"), site("three")];
    const ended: string[] = [], { fetch } = phone;
    await add("alex");
    await draw();
    phone.fetch = (address, init) => { init.signal?.addEventListener("abort", () => { const word = new URL(address).searchParams.get("q"); if (word) ended.push(word); }); return fetch(address, init); };
    const [late, slow] = [Promise.withResolvers<void>(), Promise.withResolvers<void>()];
    held = { two: late.promise, three: slow.promise };
    await search.open();
    await search.type("one");
    await search.pause();
    ended.length = 0;
    await search.type("two");
    await search.pause();
    assert.deepEqual([shown(), ended], [["Title of one"], []]);
    await search.type("three");
    await search.pause();
    assert.deepEqual([shown(), ended], [["Title of one"], ["two"]]);
    late.resolve();
    await wait();
    assert.deepEqual(shown(), ["Title of one"]);
    slow.resolve();
    await wait();
    assert.deepEqual(shown(), ["Title of three"]);
  });

  it("ends the first request too if the person goes on typing, and shows nothing of it", async () => {
    sites.alex = [site("one"), site("two")];
    const ended: string[] = [], { fetch } = phone;
    await add("alex");
    await draw();
    phone.fetch = (address, init) => { init.signal?.addEventListener("abort", () => { const word = new URL(address).searchParams.get("q"); if (word) ended.push(word); }); return fetch(address, init); };
    const [late, slow] = [Promise.withResolvers<void>(), Promise.withResolvers<void>()];
    held = { one: late.promise, two: slow.promise };
    await search.open();
    await search.type("one");
    await search.pause();
    await search.type("two");
    await search.pause();
    assert.deepEqual([shown(), ended], [[], ["one"]]);
    late.resolve();
    await wait();
    assert.deepEqual(shown(), []);
    slow.resolve();
    await wait();
    assert.deepEqual(shown(), ["Title of two"]);
  });

  it("shows no results for a word that the person has deleted, not even late ones", async () => {
    sites.alex = [site("one")];
    await add("alex");
    await draw();
    const late = Promise.withResolvers<void>();
    held = { one: late.promise };
    await search.open();
    await search.type("one");
    await search.pause();
    await search.type("");
    late.resolve();
    await wait();
    assert.deepEqual([shown(), document.querySelectorAll("article").length], [[], 1]);
    await search.type("one");
    await search.type(" ");
    await search.pause();
    assert.deepEqual([shown(), words()], [[], ["one"]]);
  });

  it("says that the server cannot be reached in place of older results, and tries again", async () => {
    sites.alex = [site("one"), site("two")];
    await add("alex");
    await draw();
    await search.open();
    await search.type("one");
    await search.pause();
    away = true;
    await search.type("two");
    await search.pause();
    assert.deepEqual([shown(), text().includes("Team can’t be reached")], [["Try again"], true]);
    away = false;
    await press("Try again");
    assert.deepEqual(shown(), ["Title of two"]);
  });

  it("sends as much of a long word as the server takes, and never half an emoji", async () => {
    await add("alex");
    await draw();
    await search.open();
    for (const letters of [199, 198]) {
      await search.type("x".repeat(letters) + "🙂🙂");
      await search.send();
    }
    assert.deepEqual(words(), ["x".repeat(199), `${"x".repeat(198)}🙂`]);
  });

  it("goes back to the list as it was, and starts with an empty field the next time", async () => {
    sites.alex = [site("one"), site("two")];
    await add("alex");
    await draw();
    const list = document.querySelector("article"), before = shown();
    await search.open();
    await search.type("one");
    await search.pause();
    await search.close();
    assert.deepEqual([shown(), document.querySelector("article") === list, feeds().length], [before, true, 2]);
    await search.open();
    assert.deepEqual(shown(), []);
  });

  it("offers what the person opened last and the words that led to something, and searches for one at a tap", async () => {
    sites.alex = ["one", "two", "three", "four"].map(slug => site(slug));
    await add("alex");
    await draw();
    await search.open();
    assert.doesNotMatch(text(), /Recent/);
    await search.close();
    for (const slug of ["one", "two", "three", "two", "four"]) await press(`Title of ${slug}`);
    await search.open();
    // Typed only, sent, and led to an opened result.
    for (const word of ["Title", "zero", "one", "ONE"]) {
      await search.type(word);
      if (word === "Title") await search.pause();
      else await search.send();
    }
    await search.type("thr");
    await search.pause();
    await act(async () => { [...document.querySelectorAll<HTMLElement>("[role=button]")].find(each => !each.closest("[aria-hidden=true], [role=heading]"))!.click(); await settled(); });
    await search.type("");
    assert.deepEqual(shown(), ["Title of three", "Title of four", "Title of two", "thr", "ONE", "zero"]);
    assert.match(text(), /Recently opened.*Recent searches/);
    searchBar.told.length = 0;
    await act(async () => { [...document.querySelectorAll<HTMLElement>("[role=button]")].find(each => each.textContent === "thr")!.click(); await settled(); });
    assert.deepEqual([shown(), searchBar.told], [["Title of three"], ["thr", "blur"]]);
  });

  it("keeps the recent ones on the phone for each account apart, without an address or a token, and until it signs out", async () => {
    sites = { alex: [site("a"), site("b")], sam: [site("s")] };
    const alex = await add("alex"), sam = await add("sam");
    openLibrary(alex.id);
    await draw();
    await press("Title of a");
    await search.open();
    await search.type("Only Alex");
    await search.send();
    const files = () => [...phone.files].filter(([name]) => name.includes("recent-"));
    assert.deepEqual(files().map(([name]) => name), [`documents/recent-${alex.id}.json`]);
    assert.doesNotMatch(files()[0]![1], /example\.test|https?:|token|"alex"/);
    await act(async () => { openLibrary(sam.id); await settled(); });
    await search.open();
    assert.deepEqual(shown(), []);
    await act(async () => { await signOut(alex.id); await settled(); });
    assert.deepEqual([files(), recentsOf(alex)], [[], { opened: [], words: [] }]);
  });

  it("leaves nothing behind if the person opens something while the account goes or after that, also on a phone that deletes nothing more then", async t => {
    const alex = await add("alex"), sam = await add("sam"), remove = connections.remove.bind(connections), open = (library: Library) => { rememberOpened(library, { ...art("a"), page: "/s/a" }); rememberWord(library, "revenue"); };
    [alex, sam].forEach(open);
    const files = () => [...phone.files.keys()].filter(name => name.includes("recent-")), { files: disk } = phone;
    t.mock.method(connections, "remove", async (id: string) => {
      assert.deepEqual(files(), [`documents/recent-${sam.id}.json`], "all of it goes before the account");
      open(alex);
      disk.delete = name => { if (name.includes("recent-")) throw new Error("Not now"); return Map.prototype.delete.call(disk, name); };
      return remove(id);
    }, { times: 1 });
    try { assert.equal(await signOut(alex.id), true); } finally { Reflect.deleteProperty(disk, "delete"); }
    open(alex);
    renewOpened(alex, [{ ...art("a"), title: "Late" }]);
    assert.deepEqual([files(), recentsOf(alex)], [[`documents/recent-${sam.id}.json`], { opened: [], words: [] }]);
    assert.deepEqual(recentsOf(sam).words, ["revenue"]);
  });

  it("keeps the recent ones again if the account could not leave", async t => {
    const alex = await add("alex");
    t.mock.method(connections, "remove", async () => { throw new Error("Not now"); }, { times: 1 });
    assert.equal(await signOut(alex.id), false);
    rememberWord(alex, "revenue");
    assert.deepEqual([recentsOf(alex).words, /revenue/.test(String(phone.files.get(`documents/recent-${alex.id}.json`)))], [["revenue"], true]);
  });

  it("offers the right change of a recent artifact's pin, also after a change in the browser", async () => {
    sites.alex = [site("a")];
    await add("alex");
    await draw();
    await press("Title of a");
    const offered = async () => {
      await search.open();
      const [item] = Object.keys(Object.entries(cardMenus).findLast(([name]) => name.startsWith("Title of a"))![1]);
      await search.close();
      return item;
    };
    await choose("Title of a", "Pin");
    assert.equal(await offered(), "Unpin");
    pins.alex = [];
    await pull();
    assert.equal(await offered(), "Pin");
  });

  it("changes only the pin of a recent artifact that is newer than the card", async () => {
    sites.alex = [site("a")];
    const alex = await add("alex");
    await draw();
    rememberOpened(alex, { ...art("a"), title: "Second version", page: "/s/a?version=2" });
    await choose("Title of a", "Pin");
    assert.deepEqual(recentsOf(alex).opened.map(({ title, page, pinned }) => [title, page, pinned]), [["Second version", "/s/a?version=2", true]]);
  });

  it("knows that a recent artifact is still pinned if the server did not unpin it", async () => {
    sites.alex = [site("a")];
    const alex = await add("alex"), slow = Promise.withResolvers<void>();
    await draw();
    await choose("Title of a", "Pin");
    held["alex /api/v1/me/pins/a"] = slow.promise;
    await choose("Title of a", "Unpin");
    await press("Title of a");
    away = true;
    slow.resolve();
    await wait();
    assert.equal(recentsOf(alex).opened[0]!.pinned, true);
    await search.open();
    assert.deepEqual(Object.keys(Object.entries(cardMenus).findLast(([name]) => name.startsWith("Title of a"))![1]), ["Unpin", "Keep offline", "Share"]);
  });

  it("knows the newest title of a recent artifact, and the last one if it is gone", async () => {
    sites.alex = [site("a"), site("b")];
    const alex = await add("alex");
    await draw();
    await press("Title of a");
    await press("Title of b");
    sites.alex = [site("a", { title: "Renamed" })];
    await pull();
    assert.deepEqual(recentsOf(alex).opened.map(({ title }) => title), ["Title of b", "Renamed"]);
  });

  it("starts again if the file of the recent ones is damaged, and works on a phone without space", async () => {
    const files = { none: "{", list: "[]", other: JSON.stringify({ opened: [null, {}, { ...art("a"), page: "//evil.example" }, { ...art("../x"), page: "/s/x" }], words: [1, "word", {}] }) };
    for (const [id, json] of Object.entries(files)) {
      phone.files.set(`documents/recent-${id}.json`, json);
      assert.deepEqual(recentsOf({ id }), { opened: [], words: id === "other" ? ["word"] : [] });
    }
    const alex = await add("alex");
    phone.full = true;
    rememberOpened(alex, { ...art("a"), page: "/s/a" });
    rememberWord(alex, "word");
    assert.deepEqual([recentsOf(alex).opened.length, recentsOf(alex).words], [1, ["word"]]);
  });
});
