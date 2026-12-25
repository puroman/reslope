import { randomUUID } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { rbacQuery, rbacTransaction } from "@/lib/db";
import { operationId, operationOwner, withPublishOperation } from "@/lib/publish-operation";
import { claimOperation, completeOperation, findOperation, OPERATION_RETENTION_MS, releaseOperation } from "@/lib/publishing/operations";

const NOW = 1_800_000_000_000, LEASE_MS = 5 * 60_000;
const attempt = (id: string, lease = randomUUID()) => ({ id, lease, owner: "o", fingerprint: "f", clientFingerprint: null });
const claim = (next: ReturnType<typeof attempt>, now = NOW) => rbacTransaction(q => claimOperation(q, next, now));
const find = (id: string, now: number, owner = "o") => findOperation(rbacQuery, { id, owner }, () => now);
const complete = (next: ReturnType<typeof attempt>, answer: unknown) => rbacTransaction(q => completeOperation(q, next, 200, answer));

describe("publication operations", () => {
  it("lets one attempt publish after a crash, and answers later ones with its result", async () => {
    const id = randomUUID(), crashed = attempt(id), next = attempt(id);
    expect(await claim(crashed)).toBeNull();
    await expect(claim(next, NOW + LEASE_MS - 1)).rejects.toMatchObject({ code: "operation_in_progress", statusCode: 409 });
    expect(await claim(next, NOW + LEASE_MS)).toBeNull();
    await expect(complete(crashed, "crashed")).rejects.toMatchObject({ code: "operation_superseded" });
    await rbacTransaction(q => releaseOperation(q, crashed));
    expect(await find(id, NOW + LEASE_MS)).toMatchObject({ state: "running" });
    await complete(next, "next");
    expect(await claim(attempt(id), NOW + LEASE_MS)).toMatchObject({ result: '"next"', status: 200 });
  });

  it("refuses another request under the same key, and every request once the key has expired", async () => {
    const first = attempt(randomUUID());
    await claim(first);
    await complete(first, 1);
    await expect(claim({ ...attempt(first.id), fingerprint: "other" })).rejects.toMatchObject({ code: "idempotency_conflict" });
    const late = NOW + OPERATION_RETENTION_MS + 1;
    expect(await find(first.id, late - 1)).toMatchObject({ state: "completed" });
    expect(await find(first.id, late)).toMatchObject({ state: "expired" });
    await expect(claim(attempt(first.id), late)).rejects.toMatchObject({ code: "operation_expired", statusCode: 410 });
    await claim(attempt(randomUUID()), late);
    expect(await rbacQuery("SELECT state,result FROM publish_operations WHERE id=$1", [first.id])).toEqual([{ state: "expired", result: null }]);
  });

  it("lets another request take the key of an attempt that was released, but not of one that only ran out", async () => {
    const refused = attempt(randomUUID()), other = { ...attempt(refused.id), fingerprint: "other" };
    await claim(refused);
    await expect(claim(other, NOW + LEASE_MS)).rejects.toMatchObject({ code: "idempotency_conflict" });
    await rbacTransaction(q => releaseOperation(q, refused));
    expect(await claim(other)).toBeNull();
    await expect(complete(refused, "refused")).rejects.toMatchObject({ code: "operation_superseded" });
    await expect(claim(refused, NOW + LEASE_MS)).rejects.toMatchObject({ code: "idempotency_conflict" });
    await complete(other, "other");
    expect(await claim({ ...attempt(refused.id), fingerprint: "other" })).toMatchObject({ result: '"other"' });
  });

  it("finds an operation only for its owner, and judges it by the time after the row was read", async () => {
    const running = attempt(randomUUID());
    await claim(running);
    expect(await find(running.id, NOW, "someone else")).toBeNull();
    let now = NOW;
    const slow: typeof rbacQuery = async (sql, params) => {
      const rows = await rbacQuery(sql, params);
      now += LEASE_MS;
      return rows;
    };
    expect(await findOperation(slow, { id: running.id, owner: "o" }, () => now)).toMatchObject({ state: "retryable" });
  });

  it("keeps two owners apart when their operations share an id", async () => {
    const stored = { ...attempt(operationId("a:x\ny", "testkey1")), owner: "a:x\ny" };
    await claim(stored);
    expect(operationId("a:x", "y\ntestkey1")).toBe(stored.id);
    expect(await find(stored.id, NOW, "a:x")).toBeNull();
    expect(await find(stored.id, NOW, stored.owner)).toMatchObject({ state: "running" });
  });

  describe("fingerprints", () => {
    afterEach(() => vi.unstubAllEnvs());

    // A client may repeat a request after an upgrade. Another digest for it would be refused as a reused key.
    it.each([
      ["JSON", "/api/v1/artifacts", { "content-type": "application/json" }, () => JSON.stringify({ mode: "paste", html: "<p>Pinned" }),
        "3f984af6eba67b5887d92a43fbe213cdb4c087ad47e70280a3841f110b45965d"],
      ["form", "/api/v1/artifacts?x=1", { "x-artifact-operation-input": "input", "x-artifact-tenant": "tenant", "x-artifact-share": "share" }, () => {
        const form = new FormData();
        for (const [name, value] of [["official", "false"], ["mode", "file"], ["title", "Pinned"]]) form.set(name, value);
        form.append("file", new Blob(["<p>Pinned"]), "a.html");
        return form;
      }, "e66d3adbab4bdc1edc0042520498b0386bc72a68ef1b8bdacf4b3bdaefc7c7e2"],
    ])("of a %s request stay as earlier releases stored them", async (_, path, headers, body, digest) => {
      vi.stubEnv("RESLOPE_PUBLISH_API_TOKEN", "operations-test");
      const key = randomUUID();
      const request = () => new Request("http://localhost" + path, {
        method: "POST", body: body(),
        headers: { ...headers as Record<string, string>, authorization: "Bearer operations-test", origin: "http://localhost", "idempotency-key": key },
      });
      await withPublishOperation(request(), async () => new Response(null, { status: 500 }));
      const id = operationId(await operationOwner(request()), key);
      expect(await rbacQuery("SELECT fingerprint,lease_until FROM publish_operations WHERE id=$1", [id])).toEqual([{ fingerprint: digest, lease_until: 0 }]);
    });
  });
});
