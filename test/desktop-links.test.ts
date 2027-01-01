import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { unzipSync } from "fflate";
import { beforeEach, expect, it, onTestFinished, vi } from "vitest";
import { RequestError } from "@reslope/connections/requests";
import { translatorFor } from "@reslope/contracts/i18n";
import { uploadBrowser } from "@reslope/ui/upload/browser-uploads";
import { pickedFiles, pickedFolder, type Picked } from "@reslope/ui/upload/core/files";
import { createUploads, type Published, type Upload } from "@reslope/ui/upload/core/publish";
import { rbacQuery } from "@/lib/db";
import { __resetRateLimitForTests } from "@/lib/ratelimit";
import { createLinks } from "../apps/desktop/src/links";
import { home, member, separateAccounts } from "./fixtures/agent-account";
import { isPost, uploadApi } from "./fixtures/upload-api";
import { makeZip } from "./helpers";

separateAccounts();
const api = uploadApi();
let local: typeof fetch, remote: typeof fetch, accountId: string, library: string;
beforeEach(async () => {
  api.reset();
  const directory = await mkdtemp(join(tmpdir(), "links-"));
  library = directory;
  onTestFinished(() => rm(directory, { recursive: true, force: true }));
  const person = await member(), owner = await member();
  accountId = person.id;
  const as = ({ headers }: typeof person): typeof fetch => (input, init) =>
    api.handle(new Request(new URL(String(input), home), { ...init, headers: { ...headers, ...init?.headers } }));
  local = as(owner);
  remote = as(person);
});
const key = (here: string) => ({ here, accountId, baseUrl: home });
const open = () => createLinks(library, local, account => {
  expect(account).toMatchObject({ accountId, baseUrl: home });
  return remote;
});
const artifact = (slug: string) => "/api/v1/artifacts/" + slug;
const reader = (slug: string) => artifact(slug) + "?view=metadata&controls=reader";
const history = async (slug: string, ask = remote) => (await (await ask(artifact(slug) + "/versions")).json()).versions;
async function publish(content: Picked, previous?: Published, capabilities?: object, ask = local): Promise<Published> {
  const upload: Upload = { content, capabilities, version: previous && { slug: previous.slug, expected: previous.versionId } };
  const result = await createUploads({ ...uploadBrowser(ask), wait: async () => {} }, translatorFor("en")).publish(upload);
  if (result && "slug" in result) return result;
  const status = async () => (await ask("/api/v1/uploads/" + result!.job)).json();
  let job = await status();
  while (job.status === "queued" || job.status === "processing") job = await status();
  expect(job.status).toBe("completed");
  return job.result;
}

const file = (name: string, data: string | Uint8Array) => new File([typeof data === "string" ? data : new Uint8Array(data)], name);
const page = (text: string) => pickedFiles([file("report.html", "<title>" + text + "</title>")]);
const tree = (contents: Record<string, string>, directories: string[] = []) =>
  pickedFolder(Object.entries(contents).map(([path, body]) => ({ path: "site/" + path, file: file(path.split("/").pop()!, body) })),
    directories.map(path => "site/" + path));
const caps = { db: { rules: [{ path: "votes", write: "admin" }] } };
const archive = (body: string) => pickedFiles([file("site.zip", makeZip({ "index.html": body, "x/y.txt": "y" }))]);
const cases: [string, Picked, object?][] = [
  ["page", page("Report")],
  ["markdown", pickedFiles([file("notes.md", "# N")])],
  ["PDF", pickedFiles([file("a b.pdf", "%PDF-1.7\nMap")])],
  ["Office", pickedFiles([file("doc.docx", "PK\x03\x04 stations")])],
  ["image", pickedFiles([file("p.svg", "<svg xmlns='http://www.w3.org/2000/svg'/>")])],
  ["folder", tree({ "index.html": "F", "css/a.css": "a{}" })],
  ["hidden files and empty directory", tree({ ".env.example": "x", "node_modules/a/i.js": "1" }, ["empty"])],
  ["folder without index", tree({ "a.txt": "a", "b/c.txt": "c" })],
  ["manifest", tree({ "index.html": "F", "reslope.json": JSON.stringify({ name: "Board", capabilities: caps }) })],
  ["archive", archive("Z")],
  ["wrapped archive", pickedFiles([file("site.zip", makeZip({ "top/index.html": "Z", "top/y.txt": "y" }))])],
  ["loose files", pickedFiles([file("a.html", "A"), file("b.txt", "b")])],
  ["declared capabilities", page("C"), caps],
  ["old site", { ...tree({ "start.html": "Old", "a.js": "1" }), folder: { directories: [], site: true } }],
];

async function contents(ask: typeof fetch, slug: string) {
  const { kind, title } = await (await ask(reader(slug))).json();
  const versions = [];
  for (const { id, entry, capabilities, packageMeta } of await history(slug, ask)) {
    const bytes = await (await ask(artifact(slug) + "/download?version=" + id)).arrayBuffer();
    const files = packageMeta?.archive ? new Uint8Array(bytes) : unzipSync(new Uint8Array(bytes));
    if (kind === "document") Reflect.deleteProperty(files, "index.html");
    versions.push({ entry, capabilities, packageMeta, files });
  }
  return { kind, title, versions };
}
it.each(cases)("preserves %s on creation and replacement", async (_, content, capabilities) => {
  const first = await publish(content, undefined, capabilities);
  await publish(content, first, capabilities ? {} : undefined);
  const links = await open(), link = (await links.firstSend(key(first.slug)))!;
  expect(link).toMatchObject({ state: "same", maySend: true });
  expect(await contents(remote, link.there!)).toEqual(await contents(local, first.slug));
  expect(await (await remote(reader(link.there!))).json()).toMatchObject({ details: { visibility: "private" } });
});

async function change(slug: string, method: string, path: string, data: object) {
  const result = await local(artifact(slug) + path, { method, headers: { "content-type": "application/json" }, body: JSON.stringify(data) });
  expect(result.status).toBe(200);
}
it.each([
  ["page", page, "before"], ["page", page, "after"],
  ["archive", archive, "before"], ["archive", archive, "after"],
] as const)("survives a restart $2 each request for $0", async (_, content, when) => {
  const first = await publish(content("First"));
  const second = await publish(content("Second"), first);
  await publish(content("Third"), second);
  await change(first.slug, "PUT", "/description", { description: "Only once" });
  await change(first.slug, "PUT", "/tags", { tags: ["example"] });
  const original = await contents(local, first.slug), target = key(first.slug);
  const directory = library, here = local, there = remote;
  let count = 0;
  async function attempt(cut?: number, after = false) {
    __resetRateLimitForTests();
    library = join(directory, String(cut) + after);
    const start = (await api.publishedTitles()).length;
    let n = 0, libraryFailure: RequestError | undefined;
    const interrupt = (ask: typeof fetch, server: boolean): typeof fetch => async (input, init) => {
      expect(String(input).startsWith(server ? home + "/api/v1/" : "/api/v1/")).toBe(true);
      expect(init?.credentials).not.toBe("omit");
      const i = ++n;
      const lost = () => {
        const failure = new RequestError({ ok: false, reason: "offline" }, !!init?.method);
        if (!server) libraryFailure = failure;
        throw failure;
      };
      if (cut && (i > cut || i === cut && !after)) return lost();
      const answer = await ask(input, init);
      if (i === cut) return lost();
      return answer;
    };
    local = interrupt(here, false);
    remote = interrupt(there, true);
    const links = await open();
    await links.firstSend(target).catch(error => { expect(error).toBe(libraryFailure); });
    local = here;
    remote = there;
    if (!cut) count = n;
    else expect(n).toBeGreaterThanOrEqual(cut);
    const restarted = await open();
    const link = (await (restarted.list(first.slug)[0]?.pair ? restarted.send(target) : restarted.firstSend(target)))!;
    expect(link.state, "cut " + cut + " after " + after).toBe("same");
    expect((await api.publishedTitles()).length).toBe(start + 1);
    expect(await contents(there, link.there!)).toEqual(original);
    expect(await (await there(reader(link.there!))).json()).toMatchObject({
      description: "Only once", details: { visibility: "private", tags: ["example"] },
    });
  }
  await attempt();
  expect(count).toBeGreaterThan(5);
  for (let i = 1; i <= count; i++) await attempt(i, when === "after");
});

async function pair() {
  const first = await publish(page("One")), target = key(first.slug), links = await open();
  const link = (await links.firstSend(target))!;
  const other = { slug: link.there!, versionId: link.pair!.there };
  return { first, other, links, target };
}

it("lists cached links and checks both histories, including a restored library", async () => {
  const { first, other, links, target } = await pair();
  const next = await publish(page("Two"), first);
  await publish(page("Three"), next);
  const checked = await links.check(target);
  expect(checked).toMatchObject({ state: "not-sent", notSent: 2, checkedAt: expect.any(Number) });
  api.reset();
  const restarted = await open();
  expect(restarted.list(first.slug)).toEqual([checked]);
  expect(api.log).toHaveLength(0);
  api.refuse(x => x.path === artifact(first.slug) + "/versions", 200, { versions: [{ id: next.versionId }] });
  expect(await restarted.send(target)).toMatchObject({ state: "unknown-here" });
  await publish(page("Theirs"), other, undefined, remote);
  expect(await restarted.send(target)).toMatchObject({ state: "both-changed" });
  expect(await history(other.slug)).toHaveLength(2);
  await restarted.splitOff(target);
  expect((await open()).list(first.slug)).toEqual([]);
  expect(await history(first.slug, local)).toHaveLength(3);
  expect(await history(other.slug)).toHaveLength(2);
});

it("leaves server-only changes and read-only copies alone", async () => {
  const { first, other, links, target } = await pair();
  const metadata = await (await remote(reader(other.slug))).json();
  api.refuse(x => x.path === artifact(other.slug), 200, { ...metadata, permissions: { canEditContent: false } });
  expect(await links.check(target)).toMatchObject({ state: "same", maySend: false });
  await publish(page("Theirs"), other, undefined, remote);
  expect(await links.send(target)).toMatchObject({ state: "newer-there" });
  expect(await history(first.slug, local)).toHaveLength(1);
  expect(await history(other.slug)).toHaveLength(2);
});

it.each([403, 404])("keeps a link after a %i and only replaces it on explicit first Send", async status => {
  const { links, target, other } = await pair();
  api.refuse(x => x.path === artifact(other.slug), status, {}, 2);
  expect(await links.send(target)).toMatchObject({ state: "gone-there", maySend: false });
  expect((await open()).list(target.here)).toHaveLength(1);
  const replacement = (await links.firstSend(target))!;
  expect(replacement.there).not.toBe(other.slug);
  expect(links.list(target.here)).toEqual([replacement]);
});

it.each(["offline", "busy", "signed-out"] as const)("remembers a failed check (%s) beside the last state", async reason => {
  const { links, target } = await pair();
  remote = async () => { throw new RequestError({ ok: false, reason, retryAfter: 30 }); };
  const checked = await links.check(target);
  expect(checked).toMatchObject({ state: "same", notChecked: reason });
  expect((await open()).list(target.here)).toEqual([checked]);
});

