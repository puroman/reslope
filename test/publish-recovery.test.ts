import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POST as edit } from "@/lib/application/edit";
import { GET as operationStatus } from "@/lib/application/operation-status";
import { POST as publish } from "@/lib/application/publication";
import { POST as create } from "@/lib/application/site-collection";
import * as commits from "@/lib/application/upload-commit";
import { PUT as put } from "@/lib/application/upload-file";
import { GET as uploadStatus } from "@/lib/application/upload-status";
import { POST as start } from "@/lib/application/uploads";
import { limits } from "@/lib/config";
import { closeDbForTests, rbacQuery } from "@/lib/db";
import { upsertUser } from "@/lib/db-accounts";
import { getSiteBySlug, getVersion } from "@/lib/db-sites";
import { getUploadSessionRow } from "@/lib/db-uploads";
import { flushAfterResponseForTests } from "@/lib/deferred-work";
import { searchSites } from "@/lib/lookup";
import { runNextPackageJob } from "@/lib/package-jobs";
import { operationId, operationOwner, recoverMcpOperation, withPublishOperation } from "@/lib/publish-operation";
import * as index from "@/lib/retrieval/content-index";
import { mintSession } from "@/lib/session";
import { getDescription } from "@/lib/site-details";
import { ownerKeyFor } from "@/lib/upload-session";
import { getStorage } from "@/lib/storage";

const origin = "http://localhost";
const token = "programme-office";
const programme = { mode: "paste", html: "<h1>Opening night</h1>" };
const publication = "/api/v1/publications";
const auth = { origin, authorization: "Bearer " + token };

beforeEach(() => { vi.stubEnv("RESLOPE_PUBLISH_API_TOKEN", token); });
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

async function answer(response: Promise<Response>, expected = 200) {
  const result = await response;
  expect(result.status).toBe(expected);
  return result.json();
}

function operation(path = "/api/sites", key: string = randomUUID()) {
  const headers = { ...auth, "idempotency-key": key };
  const url = origin + path;
  const query = origin + path.slice(0, path.indexOf("/api/")) + "/api/operations/" + key;
  const request = (body: object, target = url) => new Request(target, {
    method: "POST", headers: { ...headers, "content-type": "application/json" }, body: JSON.stringify(body),
  });
  return {
    key, request,
    create: (html = programme.html) => create(request({ ...programme, html })),
    multipart(html: string) {
      const fields = new FormData();
      fields.append("mode", "file");
      fields.append("file", new File([html], "index.html"));
      return new Request(url, { method: "POST", headers, body: fields });
    },
    status: (credential = token) => operationStatus(new Request(query, {
      headers: { authorization: "Bearer " + credential },
    }), { params: Promise.resolve({ key }) }),
    lookup: () => request({}, query),
    id: async () => operationId(await operationOwner(request({})), key),
  };
}

function unkeyed(request: Request) {
  const headers = new Headers(request.headers);
  headers.delete("idempotency-key");
  return new Request(request, { headers });
}

