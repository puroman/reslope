import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { zipSync } from "fflate";
import { expect, vi } from "vitest";
import { extractZip, preflightTree, zipFiles } from "../src/archive.js";
import { run } from "../src/cli.js";
import { ReslopeClient } from "../src/client.js";
import { recovery } from "../src/recovery.js";
import type { FakeServer } from "./fake-server.js";
import { it, put } from "./workspace.js";

function resume(token = "ahp_station") {
  const client = new ReslopeClient({ baseUrl: "https://station.example.test", token,
    fetch: async () => Response.json({ user: { id: "surveyor" } }) });
  return recovery(client, [], {});
}
async function committedId(token?: string) {
  const active = await resume(token);
  try { return active.journal.id; } finally { await active.release(); }
}

function priorOwner(dir: string, journal: string, pid: number) {
  const lock = join(dir, "profile", "uploads", journal + ".json.lock");
  mkdirSync(lock, { recursive: true });
  writeFileSync(join(lock, "owner.json"), JSON.stringify({ pid, nonce: "previous", birth: "earlier boot" }));
}
function signal(code: string): never {
  throw Object.assign(new Error(code), { code });
}

for (const denied of [false, true]) {
  const probe = denied ? "permission denied" : "process visible";
  it("protects a live publication with " + probe, async ({ dir }) => {
    const active = await resume();
    try {
      if (denied) vi.spyOn(process, "kill").mockImplementation(() => signal("EPERM"));
      await expect(resume()).rejects.toThrow("already running");
    } finally { await active.release(); }
  });

  it("allows a recycled process number with " + probe, async ({ dir }) => {
    const id = await committedId();
    priorOwner(dir, id, process.pid);
    if (denied) vi.spyOn(process, "kill").mockImplementation(() => signal("EPERM"));
    expect(await committedId()).toBe(id);
  });
}

it("leaves the new lock intact when its previous holder releases after EPERM", async ({ dir }) => {
  const original = await resume();
  const id = original.journal.id;
  vi.spyOn(process, "kill").mockImplementation(() => signal("EPERM"));
  priorOwner(dir, id, process.pid);
  const successor = await resume();
  try {
    await original.release();
    expect(existsSync(join(dir, "profile", "uploads", id + ".json.lock", "owner.json"))).toBe(true);
    await successor.save({ done: ["chart.html"] });
  } finally { await successor.release(); }
});

it("checks again when a process disappears between the signal and birth lookup", async ({ dir }) => {
  const id = await committedId();
  priorOwner(dir, id, 2_147_483_647);
  const probe = vi.spyOn(process, "kill").mockReturnValueOnce(true).mockImplementation(() => signal("ESRCH"));
  expect(await committedId()).toBe(id);
  expect(probe).toHaveBeenCalledTimes(2);
});

it("derives the same operation when the journal directory vanishes", async ({ dir }) => {
  const id = await committedId();
  rmSync(join(dir, "profile", "uploads"), { recursive: true });
  expect(await committedId()).toBe(id);
});

it("keeps the publication identity across personal token rotation", async ({ dir }) => {
  const initial = await committedId("ahp_before");
  expect(await committedId("ahp_after")).toBe(initial);
});

it("packs the same bytes on retries in different years", async ({ dir }) => {
  const relpath = "index.html", body = "<p>Soundings</p>";
  const input = [{ relpath, size: body.length, absPath: put(dir, relpath, body) }];
  vi.useFakeTimers();
  vi.setSystemTime(Date.UTC(2024, 2, 7));
  const original = await zipFiles(input);
  vi.setSystemTime(Date.UTC(2026, 5, 13));
  expect(await zipFiles(input)).toEqual(original);
});

const unit = 2 ** 20;
const generous = { maxBytes: 1024 * unit, maxFileBytes: 700 * unit, maxFiles: 3000 };

it("uses deployment limits in place of the default preflight ceiling", () => {
  const files = [{ absPath: "unused", relpath: "index.html", size: 600 * unit }];
  expect(() => preflightTree(files)).toThrow(/upload limits/);
  expect(() => preflightTree(files, generous)).not.toThrow();
});

