import type { IncomingMessage, ServerResponse } from "node:http";
import type { CommentAttachment, CommentMessage, CommentOverviewItem, CommentScope, CommentThreadDetail } from "@reslope/contracts/discussions/contracts";

const PEOPLE = { "u-ada": "Ada", "u-ben": "Ben", "u-cleo": "Cleo" } as Record<string, string>;
const PAGE = 5;
type Exchange = { method: string; path: string; query: URLSearchParams; body?: Record<string, never>; file?: string };
/** A small bar chart, returned for every uploaded picture. */
const PICTURE = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAGAAAABACAMAAADS6oI8AAAABlBMVEXY5t8vfWvxSQKLAAAAOUlEQVRYw+3NsQ0AMAjAMPr/00iMDJ2gQ+UcEEdIUnV6AAAAsATcJgAAAACYmAAAAAAAAAA8BvRnCbSVBz6HOkpeAAAAAElFTkSuQmCC", "base64");

/** An in-memory discussion API for one artifact. Tests can hold, refuse and count its responses. */
export function discussionApi(now: number) {
  const started = performance.now();
  const time = () => Math.round(now + performance.now() - started);
  const threads: { detail: CommentThreadDetail; messages: CommentMessage[] }[] = [];
  const log: Exchange[] = [];
  const rules: { match: (exchange: Exchange) => boolean; times: number; status?: number; lost?: boolean; arrive?: () => void; opened?: Promise<void> }[] = [];
  const shares: { id: string; label: string }[] = [];
  const images = new Map<string, CommentAttachment>();
  const sent = new Map<string, unknown>();
  const guests: string[] = [];
  /** Likes and versions, newest first, and the time up to which each account has read. */
  const likes: { who: string; at: number }[] = [];
  const versions: { id: string; number: number; at: number; who: string }[] = [];
  const readThrough = new Map<string, number>();
  const receipts = new Set<string>();
  let ids = 0;
  let viewer = "u-ada";
  /** The only version that this reader may see, once there is a newer one. */
  let only: string | null = null;
  /** What this reader may do beyond or below the usual. */
  let allowed: Record<string, boolean> = {};
  /** The artifact is not open to this reader. */
  let shut = false;

  const message = (threadId: string, author: string, body: string, at: number, isRoot = false): CommentMessage => ({
    id: `m${++ids}`, threadId, authorUserId: author, authorDisplayName: PEOPLE[author], isRoot,
    content: { state: "visible", body, format: "lightweight" }, revision: 1, createdAt: at, editedAt: null, reactions: [], attachments: [],
  });
  function add(author: string, body: string, { minutesAgo = 0, replies = [], quote, version = "v2", share }: {
    minutesAgo?: number; replies?: [string, string][]; quote?: string; version?: string; share?: string;
  } = {}) {
    const at = now - minutesAgo * 60_000, id = `t${++ids}`;
    const messages = [message(id, author, body, at, true), ...replies.map(([who, text], index) => message(id, who, text, at + (index + 1) * 1000))];
    threads.push({ messages, detail: {
      originalVersion: { number: Number(version.slice(1)), preview: null },
      space: { id: "space-" + version, createdAt: at, siteId: "site", versionId: version, entry: share ? { kind: "share", shareId: share } : { kind: "main" } },
      thread: { id, spaceId: "space-" + version, createdBy: author, revision: 1, createdAt: at, updatedAt: messages.at(-1)!.createdAt, resolution: { status: "open" },
        anchor: quote
          ? { kind: "html", schemaVersion: 1, filePath: "index.html", selector: "h1", quote: { exact: quote }, viewport: { width: 1280, height: 800 } }
          : { kind: "document", schemaVersion: 1, filePath: "index.html" },
        context: { schemaVersion: 1, excerpt: quote ?? null, originalFilePath: "index.html", rendition: null, assetIds: [] } },
      messages: { items: [], nextCursor: null },
      permissions: { canReply: true, canResolve: true, canReopen: true, messages: {} },
    } });
    return id;
  }
  const grants = (messages: CommentMessage[]) => Object.fromEntries(messages.map(m => [m.id,
    { canEdit: allowed.canReply !== false && m.authorUserId === viewer && m.content.state === "visible", canDelete: m.authorUserId === viewer && m.content.state === "visible" }]));
  const view = ({ detail, messages }: typeof threads[number]): CommentThreadDetail => ({ ...detail,
    messages: { items: messages.slice(0, PAGE), nextCursor: messages.length > PAGE ? String(PAGE) : null, total: messages.length },
    permissions: { ...detail.permissions, canReply: detail.permissions.canReply && allowed.canReply !== false, messages: grants(messages.slice(0, PAGE)) } });

  function answer({ method, path, query }: Exchange, body: Record<string, never>): [number, unknown] {
    const [, , , , , resource, id, part, messageId, reactions] = path.split("/");
    if (shut) return [404, {}];
    if (resource === "likes") {
      const mine = likes.findIndex(({ who }) => who === viewer);
      if (method === "PUT" && body.liked !== mine >= 0) { if (mine < 0) likes.unshift({ who: viewer, at: time() }); else likes.splice(mine, 1); }
      return [200, { count: 2 + likes.length, liked: likes.some(({ who }) => who === viewer), activity: likes.map(({ who, at }) =>
        ({ id: "like-" + who, name: PEOPLE[who], avatar: null, createdAt: at, own: who === viewer })) }];
    }
    // The page itself: a version that is over is not open to every reader.
    if (!resource && query.get("view") === "metadata") return only && ![null, only].includes(query.get("version_id")) ? [404, {}]
      : [200, { version: { id: query.get("version_id") ?? only ?? "v2" } }];
    if (resource === "versions") return [200, { currentVersionId: only ?? "v2", versions: versions.map(({ id, number, at, who }, index) =>
      ({ id, number, createdAt: at, current: index === 0, fileCount: 1, source: "edit", actor: { id: who, name: PEOPLE[who], own: who === viewer } })) }];
    if (resource !== "comments") return [404, {}];
    // A discussion goes on across the versions, but nobody begins one on a version that is over.
    if (only && id === "permissions" && query.get("versionId") !== only) return [404, {}];
    if (only && !id && method === "POST" && !sent.has(body.clientRequestId) && (body.scope as CommentScope).versionId !== only) return [403, {}];
    if (id === "permissions") return [200, { userId: viewer || null, isAuthenticated: Boolean(viewer), needsLogin: false, canRead: true, canCreate: true, canReply: true,
      canAggregate: true, canManageSettings: true, canModerate: true, canResolveAny: true, canReadVersions: true, ...allowed }];
    if (id === "options") return [200, { versions: [{ id: "v2", entry: "index.html", createdAt: now, number: 2 }, { id: "v1", entry: "index.html", createdAt: now - 864e5, number: 1 }],
      shares: shares.map(item => ({ ...item, active: true, mode: "comment", source: "share", versionIds: ["v2"], createdAt: now })), authors: Object.entries(PEOPLE).map(([key, label]) => ({ id: key, label })) }];
    if (id === "overview") {
      const open = threads.filter(({ detail }) => detail.thread.resolution.status === "open").sort((a, b) => b.detail.thread.updatedAt - a.detail.thread.updatedAt);
      return [200, { counts: { open: open.length, resolved: threads.length - open.length }, items: open.map(({ detail: { thread, space, originalVersion, permissions }, messages }): CommentOverviewItem => ({
        id: thread.id, versionId: space.versionId, versionNumber: originalVersion?.number, anchor: thread.anchor, root: messages[0], replies: messages.length - 1,
        answered: Boolean(thread.resultVersionId), canAssociateResult: Boolean(permissions.canAssociateResult) })) }];
    }
    if (id === "unread") {
      if (method === "POST" && body.readerId !== viewer) return [viewer ? 409 : 401, {}];
      let since = readThrough.get(viewer) ?? Number(query.get("since") ?? now);
      if (method === "POST") {
        since = Math.max(since, body.through ?? 0);
        for (const id of (body.messageIds ?? []) as string[]) receipts.add(id);
      }
      const unread = threads.flatMap(({ messages }) => messages).filter(m => m.createdAt > since && m.authorUserId !== viewer && !receipts.has(m.id))
        .sort((a, b) => a.createdAt - b.createdAt);
      if (method === "POST") readThrough.set(viewer, since = Math.max(since, unread.length ? unread[0].createdAt - 1 : time()));
      return [200, { initialized: true, since, snapshotAt: time(), hasMore: unread.length > 1000,
        messages: unread.slice(0, 1000).map(({ id, threadId, createdAt }) => ({ id, threadId, createdAt })) }];
    }
    if (id === "mentions") {
      const items = [...Object.entries(PEOPLE), ...guests.map(name => ["u-" + name, name])].map(([userId, label]) => ({ userId, label }))
        .filter(({ label }) => label.toLowerCase().startsWith(query.get("q")!.toLowerCase()));
      return [200, { items, truncated: false }];
    }
    if (id === "attachments") {
      if (method === "DELETE") { images.delete(part); return [200, {}]; }
      if (method === "GET") return [images.has(part) ? 200 : 404, {}];
      const image: CommentAttachment = { id: `cat_${++ids}`, name: "figure.png", mimeType: "image/png", byteSize: PICTURE.length, width: 96, height: 64 };
      images.set(image.id, image);
      return [201, image];
    }
    if (id === "aggregate" || (!id && method === "GET")) {
      const matching = threads.filter(({ detail, messages }) =>
        (!query.get("answered") || Boolean(detail.thread.resultVersionId)) &&
        (!query.get("mentioned") || messages.some(m => m.content.state === "visible" && m.content.body.includes("@" + PEOPLE[viewer]))) &&
        (!query.get("unread") || messages.some(m => m.authorUserId !== viewer && m.createdAt > (readThrough.get(viewer) ?? now) && !receipts.has(m.id))) &&
        (!query.get("versionId") || (only && query.get("history")) || detail.space.versionId === query.get("versionId")) &&
        (!query.get("authorUserId") || detail.thread.createdBy === query.get("authorUserId")) &&
        (!query.get("q") || messages.some(m => m.content.state === "visible" && m.content.body.toLowerCase().includes(query.get("q")!.toLowerCase()))))
        .sort((a, b) => b.detail.thread.updatedAt - a.detail.thread.updatedAt);
      const statusOf = (row: typeof threads[number]) => row.detail.thread.resolution.status;
      const wanted = matching.filter(row => !query.get("status") || statusOf(row) === query.get("status"));
      const counts = { open: matching.filter(row => statusOf(row) === "open").length, resolved: matching.filter(row => statusOf(row) === "resolved").length };
      const from = Number(query.get("cursor") ?? 0);
      return [200, { items: wanted.slice(from, from + PAGE).map(view), nextCursor: wanted.length > from + PAGE ? String(from + PAGE) : null, total: wanted.length, counts }];
    }
    const attached = () => ((body.attachmentIds ?? []) as string[]).flatMap(key => images.get(key) ?? []);
    const once = (make: () => unknown): [number, unknown] => {
      const key: string = body.clientRequestId;
      if (!sent.has(key)) sent.set(key, make());
      return [201, sent.get(key)];
    };
    if (!id) return once(() => {
      const { entry } = body.scope as CommentScope;
      add(viewer, body.body, { share: entry.kind === "share" ? entry.shareId : undefined });
      const created = threads.at(-1)!;
      created.detail.thread.anchor = body.anchor;
      created.messages[0].attachments = attached();
      return view(created);
    });
    const row = threads.find(({ detail }) => detail.thread.id === id);
    if (!row) return [404, {}];
    const touch = () => { row.detail = { ...row.detail, thread: { ...row.detail.thread, revision: row.detail.thread.revision + 1, updatedAt: time() } }; };
    if (!part) return [200, view(row)];
    if (part === "subscription") return [200, { following: true }];
    if (part === "status") {
      if (body.expectedRevision !== row.detail.thread.revision) return [409, {}];
      touch();
      row.detail.thread.resolution = body.status === "open" ? { status: "open" } : { status: "resolved", resolvedBy: viewer, resolvedByDisplayName: PEOPLE[viewer], resolvedAt: now };
      return [200, row.detail.thread];
    }
    if (part !== "messages") return [404, {}];
    if (!messageId && method === "GET") {
      const from = Number(query.get("cursor")), items = row.messages.slice(from, from + PAGE);
      return [200, { items, nextCursor: row.messages.length > from + PAGE ? String(from + PAGE) : null, permissions: grants(items) }];
    }
    if (!messageId) return once(() => {
      row.messages.push({ ...message(id, viewer, body.body, time()), attachments: attached() });
      touch();
      return row.messages.at(-1);
    });
    const target = row.messages.find(m => m.id === messageId);
    if (!target) return [404, {}];
    if (reactions) {
      target.reactions = body.reacted ? [{ emoji: body.emoji, count: 1, reacted: true }] : [];
      return [200, target.reactions];
    }
    if (body.expectedRevision !== target.revision) return [409, {}];
    if (method === "DELETE") target.content = { state: "deleted", deletedAt: time(), deletedBy: viewer };
    else { target.content = { state: "visible", body: body.body, format: "lightweight" }; target.attachments = attached(); target.editedAt = time(); }
    target.revision++; touch();
    return [200, target];
  }

  return {
    add, log,
    remove: (id: string) => { threads.splice(threads.findIndex(({ detail }) => detail.thread.id === id), 1); },
    /** Changes what the server knows about a discussion. */
    alter: (id: string, change: (detail: CommentThreadDetail) => void) => { change(threads.find(({ detail }) => detail.thread.id === id)!.detail); },
    reply: (id: string, author: string, body: string) => {
      const row = threads.find(({ detail }) => detail.thread.id === id)!;
      row.messages.push(message(id, author, body, time()));
      row.detail = { ...row.detail, thread: { ...row.detail.thread, updatedAt: time() } };
    },
    /** Adds a picture to a message, by default the first. */
    illustrate: (id: string, index = 0) => {
      const image: CommentAttachment = { id: `cat_${++ids}`, name: "figure.png", mimeType: "image/png", byteSize: PICTURE.length, width: 96, height: 64 };
      images.set(image.id, image);
      threads.find(({ detail }) => detail.thread.id === id)!.messages[index].attachments = [image];
    },
    /** Somebody else resolves a discussion. */
    resolve: (id: string, who: string) => {
      const row = threads.find(({ detail }) => detail.thread.id === id)!, { thread } = row.detail;
      row.detail = { ...row.detail, thread: { ...thread, revision: thread.revision + 1, updatedAt: time(), resolution: { status: "resolved", resolvedBy: who, resolvedByDisplayName: PEOPLE[who], resolvedAt: time() } } };
    },
    like: (who: string, minutesAgo = 0) => { likes.unshift({ who, at: now - minutesAgo * 60_000 }); },
    publish: (who: string, minutesAgo = 0) => {
      const number = versions.length + 1;
      versions.unshift({ id: "v" + number, number, at: now - minutesAgo * 60_000, who });
    },
    /** When Ada last looked at the artifact. Everything after that is news. */
    lookedAt: (minutesAgo: number) => { readThrough.set("u-ada", now - minutesAgo * 60_000); },
    /** Replies from a server whose clock is ahead. The list does not know about them yet. */
    replyAhead: (id: string, author: string, count = 1) => {
      const { messages } = threads.find(({ detail }) => detail.thread.id === id)!;
      for (let n = 0; n < count; n++) messages.push(message(id, author, "From the near future", now + 300_000 + n));
    },
    /** Shows a new version to a reader who may not see the earlier ones. */
    supersede: (version: string) => { only = version; },
    /** Closes the whole artifact to the reader, or opens it again. */
    shut: (now: boolean) => { shut = now; },
    /** Changes what the reader may do. */
    allow: (rights: Record<string, boolean>) => { allowed = rights; },
    /** Gives one person another name in all messages so far. */
    rename: (who: string, name: string) => { for (const m of threads.flatMap(({ messages }) => messages)) if (m.authorUserId === who) m.authorDisplayName = name; },
    /** Adds people who can be mentioned. */
    invite: (...names: string[]) => { guests.push(...names); },
    share: (label: string) => { shares.push({ id: `share-${++ids}`, label }); return shares.at(-1)!.id; },
    /** Another tab edits a message. */
    rewrite: (id: string, body: string, index = 0) => {
      const edited = threads.find(({ detail }) => detail.thread.id === id)!.messages[index];
      Object.assign(edited, { content: { state: "visible", body, format: "lightweight" }, editedAt: time(), revision: edited.revision + 1 });
    },
    /** Another tab deletes a message. */
    erase: (id: string, index = 0) => {
      const { detail: { thread }, messages } = threads.find(({ detail }) => detail.thread.id === id)!;
      Object.assign(messages[index], { content: { state: "deleted", deletedAt: time(), deletedBy: viewer }, revision: messages[index].revision + 1 });
      thread.updatedAt = time();
    },
    /** The bodies of the comments and replies that were posted. */
    posted: () => log.filter(({ method, path }) => method === "POST" && /\/(comments|messages)$/.test(path)).map(({ body }) => body! as Record<string, unknown>),
    /** An empty name makes the viewer a guest; the screen needs "?guest" for that too. */
    become: (id: string) => { viewer = id; },
    reset() {
      for (const list of [threads, log, rules, shares, guests, likes, versions]) list.length = 0;
      images.clear(); sent.clear(); readThrough.clear(); receipts.clear();
      ids = 0; viewer = "u-ada"; allowed = {}; only = null; shut = false;
    },
    count: (match: (exchange: Exchange) => boolean) => log.filter(match).length,
    /** Answers the next matching requests with this HTTP status. */
    refuse: (status: number, match: (exchange: Exchange) => boolean, times = 1) => { rules.push({ match, times, status }); },
    /** Does what the next matching request asks for, but loses the answer on the way. */
    lose: (match: (exchange: Exchange) => boolean) => { rules.push({ match, times: 1, lost: true }); },
    /** Works out the answer to the next matching request now and delivers it only after release(). */
    hold(match: (exchange: Exchange) => boolean, status?: number) {
      let release!: () => void, arrive!: () => void;
      const opened = new Promise<void>(resolve => { release = resolve; });
      const arrived = new Promise<void>(resolve => { arrive = resolve; });
      rules.push({ match, times: 1, arrive, opened, status });
      return { arrived, release };
    },
    async handle(request: IncomingMessage, response: ServerResponse) {
      const url = new URL(request.url!, "http://fixture");
      const exchange: Exchange = { method: request.method!, path: url.pathname, query: url.searchParams };
      let text = "";
      for await (const chunk of request) text += chunk;
      if (request.headers["content-type"] === "application/json" && text) exchange.body = JSON.parse(text);
      exchange.file = /; filename="([^"]*)"/.exec(text)?.[1];
      log.push(exchange);
      const rule = rules.find(({ match }) => match(exchange));
      if (rule && --rule.times === 0) rules.splice(rules.indexOf(rule), 1);
      const answered = rule?.status ? [rule.status, {}] as const : answer(exchange, exchange.body ?? {});
      const [status, body] = rule?.lost ? [502, {}] as const : answered;
      const snapshot = JSON.stringify(body);
      rule?.arrive?.();
      await rule?.opened;
      if (status === 200 && exchange.method === "GET" && /\/attachments\/\w+$/.test(url.pathname)) {
        response.writeHead(200, { "content-type": "image/png" });
        response.end(PICTURE);
        return;
      }
      response.writeHead(status, { "content-type": "application/json" });
      response.end(snapshot);
    },
  };
}
