import { AsyncLocalStorage } from "node:async_hooks";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { setTimeout as pause } from "node:timers/promises";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { disableUser } from "@/lib/admin";
import { sha256hex } from "@/lib/crypto";
import { rbacQuery } from "@/lib/db";
import { getPublishToken, insertPublishToken, revokePublishToken } from "@/lib/db-accounts";
import { getUploadSessionRow } from "@/lib/db-uploads";
import { flushAfterResponseForTests } from "@/lib/deferred-work";
import { dropExpiredPackageJobs, runNextPackageJob } from "@/lib/package-jobs";
import { takeJob } from "@/lib/packages/jobs";
import { __resetRateLimitForTests } from "@/lib/ratelimit";
import { getPublisher } from "@/lib/storage";
import { routes } from "../apps/api/src/http/listener";
import { bearer, draft, home, member, separateAccounts, type Member } from "./fixtures/agent-account";
import { apps, callback } from "./fixtures/oauth-app";

/** Runs after each look at who is asking. */
const hook = vi.hoisted(() => ({ looked: undefined as (() => Promise<void>) | undefined }));
vi.mock("@/lib/session", async load => {
  const real = await load<typeof import("@/lib/session")>();
  return { ...real, resolveSession: (async (...look) => {
    const session = await real.resolveSession(...look);
    await hook.looked?.();
    return session;
  }) as typeof real.resolveSession };
});
/** Each runs once, at the moment it is named after. */
const moments = vi.hoisted(() => ({} as { opened?: () => Promise<unknown>; claimed?: () => Promise<unknown>; discarding?: () => Promise<unknown>; queued?: () => Promise<unknown>; taken?: () => Promise<unknown> }));
async function reach(name: keyof typeof moments) {
  const run = moments[name];
  delete moments[name];
  return run?.();
}
vi.mock("@/lib/upload-session", async load => {
  const real = await load<typeof import("@/lib/upload-session")>();
  let opened = 0;
  return { ...real, async getUploadSession(...which) {
    const upload = await real.getUploadSession(...which);
    // Cancelling opens the upload for the origin check and once more before it acts.
    if (moments.opened && ++opened === 2) { opened = 0; await reach("opened"); }
    return upload;
  }, claimUpload: (upload, work) => real.claimUpload(upload, async () => {
    await reach("claimed");
    return work();
  }), async discardUploadSession(id) {
    if (await reach("discarding") === false) return false;
    return real.discardUploadSession(id);
  } } satisfies typeof real;
});
vi.mock("@/lib/packages/jobs", async load => {
  const real = await load<typeof import("@/lib/packages/jobs")>();
  return { ...real, async queueJob(...job) {
    await real.queueJob(...job);
    await reach("queued");
  }, async takeJob(...job) {
    const taken = await real.takeJob(...job);
    await reach("taken");
    return taken;
  } } satisfies typeof real;
});

separateAccounts();
apps();
beforeEach(() => { hook.looked = undefined; for (const name of Object.keys(moments)) delete moments[name as keyof typeof moments]; });

const app = routes("", new AbortController().signal);
type Headers = Record<string, string>;

async function send(method: string, path: string, headers: Headers = {}, data?: unknown) {
  __resetRateLimitForTests();
  const response = await app.request(home + "/api/v1/" + path, {
    method, body: typeof data === "string" || data === undefined ? data : JSON.stringify(data),
    headers: { ...(data !== undefined && { "content-type": "application/json" }), ...headers },
  });
  const text = await response.text();
  await flushAfterResponseForTests();
  return { status: response.status, text, cookie: response.headers.get("set-cookie")?.split(";")[0] ?? "", get json() { return JSON.parse(text); } };
}
const made = async (...call: Parameters<typeof send>) => {
  const answer = await send(...call);
  expect(answer.status, call[1] + answer.text).toBeLessThan(300);
  return answer.json;
};
function signal() {
  let resolve = () => {};
  const promise = new Promise<void>(done => { resolve = done; });
  return { promise, resolve };
}
const brief = ({ status, json }: Awaited<ReturnType<typeof send>>) => [status, json.code];

async function token(user: Member) {
  const secret = "ahp_" + randomBytes(32).toString("base64url").slice(0, 43), id = sha256hex(secret);
  await insertPublishToken({ id, userId: user.id, name: "Laptop", createdAt: Date.now() });
  return { id, headers: bearer(secret) as Headers, alive: async () => (await getPublishToken(id))!.revokedAt == null, revoke: () => revokePublishToken(id, user.id) };
}

/** Signs an app in for this person and gives the header with its access token. */
async function appToken(user: Member, scope = "openid artifacts:read"): Promise<Headers> {
  const verifier = randomBytes(32).toString("base64url"), client = { client_id: "reslope-app", redirect_uri: "http://127.0.0.1:4777/signed-in" };
  const params = new URLSearchParams({ ...client, response_type: "code", scope, resource: home + "/api", state: "s",
    code_challenge: createHash("sha256").update(verifier).digest("base64url"), code_challenge_method: "S256" });
  const code = (await callback(user, params)).searchParams.get("code")!;
  const answer = await app.request(home + "/oauth/token", { method: "POST",
    body: new URLSearchParams({ ...client, grant_type: "authorization_code", code, code_verifier: verifier }) });
  return bearer((await answer.json()).access_token);
}
const mayWrite = "openid artifacts:read artifacts:write";

