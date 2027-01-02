import { DATA_BATCH_MAX_BYTES, DATA_BATCH_MAX_WRITES, parseDocumentPath } from "@reslope/contracts/artifact-data";
import { connectorsSchema } from "@reslope/contracts/capabilities";
import { EditForbiddenError } from "@/lib/auth";
import { measureDocumentWrite, type DocumentWrite } from "@/lib/data/engine";
import { opaqueViewerId } from "@/lib/data/levels";
import { createDataPolicy } from "@/lib/data/policy";
import { getDataStore, type DataWriteResult } from "@/lib/data/store";
import { getSite, getVersion } from "@/lib/db-sites";
import { withRecords, writeRecords, writesRecords } from "@/lib/application/hosted-sites/data-bridge";
import { isGuestUser } from "@/lib/guest";
import { memberRole } from "@/lib/rbac-access";
import { assertQuotaRoom } from "@/lib/quota";

type ConnectorDocument = { path: string; data: unknown };

const connectorWriter = "connector";

async function requireLiveOwner(siteId: string) {
  const site = await getSite(siteId);
  if (!site || site.deletedAt != null || site.takenDownAt != null) {
    throw new EditForbiddenError("Live Artifact Data writes are disabled for this artifact.");
  }
  const { ownerId, tenantId } = site;
  if (!ownerId || !await memberRole(tenantId, ownerId) || await isGuestUser(ownerId)) {
    throw new EditForbiddenError("Live Artifact Data writes require an active artifact owner.");
  }
  return { ...site, ownerId };
}

async function connectorWritePolicy(siteId: string, connectorName: string) {
  const site = await requireLiveOwner(siteId);
  const version = await getVersion(site.currentVersionId);
  if (!version || version.siteId !== site.id || !version.capabilities.db) {
    throw new EditForbiddenError("The current artifact version must declare Artifact Data.");
  }
  const { capabilities } = version;
  const connectors = connectorsSchema.safeParse(capabilities.connectors);
  if (!connectors.success || !Object.hasOwn(connectors.data, connectorName)) {
    throw new EditForbiddenError("The current artifact version does not declare this connector.");
  }
  const targets = Object.values(connectors.data[connectorName].requests).map(request => request.into);
  const { canWrite } = createDataPolicy({
    served: capabilities, current: capabilities,
    viewer: { level: "owner", viewerId: await opaqueViewerId(site.tenantId, site.ownerId) },
  });

  function assertWritable({ path, collection }: ReturnType<typeof parseDocumentPath>) {
    if (!targets.some(target => typeof target === "string" ? path === target : collection === target.collection)) {
      throw new EditForbiddenError("Document path is outside the connector's declared targets.");
    }
    if (!canWrite(path)) throw new EditForbiddenError("Data write is not allowed.");
  }
  return { site, assertWritable };
}

export async function writeConnectorDocuments(
  siteId: string, connectorName: string, documents: readonly ConnectorDocument[],
  assertRunCurrent?: () => Promise<void>,
): Promise<DataWriteResult[]> {
  const { site, assertWritable } = await connectorWritePolicy(siteId, connectorName);
  const batches: DocumentWrite[][] = [];
  let batch: DocumentWrite[] = [];
  let batchBytes = 2; // Array brackets.
  for (const { path, data } of documents) {
    const write = { action: "set", path, data } as const;
    const { key, bytes } = measureDocumentWrite(write);
    assertWritable(key);

    if (batch.length === DATA_BATCH_MAX_WRITES || batchBytes + 1 + bytes > DATA_BATCH_MAX_BYTES) {
      batches.push(batch);
      batch = [];
      batchBytes = 2;
    }
    batchBytes += bytes + (batch.length === 0 ? 0 : 1);
    batch.push(write);
  }
  if (batch.length) batches.push(batch);

  const authorizeCommit = async (writes: DocumentWrite[]) => {
    await assertRunCurrent?.();
    const latest = await connectorWritePolicy(siteId, connectorName);
    if (latest.site.ownerId !== site.ownerId || latest.site.tenantId !== site.tenantId) {
      throw new EditForbiddenError("The artifact owner changed during the connector write.");
    }
    for (const { path } of writes) latest.assertWritable(parseDocumentPath(path));
  };
  // The content of a site arrives as drafts, and only what changed makes a new one.
  const all = batches.flat(), content = new Map<string, DocumentWrite[]>();
  for (const write of all) if (await writesRecords(site, [write.path])) content.set(write.path.split("/", 1)[0], [...content.get(write.path.split("/", 1)[0]) ?? [], write]);
  if (content.size) {
    if ([...content.values()].reduce((sum, writes) => sum + writes.length, 0) !== all.length) throw new EditForbiddenError("A connector writes either to the content of a site or to other data.");
    const results: DataWriteResult[] = [];
    for (const [collection, writes] of content) {
      const changed = await withRecords(site, collection, true, engine => writes.filter(write => JSON.stringify(engine.get(write.path)?.data) !== JSON.stringify("data" in write ? write.data : undefined)));
      for (let start = 0; start < changed.length; start += DATA_BATCH_MAX_WRITES) {
        const part = changed.slice(start, start + DATA_BATCH_MAX_WRITES);
        results.push(await writeRecords(site.id, { writes: part }, { id: "connector:" + connectorName, userId: site.ownerId }, () => authorizeCommit(part)));
      }
    }
    return results;
  }

  const store = getDataStore();
  let ifGeneration: number | undefined;
  if (batches.length > 1) {
    const preflight = await store.preflightWrites(site.id, batches, connectorWriter);
    await assertQuotaRoom({ userId: site.ownerId }, { bytes: preflight.bytesAdded });
    ifGeneration = preflight.generation;
  }

  const results: DataWriteResult[] = [];
  for (const writes of batches) {
    const result = await store.write(site.id, {
      writes, ifGeneration, updatedBy: connectorWriter,
      authorizeCommit: () => authorizeCommit(writes),
    });
    results.push(result);
    ifGeneration = result.generation;
  }
  return results;
}
