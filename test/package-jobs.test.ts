import { execFile } from "node:child_process";
import { join } from "node:path";
import { promisify } from "node:util";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setSharingPreference } from "@/lib/application/account/sharing-preferences";
import { POST as publish } from "@/lib/application/publication";
import { POST as create } from "@/lib/application/site-collection";
import * as effects from "@/lib/application/publication-effects";
import * as sharing from "@/lib/application/sharing";
import { POST as commit } from "@/lib/application/upload-commit";
import { PUT as upload } from "@/lib/application/upload-file";
import { POST as retry } from "@/lib/application/upload-retry";
import { GET as status } from "@/lib/application/upload-status";
import { POST as begin } from "@/lib/application/uploads";
import { POST as replace } from "@/lib/application/versions";
import * as db from "@/lib/db";
import { upsertUser } from "@/lib/db-accounts";
import { createShare, getShare } from "@/lib/db-shares";
import { getSiteBySlug, getVersion } from "@/lib/db-sites";
import { getUploadSessionRow } from "@/lib/db-uploads";
import { getSiteSharing } from "@/lib/main-link";
import { createId } from "@/lib/metadata-model";
import { runNextPackageJob } from "@/lib/package-jobs";
import * as jobs from "@/lib/packages/jobs";
import { mintSession } from "@/lib/session";
import { buildPasscodeCookie, hashPasscode, hashToken } from "@/lib/share";
import { saveSiteViewerAccess } from "@/lib/sharing/viewer-access";
import { createSite, replaceSiteContent } from "@/lib/sites";
import { getPublisher } from "@/lib/storage";
import { routes } from "../apps/api/src/http/listener";
import { committed, folderFiles, testAudit } from "./helpers";

const origin = "http://localhost";
const credential = "recipe-publisher";
const operator = { authorization: "Bearer " + credential, "content-type": "application/json" };
const page = "<h1>Daily specials</h1>";
type Auth = Record<string, string>;
type Target = { slug: string; currentVersionId: string };

