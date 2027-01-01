import { createHash } from "node:crypto";
import type { ArtifactDataDocument, PersonalRecord, PersonalReview } from "@reslope/contracts/artifact-data-http";
import { personalSharingSchema } from "@reslope/contracts/capabilities";

type Source = { document: ArtifactDataDocument; shared: ArtifactDataDocument | null };
type Scope = {
  viewerId: string; siteId: string; generation: number; versionId: string; sharing: unknown; writable: boolean;
  canRead: (path: string) => boolean; canShare: (path: string) => boolean;
};

const digest = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");

/** The page never supplies the destination or a value to publish. Each approval covers one exact snapshot. */
export function personalReview(sources: Source[], scope: Scope): PersonalReview {
  const { siteId, viewerId, versionId, writable } = scope;
  const prefix = `data/users/${viewerId}/private/`;
  const rules = personalSharingSchema.safeParse(scope.sharing).data ?? [];
  function project(document: ArtifactDataDocument) {
    if (!writable || !document.path.startsWith(prefix) || !scope.canRead(document.path)) return null;
    const parts = document.path.slice(prefix.length).split("/");
    const rule = rules.find(entry => entry.collection === parts[0]);
    if (parts.length !== 2 || !rule) return null;
    const path = `${rule.target}/${viewerId}/${rule.collection}/${parts[1]}`;
    if (!scope.canShare(path) || !scope.canRead(path)) return null;
    const data: ArtifactDataDocument["data"] = {};
    for (const field of rule.fields) {
      const value = document.data[field];
      if (!Object.hasOwn(document.data, field) || typeof value === "object") return null;
      data[field] = value;
    }
    return { path, data };
  }
  const records = sources.map(({ document, shared }): PersonalRecord => {
    const preview = project(document);
    const review = digest([siteId, viewerId, versionId, scope.generation, document.path, document.version, preview, shared]);
    return { review, path: document.path, preview, shared: shared && { path: shared.path, data: shared.data } };
  });
  return { records, writable, review: digest([siteId, viewerId, versionId, records.map(record => record.review)]) };
}
