import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
// @ts-expect-error jsdom ships no types
import { JSDOM } from "jsdom";
import { beforeEach, expect, it, onTestFinished, vi } from "vitest";
import { RequestError } from "@reslope/connections/requests";
import { translatorFor } from "@reslope/contracts/i18n";
import { uploadBrowser } from "@reslope/ui/upload/browser-uploads";
import { pickedFiles } from "@reslope/ui/upload/core/files";
import { UploadProblem } from "@reslope/ui/upload/core/problem";
import { createUploads, type Published } from "@reslope/ui/upload/core/publish";
import { moveWindow } from "../apps/desktop/src/app/move";
import { createLinks, type Link } from "../apps/desktop/src/links";
import { createMoves, type MoveView, type Place } from "../apps/desktop/src/links/moves";
import { home, member, separateAccounts } from "./fixtures/agent-account";
import { uploadApi } from "./fixtures/upload-api";

separateAccounts();
const api = uploadApi();
let library: string, local: typeof fetch, place: Place, places: Place[], intercept: (path: string, method: string, signal: AbortSignal | null | undefined, server: string) => unknown;
let asked: string[];

beforeEach(async () => {
  api.reset();
  library = await mkdtemp(join(tmpdir(), "moves-"));
  onTestFinished(() => rm(library, { recursive: true, force: true }));
  const owner = await member(), person = await member();
  const as = ({ headers }: typeof person): typeof fetch => (input, init) => api.handle(new Request(new URL(String(input), home), { ...init, headers: { ...headers, ...init?.headers } }));
  local = as(owner);
  remote = as(person);
  place = { id: "acme", baseUrl: home, accountId: person.id, server: "Acme", account: "maya@acme.com", signedIn: true };
  places = [place];
  intercept = () => {};
  asked = [];
});
let remote: typeof fetch;

function open(rest?: number, more: Partial<Parameters<typeof createMoves>[0]> = {}) {
  const server = ({ baseUrl }: { baseUrl: string }) => async (address: string, init?: RequestInit) => {
    const path = address.slice(baseUrl.length);
    asked.push(path);
    const instead = await intercept(path, init?.method ?? "GET", init?.signal, baseUrl);
    if (instead instanceof Response) return instead;
    init?.signal?.throwIfAborted();
    return remote(home + path, init);
  };
  const moves = createMoves({ open: () => createLinks(library, (path, init) => local(path, init), server), library: (path, init) => local(path, init), server, places: async () => places, changed: () => {}, rest, ...more });
  /** The window as the app draws it, with its buttons. */
  function draw() {
    const view = moves.view()!;
    return moveWindow(view, { mac: true, act: (act, value, state, seen, here) => {
      if (act === "first-get" || act === "new" || act === "send" || act === "get" || act === "keep" || act === "take") moves.begin(act, state as Link["state"], value, seen, here);
      else if (act === "skip") moves.skip(state as Link["state"], value, seen);
      else if (act === "compare") void moves.compare();
      else if (act === "pick") void moves.pick(value ? Number(value) : undefined);
      else throw new Error(act);
    }, close: moves.close, signIn: () => {}, settings: () => {}, draw: () => {} });
  }
  const button = (label: string, drawn = draw()) => [...drawn.querySelectorAll("button")].find(({ textContent }) => textContent === label)!;
  /** A press on what the window shows now, unless the test says otherwise. */
  const begin: typeof moves.begin = (move, state, account, seen, here = moves.view()?.press?.here, skip) => moves.begin(move, state, account, seen, here, skip);
  return { ...moves, begin, button, draw, text: () => draw().textContent!, press: (label: string) => button(label).click(), until: (what: Partial<MoveView>) => vi.waitFor(() => expect(moves.view()).toMatchObject(what), 5000) };
}
const { document } = new JSDOM().window;
Object.assign(globalThis, { document, ICONS: new Proxy({}, { get: () => [] }) });
/** An artifact on this computer with this many versions. */
async function make(count: number, last?: Published, at = local) {
  const uploads = createUploads({ ...uploadBrowser(at), wait: async () => {} }, translatorFor("en"));
  for (let n = 1; n <= count; n++) {
    last = await uploads.publish({ content: pickedFiles([new File([`<title>Plan</title>${n}`], "plan.html")]), version: last && { slug: last.slug, expected: last.versionId } }) as Published;
  }
  return last!.slug;
}
async function add(slug: string, at = local) {
  const { versions } = await (await at(`/api/v1/artifacts/${slug}/versions`)).json();
  await make(1, { slug, versionId: versions[0].id } as Published, at);
}
const isWrite = (path: string, method: string) => method === "POST" && /publications|\/versions|uploads$/.test(path);

it("asks where to send, sends every version and says that both are the same", async () => {
  const moves = open(), slug = await make(3);
  await moves.show(slug);
  expect(moves.view()).toEqual({ title: "Plan", versions: 3, at: "choose", places: [{ id: "acme", server: "Acme", account: "maya@acme.com", signedIn: true }], press: { move: "new", here: expect.any(String) } });
  expect(asked).toEqual([]);
  moves.begin("new", undefined, "other");
  expect(moves.view()!.at).toBe("choose");
  moves.begin("new", undefined, "acme");
  expect(moves.view()).toMatchObject({ at: "run", server: "Acme", total: 3 });
  expect(moves.text()).toContain("You can close this message. The transfer goes on while Reslope is open. If you stop, the versions already on Acme stay there.");
  expect(moves.words()[slug]).toMatchObject({ server: "Acme", total: 3 });
  await moves.until({ at: "link", server: "Acme", account: "maya@acme.com", link: { state: "same", notSent: 0, maySend: true } as never });
  await moves.until({ there: { at: expect.any(Number) } });
  expect(moves.words()).toEqual({ [slug]: { server: "Acme", state: "same", maySend: true } });
  // Neither the window nor the words say where the server is or who the account is.
  expect(JSON.stringify([moves.view(), moves.words()])).not.toMatch(new RegExp(place.accountId + "|" + home));
  const { there } = moves.there()!, { versions } = await (await remote(`/api/v1/artifacts/${there}/versions`)).json();
  expect(versions).toHaveLength(3);
});

it("goes on in a closed window, stops when told to and goes on with the next Send", async () => {
  const moves = open(), slug = await make(3);
  let writes = 0, hold!: () => void;
  const held = new Promise<void>(done => { hold = done; });
  intercept = (path, method, signal) => {
    if (!isWrite(path, method) || ++writes < 2) return;
    hold();
    return new Promise((_, reject) => signal!.addEventListener("abort", () => reject(signal!.reason)));
  };
  await moves.show(slug);
  moves.begin("new", undefined, "acme");
  await held;
  moves.close();
  expect(moves.view()).toBeNull();
  expect(moves.words()[slug]).toEqual({ server: "Acme", move: "new", n: 2, total: 3 });
  await moves.show(slug);
  expect(moves.view()).toMatchObject({ at: "run", n: 2, total: 3 });
  // A second press sends nothing twice.
  moves.begin("new", undefined, "acme");
  moves.stop();
  await moves.until({ at: "link", ending: { is: "stopped", n: 1, total: 3, first: true }, link: { state: "not-sent", notSent: 2 } as never });
  intercept = () => {};
  moves.begin("send", "not-sent", "acme");
  await moves.until({ at: "link", link: { state: "same" } as never });
  expect(moves.view()!.ending).toBeUndefined();
  const { versions } = await (await remote(`/api/v1/artifacts/${moves.there()!.there}/versions`)).json();
  expect(versions).toHaveLength(3);
});

it("ends a Send with a quit, and the next start waits for the person", async () => {
  const slug = await make(2);
  let moves = open(), hold!: () => void, writes = 0;
  const held = new Promise<void>(done => { hold = done; });
  intercept = (path, method, signal) => {
    if (!isWrite(path, method) || ++writes < 2) return;
    hold();
    return new Promise((_, reject) => signal!.addEventListener("abort", () => reject(signal!.reason)));
  };
  await moves.show(slug);
  moves.begin("new", undefined, "acme");
  await held;
  const began = Date.now();
  await moves.end();
  expect(Date.now() - began).toBeLessThan(1000);
  intercept = () => {};
  asked = [];
  moves = open();
  await moves.look();
  expect(asked.length).toBeGreaterThan(0);
  expect(moves.words()[slug]).toMatchObject({ state: "not-sent" });
  const { items = [], versions = items } = await (await remote(`/api/v1/artifacts/${(await linkIn(slug)).there}/versions`)).json();
  expect(versions).toHaveLength(1);
});
const linkIn = async (slug: string) => (await createLinks(library, local, () => remote)).list(slug)[0];

