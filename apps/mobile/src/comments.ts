import { ArtifactApiError } from "@reslope/client";
import { RequestError } from "@reslope/connections/requests";
import { commentAttachmentSchema, type CommentScope } from "@reslope/contracts/discussions/contracts";
import { isMain, scopeQuery } from "@reslope/ui/comments/core/view";
import { statusOf } from "@reslope/ui/comments/core/feed";
import { askAccess } from "@/access";
import { fetchFor } from "@/accounts";
import { readBytes } from "@/answer";
import { inMemory, readPicture, within } from "@/artifacts";
import { readAccess, readDiscussion, readLikes, readMessage, readOverview, readPeople, readReactions, readReplies, readStatus, readThread, readThreads, readUnread } from "@/comment-answers";
import type { CommentServer, Library } from "@/data";
import { draftsOf } from "@/drafts";
import { chooserOf } from "@/pictures";
import { formBody } from "@/sending";

/** So many threads at a time, each with its first 30 comments of at most 10,000 characters. In Chinese that is 9 MB, and with everything
    else that a comment can have less than 14. */
const threads = 10, answerSize = 16 * 1024 * 1024;
/** The most that a server takes for one. */
const pictureSize = 5 * 1024 * 1024;

const idsOf = (images: { id: string }[] = []) => images.map(({ id }) => id);

/** A refusal with what the server calls it. The composer reads `reason` of a comment and `code` of a picture. */
async function refusal(response: Pick<Response, "body" | "status">, what: string) {
  let code: unknown;
  try { ({ code } = JSON.parse(new TextDecoder().decode(await readBytes(response, 64 * 1024)))); } catch { /* It says no more than its status. */ }
  return Object.assign(new ArtifactApiError(response.status, what, typeof code === "string" ? code : undefined), code === "image_unavailable" && { reason: code });
}