it("checks the expanded bytes against the deployment budget", async ({ dir }) => {
  const path = put(dir, "report.zip", zipSync({ "index.html": Buffer.from("<p>Draft</p>") }));
  await expect(extractZip(path, { maxBytes: 5, maxFileBytes: 100, maxFiles: 5 })).rejects.toThrow(/expanded size/);
  const tree = await extractZip(path, generous);
  try { expect(tree.files).toHaveLength(1); } finally { await tree.cleanup(); }
});

type Command = "publish" | "update";
/** `publish` or `update --expected-version` of one page that goes through an upload and loses its answer. */
async function interrupted(dir: string, server: FakeServer, command: Command, { arrives, access = true, extra = [] }: { arrives: boolean; access?: boolean; extra?: string[] }) {
  vi.stubEnv("RESLOPE_URL", server.url);
  vi.stubEnv("RESLOPE_TOKEN", server.token("ann@example.com"));
  const api = new ReslopeClient({ baseUrl: server.url, token: process.env.RESLOPE_TOKEN });
  const before = command === "update" ? await api.createPaste("<p>Ebb</p>") : undefined;
  const expected = before && (await api.listVersions(before.slug)).currentVersionId;
  vi.stubEnv("RESLOPE_ONE_SHOT_LIMIT", "1");
  const file = put(dir, "tide.html", "<html><body>Flood</body></html>");
  const args = [...before ? ["update", before.slug, file, "--expected-version", expected!] : ["publish", file], "--operation-key", "tide-1", ...access ? ["--visibility", "team"] : [], ...extra, "--json"];
  async function repeat(send: typeof fetch = fetch) {
    const out: string[] = [], err: string[] = [];
    const code = await run(args, { out: line => out.push(line), err: line => err.push(line), stdin: async () => "" },
      (baseUrl, token) => new ReslopeClient({ baseUrl, token, fetch: send, sleep: async () => {} }));
    return { code, value: out.length ? JSON.parse(out.join("\n")) : undefined, error: err.length ? JSON.parse(err.at(-1)!).error : undefined };
  }
  let commit: (() => Promise<Response>) | undefined;
  expect((await repeat(async (url, init) => {
    if (init?.method !== "POST" || !/\/(publications|commit)(\?|$)/.test(String(url))) return fetch(url, init);
    commit ??= () => fetch(url, { ...init, signal: undefined });
    if (arrives && server.state.uploads.size) await commit();
    throw new TypeError("connection lost");
  })).code).toBe(1);
  expect(server.state.uploads.size).toBe(arrives ? 0 : 1);
  const versions = () => [...server.state.sites.values()].flatMap(page => page.versions.map(version => version.id));
  const writes = (from: number) => server.state.requests.slice(from).filter(row => row.method !== "GET").map(row => row.method + " " + row.path.replace(/ver_\w+/, "ID"));
  return { repeat, commit: commit!, versions, writes, count: before ? 2 : 1, page: () => [...server.state.sites.values()][0] };
}
/** Another machine with the same account and key: it has no record of what was sent. */
const forget = (dir: string) => rmSync(join(dir, "profile", "uploads"), { recursive: true });
async function cancelOpen(server: FakeServer) {
  const [id] = server.state.uploads.keys();
  expect(await new ReslopeClient({ baseUrl: server.url, token: process.env.RESLOPE_TOKEN }).cancelUpload(id)).toEqual({ cancelled: true });
}
/** What `uploads operation` says of the key that `interrupted` uses. */
async function lookUp() {
  const out: string[] = [];
  expect(await run(["uploads", "operation", "tide-1", "--json"], { out: line => out.push(line), err: () => {}, stdin: async () => "" })).toBe(0);
  return JSON.parse(out.join("\n")).publications;
}
type Rule = [method: string, path: RegExp, body: unknown, status?: number];
/** Something between here and the server answers the requests that match. */
const between = (...rules: Rule[]): typeof fetch => async (url, init) => {
  const hit = rules.find(([method, path]) => (init?.method ?? "GET") === method && path.test(new URL(String(url)).pathname));
  return hit ? Response.json(hit[2], { status: hit[3] ?? 200, headers: { "Reslope-Api-Version": "1" } }) : fetch(url, init);
};
const lost = { error: "not found" };
const noAnswer: Rule = ["POST", /\/publications$/, lost, 404], noUpload: Rule = ["GET", /\/uploads\/ver_\w+$/, lost, 404];
const operation = (body: unknown, status?: number): Rule => ["GET", /\/operations\//, body, status];
const unknown = { code: 1, value: undefined, error: { message: expect.stringMatching(/cannot confirm/), next: expect.stringMatching(/^reslope --base=\S+ find$/) } };

for (const command of ["publish", "update"] as const) {
  for (const [way, rules] of [["the saved answer", []], ["the lookup", [noAnswer]]] as [string, Rule[]][])
    it(command + " --visibility reports the access as it is now, found by " + way, async ({ dir, server }) => {
      const { repeat, versions, count, page, writes } = await interrupted(dir, server, command, { arrives: true });
      const from = server.state.requests.length, { slug } = page();
      expect(await repeat(between(...rules))).toMatchObject({ code: 0, value: { slug, versionId: versions().at(-1), access: "team" } });
      page().visibility = "unlisted";
      const changed = await repeat(between(...rules));
      expect(changed).toMatchObject({ code: 5, value: { slug, access: "unlisted" },
        error: { code: "partly_done", message: expect.stringContaining("the main link is unlisted now, not team: somebody may have changed it"), next: expect.stringMatching(new RegExp(` access ${slug}$`)) } });
      const unread = await repeat(between(...rules, ["GET", /\/sharing$/, { error: "no" }, 403]));
      expect(unread).toMatchObject({ code: 5, error: { message: expect.stringContaining("the access could not be read"), next: expect.stringMatching(new RegExp(` access ${slug}$`)) } });
      expect(unread.value.access).toBeUndefined();
      expect(changed.error.message + unread.error.message).not.toMatch(/rerun|same command|unknown/i);
      expect(page().visibility).toBe("unlisted");
      expect(versions()).toHaveLength(count);
      expect(writes(from).filter(row => row !== "POST /api/v1/publications")).toEqual([]);
    });

  for (const access of [true, false])
    it(command + (access ? " --visibility" : "") + " on another machine finds what the first one published", async ({ dir, server }) => {
      const { repeat, versions, count, page } = await interrupted(dir, server, command, { arrives: true, access });
      forget(dir);
      for (const _ of [1, 2, 3]) expect(await repeat()).toMatchObject({ code: 0, value: { slug: page().slug } });
      expect(versions()).toHaveLength(count);
    });

  if (command === "update") for (const access of [true, false])
    it("update" + (access ? " --visibility" : "") + " on another machine never takes the result of another artifact for its own", async ({ dir, server }) => {
      const { repeat, versions, page } = await interrupted(dir, server, command, { arrives: false, access });
      const api = new ReslopeClient({ baseUrl: server.url, token: process.env.RESLOPE_TOKEN }), other = await api.createPaste("<p>Other</p>"), count = versions().length;
      forget(dir);
      server.state.uploads.clear();
      const result = { slug: other.slug, versionId: "ver_other", url: "/s/" + other.slug };
      const refused = await repeat(between(noAnswer, operation({ status: "completed", result })));
      expect(refused).toMatchObject({ code: 4, value: undefined, error: { code: "idempotency_conflict", message: expect.stringContaining("already used for another artifact, " + other.slug) } });
      expect(refused.error.message).toContain("published nothing to " + page().slug);
      expect(versions()).toHaveLength(count);
    });

  if (command === "publish") for (const access of [true, false])
    it("publish" + (access ? " --visibility" : "") + " on another machine never takes an update for its own publication", async ({ dir, server }) => {
      const { repeat, versions, count } = await interrupted(dir, server, command, { arrives: false, access });
      forget(dir);
      server.state.uploads.clear();
      const refused = await repeat(between(noAnswer, operation({ status: "completed", result: { slug: "ebb", versionId: "ver_other", url: "/s/ebb" } })));
      expect(refused).toMatchObject({ code: 4, value: undefined, error: { code: "idempotency_conflict", message: expect.stringContaining("already used to update ebb. This attempt published nothing") } });
      expect(versions()).toHaveLength(count - 1);
    });

  it(command + " on another machine does not trust a 404 that is not the server's own", async ({ dir, server }) => {
    const { repeat, versions, count } = await interrupted(dir, server, command, { arrives: false });
    forget(dir);
    expect((await repeat(between(["PUT", /\/files\//, lost, 404]))).code).toBe(1);
    expect(await repeat(between(noUpload))).toMatchObject(unknown);
    expect(server.state.uploads.size).toBe(1);
    expect(versions()).toHaveLength(count - 1);
  });

  it(command + " --visibility sends the files again when its upload is gone and nothing was published", async ({ dir, server }) => {
    const { repeat, versions, count, page } = await interrupted(dir, server, command, { arrives: false });
    server.state.uploads.clear();
    const done = await repeat();
    expect(done).toMatchObject({ code: 0, value: { slug: page()?.slug, access: "team" } });
    expect(page().visibility).toBe("team");
    expect(versions()).toHaveLength(count);
    expect(done.value.versionId).toBe(versions().at(-1));
  });

  it(command + " leaves no second copy after a cancellation, also from another machine with the same key", async ({ dir, server }) => {
    const { repeat, versions, count } = await interrupted(dir, server, command, { arrives: false });
    await cancelOpen(server);
    const { value } = await repeat();
    expect(value.versionId).toBe(versions().at(-1));
    expect(await lookUp()).toMatchObject([{ status: "completed", artifact: { slug: value.slug } }]);
    forget(dir);
    expect(await repeat()).toMatchObject({ code: 0, value: { slug: value.slug, versionId: value.versionId } });
    expect(versions()).toHaveLength(count);
  });

  for (const order of [["profile", "second"], ["second", "profile"]])
    it(`${command} publishes once when two machines go on after a cancellation, ${order[0]} first`, async ({ dir, server }) => {
      const { repeat, versions, count } = await interrupted(dir, server, command, { arrives: false, access: false });
      cpSync(join(dir, "profile"), join(dir, "second"), { recursive: true });
      await cancelOpen(server);
      const as = (profile: string, send?: typeof fetch) => { vi.stubEnv("RESLOPE_CONFIG_DIR", join(dir, profile)); return repeat(send); };
      let arrived!: () => void, go!: () => void;
      const waiting = new Promise<void>(resolve => { arrived = resolve; }), resumed = new Promise<void>(resolve => { go = resolve; });
      const paused = as(order[0], async (url, init) => {
        if (init?.method === "PUT") { arrived(); await resumed; }
        return fetch(url, init);
      });
      await waiting;
      const other = await as(order[1]);
      vi.stubEnv("RESLOPE_CONFIG_DIR", join(dir, order[0]));
      go();
      const opener = await paused;
      expect([other.code, opener.code], JSON.stringify([other.error, opener.error])).toEqual([0, 0]);
      expect(opener.value.slug).toBe(other.value.slug);
      expect(versions()).toHaveLength(count);
      expect(await lookUp()).toMatchObject([{ status: "completed", artifact: { slug: other.value.slug, versionId: versions().at(-1) } }]);
    });

  it(command + " sends nothing when the opening of a cancelled upload cannot be looked up", async ({ dir, server }) => {
    const { repeat, versions, count, writes } = await interrupted(dir, server, command, { arrives: false, access: false });
    await cancelOpen(server);
    const from = server.state.requests.length, opening = /\/operations\/\w+(:|%3A)start(:|%3A)0$/, folder = join(dir, "profile", "uploads");
    const journal = () => { const { versionId, generation } = JSON.parse(readFileSync(join(folder, readdirSync(folder)[0]), "utf8")); return { versionId, generation }; }, before = journal();
    expect(before).toEqual({ versionId: expect.any(String), generation: 0 });
    const offline: typeof fetch = async (url, init) => { if (opening.test(String(url))) throw new TypeError("connection lost"); return fetch(url, init); };
    const answers = [[{ error: "busy" }, 503], [lost, 404], [{ error: "The recovery window has expired", code: "operation_expired" }, 410], [{}, 200], [{ status: "completed" }, 200]] as const;
    for (const send of [offline, ...answers.map(([body, status]) => between(["GET", opening, body, status]))]) {
      expect(await repeat(send)).toMatchObject({ code: 1, value: undefined });
      expect(journal()).toEqual(before);
    }
    expect(writes(from)).toEqual([]);
    const { code, value } = await repeat();
    expect(code).toBe(0);
    expect(versions()).toHaveLength(count);
    expect(await lookUp()).toMatchObject([{ status: "completed", artifact: { slug: value.slug } }]);
  });

  it(command + " --visibility publishes no second copy when the outcome cannot be known", async ({ dir, server }) => {
    const { repeat, versions, count, writes } = await interrupted(dir, server, command, { arrives: true });
    const from = server.state.requests.length;
    for (const row of [operation(lost, 404), operation({}), operation({ status: "completed" }), operation({ status: "completed", result: { slug: "bay" } }), operation({ status: "paused" })])
      expect(await repeat(between(noAnswer, row)), JSON.stringify(row[2])).toMatchObject(unknown);
    expect(await repeat(between(noAnswer, operation({ error: "The recovery window has expired", code: "operation_expired" }, 410)))).toMatchObject({ code: 1, error: { code: "operation_expired", next: expect.stringMatching(/ find$/) } });
    expect((await repeat(between(noAnswer, operation({ status: "running", expiresAt: 9 })))).error.message).toMatch(/still running/);
    expect(writes(from)).toEqual([]);
    expect(versions()).toHaveLength(count);
  });

  it(command + " --visibility does not send again while the first request may still arrive", async ({ dir, server }) => {
    const { repeat, commit, versions, count } = await interrupted(dir, server, command, { arrives: false });
    expect(await repeat(between(noAnswer, noUpload))).toMatchObject(unknown);
    expect((await commit()).ok).toBe(true);
    expect(await repeat()).toMatchObject({ code: 0, value: { versionId: versions().at(-1), access: "team" } });
    expect(versions()).toHaveLength(count);
  });

  it(command + " without --visibility sees a publication that ends while it looks", async ({ dir, server }) => {
    const { repeat, commit, versions, count, page } = await interrupted(dir, server, command, { arrives: false, access: false });
    let ended = false;
    const { code, value } = await repeat(async (url, init) => {
      if (!ended && /\/uploads\/ver_\w+$/.test(String(url))) { ended = true; expect((await commit()).ok).toBe(true); }
      return fetch(url, init);
    });
    expect({ code, ended }).toEqual({ code: 0, ended: true });
    expect(value.slug).toBe(page().slug);
    expect(versions()).toHaveLength(count);
  });
}

it("says that the server lost the result of a publication it confirmed", async ({ dir, server }) => {
  const { repeat, versions } = await interrupted(dir, server, "publish", { arrives: true });
  expect((await repeat()).code).toBe(0);
  server.state.receipts.clear();
  expect(await repeat()).toMatchObject({ code: 1, error: { message: expect.stringMatching(/cannot verify/), next: expect.stringMatching(/ find$/) } });
  expect(versions()).toHaveLength(1);
});

it("says when nobody knows whether the description was saved", async ({ dir, server }) => {
  const { repeat, page, versions } = await interrupted(dir, server, "publish", { arrives: true, extra: ["--description", "Low tide"] });
  expect((await repeat()).code).toBe(0);
  // The operation status has the content, with the access from before it was set.
  const { slug, title, kind } = page(), result = { slug, title, kind, url: "/s/" + slug, versionId: versions()[0], visibility: "private" };
  const found = await repeat(between(noAnswer, operation({ status: "completed", expiresAt: 9, result })));
  expect(found).toMatchObject({ code: 5, value: { access: "team" }, error: { message: expect.stringMatching(/not known whether the description was saved/), next: expect.stringMatching(new RegExp(` info ${slug}$`)) } });
  expect(found.error.message).not.toMatch(/rerun/i);
  const shown: string[] = [];
  expect(await run(["info", slug], { out: line => shown.push(line), err: () => {}, stdin: async () => "" })).toBe(0);
  expect(shown).toContain("description: Low tide");
});