describe("Ending the token that a request carries", () => {
  const end = (headers?: Headers) => send("DELETE", "me/tokens/current", headers);

  it("ends this one everywhere and no other", async () => {
    const ada = await member(), ben = await member();
    const [laptop, server, bens] = [await token(ada), await token(ada), await token(ben)];
    const answer = await end(laptop.headers);
    expect([answer.status, answer.json]).toEqual([200, { ok: true }]);
    for (const [method, path, data] of [
      ["GET", "notifications"], ["POST", "notifications", {}], ["POST", "artifacts", draft],
      ["POST", "uploads", {}], ["DELETE", "uploads/ver_1"], ["DELETE", "me/tokens/current"],
    ] as const) expect(brief(await send(method, path, laptop.headers, data)), path).toEqual([401, "token_revoked"]);
    expect((await send("GET", "me/artifacts", laptop.headers)).status).toBe(401);
    expect((await app.request(home + "/mcp", { method: "POST", headers: laptop.headers, body: "{}" })).status).toBe(401);
    expect([await laptop.alive(), await server.alive(), await bens.alive()]).toEqual([false, true, true]);
    for (const headers of [ada.headers, server.headers, bens.headers]) expect((await send("GET", "me/artifacts", headers)).status).toBe(200);
  });

  it("refuses every other credential and says what ends it", async () => {
    vi.stubEnv("RESLOPE_PUBLISH_API_TOKEN", "operator");
    const ada = await member(), saved = await token(ada), readOnly = await appToken(ada), full = await appToken(ada, mayWrite);
    const identityOnly = await appToken(ada, "openid");
    for (const [headers, status, advice] of [
      [ada.headers, 403, "POST /api/v1/auth/logout"], [readOnly, 403, "POST /oauth/revoke"], [full, 403, "POST /oauth/revoke"], [identityOnly, 403, "POST /oauth/revoke"],
      [{}, 401, "personal token"], [bearer("operator"), 401, "personal token"],
    ] as const) {
      const answer = await end(headers);
      expect([answer.status, answer.json.error]).toEqual([status, expect.stringContaining(advice)]);
    }
    expect(brief(await end(bearer("ahp_" + "x".repeat(43))))).toEqual([401, "token_unknown"]);
    expect(await saved.alive()).toBe(true);
    for (const headers of [ada.headers, readOnly, full]) expect((await send("GET", "me/artifacts", headers)).status).toBe(200);
  });

  it("keeps the address of a token by its id for the browser", async () => {
    const ada = await member(), laptop = await token(ada), server = await token(ada);
    await insertPublishToken({ id: "current", userId: ada.id, name: "Named like the address", createdAt: Date.now() });
    expect((await end(ada.headers)).status).toBe(403);
    expect((await getPublishToken("current"))!.revokedAt).toBeNull();
    for (const from of [{}, { origin: home }] as Headers[]) expect((await send("DELETE", "me/tokens/" + server.id, { ...from, ...laptop.headers })).status).toBe(403);
    expect(await server.alive()).toBe(true);
    for (const method of ["GET", "POST", "PUT"]) expect((await app.request(home + "/api/v1/me/tokens/current", { method, headers: ada.headers })).status).toBe(405);
    expect((await send("DELETE", "me/tokens/" + server.id, ada.headers)).status).toBe(200);
  });
});