describe("One key identifies one publication", () => {
  it("returns the saved answer to all successful callers of a racing create", async () => {
    const plan = operation();
    const count = async () => (await rbacQuery("SELECT id FROM sites")).length;
    const before = await count();
    const replies = await Promise.all(Array.from({ length: 4 }, () => plan.create()));
    const successful = replies.filter(reply => reply.ok);
    expect(successful.length).toBeGreaterThan(0);
    const saved = await answer(plan.create());
    for (const reply of replies) {
      if (reply.ok) {
        expect(reply.status).toBe(200);
        expect(await reply.json()).toEqual(saved);
      } else expect(reply.status).toBe(409);
    }
    expect(await count()).toBe(before + 1);
    expect(await rbacQuery("SELECT id FROM sites WHERE slug=$1", [saved.slug])).toHaveLength(1);
  });

  it("refuses changed HTML and keeps the first answer available", async () => {
    const plan = operation();
    const saved = await answer(plan.create());
    expect((await plan.create("Encore")).status).toBe(409);
    expect(await answer(plan.create())).toEqual(saved);
  });

  it("recognizes the same file in a new form after reopening the database", async () => {
    const plan = operation();
    const first = plan.multipart(programme.html);
    const saved = await answer(create(first));
    await closeDbForTests();
    const next = plan.multipart(programme.html);
    expect(next.headers.get("content-type")).not.toBe(first.headers.get("content-type"));
    expect(await answer(create(next))).toEqual(saved);
  });

  it("preserves the first response on a sequential create retry", async () => {
    const plan = operation();
    const saved = await answer(plan.create());
    expect(await answer(plan.create())).toEqual(saved);
    expect((await plan.create("Encore")).status).toBe(409);
    expect(await rbacQuery("SELECT id FROM sites WHERE slug=$1", [saved.slug])).toHaveLength(1);
  });

  it("rejects changed file bytes even with the original filename", async () => {
    const plan = operation();
    await answer(create(plan.multipart("April")));
    expect((await create(plan.multipart("March"))).status).toBe(409);
  });

  it.each(["short", "bad key format", "z".repeat(129)])("rejects malformed key %s", async key => {
    expect(await answer(operation("/api/sites", key).create(), 400)).toMatchObject({ code: "invalid_idempotency_key" });
  });

  it("keeps an operation hidden from a second operator and reports expiry to the first", async () => {
    const plan = operation();
    const saved = await answer(plan.create());
    expect(await answer(plan.status())).toMatchObject({ status: "completed", result: saved });
    vi.stubEnv("RESLOPE_PUBLISH_API_TOKEN", "different-office");
    expect((await plan.status("different-office")).status).toBe(404);
    vi.stubEnv("RESLOPE_PUBLISH_API_TOKEN", token);
    await expire(plan);
    expect(await answer(plan.status(), 410)).toMatchObject({ error: expect.stringMatching(/seven-day/) });
    expect((await plan.create()).status).toBe(410);
  });

  async function expire(plan: ReturnType<typeof operation>) {
    const owner = await ownerKeyFor(plan.request(programme));
    expect(owner).toBeTruthy();
    await rbacQuery("UPDATE publish_operations SET expires_at=1 WHERE id=$1", [operationId(owner!, plan.key)]);
  }

  async function expired() {
    const plan = operation();
    await answer(plan.create());
    await expire(plan);
    return plan;
  }

  it("explains the seven-day limit on an expired status lookup", async () => {
    const plan = await expired();
    expect(await answer(plan.status(), 410)).toMatchObject({ code: "operation_expired", error: expect.stringMatching(/seven-day/) });
  });

  it("will not publish again after the recovery window closes", async () => {
    const plan = await expired();
    expect((await plan.create()).status).toBe(410);
  });

  it.each(["JSON", "multipart"])("refuses oversized %s without consuming the key", async kind => {
    vi.stubEnv("RESLOPE_INLINE_UPLOAD_MAX_BYTES", "500");
    const plan = operation();
    const html = "<h1>" + "x".repeat(2000) + "</h1>";
    const request = kind === "JSON" ? plan.request({ ...programme, html }) : plan.multipart(html);
    const buffered = kind === "multipart" ? new Request(request.url, {
      method: "POST", headers: request.headers, body: await request.arrayBuffer(),
    }) : request;
    const denied = await answer(create(buffered), 413);
    expect(denied).toMatchObject({ code: "inline_upload_too_large", effect: "none" });
    expect(await rbacQuery("SELECT id FROM publish_operations WHERE id=$1", [await plan.id()])).toEqual([]);
    await answer(plan.create());
  });
});

describe("Interruptions before the site is committed", () => {
  it("discards a worker's insert when another worker takes the lease", async () => {
    const plan = operation();
    const id = await plan.id();
    const body = { ...programme, title: plan.key };
    const result = await withPublishOperation(plan.request(body), async request => {
      await rbacQuery("UPDATE publish_operations SET lease='other' WHERE id=$1", [id]);
      return create(unkeyed(request));
    });
    expect(result.status).toBe(409);
    expect(await rbacQuery("SELECT id FROM sites WHERE title=$1", [plan.key])).toEqual([]);
  });

  it("allows another attempt to finish a request that stopped before writing", async () => {
    const plan = operation();
    const broken = await withPublishOperation(plan.request(programme), async () => { throw new Error("power loss"); });
    expect(broken.status).toBe(500);
    const saved = await answer(plan.create());
    expect(await answer(plan.create())).toEqual(saved);
  });
});