it("joins duplicate sends, stops between versions and resumes from the saved pair without changing metadata", async () => {
  const { links, first, other, target } = await pair();
  await change(first.slug, "PATCH", "", { title: "Renamed here" });
  await change(first.slug, "PUT", "/tags", { tags: ["changed"] });
  await change(first.slug, "PUT", "/description", { description: "New" });
  const second = await publish(page("Two"), first);
  await publish(page("Three"), second);
  const stop = new AbortController(), seen: number[][] = [];
  const sending = links.send(target, { signal: stop.signal, progress(n, m) {
    seen.push([n, m]);
    if (n === 2) stop.abort();
  } });
  expect(links.send(target)).toBe(sending);
  await expect(sending).rejects.toMatchObject({ name: "AbortError" });
  expect(seen).toEqual([[1, 2], [2, 2]]);
  expect(await history(other.slug)).toHaveLength(2);
  const resumed = await open();
  expect(resumed.list(target.here)[0]).toMatchObject({ pair: { here: second.versionId }, notSent: 1 });
  expect(await resumed.send(target)).toMatchObject({ state: "same" });
  expect(await history(other.slug)).toHaveLength(3);
  expect(await (await remote(reader(other.slug))).json()).toMatchObject({ title: "One", description: null, details: { tags: [] } });
});

it.each([413, 507])("names the refused version (%i) and goes no further", async status => {
  const { links, first, other, target } = await pair();
  await publish(page("Three"), await publish(page("Two"), first));
  api.refuse(isPost(artifact(other.slug) + "/versions"), status, { error: "Insufficient space" });
  await expect(links.send(target)).rejects.toMatchObject({ version: 2, message: "Insufficient space" });
  expect(await history(other.slug)).toHaveLength(1);
  expect((await open()).list(first.slug)[0].pair?.here).toBe(first.versionId);
});

it("never rebases a move across an explicit conflict, even when the new bytes match", async () => {
  const { links, first, other, target } = await pair();
  await publish(page("Two"), first);
  const paused = api.hold(isPost(artifact(other.slug) + "/versions"));
  const sending = links.send(target);
  await paused.arrived;
  await publish(page("Two"), other, undefined, remote);
  paused.release();
  expect(await sending).toMatchObject({ state: "both-changed" });
  expect(await (await open()).check(target)).toMatchObject({ state: "both-changed" });
  expect(await history(other.slug)).toHaveLength(2);
});

it.each(["different bytes", "different capabilities", "not adjacent"])("does not accept a false match after a lost answer (%s)", async difference => {
  const { links, first, other, target } = await pair();
  const next = await publish(page("Next"), first);
  const there = remote;
  let lost = false;
  remote = async (url, init) => {
    if (lost) throw new RequestError({ ok: false, reason: "offline" });
    if (init?.method === "POST") {
      lost = true;
      if (difference === "not adjacent") await there(url, init);
      throw new RequestError({ ok: false, reason: "offline" }, true);
    }
    return there(url, init);
  };
  await links.send(target);
  remote = there;
  const [{ id }] = await history(other.slug);
  await publish(page(difference === "different bytes" ? "Else" : "Next"), { slug: other.slug, versionId: id },
    difference === "different capabilities" ? caps : undefined, remote);
  // Next to its parent it is ours, also below somebody else's version with the same bytes.
  const arrived = difference === "not adjacent";
  expect(await (await open()).send(target)).toMatchObject(arrived
    ? { state: "newer-there", pair: { here: next.versionId, there: id } }
    : { state: "both-changed", pair: { here: first.versionId } });
});

it("does not lose another link during a simultaneous save or store the session", async () => {
  const a = await publish(page("A")), b = await publish(page("B")), links = await open();
  await Promise.all([links.firstSend(key(a.slug)), links.firstSend(key(b.slug))]);
  const reopened = await open();
  expect([a, b].map(item => reopened.list(item.slug)[0].state)).toEqual(["same", "same"]);
  expect(await readFile(join(library, "links.json"), "utf8")).not.toMatch(/cookie|token|authorization/i);
});

it("can settle a lost first answer by checking alone, even when the title has since changed", async () => {
  const first = await publish(page("One")), target = key(first.slug), there = remote;
  let offline = false;
  remote = async (url, init) => {
    if (!offline) {
      const result = await there(url, init);
      if (init?.method !== "POST") return result;
      offline = true;
    }
    throw new RequestError({ ok: false, reason: "offline" }, true);
  };
  await (await open()).firstSend(target);
  await change(first.slug, "PATCH", "", { title: "Different now" });
  remote = there;
  api.reset();
  const link = (await (await open()).check(target))!;
  expect(link).toMatchObject({ state: "same", pair: { here: first.versionId } });
  expect(api.log.every(x => x.method === "GET")).toBe(true);
  expect(await api.publishedTitles()).toHaveLength(2);
});

it("checks the immediate successor after a lost version answer without another POST", async () => {
  const { first, links, other, target } = await pair();
  const next = await publish(page("Next"), first);
  api.reset();
  api.loseAnswer(isPost(artifact(other.slug) + "/versions"));
  expect(await links.send(target)).toMatchObject({ state: "same", pair: { here: next.versionId } });
  expect(api.count(isPost(artifact(other.slug) + "/versions"))).toBe(1);
  expect(await history(other.slug)).toHaveLength(2);
});

it("refuses to send across an account change or a missing local artifact", async () => {
  const { first, links, target } = await pair();
  api.reset();
  await expect(links.send({ ...target, accountId: "another" })).rejects.toMatchObject({ code: "wrong-account" });
  expect(api.log).toHaveLength(0);
  api.refuse(x => x.path === artifact(first.slug) + "/versions", 404);
  expect(await links.send(target)).toMatchObject({ state: "unknown-here" });
  expect(api.log.every(x => x.method === "GET")).toBe(true);
});

it("takes an edited archive from its files and keeps the original bytes of its earlier version", async () => {
  const first = await publish(archive("<title>Before</title>"));
  await change(first.slug, "POST", "/edit", { path: "index.html", content: "<title>After</title>", expected_version: first.versionId });
  const link = (await (await open()).firstSend(key(first.slug)))!;
  expect(await contents(remote, link.there!)).toEqual(await contents(local, first.slug));
});

it("does not accept a matching write by someone else after the session ended before sending", async () => {
  const { links, first, other, target } = await pair(), there = remote;
  await publish(page("Next"), first);
  remote = async (url, init) => {
    if (init?.method === "POST") throw new RequestError({ ok: false, reason: "signed-out" });
    return there(url, init);
  };
  expect(await links.send(target)).toMatchObject({ notChecked: "signed-out" });
  remote = there;
  await publish(page("Next"), other, undefined, remote);
  expect(await (await open()).check(target)).toMatchObject({ state: "both-changed" });
});

it("runs a Send queued behind Check and a split queued behind Send exactly once", async () => {
  const { first, links, other, target } = await pair();
  await publish(page("Second"), first);
  const paused = api.hold(x => x.path === artifact(other.slug));
  const checking = links.check(target);
  await paused.arrived;
  const sending = links.send(target), duplicate = links.send(target);
  const splitting = links.splitOff(target);
  paused.release();
  expect(duplicate).toBe(sending);
  expect(await checking).toMatchObject({ state: "not-sent" });
  expect(await sending).toMatchObject({ state: "same" });
  expect(await splitting).toBeUndefined();
  expect(await history(other.slug)).toHaveLength(2);
  expect((await open()).list(first.slug)).toEqual([]);
});

it("still splits after the preceding Send fails", async () => {
  const { first, links, other, target } = await pair();
  await publish(page("Second"), first);
  api.refuse(isPost(artifact(other.slug) + "/versions"), 413);
  const result = await Promise.allSettled([links.send(target), links.splitOff(target)]);
  expect(result.map(item => item.status)).toEqual(["rejected", "fulfilled"]);
  expect(links.list(first.slug)).toHaveLength(0);
});

it.each([["page", "report.html", "<title>Large</title>"], ["PDF", "map.pdf", "%PDF-1.7\nMap"]])(
  "stages a 19 MiB %s on first Send and accepts smaller versions afterwards", async (_, name, start) => {
    const data = start.padEnd(19 * 1024 * 1024);
    const first = await publish(pickedFiles([file(name, data)]));
    // A normal web upload still fits in one multipart request.
    expect(api.count(isPost("/api/v1/artifacts"))).toBe(1);
    const small = pickedFiles([file(name, start)]);
    const second = await publish(small, first);
    api.reset();
    const target = key(first.slug), links = await open();
    const link = (await links.firstSend(target))!;
    expect(link.state).toBe("same");
    expect(api.count(isPost("/api/v1/uploads"))).toBe(name === "map.pdf" ? 1 : 2);
    expect(await (await remote(reader(link.there!))).json()).toMatchObject({ details: { visibility: "private" } });
    const [, oldest] = await history(link.there!);
    const answer = await remote(artifact(link.there!) + "/download?version=" + oldest.id);
    const downloaded = unzipSync(new Uint8Array(await answer.arrayBuffer()));
    expect(new TextDecoder().decode(downloaded[name === "map.pdf" ? name : "index.html"]) === data).toBe(true);
    await publish(small, second);
    expect(await (await open()).send(target)).toMatchObject({ state: "same" });
    expect(await history(link.there!)).toHaveLength(3);
  });

const largeOffice = (size = 22 * 1024 * 1024) => pickedFiles([file("notes.docx", "PK\x03\x04".padEnd(size))]);
const isInstance = (x: { path: string }) => x.path === "/api/v1/instance";

it.each(["Send", "Get"])("takes an Office file of 22 MB on first %s", async move => {
  const [from, to] = move === "Send" ? [local, remote] : [remote, local];
  const { slug } = await publish(largeOffice(), undefined, undefined, from);
  const links = await open(), link = await (move === "Send" ? links.firstSend(key(slug)) : links.firstGet(source(slug)));
  expect(link).toMatchObject({ state: "same" });
  const copy = move === "Send" ? link!.there! : link!.here;
  const { visibility } = await (await to(artifact(copy) + "/sharing")).json();
  expect(visibility).toBe("private");
  const sent = await to(artifact(copy) + "/export").then(answer => answer.arrayBuffer());
  expect(unzipSync(new Uint8Array(sent))["original/notes.docx"].length).toBe(22 * 1024 * 1024);
});

it.each([["Send", "an older"], ["Get", "an older"], ["Send", "this"], ["Get", "this"]])("names the oversized Office file on first %s and the maximum of %s server", async (move, server) => {
  // The first copy goes in with a request of 24 MB in all, so this is as large as it can be.
  const old = server === "an older", size = old ? 22 * 1024 * 1024 : 24 * 1024 * 1024 - 2048;
  const first = await publish(largeOffice(size), undefined, undefined, move === "Send" ? local : remote);
  api.reset();
  if (old) api.refuse(isInstance, 200, { features: [] });
  const links = await open(), refusal = await (move === "Send" ? links.firstSend(key(first.slug)) : links.firstGet(source(first.slug))).catch(error => error);
  expect(refusal).toMatchObject({
    kind: "refused", reason: "too-large", version: 1, office: { name: "notes.docx", size },
    message: expect.stringMatching(/notes\.docx is too large to copy.*maximum/i),
  });
  // The window shows this number, so it must be the one of this server.
  const { limit } = refusal.office;
  expect(refusal.message).toContain(limit + " bytes");
  expect(limit > 22 * 1024 * 1024).toBe(!old);
  expect(api.count(isPost("/api/v1/publications"))).toBe(0);
});

it.each(["signed-out", "offline"] as const)("throws a local %s without changing the last server check", async reason => {
  const { links, target } = await pair();
  api.refuse(x => x.path === artifact(links.list(target.here)[0].there!), 429);
  const previous = await links.check(target);
  expect(previous).toMatchObject({ notChecked: "busy" });
  const failure = new RequestError({ ok: false, reason });
  local = async () => { throw failure; };
  await expect((await open()).send(target)).rejects.toBe(failure);
  expect((await open()).list(target.here)).toEqual([previous]);
});