it("names the version that the server refused, and what it said", async () => {
  const moves = open(), slug = await make(3);
  let writes = 0;
  intercept = (path, method) => isWrite(path, method) && ++writes === 2 ? Response.json({ error: "The file is too large", code: "too_large" }, { status: 413 }) : undefined;
  await moves.show(slug);
  moves.begin("new", undefined, "acme");
  await moves.until({ at: "problem", ending: { is: "refused", reason: "The file is too large", version: 2, first: true, nothing: false } });
  await moves.compare();
  expect(moves.view()).toMatchObject({ at: "link", link: { state: "not-sent", notSent: 2 } });
});

it("tells the library's own failure from the server's", async () => {
  const moves = open(), slug = await make(1), works = local;
  await moves.show(slug);
  local = async () => { throw new RequestError({ ok: false, reason: "signed-out" }); };
  moves.begin("new", undefined, "acme");
  await moves.until({ at: "problem", ending: { is: "library" } });
  local = works;
  moves.close();
  await moves.show(slug);
  intercept = () => { throw new RequestError({ ok: false, reason: "signed-out" }); };
  moves.begin("new", undefined, "acme");
  await moves.until({ at: "link", link: { notChecked: "signed-out" } as never });
});

it("only says that it cannot read the links, and reads them once the file is back", async () => {
  const slug = await make(1), moves = open();
  await writeFile(join(library, "links.json"), "{");
  await moves.show(slug);
  expect(moves.view()).toEqual({ title: "", versions: 0, at: "problem", ending: { is: "file" } });
  expect(moves.words()).toEqual({});
  moves.begin("new", undefined, "acme");
  expect(asked).toEqual([]);
  await rm(join(library, "links.json"));
  await moves.compare();
  expect(moves.view()!.at).toBe("choose");
});

it("shows the state that needs a decision first, and lets the person pick among servers", async () => {
  const slug = await make(1), moves = open(), other: Place = { ...place, id: "north", baseUrl: "https://north.example.test", server: "Studio North" };
  places = [place, other];
  const link = (baseUrl: string, state: string) => ({ link: { here: slug, baseUrl, accountId: place.accountId, there: "x", pair: { here: "a", there: "b" }, state, maySend: true } });
  await writeFile(join(library, "links.json"), JSON.stringify([link(home, "not-sent"), link(other.baseUrl, "gone-there")]));
  await moves.show(slug);
  expect(moves.view()).toMatchObject({ at: "links", more: false, links: [{ state: "gone-there", server: "Studio North" }, { state: "not-sent", server: "Acme" }] });
  expect(moves.words()[slug]).toMatchObject({ server: "Studio North", state: "gone-there" });
  intercept = () => new Response(null, { status: 404 });
  await moves.pick(1);
  expect(moves.view()).toMatchObject({ at: "link", server: "Acme", link: { state: "gone-there" } });
  await moves.split();
  expect(moves.view()).toBeNull();
  expect(moves.words()[slug]).toMatchObject({ server: "Studio North" });
});

it("shows the account only under matching titles in the list of linked copies", async () => {
  const moves = open(), slug = await make(1);
  places = [place, { ...place, id: "second", accountId: "second", account: "billing@acme.com" },
    { ...place, id: "north", baseUrl: "https://north.example.test", server: "North", account: "maya@north.example.test" }];
  const records = places.map(({ baseUrl, accountId, id }) => ({ link: { here: slug, baseUrl, accountId, there: id, state: "same" } }));
  await writeFile(join(library, "links.json"), JSON.stringify(records));
  await moves.show(slug);
  const rows = [...moves.draw().querySelectorAll(".pick")].map(row => [...row.querySelectorAll("b, small")].map(line => line.textContent));
  expect(rows).toEqual([
    ["Acme", "maya@acme.com", "Same on both"],
    ["Acme", "billing@acme.com", "Same on both"],
    ["North", "Same on both"],
  ]);
});

it("starts from the first version again when the server has none of them", async () => {
  const slug = await make(2), moves = open();
  await writeFile(join(library, "links.json"), JSON.stringify([{ link: { here: slug, baseUrl: home, accountId: place.accountId, state: "not-sent", notSent: 2 } }]));
  await moves.show(slug);
  expect(moves.view()).toMatchObject({ at: "link", link: { state: "not-sent", there: false } });
  moves.begin("new", "not-sent", "acme");
  await moves.until({ at: "link", link: { state: "same", there: true } as never });
  const { versions } = await (await remote(`/api/v1/artifacts/${moves.there()!.there}/versions`)).json();
  expect(versions).toHaveLength(2);
});

it("compares a link again only after a rest", async () => {
  const slug = await make(1), moves = open(60_000);
  await moves.show(slug);
  moves.begin("new", undefined, "acme");
  await moves.until({ at: "link", link: { state: "same" } as never });
  await moves.look();
  asked = [];
  await moves.look();
  expect(asked).toEqual([]);
});

/** An artifact that is the same on both sides, and what its page on the server hears about it. */
async function onBoth(more: Partial<Parameters<typeof createMoves>[0]> = {}) {
  const slug = await make(1), moves = open(60_000, more);
  await moves.show(slug);
  moves.begin("new", undefined, "acme");
  await moves.until({ at: "link", link: { state: "same" } as never });
  const { there } = moves.there()!;
  moves.close();
  asked = [];
  return { moves, slug, there, word: () => moves.wordsThere(place)[there] };
}

it("compares an artifact when its page on the server opens, once each time", async () => {
  const { moves, there, word } = await onBoth();
  await add(there, remote);
  expect(word()).toEqual({ server: "Acme", state: "same", maySend: true });
  await Promise.all([moves.lookThere("acme", there), moves.lookThere("acme", there)]);
  expect(word()).toMatchObject({ state: "newer-there" });
  expect(asked.filter(path => path.startsWith(`/api/v1/artifacts/${there}?`))).toHaveLength(1);
});

it("asks nothing for a page of the server that has no copy here, or one of another account", async () => {
  const { moves, there } = await onBoth();
  places = [place, { ...place, id: "sam", accountId: "sam", account: "sam@acme.com" }];
  await moves.lookThere("acme", "something-else");
  await moves.lookThere("sam", there);
  await moves.lookThere("gone", there);
  expect(asked).toEqual([]);
});

it("does not say that both are the same when the server could not be asked", async () => {
  const { moves, slug, there, word } = await onBoth({ patience: 300 });
  const same = { server: "Acme", state: "same", maySend: true };
  for (const answer of [() => new Response(null, { status: 503 }), (signal?: AbortSignal | null) => new Promise((_, reject) => signal!.addEventListener("abort", () => reject(signal!.reason)))]) {
    intercept = (_path, _method, signal) => answer(signal);
    await moves.lookThere("acme", there);
    expect(word()).toEqual({ ...same, unsure: true });
    expect(moves.words()[slug]).toEqual({ ...same, unsure: true });
    intercept = () => {};
    await moves.lookThere("acme", there);
    expect(word()).toEqual(same);
  }
});

/** The window of an artifact that is on both sides, with the state that was known last, while the comparison waits for `go`. */
async function drawn(state: "gone-there" | "not-sent", gone: boolean) {
  const slug = await make(2), first = open(), path = join(library, "links.json");
  intercept = () => {};
  await rm(path, { force: true });
  await first.show(slug);
  first.begin("new", undefined, "acme");
  await first.until({ at: "link", link: { state: "same" } as never });
  const { there } = first.there()!, [record] = JSON.parse(await readFile(path, "utf8"));
  await first.end();
  const { versions } = await (await local(`/api/v1/artifacts/${slug}/versions`)).json();
  await writeFile(path, JSON.stringify([{ link: { ...record.link, state, notSent: 1, pair: { ...record.link.pair, here: versions[1].id } } }]));
  const moves = open();
  let go!: () => void;
  const wait = new Promise<void>(done => { go = done; }), writes: string[] = [];
  intercept = async (path, method) => {
    if (method === "POST") writes.push(path);
    if (method !== "GET" || !path.includes(there)) return;
    await wait;
    if (gone) return new Response(null, { status: 404 });
  };
  const shown = moves.show(slug);
  await moves.until({ at: "link", comparing: true, link: { state } as never });
  return { moves, slug, there, go, shown, writes, press: moves.view()!.press! };
}

