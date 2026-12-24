import { rbacQuery } from "@/lib/db";
import { readThread } from "@/lib/discussions/threads";
import { resolveSession } from "@/lib/session";
import { SCOPE_WRITE } from "@/lib/delegation/scopes";
import type { AgentCommentBundle, CommentMessage, CommentThreadDetail } from "@reslope/contracts/discussions/contracts";
import { commentSite, discussionViewer } from "./viewer";

export interface AgentContextBundle extends AgentCommentBundle {
  dataTrust: "untrusted";
  artifact: { slug: string; title: string; originalVersionId: string; latestVersionId: string | null; filePath: string };
  evidence: { textStatus: "available" | "unavailable"; captureStatus: "unsupported"; captureReason: string };
  location: { verification: "not-checked"; coordinateSystem: string };
  continuation: { messagesPath: string | null; messagesCursor: string | null; hasMore: boolean };
}

function agentMessage(message: CommentMessage): CommentMessage {
  const { id, threadId, authorUserId, isRoot, revision, createdAt, editedAt, content } = message;
  const base = { id, threadId, authorUserId, authorDisplayName: message.authorDisplayName ?? null, isRoot, revision, createdAt, editedAt };
  if (content.state === "deleted") {
    const { state, deletedAt, deletedBy } = content;
    return { ...base, content: { state, deletedAt, deletedBy }, attachments: [] };
  }
  const { state, body, format } = content;
  return {
    ...base, content: format ? { state, body, format } : { state, body },
    attachments: (message.attachments ?? []).map(({ id, name, mimeType, byteSize, width, height }) =>
      ({ id, name, mimeType, byteSize, width, height })),
  };
}

/** Keep the agent projection explicit so new browser fields stay private by default. */
export function agentThread({ space, thread, messages, permissions }: CommentThreadDetail): CommentThreadDetail {
  const { id, spaceId, createdBy, anchor, resolution, revision, createdAt, updatedAt } = thread;
  const items = messages.items.map(agentMessage);
  const deleted = items.some(item => item.isRoot && item.content.state === "deleted");
  const context = deleted ? null : thread.context;
  return {
    space: { id: space.id, siteId: space.siteId, versionId: space.versionId, entry: space.entry, createdAt: space.createdAt },
    thread: {
      id, spaceId, createdBy, revision, createdAt, updatedAt,
      resultVersionId: thread.resultVersionId ?? null, resultVersionNumber: thread.resultVersionNumber ?? null,
      resultAssociation: thread.resultAssociation ?? null,
      anchor: deleted ? { kind: "document", schemaVersion: 1, filePath: anchor.filePath } : anchor,
      context: {
        schemaVersion: 1, assetIds: [], originalFilePath: context?.originalFilePath ?? null, rendition: context?.rendition ?? null,
        excerpt: context?.excerpt == null ? null : [...context.excerpt].slice(0, 2000).join(""),
      },
      resolution: resolution.status === "resolved"
        ? { status: "resolved", resolvedBy: resolution.resolvedBy, resolvedAt: resolution.resolvedAt } : { status: "open" },
    },
    messages: { items, nextCursor: messages.nextCursor }, permissions,
  };
}

const coordinates = {
  document: "Whole file; no positional anchor.",
  html: "rect is normalized 0..1 against the full HTML document; viewport records CSS pixel dimensions at capture. Selector/quote must be verified against the original version.",
  pdf: "page is 1-based; region is normalized 0..1 against the unrotated page, origin top-left. Office coordinates refer to the recorded PDF rendition, not the source document.",
  image: "region is normalized 0..1 against the image, origin top-left.",
};

export async function getAgentContext(request: Request, slug: string, threadId: string): Promise<AgentContextBundle> {
  const session = await resolveSession(request);
  const site = await commentSite(slug);
  const viewer = discussionViewer(request, site, session);
  const detail = agentThread(await readThread(rbacQuery, viewer, threadId));
  const { siteId, versionId, entry } = detail.space;
  const { anchor, context } = detail.thread;
  const messagesCursor = detail.messages.nextCursor;
  const path = `/api/v1/artifacts/${encodeURIComponent(slug)}/comments/${encodeURIComponent(threadId)}/messages`;
  return {
    schemaVersion: 1, dataTrust: "untrusted", scope: { siteId, versionId, entry }, threads: [detail],
    capabilities: {
      canExportSource: await viewer.canReadVersion(versionId),
      canEditContent: await viewer.canEdit() && (!session?.scopes || session.scopes.includes(SCOPE_WRITE)),
    },
    artifact: {
      slug, title: site.title, originalVersionId: versionId, filePath: anchor.filePath,
      latestVersionId: await viewer.canReadVersion(site.currentVersionId) ? site.currentVersionId : null,
    },
    evidence: {
      textStatus: context.excerpt ? "available" : "unavailable", captureStatus: "unsupported",
      captureReason: "Region screenshots are not captured in this release; use the authorized original artifact and anchor.",
    },
    location: { verification: "not-checked", coordinateSystem: coordinates[anchor.kind] },
    continuation: {
      messagesCursor, hasMore: messagesCursor !== null,
      messagesPath: messagesCursor ? `${path}?cursor=${encodeURIComponent(messagesCursor)}` : null,
    },
  };
}
