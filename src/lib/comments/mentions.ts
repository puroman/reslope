import { createId } from "@/lib/metadata-model";
import type { MentionAudience } from "@/lib/discussions/mentions";
import { nameColumn } from "@/lib/rbac-access";
import type { Session, Site } from "@/lib/types";
import type { CommentScope } from "@reslope/contracts/discussions/contracts";
import { resolveCommentRecipientAccess } from "./access";
import { describeCommentPermissions } from "./permissions";

export const mentionAudience = (site: Site, scope: CommentScope, author: Pick<Session, "userId" | "guest">): MentionAudience => ({
  scope, authorId: author.userId, ownerId: site.ownerId, newId: createId,
  nameColumn: () => nameColumn(author, site),
  canRead: async userId => describeCommentPermissions(await resolveCommentRecipientAccess(site, scope, userId)).canRead,
});