it("never adds to the old artifact when the button said a new one", async () => {
  for (const late of [true, false]) {
    const { moves, slug, go, shown, writes, press } = await drawn("gone-there", false);
    expect(press).toEqual({ move: "new", state: "gone-there", place: "acme", here: expect.any(String) });
    // The comparison finds the old one again, before the press or while the press waits for it.
    if (late) { go(); await shown; moves.begin(press.move, press.state, press.place); }
    else { moves.begin(press.move, press.state, press.place); go(); await shown; }
    await moves.until({ at: "link", link: { state: "not-sent" } as never });
    expect(writes).toEqual([]);
    expect((await linkIn(slug)).state).toBe("not-sent");
    await moves.end();
  }
});

it("never makes a new artifact when the button said more versions", async () => {
  for (const late of [true, false]) {
    const { moves, go, shown, writes, press } = await drawn("not-sent", true);
    expect(press).toEqual({ move: "send", state: "not-sent", place: "acme", here: expect.any(String) });
    if (late) { go(); await shown; moves.begin(press.move, press.state, press.place); }
    else { moves.begin(press.move, press.state, press.place); go(); await shown; }
    await moves.until({ at: "link", link: { state: "gone-there" } as never });
    expect(writes).toEqual([]);
    await moves.end();
  }
});

it("disconnects only what is still gone", async () => {
  for (const gone of [false, true]) {
    const { moves, slug, go, shown } = await drawn("gone-there", gone);
    const split = moves.split();
    go();
    await Promise.all([split, shown]);
    expect(!await linkIn(slug)).toBe(gone);
    expect(moves.view()?.at).toBe(gone ? undefined : "link");
    await moves.end();
  }
});

it("reads the file again with each start of the library, after the last write of the one before", async () => {
  const slug = await make(3), moves = open(), path = join(library, "links.json");
  moves.start();
  let writes = 0, hold!: () => void;
  const held = new Promise<void>(done => { hold = done; });
  intercept = (path, method, signal) => {
    if (!isWrite(path, method) || ++writes < 2) return;
    hold();
    return new Promise((_, reject) => signal!.addEventListener("abort", () => reject(signal!.reason)));
  };
  await moves.show(slug);
  moves.begin("new", undefined, "acme");
  await held;
  moves.libraryStopped();
  expect(moves.view()).toBeNull();
  intercept = () => new Response(null, { status: 503 });
  // A backup takes the place of the file.
  await writeFile(path, JSON.stringify([{ link: { here: slug, baseUrl: home, accountId: place.accountId, there: "x", pair: { here: "a", there: "b" }, state: "newer-there" } }]));
  moves.start();
  moves.start();
  await moves.look();
  expect(moves.words()[slug]).toMatchObject({ state: "newer-there" });
  await moves.end();
  expect(JSON.parse(await readFile(path, "utf8"))[0].link).toMatchObject({ there: "x", pair: { here: "a", there: "b" } });
});

it("sends only to the account that the button was about", async () => {
  const north: Place = { ...place, id: "north", baseUrl: "https://north.example.test", server: "Studio North" }, slug = await make(1), moves = open(), writes: string[] = [];
  places = [place, north];
  const offline = () => { throw new TypeError("Connection lost"); };
  intercept = (path, method, _, server) => server === home ? offline() : undefined;
  await moves.show(slug);
  moves.begin("new", undefined, "acme");
  await moves.until({ at: "link", server: "Acme", link: { notChecked: "offline" } as never });
  const old = moves.button("Try again");
  await add(slug);
  await moves.compare();
  await moves.pick();
  intercept = (path, method, _, server) => {
    if (method === "POST") writes.push(server);
    if (server === north.baseUrl && isWrite(path, method)) return Response.json({ error: "Not today" }, { status: 422 });
  };
  moves.begin("new", undefined, "north");
  await moves.until({ at: "problem", server: "Studio North", ending: { is: "refused" } as never });
  // The window can still show Acme's button for a moment.
  old.click();
  expect(moves.view()!.at).toBe("problem");
  writes.length = 0;
  moves.press("Send again");
  expect(moves.view()).toMatchObject({ at: "run", server: "Studio North" });
  await moves.until({ at: "problem", server: "Studio North" });
  expect(new Set(writes)).toEqual(new Set([north.baseUrl]));
  // Without the ending it is about nobody, and does not go over to the other server.
  await moves.compare();
  expect(moves.view()).toMatchObject({ at: "choose", places: [{ id: "north" }] });
});

it("does not wait for good for a server that goes on processing after a stop", async () => {
  const slug = await make(3), moves = open(undefined, { patience: 200 });
  let writes = 0, hold!: () => void;
  const held = new Promise<void>(done => { hold = done; }), never = (signal?: AbortSignal | null) => new Promise((_, reject) => signal!.addEventListener("abort", () => reject(signal!.reason)));
  intercept = (path, method, signal) => {
    if (writes > 1 || isWrite(path, method) && ++writes > 1) { hold(); return never(signal); }
  };
  await moves.show(slug);
  moves.begin("new", undefined, "acme");
  await held;
  moves.stop();
  await moves.until({ at: "link", ending: { is: "stopped", n: 1, total: 3, first: true } });
});

it("offers to go on once the account is signed in again", async () => {
  const slug = await make(2), moves = open();
  await moves.show(slug);
  intercept = () => { throw new RequestError({ ok: false, reason: "signed-out" }); };
  moves.begin("new", undefined, "acme");
  // The app can still think that it is signed in.
  await moves.until({ at: "link", link: { notChecked: "signed-out" } as never });
  expect(moves.button("Sign in to Acme")).toBeTruthy();
  places = [{ ...place, signedIn: false }];
  await moves.show(slug);
  expect(moves.button("Sign in to Acme")).toBeTruthy();
  places = [place];
  intercept = () => {};
  await moves.show(slug);
  expect(moves.button("Sign in to Acme")).toBeUndefined();
  moves.press("Send to Acme");
  await moves.until({ at: "link", link: { state: "same" } as never });
});

it("forgets a slow answer about the accounts from before a restart of the library", async () => {
  const slug = await make(1), moves = open(undefined, { places: () => ask() });
  let answer!: (places: Place[]) => void;
  const old = new Promise<Place[]>(done => { answer = done; });
  let ask: () => Promise<Place[]> = () => old;
  moves.start();
  const waits = moves.show(slug);
  await new Promise(done => setTimeout(done, 100));
  moves.libraryStopped();
  ask = async () => [{ ...place, server: "New name" }];
  moves.start();
  await moves.show(slug);
  answer([{ ...place, server: "Old name" }]);
  await waits;
  expect(moves.view()).toMatchObject({ at: "choose", places: [{ server: "New name" }] });
});

it("says that nothing was sent only when that is sure", async () => {
  const slug = await make(1);
  let moves = open();
  const create = (path: string, method: string) => method === "POST" && path === "/api/v1/publications";
  // The server says no.
  intercept = (path, method) => create(path, method) ? Response.json({ error: "Not today" }, { status: 422 }) : undefined;
  await moves.show(slug);
  moves.begin("new", undefined, "acme");
  await moves.until({ at: "problem", ending: { is: "refused" } as never });
  expect(moves.text()).toContain("Nothing was sent.");
  // It makes the copy, but its answer is lost.
  let lost = false;
  intercept = (path, method) => { if (lost) throw new TypeError("Connection lost"); if (create(path, method)) lost = true; };
  await moves.end();
  moves = open();
  await moves.show(slug);
  const through = remote;
  remote = async (input, init) => { const answer = await through(input, init); if (lost) throw new TypeError("Connection lost"); return answer; };
  moves.begin("new", undefined, "acme");
  await moves.until({ at: "link", link: { notChecked: "offline" } as never });
  expect(moves.text()).toContain("Acme did not answer.");
  expect(moves.text()).not.toMatch(/Nothing (is|was)/);
  remote = through;
  intercept = () => {};
  await moves.compare();
  expect(moves.view()).toMatchObject({ link: { state: "same" } });
});