describe("Giving up an upload", () => {
  const cancel = async (id: string, headers?: Headers) => {
    const answer = await send("DELETE", "uploads/" + id, headers);
    return [answer.status, answer.json.cancelled ?? answer.json.code];
  };
  async function upload(headers: Headers, data: object = {}) {
    const opened = await send("POST", "uploads", headers, { title: "Transect", ...data });
    expect(opened.status, opened.text).toBe(201);
    const id = opened.json.versionId as string, cookie = headers.cookie ? "" : opened.cookie;
    await made("PUT", `uploads/${id}/files/index.html`, { ...headers, ...(cookie && { cookie }) }, "<h1>Transect</h1>");
    const { siteId } = (await getUploadSessionRow(id))!;
    return { id, cookie, open: async () => !!await getUploadSessionRow(id), files: () => getPublisher().list(siteId, id) };
  }

  it("works for the person who started it, in the browser, with a token and in an app", async () => {
    const ada = await member();
    for (const headers of [ada.headers, (await token(ada)).headers, await appToken(ada, mayWrite)]) {
      const draft = await upload(ada.headers);
      expect(await cancel(draft.id, headers)).toEqual([200, true]);
      expect([await draft.open(), await draft.files()]).toEqual([false, []]);
      expect(await cancel(draft.id, headers)).toEqual([200, false]);
      expect((await send("POST", `uploads/${draft.id}/commit`, ada.headers, {})).status).toBe(404);
    }
  });

  it("says the same about another person's upload as about none, and leaves it", async () => {
    const ada = await member(), ben = await member(), old = await token(ada), draft = await upload(ada.headers);
    for (const headers of [ben.headers, (await token(ben)).headers, {}]) {
      const [theirs, none] = [await send("DELETE", "uploads/" + draft.id, headers), await send("DELETE", "uploads/ver_none", headers)];
      expect([theirs.status, theirs.text]).toEqual([200, '{"cancelled":false}']);
      expect([none.status, none.text]).toEqual([theirs.status, theirs.text]);
    }
    expect(await cancel(draft.id, await appToken(ada))).toEqual([403, "insufficient_scope"]);
    await old.revoke();
    expect(await cancel(draft.id, old.headers)).toEqual([401, "token_revoked"]);
    expect([await draft.open(), await draft.files()]).toEqual([true, ["index.html"]]);
  });

  it("belongs to the browser that started it without an account", async () => {
    const draft = await upload({ origin: home }), other = await upload({ origin: home });
    expect(draft.cookie).not.toBe(other.cookie);
    expect(await cancel(draft.id, { origin: home, cookie: other.cookie })).toEqual([200, false]);
    expect(await cancel(draft.id, { origin: home })).toEqual([200, false]);
    expect(await draft.open()).toBe(true);
    expect(await cancel(draft.id, { origin: home, cookie: draft.cookie })).toEqual([200, true]);
    expect([await draft.open(), await other.open()]).toEqual([false, true]);
  });

  it("is refused from another site", async () => {
    const ada = await member(), { slug } = await made("POST", "artifacts", ada.headers, draft);
    for (const [headers, data] of [[ada.headers, {}], [ada.headers, { slug }], [{ origin: home }, {}]] as const) {
      const draft = await upload(headers, data), cookie = draft.cookie || ada.headers.cookie;
      for (const from of [{ origin: "https://elsewhere.example" }, {}] as Headers[]) {
        expect((await send("DELETE", "uploads/" + draft.id, { ...from, cookie })).status).toBe(401);
      }
      expect(await draft.open()).toBe(true);
      expect(await cancel(draft.id, { origin: home, cookie })).toEqual([200, true]);
    }
  });

  it("waits for a package that is being processed, and leaves what it published", async () => {
    const ada = await member(), { headers } = await token(ada);
    const draft = await upload(headers, { package: { source: "folder" } });
    expect((await send("POST", `uploads/${draft.id}/commit?async=1`, headers, {})).status).toBe(202);
    expect((await send("DELETE", "uploads/" + draft.id, headers)).status).toBe(409);
    // A worker that took the job and died an hour ago, so that the next one takes it over.
    expect(await takeJob(rbacQuery, draft.id, randomUUID(), Date.now() - 3_600_000)).not.toBeNull();
    expect((await send("DELETE", "uploads/" + draft.id, headers)).status).toBe(409);
    expect(await runNextPackageJob()).toBe(true);
    const { status, result } = await made("GET", "uploads/" + draft.id, headers);
    expect(status).toBe("completed");
    expect(await cancel(draft.id, headers)).toEqual([200, false]);
    expect((await send("GET", "artifacts/" + result.slug, headers)).status).toBe(200);
  });

  const pack = { package: { source: "folder" } };
  const submit = (id: string, headers: Headers) => send("POST", `uploads/${id}/commit?async=1`, headers, {});
  const fail = (id: string) => rbacQuery("UPDATE package_jobs SET state='failed',retryable=1 WHERE version_id=$1", [id]);
  it("lists only open uploads and gives the same details by ID, including unfinished archive bytes", async () => {
    const { headers } = await member(), { slug } = await made("POST", "artifacts", headers, draft);
    const single = await upload(headers, { slug }), folder = await upload(headers, pack);
    const archive = async () => (await made("POST", "uploads", headers, { package: { source: "archive", name: "survey.zip" } })).versionId;
    const whole = await archive(), partial = await archive();
    await made("PUT", "uploads/" + whole + "/files/original", headers, "archive");
    const chunk = (query: string, bytes: string) => made("PUT", "uploads/" + partial + "/chunks?" + query, headers, bytes);
    await chunk("index=0&final=0", "first");
    const submitted = await upload(headers, pack), expired = await upload(headers);
    expect((await submit(submitted.id, headers)).status).toBe(202);
    await rbacQuery("UPDATE upload_sessions SET created_at=1 WHERE version_id=$1", [expired.id]);
    const now = Date.now();
    const rows = [
      { versionId: partial, source: "archive", name: "survey.zip", title: null, targetSlug: null, receivedFiles: 0, receivedBytes: 5 },
      { versionId: whole, source: "archive", name: "survey.zip", title: null, targetSlug: null, receivedFiles: 1, receivedBytes: 7 },
      { versionId: folder.id, source: "folder", name: null, title: "Transect", targetSlug: null, receivedFiles: 1, receivedBytes: 17 },
      { versionId: single.id, source: null, name: null, title: "Transect", targetSlug: slug, receivedFiles: 1, receivedBytes: 17 },
    ].map((row, i) => ({ ...row, createdAt: now - i, expiresAt: now - i + 6 * 3600_000 }));
    for (const row of rows) await rbacQuery("UPDATE upload_sessions SET created_at=$1 WHERE version_id=$2", [row.createdAt, row.versionId]);
    expect(await made("GET", "uploads", headers)).toEqual({ uploads: rows });
    for (const row of rows) expect(await made("GET", "uploads/" + row.versionId, headers)).toMatchObject({ ...row, status: "uploading" });
    await chunk("index=1&final=1", "end");
    expect((await made("GET", "uploads", headers)).uploads[0]).toEqual({ ...rows[0], receivedFiles: 1, receivedBytes: 8 });
    await fail(submitted.id);
    expect((await made("GET", "uploads", headers)).uploads).toHaveLength(4);
  });

  it("lists at most the newest 50 open uploads", async () => {
    const { headers } = await member(), now = Date.now(), ids = [];
    for (let i = 0; i < 51; i++) {
      const { versionId } = await made("POST", "uploads", headers, {});
      await rbacQuery("UPDATE upload_sessions SET created_at=$1 WHERE version_id=$2", [now - i, versionId]);
      ids.push(versionId);
    }
    expect((await made("GET", "uploads", headers)).uploads.map((row: { versionId: string }) => row.versionId)).toEqual(ids.slice(0, 50));
  });

  it("keeps open uploads, jobs and their operation keys private to the caller", async () => {
    const ada = await member(), ben = await member(), own = await appToken(ada);
    const open = await upload(ada.headers), job = await upload(ada.headers, pack), key = randomUUID();
    const visitor = await upload({ origin: home });
    const guest = { cookie: visitor.cookie };
    expect((await submit(job.id, { ...ada.headers, "idempotency-key": key })).status).toBe(202);
    expect((await made("GET", "uploads", own)).uploads).toMatchObject([{ versionId: open.id }]);
    expect((await made("GET", "uploads", guest)).uploads).toMatchObject([{ versionId: visitor.id }]);
    expect((await made("GET", "operations/" + key, own)).upload).toMatchObject({ versionId: job.id, status: "queued" });
    for (const other of [ben.headers, guest, await appToken(ben)]) {
      expect((await made("GET", "uploads", other)).uploads).toHaveLength(other === guest ? 1 : 0);
      for (const path of ["uploads/" + open.id, "uploads/" + job.id, "operations/" + key]) {
        expect((await send("GET", path, other)).status).toBe(404);
      }
    }
    expect(await made("GET", "uploads")).toEqual({ uploads: [] });
    const identity = await appToken(ada, "openid");
    for (const path of ["uploads", "uploads/jobs", "uploads/" + open.id, "operations/" + key])
      expect(brief(await send("GET", path, identity))).toEqual([403, "insufficient_scope"]);
    expect((await send("GET", "uploads", { ...ada.headers, "x-reslope-account": ben.id })).status).toBe(409);
    await fail(job.id);
  });

  it("reopens the same start key and binds the publication key to just one replacement", async () => {
    const { headers } = await member(), start = { ...headers, "idempotency-key": randomUUID() };
    const publication = { ...headers, "idempotency-key": randomUUID() };
    const open = () => made("POST", "uploads", start, pack);
    const { versionId: old } = await open();
    const write = (id: string) => made("PUT", `uploads/${id}/files/index.html`, headers, "<p>Survey</p>");
    await write(old);
    expect((await submit(old, publication)).status).toBe(202);
    await fail(old);
    expect(await open()).toEqual({ versionId: old });
    expect(await cancel(old, headers)).toEqual([200, true]);
    expect(brief(await send("GET", "operations/" + publication["idempotency-key"], headers))).toEqual([404, "operation_not_found"]);
    const { versionId: next } = await open();
    expect(next).not.toBe(old);
    expect(await open()).toEqual({ versionId: next });
    await write(next);
    const answers = await Promise.all([submit(next, publication), submit(next, publication)]);
    expect(answers.map(reply => reply.status).sort()).toEqual([202, 409]);
    expect(await runNextPackageJob()).toBe(true);
    expect((await submit(next, publication)).json.versionId).toBe(next);
    expect((await submit(old, publication)).status).toBe(409);
    expect(await rbacQuery("SELECT id FROM versions WHERE id IN ($1,$2)", [old, next])).toEqual([{ id: next }]);
  });

  it("accepts a new upload ID for a keyed publication only after cancellation", async () => {
    const { headers } = await member(), first = await upload(headers, pack), second = await upload(headers, pack);
    const keyed = { ...headers, "idempotency-key": randomUUID() };
    const publish = (upload_id: string) => send("POST", "publications", keyed, { upload_id, visibility: "private" });
    expect((await publish(first.id)).status).toBe(202);
    await fail(first.id);
    expect(brief(await publish(second.id))).toEqual([409, "idempotency_conflict"]);
    expect(await cancel(first.id, headers)).toEqual([200, true]);
    expect((await publish(second.id)).status).toBe(202);
    expect(await runNextPackageJob()).toBe(true);
    expect((await publish(second.id)).json.versionId).toBe(second.id);
    expect(brief(await publish(first.id))).toEqual([409, "idempotency_conflict"]);
  });

  it("removes only the opening receipt of an unsubmitted upload", async () => {
    const owner = await member(), other = await member(), key = randomUUID();
    const open = ({ headers }: Member, receipt = key) => made("POST", "uploads", { ...headers, "idempotency-key": receipt }, pack);
    const first = await open(owner), secondKey = randomUUID(), second = await open(owner, secondKey);
    await open(other);
    // Even the same answer in another account is outside this cancellation.
    await rbacQuery("UPDATE publish_operations SET result=$1 WHERE owner_key=$2", [JSON.stringify(first), "u:" + other.id]);
    // The clock of the server that took the key can be ahead of the one that opened the upload.
    await rbacQuery("UPDATE publish_operations SET expires_at=expires_at+60000 WHERE owner_key=$1", ["u:" + owner.id]);
    expect(await cancel(first.versionId, owner.headers)).toEqual([200, true]);
    expect(await open(owner)).not.toEqual(first);
    expect(await open(owner, secondKey)).toEqual(second);
    expect(await open(other)).toEqual(first);
  });

  describe("Several files sent at once with a key", () => {
    async function publication() {
      const { headers } = await member(), title = randomUUID();
      const files = [{ path: "index.html", content: "<h1>Transect</h1>" }, { path: "map.txt", content: "North" }];
      const uploads = async () => (await rbacQuery("SELECT version_id FROM upload_sessions WHERE title=$1", [title])).map(row => String(row.version_id));
      return {
        title, uploads, publish: () => send("POST", "publications", { ...headers, "idempotency-key": title }, { title, files }),
        expire: () => rbacQuery("UPDATE upload_sessions SET created_at=1 WHERE title=$1", [title]),
      };
    }

    it("are published once after the uploads of two earlier tries have expired", async () => {
      const { title, uploads, publish, expire } = await publication(), earlier: string[] = [];
      vi.stubEnv("RESLOPE_MAX_BYTES", "10");
      for (const _ of [1, 2]) {
        expect((await publish()).status).toBe(400);
        earlier.push(...await uploads());
        await expire();
      }
      expect(new Set(earlier).size).toBe(2);
      vi.stubEnv("RESLOPE_MAX_BYTES", undefined);
      const { status, json } = await publish();
      expect(status).toBe(202);
      expect(earlier).not.toContain(json.versionId);
      expect((await publish()).json.versionId).toBe(json.versionId);
      expect(await runNextPackageJob()).toBe(true);
      expect((await publish()).json).toMatchObject({ versionId: json.versionId, slug: expect.any(String) });
      expect(await rbacQuery("SELECT id FROM sites WHERE title=$1", [title])).toHaveLength(1);
    });

    it.each(["failed", "never ran", "published"])("are published once when the job of an earlier try %s and has expired", async end => {
      const { title, uploads, publish, expire } = await publication();
      expect((await publish()).status).toBe(202);
      const [first] = await uploads();
      if (end === "failed") await fail(first);
      if (end === "published") expect(await runNextPackageJob()).toBe(true);
      await expire();
      await rbacQuery("UPDATE package_jobs SET expires_at=1 WHERE version_id=$1", [first]);
      await dropExpiredPackageJobs();
      const again = await publish();
      expect(again.json.versionId === first).toBe(end === "published");
      expect(await runNextPackageJob()).toBe(end !== "published");
      expect((await publish()).json).toMatchObject({ versionId: again.json.versionId, slug: expect.any(String) });
      expect(await rbacQuery("SELECT id FROM sites WHERE title=$1", [title])).toHaveLength(1);
    });
  });

  it("leaves a key to a later attempt when the job of an earlier one has expired", async () => {
    const { headers } = await member(), { id } = await upload(headers, pack), key = randomUUID(), lease = randomUUID();
    await submit(id, { ...headers, "idempotency-key": key });
    const [{ payload }] = await rbacQuery("SELECT payload FROM package_jobs WHERE version_id=$1", [id]);
    await rbacQuery("UPDATE publish_operations SET lease=$1 WHERE id=$2", [lease, JSON.parse(String(payload)).operation.id]);
    await rbacQuery("UPDATE package_jobs SET expires_at=1 WHERE version_id=$1", [id]);
    await dropExpiredPackageJobs();
    expect(await rbacQuery("SELECT version_id FROM package_jobs WHERE version_id=$1", [id])).toEqual([]);
    expect(await rbacQuery("SELECT state FROM publish_operations WHERE lease=$1", [lease])).toEqual([{ state: "running" }]);
  });

  it("preserves a completed publication even if a failed job still names its lease", async () => {
    const { id: ownerId, headers } = await member(), key = randomUUID();
    const publish = () => made("POST", "artifacts", { ...headers, "idempotency-key": key }, draft);
    const published = await publish();
    const [operation] = await rbacQuery("SELECT id,lease FROM publish_operations WHERE owner_key=$1 AND state='completed'", ["u:" + ownerId]);
    expect(operation).toBeDefined();
    const { id } = await upload(headers, pack);
    await submit(id, headers);
    await rbacQuery("UPDATE package_jobs SET state='failed',payload=$1 WHERE version_id=$2", [JSON.stringify({ operation }), id]);
    expect(await cancel(id, headers)).toEqual([200, true]);
    expect((await publish()).versionId).toBe(published.versionId);
  });

  it("preserves another owner's operation even with a stale reference to it", async () => {
    const { headers } = await member(), other = await member(), key = randomUUID();
    const mine = await upload(headers, pack), theirs = await upload(other.headers, pack);
    await submit(theirs.id, { ...other.headers, "idempotency-key": key });
    await fail(theirs.id);
    await submit(mine.id, headers);
    await rbacQuery("UPDATE package_jobs SET state='failed',payload=(SELECT payload FROM package_jobs WHERE version_id=$1) WHERE version_id=$2", [theirs.id, mine.id]);
    expect(await cancel(mine.id, headers)).toEqual([200, true]);
    expect((await made("GET", "operations/" + key, other.headers)).upload.versionId).toBe(theirs.id);
  });

  it("never reports or releases a subsequent lease for the same key", async () => {
    const { headers } = await member(), { id } = await upload(headers, pack), key = randomUUID();
    expect((await submit(id, { ...headers, "idempotency-key": key })).status).toBe(202);
    await fail(id);
    const [{ payload }] = await rbacQuery("SELECT payload FROM package_jobs WHERE version_id=$1", [id]);
    await rbacQuery("UPDATE publish_operations SET lease=$1 WHERE id=$2", [randomUUID(), JSON.parse(String(payload)).operation.id]);
    const lookup = () => made("GET", "operations/" + key, headers);
    expect(await lookup()).toEqual({ status: "running", expiresAt: expect.any(Number) });
    expect(await cancel(id, headers)).toEqual([200, true]);
    expect(await lookup()).toEqual({ status: "running", expiresAt: expect.any(Number) });
  });

  it.each(["cancel", "retry"])("keeps the key with the winner when %s wins the race", async winner => {
    const { headers } = await member(), { id } = await upload(headers, pack), key = randomUUID();
    const commit = () => submit(id, { ...headers, "idempotency-key": key });
    const lookup = () => made("GET", "operations/" + key, headers);
    expect((await commit()).status).toBe(202);
    expect((await send("DELETE", "uploads/" + id, headers)).status).toBe(409);
    expect(await takeJob(rbacQuery, id, randomUUID(), Date.now())).not.toBeNull();
    expect(await lookup()).toMatchObject({ status: "running", upload: { versionId: id, status: "processing" } });
    await fail(id);
    expect(await lookup()).toMatchObject({ status: "running", upload: { versionId: id, status: "failed", retryable: true } });
    expect((await commit()).status).toBe(409);
    let retried = 0;
    moments[winner === "retry" ? "opened" : "discarding"] = async () => {
      retried = (await send("POST", "uploads/" + id + "/retry", headers, {})).status;
    };
    const cancelled = await send("DELETE", "uploads/" + id, headers);
    if (winner === "cancel") {
      expect(cancelled.json).toEqual({ cancelled: true });
      expect(retried).toBe(404);
      expect(brief(await send("GET", "operations/" + key, headers))).toEqual([404, "operation_not_found"]);
      expect(await runNextPackageJob()).toBe(false);
    } else {
      expect([retried, cancelled.status]).toEqual([202, 409]);
      expect((await commit()).status).toBe(409);
      expect(await runNextPackageJob()).toBe(true);
      expect(await lookup()).toMatchObject({ status: "completed", result: { versionId: id } });
      expect(await lookup()).not.toHaveProperty("upload");
      expect((await commit()).json.versionId).toBe(id);
      expect(await cancel(id, headers)).toEqual([200, false]);
    }
    expect(await rbacQuery("SELECT id FROM versions WHERE id=$1", [id])).toHaveLength(winner === "retry" ? 1 : 0);
  });

  it.each(["submitted", "retried"])("leaves a package that is %s and taken by a worker on the way", async how => {
    const { headers } = await token(await member()), draft = await upload(headers, pack);
    if (how === "retried") { await submit(draft.id, headers); await fail(draft.id); }
    const taken = signal(), go = signal();
    let accepted = 0, worker: Promise<boolean> | undefined;
    moments.opened = async () => {
      accepted = (how === "retried" ? await send("POST", `uploads/${draft.id}/retry`, headers, {}) : await submit(draft.id, headers)).status;
      moments.taken = async () => { taken.resolve(); await go.promise; };
      worker = runNextPackageJob();
      await taken.promise;
    };
    const answer = await send("DELETE", "uploads/" + draft.id, headers);
    go.resolve();
    expect([accepted, await worker, answer.status]).toEqual([202, true, 409]);
    expect((await made("GET", "uploads/" + draft.id, headers)).status).toBe("completed");
  });

  it("waits for a submission that is being saved", async () => {
    const { headers } = await token(await member()), draft = await upload(headers, pack), saving = signal();
    moments.queued = async () => { saving.resolve(); await pause(500); };
    const submission = submit(draft.id, headers);
    await saving.promise;
    expect((await send("DELETE", "uploads/" + draft.id, headers)).status).toBe(409);
    expect((await submission).status).toBe(202);
    expect(await runNextPackageJob()).toBe(true);
    expect((await made("GET", "uploads/" + draft.id, headers)).status).toBe("completed");
  });

  it("accepts no submission once it has begun", async () => {
    const { headers } = await token(await member()), draft = await upload(headers, pack);
    let submission = 0;
    moments.discarding = async () => { submission = (await submit(draft.id, headers)).status; };
    expect(await cancel(draft.id, headers)).toEqual([200, true]);
    expect([submission, await draft.files()]).toEqual([409, []]);
    expect(await rbacQuery("SELECT version_id FROM package_jobs WHERE version_id=$1", [draft.id])).toEqual([]);
  });

  it("says false when the upload was published on the way", async () => {
    const { headers } = await token(await member()), draft = await upload(headers);
    let published: Awaited<ReturnType<typeof send>> | undefined;
    moments.opened = async () => { published = await send("POST", `uploads/${draft.id}/commit`, headers, {}); };
    expect(await cancel(draft.id, headers)).toEqual([200, false]);
    expect(published?.status).toBe(201);
    expect(await draft.files()).toContain("index.html");
    expect((await send("GET", "artifacts/" + published!.json.slug, headers)).status).toBe(200);
  });

  it("clears a package that failed", async () => {
    const { headers } = await token(await member()), draft = await upload(headers, pack);
    await submit(draft.id, headers);
    await fail(draft.id);
    expect(await cancel(draft.id, headers)).toEqual([200, true]);
    expect(await cancel(draft.id, headers)).toEqual([200, false]);
  });

  it("removes nothing once its claim has run out and the upload was published", async () => {
    const { headers } = await member(), opening = { ...headers, "idempotency-key": randomUUID() };
    const { id } = await upload(opening, pack), records = () => Promise.all([
      rbacQuery("SELECT state,result FROM package_jobs WHERE version_id=$1", [id]),
      rbacQuery("SELECT state FROM publish_operations WHERE result=$1", [JSON.stringify({ versionId: id })])]);
    await submit(id, headers);
    await fail(id);
    let before: unknown;
    moments.claimed = async () => {
      await rbacQuery("UPDATE upload_sessions SET package_lease_until=0 WHERE version_id=$1", [id]);
      expect((await send("POST", `uploads/${id}/retry`, headers, {})).status).toBe(202);
      expect(await runNextPackageJob()).toBe(true);
      await fail(id); // As when only the settings that came with it could not be saved.
      before = await records();
    };
    expect((await send("DELETE", "uploads/" + id, headers)).status).toBe(409);
    expect(before).toEqual([[{ state: "failed", result: expect.stringContaining(id) }], [{ state: "completed" }]]);
    expect(await records()).toEqual(before);
  });

  it("can cancel again if discarding the files failed after removing the job", async () => {
    const { headers } = await member(), draft = await upload(headers, pack);
    await submit(draft.id, headers);
    await fail(draft.id);
    moments.discarding = async () => false;
    expect((await send("DELETE", "uploads/" + draft.id, headers)).status).toBe(409);
    expect((await made("GET", "uploads/" + draft.id, headers)).status).toBe("uploading");
    expect(await draft.files()).toContain("index.html");
    expect(await cancel(draft.id, headers)).toEqual([200, true]);
    expect([await draft.open(), await draft.files()]).toEqual([false, []]);
  });

  it.each(["meanwhile", "afterwards"])("offers no retry of a package that was given up: %s", async when => {
    const { headers } = await token(await member()), draft = await upload(headers, pack);
    await submit(draft.id, headers);
    await fail(draft.id);
    let retried = 0;
    const retry = async () => { retried = (await send("POST", `uploads/${draft.id}/retry`, headers, {})).status; };
    if (when === "meanwhile") moments.discarding = retry;
    expect(await cancel(draft.id, headers)).toEqual([200, true]);
    if (when === "afterwards") await retry();
    expect(retried).toBe(404);
    expect(brief(await send("GET", "uploads/" + draft.id, headers))).toEqual([404, "upload_not_found"]);
    expect(await runNextPackageJob()).toBe(false);
    expect([await draft.open(), await draft.files()]).toEqual([false, []]);
  });
});

