import { useEffect, useEffectEvent, useMemo, useSyncExternalStore } from "react";
import type { CommentMessage, CommentScope, CommentThreadDetail } from "@reslope/contracts/discussions/contracts";
import { browserRandomId } from "../browser-random-id";
import { commentRequest } from "./comment-client";
import { createComposer, type Outbox } from "./core/composer";
import { threadWith, type DiscussionSource } from "./core/feed";
import { storedDrafts } from "./core/stored-drafts";
import { draftStorage } from "./draft-storage";
import { uploadImage } from "./upload-image";
import { browserClock } from "./use-discussion-feed";

function outbox(comments: string, source: DiscussionSource, shareToken?: string): Outbox {
  const post = <T>(path: string, method: string, body?: object) =>
    commentRequest<T>(comments + path, shareToken, { method, ...(body && { body: JSON.stringify(body) }) });
  return {
    async send(target, { body, format, mentions, images }, clientRequestId) {
      const text = { body, bodyFormat: format, mentions, attachmentIds: images.map(image => image.id) };
      if (target.kind === "create") {
        const thread = await post<CommentThreadDetail>("", "POST", { ...text, scope: target.scope, anchor: target.anchor, clientRequestId });
        return { thread, message: thread.messages.items.find(message => message.isRoot)! };
      }
      const { thread } = target, messages = `/${thread.thread.id}/messages`;
      return { thread, message: await (target.kind === "reply" ? post<CommentMessage>(messages, "POST", { ...text, clientRequestId })
        : post<CommentMessage>(`${messages}/${target.message.id}`, "PATCH", { ...text, expectedRevision: target.message.revision })) };
    },
    latest: async ({ thread, message }) => (await threadWith(source, thread.thread.id, message.id)).messages.items.find(item => item.id === message.id),
    upload({ siteId, versionId, entry }, file, progress) {
      const form = new FormData();
      form.set("scope", JSON.stringify({ siteId, versionId, entry }));
      form.set("file", file);
      return uploadImage(`${comments}/attachments`, form, shareToken, progress);
    },
    forget: image => { void post(`/attachments/${image.id}`, "DELETE").catch(() => {}); },
  };
}

/** Runs the composer while the screen is mounted. Leaving the page stores the drafts, or asks first when that fails. */
export function useComposer({ comments, source, shareToken, viewerId, scope, refused }: {
  comments: string; source: DiscussionSource; shareToken?: string; viewerId: string | null; scope: CommentScope; refused: () => void;
}) {
  const { siteId } = scope;
  const composer = useMemo(() => createComposer({
    store: viewerId ? storedDrafts(draftStorage, viewerId, siteId, browserClock.now) : null,
    outbox: outbox(comments, source, shareToken), clock: browserClock, newId: browserRandomId,
  }), [comments, source, shareToken, viewerId, siteId]);
  const onRefused = useEffectEvent(refused);
  useEffect(() => {
    const page = new AbortController(), { signal } = page;
    window.addEventListener("pagehide", () => { composer.store(); }, { signal });
    window.addEventListener("beforeunload", event => { if (!composer.store()) { event.preventDefault(); event.returnValue = ""; } }, { signal });
    composer.start(() => onRefused());
    return () => { page.abort(); composer.stop(); };
  }, [composer]);
  return { composer, writing: useSyncExternalStore(composer.subscribe, composer.getState, composer.getState) };
}