it("shows the copy that is there, and not the refusal, when a package fails after its creation", async () => {
  const uploads = createUploads({ ...uploadBrowser(local), wait: async () => {} }, translatorFor("en"));
  const files = [new File(["<title>Plan</title>"], "index.html"), new File(["a{}"], "a.css")];
  const { job } = await uploads.publish({ content: pickedFiles(files) }) as { job: string }, moves = open();
  const { result: { slug } } = await (await local("/api/v1/uploads/" + job)).json();
  let failed = false;
  intercept = async path => {
    if (failed || !/^\/api\/v1\/uploads\/[^/]+$/.test(path)) return;
    const answer = await remote(home + path);
    if ((await answer.clone().json()).status !== "completed") return answer;
    failed = true;
    return Response.json({ status: "failed", error: "Could not finish metadata" });
  };
  await moves.show(slug);
  moves.begin("new", undefined, "acme");
  await moves.until({ at: "link", link: { state: "same", there: true } as never });
  expect(moves.view()!.ending).toBeUndefined();
  expect(moves.text()).not.toContain("did not take");
});

it("asks a silent server once in a round, and an opened artifact does not wait for the round", async () => {
  const slugs = [await make(1), await make(1), await make(1)], answering = await make(1), opened = await make(1), silent = "https://north.example.test";
  places = [place, { ...place, id: "north", baseUrl: silent, server: "Studio North" }];
  const link = (here: string, baseUrl: string) => ({ link: { here, baseUrl, accountId: place.accountId, there: here, pair: { here: "a", there: "b" }, state: "same", maySend: true } });
  await writeFile(join(library, "links.json"), JSON.stringify([...slugs.map(slug => link(slug, silent)), link(answering, home), link(opened, home)]));
  const moves = open(undefined, { patience: 1500 }), waiting: string[] = [];
  intercept = (path, _, signal, server) => {
    if (server === home) return new Response(null, { status: 404 });
    waiting.push(path);
    return new Promise((_, reject) => signal!.addEventListener("abort", () => reject(signal!.reason)));
  };
  const round = moves.look();
  await vi.waitFor(() => expect(waiting).toHaveLength(1));
  await moves.look(opened);
  expect(moves.words()[opened]).toMatchObject({ state: "gone-there" });
  expect(moves.words()[answering]).toMatchObject({ state: "same" });
  await round;
  expect(moves.words()[answering]).toMatchObject({ state: "gone-there" });
  expect(waiting).toHaveLength(1);
});

const again = "It is on Acme again. People who can open it there will see what you send.";
it("shows the old artifact first when access to it comes back during a Send as a new one", async () => {
  for (const how of ["refused", "stopped", "before"]) {
    const { moves, slug, there, go, shown, writes } = await drawn("gone-there", true);
    go();
    await shown;
    let gone = true, hold!: () => void;
    const held = new Promise<void>(done => { hold = done; });
    intercept = (path, method, signal) => {
      if (method === "POST") writes.push(path);
      if (path === "/api/v1/publications") {
        gone = false;
        hold();
        return how === "refused" ? Response.json({ error: "Not today" }, { status: 422 }) : new Promise((_, reject) => signal!.addEventListener("abort", () => reject(signal!.reason)));
      }
      if (gone && path.includes(there)) return new Response(null, { status: 404 });
    };
    if (how === "before") {
      gone = false;
      hold();
    }
    moves.press("Send as new artifact");
    await held;
    if (how === "stopped") moves.stop();
    await moves.until({ at: "link", link: { state: "not-sent", notSent: 1 } as never });
    expect(moves.text()).toContain(again + "1 version from This Mac is not on Acme yet.");
    expect(moves.button("Send again")).toBeUndefined();
    expect(writes.length > 0).toBe(how !== "before");
    expect(writes.filter(path => path.includes(there))).toEqual([]);
    expect(await linkIn(slug)).toMatchObject({ there, state: "not-sent" });
    await moves.end();
  }
});

it("keeps the refusal of a later version when a new artifact has taken the place of the old one", async () => {
  const { moves, there, go, shown } = await drawn("gone-there", true);
  go();
  await shown;
  let writes = 0;
  intercept = (path, method) => path.includes(there) ? new Response(null, { status: 404 })
    : isWrite(path, method) && ++writes === 2 ? Response.json({ error: "Not today" }, { status: 422 }) : undefined;
  moves.press("Send as new artifact");
  await moves.until({ at: "problem", ending: { is: "refused", version: 2 } as never });
  expect(moves.button("Send again")).toBeTruthy();
});

it("compares an artifact that is gone only in its window", async () => {
  const gone = await make(1), other = await make(1), moves = open();
  const link = (here: string, state: string) => ({ link: { here, baseUrl: home, accountId: place.accountId, there: "there-" + here, pair: { here: "a", there: "b" }, state, maySend: true } });
  await writeFile(join(library, "links.json"), JSON.stringify([link(gone, "gone-there"), link(other, "same")]));
  await moves.look();
  expect(asked.some(path => path.includes("there-" + other))).toBe(true);
  expect(asked.some(path => path.includes("there-" + gone))).toBe(false);
  // Its reader asks for this.
  await moves.look(gone);
  expect(asked.some(path => path.includes("there-" + gone))).toBe(false);
  expect(moves.words()[gone]).toMatchObject({ state: "gone-there" });
  await moves.show(gone);
  expect(asked.some(path => path.includes("there-" + gone))).toBe(true);
});

it("says that an artifact is there again when the window finds it, until the next press", async () => {
  const { moves, slug, go, shown } = await drawn("gone-there", false);
  expect(moves.text()).not.toContain(again);
  go();
  await shown;
  expect(moves.text()).toContain(again);
  moves.close();
  await moves.show(slug);
  expect(moves.text()).not.toContain(again);
  await moves.end();
  const other = await drawn("gone-there", false);
  other.go();
  await other.shown;
  other.moves.press("Send 1 version");
  await other.moves.until({ at: "link", link: { state: "same" } as never });
  expect(other.moves.text()).not.toContain(again);
});

it("does not wait at a new start for an answer that comes late, and keeps the file that was put back", async () => {
  const slug = await make(1), moves = open(), path = join(library, "links.json");
  moves.start();
  let hold!: () => void, answer!: (late: Response) => void;
  const held = new Promise<void>(done => { hold = done; }), late = new Promise<Response>(done => { answer = done; });
  // It takes no notice of its signal.
  intercept = (path, method) => { if (isWrite(path, method)) { hold(); return late; } };
  await moves.show(slug);
  moves.begin("new", undefined, "acme");
  await held;
  moves.libraryStopped();
  intercept = () => new Response(null, { status: 503 });
  await writeFile(path, JSON.stringify([{ link: { here: slug, baseUrl: home, accountId: place.accountId, there: "x", pair: { here: "a", there: "b" }, state: "newer-there" } }]));
  moves.start();
  await moves.show(slug);
  expect(moves.view()).toMatchObject({ at: "link", link: { state: "newer-there" } });
  answer(Response.json({ slug: "late", versionId: "late" }, { status: 201 }));
  await new Promise(done => setTimeout(done, 100));
  await moves.end();
  expect(JSON.parse(await readFile(path, "utf8"))[0].link).toMatchObject({ there: "x", pair: { here: "a", there: "b" } });
});