/** The comments of one artifact on its server, until the signal ends. A refused question rejects with its HTTP status. */
export function commentServer(library: Library, slug: string, signal: AbortSignal): CommentServer {
  const artifact = `${library.baseUrl}/api/v1/artifacts/${encodeURIComponent(slug)}`;

  async function asked<T>(work: (signal: AbortSignal) => Promise<T>, until = signal, time = 20_000) {
    try { return await within(time, until, work); } catch (error) {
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
    if (response.status === 409) throw await refusal(response, "The server refused a comment");
    if (![200, 201].includes(response.status)) throw new ArtifactApiError(response.status, "The server refused a question about comments");
    const bytes = await readBytes(response, answerSize);
    // One that is too long comes back empty, which is no JSON.
    try { return read(JSON.parse(new TextDecoder().decode(bytes))); } catch { throw new ArtifactApiError(502, "The server's answer about comments cannot be read"); }
  }, until);
  const thread = (id: string) => `/comments/${encodeURIComponent(id)}`;
  /** An artifact's own discussion goes on through its versions, and that of a link stays with one. */
  const whole = <T>(scope: CommentScope, yes: T) => ({ ...scopeQuery(scope), ...(isMain(scope) && { history: yes }) });
  /** The version that has taken the place of the open one for this person. */
  let newer: string | undefined;
  /** Who may see only the newest version gets a 404 for the open one as soon as there is a newer one. The question is then about that one, and a no to
      that counts. So a link that shows the newest version goes on, and one that has ended does not. */
  async function inNewest<T>(version: string, question: (version: string) => Promise<T>) {
    try { return await question(newer ?? version); } catch (cause) {
      if (![403, 404].includes(statusOf(cause))) throw cause;
      const now = await askAccess(library, slug, signal);
      if (now.is === "gone" || now.is === "open" && now.version === (newer ?? version)) throw cause;
      if (now.is !== "open") throw new Error("The server does not say whether there is a newer version");
      newer = now.version;
      return question(newer);
    }
  }
  /** An artifact's own discussion goes on in the open version too. That of a link begins anew with each. */
  const inLink = <T>(scope: CommentScope, question: (scope: CommentScope) => Promise<T>) => isMain(scope) ? question(scope) : inNewest(scope.versionId, versionId => question({ ...scope, versionId }));

  return {
    async who(version) {
      const discussion = await ask("", readDiscussion, { view: "metadata", controls: "reader", version });
      if (!discussion) throw new ArtifactApiError(404, "The server names no discussion");
      return discussion;
    },
    /** New comments do not go to the open version any more once there is a newer one. */
    access: scope => inNewest(scope.versionId, async versionId => {
      const access = await ask("/comments/permissions", readAccess, scopeQuery({ ...scope, versionId }));
      return newer ? { ...access, canCreate: false } : access;
    }),
    list({ query }, cursor) {
      const from = (version?: string) => ask("/comments", readThreads, { ...query, ...(version && { versionId: version }), limit: String(threads), ...(cursor && { cursor }) });
      return query.shareId ? inNewest(query.versionId!, from) : from();
    },
    overview: scope => inLink(scope, here => ask("/comments/overview", readOverview, whole(here, "true"))),
    thread: id => ask(thread(id), readThread),
    replies: (id, cursor) => ask(`${thread(id)}/messages`, readReplies, { cursor }),
    setStatus: ({ thread: { id, revision } }, status) => ask(`${thread(id)}/status`, said => {
      const now = readStatus(said);
      if (now.id !== id || now.resolution.status !== status) throw new Error("This is no answer to that");
      return now;
    }, {}, { expectedRevision: revision, status }, "PATCH"),
    unread: scope => inLink(scope, here => ask("/comments/unread", readUnread, whole(here, "true"))),
    markRead: (scope, readerId, read) => inLink(scope, here => ask("/comments/unread", readUnread, {}, { ...whole(here, true), readerId, ...read })),
    create: ({ scope, anchor }, { body, format: bodyFormat, mentions, images }, clientRequestId) =>
      ask("/comments", readThread, {}, { scope, anchor, body, bodyFormat, mentions, ...images.length && { attachmentIds: idsOf(images) }, clientRequestId }, "POST", new AbortController().signal),
    send(target, { body, format: bodyFormat, mentions, images }, clientRequestId) {
      const { id } = target.thread.thread, old = target.kind === "edit" ? target.message : undefined, ids = idsOf(images), now = old && target.thread.messages.items.find(each => each.id === old.id);
      // An edit names them only if the person has changed them: the server deletes the others, also one that this app cannot read.
      const text = { body, bodyFormat, mentions, ...(old ? !now || String(ids) !== String(idsOf(now.attachments)) : ids.length) && { attachmentIds: ids } };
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
      const response = await fetchFor(library.id)(`${artifact}/comments/attachments/${encodeURIComponent(id)}`, { signal: stop });
      if (response.status === 404) throw new ArtifactApiError(404, "The server does not have this picture");
      const picture = await readPicture(response, pictureSize);
      return picture && inMemory(picture);
    }),
    choose: chooserOf(library.id),
    upload: ({ siteId, versionId, entry }, file, gone) => asked(async stop => {
      const response = await fetchFor(library.id)(`${artifact}/comments/attachments`, { method: "POST", signal: stop, ...await formBody({ scope: JSON.stringify({ siteId, versionId, entry }), file }) });
      if (response.status !== 201) throw await refusal(response, "The server refused a picture");
      const { success, data: image } = commentAttachmentSchema.safeParse(await new Response(await readBytes(response, 64 * 1024)).json().catch(() => undefined));
      if (!success) throw new ArtifactApiError(502, "The server's answer about a picture cannot be read");
      return { image, resized: response.headers.get("x-artifact-image-resized") === "true" };
    }, gone, 5 * 60_000),
    forget: id => asked(async stop => {
      const { ok, status } = await fetchFor(library.id)(`${artifact}/comments/attachments/${encodeURIComponent(id)}`, { method: "DELETE", signal: stop });
      if (!ok) throw new ArtifactApiError(status, "The server refused to delete a picture");
    }, new AbortController().signal),
  };
}