it.each(["{}", "null", "[{}]", "[null]", "{"])("rejects a malformed links file and leaves it intact (%s)", async text => {
  const path = join(library, "links.json");
  await writeFile(path, text);
  await expect(open()).rejects.toThrow();
  expect(await readFile(path, "utf8")).toBe(text);
});

it("preserves a failed server check if the library stops during a download", async () => {
  const { links, target, first, other } = await pair();
  await publish(page("New"), first);
  api.refuse(x => x.path === artifact(other.slug), 429);
  const previous = await links.check(target);
  api.refuse(x => x.path === artifact(first.slug) + "/download", 503);
  await expect(links.send(target)).rejects.toMatchObject({ status: 503 });
  expect((await open()).list(target.here)).toEqual([previous]);
});

it("does not send private edits to an old artifact when access returns after gone-there", async () => {
  const { links, first, target, other } = await pair();
  await publish(page("Private draft"), first);
  api.refuse(x => x.path === artifact(other.slug), 403);
  expect((await links.check(target))?.state).toBe("gone-there");
  api.reset();
  expect(await links.firstSend(target)).toMatchObject({ state: "not-sent", there: other.slug });
  expect(api.log.every(x => x.method === "GET")).toBe(true);
  expect(await history(other.slug)).toHaveLength(1);
});

it.each([
  ["page", "send"], ["page", "check then firstSend"],
  ["folder", "send"], ["folder", "check then firstSend"],
])("protects the old %s after an interrupted replacement and restart with %s", async (kind, move) => {
  const content = kind === "page" ? page : (title: string) => tree({ "index.html": title, "file.txt": title });
  const first = await publish(content("Public")), target = key(first.slug), links = await open();
  const slug = (await links.firstSend(target))!.there!, original = await history(slug);
  await publish(content("Private"), first);
  api.refuse(x => x.path === artifact(slug), 404, {}, 2);
  expect((await links.check(target))?.state).toBe("gone-there");
  const there = remote, stop = new AbortController();
  remote = async (input, init) => {
    if (String(input).endsWith("/publications")) stop.abort();
    stop.signal.throwIfAborted();
    return there(input, init);
  };
  await expect(links.firstSend(target, { signal: stop.signal })).rejects.toMatchObject({ name: "AbortError" });
  remote = there;
  api.reset();
  const restarted = await open();
  expect(restarted.list(first.slug)[0]).toMatchObject({ state: "gone-there", there: slug });
  if (move !== "send") await restarted.check(target);
  const result = move === "send" ? await restarted.send(target) : await restarted.firstSend(target);
  expect(api.log.every(x => x.method === "GET")).toBe(true);
  expect(await history(slug)).toEqual(original);
  expect(result).toMatchObject({ state: "not-sent", notSent: 1, there: slug });
});

it.each(["while reading", "before creating", "after a refusal"])("leaves the old artifact alone when a replacement of a link last seen as not-sent ends %s", async when => {
  const { first, links, target, other } = await pair();
  await publish(page("Private"), first);
  expect((await links.check(target))?.state).toBe("not-sent");
  api.refuse(x => x.path === artifact(other.slug), 404);
  if (when === "after a refusal") api.refuse(isPost("/api/v1/publications"), 413);
  const here = local, there = remote, stop = new AbortController();
  const until = (ask: typeof local, part: string): typeof local => async (input, init) => {
    if (String(input).includes(part)) stop.abort();
    stop.signal.throwIfAborted();
    return ask(input, init);
  };
  if (when === "while reading") local = until(here, "/download");
  if (when === "before creating") remote = until(there, "/publications");
  await expect((await open()).firstSend(target, { signal: stop.signal })).rejects.toThrow();
  local = here;
  remote = there;
  api.reset();
  const restarted = await open();
  expect(restarted.list(first.slug)[0]).toMatchObject({ state: "gone-there", there: other.slug });
  expect(await restarted.send(target)).toMatchObject({ state: "not-sent", there: other.slug });
  expect(await history(other.slug)).toHaveLength(1);
});

it.each([
  ["the request is lost", false, "not-sent", true],
  ["the answer is lost", true, "not-sent", true],
  ["the request is lost", false, "gone-there", true],
  ["the request never starts", false, "not-sent", false],
] as const)("leaves the old artifact alone when %s for its replacement (landed: %s, last seen as %s)", async (_, lands, seen, unconfirmed) => {
  const { first, links, target, other } = await pair(), there = remote;
  await publish(page("Private"), first);
  const gone = () => api.refuse(x => x.path === artifact(other.slug), 404);
  if (seen === "gone-there") gone();
  expect((await links.check(target))?.state).toBe(seen);
  gone();
  remote = async (input, init) => {
    if (init?.method !== "POST" || !String(input).endsWith("/publications")) return there(input, init);
    if (lands) await there(input, init);
    throw new RequestError({ ok: false, reason: "offline" }, unconfirmed);
  };
  const stopped = await (await open()).firstSend(target);
  remote = there;
  expect(stopped).toMatchObject({ state: "gone-there", there: other.slug, notChecked: "offline" });
  const restarted = await open();
  expect(restarted.list(first.slug)).toEqual([stopped]);
  await restarted.send(target);
  expect(await history(other.slug)).toHaveLength(1);
  const again = (await restarted.firstSend(target))!;
  expect(await api.publishedTitles()).toHaveLength(lands ? 3 : 2);
  if (!lands) return;
  // The landed copy is found again, and the remaining version goes there.
  expect(again.there).not.toBe(other.slug);
  expect(await restarted.send(target)).toMatchObject({ state: "same", there: again.there });
});

it.each(["page", "folder"].flatMap(kind => ["/operations/", "/artifacts/"].flatMap(part =>
  ["offline", 507].map(failure => [kind, part, failure] as const))))(
"leaves the old artifact alone when a second try to replace a %s fails at %s (%s)", async (kind, part, failure) => {
  const content = (text: string) => kind === "page" ? page(text) : site(text), there = remote;
  const first = await publish(content("One")), target = key(first.slug), links = await open();
  const other = { slug: (await links.firstSend(target))!.there! };
  await publish(content("Private"), first);
  expect((await links.check(target))?.state).toBe("not-sent");
  api.refuse(x => x.path === artifact(other.slug), 404);
  const lost = new RequestError({ ok: false, reason: "offline" }, true);
  remote = async (input, init) => {
    if (init?.method === "POST" && String(input).endsWith("/publications")) throw lost;
    return there(input, init);
  };
  expect(await (await open()).firstSend(target)).toMatchObject({ state: "gone-there", notChecked: "offline" });
  // Access is back, but one request of the second try gets no usable answer.
  let failed = false;
  remote = async (input, init) => {
    if (failed || !String(input).includes(part)) return there(input, init);
    failed = true;
    if (failure === "offline") throw lost;
    return Response.json({ error: "Insufficient space" }, { status: 507 });
  };
  await (await open()).firstSend(target).catch(() => {});
  expect(failed).toBe(true);
  remote = there;
  const links2 = await open();
  expect(links2.list(first.slug)[0].state).toBe("gone-there");
  await links2.send(target);
  expect(await history(other.slug)).toHaveLength(1);
});

it("resumes an interrupted first Send after its first pair is saved", async () => {
  const first = await publish(page("One")), target = key(first.slug);
  await publish(page("Two"), first);
  const stop = new AbortController();
  await expect((await open()).firstSend(target, {
    signal: stop.signal, progress: n => { if (n === 2) stop.abort(); },
  })).rejects.toMatchObject({ name: "AbortError" });
  const links = await open(), [saved] = links.list(first.slug);
  expect(await links.send(target)).toMatchObject({ state: "same", there: saved.there });
  expect(await history(saved.there!)).toHaveLength(2);
});

it("preserves the extra files in a staged version of a single page", async () => {
  const { first, links, target, other } = await pair();
  const content = tree({ "index.html": "<script src='app.js'></script>", "app.js": "alert(1)" });
  await publish({ ...content, folder: { site: true, directories: [] } }, first);
  expect((await contents(local, first.slug)).versions[0].files).toHaveProperty(["app.js"]);
  expect(await links.send(target)).toMatchObject({ state: "same" });
  expect(await contents(remote, other.slug)).toEqual(await contents(local, first.slug));
});

it.each([413, 507])("keeps a gone-there link when its replacement is refused (%i)", async status => {
  const { links, target, other } = await pair();
  api.refuse(x => x.path === artifact(other.slug), 404, {}, 2);
  const old = await links.check(target);
  api.refuse(isPost("/api/v1/publications"), status, { error: "Refused" });
  await expect(links.firstSend(target)).rejects.toMatchObject({ kind: "refused" });
  expect((await open()).list(target.here)).toEqual([{ ...old, checkedAt: expect.any(Number) }]);
});

it("checks the operation when a package job fails after creating its artifact", async () => {
  const first = await publish(archive("Archive")), target = key(first.slug), there = remote;
  remote = async (input, init) => {
    const reply = await there(input, init);
    if (!init?.method && String(input).includes("/uploads/") && (await reply.clone().json()).status === "completed")
      return Response.json({ status: "failed", error: "Could not finish metadata" });
    return reply;
  };
  await expect((await open()).firstSend(target)).rejects.toThrow("Could not finish metadata");
  remote = there;
  expect(await (await open()).firstSend(target)).toMatchObject({ state: "same" });
  expect(await api.publishedTitles()).toHaveLength(2);
  expect(api.count(x => x.path.startsWith("/api/v1/operations/"))).toBe(1);
});

const source = (there: string) => ({ baseUrl: home, accountId, there });
const last = async (slug: string, ask = local) => ({ slug, versionId: (await history(slug, ask))[0].id });
const textOf = async (slug: string, ask = local) => (await (await ask(artifact(slug))).json()).content;

it("gets only the newest version, privately, once, with metadata and declared capabilities", async () => {
  const first = await publish(page("Early"), undefined, undefined, remote);
  const newest = await publish(page("Latest"), first, caps, remote);
  for (const [path, body] of [["tags", { tags: ["travel"] }], ["description", { description: "A journey" }]] as const) {
    expect((await remote(artifact(first.slug) + "/" + path, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(body) })).ok).toBe(true);
  }
  const links = await open(), from = source(first.slug), getting = links.firstGet(from);
  expect(links.firstGet(from)).toBe(getting);
  const link = (await getting)!;
  expect(link).toMatchObject({ state: "same", pair: { there: newest.versionId }, maySend: true });
  expect(await history(link.here, local)).toMatchObject([{ id: link.pair!.here, capabilities: caps }]);
  expect(await textOf(link.here)).toContain("Latest");
  expect(await (await local(reader(link.here))).json()).toMatchObject({
    title: "Early", description: "A journey", details: { tags: ["travel"], visibility: "private" },
  });
  expect((await (await open()).firstGet(from))?.here).toBe(link.here);
  expect(await api.publishedTitles()).toHaveLength(2);
});

it("gets from a read-only account but does not send to it", async () => {
  const owner = remote;
  const first = await publish(page("Public"), undefined, undefined, owner);
  remote = api.visitor();
  const links = await open(), link = (await links.firstGet(source(first.slug)))!;
  expect(link).toMatchObject({ maySend: false, state: "same" });
  await publish(page("Later"), first, undefined, owner);
  expect(await links.get(link)).toMatchObject({ maySend: false, state: "same" });
  expect(await textOf(link.here)).toContain("Later");
  await publish(page("Local"), await last(link.here));
  expect(await links.send(link)).toMatchObject({ maySend: false, state: "not-sent" });
  expect(await history(first.slug, owner)).toHaveLength(2);
});