async function staging() {
  const startRequest = operation("/api/uploads");
  const open = () => start(startRequest.request({}));
  const { versionId } = await answer(open(), 201);
  expect(versionId).toBeTruthy();
  const path = "/api/uploads/" + versionId;
  const context = { params: Promise.resolve({ versionId }) };
  const plan = operation(path + "/commit");
  return {
    versionId, open,
    async files() {
      const request = new Request(origin + path, { headers: { authorization: auth.authorization } });
      return (await answer(uploadStatus(request, context))).files;
    },
    upload(body: BodyInit) {
      const init = { method: "PUT", headers: auth, body, duplex: "half" };
      return put(new Request(origin + path + "/files/index.html", init), {
        params: Promise.resolve({ versionId, relpath: ["index.html"] }),
      });
    },
    commit: () => commits.POST(plan.request({}), context),
  };
}

describe("Continuing a staged upload", () => {
  it("replays both the upload ID and the final 201 after session removal", async () => {
    const stage = await staging();
    expect(await answer(stage.open(), 201)).toEqual({ versionId: stage.versionId });
    expect((await stage.upload(programme.html)).status).toBe(200);
    const created = await answer(stage.commit(), 201);
    expect(await getUploadSessionRow(stage.versionId)).toBeNull();
    expect(await answer(stage.commit(), 201)).toEqual(created);
  });

  it("withdraws the receipt for a file whose replacement stream breaks", async () => {
    const stage = await staging();
    expect((await stage.upload("Matinee")).status).toBe(200);
    expect(await stage.files()).toMatchObject([{ sha256: expect.stringMatching(/^[a-f0-9]{64}$/) }]);
    const body = new ReadableStream<Uint8Array>({ pull(stream) { stream.error(new Error("read interrupted")); } });
    expect((await stage.upload(body)).status).toBe(500);
    expect(await stage.files()).toEqual([]);
  });

  it.each(["./cast.txt", "cast.txt"])("keeps the last spelling of a duplicate path starting with %s", async first => {
    const plan = operation(publication);
    const files = [
      { path: first, content: "understudy" },
      { path: first === "cast.txt" ? "./cast.txt" : "cast.txt", content: "lead" },
    ];
    const send = () => publish(plan.request({ files }));
    vi.spyOn(commits, "POST").mockResolvedValueOnce(Response.json({ error: "offline" }, { status: 503 }));
    expect((await send()).status).toBe(503);
    const { versionId } = await answer(send(), 202);
    expect(await runNextPackageJob()).toBe(true);
    const { siteId } = (await getVersion(versionId))!;
    const data = await getStorage("package").read(siteId, versionId, "cast.txt");
    expect(Buffer.from(data).toString()).toBe("lead");
  });
});

describe("Recovering a published link", () => {
  function mount(base: string) {
    vi.stubEnv("RESLOPE_BASE_PATH", base);
    vi.stubEnv("RESLOPE_PUBLIC_URL", origin + base);
  }

  it.each(["", "/reslope"])("uses the current mount for creation and edit results first served at '%s'", async initial => {
    mount(initial);
    const creation = operation(initial + "/api/sites");
    const saved = await answer(creation.create());
    const { slug } = saved;
    const change = operation(initial + "/api/sites/" + slug + "/edit");
    const update = () => edit(change.request({ content: "<p>Encore</p>" }), { params: Promise.resolve({ slug }) });
    const revised = await answer(update());
    const url = initial + "/s/" + slug;
    expect(saved.url).toBe(url);
    expect(revised.url).toBe(url);
    expect((await answer(creation.create())).url).toBe(url);
    expect((await answer(update())).url).toBe(url);

    for (const base of [initial, "/other-site", ""]) {
      mount(base);
      for (const plan of [creation, change]) {
        const expected = { url: base + "/s/" + slug };
        expect((await answer(plan.status())).result).toMatchObject(expected);
        const lookup = plan.lookup();
        const result = await answer(operationStatus(lookup, { params: Promise.resolve({ key: plan.key }) }));
        expect(result.result).toMatchObject(expected);
        expect(await recoverMcpOperation(lookup)).toMatchObject(expected);
      }
    }
  });

  it("passes through the first response cookie and replays the complete edit result", async () => {
    const { slug } = await answer(operation().create());
    const change = operation("/api/sites/" + slug + "/edit");
    const request = () => change.request({ content: "<h1>Finale</h1>" });
    const context = { params: Promise.resolve({ slug }) };
    const first = await withPublishOperation(request(), async replay => {
      const response = await edit(unkeyed(replay), context);
      response.headers.append("set-cookie", "programme=evening; HttpOnly");
      return response;
    });
    expect(first.headers.get("set-cookie")).toContain("programme=evening");
    const saved = await first.json();
    expect(saved.version.id).toBe(saved.versionId);
    expect(await answer(edit(request(), context))).toEqual(saved);
  });
});

