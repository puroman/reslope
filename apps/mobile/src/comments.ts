import { ArtifactApiError } from "@reslope/client";
import { RequestError } from "@reslope/connections/requests";
import type { CommentScope } from "@reslope/contracts/discussions/contracts";
import { isMain, scopeQuery } from "@reslope/ui/comments/core/view";
import { fetchFor } from "@/accounts";
import { readBytes } from "@/answer";
import { inMemory, readPicture, within } from "@/artifacts";
import { readAccess, readDiscussion, readLikes, readMessage, readPeople, readReactions, readReplies, readStatus, readThread, readThreads, readUnread } from "@/comment-answers";
import type { CommentServer, Library } from "@/data";
import { draftsOf } from "@/drafts";

/** So many threads at a time, each with its first 30 comments of at most 10,000 characters. In Chinese that is 9 MB, and with everything
    else that a comment can have less than 14. */
const threads = 10, answerSize = 16 * 1024 * 1024;
/** The most that a server takes for one. */
const pictureSize = 5 * 1024 * 1024;

/** The comments of one artifact on its server, until the signal ends. A refused question rejects with its HTTP status. */
export function commentServer(library: Library, slug: string, signal: AbortSignal): CommentServer {
  const artifact = `${library.baseUrl}/api/v1/artifacts/${encodeURIComponent(slug)}`;

  async function asked<T>(work: (signal: AbortSignal) => Promise<T>, until = signal) {
    try { return await within(20_000, until, work); } catch (error) {
      // Nobody is signed in any more, which no server had to say. A busy one has said so and done nothing.
      const reason = error instanceof RequestError && error.failure.reason;
      if (reason === "signed-out") throw new ArtifactApiError(401, "Signed out");
      if (reason === "busy") throw new ArtifactApiError(429, "Too many requests");
      throw error;
    }
  }
  const ask = <T>(path: string, read: (said: unknown) => T, query: Record<string, string> = {}, body?: object, method = "POST", until?: AbortSignal) => asked(async stop => {
    const response = await fetchFor(library.id)(`${artifact}${path}?${new URLSearchParams(query)}`.replace(/\?$/, ""), {
      signal: stop, headers: { accept: "application/json", ...(body && { "content-type": "application/json" }) }, ...(body && { method, body: JSON.stringify(body) }),
    });
    if (![200, 201].includes(response.status)) throw new ArtifactApiError(response.status, "The server refused a question about comments");
    const bytes = await readBytes(response, answerSize);
    // One that is too long comes back empty, which is no JSON.
    try { return read(JSON.parse(new TextDecoder().decode(bytes))); } catch { throw new ArtifactApiError(502, "The server's answer about comments cannot be read"); }
  }, until);
  const thread = (id: string) => `/comments/${encodeURIComponent(id)}`;
  /** An artifact's own discussion goes on through its versions, and that of a link stays with one. */
  const whole = <T>(scope: CommentScope, yes: T) => ({ ...scopeQuery(scope), ...(isMain(scope) && { history: yes }) });

  return {
    async who(version) {
      const discussion = await ask("", readDiscussion, { view: "metadata", controls: "reader", version });
      if (!discussion) throw new ArtifactApiError(404, "The server names no discussion");
      return discussion;
    },
    access: scope => ask("/comments/permissions", readAccess, scopeQuery(scope)),
    list: ({ query }, cursor) => ask("/comments", readThreads, { ...query, limit: String(threads), ...(cursor && { cursor }) }),
    thread: id => ask(thread(id), readThread),
    replies: (id, cursor) => ask(`${thread(id)}/messages`, readReplies, { cursor }),
    setStatus: ({ thread: { id, revision } }, status) => ask(`${thread(id)}/status`, said => {
      const now = readStatus(said);
      if (now.id !== id || now.resolution.status !== status) throw new Error("This is no answer to that");
      return now;
    }, {}, { expectedRevision: revision, status }, "PATCH"),
    unread: scope => ask("/comments/unread", readUnread, whole(scope, "true")),
    markRead: (scope, readerId, read) => ask("/comments/unread", readUnread, {}, { ...whole(scope, true), readerId, ...read }),
    create: ({ scope, anchor }, { body, format: bodyFormat, mentions }, clientRequestId) =>
      ask("/comments", readThread, {}, { scope, anchor, body, bodyFormat, mentions, clientRequestId }, "POST", new AbortController().signal),
    send(target, { body, format: bodyFormat, mentions }, clientRequestId) {
      const { id } = target.thread.thread, old = target.kind === "edit" ? target.message : undefined, text = { body, bodyFormat, mentions };
      return ask(`${thread(id)}/messages${old ? `/${encodeURIComponent(old.id)}` : ""}`, said => {
        const now = readMessage(said);
        if (now.threadId !== id || old && now.id !== old.id) throw new Error("This is no answer to that");
        return now;
      }, {}, old ? { ...text, expectedRevision: old.revision } : { ...text, clientRequestId }, old ? "PATCH" : "POST", new AbortController().signal);
    },
    // It goes on when the artifact is left, as what is sent does.
    remove: ({ thread: { id } }, message) => ask(`${thread(id)}/messages/${encodeURIComponent(message.id)}`, said => {
      const now = readMessage(said);
      if (now.id !== message.id || now.content.state !== "deleted") throw new Error("This is no answer to that");
    }, {}, { expectedRevision: message.revision }, "DELETE", new AbortController().signal),
    react: (id, messageId, emoji, reacted) => ask(`${thread(id)}/messages/${encodeURIComponent(messageId)}/reactions`, readReactions, {}, { emoji, reacted }, "PUT", new AbortController().signal),
    likes: { read: () => ask("/likes", readLikes), save: liked => ask("/likes", readLikes, {}, { liked }, "PUT", new AbortController().signal) },
    people: (scope, word) => ask("/comments/mentions", readPeople, { ...scopeQuery(scope), q: word }),
    drafts: (userId, siteId) => draftsOf(library, userId, siteId),
    picture: (id, gone) => within(60_000, gone, async stop => {
      const picture = await readPicture(await fetchFor(library.id)(`${artifact}/comments/attachments/${encodeURIComponent(id)}`, { signal: stop }), pictureSize);
      return picture && inMemory(picture);
    }),
  };
}