it("Get adds only the newest remote version and never replaces local changes", async () => {
  const { links, first, target, other } = await pair();
  expect((await links.get(target))?.state).toBe("same");
  const newer = await publish(page("Two"), other, undefined, remote);
  await publish(page("Three"), newer, undefined, remote);
  expect((await links.get(target))?.state).toBe("same");
  expect(await textOf(first.slug)).toContain("Three");
  await publish(page("Mine"), await last(first.slug));
  expect((await links.get(target))?.state).toBe("not-sent");
  expect(await history(first.slug, local)).toHaveLength(3);
});

async function diverge() {
  const pairOf = await pair();
  const { first, links, target, other } = pairOf;
  const mine = await publish(page("My latest"), await publish(page("My draft"), first));
  const theirs = await publish(page("Their latest"), other, undefined, remote);
  const checked = await links.check(target);
  expect(checked).toMatchObject({ state: "both-changed", latestThere: theirs.versionId });
  return { ...pairOf, mine, theirs };
}

async function expectKept(mine: Published, theirs: Published) {
  const versions = await history(theirs.slug);
  const unsent = (await contents(local, mine.slug)).versions.slice(0, -1);
  expect(versions[unsent.length].id).toBe(theirs.versionId);
  expect((await contents(remote, theirs.slug)).versions.slice(0, unsent.length)).toEqual(unsent);
  expect((await open()).list(mine.slug)[0]).toMatchObject({
    state: "same", notSent: 0, pair: { here: mine.versionId, there: versions[0].id },
  });
}

it("refuses a stale choice and keeps all unsent versions above the one I saw", async () => {
  const { links, mine, target, other, theirs } = await diverge();
  const newest = await publish(page("Even newer"), theirs, undefined, remote);
  api.reset();
  expect(await links.keepMine(target, theirs.versionId)).toMatchObject({ state: "both-changed", latestThere: newest.versionId });
  expect(api.log.every(item => item.method === "GET")).toBe(true);
  expect(await links.keepMine(target, newest.versionId)).toMatchObject({ state: "same", pair: { here: mine.versionId } });
  expect(await history(other.slug)).toHaveLength(5);
  await expectKept(mine, newest);
});

it.each([1, 2])("resumes Keep mine after stopping after version %i", async after => {
  const { links, target, mine, theirs } = await diverge();
  const lastMine = await publish(page("Another edit"), mine);
  const stop = new AbortController();
  await expect(links.keepMine(target, theirs.versionId, {
    signal: stop.signal, progress: n => { if (n === after + 1) stop.abort(); },
  })).rejects.toMatchObject({ name: "AbortError" });
  const restarted = await open();
  expect(restarted.list(target.here)[0]).toMatchObject({ state: "not-sent", notSent: 3 - after });
  await restarted.send(target);
  await expectKept(lastMine, theirs);
});

it.each([1, 2])("resumes Keep mine after losing the answer to version %i", async after => {
  const { links, target, mine, theirs } = await diverge();
  const lastMine = await publish(page("Another edit"), mine);
  const post = isPost(artifact(theirs.slug) + "/versions");
  let writes = 0;
  api.loseAnswer(x => post(x) && ++writes === after);
  expect(await links.keepMine(target, theirs.versionId)).toMatchObject({ state: "not-sent", notSent: 3 - after });
  await (await open()).send(target);
  await expectKept(lastMine, theirs);
});

it("stops Keep mine when the server changes after the first version", async () => {
  const { links, target, theirs } = await diverge();
  const there = remote;
  let newer: Published | undefined;
  remote = async (address, init) => {
    const response = await there(address, init);
    if (!newer && init?.method === "POST" && response.ok)
      newer = await publish(page("Unseen"), await response.clone().json(), undefined, there);
    return response;
  };
  const result = await links.keepMine(target, theirs.versionId);
  expect(result).toMatchObject({ state: "both-changed", notSent: 1, latestThere: newer!.versionId });
  expect(await history(theirs.slug)).toHaveLength(4);
  expect(await textOf(theirs.slug, remote)).toContain("Unseen");
});

it.each(["take", "keep"] as const)("can %s when a restored library lacks the pair", async choice => {
  const { first, links, target, other, theirs, mine } = await diverge();
  const versions = (await history(first.slug, local)).slice(0, 2);
  api.refuse(x => x.path === artifact(first.slug) + "/versions", 200, { versions }, 2);
  expect((await links.check(target))?.state).toBe("unknown-here");
  const result = choice === "take" ? await links.takeTheirs(target, theirs.versionId) : await links.keepMine(target, theirs.versionId);
  expect(result?.state).toBe("same");
  if (choice === "take") {
    expect(await textOf(result!.savedHere!)).toContain("My latest");
    expect(await textOf(mine.slug)).toContain("Their latest");
    expect(links.list(result!.savedHere!)).toEqual([]);
  } else {
    expect(await history(other.slug)).toHaveLength(3);
    expect(await textOf(other.slug, remote)).toContain("My latest");
  }
});

it.each([
  ["A".repeat(120), "A".repeat(107)],
  ["A".repeat(106) + "🌊" + "B".repeat(12), "A".repeat(106)],
])("preserves the Take theirs suffix when the title is at the limit (%#)", async (title, prefix) => {
  const { links, first, target, theirs } = await diverge();
  await change(first.slug, "PATCH", "", { title });
  const result = await links.takeTheirs(target, theirs.versionId);
  expect(await (await local(reader(result!.savedHere!))).json()).toMatchObject({ title: prefix + " (my version)" });
  expect(await (await local(reader(first.slug))).json()).toMatchObject({ title });
});

it("stops before changing anything here if the separate copy is refused", async () => {
  const { first, links, target, theirs } = await diverge();
  api.refuse(isPost("/api/v1/publications"), 413, { error: "Too large" });
  await expect(links.takeTheirs(target, theirs.versionId)).rejects.toMatchObject({ kind: "refused" });
  expect(await history(first.slug, local)).toHaveLength(3);
  expect(await textOf(first.slug)).toContain("My latest");
  expect((await open()).list(first.slug)[0].state).toBe("both-changed");
});

it("refuses a missing version endpoint without creating a copy", async () => {
  const first = await publish(page("First"), undefined, undefined, remote);
  api.refuse(x => x.path === artifact(first.slug) + "/versions", 404);
  await expect((await open()).firstGet(source(first.slug))).rejects.toThrow(/read|version/i);
  expect(await api.publishedTitles()).toHaveLength(1);
});

it.each(["firstGet", "get", "takeTheirs", "keepMine"] as const)("restarts %s before and after every request", async move => {
  const here = local, there = remote, root = library;
  let total = 0;
  async function attempt(cut = 0, after = false) {
    __resetRateLimitForTests();
    library = join(root, move + cut + after);
    const before = (await api.publishedTitles()).length;
    const initial = move === "firstGet", take = move === "takeTheirs", keep = move === "keepMine";
    const content = initial || move === "get" ? archive : page;
    const first = await publish(content("Start"), undefined, undefined, there);
    const from = source(first.slug), linked = initial ? undefined : (await (await open()).firstGet(from))!;
    if (take || keep) await publish(content("Mine"), await last(linked!.here));
    const newest = await publish(content("Theirs"), first, undefined, there);
    const run = (links: Awaited<ReturnType<typeof open>>, signal?: AbortSignal) => {
      if (initial) return links.firstGet(from, { signal });
      if (move === "get") return links.get(linked!, { signal });
      return links[move](linked!, newest.versionId, { signal });
    };
    let n = 0;
    const stop = new AbortController();
    function interrupt(ask: typeof fetch): typeof fetch {
      return async (input, init) => {
        expect(init!.signal!.aborted).toBe(stop.signal.aborted);
        const lost = ++n === cut;
        if (lost && !after) stop.abort();
        stop.signal.throwIfAborted();
        const answer = await ask(input, init);
        if (lost) stop.abort();
        stop.signal.throwIfAborted();
        return answer;
      };
    }
    local = interrupt(here);
    remote = interrupt(there);
    const moving = run(await open(), stop.signal);
    if (cut) await expect(moving).rejects.toMatchObject({ name: "AbortError" });
    else { await moving; total = n; }
    local = here;
    remote = there;
    const links = await open(), done = (await run(links))!;
    expect(done.state, move + " " + cut + " " + after).toBe("same");
    expect(links.list(done.here)).toHaveLength(1);
    expect(await history(done.here, here)).toHaveLength(initial ? 1 : take ? 3 : 2);
    expect(await history(first.slug)).toHaveLength(keep ? 3 : 2);
    expect((await api.publishedTitles()).length - before).toBe(take ? 3 : 2);
    if (take) {
      expect(await (await here(reader(done.savedHere!))).json()).toMatchObject({ title: "Start (my version)" });
      expect(await textOf(done.savedHere!)).toContain("Mine");
      expect(await textOf(done.here)).toContain("Theirs");
      expect(links.list(done.savedHere!)).toEqual([]);
    }
  }
  await attempt();
  expect(total).toBeGreaterThan(3);
  for (let cut = 1; cut <= total; cut++) for (const after of [false, true]) await attempt(cut, after);
});

it.each(cases)("gets %s with the same files and capabilities", async (_, content, capabilities) => {
  const first = await publish(content, undefined, capabilities, remote);
  const link = (await (await open()).firstGet(source(first.slug)))!;
  expect(await contents(local, link.here)).toEqual(await contents(remote, first.slug));
});

it("does not retry Keep mine against a server edit made while publishing", async () => {
  const { links, target, theirs } = await diverge();
  const paused = api.hold(isPost(artifact(theirs.slug) + "/versions"));
  const keeping = links.keepMine(target, theirs.versionId);
  await paused.arrived;
  const newer = await publish(page("Newer"), theirs, undefined, remote);
  paused.release();
  expect(await keeping).toMatchObject({ state: "both-changed", latestThere: newer.versionId });
  expect(await history(theirs.slug)).toHaveLength(3);
});

it("throws when the library session ends during Get and settles its lost answer on restart", async () => {
  const { target, first, other } = await pair();
  const newest = await publish(page("Changed"), other, undefined, remote);
  api.refuse(x => x.path === artifact(other.slug), 429);
  expect(await (await open()).check(target)).toMatchObject({ notChecked: "busy" });
  const here = local, ended = new RequestError({ ok: false, reason: "signed-out" }, true);
  local = async (address, init) => {
    const response = await here(address, init);
    if (init?.method === "POST") throw ended;
    return response;
  };
  await expect((await open()).get(target)).rejects.toBe(ended);
  local = here;
  const restarted = await open();
  expect(restarted.list(target.here)[0].notChecked).toBe("busy");
  expect(await restarted.get(target)).toMatchObject({ state: "same", pair: { there: newest.versionId } });
  expect(await history(first.slug, local)).toHaveLength(2);
});

it("does not adopt a matching independent local edit after a confirmed failure to send", async () => {
  const { first, target, other } = await pair();
  await publish(page("Matching"), other, undefined, remote);
  const here = local, failure = new RequestError({ ok: false, reason: "signed-out" });
  local = (input, init) => {
    if (init?.method === "POST") return Promise.reject(failure);
    return here(input, init);
  };
  await expect((await open()).get(target)).rejects.toBe(failure);
  local = here;
  await publish(page("Matching"), first);
  expect(await (await open()).check(target)).toMatchObject({ state: "both-changed" });
});

