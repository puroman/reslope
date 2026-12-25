import { createHash } from "node:crypto";
import { join } from "node:path";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { zipSync } from "fflate";
import { expect, vi } from "vitest";
import { run } from "../src/cli.js";
import { ReslopeClient } from "../src/client.js";
import type { FakeServer } from "./fake-server.js";
import { it, put } from "./workspace.js";

const page = new TextEncoder().encode("<html><body>Tide</body></html>");
const archive = zipSync({ "index.html": page, "about.html": page });
const LIMITS = { maxBytes: 314_572_800, maxFileBytes: 262_144_000, maxFiles: 2000, archiveMaxBytes: 104_857_600, shellUploads: 1 };

function person(server: FakeServer, email = "ann@example.com") {
  server.state.uploadLimits = LIMITS;
  const token = server.token(email);
  type Options = { fetch?: typeof fetch; ask?: (question: string) => Promise<string>; token?: string };
  async function plain(args: string[], options: Options = {}) {
    vi.stubEnv("RESLOPE_URL", server.url);
    vi.stubEnv("RESLOPE_TOKEN", options.token ?? token);
    const out: string[] = [], err: string[] = [];
    const code = await run(args, { out: line => out.push(line), err: line => err.push(line), stdin: async () => "", ...options.ask && { ask: options.ask } },
      (baseUrl, token) => new ReslopeClient({ baseUrl, token, fetch: options.fetch, sleep: async () => {} }));
    return { code, out, err };
  }
  async function json(args: string[], options?: Options) {
    const { code, out, err } = await plain([...args, "--json"], options);
    return { code, value: out.length ? JSON.parse(out.join("\n")) : undefined, error: err.length ? JSON.parse(err.at(-1)!).error : undefined };
  }
  async function done(...args: string[]) {
    const { code, value, error } = await json(args);
    expect(code, JSON.stringify(error)).toBe(0);
    return value;
  }
  const api = new ReslopeClient({ baseUrl: server.url, token, sleep: async () => {} });
  /** An archive as another machine leaves it. */
  async function sent(input: { slug?: string } = {}) {
    const { versionId } = await api.openUpload({ ...input, package: { source: "archive", name: "tide.zip" } });
    server.state.uploads.get(versionId)!.files.original = archive;
    return versionId;
  }
  async function failed(retryable: boolean, error = "The archive has no page") {
    const id = await sent();
    server.state.nextFailure = { error, retryable };
    expect((await json(["uploads", "publish", id])).code).toBe(1);
    return id;
  }
  return { plain, json, done, api, sent, failed, token };
}
const calls = (server: FakeServer, method: string) => server.state.requests.filter(row => row.method === method).map(row => row.path);
/** Fails the requests that match, after or instead of what the server does. */
const losing = (method: string, end: string, after = true): typeof fetch => async (url, init) => {
  const hit = init?.method === method && String(url).endsWith(end);
  if (!hit || after) { const response = await fetch(url, init); if (!hit) return response; }
  throw new TypeError("connection lost");
};
const answering = (method: string, end: string, body: unknown, status = 200): typeof fetch => async (url, init) =>
  init?.method === method && String(url).endsWith(end) ? Response.json(body, { status, headers: { "Reslope-Api-Version": "1" } }) : fetch(url, init);