it("does not say how a Send as a new artifact ended while the server has not answered", async () => {
  for (const arrives of [true, false]) {
    const { moves, there, go, shown } = await drawn("gone-there", true), through = remote;
    go();
    await shown;
    let lost = false;
    const cut = () => { throw new TypeError("Connection lost"); };
    intercept = (path, method) => {
      if (path.includes(there)) return new Response(null, { status: 404 });
      if (lost) cut();
      if (method !== "POST" || path !== "/api/v1/publications") return;
      lost = true;
      if (!arrives) cut();
    };
    remote = async (input, init) => { const answer = await through(input, init); return lost ? cut() : answer; };
    moves.press("Send as new artifact");
    await moves.until({ at: "link", link: { state: "gone-there", notChecked: "offline" } as never });
    expect(moves.view()!.ending).toBeUndefined();
    expect(moves.text()).toContain("Acme did not answer.");
    expect(moves.text()).not.toMatch(/Nothing|not sent|was sent|were sent|same newest/i);
    expect(moves.button("Send as new artifact")).toBeUndefined();
    remote = through;
    lost = false;
    intercept = path => path.includes(there) ? new Response(null, { status: 404 }) : undefined;
    moves.press("Check again");
    if (arrives) await moves.until({ at: "link", link: { state: "not-sent", notSent: 1 } as never });
    else {
      await vi.waitFor(() => expect(moves.button("Send as new artifact")).toBeTruthy());
      expect(moves.button("Disconnect")).toBeTruthy();
    }
    expect(moves.text()).not.toContain(again);
    await moves.end();
  }
});

/** An artifact that was sent, with a newer version there, and its window. */
async function newerThere(moves: ReturnType<typeof open>, slug: string) {
  await moves.show(slug);
  moves.begin("new", undefined, "acme");
  await moves.until({ at: "link", link: { state: "same" } as never });
  await add(moves.there()!.there, (path, init) => remote(home + path, init));
  await moves.compare();
  await moves.until({ press: { move: "get", state: "newer-there", place: "acme" }, comparing: false });
}
const countHere = async (slug: string) => (await (await local(`/api/v1/artifacts/${slug}/versions`)).json()).versions.length;

it("gets the newest version of the server, and nothing without the press", async () => {
  const moves = open(), slug = await make(1);
  await newerThere(moves, slug);
  expect(moves.text()).toContain("Acme has a newer version. Only the newest one comes.");
  // A button that was drawn for something else gets nothing.
  moves.begin("get", "same", "acme");
  moves.begin("get", "newer-there", "other");
  expect(await countHere(slug)).toBe(1);
  moves.press("Get newest version");
  expect(moves.view()).toMatchObject({ at: "run", move: "get" });
  expect(moves.text()).toContain("Getting the newest version");
  expect(moves.text()).toContain("You can close this message. The transfer goes on while Reslope is open.");
  expect(moves.words()[slug]).toEqual({ server: "Acme", move: "get", n: 1, total: 1 });
  await moves.until({ at: "link", ending: { is: "got" }, link: { state: "same" } as never });
  expect(moves.text()).toContain("The newest version is on This Mac.");
  expect(moves.text()).not.toContain("Both have the same");
  expect(await countHere(slug)).toBe(2);
  moves.close();
  await moves.show(slug);
  expect(moves.view()!.ending).toBeUndefined();
});

it("replaces nothing when the artifact changed here before a Get", async () => {
  const moves = open(), slug = await make(1);
  await newerThere(moves, slug);
  await add(slug);
  moves.press("Get newest version");
  await moves.until({ at: "link", ending: { is: "changed-here" }, link: { state: "both-changed" } as never });
  expect(moves.text()).toContain("Nothing was replaced.");
  expect(await countHere(slug)).toBe(2);
});

it("says why a Get did not work, and gets it with the next press", async () => {
  const moves = open(), slug = await make(1), plain = local;
  await newerThere(moves, slug);
  const refuse = (status: number, error: string): typeof fetch => async (path, init) => isWrite(String(path), init?.method ?? "GET") ? Response.json({ error }, { status }) : plain(path, init);
  local = refuse(507, "No space left");
  moves.press("Get newest version");
  await moves.until({ at: "problem", move: "get", ending: { is: "refused" } as never });
  expect(moves.text()).toContain("This Mac did not take the new version");
  expect(moves.text()).toContain("Nothing was changed on This Mac.");
  local = refuse(500, "Broken");
  moves.press("Get again");
  await moves.until({ at: "problem", ending: { is: "library" } });
  local = plain;
  moves.press("Try again");
  await moves.until({ at: "link", press: { move: "get", state: "newer-there", place: "acme" } });
  // The server's answer is cut off.
  intercept = path => path.includes("/download?") ? new Response("PK") : undefined;
  moves.press("Get newest version");
  await moves.until({ at: "problem", ending: { is: "failed" } });
  expect(moves.text()).toContain("The answer from Acme was cut off");
  expect(await countHere(slug)).toBe(1);
  intercept = () => {};
  moves.press("Try again");
  await moves.until({ at: "link", ending: { is: "got" } });
});

it("stops a Get, and changes nothing here", async () => {
  const moves = open(), slug = await make(1);
  await newerThere(moves, slug);
  let hold!: () => void;
  const held = new Promise<void>(done => { hold = done; }), { there } = moves.there()!;
  intercept = (path, _method, signal) => {
    if (!path.startsWith(`/api/v1/artifacts/${there}/versions`)) return;
    hold();
    return new Promise((_, reject) => signal!.addEventListener("abort", () => reject(signal!.reason)));
  };
  moves.press("Get newest version");
  await held;
  intercept = () => {};
  moves.stop();
  await moves.until({ at: "link", ending: { is: "stopped" } as never, link: { state: "newer-there" } as never });
  expect(moves.text()).toContain("Stopped. Nothing was changed.");
  expect(await countHere(slug)).toBe(1);
});

/** The same with a change on each side. */
async function bothChanged(moves: ReturnType<typeof open>, slug: string) {
  await newerThere(moves, slug);
  await add(slug);
  await moves.compare();
  await moves.until({ press: { move: "take", state: "both-changed", place: "acme", seen: expect.any(String) as never }, comparing: false });
}
const countThere = async (moves: ReturnType<typeof open>) => (await (await remote(`${home}/api/v1/artifacts/${moves.there()!.there}/versions`)).json()).versions.length;

it("brings theirs here after it has saved mine as an artifact of its own", async () => {
  const moves = open(), slug = await make(1);
  await bothChanged(moves, slug);
  expect(moves.text()).toContain("Which one do you want as the newest on both?");
  moves.press("Take theirs");
  expect(moves.text()).toContain("Saving your version");
  await moves.until({ at: "link", ending: { is: "taken", title: "Plan (my version)" }, link: { state: "same" } as never });
  expect(moves.text()).toContain("Your version is saved as “Plan (my version)”, a separate private artifact on This Mac.");
  expect(await countHere(slug)).toBe(3);
  expect(await countHere(moves.saved()!)).toBe(1);
  expect(moves.button("Open your version")).toBeTruthy();
});

it("puts mine on top of theirs there", async () => {
  const moves = open(), slug = await make(1);
  await bothChanged(moves, slug);
  moves.press("Keep mine");
  await moves.until({ at: "link", link: { state: "same" } as never });
  expect(moves.view()!.ending).toBeUndefined();
  expect([await countHere(slug), await countThere(moves)]).toEqual([2, 3]);
  expect(moves.saved()).toBeUndefined();
});

it.each(["Keep mine", "Take theirs"])("changes nothing with “%s” for a version of the server that the person did not see", async choice => {
  const moves = open(), slug = await make(1);
  await bothChanged(moves, slug);
  const { press } = moves.view()!;
  await add(moves.there()!.there, (path, init) => remote(home + path, init));
  moves.press(choice);
  await moves.until({ at: "link", ending: { is: "moved-on" }, link: { state: "both-changed" } as never });
  expect(moves.text()).toContain("Acme got another version while you were choosing. Nothing was changed.");
  expect([await countHere(slug), await countThere(moves)]).toEqual([2, 3]);
  expect(moves.saved()).toBeUndefined();
  // The old button, which can still be on its way, starts nothing.
  moves.begin("take", press!.state, "acme", press!.seen);
  expect(moves.view()!.at).toBe("link");
  await moves.until({ press: { move: "take" } as never });
  moves.press(choice);
  await moves.until({ at: "link", link: { state: "same" } as never });
});

