import { EditForbiddenError } from "@/lib/auth";
import { resolveAuthority, resolveViewer } from "@/lib/authz";
import { runtimeAdmission, hasData } from "@/lib/application/artifact-data";
import { rbacQuery } from "@/lib/db";
import { SourceChangedError } from "@/lib/errors";
import { backgroundShare } from "@/lib/background-session";
import { type SiteDataSnapshot, readSiteDataPointer } from "@/lib/site-data-pointer";
import { shareTokenFromRequest } from "@/lib/share";
import type { Session, Site } from "@/lib/types";
import { createDataPolicy } from "./policy";
import { getDataStore } from "./store";
import { recordCollections } from "@/lib/application/hosted-sites/data-bridge";

export type StagedForkData = {
  snapshot: SiteDataSnapshot | null;
  authorize: () => Promise<void>;
  discard: () => Promise<void>;
};

export async function canManageDataCopy(request: Request, site: Site, session: Session | null) {
  return !site.takenDownAt && !shareTokenFromRequest(request) && !backgroundShare(request) &&
    (await resolveAuthority(resolveViewer(request, session), site)).role === "owner";
}

export async function dataCopyAllowed(siteId: string) {
  const [row] = await rbacQuery("SELECT data_copy_allowed FROM sites WHERE id=$1 AND deleted_at IS NULL", [siteId]);
  return Boolean(row?.data_copy_allowed);
}

export class DataCopyDisabledError extends EditForbiddenError {
  constructor() { super("The owner has turned off copying data for this site."); }
}

async function copyAdmission(request: Request, sourceId: string, currentId: string, servedId?: string) {
  const admission = await runtimeAdmission(request, sourceId, servedId);
  if (!admission || !hasData(admission)) throw new EditForbiddenError("Artifact data is not available to copy.");
  if (admission.current.id !== currentId) throw new SourceChangedError();
  if (!await dataCopyAllowed(sourceId)) throw new DataCopyDisabledError();
  return admission;
}

/** The kept copy of a collection that became records is old. Records are copied with the export of the site content. */
async function withoutRecords(siteId: string, allowed: (path: string) => boolean) {
  const records = await recordCollections(siteId);
  return (path: string) => allowed(path) && !records.has(path.slice(0, path.lastIndexOf("/")));
}

export async function inspectForkData(request: Request, source: Site, servedId?: string) {
  const admission = await runtimeAdmission(request, source.id, servedId);
  if (!admission || !hasData(admission)) return { state: "empty" as const };
  if (admission.current.id !== source.currentVersionId) throw new SourceChangedError();
  if (!await dataCopyAllowed(source.id)) return { state: "disabled" as const };
  const { canCopy } = createDataPolicy({ served: admission.served.capabilities, current: admission.current.capabilities, viewer: admission.access });
  const { sourceKey, collections } = await getDataStore().describeCopy(source.id, await withoutRecords(source.id, canCopy));
  const live = await copyAdmission(request, source.id, source.currentVersionId, servedId);
  if (live.servedVersionId !== admission.servedVersionId || live.access.level !== admission.access.level ||
      ((await readSiteDataPointer(rbacQuery, source.id))?.objectKey ?? null) !== sourceKey) throw new SourceChangedError();
  return { state: "ready" as const, documents: collections.reduce((count, row) => count + row.count, 0), collections: collections.length };
}

export async function stageForkData(request: Request, source: Site, siteId: string, servedId?: string): Promise<StagedForkData> {
  const admission = await copyAdmission(request, source.id, source.currentVersionId, servedId);
  const { canCopy } = createDataPolicy({ served: admission.served.capabilities, current: admission.current.capabilities, viewer: admission.access });
  const store = getDataStore();
  const { sourceKey, snapshot } = await store.stageCopy(source.id, siteId, await withoutRecords(source.id, canCopy));
  return {
    snapshot,
    async authorize() {
      const live = await copyAdmission(request, source.id, source.currentVersionId, servedId);
      if (live.servedVersionId !== admission.servedVersionId || live.access.level !== admission.access.level ||
          ((await readSiteDataPointer(rbacQuery, source.id))?.objectKey ?? null) !== sourceKey) throw new SourceChangedError();
    },
    async discard() {
      if (snapshot) await store.removeStagedCopy(siteId, snapshot);
    },
  };
}
