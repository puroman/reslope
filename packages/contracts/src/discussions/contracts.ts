import { z } from "zod";
import { mentionsSchema, type CommentMention } from "./mention-types";

export const COMMENT_LIMITS = { body: 10_000, quote: 2_000, selector: 2_000, pageSize: 100 } as const;
export const COMMENT_LOCATION_FLASH_MS = 1500;
export const COMMENT_EMOJI = ["👍", "❤️", "🎉", "👀", "🙏", "😄"] as const;
export type CommentEmoji = string;

const required = (max: number) => z.string().min(1).max(max);
const positive = (max: number) => z.number().int().positive().max(max);
const id = required(128);
export { id as commentIdSchema };
const schemaVersion = z.literal(1);
const status = z.enum(["open", "resolved"]);
const ordering = z.enum(["activity", "newest", "oldest"]);

const kind = <K extends string>(name: K) => ({ kind: z.literal(name) });
const entry = z.discriminatedUnion("kind", [
  z.strictObject(kind("main")), z.strictObject({ ...kind("share"), shareId: id }),
]);
/** Takes and drops fields it does not know, so that a later server can say `artifactId` beside `siteId` to the apps of this release. */
export const commentScopeSchema = z.object({ siteId: id, versionId: id, entry });
export type CommentScope = z.infer<typeof commentScopeSchema>;
export interface CommentSpace extends CommentScope { id: string; createdAt: number }

export function commentReadScopeKey(versionId: string, shareId?: string, aggregate = false, history = false) {
  if (aggregate) return "aggregate";
  if (history) return "main-history";
  return JSON.stringify([versionId, shareId ?? "main"]);
}

const xy = (coordinate: z.ZodNumber) => z.strictObject({ x: coordinate, y: coordinate });
const dimensions = (side: z.ZodNumber) => ({ width: side, height: side });
const unit = z.number().finite().min(0).max(1);
const point = xy(unit);
const rect = point.extend(dimensions(unit.gt(0)))
  .refine(({ x, y, width, height }) => x + width <= 1 && y + height <= 1, "Region exceeds the page");
const region = z.discriminatedUnion("kind", [
  z.strictObject({ ...kind("point"), point }), z.strictObject({ ...kind("rect"), rect }),
]);
const surrounding = z.string().max(200).optional();
/** A passage above the limit is kept as its beginning, `exact`, and its last words, `end`. */
const quote = z.strictObject({ exact: required(COMMENT_LIMITS.quote), end: required(200).optional(), prefix: surrounding, suffix: surrounding }).optional();
const filePath = required(1024);
// Draft keys include the serialized anchor. Keep kind, version, path and coordinates in order.
const target = <K extends string>(name: K) => ({ ...kind(name), schemaVersion, filePath });
const html = z.strictObject({
  ...target("html"), selector: required(COMMENT_LIMITS.selector), quote, rect: rect.optional(),
  viewport: z.strictObject(dimensions(positive(100_000))),
});
export const commentComposerTargetSchema = html.omit({ filePath: true });
export const commentAnchorSchema = z.discriminatedUnion("kind", [
  z.strictObject(target("document")), html, z.strictObject({ ...target("image"), region }),
  z.strictObject({ ...target("pdf"), page: positive(1_000_000), region, quote }),
]);
export type CommentComposerTarget = z.infer<typeof commentComposerTargetSchema>;
export type CommentAnchor = z.infer<typeof commentAnchorSchema>;

