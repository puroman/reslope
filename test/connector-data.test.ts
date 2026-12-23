import { MAX_DOCUMENT_BYTES } from "@reslope/contracts/artifact-data";
import type { CapabilityDeclaration } from "@reslope/contracts/capabilities";
import { afterEach, expect, it, vi } from "vitest";
import { writeConnectorDocuments } from "@/lib/application/connector-data";
import { opaqueViewerId } from "@/lib/data/levels";
import { getDataStore } from "@/lib/data/store";
import { closeDbForTests, rbacQuery } from "@/lib/db";
import { upsertUser } from "@/lib/db-accounts";
import { createId } from "@/lib/metadata-model";
import { readSiteDataPointer } from "@/lib/site-data-pointer";
import { getGenerations } from "@/lib/storage";
import { closeSiteEventsForTests } from "@/lib/site-events";
import { createSite, editSite } from "@/lib/sites";
import { isolatePostgres } from "./fixtures/isolated-postgres";

const connector = (into: string | { collection: string; key: string }) => ({
  type: "posthog" as const, host: "us.posthog.com" as const, project: "1", every: "1h" as const,
  requests: { report: { endpoint: "report", into }, summary: { endpoint: "summary", into: "meta/current" } },
});

const capabilities = {
  db: { rules: [{ path: "", read: "view", write: "owner" }] },
  connectors: { reports: connector({ collection: "reports", key: "date" }), unrelated: connector("other/current") },
} satisfies CapabilityDeclaration;

isolatePostgres();

afterEach(async () => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  await closeSiteEventsForTests();
  getDataStore().clearCache();
  await closeDbForTests();
});

async function fixture(declaration: CapabilityDeclaration = capabilities) {
  const owner = await upsertUser({
    authProvider: "connector-data", providerSubject: createId("identity"),
    email: "owner@team.test", emailVerified: true,
  });
  const { site } = await createSite({ mode: "paste", html: "data", capabilities: declaration }, {
    ownerId: owner.id, tenantId: owner.tenantId ?? undefined,
  });
  return site;
}

const documents = (count: number, data = { text: "row" }) =>
  Array.from({ length: count }, (_, index) => ({ path: `reports/day-${index}`, data }));

it.each(["reports/archive/days/one", "meta/current/history/one", "other/current", "reports/../days/one"])(
  "refuses %s before writing any batch",
  async path => {
    const site = await fixture();
    await expect(writeConnectorDocuments(site.id, "reports", [
      ...documents(50), { path, data: {} },
    ])).rejects.toThrow(/outside|invalid segment/);
    expect(await readSiteDataPointer(rbacQuery, site.id)).toBeNull();
  },
);

it("scopes a connector name to the selected artifact", async () => {
  const source = await fixture();
  const other = await fixture({ db: {}, connectors: { reports: connector("other/current") } });
  await expect(writeConnectorDocuments(other.id, "reports", documents(1))).rejects.toThrow("outside");
  for (const site of [source, other]) expect(await readSiteDataPointer(rbacQuery, site.id)).toBeNull();
});

it("uses the current declaration after a new version replaces the targets", async () => {
  const site = await fixture();
  const result = await editSite(site.slug, {
    content: "update",
    capabilities: { ...capabilities, connectors: { reports: connector("other/current") } },
  }, { actor: { kind: "user", userId: site.ownerId!, anonId: null }, method: "api", ip: null, userAgent: null });
  expect(result).toHaveProperty("version");
  await expect(writeConnectorDocuments(site.id, "reports", documents(1))).rejects.toThrow("outside");
  expect(await readSiteDataPointer(rbacQuery, site.id)).toBeNull();
});

it.runIf(process.env.RESLOPE_DB_DRIVER === "postgres")(
  "refuses the first batch if a publication removes its connector during upload",
  async () => {
    const site = await fixture();
    const storage = getGenerations();
    const upload = storage.writeDataGeneration.bind(storage);
    const staged = vi.spyOn(storage, "writeDataGeneration").mockImplementationOnce(async (...args) => {
      await upload(...args);
      const published = await editSite(site.slug, {
        content: "update",
        capabilities: { db: {} },
      }, { actor: { kind: "user", userId: site.ownerId!, anonId: null }, method: "api", ip: null, userAgent: null });
      expect(published).toHaveProperty("version");
    });

    await expect(writeConnectorDocuments(site.id, "reports", documents(1)))
      .rejects.toMatchObject({ cause: { message: expect.stringContaining("does not declare this connector") } });
    expect(staged).toHaveBeenCalledTimes(1);
    expect(await getDataStore().get(site.id, "reports/day-0")).toBeNull();
    expect(await storage.listDataGenerations(site.id)).toEqual([]);
  },
);

