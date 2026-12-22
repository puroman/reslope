import { createId } from "@/lib/metadata-model";
import type { MentionAudience } from "@/lib/discussions/mentions";
import type { Site } from "@/lib/types";
import type { CommentScope } from "@reslope/contracts/discussions/contracts";
import { resolveCommentRecipientAccess } from "./access";
import { describeCommentPermissions } from "./permissions";

export const mentionAudience = (site: Site, scope: CommentScope, authorId: string): MentionAudience => ({
  scope, authorId, ownerId: site.ownerId, newId: createId,
  canRead: async userId => describeCommentPermissions(await resolveCommentRecipientAccess(site, scope, userId)).canRead,
});
