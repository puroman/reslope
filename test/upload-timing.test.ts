import { setTimeout as delay } from "node:timers/promises";
import { afterEach, describe, expect, it, vi } from "vitest";
import { timeUpload, traceUpload, traceUploadStore, uploadBytes, uploadCount, uploadMetric } from "@/lib/upload-timing";

afterEach(() => { vi.restoreAllMocks(); });

const chunks = "http://localhost/chunks?index=";

function capture() {
  const info = vi.spyOn(console, "info").mockImplementation(() => {});
  return () => info.mock.calls.map(([label, line]) => {
    expect(label).toBe("[upload-timing]");
    return JSON.parse(line);
  });
}

describe("Timing one chunk request", () => {
  it("pairs each concurrent response with its own measurements and keeps credentials out of logs", async () => {
    const records = capture();
    const store = traceUploadStore({
      name: "receipts",
      async query() {
        return timeUpload("db", () => delay(5, this.name));
      },
    });
    const upload = (part: number) => {
      const request = new Request(chunks + part + "&secret=hidden", {
        headers: { authorization: "Bearer backstage", "cf-ray": "abc-LAX" },
      });
      return traceUpload(request, "ver_" + part, async () => {
        expect(await timeUpload("auth", () => store.query())).toBe("receipts");
        uploadBytes(part * 10);
        uploadMetric("cos", part * 5);
        uploadCount("cos_attempts", part);
        return new Response("ok");
      });
    };

    const responses = await Promise.all([upload(1), upload(2)]);
    const entries = records();
    expect(entries).toHaveLength(2);
    expect(responses[0].headers.get("x-upload-request-id")).not.toBe(responses[1].headers.get("x-upload-request-id"));
    for (const [i, response] of responses.entries()) {
      expect(await response.text()).toBe("ok");
      const index = i + 1;
      const id = response.headers.get("x-upload-request-id");
      const record = entries.find(entry => entry.requestId === id);
      expect(record).toMatchObject({
        index, versionId: "ver_" + index, status: 200, cfRay: "abc-LAX", bytes: index * 10,
        calls: { db: 1, auth: 1, cos_attempts: index }, timingsMs: { cos: index * 5 },
      });
      expect(record.timingsMs.db).toBeGreaterThanOrEqual(1);
      expect(response.headers.get("server-timing")).toMatch(/db;dur=.*auth;dur=.*cos;dur=.*app;dur=/);
    }
    expect(JSON.stringify(entries)).not.toMatch(/secret|hidden|Bearer|backstage/);
    expect(store.name).toBe("receipts");
    await store.query();
    expect(records()).toHaveLength(2);
  });

  it("keeps the duration and response code for a failed storage call", async () => {
    const records = capture();
    const request = new Request(chunks + "bad", { headers: { "cf-ray": "contains whitespace" } });
    const response = await traceUpload(request, "invalid/id", () =>
      timeUpload("cos", async () => { throw new Error("internal details"); })
        .catch(() => new Response("unavailable", { status: 503 })),
    );
    const [record] = records();
    expect(record).toMatchObject({ status: 503, index: null, calls: { cos: 1 } });
    expect(record.versionId).toBeUndefined();
    expect(record.cfRay).toBeUndefined();
    expect(JSON.stringify(record)).not.toContain("internal details");
    expect(record.timingsMs.cos).toBeGreaterThanOrEqual(0);
    expect(response.headers.get("server-timing")).toContain("cos;dur=");
  });

  it.each([
    { field: "index", value: "123456789" },
    { field: "versionId", value: "v".repeat(101) },
    { field: "cfRay", value: "r".repeat(81) },
  ])("omits an overlong $field without dropping the other identifiers", async ({ field, value }) => {
    const records = capture();
    const input = { index: "7", versionId: "ver_test", cfRay: "tag-1", [field]: value };
    const request = new Request(chunks + input.index, { headers: { "cf-ray": input.cfRay } });
    await traceUpload(request, input.versionId, async () => new Response());
    const [record] = records();
    expect(record.index).toBe(field === "index" ? null : 7);
    expect(record.versionId).toBe(field === "versionId" ? undefined : "ver_test");
    expect(record.cfRay).toBe(field === "cfRay" ? undefined : "tag-1");
  });
});