it("refuses a second account on the same server artifact without making a second local copy", async () => {
  const first = await publish(page("Theirs"), undefined, undefined, remote);
  const links = await open(), from = source(first.slug);
  const get = links.firstGet(from);
  const another = links.firstGet({ ...from, accountId: "second" });
  await get;
  await expect(another).rejects.toMatchObject({ code: "wrong-account" });
  expect(await api.publishedTitles()).toHaveLength(2);
});

it("identifies a local storage refusal and leaves both versions in place", async () => {
  const { links, first, other, target } = await pair();
  await publish(page("Updated"), other, undefined, remote);
  api.refuse(isPost(artifact(first.slug) + "/versions"), 507, { error: "Not enough space" });
  await expect(links.get(target)).rejects.toMatchObject({ kind: "refused", version: 2, message: "Not enough space" });
  expect(await history(first.slug, local)).toHaveLength(1);
  expect(await history(other.slug)).toHaveLength(2);
});

it.each(["metadata", "versions"])("refuses incomplete server %s without creating an artifact", async missing => {
  const first = await publish(page("Server"), undefined, undefined, remote);
  api.refuse(x => x.path === artifact(first.slug) + (missing === "versions" ? "/versions" : ""), 200, {});
  await expect((await open()).firstGet(source(first.slug))).rejects.toThrow(/missing.*(metadata|versions)/i);
  expect(await api.publishedTitles()).toHaveLength(1);
});

it("refreshes a saved gone-there state before Keep mine can send", async () => {
  const { links, target, theirs } = await diverge();
  api.refuse(x => x.path === artifact(theirs.slug), 404);
  expect((await links.check(target))?.state).toBe("gone-there");
  api.reset();
  expect(await (await open()).keepMine(target, theirs.versionId)).toMatchObject({
    state: "both-changed", latestThere: theirs.versionId, notSent: 2,
  });
  expect(api.log.every(x => x.method === "GET")).toBe(true);
  expect(await history(theirs.slug)).toHaveLength(2);
});

it("only reads the server during first Get, Get and Take theirs", async () => {
  const owner = remote;
  const first = await publish(page("One"), undefined, undefined, owner);
  remote = (address, init) => {
    expect(init?.method ?? "GET").toBe("GET");
    return owner(address, init);
  };
  const links = await open(), link = (await links.firstGet(source(first.slug)))!;
  const next = await publish(page("Two"), first, undefined, owner);
  expect((await links.get(link))?.state).toBe("same");
  await publish(page("Local"), await last(link.here));
  const newer = await publish(page("Three"), next, undefined, owner);
  const result = await links.takeTheirs(link, newer.versionId);
  expect(result?.state).toBe("same");
  expect(await textOf(result!.savedHere!)).toContain("Local");
  expect(await textOf(link.here)).toContain("Three");
});

/** The library's answers to matching writes are lost. `land` tells whether it did the work. */
const cutLibrary = (match: RegExp, land: boolean) => {
  const here = local;
  local = async (url, init) => {
    if (init?.method !== "POST" || !match.test(String(url))) return here(url, init);
    if (land) await here(url, init);
    throw new RequestError({ ok: false, reason: "offline" }, true);
  };
  return () => { local = here; };
};
/** The same for the server, for one write. */
const cutServer = (match: RegExp) => {
  const there = remote;
  let lost = false;
  remote = async (url, init) => {
    if (lost) throw new RequestError({ ok: false, reason: "offline" });
    const answer = await there(url, init);
    if (init?.method !== "POST" || !match.test(String(url))) return answer;
    lost = true;
    throw new RequestError({ ok: false, reason: "offline" }, true);
  };
  return () => { remote = there; };
};
const slugBeside = async (slug: string) => String((await rbacQuery("SELECT slug FROM sites WHERE slug<>$1", [slug]))[0].slug);
const big = () => pickedFiles([file("report.html", "<title>Large</title>".padEnd(19 * 1024 * 1024))]);
const site = (text: string): Picked => ({ ...tree({ "index.html": "<title>" + text + "</title>" }), folder: { site: true, directories: [] } });

it("F1 first Get does not take over a local artifact that has its own link", async () => {
  const shared = await publish(page("Shared"), undefined, undefined, remote);
  const back = cutLibrary(/publications$/, true);
  await expect((await open()).firstGet(source(shared.slug))).rejects.toThrow();
  back();
  const copy = await slugBeside(shared.slug), links = await open();
  const own = (await links.firstSend(key(copy)))!;
  await publish(page("Private note"), await last(copy));
  await expect(links.firstGet(source(shared.slug))).rejects.toMatchObject({ code: "already-linked" });
  await links.send(key(copy));
  expect(await textOf(shared.slug, remote)).not.toContain("Private note");
  expect(links.list(copy)[0].there).toBe(own.there);
});

it("F2 first Get stopped twice does not pair old content with a newer server version", async () => {
  const s1 = await publish(page("S1"), undefined, undefined, remote), here = local;
  const stop = new AbortController(), paused = api.hold(isPost("/api/v1/publications"));
  let late: Promise<unknown> | undefined;
  local = (url, init) => {
    if (init?.method !== "POST") return here(url, init);
    late = here(url, { ...init, signal: undefined });
    return new Promise((_, reject) => init.signal!.addEventListener("abort", () => reject(stop.signal.reason)));
  };
  const getting = (await open()).firstGet(source(s1.slug), { signal: stop.signal });
  await paused.arrived;
  stop.abort();
  await expect(getting).rejects.toThrow();
  await publish(page("S2 of a colleague"), s1, undefined, remote);
  local = here;
  const back = cutLibrary(/publications$/, false);
  await expect((await open()).firstGet(source(s1.slug))).rejects.toThrow();
  back();
  paused.release();
  await late;
  const link = (await (await open()).firstGet(source(s1.slug)))!;
  expect(link.state).toBe("same");
  expect(await textOf(link.here)).toContain("S2 of a colleague");
});

it("F4 a stopped backup does not block the link after an edit here", async () => {
  const { links, target, theirs, mine, first } = await diverge();
  expect(links.list(first.slug)).toHaveLength(1);
  const back = cutLibrary(/publications$/, false);
  await expect((await open()).takeTheirs(target, theirs.versionId)).rejects.toThrow();
  back();
  await publish(page("Edited after the stop"), mine);
  const take = await (await open()).takeTheirs(target, theirs.versionId);
  expect(take?.state).toBe("same");
  expect(await textOf(take!.savedHere!)).toContain("Edited after the stop");
});

it("F5 a first Send with a lost answer is found by first Get", async () => {
  const first = await publish(page("One")), target = key(first.slug), back = cutServer(/publications$/);
  await (await open()).firstSend(target);
  back();
  const there = await slugBeside(first.slug), links = await open();
  const got = (await links.firstGet(source(there)))!;
  await links.check(target);
  expect(got.here).toBe(first.slug);
  expect(await api.publishedTitles()).toHaveLength(2);
});

it("F6 recognises a landed Get when the kinds differ, and savedHere stays mine", async () => {
  const first = await publish(big()), links = await open(), link = (await links.firstSend(key(first.slug)))!;
  await publish(page("Mine"), first);
  const theirs = await publish(site("Theirs"), await last(link.there!, remote), undefined, remote);
  const back = cutLibrary(/commit|versions/, true);
  await expect((await open()).takeTheirs(link, theirs.versionId)).rejects.toThrow();
  back();
  const result = (await (await open()).takeTheirs(link, theirs.versionId))!;
  expect(await textOf(result.savedHere!)).toContain("Mine");
  expect(await history(first.slug, local)).toHaveLength(3);
});

it("F6b recognises a landed Send when the kinds differ", async () => {
  const first = await publish(big(), undefined, undefined, remote);
  const link = (await (await open()).firstGet(source(first.slug)))!;
  await publish(site("Mine"), await last(link.here));
  const back = cutServer(/commit|versions/);
  await (await open()).send(link);
  back();
  expect((await (await open()).check(link))?.state).toBe("same");
});

it("F7 a link still works when an unfinished copy is older than seven days", async () => {
  const { target, theirs } = await diverge();
  const back = cutLibrary(/publications$/, true);
  await expect((await open()).takeTheirs(target, theirs.versionId)).rejects.toThrow();
  back();
  await rbacQuery("UPDATE publish_operations SET expires_at=1");
  expect((await (await open()).check(target))?.state).toBe("both-changed");
});

it("F8 makes a new separate copy when the first one was deleted", async () => {
  const { target, theirs, first } = await diverge();
  const back = cutLibrary(/versions/, false);
  await expect((await open()).takeTheirs(target, theirs.versionId)).rejects.toThrow();
  back();
  const links = await open();
  await local(artifact(links.list(first.slug)[0].savedHere!), { method: "DELETE" });
  const result = (await links.takeTheirs(target, theirs.versionId))!;
  expect(await textOf(result.savedHere!)).toContain("My latest");
});

it("F9 recognises a landed Get after an edit on top of it", async () => {
  const { target, other, first } = await pair();
  await publish(page("Theirs"), other, undefined, remote);
  const back = cutLibrary(/versions/, true);
  await expect((await open()).get(target)).rejects.toThrow();
  back();
  await publish(page("On top of theirs"), await last(first.slug));
  expect(await (await open()).check(target)).toMatchObject({ state: "not-sent", notSent: 1 });
});

it("F10 does not use the key of a stopped backup for a new artifact on the server", async () => {
  const { target, theirs, first, other } = await diverge();
  const back = cutLibrary(/publications$/, false);
  await expect((await open()).takeTheirs(target, theirs.versionId)).rejects.toThrow();
  back();
  const used = JSON.parse(await readFile(join(library, "links.json"), "utf8"))[0].creating.key;
  await change(first.slug, "PATCH", "", { title: "Renamed" });
  api.reset();
  // Even when the only version left to send is exactly the one being backed up.
  const [latest] = await history(first.slug, local);
  api.refuse(x => x.path === artifact(first.slug) + "/versions", 200, { versions: [latest] });
  api.refuse(x => x.path === artifact(other.slug), 403);
  const links = await open(), link = (await links.firstSend(target))!;
  expect(api.log.filter(isPost("/api/v1/publications")).map(x => x.key)).not.toContain(used);
  expect((await (await remote(reader(link.there!))).json()).title).toBe("Renamed");
});

it("does not publish while a backup operation is running", async () => {
  const { target, theirs } = await diverge();
  const restore = cutLibrary(/publications$/, false);
  await expect((await open()).takeTheirs(target, theirs.versionId)).rejects.toThrow();
  restore();
  api.reset();
  api.refuse(x => x.path.startsWith("/api/v1/operations/"), 200, { status: "running" });
  await expect((await open()).keepMine(target, theirs.versionId)).rejects.toMatchObject({ kind: "unknown" });
  expect(api.log.every(x => x.method === "GET")).toBe(true);
  expect((await (await open()).keepMine(target, theirs.versionId))?.state).toBe("same");
});

it("saves a distinct backup for a later local edit", async () => {
  const { links, target, theirs } = await diverge();
  const old = (await links.takeTheirs(target, theirs.versionId))!;
  await publish(page("Second edit"), await last(target.here));
  const newer = await publish(page("Second remote"), theirs, undefined, remote);
  const current = (await links.takeTheirs(target, newer.versionId))!;
  expect(current.savedHere).not.toBe(old.savedHere);
  expect(await textOf(old.savedHere!)).toContain("My latest");
  expect(await textOf(current.savedHere!)).toContain("Second edit");
});

