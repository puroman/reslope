import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { afterEach, beforeEach, describe, it } from "node:test";
import type { File } from "expo-file-system";
import { accountsNow, loadAccounts, signOut } from "../src/accounts.ts";
import { connections } from "../src/connections.ts";
import type { Audience, Library } from "../src/data.ts";
import { arrange, publish, type Choices, type Outcome } from "../src/publishing.ts";
import { uploads } from "../src/sending.ts";
import type { Share } from "../src/shares.ts";

const origin = "https://team.example.test", real = { fetch: phone.fetch, setTimeout: globalThis.setTimeout };
const json = (data: object, status = 200) => new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json", "reslope-account": "alex", "set-cookie": "__Host-reslope_session=alex; Path=/" } });
const hash = (bytes: Uint8Array | string) => createHash("sha256").update(bytes).digest("hex");

/** A file that another app has handed over. */
function shared(name = "Lunch.html", content = "<h1>Lunch</h1>"): Share {
  const bytes = new TextEncoder().encode(content);
  const file = { open: () => ({ offset: 0, close() {}, async readBytes(length: number) { const some = bytes.slice(this.offset, this.offset + length); this.offset += some.length; return some; } }) };
  return { file: file as unknown as File, name, size: bytes.length };
}

interface Kept { slug: string; file?: string; content: string; title: string; start: string | null; policy: { audience: Audience; comments: boolean }; revision: number; folder?: string }
type Job = { status: string; result?: { slug: string }; failure?: object };
/** A server as far as publishing needs one. It has the rules that count here: one key makes one artifact, and an upload is submitted once. */
function server({ features = ["start-private"] }: { features?: string[] } = {}) {
  const artifacts: Kept[] = [], keys = new Map<string, Kept>(), sessions = new Map<string, { title: string; parts: string[]; sealed: boolean; job?: Job }>(), asked: string[] = [];
  /** A test can take the place of an answer, before or after the server has acted. */
  const state: { instead?: (what: string) => Response | "lost" | undefined; lose?: (what: string) => boolean; work(): void } = {
    work() { for (const [id, session] of sessions) if (session.job?.status === "queued") session.job = { status: "completed", result: { slug: add(session.parts.join(""), session.title, "private", id).slug } }; },
  };
  function add(content: string, title: string, start: string | null, slug = `new-${artifacts.length + 1}`) {
    const kept: Kept = { slug, content, title, start, policy: { audience: start ? "private" : "anyone", comments: true }, revision: 1 };
    artifacts.push(kept);
    return kept;
  }
  async function act(path: string, method: string, url: URL, init: RequestInit) {
    const headers = new Headers(init.headers), body = typeof init.body === "string" ? JSON.parse(init.body) : undefined, key = headers.get("idempotency-key") ?? "";
    if (path === "auth/me") return json({ user: headers.get("cookie") ? { id: "alex" } : null, uploadLimits: { archiveMaxBytes: 1000 } });
    if (path === "auth/app-session") return json({ account: { id: "alex" }, expiresAt: Date.now() + 1e6 });
    if (path === "instance") return json({ displayName: "Team", release: "0.4.0", features });
    if (path === "artifacts" && method === "POST") {
      const form = await new Response(init.body as BodyInit, { headers }).formData() as unknown as Map<string, unknown>, file = form.get("file") as globalThis.File;
      if (!keys.has(key)) keys.set(key, add(new TextDecoder().decode(await file.arrayBuffer()), String(form.get("title")), url.searchParams.get("start")));
      keys.get(key)!.file = file.name;
      return json({ slug: keys.get(key)!.slug });
    }
    if (path === "uploads" && method === "POST") {
      const id = `up-${sessions.size + 1}`;
      sessions.set(id, { title: body.title, parts: [], sealed: false });
      return json({ versionId: id });
    }
    const [, id = "", rest = ""] = /^uploads\/([^/]+)(.*)$/.exec(path) ?? [], session = sessions.get(id);
    if (session) {
      if (!rest) return json(session.job ?? { partialFiles: [{ path: "original", sealed: session.sealed, chunks: session.parts.map(part => ({ bytes: part.length, sha256: hash(part) })) }] });
      if (rest === "/chunks") {
        session.parts[Number(url.searchParams.get("index"))] = new TextDecoder().decode(await (init.body as Blob).arrayBuffer());
        session.sealed = url.searchParams.get("final") === "1";
        return json({});
      }
      // What a finished job was asked for is not kept, so the server cannot say that it starts private.
      if (session.job) return json({ error: "This upload was already submitted" }, 409);
      assert.equal(url.searchParams.get("start"), "private");
      session.job = { status: "queued" };
      return json(session.job, 202);
    }
    if (path === "me/folders/assignments") { artifacts.find(({ slug }) => slug === body.slug)!.folder = body.folderId; return json({ ok: true }); }
    const link = artifacts.find(({ slug }) => path === `artifacts/${slug}/main-sharing`);
    if (link && method === "GET") return json({ policy: link.policy, revision: link.revision });
    if (link && body.expectedRevision === link.revision && body.action === "custom") { Object.assign(link, { policy: body.policy, revision: link.revision + 1 }); return json({}); }
    return json({ error: "Not found" }, 404);
  }
  phone.fetch = async (address, init) => {
    const url = new URL(address), path = url.pathname.replace("/api/v1/", ""), method = init.method ?? "GET", what = `${method} ${path}`;
    asked.push(what);
    const instead = state.instead?.(what);
    if (instead) { if (instead === "lost") throw new Error("offline"); return instead; }
    const answer = await act(path, method, url, init);
    if (state.lose?.(what)) throw new Error("offline");
    return answer;
  };
  return Object.assign(state, { artifacts, asked, sessions, keys, count: (what: string) => asked.filter(each => each.startsWith(what)).length });
}