it("offers only theirs when the account may not change it there", async () => {
  const moves = open(), slug = await make(1);
  await bothChanged(moves, slug);
  const { there } = moves.there()!;
  intercept = async (path, method) => {
    if (method !== "GET" || !path.startsWith(`/api/v1/artifacts/${there}?`)) return;
    const site = await (await remote(home + path)).json();
    return Response.json({ ...site, permissions: { ...site.permissions, canEditContent: false } });
  };
  await moves.compare();
  await moves.until({ link: { maySend: false } as never, comparing: false });
  expect(moves.text()).not.toContain("Which one do you want");
  expect(moves.text()).toContain("You can open it on Acme, but not change it there.");
  expect(moves.text()).toContain("It comes to This Mac. Yours is saved first, as a separate private artifact on This Mac.");
  expect(moves.button("Keep mine")).toBeUndefined();
  const { press } = moves.view()!;
  moves.begin("keep", press!.state, "acme", press!.seen);
  expect(moves.view()!.at).toBe("link");
  expect(moves.button("Take theirs")).toBeTruthy();
});

it("shows both sides again after a choice that did not work, and saves mine only once", async () => {
  const moves = open(), slug = await make(1), plain = local;
  await bothChanged(moves, slug);
  let writes = 0;
  local = async (path, init) => isWrite(String(path), init?.method ?? "GET") && ++writes > 1 ? Response.json({ error: "No space left" }, { status: 507 }) : plain(path, init);
  moves.press("Take theirs");
  await moves.until({ at: "problem", move: "take" });
  expect(moves.text()).toContain("Your artifact was not changed.");
  expect(moves.button("Get again")).toBeUndefined();
  expect(await countHere(slug)).toBe(2);
  const saved = moves.saved();
  expect(saved).toBeTruthy();
  local = plain;
  moves.press("Choose again");
  await moves.until({ at: "link", comparing: false, link: { state: "both-changed" } as never });
  moves.press("Take theirs");
  await moves.until({ at: "link", ending: { is: "taken" } as never });
  expect(moves.saved()).toBe(saved);
  expect(await countHere(slug)).toBe(3);
});

it("offers the two choices only with the facts of the version that they are about", async () => {
  const moves = open(), slug = await make(1);
  await bothChanged(moves, slug);
  const { there } = moves.there()!, first = moves.view()!.press!.seen;
  await add(there, (path, init) => remote(home + path, init));
  intercept = path => path.includes("activity=1") ? new Response(null, { status: 503 }) : undefined;
  await moves.compare();
  expect(moves.view()).toMatchObject({ at: "link", link: { state: "both-changed" }, comparing: false });
  expect([moves.button("Keep mine"), moves.button("Take theirs"), moves.view()!.press, moves.view()!.there]).toEqual([undefined, undefined, undefined, undefined]);
  intercept = () => {};
  moves.press("Check again");
  await moves.until({ press: { move: "take", seen: expect.not.stringMatching(first!) as never } as never });
  expect(moves.button("Keep mine")).toBeTruthy();
});

it.each(["Keep mine", "Send 2 versions"])("shows that the artifact is gone when that happens during “%s”, and does not offer to send it again", async label => {
  const moves = open(), slug = await make(1);
  if (label === "Keep mine") await bothChanged(moves, slug);
  else {
    await moves.show(slug);
    moves.press("Send to Acme");
    await moves.until({ at: "link", link: { state: "same" } as never });
    await add(slug);
  }
  await add(slug);
  await moves.compare();
  await moves.until({ versions: 3, comparing: false, press: { move: label === "Keep mine" ? "take" : "send" } as never });
  const { there } = moves.there()!;
  let writes = 0;
  intercept = (path, method) => {
    if (isWrite(path, method)) writes++;
    return writes && path.includes(there) ? Response.json({ error: "Not found" }, { status: 404 }) : undefined;
  };
  moves.press(label);
  await moves.until({ at: "link", link: { state: "gone-there" } as never });
  expect(moves.button("Send again")).toBeUndefined();
  expect(moves.button("Send as new artifact")).toBeTruthy();
  expect(moves.button("Disconnect")).toBeTruthy();
});

it("shows that the artifact is gone also when a later comparison finds it after a refusal", async () => {
  const moves = open(0), slug = await make(1);
  await bothChanged(moves, slug);
  intercept = (path, method) => isWrite(path, method) ? Response.json({ error: "Not allowed" }, { status: 422 }) : undefined;
  moves.press("Keep mine");
  await moves.until({ at: "problem", ending: { is: "refused" } as never });
  const { there } = moves.there()!;
  intercept = path => path.includes(there) ? new Response(null, { status: 404 }) : undefined;
  await moves.look(slug);
  expect(moves.view()).toMatchObject({ at: "link", link: { state: "gone-there" } });
});

it("names the saved version only after a Take that has saved it", async () => {
  const moves = open(), slug = await make(1);
  await bothChanged(moves, slug);
  moves.press("Take theirs");
  await moves.until({ at: "link", ending: { is: "taken" } as never });
  const old = moves.saved();
  await add(moves.there()!.there, (path, init) => remote(home + path, init));
  await add(slug);
  await moves.compare();
  await moves.until({ press: { move: "take" } as never });
  const { state, place: account, seen } = moves.view()!.press!;
  // The Keep arrives there, but its answer does not, and nothing after it.
  const plain = remote;
  let silent = false;
  remote = async (path, init) => {
    const answer = silent ? undefined : await plain(path, init);
    silent ||= isWrite(String(path).slice(home.length), init?.method ?? "GET");
    if (silent) throw new TypeError("Connection lost");
    return answer!;
  };
  moves.press("Keep mine");
  await moves.until({ at: "link", link: { notChecked: "offline" } as never });
  remote = plain;
  moves.begin("take", state, account, seen);
  await moves.until({ at: "link", link: { state: "same" } as never });
  expect(moves.saved()).toBe(old);
  expect(moves.view()!.ending).toBeUndefined();
  expect(moves.text()).toContain("Both have the same newest version.");
});

it("does not say that nothing was changed when Keep mine had already sent a version", async () => {
  const moves = open(), slug = await make(1);
  await bothChanged(moves, slug);
  await add(slug);
  await moves.compare();
  await moves.until({ versions: 3, comparing: false });
  const { there } = moves.there()!;
  let writes = 0;
  intercept = async (path, method) => {
    if (isWrite(path, method) && ++writes === 2) await add(there, (path, init) => remote(home + path, init));
  };
  moves.press("Keep mine");
  await moves.until({ at: "link", ending: { is: "moved-on" } as never });
  // The first version from here is there too, between the two of the other person.
  expect(await countThere(moves)).toBe(4);
  expect(moves.text()).not.toContain("Nothing was changed");
  expect(moves.text()).toContain("Acme got another version.");
});

/** The server refuses the first write to it after this many, as too large, and each one after that with the same content. */
function refuseAfter(count: number, status = 413) {
  let writes = 0;
  intercept = (path, method) => isWrite(path, method) && writes++ >= count ? Response.json({ error: "Too large" }, { status }) : undefined;
}

it.each([[0, "Nothing was sent."], [1, "Version 1 is there."]])("skips only the version that was too large, after %i others", async (count, there) => {
  const moves = open(), slug = await make(3);
  await moves.show(slug);
  refuseAfter(count);
  moves.press("Send to Acme");
  await moves.until({ at: "problem", ending: { is: "refused", version: count + 1, skip: { id: expect.any(String) } } as never });
  expect(moves.text()).toContain(there);
  expect(moves.text()).toContain(`You can skip version ${count + 1}. It stays on This Mac, and the newest version on Acme will still be complete.`);
  intercept = () => {};
  // Only the version that the button named.
  moves.skip(moves.view()!.press!.state, "acme", "other");
  expect(moves.view()!.at).toBe("problem");
  moves.press(`Skip version ${count + 1}`);
  await moves.until({ at: "link", link: { state: "same" } as never });
  expect(await countThere(moves)).toBe(2);
  expect(await countHere(slug)).toBe(3);
});

it("names the next oversized Office version after skipping the first one", async () => {
  const moves = open(), slug = await make(3);
  await moves.show(slug);
  intercept = (path, method) => {
    if (isWrite(path, method)) throw Object.assign(new UploadProblem("refused", "Too large"), {
      reason: "too-large", office: { name: "notes.docx", size: 25e6, limit: 24e6 },
    });
  };
  moves.press("Send to Acme");
  await moves.until({ at: "problem", ending: { is: "too-large" } as never });
  moves.press("Skip version 1");
  await moves.until({ at: "problem", ending: { is: "too-large" } as never });
  expect(moves.text()).toContain("You can skip version 2.");
  expect(moves.button("Skip version 2")).toBeTruthy();
});