beforeEach(async () => {
  vi.stubEnv("RESLOPE_PUBLISH_API_TOKEN", credential);
  await db.rbacQuery("DELETE FROM package_jobs");
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

// Session writes come from a browser. The standalone client sends no Origin.
function writeHeaders(auth: Auth) {
  return auth.cookie ? { ...auth, origin, "content-type": "application/json" } : auth;
}

function post(path: string, headers: Auth, body: object = {}) {
  return new Request(origin + path, {
    method: "POST", headers: writeHeaders(headers), body: JSON.stringify(body),
  });
}

const params = (versionId: string) => ({ params: Promise.resolve({ versionId }) });
const poll = (versionId: string, headers: Auth) =>
  status(new Request(origin + "/api/v1/uploads/" + versionId, { headers }), params(versionId));

async function prepare(auth: Auth = operator, target?: Target) {
  const opened = await begin(post("/api/v1/uploads", auth, {
    package: { source: "folder" }, title: "Lunch menu", slug: target?.slug,
  }));
  expect(opened.status).toBe(201);
  const { versionId: id }: { versionId: string } = await opened.json();
  const path = "/api/v1/uploads/" + id;
  const file = target ? "specials.txt" : "index.html";
  const key = { ...auth, "idempotency-key": "lunch-" + id };
  const write = (body: string) => upload(new Request(origin + path + "/files/" + file, {
    method: "PUT", headers: writeHeaders(auth), body,
  }), { params: Promise.resolve({ versionId: id, relpath: [file] }) });
  expect((await write(target ? "Lunch" : page)).status).toBe(200);
  const expected = target ? "&expected_version=" + target.currentVersionId : "";
  const submit = (body = {}, headers: Auth = auth) =>
    commit(post(path + "/commit?async=1" + expected, headers, body), params(id));
  return {
    id, key, write, submit,
    keyed: () => submit({}, key),
    sync: () => commit(post(path + "/commit", auth), params(id)),
    publish: (settings: object) => publish(post("/api/v1/publications", key, { upload_id: id, ...settings })),
    retry: (headers = auth) => retry(post(path + "/retry", headers), params(id)),
    async state() {
      const response = await poll(id, auth);
      expect(response.status).toBe(200);
      return response.json();
    },
    row: async () => (await db.rbacQuery("SELECT * FROM package_jobs WHERE version_id=$1", [id]))[0],
    versions: () => db.rbacQuery("SELECT id FROM versions WHERE id=$1", [id]),
    async runAvailable() {
      await db.rbacQuery("UPDATE package_jobs SET available_at=0 WHERE version_id=$1", [id]);
      expect(await runNextPackageJob()).toBe(true);
    },
  };
}

async function queued(auth?: Auth, target?: Target) {
  const job = await prepare(auth, target);
  expect((await job.submit()).status).toBe(202);
  return job;
}

describe("Submitting the same menu more than once", () => {
  it("calls a package without a name like its only file, from the queue to the artifact", async () => {
    const { versionId: id } = await (await begin(post("/api/v1/uploads", operator, { package: { source: "folder" } }))).json(), path = "/api/v1/uploads/" + id;
    await upload(new Request(`${origin}${path}/files/Menu.png`, { method: "PUT", headers: writeHeaders(operator), body: "1" }), { params: Promise.resolve({ versionId: id, relpath: ["Menu.png"] }) });
    expect(await (await commit(post(path + "/commit?async=1", operator), params(id))).json()).toMatchObject({ title: "Menu.png" });
    await runNextPackageJob();
    expect(await (await poll(id, operator)).json()).toMatchObject({ status: "completed", title: "Menu.png", result: { title: "Menu.png" } });
  });

  it("publishes bytes and capabilities together and keeps the answer after upload cleanup", async () => {
    const job = await prepare();
    const capabilities = { room: { topics: { orders: "interact" } }, db: {} };
    const send = () => job.submit({ capabilities });
    expect((await send()).status).toBe(202);
    expect(await (await send()).json()).toMatchObject({ status: "queued" });
    expect(await job.versions()).toHaveLength(0);

    expect(await runNextPackageJob()).toBe(true);
    const done = await job.state();
    expect(done).toMatchObject({ status: "completed", result: {
      versionId: job.id, capabilities, capabilityWarnings: [{ code: "inert_capability", capability: "room" }],
    } });
    const version = (await getVersion(job.id))!;
    expect(version.capabilities).toEqual(capabilities);
    const bytes = await getPublisher("package").read(version.siteId, job.id, "index.html");
    expect(Buffer.from(bytes).toString()).toBe(page);
    expect(await getUploadSessionRow(job.id)).toBeNull();
    const replay = await send();
    expect(replay.status).toBe(200);
    expect(await replay.json()).toMatchObject({ result: done.result });
    expect(await job.versions()).toHaveLength(1);
  });

  it("hides the finished result from another caller", async () => {
    const job = await queued();
    await runNextPackageJob();
    expect((await job.state()).status).toBe("completed");
    expect((await poll(job.id, {})).status).toBe(404);
  });

  it("stops returning the completed answer after it expires", async () => {
    const job = await queued();
    await runNextPackageJob();
    expect((await job.state()).status).toBe("completed");
    await db.rbacQuery("UPDATE package_jobs SET expires_at=0 WHERE version_id=$1", [job.id]);
    expect((await poll(job.id, operator)).status).toBe(404);
  });

  it("refuses edits after the job enters the queue", async () => {
    const job = await queued();
    expect((await job.write("Sold out")).status).toBe(409);
  });

  it("publishes synchronously for a bearer client sending no Origin", async () => {
    const job = await prepare();
    const answer = await job.sync();
    expect(answer.status).toBe(201);
    expect((await answer.json()).slug).toBeTruthy();
    expect(await job.row()).toBeUndefined();
  });

  it("abandons the queue insert if reserving the publication fails", async () => {
    const job = await prepare();
    const transaction = db.rbacTransaction;
    const fault = vi.spyOn(db, "rbacTransaction").mockImplementation(work => transaction(query => work((sql, args) => {
      if (sql.startsWith("UPDATE publish_operations SET lease_until=$1")) throw new Error("reservation interrupted");
      return query(sql, args);
    })));
    expect((await job.keyed()).status).toBe(500);
    fault.mockRestore();
    expect(await job.row()).toBeUndefined();
    expect((await job.keyed()).status).toBe(202);
    await runNextPackageJob();
    expect((await job.state()).status).toBe("completed");
  });

  it("refuses a duplicate after losing the first response, then replays the committed answer", async () => {
    const job = await prepare();
    const query = db.rbacQuery;
    const fault = vi.spyOn(db, "rbacQuery").mockImplementation(async (sql, args) => {
      if (sql.startsWith("SELECT * FROM publish_operations WHERE id=$1")) throw new Error("reply interrupted");
      return query(sql, args);
    });
    expect((await job.keyed()).status).toBe(500);
    fault.mockRestore();
    expect((await job.keyed()).status).toBe(409);
    await runNextPackageJob();
    expect((await job.keyed()).status).toBe(201);
    expect(await job.versions()).toHaveLength(1);
  });
});

describe("Which worker may publish", () => {
  it("allows one attempt when two workers start together", async () => {
    const job = await queued();
    await Promise.all([runNextPackageJob(), runNextPackageJob()]);
    expect(await job.versions()).toHaveLength(1);
    expect(await job.state()).toMatchObject({ status: "completed", attempts: 1 });
  });

  async function abandoned() {
    const job = await queued();
    await db.rbacQuery("UPDATE package_jobs SET state='processing',lease='former',lease_until=0 WHERE version_id=$1", [job.id]);
    return job;
  }

  it("reclaims work left by a stopped worker", async () => {
    const job = await abandoned();
    expect(await runNextPackageJob()).toBe(true);
    expect((await job.state()).status).toBe("completed");
  });

  it("cannot take over while the former worker holds storage", async () => {
    const job = await abandoned();
    await db.rbacQuery("UPDATE upload_sessions SET package_lease='former',package_lease_until=$2 WHERE version_id=$1",
      [job.id, Date.now() + 60_000]);
    expect(await runNextPackageJob()).toBe(false);
    await db.rbacQuery("UPDATE upload_sessions SET package_lease_until=0 WHERE version_id=$1", [job.id]);
    expect(await runNextPackageJob()).toBe(true);
    expect((await job.state()).status).toBe("completed");
  });

  it("rolls back a worker's version when its lease changes during publication", async () => {
    const job = await queued();
    const store = getPublisher("package");
    const measure = store.measureVersion.bind(store);
    vi.spyOn(store, "measureVersion").mockImplementationOnce(async (...args) => {
      await db.rbacQuery("UPDATE package_jobs SET lease='successor' WHERE version_id=$1", [job.id]);
      return measure(...args);
    });
    await runNextPackageJob();
    expect(await job.versions()).toHaveLength(0);
    expect((await job.row()).state).toBe("processing");
  });
});

describe("Retrying a failed upload", () => {
  async function interrupted() {
    const job = await queued();
    await db.rbacQuery("UPDATE package_jobs SET state='failed',retryable=1,error='offline' WHERE version_id=$1", [job.id]);
    return job;
  }

  it("hides the retry endpoint from someone without the upload credentials", async () => {
    const job = await interrupted();
    const anonymous = new Request(origin + "/api/v1/uploads/" + job.id + "/retry", { method: "POST" });
    expect((await retry(anonymous, params(job.id))).status).toBe(404);
    expect((await job.row()).state).toBe("failed");
  });

  it("denies a signed-in user a retry of another publisher's job", async () => {
    const job = await interrupted();
    const stranger = await member();
    expect((await job.retry(stranger.auth)).status).toBe(404);
    expect((await job.row()).state).toBe("failed");
  });

  it("lets the uploader resume the same session after a plain-text worker error", async () => {
    const job = await interrupted();
    expect(await job.state()).toMatchObject({ error: "offline", retryable: true });
    expect((await job.retry()).status).toBe(202);
    await runNextPackageJob();
    expect(await job.state()).toMatchObject({ status: "completed", versionId: job.id });
  });

  it("waits to retry a storage outage without exposing a partial version", async () => {
    const job = await queued();
    vi.spyOn(getPublisher("package"), "sizeOf").mockRejectedValueOnce(new Error("storage offline"));
    await runNextPackageJob();
    expect(await job.state()).toMatchObject({ status: "queued", attempts: 1 });
    expect(await job.versions()).toHaveLength(0);
    expect(await runNextPackageJob()).toBe(false);
    await job.runAvailable();
    expect(await job.state()).toMatchObject({ status: "completed", attempts: 2, retryable: false });
  });

  it("gives a retried upload a new generation and a full retry budget", async () => {
    const job = await queued();
    vi.spyOn(getPublisher("package"), "sizeOf").mockRejectedValue(new Error("storage offline"));
    async function exhaust() {
      for (let attempt = 1; attempt <= 3; attempt++) {
        await job.runAvailable();
        expect(await job.state()).toMatchObject({ status: attempt === 3 ? "failed" : "queued", attempts: attempt });
      }
      return job.state();
    }
    const first = await exhaust();
    expect(first.generation).toEqual(expect.any(String));
    const payload = async () => JSON.parse(String((await job.row()).payload));
    const before = await payload();
    const again = await (await job.retry()).json();
    expect(again).toMatchObject({ status: "queued", attempts: 0, generation: expect.any(String) });
    expect(again.generation).not.toBe(first.generation);
    expect(await payload()).toEqual({ ...before, generation: again.generation });
    expect((await (await job.retry()).json()).generation).toBe(again.generation);

    const second = await exhaust();
    expect(second.generation).toBe(again.generation);
  });
});

async function member() {
  const subject = createId("cook");
  const { id } = await upsertUser({
    authProvider: "kitchen", providerSubject: subject, email: subject + "@example.test", emailVerified: true,
  });
  const { cookie } = await mintSession(new Request(origin), id);
  return { id, auth: { cookie: cookie.split(";")[0] } };
}

async function menu() {
  const owner = await member();
  const { site } = await createSite({ mode: "folder", files: folderFiles({ "index.html": "Breakfast", "coffee.txt": "Espresso" }) }, { ownerId: owner.id });
  return { owner, site };
}

describe("Authority at the time the worker runs", () => {
  it("fails permanently after rotation without saving the operator credential", async () => {
    const job = await queued();
    vi.stubEnv("RESLOPE_PUBLISH_API_TOKEN", "replacement");
    await runNextPackageJob();
    const row = await job.row();
    expect(row.state).toBe("failed");
    expect(Number(row.retryable)).toBe(0);
    expect(String(row.payload)).not.toContain(credential);
    expect(await job.versions()).toHaveLength(0);
  });

  it("honours the signed-in owner's session despite an obsolete edit token", async () => {
    const { owner, site } = await menu();
    await db.rbacQuery("UPDATE sites SET edit_token='' WHERE id=$1", [site.id]);
    const job = await queued({ ...owner.auth, "x-edit-token": "superseded" }, site);
    await runNextPackageJob();
    expect((await job.row()).state).toBe("completed");
  });

  async function admitted() {
    const { site, owner } = await menu();
    // The artifact is public, so its viewers could edit it without the link.
    await saveSiteViewerAccess(db.rbacQuery, site.id, "view", null, 1);
    const editor = await member();
    const token = createId("invitation");
    const { id } = await createShare({
      id: createId("shr"), siteId: site.id, mode: "edit", policy: "passcode", tokenHash: hashToken(token),
      passcodeHash: hashPasscode("morning"), expiresAt: null, label: null, createdBy: owner.id, createdAnonId: null,
    });
    const admission = await buildPasscodeCookie(new Request(origin), (await getShare(id))!);
    const cookie = [editor.auth.cookie, admission.split(";")[0]].join("; ");
    return { id, job: await queued({ cookie, "x-artifact-share": token }, site) };
  }

  it("accepts an editor whose passcode admission still holds", async () => {
    const { job } = await admitted();
    await runNextPackageJob();
    expect((await job.row()).state).toBe("completed");
  });

  it("refuses an editor after the share passcode changes", async () => {
    const { id, job } = await admitted();
    await db.rbacQuery("UPDATE site_shares SET passcode_hash=$1 WHERE id=$2", [hashPasscode("afternoon"), id]);
    await runNextPackageJob();
    expect((await job.row()).state).toBe("failed");
    expect(await job.versions()).toHaveLength(0);
  });

  it("refuses an editor whose admission expired in the queue", async () => {
    const { job } = await admitted();
    const saved = JSON.parse(String((await job.row()).payload));
    saved.passcode.expiresAt = 0;
    await db.rbacQuery("UPDATE package_jobs SET payload=$1 WHERE version_id=$2", [JSON.stringify(saved), job.id]);
    await runNextPackageJob();
    expect((await job.row()).state).toBe("failed");
    expect(await job.versions()).toHaveLength(0);
  });

  async function conflict() {
    const { owner, site } = await menu();
    const job = await queued(owner.auth, site);
    const { version } = committed(await replaceSiteContent(site.slug, {
      mode: "folder", files: folderFiles({ "index.html": "Dinner" }),
    }, testAudit({ actor: { kind: "user", userId: owner.id, anonId: null } })));
    await runNextPackageJob();
    expect(await job.state()).toMatchObject({
      status: "failed", retryable: false, failure: {
        status: 409, body: { currentVersionId: version.id, code: "version_conflict" },
      },
    });
    return job;
  }

  it("reports the winning version to the owner after a concurrent update", async () => {
    expect(await (await conflict()).versions()).toHaveLength(0);
  });

  it("refuses a manual retry against a superseded version", async () => {
    const job = await conflict();
    expect((await job.retry()).status).toBe(400);
    expect(await job.versions()).toHaveLength(0);
  });
});

describe("Publishing content and settings as one request", () => {
  const changes = { description: "Weekday specials", visibility: "unlisted" };

  it("includes all settings on the first poll and returns them unchanged on replay", async () => {
    const job = await prepare();
    const fields = { ...changes, title: "Tuesday", tags: ["lunch"] };
    const send = () => job.publish({ ...fields, preview: "page" });
    expect((await send()).status).toBe(202);
    expect((await send()).status).toBe(202);
    expect(await runNextPackageJob()).toBe(true);
    const result = { ...fields, versionId: job.id, preview: { source: "page", revision: 1 } };
    expect(JSON.parse(String((await job.row()).result))).toMatchObject(result);
    const done = await job.state();
    expect(done).toMatchObject({ status: "completed", result });
    const replay = await send();
    expect(replay.status).toBe(200);
    expect(await replay.json()).toEqual(done.result);
    expect(await job.versions()).toHaveLength(1);
  });

  it("resumes at settings after the content is durable", async () => {
    const job = await prepare();
    expect((await job.publish(changes)).status).toBe(202);
    vi.spyOn(effects, "applyPublicationEffects").mockRejectedValueOnce(new Error("interrupted"));
    expect(await runNextPackageJob()).toBe(true);
    const row = await job.row();
    expect(row.state).toBe("queued");
    expect(JSON.parse(String(row.result)).versionId).toBe(job.id);
    expect((await job.publish(changes)).status).toBe(202);
    await job.runAvailable();
    expect(await job.state()).toMatchObject({ status: "completed", result: { ...changes, versionId: job.id } });
    expect(await job.versions()).toHaveLength(1);
  });

  async function failedSettings(statusCode: number, attempts: number) {
    const job = await prepare();
    expect((await job.publish(changes)).status).toBe(202);
    const reason = Object.assign(new Error("Settings refused"), { statusCode });
    const fault = vi.spyOn(effects, "applyPublicationEffects").mockRejectedValue(reason);
    for (let n = 0; n < attempts; n++) await job.runAvailable();
    fault.mockRestore();
    return job;
  }

  it("requeues the saved work on replay after a prolonged outage", async () => {
    const job = await failedSettings(503, 3);
    expect(await job.state()).toMatchObject({ status: "failed", retryable: true });
    expect((await job.publish(changes)).status).toBe(202);
    expect(await job.state()).toMatchObject({ status: "queued", versionId: job.id });
    expect(await runNextPackageJob()).toBe(true);
    expect(await job.state()).toMatchObject({ status: "completed", result: { ...changes, versionId: job.id } });
    expect(await job.versions()).toHaveLength(1);
  });

  it("replays a permanent refusal without scheduling another attempt", async () => {
    const job = await failedSettings(403, 1);
    const failure = { status: "failed", retryable: false };
    expect(await job.state()).toMatchObject(failure);
    const response = await job.publish(changes);
    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({ error: "Settings refused" });
    expect(await job.state()).toMatchObject(failure);
    expect(await job.versions()).toHaveLength(1);
  });

  it("repairs the polling result when replay restores access", async () => {
    const job = await prepare();
    const send = () => job.publish({ visibility: "unlisted" });
    expect((await send()).status).toBe(202);
    vi.spyOn(sharing, "PUT").mockResolvedValueOnce(Response.json({ error: "Offline" }, { status: 503 }));
    expect(await runNextPackageJob()).toBe(true);
    expect(await job.state()).toMatchObject({
      status: "completed", result: { versionId: job.id, visibilityError: expect.any(String) },
    });
    const response = await send();
    expect(response.status).toBe(200);
    const repaired = await response.json();
    expect(repaired).toMatchObject({ versionId: job.id, access: "unlisted" });
    expect(repaired.visibilityError).toBeUndefined();
    expect((await job.state()).result).toEqual(repaired);
    expect(await job.versions()).toHaveLength(1);
  });
});

describe("A publisher whose default audience is public", () => {
  const audience = async (slug: string) => (await getSiteSharing((await getSiteBySlug(slug))!)).policy.audience;

  async function publisher() {
    vi.stubEnv("RESLOPE_CREATE_POLICY", "open");
    vi.stubEnv("RESLOPE_DEFAULT_VISIBILITY", "public");
    const { auth } = await member();
    await setSharingPreference(new Request(origin, { method: "POST", headers: { origin, ...auth } }), "init", { audience: "public", comments: true });
    const send = (body: object) => publish(post("/api/v1/publications", auth, body));
    const ordinary = await send({ html: page });
    expect(ordinary.status).toBe(200);
    expect(await audience((await ordinary.json()).slug)).toBe("public");
    return { send, auth };
  }

  it.each([
    { visibility: "private", content: { html: "<h1>Draft</h1>" }, statusCode: 200 },
    { visibility: "team", content: { files: [
      { path: "index.html", content: page }, { path: "specials.txt", content: "Soup" },
    ] }, statusCode: 202 },
  ])("keeps a $visibility request private before and after a failed access change", async ({ content, visibility, statusCode }) => {
    const { auth, send } = await publisher();
    const seen: string[] = [];
    vi.spyOn(sharing, "PUT").mockImplementation(async (_, context) => {
      seen.push(await audience((await context.params).slug));
      return Response.json({ error: "Denied" }, { status: 403 });
    });
    const response = await send({ ...content, visibility });
    expect(response.status).toBe(statusCode);
    let result = await response.json();
    if (statusCode === 202) {
      expect(await runNextPackageJob()).toBe(true);
      const done = await (await poll(result.versionId, auth)).json();
      expect(done).toMatchObject({ status: "completed", result: { versionId: result.versionId } });
      result = done.result;
    }
    expect(seen).toEqual(["private"]);
    expect(result).toMatchObject({ visibility: "private", visibilityError: expect.stringContaining("content was saved") });
    expect((await getSiteBySlug(result.slug))?.visibility).toBe("private");
    expect(await audience(result.slug)).toBe("private");
  });
});

describe("The access a person agreed to", () => {
  const agreed = "expected_access=init:private", refusal = { code: "access_changed" };
  async function planner() {
    vi.stubEnv("RESLOPE_CREATE_POLICY", "open");
    const { id, auth } = await member(), signedIn = new Request(origin, { method: "POST", headers: { origin, ...auth } });
    return { auth, choose: (audience: "private" | "anyone") => setSharingPreference(signedIn, "init", { audience, comments: true }),
      artifacts: () => db.rbacQuery("SELECT id FROM sites WHERE owner_id=$1", [id]) };
  }

  it("is compared before a page or a finished upload is published", async () => {
    const { auth, choose, artifacts } = await planner();
    const direct = () => create(post("/api/v1/artifacts?" + agreed, auth, { mode: "paste", html: page }));
    const { id } = await prepare(auth), finish = () => commit(post(`/api/v1/uploads/${id}/commit?${agreed}`, auth), params(id));
    await choose("anyone");
    for (const answer of [await direct(), await finish()]) {
      expect(answer.status).toBe(409);
      expect(await answer.json()).toMatchObject(refusal);
    }
    expect(await artifacts()).toHaveLength(0);
    await choose("private");
    expect((await direct()).status).toBe(200);
    expect((await finish()).status).toBe(201);
    expect((await create(post("/api/v1/artifacts?expected_access=other:private", auth, { mode: "paste", html: page }))).status).toBe(409);
    expect(await artifacts()).toHaveLength(2);
  });

  it("is compared when a package is queued, and again when it is published", async () => {
    const { auth, choose, artifacts } = await planner(), job = await prepare(auth);
    const queue = () => commit(post(`/api/v1/uploads/${job.id}/commit?async=1&${agreed}`, auth), params(job.id));
    await choose("anyone");
    expect(await (await queue()).json()).toMatchObject(refusal);
    expect(await job.row()).toBeUndefined();
    await choose("private");
    expect((await commit(post(`/api/v1/uploads/${job.id}/commit?async=1&${agreed}`, auth, { visibility: "public" }), params(job.id))).status).toBe(400);
    expect((await queue()).status).toBe(202);
    await choose("anyone");
    await job.runAvailable();
    expect(await job.state()).toMatchObject({ status: "failed", retryable: false, failure: { status: 409, body: refusal } });
    expect(await artifacts()).toHaveLength(0);
  });

  it("is compared for a new version with what its artifact has now", async () => {
    const { auth } = await planner();
    const { slug } = await (await create(post("/api/v1/artifacts", auth, { mode: "paste", html: page }))).json();
    const site = async () => (await getSiteBySlug(slug))!, first = (await site()).currentVersionId;
    const next = (audience: string) => replace(post(`/api/v1/artifacts/${slug}/versions?expected_access=${audience}`, auth, { mode: "paste", html: page + "<p>2</p>" }), { params: Promise.resolve({ slug }) });
    const { audience } = (await getSiteSharing(await site())).policy;
    await db.rbacQuery("UPDATE sites SET visibility=$1 WHERE id=$2", [audience === "public" ? "unlisted" : "public", (await site()).id]);
    const refused = await next(audience);
    expect([refused.status, await refused.json()]).toMatchObject([409, refusal]);
    expect((await site()).currentVersionId).toBe(first);
    expect((await next((await getSiteSharing(await site())).policy.audience)).status).toBe(200);
    expect((await site()).currentVersionId).not.toBe(first);
  });
});

describe("An artifact that starts private where the default is public", () => {
  const app = routes("", new AbortController().signal);
  const read = (path: string, auth: Auth = {}) => app.request(origin + path, { headers: auth });
  const direct = (query: string, headers: Auth, title = "Lunch menu") => app.request(post("/api/v1/artifacts" + query, headers, { mode: "paste", html: page, title }));

  async function publisher() {
    vi.stubEnv("RESLOPE_CREATE_POLICY", "open");
    vi.stubEnv("RESLOPE_DEFAULT_VISIBILITY", "public");
    const { id, auth } = await member();
    await setSharingPreference(new Request(origin, { method: "POST", headers: { origin, ...auth } }), "init", { audience: "public", comments: true });
    return { auth, slugs: async () => (await db.rbacQuery("SELECT slug FROM sites WHERE owner_id=$1", [id])).map(({ slug }) => String(slug)) };
  }

  const content = ["", "/versions", "/preview-address", "/export?manifest=1", "/comments/overview?versionId="], lists = ["artifacts", "explore", "feed", "search?q=menu", "notifications"];
  const forOwner = [...content, "/sharing", "the page itself", "feed", "search?q=menu"], forAll = [...content, "the page itself", "artifacts", "explore", "search?q=menu"];
  /** Every place where this person meets the artifact. An answer that is no list, or no plain refusal, counts for nothing. */
  async function seenBy(auth: Auth, slug: string, more: string[] = []) {
    const versionId = (await getSiteBySlug(slug))!.currentVersionId, seen: string[] = [];
    for (const path of [...content, "/sharing"]) {
      const { status } = await read(`/api/v1/artifacts/${slug}${path}${path.endsWith("=") ? versionId : ""}`, auth);
      expect([200, 401, 403, 404]).toContain(status);
      if (status === 200) seen.push(path);
    }
    const bytes = await read(`/api/preview/${slug}/index.html`, { ...auth, "sec-fetch-dest": "iframe" }), text = await bytes.text();
    expect([bytes.status, text.includes("Daily specials")]).toEqual(bytes.status === 200 ? [200, true] : [404, false]);
    if (bytes.status === 200) seen.push("the page itself");
    for (const path of [...lists, ...more]) {
      const answer = await read("/api/v1/" + path, auth), { sites, results, items } = await answer.json(), closed = !auth.cookie && ["feed", "notifications"].includes(path);
      expect([path, answer.status]).toEqual([path, closed ? 401 : 200]);
      if (!closed && (sites ?? results ?? items).some((entry: { slug?: string; siteTitle?: string }) => entry.slug === slug || entry.siteTitle === "Lunch menu")) seen.push(path);
    }
    return seen;
  }
  const send = async (method: string, path: string, auth: Auth, body: object) => {
    const answer = await app.request(new Request(origin + path, { method, headers: writeHeaders(auth), body: JSON.stringify(body) }));
    expect(answer.ok).toBe(true);
    return answer.json();
  };
  /** Shares the whole library with anyone, and one artifact in it. */
  async function shareAll(auth: Auth) {
    const { slug } = await (await direct("", auth, "Breakfast menu")).json(), scopes = "/api/v1/me/sharing/scopes", change = { folderId: null, enabled: true, policy: { audience: "anyone", comments: true } };
    const { confirmation } = await send("POST", scopes, auth, change);
    await send("POST", scopes, auth, { ...change, confirmation });
    return { other: slug as string, shared: "collections/" + (await (await read(scopes, auth)).json()).url.split("/").at(-1) };
  }

  async function inBackground(auth: Auth, query: string) {
    const job = await prepare(auth), send = () => commit(post(`/api/v1/uploads/${job.id}/commit${query}${query ? "&" : "?"}async=1`, job.key), params(job.id));
    expect((await send()).status).toBe(202);
    return { job, send };
  }

  const ways = {
    "a page": async (auth: Auth, query: string) => {
      const key = "lunch-" + createId("key"), send = () => direct(query, { ...auth, "idempotency-key": key });
      return { send, first: await (await send()).json() };
    },
    "an upload without a package": async (auth: Auth, query: string) => {
      const { versionId: id } = await (await begin(post("/api/v1/uploads", auth, { title: "Lunch menu" }))).json(), key = { ...auth, "idempotency-key": "lunch-" + id };
      expect((await upload(new Request(`${origin}/api/v1/uploads/${id}/files/index.html`, { method: "PUT", headers: writeHeaders(auth), body: page }), { params: Promise.resolve({ versionId: id, relpath: ["index.html"] }) })).status).toBe(200);
      const send = () => commit(post(`/api/v1/uploads/${id}/commit${query}`, key), params(id));
      return { send, first: await (await send()).json() };
    },
    "a finished upload": async (auth: Auth, query: string) => {
      const { id, key } = await prepare(auth), send = () => commit(post(`/api/v1/uploads/${id}/commit${query}`, key), params(id));
      return { send, first: await (await send()).json() };
    },
    "a package in the background": async (auth: Auth, query: string) => {
      const { job, send } = await inBackground(auth, query);
      // Only what the database holds is left of the request, as after a restart. The first attempt breaks off.
      const broken = vi.spyOn(getPublisher("package"), "sizeOf").mockRejectedValueOnce(new Error("storage offline"));
      expect(await runNextPackageJob()).toBe(true);
      broken.mockRestore();
      expect(await job.state()).toMatchObject({ status: "queued", attempts: 1 });
      await job.runAvailable();
      return { send, first: (await job.state()).result };
    },
    "a package that another process takes up": async (auth: Auth, query: string) => {
      const { job, send } = await inBackground(auth, query);
      await db.rbacQuery("UPDATE package_jobs SET state='processing',lease='former',lease_until=0 WHERE version_id=$1", [job.id]);
      const { stdout } = await promisify(execFile)("bun", ["-e", 'import { runNextPackageJob } from "@/lib/package-jobs"; console.log("ran", await runNextPackageJob())'], { cwd: join(import.meta.dirname, "..") });
      expect(stdout).toContain("ran true");
      return { send, first: (await job.state()).result };
    },
    "a package that failed for good and is retried by hand": async (auth: Auth, query: string) => {
      const { job, send } = await inBackground(auth, query), broken = vi.spyOn(getPublisher("package"), "sizeOf").mockRejectedValue(new Error("storage offline"));
      for (let attempt = 1; attempt <= 3; attempt++) await job.runAvailable();
      broken.mockRestore();
      expect(await job.state()).toMatchObject({ status: "failed", attempts: 3 });
      expect((await job.retry()).status).toBe(202);
      await job.runAvailable();
      return { send, first: (await job.state()).result };
    },
  };

  it.each(Object.entries(ways))("lets only its owner find and open %s, until they open it", async (_name, way) => {
    const { auth, slugs } = await publisher(), others = [(await member()).auth, {}], { other, shared } = await shareAll(auth);
    const { send: again, first } = await way(auth, "?start=private"), { slug } = first;
    expect(first).toMatchObject({ slug: expect.any(String), visibility: "private" });
    // The search finds it a moment later.
    await vi.waitFor(async () => expect(await seenBy(auth, slug, [shared])).toEqual([...forOwner, shared]));
    for (const person of others) {
      expect(await seenBy(person, slug, [shared])).toEqual([]);
      expect(await seenBy(person, other, [shared])).toContain(shared);
    }

    const repeated = await (await again()).json();
    expect((repeated.result ?? repeated).slug).toBe(slug);
    expect((await slugs()).sort()).toEqual([other, slug].sort());
    for (const person of others) expect(await seenBy(person, slug, [shared])).toEqual([]);

    const place = `/api/v1/artifacts/${slug}`, { revision } = await (await read(place + "/main-sharing", auth)).json();
    await send("PUT", place + "/main-sharing", auth, { action: "custom", policy: { audience: "public", comments: true }, expectedRevision: revision });
    for (const person of others) expect(await seenBy(person, slug, [shared])).toEqual([...forAll, shared]);
    const { id: siteId, currentVersionId: versionId } = (await getSiteBySlug(slug))!;
    const { thread } = await send("POST", place + "/comments", auth, { scope: { siteId, versionId, entry: { kind: "main" } }, anchor: { kind: "document", schemaVersion: 1, filePath: "index.html" }, body: "Soup again?", clientRequestId: crypto.randomUUID() });
    await send("POST", `${place}/comments/${thread.id}/messages`, others[0], { body: "Please", clientRequestId: crypto.randomUUID() });
    expect(await seenBy(auth, slug)).toContain("notifications");
  });

  it.each(Object.entries(ways))("changes nothing for %s from a client that does not ask for it", async (_name, way) => {
    const { auth } = await publisher(), { first } = await way(auth, "");
    expect(first).toMatchObject({ visibility: "public" });
    await vi.waitFor(async () => expect(await seenBy({}, first.slug)).toEqual(forAll));
  });

  it("is refused where it could not hold, and publishes nothing", async () => {
    const { auth, slugs } = await publisher(), job = await prepare(auth), { "content-type": _, ...browser } = writeHeaders(auth) as Auth;
    const paste = (more: object) => app.request(post("/api/v1/artifacts?start=private", auth, { mode: "paste", html: page, ...more })), form = (field: string) => {
      const body = new FormData();
      for (const [name, value] of [["mode", "paste"], ["html", page], [field, "public"]]) body.set(name, value);
      return app.request(new Request(origin + "/api/v1/artifacts?start=private", { method: "POST", headers: browser, body }));
    };
    const wrong = ["?start=public", "?start=", "?start=private&start=public", "?start=private&expected_access=init:private"];
    const finish = (query: string, body?: object) => commit(post(`/api/v1/uploads/${job.id}/commit${query}&async=1`, auth, body), params(job.id));
    for (const answer of [...await Promise.all(wrong.map(query => direct(query, auth))), await direct("?start=private", {}), await direct("?start=private", operator),
      ...await Promise.all(wrong.map(query => finish(query))), await finish("?start=private", { visibility: "public" }), await paste({ visibility: "public" }), await paste({ visibility: "private" }), await form("visibility")]) expect(answer.status).toBe(400);
    expect(await job.row()).toBeUndefined();
    expect(await slugs()).toEqual([]);
    // The same requests without what was wrong with them.
    for (const answer of [await paste({}), await form("other")]) expect(await answer.json()).toMatchObject({ visibility: "private" });

    const { slug } = await (await direct("", auth)).json(), before = (await getSiteBySlug(slug))!.currentVersionId;
    const { versionId: id } = await (await begin(post("/api/v1/uploads", auth, { slug }))).json();
    expect((await upload(new Request(`${origin}/api/v1/uploads/${id}/files/index.html`, { method: "PUT", headers: writeHeaders(auth), body: page }), { params: Promise.resolve({ versionId: id, relpath: ["index.html"] }) })).status).toBe(200);
    expect((await replace(post(`/api/v1/artifacts/${slug}/versions?start=private`, auth, { mode: "paste", html: page + "2" }), { params: Promise.resolve({ slug }) })).status).toBe(400);
    expect((await commit(post(`/api/v1/uploads/${id}/commit?start=private`, auth), params(id))).status).toBe(400);
    expect((await getSiteBySlug(slug))!.currentVersionId).toBe(before);
  });

  it("asks for an account first, and names a newer version first", async () => {
    const { auth } = await publisher(), { slug, versionId } = await (await direct("", auth)).json();
    const version = (query: string) => replace(post(`/api/v1/artifacts/${slug}/versions?start=private${query}`, auth, { mode: "paste", html: page + "2" }), { params: Promise.resolve({ slug }) });
    const outdated = await version("&expected_version=ver_older");
    expect([outdated.status, (await outdated.json()).currentVersionId]).toEqual([409, versionId]);
    expect((await version("&expected_version=" + versionId)).status).toBe(400);
    expect((await direct("?start=private", {})).status).toBe(400);
    vi.stubEnv("RESLOPE_CREATE_POLICY", "login");
    expect((await direct("?start=private", {})).status).toBe(401);
    expect((await getSiteBySlug(slug))!.currentVersionId).toBe(versionId);
  });

  describe.each([["another key", true], ["no key", false]])("asked for a second time with %s", (_name, key) => {
    async function twice(first: string) {
      const { auth, slugs } = await publisher(), job = await prepare(auth);
      const submit = (query: string, sent: Auth, body?: object) => commit(post(`/api/v1/uploads/${job.id}/commit?async=1${query}`, sent, body), params(job.id));
      expect((await submit(first, job.key)).status).toBe(202);
      const second = async (query: string, body?: object) => (await submit(query, key ? { ...auth, "idempotency-key": createId("key") } : auth, body)).status;
      return { job, second, access: async () => { const [slug] = await slugs(); return (await getSiteBySlug(slug))!.visibility; } };
    }

    it("never confirms a private start for a package that is on its way to everybody", async () => {
      const { job, second, access } = await twice("");
      const asked = async () => [await second("&start=private"), await second("&start=public"), await second("&start=private&expected_access=init:private"), await second("&start=private", { visibility: "public" })];
      expect(await asked()).toEqual([409, 400, 400, 400]);
      await job.runAvailable();
      expect(await job.state()).toMatchObject({ status: "completed" });
      expect(await asked()).toEqual([409, 400, 400, 400]);
      expect(await access()).toBe("public");
      expect(await second("")).toBe(200);
    });

    it("leaves a private start as it is, and confirms it only while the server knows of it", async () => {
      const { job, second, access } = await twice("&start=private");
      expect([await second(""), await second("&start=private")]).toEqual([202, 202]);
      await job.runAvailable();
      expect([await second(""), await second("&start=private")]).toEqual([200, 409]);
      expect(await access()).toBe("private");
    });
  });

  it("is not confirmed when another commit of the same upload is a moment earlier", async () => {
    const { auth } = await publisher(), job = await prepare(auth), submit = (query: string) => commit(post(`/api/v1/uploads/${job.id}/commit?async=1${query}`, auth), params(job.id));
    const { queueJob } = jobs;
    vi.spyOn(jobs, "queueJob").mockImplementationOnce(async (q, mine, now) => {
      await queueJob(q, { ...mine, payload: mine.payload.replace("start=private", "") }, now);
      return queueJob(q, mine, now);
    });
    expect((await submit("&start=private")).status).toBe(409);
    expect((await submit("&start=private")).status).toBe(202);
    await job.runAvailable();
    expect(await job.state()).toMatchObject({ status: "completed", result: { visibility: "private" } });
  });
});
