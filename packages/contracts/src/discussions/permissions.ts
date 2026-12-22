import type { CommentScope } from "./contracts";

type Action = "Read" | "Create" | "Reply" | "Aggregate" | "ManageSettings" | "Moderate" | "ResolveAny";
export type CommentPermissions = Record<`can${Action}`, boolean>;

export function sameCommentScope({ siteId, versionId, entry }: CommentScope, target: CommentScope) {
  if (target.siteId !== siteId || target.versionId !== versionId) return false;
  if (entry.kind === "share") return target.entry.kind === "share" && target.entry.shareId === entry.shareId;
  return entry.kind === target.entry.kind;
}
