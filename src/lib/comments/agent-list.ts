import { z } from "zod";
import { commentListQuerySchema, commentPaginationSchema, type CommentThreadDetail } from "@reslope/contracts/discussions/contracts";
import { requestShareAccess, shareTokenFromRequest } from "@/lib/share";
import { agentThread } from "./agent-context";
import { commentSite, listComments } from "./service";
import { fail } from "./store";

const { versionId, shareId, q, participated, status } = commentListQuerySchema.shape;
const flag = z.enum(["true", "false"]).optional();
export const agentCommentListSchema = commentPaginationSchema.extend({
  versionId: versionId.optional(), shareId, aggregate: flag, allVersions: flag, q, participated, status,
}).refine(input => input.allVersions !== "true" || (input.aggregate === "true" && !input.versionId),
  "allVersions requires aggregate and omits versionId");

function summary(slug: string, item: CommentThreadDetail) {
  const { thread, space, messages } = agentThread(item);
  const root = messages.items.find(message => message.isRoot);
  const characters = root?.content.state === "visible" ? [...root.content.body] : null;
  const attachmentCount = root?.attachments?.length ?? 0;
  const fallback = attachmentCount ? "Image attachment" : "";
  return {
    threadId: thread.id, scope: space, filePath: thread.anchor.filePath, excerpt: thread.context.excerpt,
    status: thread.resolution.status, createdAt: thread.createdAt, updatedAt: thread.updatedAt,
    authorUserId: root?.authorUserId ?? thread.createdBy, authorDisplayName: root?.authorDisplayName ?? null,
    summary: characters ? characters.slice(0, 500).join("") || fallback : null,
    attachmentCount, summaryTruncated: (characters?.length ?? 0) > 500, rootDeleted: root?.content.state === "deleted",
    contextPath: `/api/v1/artifacts/${encodeURIComponent(slug)}/comments/${encodeURIComponent(thread.id)}/agent-context`,
  };
}

export async function listAgentComments(request: Request, slug: string, input: z.infer<typeof agentCommentListSchema>) {
  const site = await commentSite(slug);
  const { aggregate: mode, allVersions, versionId: requested, shareId, ...filters } = input;
  const aggregate = mode === "true";
  const token = shareTokenFromRequest(request);
  const share = token ? await requestShareAccess(request, site) : null;
  if (token && (!share || aggregate || (shareId && shareId !== share.id))) return fail(404, "Discussion not found");
  if (!aggregate && shareId && !share) return fail(400, "Use aggregate or present the matching share credential");

  const selected = share?.id ?? shareId;
  const entry = selected ? { kind: "share" as const, shareId: selected } : { kind: "main" as const };
  const version = requested ?? share?.versionId ?? site.currentVersionId;
  const siteId = site.id;
  const page = await listComments(request, slug, aggregate
    ? { ...filters, kind: "aggregate", siteId, versionId: allVersions === "true" ? undefined : version, entry: shareId ? entry : undefined }
    : { ...filters, kind: "space", scope: { siteId, versionId: version, entry } });
  return {
    schemaVersion: 1, dataTrust: "untrusted", slug,
    scope: { versionId: allVersions === "true" ? null : version, entry: aggregate && !shareId ? { kind: "all" } : entry, aggregate },
    items: page.items.map(item => summary(slug, item)), nextCursor: page.nextCursor, hasMore: page.nextCursor !== null,
    ...(page.total === undefined ? {} : { total: page.total }),
  };
}