const position = xy(z.number().finite()).optional();
const previewEvent = <T extends string>(type: T) => z.strictObject({ type: z.literal(type) });
const selection = { anchor: commentAnchorSchema, position };
/** A reader shows and asks for at most this many comments in one page. */
export const PREVIEW_MARKERS = 320;
/** Shortcuts pressed inside the page. It can imitate every one, so none of them may change anything on the server. */
export const PREVIEW_KEYS = ["comment", "next", "previous", "reply", "pins", "close"] as const;
export type PreviewKey = typeof PREVIEW_KEYS[number];
const pixels = z.number().finite().min(-1e7).max(1e7), length = z.number().finite().min(0).max(1e7);
/** Where a comment lies in the window of the page, and the right edge of the block around it. `seen`: some of it is in view. */
const place = z.strictObject({ threadId: id, x: pixels, y: pixels, width: length, height: length, edge: pixels, seen: z.boolean() });
export type PreviewPlace = z.infer<typeof place>;
const event = z.discriminatedUnion("type", [
  previewEvent("ready").extend({ filePath: filePath.optional() }),
  previewEvent("selected").extend(selection), previewEvent("text-selected").extend(selection), previewEvent("cancelled"),
  previewEvent("places").extend({ places: z.array(place).max(PREVIEW_MARKERS) }),
  previewEvent("key").extend({ key: z.enum(PREVIEW_KEYS) }),
  previewEvent("located").extend({ threadId: id, outcome: z.enum(["exact", "approximate", "missing"]) }),
]);
export const previewCommentEventSchema = z.strictObject({
  protocol: z.literal("artifact-comments"), schemaVersion, channelId: z.uuid(), scope: commentScopeSchema, event,
});
export type PreviewCommentEvent = z.infer<typeof previewCommentEventSchema>;
type Marker = { threadId: string; anchor: CommentAnchor };
export type PreviewCommentCommand = Omit<PreviewCommentEvent, "event"> & {
  command: { type: "text-selection"; enabled: boolean; label: string } | { type: "select" } | { type: "cancel" }
    | { type: "markers"; visible: boolean; markers: Marker[] } | ({ type: "locate";
      /** How much of the window the reader's own bars and sheets cover. */
      covered?: { top: number; bottom: number } } & Marker);
};

const mainPolicy = z.enum(["off", "login", "members"]);
export const commentSettingsSchema = z.strictObject({ mainPolicy });
export type CommentSettings = z.infer<typeof commentSettingsSchema>;
export type MainCommentPolicy = CommentSettings["mainPolicy"];

const clientRequestId = z.uuid();
const format = z.enum(["plain", "lightweight"]);
const message = {
  body: z.string().trim().max(COMMENT_LIMITS.body), mentions: mentionsSchema.optional(), bodyFormat: format.optional(),
  attachmentIds: z.array(id).max(4).refine(ids => ids.length === new Set(ids).size, "Duplicate attachment").optional(),
};
const empty = "Comment needs text or an image";
const hasContent = ({ body, attachmentIds }: { body: string; attachmentIds?: string[] }) => !!(body.length || attachmentIds?.length);
export const createCommentSchema = z.strictObject({
  scope: commentScopeSchema, clientRequestId, anchor: commentAnchorSchema, ...message,
  /** Start the thread only if the page has the quote exactly once. */
  uniqueQuote: z.literal(true).optional(),
}).refine(hasContent, empty)
  .refine(({ uniqueQuote, anchor }) => !uniqueQuote || anchor.kind === "html" && anchor.quote && !anchor.quote.end, "uniqueQuote needs a quote of a web page without an end");
export const replyCommentSchema = z.strictObject({ clientRequestId, ...message }).refine(hasContent, empty);
export const deleteCommentSchema = z.strictObject({ expectedRevision: positive(Number.MAX_SAFE_INTEGER) });
export const resolveCommentSchema = deleteCommentSchema.extend({ status });
export const associateCommentSchema = deleteCommentSchema.extend({ versionId: id.nullable() });
// Omitting the attachment list on edit keeps the existing images.
export const editCommentSchema = deleteCommentSchema.extend(message).refine(edit => edit.attachmentIds === undefined || hasContent(edit), empty);
export type CreateCommentInput = z.infer<typeof createCommentSchema>;
export type ReplyCommentInput = z.infer<typeof replyCommentSchema>;
export type EditCommentInput = z.infer<typeof editCommentSchema>;
export type DeleteCommentInput = z.infer<typeof deleteCommentSchema>;
export type ResolveCommentInput = z.infer<typeof resolveCommentSchema>;
export type AssociateCommentInput = z.infer<typeof associateCommentSchema>;

// URLs carry decimal strings. Programmatic callers can pass the number directly.
const decimal = z.string().regex(/^[0-9]+$/).transform(Number);
const pageSize = z.union([z.number(), decimal]).pipe(z.number().int().min(1).max(COMMENT_LIMITS.pageSize));
export const commentPaginationSchema = z.strictObject({ cursor: required(2048).optional(), limit: pageSize.default(30) });
const flag = z.literal("true").transform(() => true).optional();
const filters = commentPaginationSchema.extend({
  shareId: id.optional(), status: status.optional(), q: z.string().trim().min(1).max(200).optional(),
  participated: flag, unread: flag, mentioned: flag, answered: flag,
});
export const commentListQuerySchema = filters.extend({ versionId: id });
export const commentHistoryQuerySchema = commentListQuerySchema.extend({ history: flag })
  .refine(({ shareId, history }) => !(shareId && history), "History is only available for the main discussion");
