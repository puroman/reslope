import type { Permission, ResourceRole, ShareMode } from "@/lib/rbac";
import type { CommentScope, MainCommentPolicy } from "@reslope/contracts/discussions/contracts";
import { sameCommentScope, type CommentPermissions } from "@reslope/contracts/discussions/permissions";

export { sameCommentScope, type CommentPermissions };

/** What the access check found out about one person and one discussion. */
export interface CommentAccessFacts {
  scope: CommentScope;
  userId: string | null;
  canReadArtifact: boolean;
  canReadMainArtifact: boolean;
  /** Also true for an older version whose discussion stays open to the artifact's readers. */
  canReadMainDiscussion?: boolean;
  canWriteArtifactDiscussion: boolean;
  accountRole: ResourceRole | null;
  permissions: readonly Permission[];
  managementRole: "platform-admin" | "tenant-admin" | null;
  mainPolicy: MainCommentPolicy;
  /** Everyone who can open the artifact may read its main discussion. */
  readerAccess?: boolean;
  shareMode: ShareMode | null;
}

/** Owners and administrators inspect every share discussion. Editors need the link, like anyone else. */
export function managesShareDiscussions({ accountRole, managementRole }: Pick<CommentAccessFacts, "accountRole" | "managementRole">): boolean {
  return managementRole !== null || accountRole === "owner" || accountRole === "site-admin";
}

/** Whether the discussion can be opened, and whether it takes comments from people who can. */
function entrance(facts: CommentAccessFacts, manager: boolean) {
  const { canReadArtifact, mainPolicy, readerAccess, shareMode } = facts;
  if (facts.scope.entry.kind === "share") {
    const takesComments = shareMode === "comment" || shareMode === "edit";
    return { open: canReadArtifact && (manager || takesComments), takesComments };
  }
  const reachable = facts.canReadMainDiscussion || (canReadArtifact && facts.canReadMainArtifact);
  const invited = mainPolicy === "login" || (mainPolicy === "members" && facts.permissions.includes("comment.read"));
  return {
    open: Boolean(reachable && (manager || (readerAccess && mainPolicy !== "members") || (facts.userId && invited))),
    takesComments: mainPolicy !== "off" || !readerAccess,
  };
}

export function describeCommentPermissions(facts: CommentAccessFacts): CommentPermissions {
  const { canReadArtifact } = facts, manager = facts.permissions.includes("comment.aggregate");
  const { open, takesComments } = entrance(facts, manager);
  const writer = facts.canWriteArtifactDiscussion && Boolean(facts.userId), canReply = open && writer && takesComments;
  return {
    canRead: open, canReply, canCreate: canReply && canReadArtifact,
    canAggregate: canReadArtifact && manager,
    canManageSettings: canReadArtifact && manager && writer,
    canModerate: open && writer && facts.permissions.includes("comment.moderate"),
    canResolveAny: open && writer && facts.permissions.includes("comment.resolve"),
  };
}

export interface CommentTarget {
  scope: CommentScope; threadCreatorId: string; messageAuthorId?: string; messageDeleted?: boolean;
}
export type CommentTargetAction = "edit" | "delete" | "resolve" | "reopen";

export function canActOnComment(facts: CommentAccessFacts, action: CommentTargetAction, target: CommentTarget): boolean {
  if (!facts.userId || !sameCommentScope(facts.scope, target.scope)) return false;
  const { canReply, canModerate, canResolveAny } = describeCommentPermissions(facts);
  if (action === "resolve" || action === "reopen") return canResolveAny || (canReply && target.threadCreatorId === facts.userId);
  if (target.messageDeleted || !target.messageAuthorId) return false;
  return (canReply && target.messageAuthorId === facts.userId) || (action === "delete" && canModerate);
}