describe("Notifications with a token", () => {
  /** Ada published something, Ben started a discussion there, and Ada replied. Ben has one notification. */
  async function reply() {
    const ada = await member(), ben = await member();
    const { slug, versionId } = await made("POST", "artifacts", ada.headers, draft);
    await made("PUT", `artifacts/${slug}/sharing`, ada.headers, { visibility: "public" });
    const [{ id: siteId }] = await rbacQuery("SELECT id FROM sites WHERE slug=$1", [slug]);
    const scope = { siteId, versionId, entry: { kind: "main" } };
    const thread = (await made("POST", `artifacts/${slug}/comments`, ben.headers, { scope, clientRequestId: randomUUID(), body: "More contrast",
      anchor: { kind: "document", schemaVersion: 1, filePath: "index.html" } })).thread.id;
    await made("POST", `artifacts/${slug}/comments/${thread}/messages`, ada.headers, { clientRequestId: randomUUID(), body: "Use blue" });
    return { ada, ben, slug };
  }
  const list = (headers: Headers, query = "") => made("GET", "notifications" + query, headers);
  // PostgreSQL keeps the rows of earlier tests, so this asks for one person.
  const marked = ({ id }: Member) => rbacQuery("SELECT id FROM user_notifications WHERE recipient_user_id=$1 AND read_at IS NOT NULL", [id]);
  const unread = async (headers: Headers) => (await list(headers, "?badge=1")).hasUnread;

  it("shows what the person sees, and reading the list marks nothing", async () => {
    const { ada, ben } = await reply(), { headers } = await token(ben), readOnly = await appToken(ben);
    const seen = await list(ben.headers);
    expect(seen.items).toMatchObject([{ excerpt: "Use blue", readAt: null, available: true }]);
    for (const caller of [headers, readOnly, headers]) {
      expect(await list(caller)).toEqual(seen);
      expect(await list(caller, "?unread=1")).toEqual(await list(ben.headers, "?unread=1"));
      expect(await unread(caller)).toBe(true);
    }
    const adas = await token(ada);
    expect([(await list(adas.headers)).items, await unread(adas.headers)]).toEqual([[], false]);
  });

  it("marks as read for this person only, and not with a token that may only read", async () => {
    const { ada, ben } = await reply(), [{ id }] = (await list(ben.headers)).items;
    expect(brief(await send("POST", "notifications", await appToken(ben), { id }))).toEqual([403, "insufficient_scope"]);
    await made("POST", "notifications", (await token(ada)).headers, { id });
    await made("POST", "notifications", (await token(ada)).headers, {});
    expect(await unread(ben.headers)).toBe(true);
    await made("POST", "notifications", (await token(ben)).headers, { id });
    expect(await unread(ben.headers)).toBe(false);
    expect((await list(ben.headers)).items[0].readAt).toEqual(expect.any(Number));
  });

  it("hides the text once the person has lost access", async () => {
    const { ada, ben, slug } = await reply(), { headers } = await token(ben);
    await made("PUT", `artifacts/${slug}/sharing`, ada.headers, { visibility: "private" });
    const answer = await send("GET", "notifications", headers);
    expect(answer.json).toEqual(await list(ben.headers));
    expect(answer.json.items).toMatchObject([{ available: false }]);
    expect(answer.text).not.toContain("Use blue");
    expect(await unread(headers)).toBe(false);
  });

  it("refuses a token that has ended, its disabled owner and anyone without an account", async () => {
    vi.stubEnv("RESLOPE_PUBLISH_API_TOKEN", "operator");
    const { ben } = await reply(), old = await token(ben), left = await token(ben);
    await old.revoke();
    const calls = [["GET", "notifications"], ["GET", "notifications?badge=1"], ["POST", "notifications", {}]] as const;
    for (const [method, path, data] of calls) {
      expect(brief(await send(method, path, old.headers, data))).toEqual([401, "token_revoked"]);
      for (const headers of [{}, bearer("operator")]) expect((await send(method, path, headers, data)).status).toBe(401);
    }
    await disableUser(new Request(home), { kind: "token", userId: null }, ben.id, "Left");
    for (const [method, path, data] of calls) expect((await send(method, path, left.headers, data)).status).toBe(401);
    expect(await marked(ben)).toEqual([]);
  });

  const asAnotherRequest = AsyncLocalStorage.snapshot();
  it.each<[string, string, object?]>([["GET", "notifications"], ["GET", "notifications?badge=1"], ["POST", "notifications", {}]])(
    "%s %s gives nothing when the token or the account ends on the way", async (method, path, data) => {
      const { ada, ben } = await reply(), empty = await token(ada), disable = () => disableUser(new Request(home), { kind: "token", userId: null }, ben.id, "Left");
      const laptop = await token(ben), server = await token(ben);
      for (const [headers, end] of [[empty.headers, empty.revoke], [laptop.headers, laptop.revoke], [server.headers, disable]] as const) {
        const finish: () => Promise<unknown> = end;
        let ending: Promise<unknown> | undefined;
        hook.looked = async () => {
          ending ??= asAnotherRequest(finish);
          // A save that looks inside its transaction holds the lock that the ending waits for, so it goes on first.
          await Promise.race([ending, pause(1000)]);
        };
        const answer = await send(method, path, headers, data);
        hook.looked = undefined;
        await ending;
        expect(answer.status, answer.text).toBe(401);
        expect(answer.text).not.toContain("Use blue");
      }
      expect(await marked(ben)).toEqual([]);
    });

  it("says where one leads as in the browser, without marking it", async () => {
    const { ben } = await reply(), [{ id }] = (await list(ben.headers)).items, path = "notifications/" + id;
    const seen = await made("GET", path, ben.headers);
    for (const headers of [(await token(ben)).headers, await appToken(ben), await appToken(ben, mayWrite)]) expect(await made("GET", path, headers)).toEqual(seen);
    expect(await marked(ben)).toEqual([]);
  });

  it("says where one leads to nobody else, and not once the token or the access has ended", async () => {
    vi.stubEnv("RESLOPE_PUBLISH_API_TOKEN", "operator");
    const { ada, ben, slug } = await reply(), [{ id }] = (await list(ben.headers)).items, path = "notifications/" + id;
    const old = await token(ben), cut = await token(ben), live = await token(ben);
    await old.revoke();
    expect(brief(await send("GET", path, old.headers))).toEqual([401, "token_revoked"]);
    for (const headers of [{}, bearer("operator")]) expect((await send("GET", path, headers)).status).toBe(401);
    expect((await send("GET", path, (await token(ada)).headers)).status).toBe(404);
    let ending: Promise<unknown> | undefined;
    hook.looked = async () => { ending ??= asAnotherRequest(cut.revoke as () => Promise<unknown>); await Promise.race([ending, pause(1000)]); };
    const answer = await send("GET", path, cut.headers);
    hook.looked = undefined;
    await ending;
    expect(answer.status, answer.text).toBe(401);
    await made("PUT", `artifacts/${slug}/sharing`, ada.headers, { visibility: "private" });
    expect((await send("GET", path, live.headers)).status).toBe(404);
  });
});
