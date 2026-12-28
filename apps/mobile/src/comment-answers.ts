import { cleanName } from "@reslope/connections/names";
import { commentAnchorSchema, commentAttachmentSchema, commentIdSchema as id, type CommentMessage, type CommentOverview, type CommentOverviewItem, type CommentPage, type CommentReaction, type CommentThread, type CommentThreadDetail } from "@reslope/contracts/discussions/contracts";
import { mentionsSchema, type MentionCandidatePage } from "@reslope/contracts/discussions/mention-types";
import { z } from "zod";

// What a server says about comments, as far as the app reads it. Names and texts are other people's. What the app does not know is left
// out: also the address of a person's picture, which is at another host. A comment that cannot be read leaves the others in place.

const time = z.number().finite(), yes = z.boolean().catch(false);
const name = z.string().nullish().catch(null).transform(said => cleanName(said ?? "") || null);
const listOf = <T>(item: z.ZodType<T>) => z.array(z.unknown()).transform(all => all.flatMap(each => item.safeParse(each).data ?? []));
const pageOf = <T>(item: z.ZodType<T>) => z.object({
  items: listOf(item), nextCursor: z.string().min(1).nullable(), total: z.number().optional().catch(undefined),
  counts: z.object({ open: z.number().int().nonnegative(), resolved: z.number().int().nonnegative() }).optional().catch(undefined),
});

/** The server lets only emoji through. */
const reaction: z.ZodType<CommentReaction> = z.object({ emoji: z.string().min(1).max(128), count: z.number().int().positive(), reacted: yes });

const content = z.discriminatedUnion("state", [
  z.object({ state: z.literal("visible"), body: z.string(), format: z.enum(["plain", "lightweight"]).optional().catch("plain"), mentions: mentionsSchema.optional().catch(undefined) }),
  z.object({ state: z.literal("deleted"), deletedAt: time, deletedBy: z.string() }),
]);
const message: z.ZodType<CommentMessage> = z.object({
  id, revision: z.number(), createdAt: time, threadId: id, isRoot: z.boolean(), editedAt: time.nullable(), authorUserId: z.string(), authorDisplayName: name,
  content, attachments: listOf(commentAttachmentSchema).optional().catch(undefined), reactions: listOf(reaction).optional().catch(undefined),
});

const thread: z.ZodType<CommentThread> = z.object({
  id, revision: z.number(), createdAt: time, spaceId: z.string(), createdBy: z.string(), updatedAt: time,
  // A newer server can know other places. The comment is then shown without one.
  anchor: commentAnchorSchema.catch({ kind: "document", schemaVersion: 1, filePath: "index.html" }),
  context: z.custom<CommentThread["context"]>(),
  resolution: z.discriminatedUnion("status", [
    z.object({ status: z.literal("open") }),
    z.object({ status: z.literal("resolved"), resolvedBy: z.string(), resolvedByDisplayName: name, resolvedAt: time }),
  ]),
});

/** An open thread without its texts. One at a place that this app does not know has no pin. */
const pinned: z.ZodType<CommentOverviewItem> = z.object({
  id, versionId: id, versionNumber: z.number().int().positive().optional().catch(undefined), anchor: commentAnchorSchema, replies: z.number().int().nonnegative().catch(0),
  root: z.object({ authorUserId: z.string(), authorDisplayName: name, createdAt: time, content }), answered: yes, canAssociateResult: yes,
});

const grants = z.record(z.string(), z.object({ canEdit: yes, canDelete: yes })).catch({});
/** Without its first comment, the first answer would be taken for it. */
const begins = ({ messages: { items } }: CommentThreadDetail) => items[0]?.isRoot === true;
const row: z.ZodType<CommentThreadDetail> = z.object({
  space: z.object({ id: z.string(), createdAt: time, siteId: id, versionId: id,
    entry: z.discriminatedUnion("kind", [z.object({ kind: z.literal("main") }), z.object({ kind: z.literal("share"), shareId: id })]) }),
  thread, messages: pageOf(message),
  // Its `preview` says that this person may open it.
  originalVersion: z.object({ number: z.number().int().positive(), preview: z.object({ entry: z.string(), packagePaths: yes }).nullable().catch(null) }).optional().catch(undefined),
  permissions: z.object({ canReply: yes, canResolve: yes, canReopen: yes, messages: grants }),
}).refine(begins);

const access = z.object({
  canRead: z.boolean(), canCreate: yes, canReply: yes, canManageSettings: yes, canModerate: yes, canResolveAny: yes,
  userId: z.string().nullable(), isAuthenticated: yes, needsLogin: yes, canReadVersions: yes,
  // It would add the discussions of every share link. The app shows one at a time.
}).transform(said => ({ ...said, canAggregate: false }));

const unread = z.object({
  initialized: z.boolean().optional(), since: time, snapshotAt: time, hasMore: z.boolean(),
  messages: z.array(z.object({ id, threadId: id, createdAt: time })),
  // The shared rules look for the last one listed if there are more.
}).transform(said => ({ ...said, hasMore: said.hasMore && said.messages.length > 0 }));

/** Somebody who can be named in a comment. */
export type Person = MentionCandidatePage["items"][number];
const person: z.ZodType<Person> = z.object({ userId: id, label: z.string().min(1).max(100).refine(said => cleanName(said, 100) === said) });

const artifact = z.object({ discussion: z.object({ siteId: id, userId: id, filePath: z.string().min(1).max(1024).optional().catch(undefined) }).optional().catch(undefined) });

// Each of these throws if this is no such answer.

/** What the server calls the artifact and the person, if it says so, and with which file the artifact begins. */
export const readDiscussion = (said: unknown) => artifact.parse(said).discussion;
export const readAccess = (said: unknown) => access.parse(said);
export const readUnread = (said: unknown) => unread.parse(said);
export const readOverview = (said: unknown): CommentOverview => z.object({ items: listOf(pinned), counts: z.object({ open: z.number(), resolved: z.number() }) }).parse(said);
export const readThread = (said: unknown) => row.parse(said);
/** The same without what was said in it. */
export const readStatus = (said: unknown) => thread.parse(said);
export const readMessage = (said: unknown) => message.parse(said);
export const readLikes = (said: unknown) => z.object({ count: z.number().int().nonnegative(), liked: z.boolean() }).parse(said);
export const readReactions = (said: unknown) => listOf(reaction).parse(said);
/** The server compares a name letter by letter. One that the app would show in another way cannot be sent, so it is left out. */
export const readPeople = (said: unknown): Person[] => z.object({ items: listOf(person) }).parse(said).items;
export const readThreads = (said: unknown): CommentPage<CommentThreadDetail> => pageOf(row).parse(said);
export const readReplies = (said: unknown) => pageOf(message).extend({ permissions: grants }).parse(said);