it("checks the position of a pending Send in a restored library", async () => {
  const { links, first, target } = await pair();
  await publish(page("Second"), first);
  const restore = cutServer(/versions/);
  await links.send(target);
  restore();
  const [head, original] = await history(first.slug, local);
  api.refuse(x => x.path === artifact(first.slug) + "/versions", 200, {
    versions: [head, { ...head, id: "restored" }, original],
  });
  expect(await (await open()).check(target)).toMatchObject({ state: "both-changed", notSent: 2 });
});

it("compares local contents before accepting a pending Get", async () => {
  const { target, first, other } = await pair();
  await publish(page("Theirs"), other, undefined, remote);
  const restore = cutLibrary(/versions/, false);
  await expect((await open()).get(target)).rejects.toThrow();
  restore();
  await publish(page("Unrelated"), first);
  expect(await (await open()).check(target)).toMatchObject({ state: "both-changed", pair: { here: first.versionId } });
});

it("reuses a missing creation key when retrying the very same Get", async () => {
  const first = await publish(page("Same"), undefined, undefined, remote);
  const restore = cutLibrary(/publications$/, false);
  await expect((await open()).firstGet(source(first.slug))).rejects.toThrow();
  restore();
  const [record] = JSON.parse(await readFile(join(library, "links.json"), "utf8"));
  api.reset();
  expect(await (await open()).firstGet(source(first.slug))).toMatchObject({ state: "same" });
  expect(api.log.filter(isPost("/api/v1/publications")).map(x => x.key)).toEqual([record.creating.key]);
});

it("does not create another copy when the first Send is still running", async () => {
  const first = await publish(page("One")), restore = cutServer(/publications$/);
  await (await open()).firstSend(key(first.slug));
  restore();
  const there = await slugBeside(first.slug), links = await open();
  api.reset();
  api.refuse(x => x.path.startsWith("/api/v1/operations/"), 200, { status: "running" });
  expect(await links.firstGet(source(there))).toMatchObject({ notChecked: "offline" });
  expect(api.log.every(x => x.method === "GET")).toBe(true);
  expect((await links.firstGet(source(there)))?.here).toBe(first.slug);
});

const folder = (text: string) => tree({ "index.html": text, "notes.txt": text });
const tooLarge = (item: Published, version: number) => ({ id: item.versionId, version, reason: "too-large" });
const commitOf = (slug: string, kind: string) => isPost(kind === "page" ? artifact(slug) + "/versions" : /\/uploads\/[^/]+\/commit$/);

it.each([["page", page], ["folder", folder]] as const)("skips the refused first %s after a restart and uses a fresh creation key", async (_, content) => {
  const first = await publish(content("Large")), target = key(first.slug);
  const next = await publish(content("Small"), first);
  const create = isPost("/api/v1/publications");
  api.reset();
  api.refuse(create, 413);
  await expect((await open()).firstSend(target)).rejects.toMatchObject(tooLarge(first, 1));
  const stop = new AbortController();
  await expect((await open()).firstSend(target, { skip: first.versionId, signal: stop.signal, progress: () => stop.abort() }))
    .rejects.toMatchObject({ name: "AbortError" });
  const restarted = await open();
  expect(restarted.list(first.slug)[0]).toMatchObject({ state: "not-sent", notSent: 1 });
  const done = (await restarted.firstSend(target))!;
  expect(done).toMatchObject({ state: "same", pair: { here: next.versionId } });
  expect(new Set(api.log.filter(create).map(x => x.key)).size).toBe(2);
  expect((await contents(remote, done.there!)).versions).toEqual((await contents(local, first.slug)).versions.slice(0, 1));
});

it.each([["page", page], ["folder", folder]] as const)("skips a middle %s, recovers a lost answer and gets the next server version", async (kind, content) => {
  const first = await publish(content("First")), target = key(first.slug), links = await open();
  const slug = (await links.firstSend(target))!.there!;
  const middle = await publish(content("Large"), first), next = await publish(content("Small"), middle);
  const post = commitOf(slug, kind);
  api.refuse(post, 413);
  await expect(links.send(target)).rejects.toMatchObject(tooLarge(middle, 2));
  api.reset();
  api.loseAnswer(post);
  const done = (await (await open()).send(target, { skip: middle.versionId }))!;
  expect(done).toMatchObject({ state: "same", notSent: 0, pair: { here: next.versionId } });
  expect(api.count(post)).toBe(1);
  expect(await history(slug)).toHaveLength(2);
  const newest = await publish(content("Later"), await last(slug, remote), undefined, remote);
  expect(await (await open()).get(target)).toMatchObject({ state: "same", pair: { there: newest.versionId } });
  expect(await history(first.slug, local)).toHaveLength(4);
});

it("never skips the newest version or a wrong, stale or unrefused id", async () => {
  const { links, first, target, other } = await pair();
  const second = await publish(page("Large"), first);
  const post = commitOf(other.slug, "page");
  api.refuse(post, 413);
  await expect(links.send(target)).rejects.toMatchObject(tooLarge(second, 2));
  api.reset();
  expect(await links.send(target, { skip: second.versionId })).toMatchObject({ state: "not-sent", notSent: 1 });
  const third = await publish(page("Larger"), second);
  await publish(page("Small"), third);
  for (const skip of [first.versionId, third.versionId, "wrong"]) await links.send(target, { skip });
  expect(api.count(post)).toBe(0);
  api.refuse(post, 413);
  await expect(links.send(target, { skip: second.versionId })).rejects.toMatchObject(tooLarge(third, 3));
  await (await open()).send(target, { skip: second.versionId });
  expect(api.count(post)).toBe(1);
  expect(await (await open()).send(target, { skip: third.versionId })).toMatchObject({ state: "same" });
  expect(await history(other.slug)).toHaveLength(2);
});

it("remembers an explicit skip when stopped before the next version and leaves the original here", async () => {
  const { links, first, target, other } = await pair();
  const middle = await publish(page("Large"), first);
  await publish(page("Small"), middle);
  api.refuse(commitOf(other.slug, "page"), 413);
  await expect(links.send(target)).rejects.toMatchObject(tooLarge(middle, 2));
  const stop = new AbortController();
  await expect(links.send(target, { skip: middle.versionId, signal: stop.signal, progress: () => stop.abort() }))
    .rejects.toMatchObject({ name: "AbortError" });
  const restarted = await open();
  expect(await restarted.check(target)).toMatchObject({ state: "not-sent", notSent: 1 });
  expect(await restarted.send(target)).toMatchObject({ state: "same" });
  expect(await history(other.slug)).toHaveLength(2);
  expect(await history(first.slug, local)).toHaveLength(3);
});

it("skips only the named version in Keep mine and uses the accepted server parent", async () => {
  const { links, mine, target, other, theirs } = await diverge();
  const skip = (await history(mine.slug, local))[1].id;
  api.refuse(commitOf(other.slug, "page"), 413);
  await expect(links.keepMine(target, theirs.versionId)).rejects.toMatchObject({ id: skip, reason: "too-large" });
  expect(await (await open()).keepMine(target, theirs.versionId, { skip })).toMatchObject({ state: "same", pair: { here: mine.versionId } });
  const versions = await history(other.slug);
  expect(versions).toHaveLength(3);
  expect(versions[1].id).toBe(theirs.versionId);
});

const fullQuota = { code: "quota_exceeded", details: { kind: "bytes", limit: 50, used: 40, requested: 20 } };
it.each([[507, {}], [403, fullQuota], [400, { error: "Too large" }], [422, { error: "Too large" }]] as const)("never skips a version after a %i refusal", async (status, body) => {
  const { links, first, target, other } = await pair();
  const second = await publish(page("Second"), first);
  await publish(page("Third"), second);
  const post = commitOf(other.slug, "page");
  api.refuse(post, status, body);
  const error = await links.send(target).catch(error => error);
  if (status === 400 || status === 422) {
    expect(error).not.toHaveProperty("reason");
    expect(error).not.toHaveProperty("id");
  } else expect(error).toMatchObject({ version: 2, id: second.versionId, reason: "no-space" });
  api.reset();
  await links.send(target, { skip: second.versionId });
  expect(api.count(post)).toBe(0);
});

it.each([413, 507, 403])("classifies a failed package job (%i) for a new copy and a new version", async status => {
  const first = await publish(folder("Large")), target = key(first.slug);
  const failure = { status, body: status === 403 ? fullQuota : { error: "Refused" } };
  const reason = status === 413 ? "too-large" : "no-space";
  // A failed package keeps the operation reserved. Both status endpoints must see the same job.
  const there = remote;
  const failJob: typeof remote = async (url, init) => {
    if (!init?.method && String(url).includes("/uploads/")) {
      await rbacQuery("UPDATE package_jobs SET state='failed',stage='failed',error=$1 WHERE state='queued'", [JSON.stringify(failure)]);
    }
    return there(url, init);
  };
  const links = await open();
  remote = failJob;
  await expect(links.firstSend(target)).rejects.toMatchObject({ reason, id: first.versionId, version: 1 });
  remote = there;
  expect(await links.firstSend(target)).toMatchObject({ state: "same" });
  const next = await publish(folder("Larger"), first);
  remote = failJob;
  await expect(links.send(target)).rejects.toMatchObject({ reason, id: next.versionId, version: 2 });
});

it("recognises the archive limit before uploading", async () => {
  const first = await publish(archive("Large"));
  api.refuse(x => x.path === "/api/v1/auth/me", 200, { uploadLimits: { archiveMaxBytes: 1 } });
  await expect((await open()).firstSend(key(first.slug))).rejects.toMatchObject(tooLarge(first, 1));
});

it.each([400, 413])("names a refused package after a restart on Check (%i)", async status => {
  const first = await publish(folder("One")), target = key(first.slug);
  await (await open()).firstSend(target);
  const second = await publish(folder("Large"), first);
  await publish(folder("Small"), second);
  const there = remote, stop = new AbortController();
  remote = async (input, init) => {
    if (String(input).includes("/commit?")) stop.abort();
    stop.signal.throwIfAborted();
    return there(input, init);
  };
  await expect((await open()).send(target, { signal: stop.signal })).rejects.toMatchObject({ name: "AbortError" });
  remote = there;
  api.refuse(x => x.path.startsWith("/api/v1/uploads/"), 200, { status: "failed", failure: { status, body: {} } });
  api.refuse(x => x.path === "/api/v1/auth/me", 200, { uploadLimits: { maxFileBytes: 4 } });
  const links = await open();
  await expect(links.check(target)).rejects.toMatchObject(tooLarge(second, 2));
  expect(await links.send(target, { skip: second.versionId })).toMatchObject({ state: "same" });
});

it("never skips the newest folder version, even on first Send", async () => {
  const first = await publish(folder("Too big")), target = key(first.slug);
  api.refuse(isPost("/api/v1/publications"), 413);
  const links = await open();
  await expect(links.firstSend(target)).rejects.toMatchObject(tooLarge(first, 1));
  api.reset();
  expect(await links.firstSend(target, { skip: first.versionId })).toMatchObject({ state: "not-sent", notSent: 1 });
  expect(api.log.every(x => x.method === "GET")).toBe(true);
});

