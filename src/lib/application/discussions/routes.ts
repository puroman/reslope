import { z } from "zod";
import {
  commentAggregateQuerySchema, commentHistoryQuerySchema, commentIdSchema,
  commentPaginationSchema, deleteCommentSchema, editCommentSchema, replyCommentSchema, resolveCommentSchema,
} from "@reslope/contracts/discussions/contracts";
import { json } from "@/lib/api-http";
import { getAgentContext } from "@/lib/comments/agent-context";
import { agentCommentListSchema, listAgentComments } from "@/lib/comments/agent-list";
import { discardCommentAttachment } from "@/lib/comments/attachments";
import { isCommentEmoji } from "@/lib/comments/emoji";
import { assertNoCommentQuery, commentBody, queryObject, siteCommentResponse, type CommentRouteContext } from "@/lib/comments/http";
import {
  commentSite, commentUnread, createComment, getCommentDetail, getCommentPermissions, getMessages,
  listAggregate, listComments, mutateMessage, overviewComments, replyComment, resolveComment, setCommentReaction,
} from "@/lib/comments/service";
import { parseCreateComment } from "@/lib/comments/validation";
import { filterChoices, scopeFor, suggestedPeople } from "./choices";
import { downloadImage, uploadImage } from "./images";

type Site = { slug: string };
type Thread = Site & { threadId: string };
type Message = Thread & { messageId: string };
type Attachment = Site & { id: string };

function route<P extends Site = Site>(handle: (request: Request, params: P) => Promise<unknown>) {
  return (request: Request, { params }: CommentRouteContext<P>) =>
    siteCommentResponse(request, params, place => handle(request, place));
}

function withoutQuery<P extends Site>(handle: (request: Request, params: P) => Promise<unknown>) {
  return route<P>((request, params) => {
    assertNoCommentQuery(request);
    return handle(request, params);
  });
}

const address = z.strictObject({ versionId: commentIdSchema, shareId: commentIdSchema.optional() });
const search = address.extend({ q: z.string().max(100).default("") });
const booleanParam = z.enum(["true", "false"]).transform(value => value === "true").optional();
const unreadQuery = address.extend({
  aggregate: booleanParam, history: booleanParam, since: z.coerce.number().int().nonnegative().optional(),
});
const overviewQuery = address.extend({ aggregate: booleanParam, history: booleanParam })
  .refine(({ shareId, aggregate, history }) => [shareId, aggregate, history].filter(Boolean).length < 2, "Choose a share, the history or all discussions");
const readMark = address.extend({
  aggregate: z.boolean().optional(), history: z.boolean().optional(), readerId: commentIdSchema,
  messageIds: z.array(commentIdSchema).max(100).optional(), through: z.number().int().nonnegative().optional(),
});
const reaction = z.strictObject({
  emoji: z.string().max(128).refine(isCommentEmoji, "Expected one Unicode emoji"), reacted: z.boolean(),
});

export const threads = {
  GET: route(async (request, { slug }) => {
    const { versionId, shareId, ...filters } = commentHistoryQuerySchema.parse(queryObject(request));
    const scope = scopeFor((await commentSite(slug)).id, { versionId, shareId });
    return listComments(request, slug, { kind: "space", scope, ...filters });
  }),
  POST: route(async (request, { slug }) => {
    const input = parseCreateComment(await commentBody(request), true);
    const { detail, replayed } = await createComment(request, slug, input);
    return json(detail, replayed ? 200 : 201);
  }),
};
export const aggregate = {
  GET: route((request, { slug }) => listAggregate(request, slug, commentAggregateQuerySchema.parse(queryObject(request)))),
};
export const overview = {
  GET: route(async (request, { slug }) => {
    const { aggregate, history, ...place } = overviewQuery.parse(queryObject(request));
    const scope = scopeFor((await commentSite(slug)).id, place);
    return overviewComments(request, slug, scope, aggregate ? "aggregate" : history ? "history" : "version");
  }),
};
export const options = { GET: withoutQuery(filterChoices) };
export const permissions = {
  GET: route(async (request, { slug }) => {
    const query = address.parse(queryObject(request));
    return getCommentPermissions(request, slug, scopeFor((await commentSite(slug)).id, query));
  }),
};
export const mentions = {
  GET: route((request, { slug }) => suggestedPeople(request, slug, search.parse(queryObject(request)))),
};
export const unread = {
  GET: route((request, { slug }) => commentUnread(request, slug, unreadQuery.parse(queryObject(request)))),
  POST: route(async (request, { slug }) => commentUnread(request, slug, readMark.parse(await commentBody(request)))),
};

export const thread = {
  GET: withoutQuery<Thread>((request, { slug, threadId }) => getCommentDetail(request, slug, threadId)),
};
export const status = {
  PATCH: route<Thread>(async (request, { slug, threadId }) =>
    resolveComment(request, slug, threadId, resolveCommentSchema.parse(await commentBody(request)))),
};
export const messages = {
  GET: route<Thread>((request, { slug, threadId }) => {
    const { cursor, limit } = commentPaginationSchema.parse(queryObject(request));
    return getMessages(request, slug, threadId, cursor, limit);
  }),
  POST: route<Thread>(async (request, { slug, threadId }) =>
    replyComment(request, slug, threadId, replyCommentSchema.parse(await commentBody(request)))),
};
export const message = {
  PATCH: route<Message>(async (request, { slug, threadId, messageId }) =>
    mutateMessage(request, slug, threadId, messageId, editCommentSchema.parse(await commentBody(request)), "edit")),
  DELETE: route<Message>(async (request, { slug, threadId, messageId }) =>
    mutateMessage(request, slug, threadId, messageId, deleteCommentSchema.parse(await commentBody(request)), "delete")),
};
export const reactions = {
  PUT: route<Message>(async (request, { slug, threadId, messageId }) => {
    const { emoji, reacted } = reaction.parse(await commentBody(request));
    return setCommentReaction(request, slug, threadId, messageId, emoji, reacted);
  }),
};

export const attachments = { POST: withoutQuery(uploadImage) };
export const attachment = {
  GET: withoutQuery(downloadImage),
  DELETE: withoutQuery<Attachment>((request, { slug, id }) => discardCommentAttachment(request, slug, id)),
};
export const agentList = {
  GET: route((request, { slug }) => listAgentComments(request, slug, agentCommentListSchema.parse(queryObject(request)))),
};
export const context = {
  GET: route<Thread>((request, { slug, threadId }) => {
    z.strictObject({}).parse(queryObject(request));
    return getAgentContext(request, slug, threadId);
  }),
};