it("lists submitted archives with fixed fields, and says what is not in the list", async ({ server }) => {
  const ann = person(server), bob = person(server, "bob@example.com");
  expect(await ann.done("uploads", "list")).toEqual({ uploads: [], note: expect.stringContaining("last 50") });
  expect((await ann.plain(["uploads", "list"])).out.join("\n")).toMatch(/still open is not in it/);
  const open = await ann.sent(), id = await ann.failed(true), other = await bob.failed(true);
  const { uploads } = await ann.done("uploads", "list");
  expect(uploads.map((row: { id: string }) => row.id)).toEqual([id]);
  expect(uploads[0]).toMatchObject({ status: "failed", retryable: true, reason: "The archive has no page", title: "tide.zip", replaces: null, artifact: null, receivedFiles: null });
  expect(Object.keys(uploads[0]).sort()).toEqual(Object.keys(await ann.done("uploads", "status", open)).sort());
  expect(JSON.stringify(uploads)).not.toMatch(/site|tenant/i);
  for (const command of [["status"], ["retry"], ["cancel", "--yes"], ["publish"]]) {
    const { code, value, error } = await ann.json(["uploads", ...command, other]);
    expect({ code, value, error }).toMatchObject({ code: 1, value: undefined, error: { code: "upload_not_found", message: expect.stringContaining(other) } });
  }
  expect(server.state.jobs.get(other)!.status).toBe("failed");
});

it("shows every state, and only --wait turns a failure into an exit code", async ({ server }) => {
  const ann = person(server), id = await ann.sent();
  expect(await ann.done("uploads", "status", id)).toMatchObject({ id, status: "uploading", receivedFiles: 1, receivedBytes: archive.length, unfinishedFiles: 0, retryable: false });
  expect((await ann.plain(["uploads", "status", id])).out.join("\n")).toContain("uploads publish " + id);
  expect(await ann.json(["uploads", "status", id, "--wait"])).toMatchObject({ code: 1, value: { status: "uploading" }, error: { code: "not_submitted" } });

  const { artifact } = await ann.done("uploads", "publish", id);
  expect(await ann.done("uploads", "status", id, "--wait")).toMatchObject({ status: "completed", artifact: { slug: artifact.slug, url: server.url + "/s/" + artifact.slug } });

  const job = server.state.jobs.get(id)!;
  Object.assign(job, { status: "processing", stage: "extracting", processedFiles: 3, totalFiles: 9 });
  expect((await ann.plain(["uploads", "status", id])).out.join("\n")).toContain("progress: extracting, 3 of 9 files");
  let asked = 0;
  const ending: typeof fetch = (url, init) => { if (String(url).endsWith(id) && ++asked === 3) job.status = "completed"; return fetch(url, init); };
  expect(await ann.json(["uploads", "status", id, "--wait"], { fetch: ending })).toMatchObject({ code: 0, value: { status: "completed" } });

  const broken = await ann.failed(false);
  expect(await ann.json(["uploads", "status", broken])).toMatchObject({ code: 0, value: { status: "failed", retryable: false } });
  const waited = await ann.json(["uploads", "status", broken, "--wait"]);
  expect(waited).toMatchObject({ code: 1, value: { status: "failed" }, error: { code: "upload_failed", message: expect.stringContaining("publish the files again") } });
  expect(waited.error).not.toHaveProperty("next");
});

it("reports a published archive whose access was not saved", async ({ server }) => {
  const ann = person(server), id = await ann.sent();
  await ann.done("uploads", "publish", id);
  Object.assign(server.state.jobs.get(id)!.result!, { visibilityError: "refused" });
  expect(await ann.json(["uploads", "status", id])).toMatchObject({ code: 0, value: { notSaved: ["main-link access: refused"] } });
  expect(await ann.json(["uploads", "status", id, "--wait"])).toMatchObject({ code: 5, error: { code: "partly_done" } });
});