const choices: Choices = { title: "Lunch", audience: "private" };
const harbour = { id: "f1", name: "Harbour", count: 0 };
const kindOf = (outcome: Outcome) => outcome.kind === "stopped" ? outcome.problem.kind : outcome.kind;
/** What the phone keeps of uploads. */
const remembered = () => [...phone.files].filter(([name]) => name.includes("uploads-")).flatMap(([, text]) => Object.values(JSON.parse(text)));
let library: Library;

describe("publishing a file from another app", () => {
  beforeEach(async () => {
    phone.fetch = async () => json({});
    await connections.add({ baseUrl: origin, allowInsecureHttp: false, label: "Team", account: { subject: "alex", email: "alex@example.test" } }, { accessToken: "alex", refreshToken: "alex" });
    await loadAccounts();
    library = accountsNow()!.libraries[0]!;
    // The waits between two questions to the server, not the limits on time.
    globalThis.setTimeout = ((work: () => void, ms = 0) => real.setTimeout(work, ms > 500 && ms <= 4000 ? 0 : ms)) as typeof setTimeout;
  });
  afterEach(async () => {
    globalThis.setTimeout = real.setTimeout;
    phone.fetch = async () => json({});
    phone.full = false;
    for (const { id } of accountsNow()!.libraries) await signOut(id);
    phone.fetch = real.fetch;
    phone.files.clear();
  });

  it("starts private, then goes into the folder, and only then lets others in", async () => {
    const team = server();
    assert.deepEqual(await publish(library, shared("Käse & \"Brot\" 100%.html"), { ...choices, folder: harbour, audience: "anyone" }), { kind: "published", slug: "new-1", missing: undefined });
    assert.deepEqual(team.artifacts, [{ slug: "new-1", file: "Käse & %22Brot%22 100%.html", content: "<h1>Lunch</h1>", title: "Lunch", start: "private", folder: "f1", policy: { audience: "anyone", comments: true }, revision: 2 }]);
    assert.deepEqual(team.asked.filter(what => /^(POST|PUT)/.test(what) && !what.includes("auth")), ["POST artifacts", "PUT me/folders/assignments", "PUT artifacts/new-1/main-sharing"]);
    assert.deepEqual(remembered(), []);
  });

  it("asks nothing more for a private one without a folder", async () => {
    const team = server();
    await publish(library, shared(), choices);
    assert.equal(team.count("GET artifacts") + team.count("PUT"), 0);
    assert.equal(team.artifacts[0]!.policy.audience, "private");
  });

  it("sends nothing to a server that would ignore the private start, or that does not answer", async () => {
    const old = server({ features: ["preview-address"] });
    assert.deepEqual(await publish(library, shared(), { ...choices, audience: "anyone" }), { kind: "too-old" });
    assert.deepEqual([old.artifacts, old.count("POST artifacts"), old.count("POST uploads")], [[], 0, 0]);
    old.instead = () => "lost";
    assert.deepEqual(await publish(library, shared(), choices), { kind: "unreachable" });
  });

  it("makes no second artifact when the answer was lost, also after the app was closed", async () => {
    const team = server();
    team.lose = what => what === "POST artifacts";
    assert.equal(kindOf(await publish(library, shared(), { ...choices, audience: "login" })), "unknown");
    assert.deepEqual([team.artifacts.length, team.artifacts[0]!.policy.audience, remembered().length], [1, "private", 1]);
    team.lose = undefined;
    // Each call starts from what the phone has kept, as after a new start of the app.
    assert.equal(kindOf(await publish(library, shared(), { ...choices, audience: "login" })), "published");
    assert.deepEqual([team.artifacts.length, team.artifacts[0]!.policy.audience, team.keys.size, remembered()], [1, "login", 1, []]);
    assert.equal(kindOf(await publish(library, shared(), choices)), "published");
    assert.equal(team.artifacts.length, 2, "the same file later is a new artifact");
  });

  it("finds an archive again whose commit had no answer and that the server has unpacked meanwhile", async () => {
    const team = server(), archive = () => shared("Site.zip", "a whole site"), stages: string[] = [];
    team.lose = what => what === "POST uploads/up-1/commit";
    assert.equal(kindOf(await publish(library, archive(), { ...choices, audience: "anyone" })), "unknown");
    team.work();
    team.lose = undefined;
    const outcome = await publish(library, archive(), { ...choices, audience: "anyone" }, { processing: ({ status }) => stages.push(status) });
    assert.deepEqual(outcome, { kind: "published", slug: "up-1", missing: undefined });
    assert.deepEqual([team.artifacts.length, team.artifacts[0]!.start, team.artifacts[0]!.content, team.count("POST uploads/up-1/commit"), team.sessions.size, remembered()], [1, "private", "a whole site", 1, 1, []]);
  });

  it("follows an archive until it is there, and finds it again if the app was closed before that", async () => {
    const team = server(), archive = () => shared("Site.zip", "a whole site"), seen: unknown[] = [];
    team.instead = what => team.sessions.get("up-1")?.job && what === "GET uploads/up-1" ? "lost" : undefined;
    assert.equal(kindOf(await publish(library, archive(), { ...choices, folder: harbour })), "unknown");
    assert.equal(remembered().length, 1);
    let looks = 0;
    team.instead = what => { if (what === "GET uploads/up-1" && ++looks === 3) team.work(); return undefined; };
    assert.deepEqual(await publish(library, archive(), { ...choices, folder: harbour }, { progress: (done, total) => seen.push([done, total]), processing: ({ status }) => seen.push(status) }), { kind: "published", slug: "up-1", missing: undefined });
    assert.deepEqual([team.artifacts.length, team.artifacts[0]!.folder, team.sessions.size, seen, remembered()], [1, "f1", 1, [[0, 12], "queued"], []]);
  });

  it("says why the server could not unpack an archive, and sends it anew the next time", async () => {
    const team = server(), archive = () => shared("Site.zip", "a whole site");
    team.instead = what => {
      const session = team.sessions.get("up-1");
      if (what === "GET uploads/up-1" && session?.job) session.job = { status: "failed", failure: { status: 422, body: { error: "The archive has a password" } } };
      return undefined;
    };
    const outcome = await publish(library, archive(), choices);
    assert.deepEqual([kindOf(outcome), outcome.kind === "stopped" && outcome.problem.message, remembered()], ["refused", "The archive has a password", []]);
    team.instead = what => { if (what === "GET uploads/up-2") team.work(); return undefined; };
    assert.equal(kindOf(await publish(library, archive(), choices)), "published");
    assert.deepEqual([...team.sessions.keys()], ["up-1", "up-2"]);
  });

  it("tells a refusal from an answer that was lost", async () => {
    const team = server();
    for (const [answer, kind, text] of [
      [() => json({ error: "The title is not allowed" }, 422), "refused", "The title is not allowed"],
      // A proxy in front of the server speaks no JSON.
      [() => new Response("<h1>Too large</h1>", { status: 413 }), "refused", "Publish failed (413)"],
      [() => new Response("<h1>Bad gateway</h1>", { status: 502 }), "unknown", "It is not clear whether the upload arrived. Try again to check."],
      [() => json({ error: "Later" }, 429), "unknown", undefined],
      [() => new Response("not json"), "unknown", "It is not clear whether the upload arrived. Try again to check."],
      [() => json({ slug: "../../settings" }), "unknown", "It is not clear whether the upload arrived. Try again to check."],
      [() => json({ code: "quota_exceeded", details: { kind: "bytes", limit: 10, used: 9, requested: 5 } }, 413), "quota", undefined],
    ] as const) {
      team.instead = what => what === "POST artifacts" ? answer() : undefined;
      const outcome = await publish(library, shared("Lunch.html", `${kind} ${text}`), choices);
      assert.ok(outcome.kind === "stopped");
      assert.deepEqual([outcome.problem.kind, text && outcome.problem.message], [kind, text]);
    }
    assert.equal(team.artifacts.length, 0);
  });

  it("keeps the artifact private if a later step fails, says which, and leaves an access that somebody chose meanwhile", async () => {
    for (const [lost, missing] of [["PUT me/folders", "folder"], ["GET artifacts/", "unclear"], ["PUT artifacts/", "access"]] as const) {
      const team = server();
      team.instead = what => what.startsWith(lost) ? json({ error: "No" }, 403) : undefined;
      const outcome = await publish(library, shared(), { ...choices, folder: harbour, audience: "anyone" });
      assert.deepEqual(outcome, { kind: "published", slug: "new-1", missing });
      assert.equal(team.artifacts[0]!.policy.audience, "private");
      team.instead = () => undefined;
      assert.equal(await arrange(library, "new-1", { folder: harbour, audience: "anyone" }), undefined);
      assert.deepEqual([team.artifacts[0]!.folder, team.artifacts[0]!.policy.audience, team.count("POST artifacts")], ["f1", "anyone", 1]);
    }
    const team = server();
    team.instead = what => { if (what === "GET artifacts/new-1/main-sharing") team.artifacts[0]!.policy.audience = "tenant"; return undefined; };
    assert.deepEqual(await publish(library, shared(), { ...choices, audience: "anyone" }), { kind: "published", slug: "new-1", missing: undefined });
    assert.equal(team.artifacts[0]!.policy.audience, "tenant");
  });

  it("does not say who can open it if the server may have let them in", async () => {
    for (const lose of [true, false]) {
      const team = server(), put = "PUT artifacts/new-1/main-sharing";
      if (lose) team.lose = what => what === put;
      else team.instead = what => what === put ? json({ error: "Bad gateway" }, 502) : undefined;
      assert.deepEqual(await publish(library, shared(), { ...choices, audience: "anyone" }), { kind: "published", slug: "new-1", missing: "unclear" });
      assert.equal(team.artifacts[0]!.policy.audience, lose ? "anyone" : "private");
      [team.lose, team.instead] = [undefined, undefined];
      assert.equal(await arrange(library, "new-1", { audience: "anyone" }), undefined);
      assert.equal(team.artifacts[0]!.policy.audience, "anyone");
    }
  });

  it("goes no further once the person has left, and what is there already stays private", async () => {
    const team = server(), stop = new AbortController(), choice = { ...choices, folder: harbour, audience: "anyone" as const };
    team.lose = what => { if (what === "POST artifacts") stop.abort(); return false; };
    assert.equal(kindOf(await publish(library, shared(), choice, {}, stop.signal)), "unknown");
    assert.deepEqual([team.artifacts.map(({ policy, folder }) => [policy.audience, folder]), team.count("PUT"), team.count("POST artifacts"), remembered().length], [[["private", undefined]], 0, 1, 1]);
    assert.deepEqual([await publish(library, shared(), choice, {}, stop.signal), team.count("POST artifacts")], [{ kind: "unreachable" }, 1]);
    assert.equal(kindOf(await publish(library, shared(), choice)), "published");
    assert.equal(team.artifacts.length, 1);
  });

  it("sends nothing that the phone could not find again", async () => {
    const team = server();
    phone.full = true;
    assert.equal(kindOf(await publish(library, shared(), choices)), "unknown");
    assert.equal(team.count("POST artifacts"), 0);
    phone.full = false;
    assert.equal(kindOf(await publish(library, shared(), choices)), "published");
    assert.equal(team.artifacts.length, 1);
  });

  it("forgets its uploads with the account, and only if that could leave", async () => {
    const team = server(), { remove } = connections;
    team.lose = what => what === "POST artifacts";
    await publish(library, shared(), choices);
    assert.equal(remembered().length, 1);
    connections.remove = async () => { throw new Error("Not now"); };
    try { assert.equal(await signOut(library.id), false); } finally { connections.remove = remove; }
    uploads.set(library.id, "key", "Still here");
    assert.equal(remembered().length, 1);
    await signOut(library.id);
    uploads.set(library.id, "key", "After");
    assert.deepEqual(remembered(), []);
  });
});
