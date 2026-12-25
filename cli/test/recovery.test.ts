import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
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
async function interrupted(dir: string, server: FakeServer, command: Command, { arrives, access = true }: { arrives: boolean; access?: boolean }) {
  vi.stubEnv("RESLOPE_URL", server.url);
  vi.stubEnv("RESLOPE_TOKEN", server.token("ann@example.com"));
  const api = new ReslopeClient({ baseUrl: server.url, token: process.env.RESLOPE_TOKEN });
  const before = command === "update" ? await api.createPaste("<p>Ebb</p>") : undefined;
  const expected = before && (await api.listVersions(before.slug)).currentVersionId;
  vi.stubEnv("RESLOPE_ONE_SHOT_LIMIT", "1");
  const file = put(dir, "tide.html", "<html><body>Flood</body></html>");
  const args = [...before ? ["update", before.slug, file, "--expected-version", expected!] : ["publish", file], "--operation-key", "tide-1", ...access ? ["--visibility", "team"] : [], "--json"];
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
const operations = (body: unknown, status: number): typeof fetch => async (url, init) =>
  String(url).includes("/api/v1/operations/") ? Response.json(body, { status, headers: { "Reslope-Api-Version": "1" } }) : fetch(url, init);

for (const command of ["publish", "update"] as const) {
  it(command + " --visibility returns what was published when its upload is gone", async ({ dir, server }) => {
    const { repeat, versions, count, page, writes } = await interrupted(dir, server, command, { arrives: true });
    const from = server.state.requests.length;
    expect(await repeat()).toMatchObject({ code: 0, value: { slug: page().slug, versionId: versions().at(-1), access: "team" } });
    // Somebody has changed the access since. It stays, and the answer says so.
    page().visibility = "unlisted";
    expect(await repeat()).toMatchObject({ code: 5, value: { slug: page().slug, access: "unlisted" }, error: { code: "partly_done", message: expect.stringMatching(/unlisted, not team/) } });
    expect(page().visibility).toBe("unlisted");
    expect(versions()).toHaveLength(count);
    expect(new Set(writes(from))).toEqual(new Set(["POST /api/v1/publications"]));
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

  it(command + " --visibility publishes no second copy when the outcome cannot be known", async ({ dir, server }) => {
    const { repeat, versions, count, writes } = await interrupted(dir, server, command, { arrives: true });
    const from = server.state.requests.length;
    expect(await repeat(operations({ error: "not found" }, 404))).toMatchObject({ code: 1, value: undefined,
      error: { message: expect.stringMatching(/cannot confirm/), next: expect.stringMatching(/^reslope --base=\S+ find$/) } });
    expect((await repeat(operations({ status: "running", expiresAt: 9 }, 200))).error.message).toMatch(/still running/);
    expect(new Set(writes(from))).toEqual(new Set(["POST /api/v1/publications"]));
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