it("retries only what the server would try again", async ({ server }) => {
  const ann = person(server), again = await ann.failed(true), never = await ann.failed(false), open = await ann.sent();
  const refused = await ann.json(["uploads", "retry", never]);
  expect(refused).toMatchObject({ code: 1, value: undefined, error: { code: "upload_failed", message: expect.stringContaining("The archive has no page") } });
  expect(await ann.json(["uploads", "retry", open])).toMatchObject({ code: 1, error: { code: "not_failed", message: expect.stringContaining("never submitted") } });
  expect(calls(server, "POST").some(path => path.endsWith("/retry"))).toBe(false);

  server.state.nextFailure = { error: "Busy", retryable: true };
  const failed = await ann.json(["uploads", "retry", again]);
  expect(failed).toMatchObject({ code: 1, value: { status: "failed", reason: "Busy" }, error: { code: "upload_failed" } });
  expect(failed.error.message).not.toContain("publish/update command");
  Object.assign(server.state.jobs.get(again)!, { status: "failed", retryable: true });
  expect(await ann.done("uploads", "retry", again, "--no-wait")).toMatchObject({ status: "queued" });
  expect(await ann.json(["uploads", "retry", again])).toMatchObject({ code: 1, error: { message: expect.stringContaining("it is published") } });
  server.state.jobs.get(again)!.status = "processing";
  expect(await ann.json(["uploads", "retry", again])).toMatchObject({ code: 1, error: { next: expect.stringContaining("status --wait " + again) } });
});

it("cancels an open or failed upload, and nothing else", async ({ server }) => {
  const ann = person(server), open = await ann.sent(), failed = await ann.failed(true), published = await ann.sent();
  const { artifact } = await ann.done("uploads", "publish", published);
  expect((await ann.json(["uploads", "cancel", open])).code).toBe(2);
  expect(await ann.done("uploads", "cancel", open, "--dry-run")).toMatchObject({ id: open, cancelled: false, dryRun: true, before: { receivedBytes: archive.length } });
  expect((await ann.plain(["uploads", "cancel", open], { ask: async () => "no" })).code).toBe(1);
  expect(calls(server, "DELETE")).toEqual([]);

  let question = "";
  expect((await ann.plain(["uploads", "cancel", open], { ask: async text => { question = text; return "yes"; } })).code).toBe(0);
  expect(question).toMatch(new RegExp(`${open}.*${archive.length} bytes.*exists already stays`, "s"));
  expect(await ann.done("uploads", "cancel", failed, "--yes")).toMatchObject({ id: failed, cancelled: true });
  // The first call is over, so a second one has nothing to cancel.
  expect(await ann.json(["uploads", "cancel", failed, "--yes"])).toMatchObject({ code: 1, value: undefined, error: { code: "not_open" } });
  expect(await ann.json(["uploads", "cancel", open, "--yes"])).toMatchObject({ code: 1, error: { code: "upload_not_found" } });

  const sent = calls(server, "DELETE").length;
  expect(await ann.json(["uploads", "cancel", published, "--yes"])).toMatchObject({ code: 1, value: undefined, error: { code: "already_published", message: expect.stringContaining(artifact.slug) } });
  server.state.jobs.get(published)!.status = "processing";
  expect(await ann.json(["uploads", "cancel", published, "--yes"])).toMatchObject({ code: 1, error: { code: "in_progress" } });
  expect(calls(server, "DELETE")).toHaveLength(sent);
});

it("never reports a cancellation that the server did not confirm", async ({ server }) => {
  const ann = person(server), id = await ann.sent(), cancel = ["uploads", "cancel", id, "--yes"];
  expect(await ann.json(cancel, { fetch: answering("DELETE", id, { cancelled: false }) })).toMatchObject({ code: 1, value: undefined, error: { code: "not_open" } });
  expect(await ann.json(cancel, { fetch: answering("DELETE", id, { error: "Submitted package processing cannot be cancelled" }, 409) }))
    .toMatchObject({ code: 4, value: undefined, error: { message: expect.stringContaining("was not cancelled") } });
  for (const fetch of [answering("DELETE", id, {}), answering("DELETE", id, {}, 503), losing("DELETE", id)]) {
    const { code, value, error } = await ann.json(cancel, { fetch });
    expect({ code, value, error }).toMatchObject({ code: 1, value: undefined, error: { code: "not_confirmed", next: expect.stringMatching(new RegExp(`uploads status ${id}$`)) } });
    expect(error.message).not.toMatch(/rerun|again|repeat/i);
  }
});

