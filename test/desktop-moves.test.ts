import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, expect, it, onTestFinished, vi } from "vitest";
import { RequestError } from "@reslope/connections/requests";
import { translatorFor } from "@reslope/contracts/i18n";
import { uploadBrowser } from "@reslope/ui/upload/browser-uploads";
import { pickedFiles } from "@reslope/ui/upload/core/files";
import { createUploads, type Published } from "@reslope/ui/upload/core/publish";
import { createLinks } from "../apps/desktop/src/links";
import { createMoves, type MoveView, type Place } from "../apps/desktop/src/links/moves";
import { home, member, separateAccounts } from "./fixtures/agent-account";
import { uploadApi } from "./fixtures/upload-api";

separateAccounts();
const api = uploadApi();
let library: string, local: typeof fetch, place: Place, places: Place[], intercept: (path: string, method: string, signal?: AbortSignal | null) => unknown;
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

function open(rest?: number) {
  const server = () => async (address: string, init?: RequestInit) => {
    const path = address.slice(home.length);
    asked.push(path);
    const instead = await intercept(path, init?.method ?? "GET", init?.signal);
    if (instead instanceof Response) return instead;
    init?.signal?.throwIfAborted();
    return remote(address, init);
  };
  const moves = createMoves({ open: () => createLinks(library, (path, init) => local(path, init), server), library: (path, init) => local(path, init), server, places: async () => places, changed: () => {}, rest });
  return { ...moves, until: (what: Partial<MoveView>) => vi.waitFor(() => expect(moves.view()).toMatchObject(what), 5000) };
}
/** An artifact on this computer with this many versions. */
async function make(count: number) {
  const uploads = createUploads({ ...uploadBrowser(local), wait: async () => {} }, translatorFor("en"));
  let last: Published | undefined;
  for (let n = 1; n <= count; n++) {
    last = await uploads.publish({ content: pickedFiles([new File([`<title>Plan</title>${n}`], "plan.html")]), version: last && { slug: last.slug, expected: last.versionId } }) as Published;
  }
  return last!.slug;
}
const isWrite = (path: string, method: string) => method === "POST" && /publications|\/versions|uploads$/.test(path);

it("asks where to send, sends every version and says that both are the same", async () => {
  const moves = open(), slug = await make(3);
  await moves.show(slug);
  expect(moves.view()).toEqual({ title: "Plan", versions: 3, at: "choose", places: [{ id: "acme", server: "Acme", account: "maya@acme.com", signedIn: true }], press: { move: "new" } });
  expect(asked).toEqual([]);
  moves.send("new", undefined, "other");
  expect(moves.view()!.at).toBe("choose");
  moves.send("new", undefined, "acme");
  expect(moves.view()).toMatchObject({ at: "run", server: "Acme", total: 3 });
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
  moves.send("new", undefined, "acme");
  await held;
  moves.close();
  expect(moves.view()).toBeNull();
  expect(moves.words()[slug]).toEqual({ server: "Acme", n: 2, total: 3 });
  await moves.show(slug);
  expect(moves.view()).toMatchObject({ at: "run", n: 2, total: 3 });
  // A second press sends nothing twice.
  moves.send("new", undefined, "acme");
  moves.stop();
  await moves.until({ at: "link", ending: { is: "stopped", n: 1, total: 3, first: true }, link: { state: "not-sent", notSent: 2 } as never });
  intercept = () => {};
  moves.send("send", "not-sent");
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
  moves.send("new", undefined, "acme");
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
  moves.send("new", undefined, "acme");
  await moves.until({ at: "problem", ending: { is: "refused", reason: "The file is too large", version: 2, first: true } });
  await moves.compare();
  expect(moves.view()).toMatchObject({ at: "link", link: { state: "not-sent", notSent: 2 } });
});

it("tells the library's own failure from the server's", async () => {
  const moves = open(), slug = await make(1), works = local;
  await moves.show(slug);
  local = async () => { throw new RequestError({ ok: false, reason: "signed-out" }); };
  moves.send("new", undefined, "acme");
  await moves.until({ at: "problem", ending: { is: "library" } });
  local = works;
  moves.close();
  await moves.show(slug);
  intercept = () => { throw new RequestError({ ok: false, reason: "signed-out" }); };
  moves.send("new", undefined, "acme");
  await moves.until({ at: "link", link: { notChecked: "signed-out" } as never });
});

it("only says that it cannot read the links, and reads them once the file is back", async () => {
  const slug = await make(1), moves = open();
  await writeFile(join(library, "links.json"), "{");
  await moves.show(slug);
  expect(moves.view()).toEqual({ title: "", versions: 0, at: "problem", ending: { is: "file" } });
  expect(moves.words()).toEqual({});
  moves.send("new", undefined, "acme");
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

it("starts from the first version again when the server has none of them", async () => {
  const slug = await make(2), moves = open();
  await writeFile(join(library, "links.json"), JSON.stringify([{ link: { here: slug, baseUrl: home, accountId: place.accountId, state: "not-sent", notSent: 2 } }]));
  await moves.show(slug);
  expect(moves.view()).toMatchObject({ at: "link", link: { state: "not-sent", there: false } });
  moves.send("new", "not-sent");
  await moves.until({ at: "link", link: { state: "same", there: true } as never });
  const { versions } = await (await remote(`/api/v1/artifacts/${moves.there()!.there}/versions`)).json();
  expect(versions).toHaveLength(2);
});

it("compares a link again only after a rest", async () => {
  const slug = await make(1), moves = open(60_000);
  await moves.show(slug);
  moves.send("new", undefined, "acme");
  await moves.until({ at: "link", link: { state: "same" } as never });
  await moves.look();
  asked = [];
  await moves.look();
  expect(asked).toEqual([]);
});

/** The window of an artifact that is on both sides, with the state that was known last, while the comparison waits for `go`. */
async function drawn(state: "gone-there" | "not-sent", gone: boolean) {
  const slug = await make(2), first = open(), path = join(library, "links.json");
  intercept = () => {};
  await rm(path, { force: true });
  await first.show(slug);
  first.send("new", undefined, "acme");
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
  return { moves, slug, go, shown, writes, press: moves.view()!.press! };
}

it("never adds to the old artifact when the button said a new one", async () => {
  for (const late of [true, false]) {
    const { moves, slug, go, shown, writes, press } = await drawn("gone-there", false);
    expect(press).toEqual({ move: "new", state: "gone-there" });
    // The comparison finds the old one again, before the press or while the press waits for it.
    if (late) { go(); await shown; moves.send(press.move, press.state); }
    else { moves.send(press.move, press.state); go(); await shown; }
    await moves.until({ at: "link", link: { state: "not-sent" } as never });
    expect(writes).toEqual([]);
    expect((await linkIn(slug)).state).toBe("not-sent");
    await moves.end();
  }
});

it("never makes a new artifact when the button said more versions", async () => {
  for (const late of [true, false]) {
    const { moves, go, shown, writes, press } = await drawn("not-sent", true);
    expect(press).toEqual({ move: "send", state: "not-sent" });
    if (late) { go(); await shown; moves.send(press.move, press.state); }
    else { moves.send(press.move, press.state); go(); await shown; }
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
  moves.send("new", undefined, "acme");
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