it("shows that the artifact is gone when a skip finds it so, with what the person can do then", async () => {
  const moves = open(), slug = await make(3);
  await moves.show(slug);
  refuseAfter(1);
  moves.press("Send to Acme");
  await moves.until({ at: "problem", ending: { version: 2, skip: { id: expect.any(String) } } as never });
  const { link: { there } } = JSON.parse(await readFile(join(library, "links.json"), "utf8"))[0];
  let writes = 0;
  intercept = (path, method) => {
    if (isWrite(path, method)) writes++;
    return path.startsWith("/api/v1/artifacts/" + there) ? Response.json({ error: "Not found" }, { status: 404 }) : undefined;
  };
  moves.press("Skip version 2");
  await moves.until({ at: "link", link: { state: "gone-there", there: true } as never });
  expect(moves.text()).toContain("It was deleted on Acme, or you lost access to it.");
  expect([moves.button("Send as new artifact"), moves.button("Disconnect")].every(Boolean)).toBe(true);
  expect(writes).toBe(0);
});

it("does not say which versions are there after one was skipped", async () => {
  const moves = open(), slug = await make(4);
  await moves.show(slug);
  refuseAfter(1);
  moves.press("Send to Acme");
  await moves.until({ at: "problem" });
  refuseAfter(0);
  moves.press("Skip version 2");
  await moves.until({ at: "problem", ending: { version: 3, first: false } as never });
  expect(moves.text()).toContain("The versions that were sent before it are there.");
});

it.each([["the newest version", 1, 413, "Make a smaller version. Then you can skip this one."], ["a server without space", 2, 507, ""]])("offers no skip for %s", async (_, versions, status, says) => {
  const moves = open(), slug = await make(versions);
  await moves.show(slug);
  refuseAfter(0, status);
  moves.press("Send to Acme");
  await moves.until({ at: "problem", ending: { is: "refused" } as never });
  expect(moves.text()).not.toContain("Skip version");
  expect(moves.text()).toContain(says);
  expect(moves.button("Send again")).toBeTruthy();
});

it("skips a refused version after Keep mine, for the version of the server that the person chose about", async () => {
  const moves = open(), slug = await make(1);
  await bothChanged(moves, slug);
  await add(slug);
  await moves.compare();
  await moves.until({ versions: 3, comparing: false });
  refuseAfter(0);
  moves.press("Keep mine");
  await moves.until({ at: "problem", move: "keep", ending: { skip: { id: expect.any(String) } } as never });
  intercept = () => {};
  moves.press("Skip version 2");
  await moves.until({ at: "link", link: { state: "same" } as never });
  expect([await countHere(slug), await countThere(moves)]).toEqual([3, 3]);
});

/** The window above the page of the server, about an artifact that only the server has. */
async function atServer(moves: ReturnType<typeof open>, there: string, ready = async () => true) {
  await moves.showThere("acme", there, ready);
  return JSON.stringify(["get", home, there]);
}
const onServer: typeof fetch = (path, init) => remote(home + path, init);
const listHere = async () => (await createLinks(library, local, () => remote)).list();

it("gets an artifact of the server for the first time, and is about the artifact here from then on", async () => {
  const moves = open(), there = await make(3, undefined, onServer);
  await atServer(moves, there);
  expect(moves.view()).toMatchObject({ at: "get", title: "Plan", server: "Acme", press: { move: "first-get", place: "acme" } });
  expect(moves.text()).toContain("Get “Plan” to This Mac");
  expect(moves.text()).toContain("Only the newest version comes");
  expect(moves.wordsThere(place)).toEqual({});
  // Only with the account of this page.
  moves.begin("first-get", undefined, "other");
  moves.begin("get", "newer-there", "acme");
  expect(moves.view()!.at).toBe("get");
  moves.press("Get to This Mac");
  expect(moves.view()).toMatchObject({ at: "run", move: "first-get" });
  expect(moves.wordsThere(place)).toEqual({ [there]: { server: "Acme", move: "first-get", n: 1, total: 1 } });
  expect(moves.words()).toEqual({});
  await moves.until({ at: "link", ending: { is: "got" }, link: { state: "same" } as never });
  const [link] = await listHere();
  expect(moves.here()).toBe(link.here);
  expect(await countHere(link.here)).toBe(1);
  expect(moves.text()).toContain("The newest version is on This Mac.");
  expect(moves.button("Open on This Mac")).toBeTruthy();
  expect(moves.wordsThere(place)).toEqual({ [there]: { server: "Acme", state: "same", maySend: true } });
  // Another account on this server hears nothing of it.
  expect(moves.wordsThere({ ...place, accountId: "second" })).toEqual({});
  expect(JSON.stringify(moves.wordsThere(place))).not.toMatch(new RegExp([place.accountId, home, link.here].join("|")));
  moves.close();
  await atServer(moves, there);
  expect(moves.view()).toMatchObject({ at: "link", onServer: true, link: { state: "same" } });
});

it.each([
  ["offline", () => { throw new RequestError({ ok: false, reason: "offline" }); }, "Acme did not answer", "Try again"],
  ["busy", () => new Response(null, { status: 429 }), "Acme is busy", "Try again"],
  ["signed-out", () => new Response(null, { status: 401 }), "You are signed out of Acme", "Sign in to Acme"],
])("says why the first Get did not reach the server: %s", async (why, answer, title, label) => {
  const moves = open(), there = await make(1, undefined, onServer);
  await atServer(moves, there);
  intercept = answer;
  moves.press("Get to This Mac");
  await moves.until({ at: "problem", ending: { is: "away", why } as never });
  expect(moves.text()).toContain(title);
  expect(moves.text()).toContain("The artifact is not on This Mac yet.");
  expect(moves.button(label)).toBeTruthy();
  // The link has no artifact here yet, so no page gets to hear of it.
  expect([moves.words(), moves.wordsThere(place)]).toEqual([{}, {}]);
  intercept = () => {};
  moves.begin("first-get", undefined, "acme");
  await moves.until({ at: "link", ending: { is: "got" } });
  expect(await listHere()).toHaveLength(1);
});

it("does not start a first Get before the person has read what comes", async () => {
  const moves = open(), there = await make(1, undefined, onServer);
  intercept = () => new Response(null, { status: 429 });
  await atServer(moves, there);
  expect(moves.view()).toMatchObject({ at: "problem", title: "", ending: { is: "away", why: "busy" } });
  intercept = () => {};
  moves.press("Try again");
  await moves.until({ at: "get", title: "Plan" });
  expect(await listHere()).toEqual([]);
});

it("says that the artifact cannot be opened there any more", async () => {
  const moves = open(), there = await make(1, undefined, onServer);
  await atServer(moves, there);
  intercept = () => new Response(null, { status: 404 });
  moves.press("Get to This Mac");
  await moves.until({ at: "problem", ending: { is: "gone" } });
  expect(moves.text()).toContain("You cannot open it on Acme any more");
});

it("tells the library's failure from the server's in a first Get", async () => {
  const moves = open(), there = await make(1, undefined, onServer), plain = local;
  const refuse = (status: number, error: string): typeof fetch => async (path, init) => isWrite(String(path), init?.method ?? "GET") ? Response.json({ error }, { status }) : plain(path, init);
  await atServer(moves, there);
  local = refuse(507, "No space left");
  moves.press("Get to This Mac");
  await moves.until({ at: "problem", ending: { is: "refused" } as never });
  expect(moves.text()).toContain("This Mac did not take the artifact");
  local = refuse(500, "Broken");
  moves.press("Get again");
  await moves.until({ at: "problem", ending: { is: "library" } });
  local = plain;
  moves.press("Try again");
  await moves.until({ at: "get" });
  moves.press("Get to This Mac");
  await moves.until({ at: "link", ending: { is: "got" } });
  expect(await listHere()).toHaveLength(1);
});