describe("Resuming publication with settings", () => {
  async function signedIn() {
    vi.stubEnv("RESLOPE_PUBLISH_API_TOKEN", undefined);
    const subject = randomUUID();
    const { id } = await upsertUser({
      providerSubject: subject, authProvider: "theatre", email: subject + "@example.test", emailVerified: true,
    });
    const session = await mintSession(new Request(origin), id);
    const cookie = session.cookie.split(";")[0];
    const content = { html: programme.html, description: "Playbill", visibility: "private", preview: "page" };
    const headers = { cookie, origin, "idempotency-key": randomUUID() };
    return {
      cookie,
      send: (body: object = content, from = origin) => publish(new Request(origin + publication, {
        method: "POST", headers: { ...headers, origin: from }, body: JSON.stringify(body),
      })),
    };
  }

  it("refuses a cross-origin replay with the original session cookie", async () => {
    const { send } = await signedIn();
    const first = await answer(send());
    expect((await send(undefined, "http://unrelated.test")).status).toBe(401);
    expect(await answer(send())).toEqual(first);
  });

  it("updates only the metadata when the same client sends settings for an existing site", async () => {
    const { send, cookie } = await signedIn();
    const created = await answer(send());
    expect((await send(undefined, "http://unrelated.test")).status).toBe(401);
    expect(await answer(send())).toEqual(created);
    const { slug, versionId } = created;
    const fields = { slug, title: "Revised programme", description: "Outdoors", visibility: "unlisted" };
    expect(await answer(send(fields))).toMatchObject(fields);
    expect((await getSiteBySlug(slug))?.currentVersionId).toBe(versionId);
    await expectTooLarge(cookie, "default");
  });

  it.each(["default", "configured"])("rejects a falsely short stream over the %s byte limit", async mode => {
    await expectTooLarge((await signedIn()).cookie, mode);
  });

  async function expectTooLarge(cookie: string, mode: string) {
    vi.stubEnv("RESLOPE_INLINE_UPLOAD_MAX_BYTES", mode === "configured" ? "1024" : undefined);
    const chunks = mode === "configured" ? [1024, 1] : [limits.inlineUploadMaxBytes + 1];
    const init = {
      method: "POST", headers: { cookie, origin, "content-length": "1" }, duplex: "half",
      body: new ReadableStream({ start(stream) {
        for (const size of chunks) stream.enqueue(new Uint8Array(size));
        stream.close();
      } }),
    };
    expect((await publish(new Request(origin + publication, init))).status).toBe(413);
  }

  it("repairs the description and its search entry without adding a third version", async () => {
    const first = await answer(publish(operation(publication).request({
      html: programme.html, description: "Overture rehearsal",
    })));
    const { slug } = first;
    const site = (await getSiteBySlug(slug))!;
    async function matches(word: string) {
      await flushAfterResponseForTests();
      return (await searchSites(undefined, word, 10)).map(hit => hit.slug);
    }
    expect(await matches("overture")).toContain(slug);

    const plan = operation(publication);
    const description = "Nocturne performance";
    const send = () => publish(plan.request({ slug, expected_version: first.versionId, html: "<p>Second night</p>", description }));
    const refresh = index.refreshContentMetadata;
    const interrupted = vi.spyOn(index, "refreshContentMetadata").mockImplementationOnce(async (...args) => {
      await refresh(...args);
      throw new Error("index transaction interrupted");
    });
    const partial = await answer(send());
    expect(interrupted).toHaveBeenCalledOnce();
    interrupted.mockRestore();
    expect(partial).toMatchObject({ slug, descriptionError: "internal error" });
    expect(await matches("nocturne")).not.toContain(slug);
    expect(await getDescription(site.id)).toBe("Overture rehearsal");

    const repaired = await answer(send());
    expect(repaired).toMatchObject({ slug, versionId: partial.versionId, description });
    expect(repaired.descriptionError).toBeUndefined();
    expect(await matches("nocturne")).toContain(slug);
    expect(await rbacQuery("SELECT id FROM versions WHERE site_id=$1", [site.id])).toHaveLength(2);
  });
});