it("keeps the original during a refused replacement and skips only for the new private copy", async () => {
  const { links, first, target, other } = await pair();
  await publish(page("Small"), first);
  api.refuse(x => x.path === artifact(other.slug), 404, {}, 3);
  await links.check(target);
  api.refuse(isPost("/api/v1/publications"), 413);
  await expect(links.firstSend(target)).rejects.toMatchObject(tooLarge(first, 1));
  const restarted = await open();
  expect(restarted.list(first.slug)[0]).toMatchObject({ state: "gone-there", there: other.slug });
  const replacement = (await restarted.firstSend(target, { skip: first.versionId }))!;
  expect(replacement.there).not.toBe(other.slug);
  expect(await history(other.slug)).toHaveLength(1);
  expect(await history(replacement.there!)).toHaveLength(1);
  expect(await textOf(replacement.there!, remote)).toContain("Small");
});

it("does not offer to skip a full server after the archive size check succeeds", async () => {
  const first = await publish(archive("Fits")), target = key(first.slug);
  await publish(archive("Another"), first);
  api.refuse(isPost("/api/v1/uploads"), 507);
  const links = await open();
  await expect(links.firstSend(target)).rejects.toMatchObject({ id: first.versionId, reason: "no-space" });
  api.reset();
  await links.firstSend(target, { skip: first.versionId });
  expect(api.log.every(x => x.method === "GET")).toBe(true);
});

const journal = async () => JSON.parse(await readFile(join(library, "links.json"), "utf8"))[0];
const archiveLimit = (ask: typeof fetch): typeof fetch => async (url, init) => String(url).endsWith("/api/v1/auth/me")
  ? Response.json({ uploadLimits: { archiveMaxBytes: 1 } }) : ask(url, init);

it.each([
  ["page, MAX_BYTES", "RESLOPE_MAX_BYTES", "1000000", page("Small"), page("p".repeat(1_400_000))],
  ["page, MAX_FILE_BYTES", "RESLOPE_MAX_FILE_BYTES", "1000000", page("Small"), page("p".repeat(1_400_000))],
  ["folder, MAX_BYTES", "RESLOPE_MAX_BYTES", "1000000", folder("s"), folder("f".repeat(700_000))],
  ["folder, MAX_FILE_BYTES", "RESLOPE_MAX_FILE_BYTES", "1000000", folder("s"), folder("f".repeat(1_400_000))],
  ["folder, MAX_FILES", "RESLOPE_MAX_FILES", "2", folder("s"), tree({ "a.txt": "a", "b.txt": "b", "c.txt": "c" })],
  ["archive, MAX_FILE_BYTES", "RESLOPE_MAX_FILE_BYTES", "1000000", archive("s"), archive("z".repeat(1_400_000))],
  ["archive, MAX_BYTES", "RESLOPE_MAX_BYTES", "1000000", archive("s"), archive("z".repeat(1_400_000))],
])("G1 a real size refusal can be skipped (%s)", async (_, name, value, small, large) => {
  const first = await publish(small), links = await open(), target = key(first.slug);
  await links.firstSend(target);
  const big = await publish(large, first);
  await publish(small, big);
  vi.stubEnv(name, value);
  onTestFinished(() => { vi.unstubAllEnvs(); });
  await expect(links.send(target)).rejects.toMatchObject({ reason: "too-large", id: big.versionId });
  expect(await links.send(target, { skip: big.versionId })).toMatchObject({ state: "same" });
});

it("G2 a refused replacement of a link saved as not-sent leaves the old artifact alone", async () => {
  const { first, links, target, other } = await pair();
  await publish(page("Private"), first);
  expect((await links.check(target))?.state).toBe("not-sent");
  api.refuse(x => x.path === artifact(other.slug), 404);
  api.refuse(isPost("/api/v1/publications"), 413);
  await expect(links.firstSend(target)).rejects.toMatchObject({ reason: "too-large" });
  await (await open()).send(target);
  expect(await history(other.slug)).toHaveLength(1);
});

it("G3 a refusal by this library does not let a version be left out on the server", async () => {
  const first = await publish(archive("One")), links = await open(), target = key(first.slug);
  const link = (await links.firstSend(target))!;
  const mine = await publish(archive("Mine"), first);
  const theirs = await publish(archive("Theirs"), { slug: link.there!, versionId: link.pair!.there }, undefined, remote);
  const there = remote, here = local;
  remote = async (url, init) => {
    if (/commit/.test(String(url))) throw new RequestError({ ok: false, reason: "offline" }, true);
    return there(url, init);
  };
  await links.keepMine(target, theirs.versionId);
  remote = there;
  local = archiveLimit(here);
  await expect((await open()).takeTheirs(target, theirs.versionId)).rejects.toThrow(/larger/);
  local = here;
  expect((await journal()).refused).toBeUndefined();
  await publish(archive("After"), mine);
  await (await open()).keepMine(target, theirs.versionId, { skip: mine.versionId });
  expect(await history(link.there!)).toHaveLength(2);
});

it("G4 a request limit cannot authorize skipping a version", async () => {
  const { links, target, first } = await pair();
  const big = await publish(page("p".repeat(1_400_000)), first);
  await publish(page("After"), big);
  vi.stubEnv("RESLOPE_INLINE_UPLOAD_MAX_BYTES", "1000000");
  onTestFinished(() => { vi.unstubAllEnvs(); });
  const error = await links.send(target).catch(error => error);
  expect(error).toMatchObject({ kind: "refused" });
  expect(error).not.toHaveProperty("reason");
  expect((await journal()).refused).toBeUndefined();
  api.reset();
  await links.send(target, { skip: big.versionId });
  expect(api.log.every(x => x.method === "GET")).toBe(true);
});

it("G3 records a server refusal after an interrupted Take", async () => {
  const first = await publish(archive("One")), target = key(first.slug);
  const link = (await (await open()).firstSend(target))!;
  const mine = await publish(archive("Mine"), first);
  const theirs = await publish(archive("Theirs"), { slug: link.there!, versionId: link.pair!.there }, undefined, remote);
  const here = local;
  local = async (url, init) => {
    if (/commit/.test(String(url))) throw new RequestError({ ok: false, reason: "offline" }, true);
    return here(url, init);
  };
  await expect((await open()).takeTheirs(target, theirs.versionId)).rejects.toThrow();
  local = here;
  remote = archiveLimit(remote);
  await expect((await open()).keepMine(target, theirs.versionId)).rejects.toMatchObject(tooLarge(mine, 2));
  expect((await journal()).refused).toBe(mine.versionId);
});

it.each([true, false])("G5 keeps a skip only for the same replacement (access returned: %s)", async recovered => {
  const { first, links, target, other } = await pair();
  await publish(page("Small"), first);
  api.refuse(x => x.path === artifact(other.slug), 404, {}, 2);
  api.refuse(isPost("/api/v1/publications"), 413);
  await expect(links.firstSend(target)).rejects.toMatchObject(tooLarge(first, 1));
  const stop = new AbortController();
  await expect(links.firstSend(target, { skip: first.versionId, signal: stop.signal, progress: () => stop.abort() }))
    .rejects.toMatchObject({ name: "AbortError" });
  const restarted = await open();
  if (recovered) expect((await restarted.check(target))?.state).toBe("not-sent");
  api.refuse(x => x.path === artifact(other.slug), 404);
  const replacement = (await restarted.firstSend(target))!;
  expect(await history(replacement.there!)).toHaveLength(recovered ? 2 : 1);
});

it("does not reopen a gone artifact while getting another one", async () => {
  const { first, links, target, other } = await pair(), there = remote;
  const elsewhere = await publish(page("Something else"), undefined, undefined, there);
  await publish(page("Private"), first);
  let gone = true;
  remote = async (url, init) => {
    if (gone && String(url).includes(artifact(other.slug))) return Response.json({}, { status: 404 });
    if (gone && String(url).endsWith("/publications")) throw new RequestError({ ok: false, reason: "offline" }, true);
    return there(url, init);
  };
  await links.check(target);
  expect(await (await open()).firstSend(target)).toMatchObject({ state: "gone-there", notChecked: "offline" });
  gone = false;
  const restarted = await open();
  expect((await restarted.firstGet(source(elsewhere.slug)))?.state).toBe("same");
  expect(restarted.list(first.slug)[0]).toMatchObject({ state: "gone-there", maySend: false });
  await restarted.send(target);
  expect(await history(other.slug, there)).toHaveLength(1);
  // The person's own check shows that it is back. Only then may a Send reach it.
  expect((await restarted.check(target))?.state).toBe("not-sent");
});

it.each([["page", page], ["folder", site]] as const)("recognises a Send of a %s that the server finished after a 504", async (_, make) => {
  const first = await publish(make("One")), target = key(first.slug), there = remote;
  await (await open()).firstSend(target);
  await publish(make("Two"), first);
  let late: (() => Promise<unknown>) | undefined;
  remote = async (url, init) => {
    if (late || init?.method !== "POST" || !/versions|commit/.test(String(url))) return there(url, init);
    late = () => there(url, init);
    return Response.json({}, { status: 504 });
  };
  await (await open()).send(target);
  await late!();
  await api.publishedTitles();
  expect((await (await open()).check(target))?.state).toBe("same");
});

it("recognises a Get that this library finished after a lost answer", async () => {
  const { target, other } = await pair(), here = local;
  await publish(page("Theirs"), other, undefined, remote);
  let late: (() => Promise<unknown>) | undefined;
  local = async (url, init) => {
    if (late || init?.method !== "POST" || !/versions|commit/.test(String(url))) return here(url, init);
    late = () => here(url, init);
    throw new RequestError({ ok: false, reason: "offline" }, true);
  };
  await expect((await open()).get(target)).rejects.toThrow();
  local = here;
  expect((await (await open()).check(target))?.state).toBe("newer-there");
  await late!();
  expect((await (await open()).check(target))?.state).toBe("same");
});

it("does not block a first Get when the artifact of an unfinished first Send has a new owner", async () => {
  const first = await publish(page("One")), shared = await publish(page("Shared"), undefined, undefined, remote);
  const back = cutServer(/publications$/);
  await (await open()).firstSend(key(first.slug));
  back();
  await rbacQuery("UPDATE sites SET owner_id=$1 WHERE slug NOT IN ($2,$3)", [(await member()).id, first.slug, shared.slug]);
  expect(await (await open()).firstGet(source(shared.slug))).toMatchObject({ state: "same" });
});

it("writes nothing after it is closed, and the next one finds what still arrived", async () => {
  const first = await publish(page("One")), target = key(first.slug), links = await open(), file = join(library, "links.json");
  const paused = api.hold(isPost("/api/v1/publications"));
  const sent = links.firstSend(target).catch(error => error);
  await paused.arrived;
  await links.close();
  const before = await readFile(file, "utf8");
  paused.release();
  expect(await sent).toBeInstanceOf(Error);
  await expect(links.splitOff(target)).rejects.toThrow();
  expect(await readFile(file, "utf8")).toBe(before);
  expect(await (await open()).check(target)).toMatchObject({ state: "same" });
  expect(await api.publishedTitles()).toHaveLength(2);
});

it("sends no further version once it is closed", async () => {
  const first = await publish(page("One"));
  await publish(page("Two"), first);
  const links = await open(), target = key(first.slug);
  let closed: Promise<void> | undefined;
  await expect(links.firstSend(target, { progress(n) { if (n === 2) closed = links.close(); } })).rejects.toMatchObject({ name: "AbortError" });
  await closed;
  const next = await open(), [link] = next.list(target.here);
  expect(link).toMatchObject({ state: "not-sent", notSent: 1 });
  expect(await history(link.there!)).toHaveLength(1);
  expect(await next.send(target)).toMatchObject({ state: "same" });
  expect(await history(link.there!)).toHaveLength(2);
});