it("does not try to cancel on a server that cannot", async ({ server }) => {
  const ann = person(server), id = await ann.sent();
  for (const features of [[], undefined]) {
    server.state.features = features as string[];
    expect(await ann.json(["uploads", "cancel", id, "--yes"])).toMatchObject({ code: 1, error: { code: "not_supported", message: expect.stringContaining("Nothing was cancelled") } });
  }
  expect(await ann.json(["uploads", "cancel", id, "--yes"], { fetch: answering("GET", "/instance", { error: "not found" }, 404) })).toMatchObject({ code: 1, error: { code: "not_supported" } });
  expect(calls(server, "DELETE")).toEqual([]);
  server.state.uploadLimits = { ...LIMITS, shellUploads: undefined };
  expect(await ann.json(["uploads", "handoff", "tide.zip"])).toMatchObject({ code: 1, error: { code: "not_supported" } });
  expect(calls(server, "POST").filter(path => path.endsWith("/handoff"))).toEqual([]);
});

/** What a POSIX shell makes of the printed command. */
const words = (command: string) => [...command.matchAll(/(?:'[^']*'|\\'|[^\s'\\])+/g)].map(([word]) => word.replace(/'([^']*)'|\\(')/g, (_, quoted, escaped) => quoted ?? escaped));

it("hands an archive over with a ticket that is only in the output", async ({ dir, server }) => {
  const ann = person(server), name = "it's $(tide) [1].zip";
  const handed = await ann.done("uploads", "handoff", name), curl = words(handed.send);
  expect(handed).toMatchObject({ archiveName: name, replaces: null, maxBytes: 104_857_600, expiresAt: expect.any(Number) });
  // The fake server's own commands point elsewhere.
  expect(JSON.stringify(handed)).not.toMatch(/elsewhere|rm -rf/);
  expect(curl.slice(0, 6)).toEqual(["curl", "--fail-with-body", "-sS", "-g", "-T", name]);
  expect(curl.at(-1)).toBe(`${server.url}/api/v1/uploads/${handed.id}/handoff`);
  const [header, ticket] = curl[7].split(": "), transfer = (value: string) => fetch(curl.at(-1)!, { method: "PUT", headers: { [header]: value }, body: archive });
  expect(handed.publish + handed.pack).not.toContain(ticket);

  // A new ticket replaces the unused one.
  const renewed = await ann.done("uploads", "handoff", "--upload", handed.id), fresh = words(renewed.send)[7].split(": ")[1];
  expect(renewed).toMatchObject({ id: handed.id, archiveName: name });
  expect((await transfer(ticket)).status).toBe(401);
  expect((await transfer(fresh)).status).toBe(200);
  expect((await transfer(fresh)).status).toBe(401);
  expect(await ann.json(["uploads", "handoff", "--upload", handed.id])).toMatchObject({ code: 1, error: { code: "not_empty" } });

  expect(await ann.done("uploads", "publish", handed.id, "--title", "Tide")).toMatchObject({ id: handed.id, artifact: { title: "Tide", kind: "folder" }, access: "private", notSaved: [] });
  const human = await ann.plain(["uploads", "handoff", "tide.tar.gz"]);
  expect(human.out.join("\n")).toMatch(/tar -czf 'tide\.tar\.gz' -C FOLDER \.[^]*X-Upload-Ticket: aup_[^]*uploads publish ver_/);
  expect(human.err).toEqual([]);
  const files = (path: string): string[] => readdirSync(path).flatMap(entry => statSync(join(path, entry)).isDirectory() ? files(join(path, entry)) : [readFileSync(join(path, entry), "utf8")]);
  put(dir, "profile/kept", "x");
  expect(files(dir).join("\n")).not.toContain("aup_");
});

it("keeps the ticket out of errors, whatever the server answers", async ({ server }) => {
  const ann = person(server), secret = "aup_" + "s".repeat(43), good = { headers: { "X-Upload-Ticket": secret }, archiveName: "tide.zip", expiresAt: new Date().toISOString() };
  const answers: (typeof fetch)[] = [
    losing("POST", "/handoff"),
    answering("POST", "/handoff", { error: secret }, 502),
    answering("POST", "/handoff", { ...good, expiresAt: secret }),
    answering("POST", "/handoff", { ...good, headers: { "X-Upload-Ticket": secret + "' ; rm -rf ~ '" } }),
    async (url, init) => String(url).endsWith("/handoff") ? new Response(`{"headers":{"X-Upload-Ticket":${secret}`) : fetch(url, init),
  ];
  for (const fetch of answers) {
    const { code, out, err } = await ann.plain(["uploads", "handoff", "tide.zip", "--json"], { fetch });
    expect({ code, out }).toEqual({ code: 1, out: [] });
    expect(err.join("\n")).not.toContain("aup_");
    expect(JSON.parse(err[0]).error).toMatchObject({ code: "no_ticket", message: expect.stringMatching(/uploads handoff --upload=ver_/) });
  }
  // A name from the server that is not a file name.
  const { versionId } = await ann.api.openUpload({ package: { source: "archive", name: "tide.zip" } });
  for (const archiveName of ["../tide.zip", "tide.zip\u001b[2J.zip", "tide.sh"])
    expect((await ann.json(["uploads", "handoff", "--upload", versionId], { fetch: answering("POST", "/handoff", { ...good, archiveName }) })).error.code).toBe("no_ticket");
});

it("checks the call before it opens an upload", async ({ server }) => {
  const ann = person(server);
  for (const args of [["handoff"], ["handoff", "tide.zip", "--upload", "ver_1"], ["handoff", "tide.html"], ["handoff", "a/tide.zip"], ["handoff", "--upload", "ver_1", "--update", "bay"],
    ["publish", "ver_1", "--update", "bay"], ["publish", "ver_1", "--expected-version", "ver_0"], ["publish", "ver_1", "--draft", "--official"],
    ["publish", "ver_1", "--update", "bay", "--expected-version", "ver_0", "--title", "Tide"], ["publish", "ver_1", "--visibility", "everyone"]])
    expect((await ann.json(["uploads", ...args])).code, args.join(" ")).toBe(2);
  expect(server.state.requests).toEqual([]);
  // Somebody without a sign-in has no uploads that this program could find again.
  expect(await ann.json(["uploads", "list"], { token: "" })).toMatchObject({ code: 3 });
});

it("replaces an artifact with a handed-over archive, from the version that was current then", async ({ server }) => {
  const ann = person(server), { artifact } = await ann.done("uploads", "publish", await ann.sent());
  const handed = await ann.done("uploads", "handoff", "tide.zip", "--update", artifact.slug);
  expect(handed).toMatchObject({ replaces: artifact.slug, expectedVersion: artifact.versionId });
  expect(handed.publish).toContain(`uploads publish --update=${artifact.slug} --expected-version=${artifact.versionId} ${handed.id}`);
  server.state.uploads.get(handed.id)!.files.original = archive;
  expect(await ann.json(["uploads", "publish", handed.id])).toMatchObject({ code: 2, error: { code: "wrong_target", message: expect.stringContaining("--update SLUG") } });
  expect(await ann.done("uploads", "publish", handed.id, "--update", artifact.slug, "--expected-version", artifact.versionId)).toMatchObject({ artifact: { slug: artifact.slug, versionId: handed.id } });
});

it("publishes only an archive that arrived in full, and once", async ({ server }) => {
  const ann = person(server), { versionId: empty } = await ann.api.openUpload({ package: { source: "archive", name: "tide.zip" } });
  expect(await ann.json(["uploads", "publish", empty])).toMatchObject({ code: 1, error: { code: "nothing_received" } });
  const { versionId: tree } = await ann.api.openUpload();
  await ann.api.uploadBytes(tree, "index.html", page);
  expect(await ann.json(["uploads", "publish", tree])).toMatchObject({ code: 1, error: { code: "not_complete" } });
  const part = (sealed: boolean) => ({ status: "uploading", files: [], expiresAt: 1, partialFiles: [{ path: "original", sealed, finalized: false, chunks: [{ bytes: 5 }] }] });
  expect(await ann.json(["uploads", "publish", empty], { fetch: answering("GET", empty, part(false)) })).toMatchObject({ error: { code: "not_complete" } });
  expect((await ann.json(["uploads", "status", empty], { fetch: answering("GET", empty, part(true)) })).value).toMatchObject({ receivedFiles: 1, receivedBytes: 5, unfinishedFiles: 0 });
  expect(calls(server, "POST")).not.toContain("/api/v1/publications");

  const id = await ann.sent();
  const lost = await ann.json(["uploads", "publish", id, "--visibility", "team"], { fetch: losing("POST", "/publications") });
  expect(lost).toMatchObject({ code: 1, value: undefined, error: { code: "not_confirmed", next: expect.stringMatching(new RegExp(`uploads status ${id}$`)) } });
  expect((await ann.done("uploads", "status", id)).status).toBe("completed");
  expect(await ann.json(["uploads", "publish", id])).toMatchObject({ code: 1, error: { code: "already_submitted" } });
  expect(server.state.sites.size).toBe(1);
});

it("names what helps when a publication fails or is saved in part", async ({ server }) => {
  const ann = person(server);
  server.state.nextFailure = { error: "Busy", retryable: true };
  const id = await ann.sent(), failed = await ann.json(["uploads", "publish", id]);
  expect(failed).toMatchObject({ code: 1, value: undefined, error: { code: "upload_failed", message: expect.stringContaining("uploads retry " + id) } });
  expect(failed.error.message).not.toContain("publish/update command");
  const saved = { slug: "bay", title: "Bay", kind: "folder", versionId: "ver_9", url: "/s/bay", visibilityError: "refused" };
  const partly = await ann.json(["uploads", "publish", await ann.sent(), "--visibility", "team"], { fetch: answering("POST", "/publications", saved) });
  expect(partly).toMatchObject({ code: 5, value: { artifact: { slug: "bay" }, access: null, notSaved: ["main-link access: refused"] }, error: { code: "partly_done", message: expect.stringMatching(/Do not publish it again\..* access bay team/) } });
});

it("finds a publication by the key that publish takes, and by a key of the API", async ({ dir, server }) => {
  const ann = person(server), file = put(dir, "page.html", page), look = (key: string) => ann.json(["uploads", "operation", key]);
  const { slug, versionId } = await ann.done("publish", file, "--operation-key", "tide week 1");
  expect((await look("tide week 1")).value).toMatchObject({ key: "tide week 1", status: "completed", artifact: { slug }, upload: null });
  expect(versionId).toBeUndefined();
  await ann.api.withOperation("api-key-1", () => ann.api.createPaste("<p>Tide</p>"));
  expect((await look("api-key-1")).value).toMatchObject({ status: "completed", artifact: { kind: "single" } });
  await ann.api.withOperation("api-open-1", () => ann.api.openUpload());
  expect((await look("api-open-1")).value).toMatchObject({ artifact: null, upload: { status: "uploading" } });
  expect(await look("nobody")).toMatchObject({ code: 1, value: undefined, error: { code: "operation_not_found", message: expect.stringContaining("nobody") } });
});

it("tells a publication that runs, waits to be repeated, failed or expired", async ({ server }) => {
  const ann = person(server), id = await ann.failed(true), missing = { error: "Operation not found", code: "operation_not_found" };
  const key = createHash("sha256").update(JSON.stringify([await ann.api.recoveryIdentity(), "tide"])).digest("hex");
  const steps = (rows: Record<string, unknown>): typeof fetch => async (url, init) => {
    const name = decodeURIComponent(String(url).split("/api/v1/operations/")[1] ?? "");
    if (!name) return fetch(url, init);
    const row = rows[name.replace(key, "KEY")] as { http?: number } | undefined;
    return Response.json(row ?? missing, { status: row ? row.http ?? 200 : 404, headers: { "Reslope-Api-Version": "1" } });
  };
  const look = (rows: Record<string, unknown>) => ann.json(["uploads", "operation", "tide"], { fetch: steps(rows) });
  const opened = { status: "completed", expiresAt: 9, result: { versionId: id } }, running = { status: "running", expiresAt: 9 };
  expect((await look({ "KEY:start:0": opened })).value).toMatchObject({ status: "retryable", artifact: null, upload: { id } });
  // A job that failed keeps its key reserved, so "running" alone would mislead.
  expect((await look({ "KEY:start:0": opened, "KEY:commit:0": running })).value).toMatchObject({ status: "running", upload: { status: "failed", reason: "The archive has no page" } });
  expect((await ann.plain(["uploads", "operation", "tide"], { fetch: steps({ "KEY:start:0": opened, "KEY:commit:0": running }) })).out.join("\n")).toMatch(/but the upload failed[^]*uploads retry/);
  const second = { status: "completed", expiresAt: 9, result: { slug: "bay", title: "Bay", kind: "folder", url: "/s/bay", versionId: "ver_2" } };
  expect((await look({ "KEY:start:0": opened, "KEY:start:1": opened, "KEY:commit:1": second })).value).toMatchObject({ status: "completed", artifact: { slug: "bay" } });
  expect((await look({ "KEY:inline": running })).value).toMatchObject({ status: "running", upload: null });
  expect(await look({ tide: { http: 410, error: "The recovery window has expired", code: "operation_expired" } })).toMatchObject({ code: 1, value: undefined, error: { code: "operation_expired" } });
  expect(await look({ tide: { http: 404, error: "Published artifact is no longer available", code: "site_not_found" } })).toMatchObject({ code: 1, error: { code: "artifact_gone" } });
});

it("prints nothing from the server that a terminal would obey", async ({ server }) => {
  const ann = person(server), id = await ann.failed(true, "Bad\u001b[2J\nname\u009b"), job = server.state.jobs.get(id)!;
  Object.assign(job, { title: "Tide\u001b]0;x\u0007", targetSlug: "bay\r", stage: "failed" });
  const error = job.error!;
  for (const args of [["list"], ["status", id], ["status", id, "--wait"], ["cancel", id, "--dry-run"], ["retry", id]]) for (const json of [[], ["--json"]]) {
    Object.assign(job, { status: "failed", retryable: !args.includes("retry"), error });
    const { out, err } = await ann.plain(["uploads", ...args, ...json]), text = [...out, ...err].join("\n");
    if (args[0] !== "cancel") expect(text, args.join(" ")).toContain("Bad");
    expect(text, args.join(" ")).not.toMatch(/[\x00-\x08\x0b-\x1f\x7f-\x9f]/); // The list has tabs between its columns.
  }
  expect((await ann.json(["uploads", "status", id])).value.reason).toBe(error);
});

it("whoami shows the limits, and nothing when a server does not send them", async ({ server }) => {
  const ann = person(server);
  server.state.dataLimits = { maxBytes: 26_214_400, maxDocs: 25_000, keepGenerations: 20 };
  expect(await ann.done("whoami")).toMatchObject({ tokenStatus: "ok", email: "ann@example.com", dataLimits: { maxDocs: 25_000 },
    uploadLimits: { maxBytes: LIMITS.maxBytes, maxFileBytes: LIMITS.maxFileBytes, maxFiles: 2000, archiveMaxBytes: LIMITS.archiveMaxBytes } });
  expect((await ann.plain(["whoami"])).out.join("\n")).toMatch(/300\.0MB in 2000 files, 250\.0MB for one file, 100\.0MB for an archive[^]*25\.0MB in 25000 documents/);
  Object.assign(server.state, { uploadLimits: undefined, dataLimits: undefined });
  expect(await ann.done("whoami")).toMatchObject({ uploadLimits: null, dataLimits: null });
  expect((await ann.plain(["whoami"])).out.join("\n")).not.toContain("limits");
});