it("stops a first Get and makes nothing here", async () => {
  const moves = open(), there = await make(1, undefined, onServer);
  await atServer(moves, there);
  let hold!: () => void;
  const held = new Promise<void>(done => { hold = done; });
  intercept = (path, _method, signal) => {
    if (!path.includes("/versions")) return;
    hold();
    return new Promise((_, reject) => signal!.addEventListener("abort", () => reject(signal!.reason)));
  };
  moves.press("Get to This Mac");
  await held;
  intercept = () => {};
  moves.stop();
  await moves.until({ at: "get", ending: { is: "stopped" } as never });
  expect(moves.text()).toContain("Stopped. Nothing was changed.");
  expect(moves.button("Get to This Mac")).toBeTruthy();
  expect(await listHere()).toEqual([]);
});

it("opens the existing local copy when the account that got it is gone", async () => {
  const moves = open(), there = await make(1, undefined, onServer);
  await atServer(moves, there);
  moves.press("Get to This Mac");
  await moves.until({ at: "link", ending: { is: "got" } });
  const [link] = await listHere();
  places = [{ ...place, id: "second", accountId: "second", account: "billing@acme.com" }];
  await moves.showThere("second", there, async () => true);
  expect(moves.button("Open on This Mac")).toBeTruthy();
  expect(moves.here()).toBe(link.here);
});

it("names the account that has the artifact here, and goes on after an unfinished Get of another one", async () => {
  const moves = open(), there = await make(1, undefined, onServer), second = { ...place, id: "second", accountId: "second", account: "billing@acme.com" };
  places = [place, second];
  await atServer(moves, there);
  // This one gets no further than to a link without an artifact here.
  intercept = () => { throw new RequestError({ ok: false, reason: "offline" }); };
  moves.press("Get to This Mac");
  await moves.until({ at: "problem" });
  intercept = () => {};
  await moves.showThere("second", there, async () => true);
  moves.press("Get to This Mac");
  await moves.until({ at: "link", ending: { is: "got" } });
  await atServer(moves, there);
  expect(moves.view()).toMatchObject({ at: "problem", ending: { is: "other-account", account: "billing@acme.com" } });
  expect(moves.wordsThere(place)).toEqual({});
  moves.press("Use billing@acme.com");
  await moves.until({ at: "link", account: "billing@acme.com" });
  expect(await listHere()).toHaveLength(1);
});

it("keeps the window open while the library starts for it, and says when it does not", async () => {
  const moves = open(), there = await make(1, undefined, onServer);
  let runs!: (up: boolean) => void;
  const shown = atServer(moves, there, () => new Promise(done => { runs = done; }));
  expect(moves.view()).toMatchObject({ at: "loading" });
  moves.start();
  expect(moves.view()).toMatchObject({ at: "loading" });
  runs(true);
  await shown;
  expect(moves.view()).toMatchObject({ at: "get", title: "Plan" });
  moves.libraryStopped();
  expect(moves.view()).toBeNull();
  await atServer(moves, there, async () => false);
  expect(moves.view()).toMatchObject({ at: "problem", ending: { is: "library" } });
});

it.each(["arrives", "fails"])("keeps a first Get to the account that began it, also when it %s", async how => {
  const moves = open(), there = await make(1, undefined, onServer);
  places = [place, { ...place, id: "second", accountId: "second", account: "billing@acme.com" }];
  let go!: () => void, held!: () => void;
  const waits = new Promise<void>(done => { held = done; }), free = new Promise<void>(done => { go = done; });
  await atServer(moves, there);
  intercept = async path => {
    if (!path.includes("/versions")) return;
    held();
    await free;
    if (how === "fails") throw new RequestError({ ok: false, reason: "offline" });
  };
  moves.press("Get to This Mac");
  await waits;
  moves.close();
  const look = () => moves.showThere("second", there, async () => true);
  await look();
  // Neither the running Get nor a second one.
  expect(moves.view()).toMatchObject({ at: "problem", account: "billing@acme.com", ending: { is: "other-gets", account: "maya@acme.com" } });
  expect(moves.text()).toContain("maya@acme.com is getting it now.");
  moves.stop();
  moves.begin("first-get", undefined, "second");
  expect(moves.view()!.at).toBe("problem");
  go();
  if (how === "arrives") await moves.until({ at: "problem", account: "billing@acme.com", ending: { is: "other-account", account: "maya@acme.com" } });
  else await moves.until({ at: "get", account: "billing@acme.com" });
  expect(moves.here()).toBeUndefined();
  expect(moves.view()!.ending?.is).not.toBe("away");
  expect((await listHere()).filter(({ here }) => here)).toHaveLength(how === "arrives" ? 1 : 0);
});

const newerHere = "This Mac got a newer version, so nothing was sent. Look at what goes now, then send again.";
it("does not start a first Send with a version that the person has not seen", async () => {
  const moves = open(), slug = await make(1);
  await moves.show(slug);
  await add(slug);
  moves.press("Send to Acme");
  await moves.until({ at: "choose", ending: { is: "newer-here" }, versions: 2 });
  expect(moves.text()).toContain(newerHere);
  expect(moves.text()).toContain("All 2 versions go to Acme");
  expect(asked.filter(path => /publications|uploads/.test(path))).toEqual([]);
  moves.press("Send to Acme");
  await moves.until({ at: "link", link: { state: "same" } as never });
  expect(await countThere(moves)).toBe(2);
});

it("does not send a version that the person has not seen", async () => {
  const moves = open(), slug = await make(1);
  await moves.show(slug);
  moves.press("Send to Acme");
  await moves.until({ at: "link", link: { state: "same" } as never });
  await add(slug);
  await moves.compare();
  await moves.until({ comparing: false, link: { notSent: 1 } as never });
  await add(slug);
  moves.press("Send 1 version");
  await moves.until({ at: "link", ending: { is: "newer-here" }, versions: 3 });
  expect(moves.text()).toContain(newerHere);
  expect(await countThere(moves)).toBe(1);
  moves.press("Send 2 versions");
  await moves.until({ at: "link", link: { state: "same" } as never });
  expect(await countThere(moves)).toBe(3);
});

it.each(["Keep mine", "Take theirs"])("changes nothing with “%s” when a version came here that the person has not seen", async choice => {
  const moves = open(), slug = await make(1);
  await bothChanged(moves, slug);
  await add(slug);
  moves.press(choice);
  await moves.until({ at: "link", ending: { is: choice === "Keep mine" ? "newer-here" : "changed-here" }, versions: 3 });
  expect([await countHere(slug), await countThere(moves), moves.saved()]).toEqual([3, 2, undefined]);
  await moves.until({ press: { move: "take" } as never });
  expect(moves.text()).toContain(choice === "Keep mine" ? "This Mac got a newer version, so nothing was sent. Look at both, then choose again." : "Nothing was replaced.");
  moves.press(choice);
  await moves.until({ at: "link", link: { state: "same" } as never });
});

it("does not send again after a refusal with a version that came since", async () => {
  const moves = open(), slug = await make(1);
  await moves.show(slug);
  intercept = (path, method) => isWrite(path, method) ? Response.json({ error: "Not today" }, { status: 422 }) : undefined;
  moves.press("Send to Acme");
  await moves.until({ at: "problem" });
  intercept = () => {};
  await add(slug);
  moves.press("Send again");
  await moves.until({ ending: { is: "newer-here" }, versions: 2 });
});

it("offers Get when the last kept version has arrived below a newer one of somebody else", async () => {
  const moves = open(), slug = await make(1);
  await bothChanged(moves, slug);
  const { there } = moves.there()!, plain = remote;
  // The Keep arrives, but its answer does not.
  let silent = false;
  remote = async (path, init) => {
    const answer = silent ? undefined : await plain(path, init);
    silent ||= isWrite(String(path).slice(home.length), init?.method ?? "GET");
    if (silent) throw new TypeError("Connection lost");
    return answer!;
  };
  const { press } = moves.view()!;
  moves.press("Keep mine");
  await moves.until({ at: "link", link: { notChecked: "offline" } as never });
  remote = plain;
  await add(there, (path, init) => remote(home + path, init));
  moves.begin("keep", press!.state, "acme", press!.seen);
  await moves.until({ at: "link", link: { state: "newer-there", notChecked: undefined } as never });
  expect(moves.view()!.ending).toBeUndefined();
  expect(moves.button("Get newest version")).toBeTruthy();
  moves.press("Get newest version");
  await moves.until({ at: "link", ending: { is: "got" } });
  expect(await countThere(moves)).toBe(4);
});