it.each(["send", "keep", "take"] as const)("does not %s with a newer version here than the person saw", async choice => {
  const { links, first, target, other } = await pair();
  const shown = await publish(page("Shown"), first);
  const theirs = choice === "send" ? undefined : await publish(page("Theirs"), other, undefined, remote);
  const press = (seenHere?: string) => choice === "send" ? links.send(target, { seenHere })
    : choice === "keep" ? links.keepMine(target, theirs!.versionId, { seenHere }) : links.takeTheirs(target, theirs!.versionId, { seenHere });
  expect(await links.check(target)).toMatchObject({ notSent: 1, latestHere: shown.versionId });
  const unseen = await publish(page("Unseen"), shown);
  api.reset();
  const now = await press(shown.versionId);
  expect(now).toMatchObject({ state: theirs ? "both-changed" : "not-sent", notSent: 2, latestHere: unseen.versionId });
  expect((await open()).list(first.slug)[0]).toEqual(now);
  expect(api.log.every(item => item.method === "GET")).toBe(true);
  expect(await press(now!.latestHere)).toMatchObject({ state: "same", latestHere: (await last(first.slug)).versionId });
});

it("does not start a first Send with a newer version here than the person saw", async () => {
  const shown = await publish(page("Shown")), target = key(shown.slug), links = await open();
  const unseen = await publish(page("Unseen"), shown);
  api.reset();
  expect(await links.firstSend(target, { seenHere: shown.versionId })).toBeUndefined();
  expect(links.list(shown.slug)).toEqual([]);
  expect(api.log.every(item => item.method === "GET")).toBe(true);
  expect(await links.firstSend(target, { seenHere: unseen.versionId })).toMatchObject({ state: "same", latestHere: unseen.versionId });
});

it("does not replace a gone artifact with a newer version here than the person saw", async () => {
  const { links, first, other, target } = await pair(), there = remote;
  remote = async (url, init) => String(url).includes(artifact(other.slug)) ? Response.json({}, { status: 404 }) : there(url, init);
  const { latestHere } = (await links.check(target))!;
  const unseen = await publish(page("Unseen"), first);
  api.reset();
  expect(await links.firstSend(target, { seenHere: latestHere })).toMatchObject({ state: "gone-there", there: other.slug, latestHere: unseen.versionId });
  expect(api.log.every(item => item.method === "GET")).toBe(true);
  expect(await links.firstSend(target, { seenHere: unseen.versionId })).toMatchObject({ state: "same" });
});

it("keeps the number and the newest version of one comparison together when the server does not answer", async () => {
  const { links, first, target } = await pair(), there = remote;
  const shown = await publish(page("Shown"), first);
  await links.check(target);
  await publish(page("Unseen"), shown);
  remote = async () => { throw new RequestError({ ok: false, reason: "offline" }); };
  expect(await links.check(target)).toMatchObject({ notChecked: "offline", notSent: 1, latestHere: shown.versionId });
  remote = there;
  expect(await links.send(target, { seenHere: shown.versionId })).toMatchObject({ state: "not-sent", notSent: 2 });
});

it.each([1, 2])("finds a kept version below a newer one of a colleague (%i unsent)", async unsent => {
  const { links, first, target, other } = await pair();
  let mine = await publish(page("Mine 1"), first);
  if (unsent === 2) mine = await publish(page("Mine 2"), mine);
  const theirs = await publish(page("Theirs"), other, undefined, remote);
  await links.check(target);
  const back = cutServer(/versions/);
  expect(await links.keepMine(target, theirs.versionId)).toMatchObject({ state: "both-changed", notChecked: "offline" });
  back();
  const newer = await publish(page("Theirs again"), await last(other.slug, remote), undefined, remote);
  const link = (await links.check(target))!;
  // The colleague's version is always still to be seen.
  expect(link).toMatchObject({ state: unsent === 2 ? "both-changed" : "newer-there", notSent: unsent - 1, latestThere: newer.versionId });
  if (unsent === 2) expect((await links.keepMine(target, newer.versionId))?.state).toBe("same");
  expect((await contents(remote, other.slug)).versions.map(({ files }) => new TextDecoder().decode(Object.values(files)[0]).match(/<title>(.*?)</)![1]))
    .toEqual([...unsent === 2 ? ["Mine 2"] : [], "Theirs again", "Mine 1", "Theirs", "One"]);
  expect(mine.versionId).toBe((await last(first.slug)).versionId);
});

it("makes one separate copy when the first request for it arrives after a check", async () => {
  const { target, theirs } = await diverge(), here = local;
  let late: (() => Promise<unknown>) | undefined;
  local = async (url, init) => {
    if (late || init?.method !== "POST" || !/publications$/.test(String(url))) return here(url, init);
    late = () => here(url, init);
    throw new RequestError({ ok: false, reason: "offline" }, true);
  };
  await expect((await open()).takeTheirs(target, theirs.versionId)).rejects.toThrow();
  expect((await (await open()).check(target))?.state).toBe("both-changed");
  await late!();
  const before = await api.publishedTitles();
  expect(before.filter(title => title.endsWith("(my version)"))).toHaveLength(1);
  const link = (await (await open()).takeTheirs(target, theirs.versionId))!;
  expect(link.state).toBe("same");
  expect(await textOf(link.savedHere!)).toContain("My latest");
  expect(await api.publishedTitles()).toHaveLength(before.length);
  expect(await journal()).not.toHaveProperty("late");
});

const twoFiles = (text: string) => tree({ "index.html": text, "notes.txt": text });
/** Every package that waits on `there` fails there with a server error. */
const failing = (there: typeof fetch, jobs: string[]): typeof fetch => async (url, init) => {
  const [, job] = /\/uploads\/([^/?]+)$/.exec(String(url)) ?? [];
  if (job && !init?.method) {
    jobs.push(job);
    await rbacQuery("UPDATE package_jobs SET state='failed',stage='failed',retryable=1,error=$1 WHERE state='queued'",
      [JSON.stringify({ status: 500, body: { error: "Broken" } })]);
  }
  return there(url, init);
};

it.each(["firstSend", "send"] as const)("gives up a failed upload on %s, so that a retry on the server makes no second copy", async move => {
  const first = await publish(twoFiles("One")), target = key(first.slug), there = remote, jobs: string[] = [];
  if (move === "send") {
    await (await open()).firstSend(target);
    await publish(twoFiles("Two"), first);
  }
  remote = failing(there, jobs);
  await expect((await open())[move](target)).rejects.toMatchObject({ kind: "refused" });
  remote = there;
  expect((await there("/api/v1/uploads/" + jobs[0] + "/retry", { method: "POST" })).status).toBe(404);
  const link = (await (await open())[move](target))!;
  expect(link.state).toBe("same");
  expect(await api.publishedTitles()).toHaveLength(2);
  expect(await history(link.there!)).toHaveLength(move === "send" ? 2 : 1);
});

it("lets the person skip a version with too many folders", async () => {
  const big = await publish(tree({ "index.html": "a", "b.txt": "b" }, ["c", "d", "e"]));
  await publish(twoFiles("Small"), big);
  vi.stubEnv("RESLOPE_MAX_FILES", "2");
  onTestFinished(() => { vi.unstubAllEnvs(); });
  const links = await open(), target = key(big.slug);
  await expect(links.firstSend(target)).rejects.toMatchObject(tooLarge(big, 1));
  expect(await links.firstSend(target, { skip: big.versionId })).toMatchObject({ state: "same" });
});

it("returns the link it saves when a skip finds the artifact gone", async () => {
  const { links, first, target, other } = await pair();
  const big = await publish(page("Large"), first);
  await publish(page("Small"), big);
  api.refuse(isPost(artifact(other.slug) + "/versions"), 413);
  await expect(links.send(target)).rejects.toMatchObject({ reason: "too-large" });
  api.refuse(x => x.path === artifact(other.slug), 404);
  const link = await (await open()).firstSend(target, { skip: big.versionId });
  expect(link).toMatchObject({ state: "gone-there", there: other.slug });
  expect((await open()).list(first.slug)).toEqual([link]);
});

it("names a library that is away while it looks for a refused version", async () => {
  const first = await publish(twoFiles("One")), target = key(first.slug), there = remote, here = local, stop = new AbortController();
  await (await open()).firstSend(target);
  const second = await publish(twoFiles("Two"), first);
  await publish(twoFiles("Three"), second);
  remote = async (url, init) => { if (String(url).includes("/commit?")) stop.abort(); stop.signal.throwIfAborted(); return there(url, init); };
  await (await open()).send(target, { signal: stop.signal }).catch(() => {});
  remote = there;
  api.refuse(x => x.method === "GET" && x.path.startsWith("/api/v1/uploads/"), 200, { status: "failed", failure: { status: 413, body: {} } }, 2);
  const failure = new RequestError({ ok: false, reason: "offline" });
  local = async () => { throw failure; };
  await expect((await open()).check(target)).rejects.toBe(failure);
  local = here;
  await expect((await open()).check(target)).rejects.toMatchObject(tooLarge(second, 2));
});

it.each([["a long title", "t".repeat(501), 500], ["a pair at the limit", "t".repeat(499) + "😀", 499]])("cuts %s for the new artifact", async (_, title, length) => {
  const first = await publish(page(title)), link = (await (await open()).firstSend(key(first.slug)))!;
  expect((await (await remote(reader(link.there!))).json()).title).toBe("t".repeat(length));
});

it.each(["send", "keepMine"] as const)("knows its first write when that lands during the second try of %s", async move => {
  const { links, first, other, target } = await pair(), there = remote, next = await publish(page("Two"), first);
  let theirs = "";
  if (move === "keepMine") {
    await publish(page("Three"), next);
    theirs = (await publish(page("Theirs"), other, undefined, remote)).versionId;
    await links.check(target);
  }
  const again = async (from = links) => (await (move === "send" ? from.send(target) : from.keepMine(target, theirs)))!;
  let late: (() => Promise<unknown>) | undefined;
  remote = async (url, init) => {
    if (init?.method !== "POST") return there(url, init);
    if (late) { const land = late; late = undefined; remote = there; await land(); return there(url, init); }
    late = () => there(url, init);
    throw new RequestError({ ok: false, reason: "offline" }, true);
  };
  await again();
  const before = (await history(other.slug, there)).length;
  const link = await again(await open());
  expect(link.state).toBe(move === "send" ? "same" : "not-sent");
  expect(await history(other.slug)).toHaveLength(before + 1);
  expect(await again(await open()).then(done => done.state)).toBe(move === "send" ? "same" : "not-sent");
});

it("says that the server did not answer, when Keep mine follows an unconfirmed Take", async () => {
  const first = await publish(twoFiles("One")), target = key(first.slug), links = await open(), here = local;
  const { there } = (await links.firstSend(target))!, other = { slug: there!, versionId: (await history(there!))[0].id };
  await publish(twoFiles("Mine"), first);
  const theirs = await publish(twoFiles("Theirs"), other, undefined, remote);
  await links.check(target);
  local = async (url, init) => {
    if (init?.method !== "POST" || !/\/commit/.test(String(url))) return here(url, init);
    throw new RequestError({ ok: false, reason: "offline" }, true);
  };
  await expect((await open()).takeTheirs(target, theirs.versionId)).rejects.toThrow();
  local = here;
  await (await open()).check(target);
  api.refuse(isPost("/api/v1/uploads"), 503);
  expect(await (await open()).keepMine(target, theirs.versionId)).toMatchObject({ state: "both-changed" });
  expect(await (await open()).keepMine(target, theirs.versionId)).toMatchObject({ state: "same" });
});