it("applies the owner's Data policy to declared private targets", async () => {
  const path = "data/users/u_someone/settings";
  const site = await fixture({ ...capabilities, connectors: { reports: connector(path) } });
  expect(await opaqueViewerId(site.tenantId, site.ownerId!)).not.toBe("u_someone");
  await expect(writeConnectorDocuments(site.id, "reports", [{ path, data: {} }])).rejects.toThrow("not allowed");
  expect(await readSiteDataPointer(rbacQuery, site.id)).toBeNull();
});

it("rejects an oversized document near the end of the input before writing anything", async () => {
  const site = await fixture();
  await expect(writeConnectorDocuments(site.id, "reports", [
    ...documents(50), { path: "meta/current", data: { text: "x".repeat(MAX_DOCUMENT_BYTES) } },
  ])).rejects.toMatchObject({ code: "quota_exceeded" });
  expect(await readSiteDataPointer(rbacQuery, site.id)).toBeNull();
});

it("commits more than 50 documents in order and labels the rows as connector output", async () => {
  const site = await fixture();
  const input = [...documents(50), { path: "meta/current", data: { text: "summary" } }];
  const results = await writeConnectorDocuments(site.id, "reports", input);
  expect(results.map(({ generation, writes }) => [generation, writes.length])).toEqual([[1, 50], [2, 1]]);
  for (const { path, data } of input) {
    expect(await getDataStore().get(site.id, path)).toMatchObject({ data, updated_by: "connector" });
  }
});

it("keeps each batch within the engine's byte limit", async () => {
  const site = await fixture();
  const result = await writeConnectorDocuments(site.id, "reports", documents(5, { text: "x".repeat(225 * 1024) }));
  expect(result.map(({ writes }) => writes.length)).toEqual([4, 1]);
});

it("rejects a run over the document quota before writing its first batch", async () => {
  const site = await fixture();
  vi.stubEnv("RESLOPE_DATA_MAX_DOCS", "55");
  await expect(writeConnectorDocuments(site.id, "reports", documents(60)))
    .rejects.toMatchObject({ code: "quota_exceeded" });
  expect(await readSiteDataPointer(rbacQuery, site.id)).toBeNull();
});

it("refuses a split run if another writer advances the quota-checked generation", async () => {
  const site = await fixture();
  const store = getDataStore();
  const preflight = store.preflightWrites.bind(store);
  vi.spyOn(store, "preflightWrites").mockImplementationOnce(async (...args) => {
    const checked = await preflight(...args);
    await store.write(site.id, { writes: [{ action: "set", path: "other/current", data: {} }] });
    return checked;
  });
  await expect(writeConnectorDocuments(site.id, "reports", documents(60)))
    .rejects.toMatchObject({ code: "conflict" });
  expect(await readSiteDataPointer(rbacQuery, site.id)).toMatchObject({ generation: 1, docCount: 1 });
  expect(await store.get(site.id, "reports/day-0")).toBeNull();
});

it("counts replacements only once toward the document quota", async () => {
  const site = await fixture();
  await writeConnectorDocuments(site.id, "reports", documents(55));
  vi.stubEnv("RESLOPE_DATA_MAX_DOCS", "55");
  await writeConnectorDocuments(site.id, "reports", documents(55, { text: "updated" }));
  expect(await readSiteDataPointer(rbacQuery, site.id)).toMatchObject({ generation: 4, docCount: 55 });
});

it("rejects a run whose replacement would exceed the SQLite file quota in a later batch", async () => {
  const site = await fixture();
  const path = "meta/current";
  await writeConnectorDocuments(site.id, "reports", [{ path, data: { text: "original" } }]);
  const before = (await readSiteDataPointer(rbacQuery, site.id))!;
  vi.stubEnv("RESLOPE_DATA_MAX_BYTES", String(before.byteSize + 32 * 1024));
  await expect(writeConnectorDocuments(site.id, "reports", [
    ...documents(50), { path, data: { text: "x".repeat(64 * 1024) } },
  ])).rejects.toMatchObject({ code: "quota_exceeded" });
  expect(await readSiteDataPointer(rbacQuery, site.id)).toEqual(before);
  expect(await getDataStore().get(site.id, path)).toMatchObject({ data: { text: "original" } });
  expect(await getDataStore().get(site.id, "reports/day-0")).toBeNull();
});