export const commentAggregateQuerySchema = filters.extend({
  authorUserId: id.optional(), sort: ordering.optional(), versionId: id.optional(), entry: z.literal("main").optional(),
}).refine(({ shareId, entry }) => !(shareId && entry), "Choose main or a share, not both");
export type CommentListFilter = Partial<Omit<z.infer<typeof filters>, "shareId">> & (
  | { kind: "space"; scope: CommentScope; history?: boolean }
  | { kind: "aggregate"; siteId: string; versionId?: string; entry?: CommentScope["entry"]; authorUserId?: string; sort?: z.infer<typeof ordering> });

// Attachment ids also appear in paths, so they have a narrower alphabet than discussion ids.
const attachmentId = z.string().regex(/^[A-Za-z0-9_-]{1,128}$/);
const mimeType = z.enum(["image/png", "image/jpeg", "image/webp"]);
export const commentAttachmentSchema = z.strictObject({
  id: attachmentId, name: z.string().max(255), mimeType, byteSize: positive(5 * 1024 * 1024), ...dimensions(positive(8192)),
});
export type CommentAttachment = z.infer<typeof commentAttachmentSchema>;
export interface CommentReaction { emoji: CommentEmoji; count: number; reacted: boolean }
interface Revision { id: string; revision: number; createdAt: number }
export interface CommentMessage extends Revision {
  threadId: string; isRoot: boolean; editedAt: number | null;
  authorUserId: string; authorAvatarUrl?: string | null; authorDisplayName?: string | null;
  content: { state: "visible"; body: string; format?: z.infer<typeof format>; mentions?: CommentMention[] }
    | { state: "deleted"; deletedAt: number; deletedBy: string };
  attachments?: CommentAttachment[];
  reactions?: CommentReaction[];
}
export interface CommentContext {
  schemaVersion: z.infer<typeof schemaVersion>; excerpt: string | null; originalFilePath: string | null;
  rendition: { filePath: string; sha256: string } | null;
  assetIds: string[];
}
type Resolution = { status: "open" }
  | { status: "resolved"; resolvedBy: string; resolvedByDisplayName?: string | null; resolvedAt: number };
interface LinkedResult {
  resultVersionId?: string | null;
  resultVersionNumber?: number | null;
  resultAssociation?: { userId: string; at: number; actorKind: "user" | "agent" } | null;
}
export interface CommentThread extends Revision, LinkedResult {
  spaceId: string; createdBy: string; updatedAt: number;
  anchor: CommentAnchor; context: CommentContext;
  resolution: Resolution;
}
/** `counts` holds the threads of each status that match the other filters. */
export interface CommentPage<T> { total?: number; counts?: { open: number; resolved: number }; items: T[]; nextCursor: string | null }
/** An open thread as its pin shows it. */
export interface CommentOverviewItem {
  id: string; versionId: string; versionNumber?: number; anchor: CommentAnchor;
  /** The first message, with only the beginning of its text. */
  root: Pick<CommentMessage, "authorUserId" | "authorDisplayName" | "authorAvatarUrl" | "createdAt" | "content">;
  replies: number;
  /** A version is linked as the answer, and the reader may link one. */
  answered: boolean; canAssociateResult: boolean;
}
/** Every open thread, the most recent first and at most 300 of them, and how many there are of each status. */
export interface CommentOverview { items: CommentOverviewItem[]; counts: { open: number; resolved: number } }
interface ThreadPermissions {
  canReply: boolean; canAssociateResult?: boolean; canResolve: boolean; canReopen: boolean;
  messages: Record<string, { canEdit: boolean; canDelete: boolean }>;
}
export interface CommentThreadDetail {
  space: CommentSpace; thread: CommentThread; messages: CommentPage<CommentMessage>;
  searchMatch?: { messageId: string; excerpt: string };
  originalVersion?: { number: number; preview: { entry: string; packagePaths: boolean } | null };
  permissions: ThreadPermissions;
}
export interface AgentCommentBundle {
  schemaVersion: z.infer<typeof schemaVersion>; scope: CommentScope; threads: CommentThreadDetail[];
  capabilities: { canExportSource: boolean; canEditContent: boolean };
}
